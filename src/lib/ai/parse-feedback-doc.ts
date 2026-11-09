import fs from "fs";
import path from "path";
import { z } from "zod";
import { llmClient, renderPrompt } from "@/lib/ai/client";
import { config } from "@/lib/config";
import { logger } from "@/lib/logger";
import { CRITERIA_KEYS, type CriteriaScores } from "@/types/prisma-json";

const PROMPT_PATH = path.join(process.cwd(), "src/prompts/parse-feedback-doc.txt");

/** Maximum number of doc characters sent to the LLM (spec/agent.md → Capability 3, Step 0). */
export const FEEDBACK_DOC_MAX_CHARS = 30_000;

/** Minimum trimmed length below which a doc is considered empty (no LLM call). */
export const FEEDBACK_DOC_MIN_CHARS = 20;

// ─── ATS-authored marker (local pre-check; mirrors the Drive renderer's footer) ─

export const ATS_FEEDBACK_MARKER = "Updated from Zer0-ATS";

/**
 * True when the text was rendered by Zer0-ATS itself (footer marker present).
 * Such docs are never parsed back — they would only echo our own data.
 */
export function isAtsAuthoredFeedbackText(text: string): boolean {
  return text.includes(ATS_FEEDBACK_MARKER);
}

// ─── Zod guardrail (spec/agent.md → ParsedFeedbackDocSchema) ──────────────────
//
// Leniency note: the spec declares each criteria score as `min(0).max(10)` AND
// asks Step 4 to "clamp 0–10". A hard bound at the boundary would reject the
// whole doc for a single "12/10", making the clamp unreachable. We therefore
// accept any finite number here and clamp deterministically in Step 4.
// `rating` stays strict (1–4 integer or null) — an out-of-range rating is a
// real extraction failure and the doc is reported as unparseable.

const criteriaScore = () => z.number().finite().nullable().optional();

const CriteriaScoresSchema = z.object({
  communication: criteriaScore(),
  leadership: criteriaScore(),
  problemDesign: criteriaScore(),
  problemSolving: criteriaScore(),
  programming: criteriaScore(),
  systemDesign: criteriaScore(),
  gtmStrategy: criteriaScore(),
  analyticsData: criteriaScore(),
});

export const ParsedFeedbackDocSchema = z.object({
  feedbacks: z
    .array(
      z.object({
        interviewerName: z.string(),
        rating: z.number().int().min(1).max(4).nullable(),
        criteriaScores: CriteriaScoresSchema.default({}),
        notes: z.string(),
      })
    )
    .max(10),
  hiringDecision: z.enum(["HIRE", "REJECT", "HOLD"]).nullable(),
  decisionNotes: z.string().nullable(),
});

export type ParsedFeedbackDoc = z.infer<typeof ParsedFeedbackDocSchema>;
export type ParsedFeedbackEntry = ParsedFeedbackDoc["feedbacks"][number];

// ─── Normalised output ────────────────────────────────────────────────────────

export type FeedbackRating = 1 | 2 | 3 | 4;

export interface NormalisedFeedbackEntry {
  interviewerName: string;
  rating: FeedbackRating;
  criteriaScores: CriteriaScores;
  notes: string;
}

export interface NormalisedFeedbackDoc {
  feedbacks: NormalisedFeedbackEntry[];
  hiringDecision: "HIRE" | "REJECT" | "HOLD" | null;
  decisionNotes: string | null;
  /** Deterministic notes for the sync report (e.g. "no rating for Vivek"). */
  warnings: string[];
}

// ─── Errors ───────────────────────────────────────────────────────────────────

/** Transport-level LLM failure (after the client's own retry/fallback). */
export class AiFeedbackParseError extends Error {
  public readonly fileId?: string;

  constructor(message: string, fileId?: string) {
    super(message);
    this.name = "AiFeedbackParseError";
    this.fileId = fileId;
  }
}

// ─── Step 4: deterministic normalisation (pure) ───────────────────────────────

function cleanName(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (collapsed.length === 0) return "";
  return collapsed.charAt(0).toUpperCase() + collapsed.slice(1);
}

function clampCriteria(scores: ParsedFeedbackEntry["criteriaScores"]): CriteriaScores {
  const out: CriteriaScores = {};
  for (const key of CRITERIA_KEYS) {
    const value = scores[key];
    if (typeof value !== "number" || Number.isNaN(value)) continue;
    out[key] = Math.round(Math.min(10, Math.max(0, value)));
  }
  return out;
}

function isRating(n: number): n is FeedbackRating {
  return n === 1 || n === 2 || n === 3 || n === 4;
}

/**
 * Post-validation normalisation (spec/agent.md → Capability 3, Step 4):
 * - drop entries with blank notes AND null rating (silently)
 * - drop entries with null rating but notes present (warning "no rating for <name>")
 * - interviewerName: trim, collapse whitespace, Title-case first letter; empty → "Interviewer N"
 * - criteriaScores: clamp 0–10, round to integer, drop nulls
 * - dedupe by interviewerName (case-insensitive): keep the LAST occurrence
 */
export function normaliseParsedFeedback(parsed: ParsedFeedbackDoc): NormalisedFeedbackDoc {
  const warnings: string[] = [];
  const byName = new Map<string, NormalisedFeedbackEntry>();
  let unnamedCounter = 0;

  for (const entry of parsed.feedbacks) {
    const notes = entry.notes.trim();
    let name = cleanName(entry.interviewerName);
    if (name.length === 0) {
      unnamedCounter += 1;
      name = `Interviewer ${unnamedCounter}`;
    }

    if (entry.rating === null) {
      if (notes.length > 0) warnings.push(`no rating for ${name}`);
      continue;
    }
    if (!isRating(entry.rating)) continue; // unreachable after Zod, kept for the type guard

    const key = name.toLowerCase();
    // Keep the LAST occurrence: delete first so insertion order reflects the last one.
    byName.delete(key);
    byName.set(key, {
      interviewerName: name,
      rating: entry.rating,
      criteriaScores: clampCriteria(entry.criteriaScores),
      notes,
    });
  }

  return {
    feedbacks: [...byName.values()],
    hiringDecision: parsed.hiringDecision,
    decisionNotes: parsed.decisionNotes,
    warnings,
  };
}

// ─── Main export ─────────────────────────────────────────────────────────────

export interface ParseFeedbackDocContext {
  candidateName: string;
  jobTitle: string;
  fileId?: string;
  syncRunId?: string;
  jobId?: string;
}

/**
 * Extract structured interview feedback from a Drive doc's plain text.
 *
 * Returns `null` for an empty doc, an ATS-authored doc, or an unparseable LLM
 * response (the sync records "unparseable" and does not retry until the doc
 * changes). Throws `AiFeedbackParseError` on LLM transport failure so the sync
 * can leave `feedbackDocParsedModifiedTime` unchanged and retry next run.
 */
export async function parseFeedbackDoc(
  docText: string,
  ctx: ParseFeedbackDocContext
): Promise<NormalisedFeedbackDoc | null> {
  const start = Date.now();
  const logCtx = { fileId: ctx.fileId, syncRunId: ctx.syncRunId, jobId: ctx.jobId };

  // Step 0: pre-checks (no LLM)
  let text = docText.trim();
  if (text.length < FEEDBACK_DOC_MIN_CHARS) {
    logger.info(
      { operation: "ai.parse-feedback-doc", ...logCtx, length: text.length },
      "Feedback doc empty; skipped"
    );
    return null;
  }
  if (isAtsAuthoredFeedbackText(text)) {
    logger.info(
      { operation: "ai.parse-feedback-doc", ...logCtx },
      "Feedback doc is ATS-authored; skipped"
    );
    return null;
  }
  if (text.length > FEEDBACK_DOC_MAX_CHARS) {
    logger.warn(
      {
        operation: "ai.parse-feedback-doc",
        ...logCtx,
        originalLength: text.length,
        truncatedTo: FEEDBACK_DOC_MAX_CHARS,
      },
      "Feedback doc truncated before LLM call"
    );
    text = text.slice(0, FEEDBACK_DOC_MAX_CHARS);
  }

  // Step 1: prompt
  const promptTemplate = fs.readFileSync(PROMPT_PATH, "utf-8");
  const prompt = renderPrompt(promptTemplate, {
    candidate_name: ctx.candidateName,
    job_title: ctx.jobTitle,
    doc_text: text,
  });

  // Step 2: LLM call
  let result: { content: string; usage: { promptTokens: number; completionTokens: number } };
  try {
    result = await llmClient.chat(prompt, {
      temperature: 0,
      maxTokens: 2500,
      responseFormat: "json_object",
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger.error(
      {
        operation: "ai.parse-feedback-doc",
        ...logCtx,
        durationMs: Date.now() - start,
        error: { code: "LLM_FAILURE", message: msg },
      },
      "AI feedback doc parse failed"
    );
    throw new AiFeedbackParseError(msg, ctx.fileId);
  }

  logger.info(
    {
      operation: "ai.parse-feedback-doc",
      provider: config.OPENAI_API_KEY ? "openai" : "gemini",
      model: config.OPENAI_API_KEY ? config.OPENAI_MODEL : config.GEMINI_MODEL,
      ...logCtx,
      durationMs: Date.now() - start,
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
    },
    "Feedback doc parsed by AI"
  );

  // Step 3: guardrail
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(result.content);
  } catch {
    logger.warn(
      { operation: "ai.parse-feedback-doc", ...logCtx, rawResponse: result.content.slice(0, 200) },
      "LLM returned invalid JSON for feedback doc"
    );
    return null;
  }

  const validated = ParsedFeedbackDocSchema.safeParse(parsedJson);
  if (!validated.success) {
    logger.warn(
      {
        operation: "ai.parse-feedback-doc",
        ...logCtx,
        issues: validated.error.issues,
        rawResponse: result.content.slice(0, 200),
      },
      "LLM feedback output failed schema validation"
    );
    return null;
  }

  // Steps 4–5
  const normalised = normaliseParsedFeedback(validated.data);
  logger.info(
    {
      operation: "ai.parse-feedback-doc",
      ...logCtx,
      feedbacks: normalised.feedbacks.length,
      hiringDecision: normalised.hiringDecision,
      warnings: normalised.warnings,
    },
    "Feedback doc normalised"
  );
  return normalised;
}
