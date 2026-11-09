import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { parseResume, parseProfileJson, ParseValidationError } from "@/lib/ai/parse-resume";
import { scoreApplication } from "@/lib/ai/score-application";

const BodySchema = z.object({
  force: z.boolean().optional().default(false),
  jobId: z.string().min(1).optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/candidates/[id]/reparse — re-run AI parse from stored rawResumeText
 * (honouring adminEditedFields unless `force`), then re-score every application.
 */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;
  const start = Date.now();

  let body: unknown = {};
  try {
    const text = await req.text();
    body = text.trim() ? JSON.parse(text) : {};
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }
  const { force, jobId } = parsed.data;

  const candidate = await prisma.candidate.findUnique({ where: { id } });
  if (!candidate) {
    return err("NOT_FOUND", `Candidate ${id} not found`, 404);
  }
  if (!candidate.rawResumeText) {
    return err("MISSING_RESUME_TEXT", "Candidate has no extracted resume text to parse", 422);
  }

  let jobTitle: string | undefined;
  if (jobId) {
    const job = await prisma.job.findUnique({ where: { id: jobId }, select: { title: true } });
    if (!job) {
      return err("NOT_FOUND", `Job ${jobId} not found`, 404);
    }
    jobTitle = job.title;
  }

  try {
    await parseResume(id, { force, jobTitle });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger.error({ operation: "candidate.reparse", candidateId: id, errorMessage: msg }, "Re-parse failed");
    const details =
      error instanceof ParseValidationError ? { rawLlmOutput: error.rawResponse.slice(0, 2000) } : undefined;
    return err("AI_PARSE_FAILED", msg, 500, details);
  }

  const applications = await prisma.application.findMany({
    where: { candidateId: id },
    select: { id: true, formResponse: { select: { id: true } } },
  });

  let rescored = 0;
  for (const app of applications) {
    try {
      await scoreApplication(app.id, !!app.formResponse);
      rescored += 1;
    } catch (error) {
      logger.warn(
        { operation: "candidate.reparse", candidateId: id, applicationId: app.id, errorMessage: String(error) },
        "Re-score failed for application"
      );
    }
  }

  const profile = await prisma.candidateProfile.findUnique({ where: { candidateId: id } });

  logger.info(
    { operation: "candidate.reparse", candidateId: id, force, rescored, durationMs: Date.now() - start },
    "Candidate re-parsed"
  );

  return ok({ profile: parseProfileJson(profile), rescored });
}
