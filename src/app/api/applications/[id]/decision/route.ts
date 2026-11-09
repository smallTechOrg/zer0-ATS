import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { HIRING_DECISIONS } from "@/types/prisma-json";
import { applyTransition, TransitionError } from "@/lib/pipeline/transitions";
import { queueFeedbackDocMirror } from "@/lib/google/mirror-feedback-doc";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const DecisionSchema = z.object({
  hiringDecision: z.enum(HIRING_DECISIONS),
  hiringDecisionNotes: z.string().optional().nullable(),
  applyStage: z.boolean().default(true),
});

/**
 * PUT /api/applications/[id]/decision — spec/data.md → Lifecycle: Hiring decision.
 *
 * The decision is always saved. When `applyStage` is true, HIRE → HIRED and
 * REJECT → REJECTED via the pipeline transition matrix; a disallowed transition
 * is reported in `stageError` with HTTP 200 (the decision still stands).
 */
export async function PUT(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = DecisionSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const existing = await prisma.application.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    return err("NOT_FOUND", `Application ${id} not found`, 404);
  }

  const { hiringDecision, hiringDecisionNotes, applyStage } = parsed.data;

  await prisma.application.update({
    where: { id },
    data: {
      hiringDecision,
      ...(hiringDecisionNotes !== undefined ? { hiringDecisionNotes } : {}),
      decidedAt: hiringDecision === "PENDING" ? null : new Date(),
    },
  });

  let stageChanged = false;
  let stageError: string | null = null;

  const targetStage =
    hiringDecision === "HIRE" ? "HIRED" : hiringDecision === "REJECT" ? "REJECTED" : null;

  if (applyStage && targetStage) {
    try {
      await applyTransition(id, targetStage, { note: `Hiring decision: ${hiringDecision}` });
      stageChanged = true;
    } catch (e) {
      if (e instanceof TransitionError || (e instanceof Error && "code" in e)) {
        stageError = (e as Error).message;
      } else {
        throw e;
      }
    }
  }

  // Phase 5: the decision line lives in the feedback doc — mirror in the background.
  queueFeedbackDocMirror(id);

  const application = await prisma.application.findUniqueOrThrow({
    where: { id },
    include: { score: true, stageHistory: { orderBy: { changedAt: "asc" } } },
  });

  return ok({ application, stageChanged, stageError });
}
