import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { scoreApplication, MissingProfileError } from "@/lib/ai/score-application";
import { prisma } from "@/lib/prisma";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

const BodySchema = z.object({
  applicationId: z.string().min(1),
  // Default: true when a FormResponse exists for the application.
  includeFormAnswers: z.boolean().optional(),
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

  const { applicationId } = parsed.data;

  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    select: { id: true, formResponse: { select: { id: true } } },
  });
  if (!application) {
    return err("NOT_FOUND", `Application ${applicationId} not found`, 404);
  }

  const includeFormAnswers = parsed.data.includeFormAnswers ?? !!application.formResponse;

  try {
    await scoreApplication(applicationId, includeFormAnswers);
  } catch (error) {
    if (error instanceof MissingProfileError) {
      return err("PROFILE_MISSING", error.message, 422);
    }
    const msg = error instanceof Error ? error.message : String(error);
    logger.error(
      { operation: "internal.score", applicationId, errorMessage: msg },
      "Scoring failed"
    );
    return err("AI_SCORE_FAILED", msg, 500);
  }

  const score = await prisma.applicationScore.findUnique({
    where: { applicationId },
  });

  return ok({ score });
}
