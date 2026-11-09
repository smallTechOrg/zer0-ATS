import { describe, it, expect } from "vitest";
import {
  renderFeedbackDocText,
  renderSubmissionDocText,
  feedbackDocTitle,
  submissionDocTitle,
} from "@/lib/google/render-docs";

const TZ = "Asia/Kolkata";
// 2026-09-10T10:00Z = 15:30 IST; now = 2026-09-11T04:05Z = 09:35 IST
const INTERVIEW = new Date("2026-09-10T10:00:00.000Z");
const NOW = new Date("2026-09-11T04:05:00.000Z");

describe("renderFeedbackDocText", () => {
  it("renders the exact two-interviewer body incl. criteria, decision and marker line", () => {
    const text = renderFeedbackDocText({
      firstName: "Alice",
      lastName: "Smith",
      jobTitle: "AI Engineer",
      interviewAt: INTERVIEW,
      timezone: TZ,
      feedbacks: [
        {
          interviewerName: "Vivek",
          rating: 4,
          criteriaScores: { programming: 9, communication: 7 },
          notes: "Very strong.\nShip it.",
          submittedAt: new Date("2026-09-10T12:00:00.000Z"),
        },
        {
          interviewerName: "Sai",
          rating: 3,
          criteriaScores: {},
          notes: "Solid fundamentals.",
          submittedAt: new Date("2026-09-10T11:00:00.000Z"),
        },
      ],
      hiringDecision: "HIRE",
      hiringDecisionNotes: "Offer at L2",
      now: NOW,
    });

    expect(text).toBe(
      [
        "Alice Smith — Feedback",
        "Role: AI Engineer",
        "Interview: Thu, 10 Sep 2026 at 3:30 pm IST",
        "",
        // ordered by submittedAt → Sai (11:00) before Vivek (12:00)
        "## Sai",
        "Rating: 3/4 — Recommend",
        "Notes:",
        "Solid fundamentals.",
        "",
        "## Vivek",
        "Rating: 4/4 — Strongly Recommend",
        // criteria lines follow CRITERIA_KEYS order, only present keys
        "Communication: 7/10",
        "Programming: 9/10",
        "Notes:",
        "Very strong.",
        "Ship it.",
        "",
        "## Hiring Decision",
        "HIRE — Offer at L2",
        "",
        "Updated from Zer0-ATS on 11/09/2026 09:35 IST",
      ].join("\n")
    );
  });

  it("uses 'not scheduled', '-' for missing decision notes and no feedback sections when empty", () => {
    const text = renderFeedbackDocText({
      firstName: "Bob",
      lastName: "Jones",
      jobTitle: "Designer",
      interviewAt: null,
      timezone: TZ,
      feedbacks: [],
      hiringDecision: "PENDING",
      hiringDecisionNotes: null,
      now: NOW,
    });
    expect(text).toBe(
      "Bob Jones — Feedback\nRole: Designer\nInterview: not scheduled\n\n" +
        "## Hiring Decision\nPENDING — -\n\nUpdated from Zer0-ATS on 11/09/2026 09:35 IST"
    );
  });

  it("marker line is always the last line and matches the dd/MM/yyyy HH:mm <tz> shape", () => {
    const text = renderFeedbackDocText({
      firstName: "A",
      lastName: "B",
      jobTitle: "X",
      interviewAt: null,
      timezone: "UTC",
      feedbacks: [],
      hiringDecision: "HOLD",
      hiringDecisionNotes: "",
      now: new Date("2026-01-02T03:04:00.000Z"),
    });
    const last = text.split("\n").at(-1);
    expect(last).toMatch(/^Updated from Zer0-ATS on \d{2}\/\d{2}\/\d{4} \d{2}:\d{2} \S+$/);
    expect(last).toBe("Updated from Zer0-ATS on 02/01/2026 03:04 UTC");
    // Empty notes count as "not provided".
    expect(text).toContain("## Hiring Decision\nHOLD — -\n");
  });
});

describe("renderSubmissionDocText", () => {
  const answers = [
    { question: "Email address", answer: "a@x.com" },
    { question: "What would you build if you had 6 months?", answer: "A tutoring marketplace" },
    { question: "Years of experience", answer: "4" },
  ];

  it("renders assignment, the startup-idea answer and all Q/A pairs exactly", () => {
    const text = renderSubmissionDocText({
      firstName: "Alice",
      lastName: "Smith",
      jobTitle: "AI Engineer",
      assignmentText: "Build a tiny CRUD app.",
      answers,
    });
    expect(text).toBe(
      "Alice Smith — AI Engineer Live Assignment\n\n" +
        "Build a tiny CRUD app." +
        "\n\nCandidate's startup idea (from screening form):\n" +
        "A tutoring marketplace" +
        "\n\nAll screening answers:\n" +
        "Q: Email address\nA: a@x.com\n" +
        "Q: What would you build if you had 6 months?\nA: A tutoring marketplace\n" +
        "Q: Years of experience\nA: 4\n"
    );
  });

  it("falls back to '(not provided)' without a startup/build question and to '' for a null assignment", () => {
    const text = renderSubmissionDocText({
      firstName: "Bob",
      lastName: "Jones",
      jobTitle: "Designer",
      assignmentText: null,
      answers: [{ question: "Portfolio", answer: "http://p" }],
    });
    expect(text).toBe(
      "Bob Jones — Designer Live Assignment\n\n" +
        "" +
        "\n\nCandidate's startup idea (from screening form):\n(not provided)" +
        "\n\nAll screening answers:\nQ: Portfolio\nA: http://p\n"
    );
  });

  it("matches 'startup' case-insensitively and takes the first matching answer", () => {
    const text = renderSubmissionDocText({
      firstName: "C",
      lastName: "D",
      jobTitle: "J",
      assignmentText: "",
      answers: [
        { question: "Tell us about your STARTUP idea", answer: "first" },
        { question: "What would you build?", answer: "second" },
      ],
    });
    expect(text).toContain("(from screening form):\nfirst\n");
    // No answers at all → empty answers block.
    const empty = renderSubmissionDocText({ firstName: "C", lastName: "D", jobTitle: "J", assignmentText: "", answers: [] });
    expect(empty.endsWith("\n\nAll screening answers:\n")).toBe(true);
  });
});

describe("doc titles", () => {
  it("builds '<First Last> - Feedback' and '<First Last>' with collapsed whitespace", () => {
    expect(feedbackDocTitle("Alice", "Smith")).toBe("Alice Smith - Feedback");
    expect(feedbackDocTitle("  Sai ", "")).toBe("Sai - Feedback");
    expect(submissionDocTitle("Alice", "Smith")).toBe("Alice Smith");
    expect(submissionDocTitle("Bob", " van  Dyke ")).toBe("Bob van Dyke");
  });
});
