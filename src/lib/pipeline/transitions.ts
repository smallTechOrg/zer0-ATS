import type { PipelineStage } from "@/types/prisma-json";

export const ALLOWED_TRANSITIONS: Record<PipelineStage, PipelineStage[]> = {
  APPLIED: ["SCREENING", "SHORTLISTED", "REJECTED"],
  SCREENING: ["SHORTLISTED", "REJECTED"],
  SHORTLISTED: ["INTERVIEW_SCHEDULED", "REJECTED"],
  INTERVIEW_SCHEDULED: ["HIRED", "REJECTED"],
  HIRED: [],
  REJECTED: [],
};

export class TransitionError extends Error {
  constructor(from: PipelineStage, to: PipelineStage) {
    super(`Invalid transition from ${from} to ${to}`);
    this.name = "TransitionError";
  }
}

export function validateTransition(from: PipelineStage, to: PipelineStage): void {
  const allowed = ALLOWED_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new TransitionError(from, to);
  }
}

/**
 * Returns the EmailType that should be triggered when transitioning to a given stage,
 * or null if no email should be sent.
 * Phase 1: email sending is not implemented — this is a placeholder for Phase 2.
 */
export function getEmailTrigger(toStage: PipelineStage): string | null {
  if (toStage === "SHORTLISTED") return "SHORTLIST";
  return null;
}
