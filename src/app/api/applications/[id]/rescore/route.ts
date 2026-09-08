import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { scoreApplication, MissingProfileError } from "@/lib/ai/score-application";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/applications/[id]/rescore — re-run AI scoring for one application.
 * `includeFormAnswers` is true iff a FormResponse exists for the application.
 */
export async function POST(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const requestId = randomUUID().slice(0, 8);
  const start = Date.now();
  const { id } = await ctx.params;

  const application = await prisma.application.findUnique({
    where: { id },
    select: { id: true, formResponse: { select: { id: true } } },
  });
  if (!application) {
    return err("NOT_FOUND", `Application ${id} not found`, 404);
  }

  const includeFormAnswers = !!application.formResponse;

  try {
    await scoreApplication(id, includeFormAnswers);
  } catch (error) {
    if (error instanceof MissingProfileError) {
      return err("PROFILE_MISSING", error.message, 422);
    }
    const message = error instanceof Error ? error.message : String(error);
    logger.error(
      { requestId, operation: "ai.score", applicationId: id, durationMs: Date.now() - start, errorCode: "AI_SCORE_FAILED", errorMessage: message },
      "Rescore failed"
    );
    return err("AI_SCORE_FAILED", message, 500);
  }

  const score = await prisma.applicationScore.findUnique({ where: { applicationId: id } });
  if (!score) {
    return err("AI_SCORE_FAILED", "Scoring completed but no score was stored", 500);
  }

  logger.info(
    { requestId, operation: "ai.score", applicationId: id, includeFormAnswers, durationMs: Date.now() - start },
    "Application rescored"
  );

  return ok({ score });
}
