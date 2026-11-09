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

// ─── Phase 5: sync ────────────────────────────────────────────────────────────

export type SyncTrigger = "MANUAL" | "SCHEDULED" | "CLI";
export type SyncRunStatus = "RUNNING" | "COMPLETED" | "FAILED";
export type SyncEntity = "Candidate" | "CandidateProfile" | "Application";
export type SyncPhase =
  | "read"
  | "match"
  | "merge"
  | "apply"
  | "resumes"
  | "docs"
  | "ai"
  | "push"
  | "snapshot";
/** Application.archivedReason */
export type ArchivedReason = "ROW_DELETED" | "EMAIL_CHANGED" | "MANUAL";

export interface SyncConflictSummary {
  applicationId: string | null;
  candidateId: string | null;
  candidateName: string;
  email: string;
  entity: SyncEntity;
  field: string;
  sheetColumn: string;
  atsValue: string | null;
  sheetValue: string | null;
}

/** SyncRun.report — written progressively during a run. */
export interface SyncReport {
  jobId: string;
  syncRunId: string;
  dryRun: boolean;
  trigger: SyncTrigger;
  startedAt: string;                 // ISO
  finishedAt: string | null;
  durationMs: number | null;
  apiCalls: number;                  // Google API calls made (reads + writes + downloads)
  // ── direction counts (top-level, as the report cards show them) ──
  pulledCreated: number;             // applications created from sheet rows never seen before
  pulledUpdated: number;             // applications/candidates/profiles with ≥ 1 field pulled
  pushed: number;                    // applications with ≥ 1 cell written (incl. appended rows)
  conflicts: number;                 // SyncConflict rows created (== conflictList.length)
  archived: number;                  // applications archived (== archivedList.length)
  // ── detail ──
  detail: {
    rows: { master: number; status: number; responses: number; duplicateEmails: number };
    formResponses: { created: number; updated: number; unchanged: number; rescored: number };
    resumes: { linked: number; downloaded: number; parsed: number; scored: number; duplicatesSkipped: number };
    docs: {
      submissionsLinked: number;
      feedbacksLinked: number;
      feedbackDocsParsed: number;
      feedbackRowsParsed: number;
      skippedAtsAuthored: number;
      skippedUnchanged: number;
    };
    push: { masterRowsAppended: number; statusRowsAppended: number; cellsWritten: number; columnsAdded: string[] };
    stageChanges: { applicationId: string; email: string; from: string; to: string; direction: "pull" | "push" }[];
  };
  conflictList: SyncConflictSummary[];
  archivedList: {
    applicationId: string;
    email: string;
    reason: "ROW_DELETED" | "EMAIL_CHANGED";
    lastRowIndex: number | null;
  }[];
  emailChanged: { rowIndex: number; oldEmail: string; newEmail: string }[];
  unmatchedDocs: { folder: "submissions" | "feedbacks" | "resumes"; fileId: string; title: string; webViewLink: string }[];
  unmatchedFormRows: { rowIndex: number; email: string }[];
  errors: { phase: SyncPhase; rowIndex?: number; email?: string; fileId?: string; message: string }[];
}

/** A fresh SyncReport with every counter at zero and every list empty. */
export function emptySyncReport(
  init: Pick<SyncReport, "jobId" | "syncRunId" | "dryRun" | "trigger" | "startedAt">
): SyncReport {
  return {
    jobId: init.jobId,
    syncRunId: init.syncRunId,
    dryRun: init.dryRun,
    trigger: init.trigger,
    startedAt: init.startedAt,
    finishedAt: null,
    durationMs: null,
    apiCalls: 0,
    pulledCreated: 0,
    pulledUpdated: 0,
    pushed: 0,
    conflicts: 0,
    archived: 0,
    detail: {
      rows: { master: 0, status: 0, responses: 0, duplicateEmails: 0 },
      formResponses: { created: 0, updated: 0, unchanged: 0, rescored: 0 },
      resumes: { linked: 0, downloaded: 0, parsed: 0, scored: 0, duplicatesSkipped: 0 },
      docs: {
        submissionsLinked: 0,
        feedbacksLinked: 0,
        feedbackDocsParsed: 0,
        feedbackRowsParsed: 0,
        skippedAtsAuthored: 0,
        skippedUnchanged: 0,
      },
      push: { masterRowsAppended: 0, statusRowsAppended: 0, cellsWritten: 0, columnsAdded: [] },
      stageChanges: [],
    },
    conflictList: [],
    archivedList: [],
    emailChanged: [],
    unmatchedDocs: [],
    unmatchedFormRows: [],
    errors: [],
  };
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
  | "FEEDBACK_COMPLETED"
  | "HIRED"
  | "REJECTED";

export type HiringDecision = "PENDING" | "HIRE" | "REJECT" | "HOLD";
export type Priority = "LOW" | "MEDIUM" | "HIGH";
export type ExperienceLevel = "FRESHER" | "ENTRY_LEVEL" | "MID_LEVEL" | "SENIOR" | "LEAD";
export type EducationLevel = "NONE" | "ASSOCIATE" | "BACHELOR" | "MASTER" | "PHD";
export type FormResponseSource = "GOOGLE_FORM" | "IMPORT";
export type FeedbackSource = "ATS" | "DRIVE_IMPORT";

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
  "FEEDBACK_COMPLETED",
  "HIRED",
  "REJECTED",
] as const satisfies readonly PipelineStage[];

export const HIRING_DECISIONS = ["PENDING", "HIRE", "REJECT", "HOLD"] as const satisfies readonly HiringDecision[];
export const PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const satisfies readonly Priority[];
export const EXPERIENCE_LEVELS = ["FRESHER", "ENTRY_LEVEL", "MID_LEVEL", "SENIOR", "LEAD"] as const satisfies readonly ExperienceLevel[];
export const EDUCATION_LEVELS = ["NONE", "ASSOCIATE", "BACHELOR", "MASTER", "PHD"] as const satisfies readonly EducationLevel[];
export const FORM_RESPONSE_SOURCES = ["GOOGLE_FORM", "IMPORT"] as const satisfies readonly FormResponseSource[];
export const FEEDBACK_SOURCES = ["ATS", "DRIVE_IMPORT"] as const satisfies readonly FeedbackSource[];
export const SYNC_TRIGGERS = ["MANUAL", "SCHEDULED", "CLI"] as const satisfies readonly SyncTrigger[];
export const SYNC_RUN_STATUSES = ["RUNNING", "COMPLETED", "FAILED"] as const satisfies readonly SyncRunStatus[];
export const SYNC_ENTITIES = ["Candidate", "CandidateProfile", "Application"] as const satisfies readonly SyncEntity[];
export const ARCHIVED_REASONS = ["ROW_DELETED", "EMAIL_CHANGED", "MANUAL"] as const satisfies readonly ArchivedReason[];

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
  FEEDBACK_COMPLETED: "Feedback Completed",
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
