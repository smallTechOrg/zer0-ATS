/**
 * Plain-text bodies of the Drive docs the ATS writes (spec/data.md →
 * "Lifecycle: Feedback mirroring and submission doc"). PURE: no I/O, no clock —
 * the caller passes `now`, so the output is deterministic and unit-testable.
 */
import { ATS_FEEDBACK_MARKER } from "@/lib/ai/parse-feedback-doc";
import { formatInterviewDateTime } from "@/lib/email/send-email";
import { formatSheetDateTime } from "@/lib/google/sync/dates";
import { fullName } from "@/lib/names";
import {
  CRITERIA_KEYS,
  CRITERIA_LABELS,
  RATING_LABELS,
  type CriteriaScores,
  type FormAnswer,
} from "@/types/prisma-json";

export interface FeedbackDocFeedback {
  interviewerName: string;
  rating: number;
  criteriaScores: CriteriaScores;
  notes: string;
  submittedAt: Date;
}

export interface FeedbackDocInput {
  firstName: string;
  lastName: string;
  jobTitle: string;
  interviewAt: Date | null;
  timezone: string;
  feedbacks: FeedbackDocFeedback[];
  hiringDecision: string;
  hiringDecisionNotes: string | null;
  now: Date;
}

export interface SubmissionDocInput {
  firstName: string;
  lastName: string;
  jobTitle: string;
  assignmentText: string | null;
  answers: FormAnswer[];
}

/** Regex selecting the "startup idea" screening answer. */
const STARTUP_QUESTION_RE = /startup|build/i;

/**
 * Short timezone name (e.g. "IST", "UTC", "BST"); falls back to the
 * "GMT+5:30"-style offset when ICU has no abbreviation for the zone.
 * Mirrors the private helper used for {{interview_datetime}} in emails.
 */
function shortTimeZoneName(date: Date, timeZone: string): string {
  let offsetName = "";
  for (const locale of ["en-US", "en-GB", "en-IN"]) {
    let name = "";
    try {
      name =
        new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "short" })
          .formatToParts(date)
          .find((p) => p.type === "timeZoneName")?.value ?? "";
    } catch {
      return "UTC";
    }
    if (!name) continue;
    if (/^(GMT|UTC)[+-]/.test(name)) {
      offsetName = offsetName || name;
      continue;
    }
    return name;
  }
  return offsetName;
}

function ratingLabel(rating: number): string {
  const r = Math.round(rating);
  return r === 1 || r === 2 || r === 3 || r === 4 ? RATING_LABELS[r] : "";
}

/** `"<First Last> - Feedback"` — the doc title in Candidate Feedbacks/. */
export function feedbackDocTitle(firstName: string, lastName: string): string {
  return `${fullName(firstName, lastName)} - Feedback`;
}

/** `"<First Last>"` — the doc title in Candidate Submissions/. */
export function submissionDocTitle(firstName: string, lastName: string): string {
  return fullName(firstName, lastName);
}

/** The marker line the sync uses to recognise ATS-authored docs (always the last line). */
export function feedbackMarkerLine(now: Date, timezone: string): string {
  return `${ATS_FEEDBACK_MARKER} on ${formatSheetDateTime(now, timezone)} ${shortTimeZoneName(now, timezone)}`;
}

export function renderFeedbackDocText(input: FeedbackDocInput): string {
  const name = fullName(input.firstName, input.lastName);
  const interview = input.interviewAt
    ? formatInterviewDateTime(input.interviewAt, input.timezone)
    : "not scheduled";

  let out = `${name} — Feedback\nRole: ${input.jobTitle}\nInterview: ${interview}\n\n`;

  const ordered = [...input.feedbacks].sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime());
  for (const fb of ordered) {
    out += `## ${fb.interviewerName}\n`;
    out += `Rating: ${fb.rating}/4 — ${ratingLabel(fb.rating)}\n`;
    for (const key of CRITERIA_KEYS) {
      const value = fb.criteriaScores[key];
      if (typeof value === "number") out += `${CRITERIA_LABELS[key]}: ${value}/10\n`;
    }
    out += `Notes:\n${fb.notes}\n\n`;
  }

  const decisionNotes = input.hiringDecisionNotes?.trim() ? input.hiringDecisionNotes.trim() : "-";
  out += `## Hiring Decision\n${input.hiringDecision} — ${decisionNotes}\n\n`;
  out += feedbackMarkerLine(input.now, input.timezone);
  return out;
}

export function renderSubmissionDocText(input: SubmissionDocInput): string {
  const name = fullName(input.firstName, input.lastName);
  const idea = input.answers.find((a) => STARTUP_QUESTION_RE.test(a.question))?.answer ?? "(not provided)";

  let out = `${name} — ${input.jobTitle} Live Assignment\n\n`;
  out += input.assignmentText ?? "";
  out += `\n\nCandidate's startup idea (from screening form):\n${idea}`;
  out += "\n\nAll screening answers:\n";
  for (const a of input.answers) out += `Q: ${a.question}\nA: ${a.answer}\n`;
  return out;
}
