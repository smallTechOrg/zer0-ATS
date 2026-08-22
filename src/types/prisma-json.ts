/**
 * TypeScript interfaces for Prisma JSON fields (stored as String in SQLite,
 * parsed at application layer).
 *
 * NOTE: Prisma 5.x with SQLite does not support the Json scalar or native
 * enums. These types enforce correct values via Zod at API boundaries.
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
  degree: string | null;   // e.g. "Bachelor of Science"
  field: string | null;    // e.g. "Computer Science"
  graduationYear: number | null;
}

export interface FormAnswer {
  questionId: string;
  answer: string;          // free-text only
}

// ─── Enum string literal types ────────────────────────────────────────────────
// Prisma stores these as String in SQLite; use these types in app code.

export type JobStatus = "OPEN" | "CLOSED" | "ARCHIVED";

export type PipelineStage =
  | "APPLIED"
  | "SCREENING"
  | "SHORTLISTED"
  | "INTERVIEW_SCHEDULED"
  | "HIRED"
  | "REJECTED";

export type EducationLevel =
  | "NONE"
  | "ASSOCIATE"
  | "BACHELOR"
  | "MASTER"
  | "PHD";

export type EmailType = "APPLICATION_RECEIVED" | "SHORTLIST";

export type EmailStatus = "PENDING" | "SENT" | "FAILED";
