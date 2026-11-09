import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import {
  applyTransition,
  TransitionError,
  InterviewAtRequiredError,
  NotFoundError,
} from "@/lib/pipeline/transitions";
import { sendActionEmail } from "@/lib/email/actions";
import { PIPELINE_STAGES } from "@/types/prisma-json";

const StageTransitionSchema = z.object({
  stage: z.enum(PIPELINE_STAGES),
  note: z.string().max(2000).optional(),
  interviewAt: z.string().datetime({ offset: true }).optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

type EmailOutcome = {
  type: "SHORTLIST";
  status: "SENT" | "FAILED" | "SKIPPED";
  error?: string;
};

export async function PUT(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const requestId = randomUUID().slice(0, 8);
  const start = Date.now();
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

  const toStage = parsed.data.stage;

  // Capture the current stage for logging before the transition mutates it.
  const existing = await prisma.application.findUnique({ where: { id }, select: { stage: true } });
  if (!existing) {
    return err("NOT_FOUND", `Application ${id} not found`, 404);
  }
  const fromStage = existing.stage;

  try {
    await applyTransition(id, toStage, {
      note: parsed.data.note ?? null,
      interviewAt: parsed.data.interviewAt ? new Date(parsed.data.interviewAt) : null,
    });
  } catch (error) {
    if (error instanceof NotFoundError) {
      return err("NOT_FOUND", error.message, 404);
    }
    if (error instanceof TransitionError) {
      logger.warn(
        { requestId, operation: "application.transition", applicationId: id, fromStage, toStage, errorCode: error.code },
        error.message
      );
      return err(error.code, error.message, 400, { from: error.from, to: error.to });
    }
    if (error instanceof InterviewAtRequiredError) {
      return err("VALIDATION_ERROR", "interviewAt required", 422);
    }
    throw error;
  }

  // → SHORTLISTED triggers the SHORTLIST email. Never fail the request because of it.
  let email: EmailOutcome | null = null;
  if (toStage === "SHORTLISTED") {
    try {
      const result = await sendActionEmail(id, "SHORTLIST");
      email = result.ok
        ? { type: "SHORTLIST", status: "SENT" }
        : { type: "SHORTLIST", status: "FAILED", error: result.error ?? "Email send failed" };
    } catch (emailErr) {
      const code =
        typeof emailErr === "object" && emailErr !== null && "code" in emailErr
          ? String((emailErr as { code: unknown }).code)
          : "EMAIL_ERROR";
      const message = emailErr instanceof Error ? emailErr.message : String(emailErr);
      email = { type: "SHORTLIST", status: "SKIPPED", error: `${code}: ${message}` };
    }
    if (email.status !== "SENT") {
      logger.warn(
        { requestId, operation: "application.transition", applicationId: id, toStage, emailStatus: email.status, errorMessage: email.error },
        "SHORTLIST email not sent"
      );
    }
  }

  const application = await prisma.application.findUniqueOrThrow({
    where: { id },
    include: {
      candidate: true,
      job: true,
      score: true,
      stageHistory: { orderBy: { changedAt: "asc" } },
      emailLogs: { orderBy: { sentAt: "desc" } },
    },
  });

  logger.info(
    { requestId, operation: "application.transition", applicationId: id, fromStage, toStage, durationMs: Date.now() - start },
    "Stage transition recorded"
  );

  return ok({ application, email });
}
