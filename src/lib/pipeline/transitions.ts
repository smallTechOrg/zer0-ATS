/**
 * Phase 4 pipeline stage transitions.
 *
 * Source of truth: spec/architecture.md → "Allowed stage transitions" and
 * spec/data.md → "Lifecycle: Stage Transition". The matrix lives here; every
 * route/library that moves an application between stages goes through
 * `validateTransition` / `applyTransition` (the Drive import is the single
 * documented exception and writes stages directly).
 *
 * This module never sends email — the stage route triggers the SHORTLIST
 * email after a successful transition.
 */
import type { Application, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { PipelineStage } from "@/types/prisma-json";

// ─── Matrix ──────────────────────────────────────────────────────────────────

export const ALLOWED_TRANSITIONS: Record<PipelineStage, PipelineStage[]> = {
  NEW: ["SCREENING_SENT", "ON_HOLD", "REJECTED"],
  SCREENING_SENT: ["FORM_FILLED", "ON_HOLD", "SHORTLISTED", "REJECTED"],
  FORM_FILLED: ["ON_HOLD", "SHORTLISTED", "REJECTED"],
  ON_HOLD: ["SHORTLISTED", "REJECTED"],
  SHORTLISTED: ["INTERVIEW_SCHEDULED", "ON_HOLD", "REJECTED"],
  INTERVIEW_SCHEDULED: ["FEEDBACK_COMPLETED", "HIRED", "REJECTED"],
  FEEDBACK_COMPLETED: ["HIRED", "REJECTED"],
  HIRED: [],
  REJECTED: [],
};

export const TERMINAL_STAGES: PipelineStage[] = ["HIRED", "REJECTED"];

export function isTerminal(stage: PipelineStage): boolean {
  return TERMINAL_STAGES.includes(stage);
}

// ─── Errors ──────────────────────────────────────────────────────────────────

export type TransitionErrorCode = "INVALID_TRANSITION" | "TERMINAL_STAGE";

export class TransitionError extends Error {
  readonly code: TransitionErrorCode;
  readonly from: PipelineStage;
  readonly to: PipelineStage;

  constructor(code: TransitionErrorCode, from: PipelineStage, to: PipelineStage) {
    super(
      code === "TERMINAL_STAGE"
        ? `Stage ${from} is terminal; cannot transition to ${to}`
        : `Invalid transition from ${from} to ${to}`
    );
    this.name = "TransitionError";
    this.code = code;
    this.from = from;
    this.to = to;
  }
}

/** Thrown by applyTransition when → INTERVIEW_SCHEDULED has no interview date at all. */
export class InterviewAtRequiredError extends Error {
  constructor() {
    super("interviewAt required");
    this.name = "InterviewAtRequiredError";
  }
}

/** Thrown by applyTransition when the application does not exist. */
export class NotFoundError extends Error {
  constructor(applicationId: string) {
    super(`Application ${applicationId} not found`);
    this.name = "NotFoundError";
  }
}

// ─── Pure helpers ────────────────────────────────────────────────────────────

/**
 * Throws TransitionError unless `from → to` is in the matrix.
 * Code is TERMINAL_STAGE when `from` is HIRED/REJECTED, INVALID_TRANSITION otherwise.
 */
export function validateTransition(from: PipelineStage, to: PipelineStage): void {
  if (isTerminal(from)) {
    throw new TransitionError("TERMINAL_STAGE", from, to);
  }
  if (!ALLOWED_TRANSITIONS[from].includes(to)) {
    throw new TransitionError("INVALID_TRANSITION", from, to);
  }
}

/** Stages reachable from `from` (a fresh copy — safe to mutate). */
export function allowedNextStages(from: PipelineStage): PipelineStage[] {
  return [...ALLOWED_TRANSITIONS[from]];
}

// ─── applyTransition ─────────────────────────────────────────────────────────

export interface ApplyTransitionOptions {
  note?: string | null;
  interviewAt?: Date | null;
  /** Injectable clock for tests; defaults to `new Date()`. */
  now?: Date;
}

/**
 * Validate and apply a stage transition in one transaction:
 * update `stage` + the stage-specific timestamps/decision, and append a
 * StageHistory row. Does NOT send email.
 *
 * Throws: NotFoundError, TransitionError, InterviewAtRequiredError.
 */
export async function applyTransition(
  applicationId: string,
  toStage: PipelineStage,
  opts: ApplyTransitionOptions = {}
): Promise<Application> {
  const application = await prisma.application.findUnique({ where: { id: applicationId } });
  if (!application) {
    throw new NotFoundError(applicationId);
  }

  const fromStage = application.stage as PipelineStage;
  validateTransition(fromStage, toStage);

  const now = opts.now ?? new Date();
  const data: Prisma.ApplicationUpdateInput = { stage: toStage };

  switch (toStage) {
    case "SCREENING_SENT":
      if (application.screeningSentAt === null) data.screeningSentAt = now;
      break;
    case "FORM_FILLED":
      if (application.formFilledAt === null) data.formFilledAt = now;
      break;
    case "INTERVIEW_SCHEDULED": {
      const interviewAt = opts.interviewAt ?? application.interviewAt;
      if (!interviewAt) {
        throw new InterviewAtRequiredError();
      }
      data.interviewAt = interviewAt;
      break;
    }
    case "HIRED":
      if (application.decidedAt === null) data.decidedAt = now;
      if (application.hiringDecision === "PENDING") data.hiringDecision = "HIRE";
      break;
    case "REJECTED":
      if (application.decidedAt === null) data.decidedAt = now;
      if (application.hiringDecision === "PENDING") data.hiringDecision = "REJECT";
      break;
    case "ON_HOLD":
    default:
      // No timestamp or decision change.
      break;
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.application.update({ where: { id: applicationId }, data });
    await tx.stageHistory.create({
      data: {
        applicationId,
        fromStage,
        toStage,
        note: opts.note ?? null,
        changedAt: now,
      },
    });
    return updated;
  });
}
