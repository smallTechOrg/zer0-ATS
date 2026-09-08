import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import {
  saveFile,
  buildResumeKey,
  deleteFile,
  MAX_FILE_SIZE_BYTES,
  ACCEPTED_MIME_TYPES,
} from "@/lib/files/storage";
import { extractText, TextExtractionError } from "@/lib/extract/text";
import { parseResume, parseProfileJson } from "@/lib/ai/parse-resume";
import { scoreApplication } from "@/lib/ai/score-application";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;
  const start = Date.now();

  const candidate = await prisma.candidate.findUnique({ where: { id } });
  if (!candidate) {
    return err("NOT_FOUND", `Candidate ${id} not found`, 404);
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return err("VALIDATION_ERROR", "Request must be multipart/form-data", 422);
  }

  const resumeFile = formData.get("resume");
  if (!resumeFile || !(resumeFile instanceof File)) {
    return err("VALIDATION_ERROR", "resume file is required", 422);
  }

  if (!ACCEPTED_MIME_TYPES.includes(resumeFile.type as typeof ACCEPTED_MIME_TYPES[number])) {
    return err("VALIDATION_ERROR", "Only PDF and DOCX files are accepted", 422);
  }

  const buffer = Buffer.from(await resumeFile.arrayBuffer());
  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    return err("VALIDATION_ERROR", "Resume file exceeds 10 MB limit", 422);
  }

  // Delete old file if exists
  if (candidate.resumeUrl) {
    await deleteFile(candidate.resumeUrl).catch(() => null);
  }

  // Save new file
  const key = buildResumeKey(id, resumeFile.name);
  await saveFile(key, buffer);

  // Extract text
  let rawResumeText: string | null = null;
  try {
    rawResumeText = await extractText(buffer, resumeFile.type);
  } catch (error) {
    if (error instanceof TextExtractionError) {
      logger.warn(
        { operation: "candidate.resume.upload", candidateId: id, errorMessage: error.message },
        "Text extraction failed"
      );
    }
  }

  // Update candidate
  await prisma.candidate.update({
    where: { id },
    data: { resumeUrl: key, rawResumeText },
  });

  // Re-parse (honouring adminEditedFields; job context = most recent application)
  // and re-score every application, with form answers when a FormResponse exists.
  let rescored = 0;
  if (rawResumeText) {
    try {
      await parseResume(id);

      const applications = await prisma.application.findMany({
        where: { candidateId: id },
        select: { id: true, formResponse: { select: { id: true } } },
      });

      const results = await Promise.allSettled(
        applications.map((app) => scoreApplication(app.id, !!app.formResponse))
      );
      rescored = results.filter((r) => r.status === "fulfilled").length;
      for (const r of results) {
        if (r.status === "rejected") {
          logger.warn(
            { operation: "candidate.resume.upload", candidateId: id, errorMessage: String(r.reason) },
            "Re-score failed for an application"
          );
        }
      }
    } catch (error) {
      logger.error(
        { operation: "candidate.resume.upload", candidateId: id, errorMessage: String(error) },
        "AI re-parse/score failed"
      );
    }
  }

  logger.info(
    { operation: "candidate.resume.upload", candidateId: id, rescored, durationMs: Date.now() - start },
    "Resume uploaded"
  );

  const updated = await prisma.candidate.findUnique({
    where: { id },
    include: { profile: true },
  });

  return ok({
    ...updated,
    profile: parseProfileJson(updated?.profile ?? null),
    rescored,
  });
}
