import { describe, it, expect } from "vitest";
import {
  ALLOWED_TRANSITIONS,
  TERMINAL_STAGES,
  isTerminal,
  validateTransition,
  allowedNextStages,
  TransitionError,
} from "@/lib/pipeline/transitions";
import { PIPELINE_STAGES, type PipelineStage } from "@/types/prisma-json";

/** The Phase 4 matrix from spec/architecture.md → "Allowed stage transitions". */
const EXPECTED: Record<PipelineStage, PipelineStage[]> = {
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

const allowedPairs: [PipelineStage, PipelineStage][] = [];
const disallowedPairs: [PipelineStage, PipelineStage][] = [];
for (const from of PIPELINE_STAGES) {
  for (const to of PIPELINE_STAGES) {
    if (EXPECTED[from].includes(to)) allowedPairs.push([from, to]);
    else disallowedPairs.push([from, to]);
  }
}

describe("ALLOWED_TRANSITIONS", () => {
  it("covers every pipeline stage exactly", () => {
    expect(Object.keys(ALLOWED_TRANSITIONS).sort()).toEqual([...PIPELINE_STAGES].sort());
  });

  it("matches the spec matrix for every stage", () => {
    for (const stage of PIPELINE_STAGES) {
      expect([...ALLOWED_TRANSITIONS[stage]].sort()).toEqual([...EXPECTED[stage]].sort());
    }
  });

  it("REJECTED is reachable from every non-terminal stage", () => {
    for (const stage of PIPELINE_STAGES) {
      if (stage === "HIRED" || stage === "REJECTED") continue;
      expect(ALLOWED_TRANSITIONS[stage]).toContain("REJECTED");
    }
  });
});

describe("TERMINAL_STAGES / isTerminal", () => {
  it("terminal stages are exactly HIRED and REJECTED", () => {
    expect([...TERMINAL_STAGES].sort()).toEqual(["HIRED", "REJECTED"]);
  });

  it("isTerminal agrees with TERMINAL_STAGES for every stage", () => {
    for (const stage of PIPELINE_STAGES) {
      expect(isTerminal(stage)).toBe(stage === "HIRED" || stage === "REJECTED");
    }
  });
});

describe("validateTransition — allowed pairs", () => {
  expect(allowedPairs.length).toBe(20);
  for (const [from, to] of allowedPairs) {
    it(`allows ${from} → ${to}`, () => {
      expect(() => validateTransition(from, to)).not.toThrow();
    });
  }
});

describe("validateTransition — every other ordered pair", () => {
  // 9 × 9 = 81 ordered pairs, 20 allowed → 61 disallowed (self-transitions included)
  expect(disallowedPairs.length).toBe(81 - 20);
  for (const [from, to] of disallowedPairs) {
    const expectedCode = from === "HIRED" || from === "REJECTED" ? "TERMINAL_STAGE" : "INVALID_TRANSITION";
    it(`blocks ${from} → ${to} with ${expectedCode}`, () => {
      let caught: unknown;
      try {
        validateTransition(from, to);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(TransitionError);
      const err = caught as TransitionError;
      expect(err.code).toBe(expectedCode);
      expect(err.from).toBe(from);
      expect(err.to).toBe(to);
      expect(err.message).toContain(from);
      expect(err.message).toContain(to);
    });
  }
});

describe("allowedNextStages", () => {
  it("returns the matrix row for each stage (as a copy)", () => {
    for (const stage of PIPELINE_STAGES) {
      const next = allowedNextStages(stage);
      expect([...next].sort()).toEqual([...EXPECTED[stage]].sort());
      // Mutating the returned array must not affect the matrix.
      next.push("NEW");
      expect(ALLOWED_TRANSITIONS[stage]).toHaveLength(EXPECTED[stage].length);
    }
  });

  it("returns an empty list for terminal stages", () => {
    expect(allowedNextStages("HIRED")).toEqual([]);
    expect(allowedNextStages("REJECTED")).toEqual([]);
  });
});
