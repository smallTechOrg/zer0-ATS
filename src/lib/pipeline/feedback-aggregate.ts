/**
 * Pure helpers for InterviewFeedback: JSON parsing of `criteriaScores`, the
 * shared Zod field schema used by the feedback routes, and the never-stored
 * aggregate (spec/data.md → InterviewFeedback → Aggregate).
 *
 * No I/O here — the routes load rows from Prisma and pass them in.
 */
import { z } from "zod";
import { CRITERIA_KEYS, type CriteriaKey, type CriteriaScores } from "@/types/prisma-json";

export interface FeedbackSummary {
  count: number;
  /** Mean of `rating`, 2 decimals; null when there are no feedbacks. */
  averageRating: number | null;
  /** Number of feedbacks with rating >= 3 (Recommend / Strongly Recommend). */
  recommendCount: number;
  /** Mean per criterion over the feedbacks that supplied that key, 2 decimals. */
  perCriteriaAverage: Partial<Record<CriteriaKey, number>>;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

function isCriteriaKey(key: string): key is CriteriaKey {
  return (CRITERIA_KEYS as readonly string[]).includes(key);
}

/**
 * Parse a stored `criteriaScores` value (JSON string or already-parsed object)
 * into a clean CriteriaScores. Unknown keys and non-numeric values are dropped;
 * anything unparseable (invalid JSON, arrays, null) yields `{}`.
 */
export function parseCriteriaScores(raw: string | CriteriaScores | null | undefined): CriteriaScores {
  if (raw === null || raw === undefined) return {};

  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};

  const out: CriteriaScores = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (isCriteriaKey(key) && typeof v === "number" && Number.isFinite(v)) {
      out[key] = v;
    }
  }
  return out;
}

export function aggregateFeedback(
  rows: Array<{ rating: number; criteriaScores: string | CriteriaScores }>
): FeedbackSummary {
  const count = rows.length;
  if (count === 0) {
    return { count: 0, averageRating: null, recommendCount: 0, perCriteriaAverage: {} };
  }

  let ratingSum = 0;
  let recommendCount = 0;
  const sums: Partial<Record<CriteriaKey, { total: number; n: number }>> = {};

  for (const row of rows) {
    ratingSum += row.rating;
    if (row.rating >= 3) recommendCount += 1;

    const scores = parseCriteriaScores(row.criteriaScores);
    for (const key of CRITERIA_KEYS) {
      const v = scores[key];
      if (typeof v === "number") {
        const acc = sums[key] ?? { total: 0, n: 0 };
        acc.total += v;
        acc.n += 1;
        sums[key] = acc;
      }
    }
  }

  const perCriteriaAverage: Partial<Record<CriteriaKey, number>> = {};
  for (const key of CRITERIA_KEYS) {
    const acc = sums[key];
    if (acc && acc.n > 0) perCriteriaAverage[key] = round2(acc.total / acc.n);
  }

  return {
    count,
    averageRating: round2(ratingSum / count),
    recommendCount,
    perCriteriaAverage,
  };
}

// ─── Shared validation for POST / PUT feedback routes ────────────────────────

const criteriaShape = Object.fromEntries(
  CRITERIA_KEYS.map((k) => [k, z.number().int().min(0).max(10).optional()])
) as Record<CriteriaKey, z.ZodOptional<z.ZodNumber>>;

/** CriteriaScores object: only the eight known keys, each an optional int 0–10. */
export const CriteriaScoresSchema = z.object(criteriaShape).strict();

/** All feedback fields, required (POST). */
export const FeedbackInputSchema = z.object({
  interviewerName: z.string().trim().min(1).max(80),
  rating: z.number().int().min(1).max(4),
  criteriaScores: CriteriaScoresSchema.default({}),
  notes: z.string().trim().min(1),
  submittedAt: z.string().datetime({ offset: true }).optional(),
});

/** Same fields, all optional (PUT). */
export const FeedbackPatchSchema = z
  .object({
    interviewerName: z.string().trim().min(1).max(80).optional(),
    rating: z.number().int().min(1).max(4).optional(),
    criteriaScores: CriteriaScoresSchema.optional(),
    notes: z.string().trim().min(1).optional(),
    submittedAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export type FeedbackInput = z.infer<typeof FeedbackInputSchema>;
export type FeedbackPatch = z.infer<typeof FeedbackPatchSchema>;

/** Shape of a persisted InterviewFeedback row as returned by the API (criteriaScores parsed). */
export function serializeFeedback<T extends { criteriaScores: string }>(
  row: T
): Omit<T, "criteriaScores"> & { criteriaScores: CriteriaScores } {
  return { ...row, criteriaScores: parseCriteriaScores(row.criteriaScores) };
}
