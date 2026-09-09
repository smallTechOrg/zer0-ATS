import { describe, it, expect } from "vitest";
import {
  ATS_FEEDBACK_MARKER,
  isAtsAuthoredFeedbackDoc,
  matchDocTitleToCandidate,
  stripDocTitle,
} from "@/lib/google/sync/docs-match";

const candidates = [
  { id: "c-test", firstName: "Test", lastName: "Candidate" },
  { id: "c-ananya", firstName: "Ananya", lastName: "Sharma" },
  { id: "c-rahul-v", firstName: "Rahul", lastName: "Verma" },
  { id: "c-rahul-s", firstName: "Rahul", lastName: "Sharma" },
  { id: "c-meera", firstName: "Meera", lastName: "" },
];

describe("stripDocTitle", () => {
  it("removes the trailing Feedback / Resume suffix in its usual spellings", () => {
    expect(stripDocTitle("Test Candidate - Feedback")).toBe("Test Candidate");
    expect(stripDocTitle("Test Candidate – Feedback")).toBe("Test Candidate");
    expect(stripDocTitle("Test Candidate Feedback")).toBe("Test Candidate");
    expect(stripDocTitle("Test Candidate - Resume")).toBe("Test Candidate");
    expect(stripDocTitle("Test Candidate - Submission")).toBe("Test Candidate");
    expect(stripDocTitle("  Ananya   Sharma  ")).toBe("Ananya Sharma");
  });
});

describe("matchDocTitleToCandidate", () => {
  it("matches feedback and submission doc titles to the right candidate", () => {
    expect(matchDocTitleToCandidate("Test Candidate - Feedback", candidates)).toEqual({ id: "c-test" });
    expect(matchDocTitleToCandidate("Ananya Sharma - Submission", candidates)).toEqual({ id: "c-ananya" });
    expect(matchDocTitleToCandidate("Feedback - Rahul Verma", candidates)).toEqual({ id: "c-rahul-v" });
  });

  it("matches on the first name alone only for candidates without a last name", () => {
    expect(matchDocTitleToCandidate("Meera - Feedback", candidates)).toEqual({ id: "c-meera" });
    expect(matchDocTitleToCandidate("Ananya - Feedback", candidates)).toBeNull();
  });

  it("returns 'ambiguous' when several candidates match and null when none do", () => {
    expect(matchDocTitleToCandidate("Rahul Sharma Verma - Feedback", candidates)).toBe("ambiguous");
    expect(matchDocTitleToCandidate("Nobody Known - Feedback", candidates)).toBeNull();
    expect(matchDocTitleToCandidate("Feedback", candidates)).toBeNull();
    expect(matchDocTitleToCandidate("", candidates)).toBeNull();
  });
});

describe("isAtsAuthoredFeedbackDoc", () => {
  it("detects the marker anywhere in the body", () => {
    expect(ATS_FEEDBACK_MARKER).toBe("Updated from Zer0-ATS");
    expect(isAtsAuthoredFeedbackDoc(`Interviewer: Sai\nRating: 3\n\n${ATS_FEEDBACK_MARKER} on 08/09/2026`)).toBe(true);
    expect(isAtsAuthoredFeedbackDoc("Interviewer: Sai\nRating: 3")).toBe(false);
    expect(isAtsAuthoredFeedbackDoc("")).toBe(false);
  });
});
