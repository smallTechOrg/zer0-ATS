import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import type { LlmClient } from "@/lib/ai/client";

// Only the LLM transport is mocked; the real prompt template is read from disk.
vi.mock("@/lib/ai/client", () => ({
  llmClient: {
    chat: vi.fn(),
  } as LlmClient,
  renderPrompt: vi.fn((template: string, vars: Record<string, string>) =>
    template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "")
  ),
}));

const FIXTURES = path.resolve("/Users/sai/Workspace/Code/Zer0-ATS/tests/fixtures/docs");
const fixture = (name: string) => fs.readFileSync(path.join(FIXTURES, name), "utf-8");

const CTX = { candidateName: "Priya Sharma", jobTitle: "AI Engineer", fileId: "file-1" };

function llmJson(payload: unknown) {
  return { content: JSON.stringify(payload), usage: { promptTokens: 10, completionTokens: 20 } };
}

/** What a well-behaved LLM returns for feedback-doc-three-interviewers.txt */
const THREE_INTERVIEWERS_JSON = {
  feedbacks: [
    {
      interviewerName: "Sai",
      rating: 3,
      criteriaScores: { communication: 8, problemSolving: 7, programming: 9 },
      notes: "Solid fundamentals, explained her RAG pipeline clearly.",
    },
    {
      interviewerName: "Vivek",
      rating: 4,
      criteriaScores: { leadership: 6, systemDesign: 8 },
      notes: "Very strong system design round.",
    },
    {
      interviewerName: "Gunjan",
      rating: 4, // 8/10 → 4
      criteriaScores: { communication: 9, analyticsData: 7, leadership: null },
      notes: "Pleasant to talk to, clear about her motivations.",
    },
  ],
  hiringDecision: null,
  decisionNotes: null,
};

/** What the LLM returns for feedback-doc-messy.txt (before normalisation) */
const MESSY_JSON = {
  feedbacks: [
    {
      interviewerName: "",
      rating: 2,
      criteriaScores: { communication: 12, analyticsData: -1 },
      notes: "struggled with the SQL exercise, needed a lot of hints.",
    },
    {
      interviewerName: "sai",
      rating: 3,
      criteriaScores: { problemSolving: 6.4 },
      notes: "Good attitude, decent reasoning once she calmed down.",
    },
    {
      interviewerName: "Vivek",
      rating: null,
      criteriaScores: {},
      notes: "No rating given, ran out of time.",
    },
    {
      interviewerName: "  Sai  ",
      rating: 4,
      criteriaScores: { programming: 8 },
      notes: "Much better in the second round, clearly prepared. Would hire.",
    },
  ],
  hiringDecision: null,
  decisionNotes: null,
};

describe("isAtsAuthoredFeedbackText", () => {
  it("detects the ATS footer marker and nothing else", async () => {
    const { isAtsAuthoredFeedbackText, ATS_FEEDBACK_MARKER } = await import(
      "@/lib/ai/parse-feedback-doc"
    );
    expect(ATS_FEEDBACK_MARKER).toBe("Updated from Zer0-ATS");
    expect(isAtsAuthoredFeedbackText(fixture("feedback-doc-ats-authored.txt"))).toBe(true);
    expect(isAtsAuthoredFeedbackText(fixture("feedback-doc-three-interviewers.txt"))).toBe(false);
  });
});

describe("ParsedFeedbackDocSchema", () => {
  it("accepts the three-interviewer payload and defaults missing criteriaScores", async () => {
    const { ParsedFeedbackDocSchema } = await import("@/lib/ai/parse-feedback-doc");
    const result = ParsedFeedbackDocSchema.safeParse({
      feedbacks: [{ interviewerName: "Sai", rating: 3, notes: "ok" }],
      hiringDecision: "HOLD",
      decisionNotes: null,
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.feedbacks[0].criteriaScores).toEqual({});
  });

  it("accepts out-of-range criteria scores (clamped later in Step 4)", async () => {
    const { ParsedFeedbackDocSchema } = await import("@/lib/ai/parse-feedback-doc");
    const result = ParsedFeedbackDocSchema.safeParse({
      feedbacks: [
        { interviewerName: "Sai", rating: 2, criteriaScores: { communication: 12, analyticsData: -1 }, notes: "x" },
      ],
      hiringDecision: null,
      decisionNotes: null,
    });
    expect(result.success).toBe(true);
  });

  it("rejects an out-of-range rating, a bad decision enum, and >10 entries", async () => {
    const { ParsedFeedbackDocSchema } = await import("@/lib/ai/parse-feedback-doc");
    const base = { hiringDecision: null, decisionNotes: null };
    expect(
      ParsedFeedbackDocSchema.safeParse({
        ...base,
        feedbacks: [{ interviewerName: "Sai", rating: 7, criteriaScores: {}, notes: "" }],
      }).success
    ).toBe(false);
    expect(
      ParsedFeedbackDocSchema.safeParse({ feedbacks: [], hiringDecision: "MAYBE", decisionNotes: null })
        .success
    ).toBe(false);
    const eleven = Array.from({ length: 11 }, (_, i) => ({
      interviewerName: `I${i}`,
      rating: 3,
      criteriaScores: {},
      notes: "",
    }));
    expect(ParsedFeedbackDocSchema.safeParse({ ...base, feedbacks: eleven }).success).toBe(false);
  });
});

describe("normaliseParsedFeedback", () => {
  it("names unnamed sections, clamps criteria, keeps the last duplicate, drops null-rating with a warning", async () => {
    const { ParsedFeedbackDocSchema, normaliseParsedFeedback } = await import(
      "@/lib/ai/parse-feedback-doc"
    );
    const out = normaliseParsedFeedback(ParsedFeedbackDocSchema.parse(MESSY_JSON));

    expect(out.feedbacks.map((f) => f.interviewerName)).toEqual(["Interviewer 1", "Sai"]);

    const unnamed = out.feedbacks[0];
    expect(unnamed.rating).toBe(2);
    expect(unnamed.criteriaScores).toEqual({ communication: 10, analyticsData: 0 });

    const sai = out.feedbacks[1];
    expect(sai.rating).toBe(4);
    expect(sai.criteriaScores).toEqual({ programming: 8 });
    expect(sai.notes).toContain("second round");

    expect(out.warnings).toEqual(["no rating for Vivek"]);
  });

  it("silently drops entries with blank notes and null rating; rounds fractional criteria", async () => {
    const { ParsedFeedbackDocSchema, normaliseParsedFeedback } = await import(
      "@/lib/ai/parse-feedback-doc"
    );
    const out = normaliseParsedFeedback(
      ParsedFeedbackDocSchema.parse({
        feedbacks: [
          { interviewerName: "Ghost", rating: null, criteriaScores: {}, notes: "   " },
          { interviewerName: "gunjan  rao", rating: 3, criteriaScores: { leadership: 6.6, systemDesign: null }, notes: "fine" },
        ],
        hiringDecision: "REJECT",
        decisionNotes: "Not now",
      })
    );
    expect(out.warnings).toEqual([]);
    expect(out.feedbacks).toEqual([
      { interviewerName: "Gunjan rao", rating: 3, criteriaScores: { leadership: 7 }, notes: "fine" },
    ]);
    expect(out.hiringDecision).toBe("REJECT");
    expect(out.decisionNotes).toBe("Not now");
  });
});

describe("parseFeedbackDoc", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null for an empty doc without calling the LLM", async () => {
    const { llmClient } = await import("@/lib/ai/client");
    const { parseFeedbackDoc } = await import("@/lib/ai/parse-feedback-doc");
    await expect(parseFeedbackDoc(fixture("feedback-doc-empty.txt"), CTX)).resolves.toBeNull();
    expect(llmClient.chat).not.toHaveBeenCalled();
  });

  it("returns null for an ATS-authored doc without calling the LLM", async () => {
    const { llmClient } = await import("@/lib/ai/client");
    const { parseFeedbackDoc } = await import("@/lib/ai/parse-feedback-doc");
    await expect(parseFeedbackDoc(fixture("feedback-doc-ats-authored.txt"), CTX)).resolves.toBeNull();
    expect(llmClient.chat).not.toHaveBeenCalled();
  });

  it("parses three interviewers with names {Sai, Vivek, Gunjan} and ratings in 1..4", async () => {
    const { llmClient } = await import("@/lib/ai/client");
    const { parseFeedbackDoc } = await import("@/lib/ai/parse-feedback-doc");
    vi.mocked(llmClient.chat).mockResolvedValueOnce(llmJson(THREE_INTERVIEWERS_JSON));

    const out = await parseFeedbackDoc(fixture("feedback-doc-three-interviewers.txt"), CTX);
    expect(out).not.toBeNull();
    expect(out!.feedbacks).toHaveLength(3);
    expect(new Set(out!.feedbacks.map((f) => f.interviewerName))).toEqual(
      new Set(["Sai", "Vivek", "Gunjan"])
    );
    for (const f of out!.feedbacks) {
      expect(f.rating).toBeGreaterThanOrEqual(1);
      expect(f.rating).toBeLessThanOrEqual(4);
    }
    expect(out!.feedbacks[2].criteriaScores).toEqual({ communication: 9, analyticsData: 7 });
    expect(out!.hiringDecision).toBeNull();
    expect(out!.warnings).toEqual([]);

    // Prompt is rendered from the real template with the doc + ctx injected; options per spec.
    const [prompt, options] = vi.mocked(llmClient.chat).mock.calls[0];
    expect(prompt).toContain("Candidate: Priya Sharma");
    expect(prompt).toContain("Role: AI Engineer");
    expect(prompt).toContain("## Gunjan");
    expect(options).toEqual({ temperature: 0, maxTokens: 2500, responseFormat: "json_object" });
  });

  it("returns the hiring decision from the single-interviewer doc", async () => {
    const { llmClient } = await import("@/lib/ai/client");
    const { parseFeedbackDoc } = await import("@/lib/ai/parse-feedback-doc");
    vi.mocked(llmClient.chat).mockResolvedValueOnce(
      llmJson({
        feedbacks: [
          {
            interviewerName: "Vivek",
            rating: 4,
            criteriaScores: { gtmStrategy: 9, communication: 8 },
            notes: "Excellent grasp of go-to-market for grassroots programs.",
          },
        ],
        hiringDecision: "HIRE",
        decisionNotes: "great fit",
      })
    );

    const out = await parseFeedbackDoc(fixture("feedback-doc-single-with-decision.txt"), {
      candidateName: "Rahul Verma",
      jobTitle: "Product Manager",
    });
    expect(out?.hiringDecision).toBe("HIRE");
    expect(out?.decisionNotes).toBe("great fit");
    expect(out?.feedbacks).toHaveLength(1);
    expect(out?.feedbacks[0].criteriaScores).toEqual({ gtmStrategy: 9, communication: 8 });
  });

  it("normalises the messy doc end-to-end", async () => {
    const { llmClient } = await import("@/lib/ai/client");
    const { parseFeedbackDoc } = await import("@/lib/ai/parse-feedback-doc");
    vi.mocked(llmClient.chat).mockResolvedValueOnce(llmJson(MESSY_JSON));

    const out = await parseFeedbackDoc(fixture("feedback-doc-messy.txt"), {
      candidateName: "Anita Desai",
      jobTitle: "Data Analyst",
    });
    expect(out!.feedbacks.map((f) => f.interviewerName)).toEqual(["Interviewer 1", "Sai"]);
    expect(out!.feedbacks[0].criteriaScores).toEqual({ communication: 10, analyticsData: 0 });
    expect(out!.feedbacks[1].rating).toBe(4);
    expect(out!.warnings).toEqual(["no rating for Vivek"]);
  });

  it("returns null when the LLM returns invalid JSON", async () => {
    const { llmClient } = await import("@/lib/ai/client");
    const { parseFeedbackDoc } = await import("@/lib/ai/parse-feedback-doc");
    vi.mocked(llmClient.chat).mockResolvedValueOnce({
      content: "Sure! Here is the feedback: {not json",
      usage: { promptTokens: 1, completionTokens: 1 },
    });
    await expect(
      parseFeedbackDoc(fixture("feedback-doc-three-interviewers.txt"), CTX)
    ).resolves.toBeNull();
  });

  it("returns null when the LLM returns a rating outside 1..4 (schema failure)", async () => {
    const { llmClient } = await import("@/lib/ai/client");
    const { parseFeedbackDoc } = await import("@/lib/ai/parse-feedback-doc");
    vi.mocked(llmClient.chat).mockResolvedValueOnce(
      llmJson({
        feedbacks: [{ interviewerName: "Sai", rating: 7, criteriaScores: {}, notes: "x" }],
        hiringDecision: null,
        decisionNotes: null,
      })
    );
    await expect(
      parseFeedbackDoc(fixture("feedback-doc-three-interviewers.txt"), CTX)
    ).resolves.toBeNull();
  });

  it("throws AiFeedbackParseError (carrying fileId) when the LLM transport fails", async () => {
    const { llmClient } = await import("@/lib/ai/client");
    const { parseFeedbackDoc, AiFeedbackParseError } = await import("@/lib/ai/parse-feedback-doc");
    vi.mocked(llmClient.chat).mockRejectedValueOnce(new Error("503 upstream"));

    const promise = parseFeedbackDoc(fixture("feedback-doc-three-interviewers.txt"), CTX);
    await expect(promise).rejects.toBeInstanceOf(AiFeedbackParseError);
    await promise.catch((e: unknown) => {
      expect(e).toBeInstanceOf(AiFeedbackParseError);
      if (e instanceof AiFeedbackParseError) {
        expect(e.fileId).toBe("file-1");
        expect(e.message).toContain("503 upstream");
      }
    });
  });

  it("truncates the doc text to 30 000 characters before rendering the prompt", async () => {
    const { llmClient } = await import("@/lib/ai/client");
    const { parseFeedbackDoc, FEEDBACK_DOC_MAX_CHARS } = await import("@/lib/ai/parse-feedback-doc");
    vi.mocked(llmClient.chat).mockResolvedValueOnce(
      llmJson({ feedbacks: [], hiringDecision: null, decisionNotes: null })
    );

    // Distinct 5-char tokens so the cut point is detectable.
    const body = Array.from({ length: 7000 }, (_, i) => `t${String(i).padStart(4, "0")}`).join("");
    expect(body.length).toBe(35_000);

    const out = await parseFeedbackDoc(body, CTX);
    expect(out).toEqual({ feedbacks: [], hiringDecision: null, decisionNotes: null, warnings: [] });

    const template = fs.readFileSync(
      "/Users/sai/Workspace/Code/Zer0-ATS/src/prompts/parse-feedback-doc.txt",
      "utf-8"
    );
    const templateWithoutVars = template
      .replace("{{candidate_name}}", CTX.candidateName)
      .replace("{{job_title}}", CTX.jobTitle)
      .replace("{{doc_text}}", "");

    const [prompt] = vi.mocked(llmClient.chat).mock.calls[0];
    expect(prompt.length).toBe(templateWithoutVars.length + FEEDBACK_DOC_MAX_CHARS);
    expect(prompt).toContain(body.slice(0, FEEDBACK_DOC_MAX_CHARS));
    expect(prompt).not.toContain("t6000"); // the 30 001st char onward is gone
    expect(prompt.endsWith(body.slice(FEEDBACK_DOC_MAX_CHARS - 5, FEEDBACK_DOC_MAX_CHARS) + "\n")).toBe(true);
  });
});
