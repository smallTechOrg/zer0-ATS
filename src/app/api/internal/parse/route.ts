import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  parseResume,
  parseProfileJson,
  AiParseError,
  ParseValidationError,
} from "@/lib/ai/parse-resume";
import { prisma } from "@/lib/prisma";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

const BodySchema = z.object({
  candidateId: z.string().min(1),
  jobTitle: z.string().min(1).optional(),
  force: z.boolean().optional().default(false),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  // Validate internal secret
  const secret = req.headers.get("x-internal-secret");
  if (!secret || secret !== process.env.INTERNAL_SECRET) {
    return err("UNAUTHORIZED", "Invalid internal secret", 401);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const { candidateId, jobTitle, force } = parsed.data;

  const candidate = await prisma.candidate.findUnique({
    where: { id: candidateId },
    select: { id: true, rawResumeText: true },
  });
  if (!candidate) {
    return err("NOT_FOUND", `Candidate ${candidateId} not found`, 404);
  }
  if (!candidate.rawResumeText) {
    return err("MISSING_RESUME_TEXT", "Candidate has no extracted resume text to parse", 422);
  }

  try {
    await parseResume(candidateId, { jobTitle, force });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger.error({ operation: "internal.parse", candidateId, errorMessage: msg }, "Parse failed");
    if (error instanceof AiParseError && error.provider === "none") {
      return err("MISSING_RESUME_TEXT", msg, 422);
    }
    const details =
      error instanceof ParseValidationError ? { rawLlmOutput: error.rawResponse.slice(0, 2000) } : undefined;
    return err("AI_PARSE_FAILED", msg, 500, details);
  }

  const profile = await prisma.candidateProfile.findUnique({
    where: { candidateId },
  });

  return ok({ profile: parseProfileJson(profile) });
}
