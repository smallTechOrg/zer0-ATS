import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { validateTransition, TransitionError } from "@/lib/pipeline/transitions";
import { sendEmail } from "@/lib/email/send-email";
import type { PipelineStage } from "@/types/prisma-json";

const PIPELINE_STAGES = [
  "APPLIED",
  "SCREENING",
  "SHORTLISTED",
  "INTERVIEW_SCHEDULED",
  "HIRED",
  "REJECTED",
] as const;

const StageTransitionSchema = z.object({
  stage: z.enum(PIPELINE_STAGES),
  note: z.string().optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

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

  const parsed = StageTransitionSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const application = await prisma.application.findUnique({ where: { id } });
  if (!application) {
    return err("NOT_FOUND", `Application ${id} not found`, 404);
  }

  const fromStage = application.stage as PipelineStage;
  const toStage = parsed.data.stage as PipelineStage;

  // Validate the transition
  try {
    validateTransition(fromStage, toStage);
  } catch (error) {
    if (error instanceof TransitionError) {
      return err("VALIDATION_ERROR", error.message, 422);
    }
    throw error;
  }

  // Perform transition in a transaction
  const [updatedApplication] = await prisma.$transaction([
    prisma.application.update({
      where: { id },
      data: { stage: toStage },
      include: {
        candidate: true,
        job: true,
        score: true,
        stageHistory: { orderBy: { changedAt: "asc" } },
        emailLogs: { orderBy: { sentAt: "desc" } },
      },
    }),
    prisma.stageHistory.create({
      data: {
        applicationId: id,
        fromStage,
        toStage,
        note: parsed.data.note,
      },
    }),
  ]);

  // P2-3: Trigger SHORTLIST email when transitioning to SHORTLISTED
  if (toStage === "SHORTLISTED") {
    sendEmail(id, "SHORTLIST").catch((emailErr) => {
      logger.warn(
        { operation: "application.transition", applicationId: id, toStage, errorMessage: String(emailErr) },
        "SHORTLIST email failed"
      );
    });
  }

  logger.info(
    { operation: "application.transition", applicationId: id, fromStage, toStage },
    "Stage transition recorded"
  );

  return ok(updatedApplication);
}
