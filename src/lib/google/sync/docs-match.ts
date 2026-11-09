/**
 * Doc-title → candidate matching for `Candidate Submissions/` and
 * `Candidate Feedbacks/` (spec/data.md → Lifecycle: Sync, step 7). Pure.
 */
import { matchByTokens, nameTokens } from "@/lib/names";

export const ATS_FEEDBACK_MARKER = "Updated from Zer0-ATS";

/** Remove trailing ` - Feedback` / ` – Feedback` / ` Feedback` / ` - Resume` etc. */
export function stripDocTitle(title: string): string {
  return title
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .replace(/\s*[-–—]?\s*(feedback|resume|submission|assignment)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function matchDocTitleToCandidate(
  title: string,
  candidates: { id: string; firstName: string; lastName: string }[],
): { id: string } | "ambiguous" | null {
  const tokens = nameTokens(stripDocTitle(title));
  if (tokens.length === 0) return null;
  return matchByTokens(tokens, candidates);
}

/** True when the doc body carries the marker the ATS writes into mirrored docs. */
export function isAtsAuthoredFeedbackDoc(text: string): boolean {
  return text.includes(ATS_FEEDBACK_MARKER);
}
