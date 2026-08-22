import { describe, it, expect } from "vitest";
import {
  ALLOWED_TRANSITIONS,
  validateTransition,
  TransitionError,
  getEmailTrigger,
} from "@/lib/pipeline/transitions";
import type { PipelineStage } from "@/types/prisma-json";

describe("ALLOWED_TRANSITIONS", () => {
  it("defines all pipeline stages", () => {
    const stages: PipelineStage[] = [
      "APPLIED",
      "SCREENING",
      "SHORTLISTED",
      "INTERVIEW_SCHEDULED",
      "HIRED",
      "REJECTED",
    ];
    for (const stage of stages) {
      expect(ALLOWED_TRANSITIONS).toHaveProperty(stage);
    }
  });

  it("HIRED and REJECTED are terminal", () => {
    expect(ALLOWED_TRANSITIONS.HIRED).toHaveLength(0);
    expect(ALLOWED_TRANSITIONS.REJECTED).toHaveLength(0);
  });
});

describe("validateTransition", () => {
  const validTransitions: [PipelineStage, PipelineStage][] = [
    ["APPLIED", "SCREENING"],
    ["APPLIED", "SHORTLISTED"],
    ["APPLIED", "REJECTED"],
    ["SCREENING", "SHORTLISTED"],
    ["SCREENING", "REJECTED"],
    ["SHORTLISTED", "INTERVIEW_SCHEDULED"],
    ["SHORTLISTED", "REJECTED"],
    ["INTERVIEW_SCHEDULED", "HIRED"],
    ["INTERVIEW_SCHEDULED", "REJECTED"],
  ];

  for (const [from, to] of validTransitions) {
    it(`allows ${from} → ${to}`, () => {
      expect(() => validateTransition(from, to)).not.toThrow();
    });
  }

  const invalidTransitions: [PipelineStage, PipelineStage][] = [
    ["APPLIED", "INTERVIEW_SCHEDULED"],
    ["APPLIED", "HIRED"],
    ["SCREENING", "APPLIED"],
    ["SHORTLISTED", "APPLIED"],
    ["HIRED", "APPLIED"],
    ["HIRED", "REJECTED"],
    ["REJECTED", "APPLIED"],
    ["REJECTED", "SCREENING"],
    ["INTERVIEW_SCHEDULED", "APPLIED"],
    ["INTERVIEW_SCHEDULED", "SCREENING"],
  ];

  for (const [from, to] of invalidTransitions) {
    it(`blocks ${from} → ${to}`, () => {
      expect(() => validateTransition(from, to)).toThrow(TransitionError);
    });
  }

  it("throws TransitionError with descriptive message", () => {
    expect(() => validateTransition("HIRED", "APPLIED")).toThrow(
      "Invalid transition from HIRED to APPLIED"
    );
  });
});

describe("getEmailTrigger", () => {
  it("returns SHORTLIST for SHORTLISTED stage", () => {
    expect(getEmailTrigger("SHORTLISTED")).toBe("SHORTLIST");
  });

  it("returns null for all other stages", () => {
    const stages: PipelineStage[] = [
      "APPLIED",
      "SCREENING",
      "INTERVIEW_SCHEDULED",
      "HIRED",
      "REJECTED",
    ];
    for (const stage of stages) {
      expect(getEmailTrigger(stage)).toBeNull();
    }
  });
});
