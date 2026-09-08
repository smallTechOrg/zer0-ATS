/**
 * TypeScript interfaces for Prisma JSON fields (stored as String in SQLite,
 * parsed at application layer) plus the string-enum unions and their runtime
 * constant arrays (used by Zod `z.enum(...)` in routes and by UI lists).
 *
 * NOTE: Prisma 5.x with SQLite does not support the Json scalar or native
 * enums. These types enforce correct values via Zod at API boundaries.
 * Source of truth: spec/architecture.md → "JSON field TypeScript interfaces".
 */

// ─── JSON field types ─────────────────────────────────────────────────────────

export interface ExperienceEntry {
  company: string;
  title: string;
  startDate: string;       // "YYYY-MM" or "YYYY"
  endDate: string | null;  // null = current role
  description: string | null;
}

export interface EducationEntry {
  institution: string;
  degree: string | null;
  field: string | null;
  graduationYear: number | null;
}

export interface NotableProject {
  name: string;
  description: string | null;
  url: string | null;
}

export interface FormAnswer {
  question: string;        // sheet header text verbatim
  answer: string;
}

export interface CriteriaScores {
  communication?: number;  // 0–10
  leadership?: number;
  problemDesign?: number;
  problemSolving?: number;
  programming?: number;
  systemDesign?: number;
  gtmStrategy?: number;
  analyticsData?: number;
}

export interface ImportReport {
  dryRun: boolean;
  created: number;                 // applications created
  updated: number;                 // applications updated
  skipped: number;                 // rows with no usable email / duplicate rows
  formResponsesImported: number;
  resumesLinked: number;
  submissionDocsLinked: number;
  feedbackDocsLinked: number;
  feedbackRowsParsed: number;
  unmatchedDocs: { folder: "submissions" | "feedbacks" | "resumes"; fileId: string; title: string }[];
  unmatchedFormRows: { rowIndex: number; email: string }[];
  errors: { rowIndex?: number; email?: string; fileId?: string; message: string }[];
}

export interface FormSyncReport {
  jobId: string;
  rowsRead: number;
  matched: number;
  createdResponses: number;
  updatedResponses: number;
  unchanged: number;
  transitioned: number;            // SCREENING_SENT → FORM_FILLED
  rescored: number;
  unmatched: { rowIndex: number; email: string }[];
  errors: { rowIndex?: number; message: string }[];
}

// ─── Enum string literal types ────────────────────────────────────────────────

export type JobStatus = "OPEN" | "CLOSED" | "ARCHIVED";

export type PipelineStage =
  | "NEW"
  | "SCREENING_SENT"
  | "FORM_FILLED"
  | "ON_HOLD"
  | "SHORTLISTED"
  | "INTERVIEW_SCHEDULED"
  | "HIRED"
  | "REJECTED";

export type HiringDecision = "PENDING" | "HIRE" | "REJECT" | "HOLD";
export type Priority = "LOW" | "MEDIUM" | "HIGH";
export type ExperienceLevel = "FRESHER" | "ENTRY_LEVEL" | "MID_LEVEL" | "SENIOR" | "LEAD";
export type EducationLevel = "NONE" | "ASSOCIATE" | "BACHELOR" | "MASTER" | "PHD";
export type FormResponseSource = "GOOGLE_FORM" | "IMPORT";
export type FeedbackSource = "ATS" | "DRIVE_IMPORT";
export type ImportRunStatus = "RUNNING" | "COMPLETED" | "FAILED";

export type EmailType =
  | "SCREENING"
  | "SHORTLIST"
  | "REJECTION_PRE_INTERVIEW"
  | "FORM_REMINDER"
  | "INTERVIEW_REMINDER"
  | "REJECTION_POST_INTERVIEW";

export type EmailStatus = "PENDING" | "SENT" | "FAILED";

// ─── Runtime constant arrays (single source for Zod enums + UI lists) ─────────

export const JOB_STATUSES = ["OPEN", "CLOSED", "ARCHIVED"] as const satisfies readonly JobStatus[];

/** Pipeline stages in kanban / display order. */
export const PIPELINE_STAGES = [
  "NEW",
  "SCREENING_SENT",
  "FORM_FILLED",
  "ON_HOLD",
  "SHORTLISTED",
  "INTERVIEW_SCHEDULED",
  "HIRED",
  "REJECTED",
] as const satisfies readonly PipelineStage[];

export const HIRING_DECISIONS = ["PENDING", "HIRE", "REJECT", "HOLD"] as const satisfies readonly HiringDecision[];
export const PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const satisfies readonly Priority[];
export const EXPERIENCE_LEVELS = ["FRESHER", "ENTRY_LEVEL", "MID_LEVEL", "SENIOR", "LEAD"] as const satisfies readonly ExperienceLevel[];
export const EDUCATION_LEVELS = ["NONE", "ASSOCIATE", "BACHELOR", "MASTER", "PHD"] as const satisfies readonly EducationLevel[];
export const FORM_RESPONSE_SOURCES = ["GOOGLE_FORM", "IMPORT"] as const satisfies readonly FormResponseSource[];
export const FEEDBACK_SOURCES = ["ATS", "DRIVE_IMPORT"] as const satisfies readonly FeedbackSource[];
export const IMPORT_RUN_STATUSES = ["RUNNING", "COMPLETED", "FAILED"] as const satisfies readonly ImportRunStatus[];

export const EMAIL_TYPES = [
  "SCREENING",
  "SHORTLIST",
  "REJECTION_PRE_INTERVIEW",
  "FORM_REMINDER",
  "INTERVIEW_REMINDER",
  "REJECTION_POST_INTERVIEW",
] as const satisfies readonly EmailType[];

export const EMAIL_STATUSES = ["PENDING", "SENT", "FAILED"] as const satisfies readonly EmailStatus[];

/**
 * Admin-facing email actions. "REJECTION" resolves at send time to
 * REJECTION_PRE_INTERVIEW or REJECTION_POST_INTERVIEW depending on whether the
 * candidate was ever interviewed.
 */
export const EMAIL_ACTIONS = [
  "SCREENING",
  "SHORTLIST",
  "REJECTION",
  "FORM_REMINDER",
  "INTERVIEW_REMINDER",
] as const;
export type EmailAction = (typeof EMAIL_ACTIONS)[number];

/** The eight optional keys of CriteriaScores (InterviewFeedback.criteriaScores). */
export const CRITERIA_KEYS = [
  "communication",
  "leadership",
  "problemDesign",
  "problemSolving",
  "programming",
  "systemDesign",
  "gtmStrategy",
  "analyticsData",
] as const satisfies readonly (keyof CriteriaScores)[];
export type CriteriaKey = (typeof CRITERIA_KEYS)[number];

// ─── Display labels ───────────────────────────────────────────────────────────

export const STAGE_LABELS: Record<PipelineStage, string> = {
  NEW: "New",
  SCREENING_SENT: "Screening Sent",
  FORM_FILLED: "Form Filled",
  ON_HOLD: "On Hold",
  SHORTLISTED: "Shortlisted",
  INTERVIEW_SCHEDULED: "Interview Scheduled",
  HIRED: "Hired",
  REJECTED: "Rejected",
};

/** InterviewFeedback.rating (1–4) → fixed label. */
export const RATING_LABELS: Record<1 | 2 | 3 | 4, string> = {
  1: "Strongly Don't Recommend",
  2: "Don't Recommend",
  3: "Recommend",
  4: "Strongly Recommend",
};

export const CRITERIA_LABELS: Record<CriteriaKey, string> = {
  communication: "Communication",
  leadership: "Leadership",
  problemDesign: "Problem Design",
  problemSolving: "Problem Solving",
  programming: "Programming",
  systemDesign: "System Design",
  gtmStrategy: "GTM Strategy",
  analyticsData: "Analytics & Data",
};

export const EMAIL_TYPE_LABELS: Record<EmailType, string> = {
  SCREENING: "Screening email",
  SHORTLIST: "Shortlisting email",
  REJECTION_PRE_INTERVIEW: "Rejection (pre-interview)",
  FORM_REMINDER: "Screening form reminder",
  INTERVIEW_REMINDER: "Interview slot reminder",
  REJECTION_POST_INTERVIEW: "Rejection (post-interview)",
};
