# Architecture: Zer0-ATS

## System Overview

Zer0-ATS is a single-process Next.js 15 App Router application. All API routes, server components, file handling, AI calls, email sending, and Google Workspace calls run within the same Next.js process deployed as a single Cloud Run container. There is no separate backend service. The admin authenticates via a session cookie (iron-session, single password from env).

**From Phase 4 there is no candidate-facing page at all.** Candidates interact only through email and the org's Google Form (screening) and Calendly (scheduling). The ATS is the source of truth for candidate state; **Google Drive is the storage backend** (resumes, submission docs, feedback docs) and **Google Sheets is a read-only inbox** for Google Form responses (Phase 5).

```
                ┌──────────────────────────── Cloud Run ─────────────────────────────┐
  Admin ──HTTPS──▶  Next.js 15 (RSC pages + /api routes)                              │
                │     ├─ Prisma ──▶ SQLite (dev) / PostgreSQL (prod)                  │
                │     ├─ src/lib/ai       ──▶ OpenAI-compatible LLM (Gemini fallback) │
                │     ├─ src/lib/email    ──▶ SMTP (Gmail App Password)               │
                │     └─ src/lib/google   ──▶ Drive API / Sheets API / Docs API        │
                └────────────────────────────────────────────────────────────────────┘
                                                        ▲
  Cloud Scheduler ── POST /api/internal/sync-form-responses (X-Internal-Secret) ──┘

  Candidate ── Google Form ──▶ Responses tab of the job's tracker Sheet ──(sync)──▶ ATS
  Candidate ── Calendly ─────▶ (admin sets interviewAt manually)
```

## Stack

| Concern | Choice | Rationale |
|---|---|---|
| Framework | Next.js 15 (App Router) | Stated requirement |
| Language | TypeScript (strict mode) | Stated requirement |
| ORM | Prisma 5 | Stated requirement; typed client, migration CLI, SQLite + Postgres adapters |
| Database dev | SQLite | Stated requirement; zero-setup local dev. **Consequence:** Prisma 5 + SQLite has no `Json` scalar and no native enums, so every JSON/enum column is a `String` with the allowed values / shape documented in a comment and enforced by Zod at the API boundary. |
| Database prod | PostgreSQL 15+ | Stated requirement (Cloud Run). Same `String` columns — no schema divergence between engines. |
| AI primary | OpenAI SDK v4 (custom base URL) | Stated requirement; user supplies their own router |
| AI backup | `@google/generative-ai` (Gemini) | Stated requirement; wired as fallback behind LLM abstraction |
| Email | Nodemailer (SMTP via Gmail App Password) | Stated requirement; no OAuth |
| File storage | `local` (dev) / `gcs` / **`drive`** (Phase 5, the production default) | Decision: Drive is the storage backend. `STORAGE_TYPE=drive` uploads resumes into the job's `Candidate Resumes/` folder. `local` stays for dev/tests; `gcs` remains a documented-but-unused option. Abstracted behind `src/lib/files/storage.ts`. |
| Google Workspace | `googleapis` (official Node client) with a **GCP service account** | Decision: service account, no OAuth consent flow. Local dev: `GOOGLE_SERVICE_ACCOUNT_JSON` (base64 JSON key). Cloud Run: service account attached to the service, Application Default Credentials (ADC). Scopes: `drive`, `spreadsheets.readonly`, `documents`. |
| Auth | iron-session (encrypted cookie, single admin password) | Stated requirement: "simple session auth / single hardcoded admin password" |
| UI | shadcn/ui + Tailwind CSS 3 | Stated requirement |
| PDF text extraction | pdf-parse | Stated requirement |
| DOCX text extraction | mammoth | Stated requirement |
| Rich-text editor | TipTap (headless, shadcn-compatible) | > **Assumed:** email template body needs HTML editing |
| Package manager | pnpm | > **Assumed:** fast installs, strict hoisting; nothing required npm/yarn |
| Test runner | Vitest | > **Assumed:** first-class ESM + TypeScript, no babel needed |
| E2E | Playwright | > **Assumed:** JS-driven upload → profile flow requires headless browser |
| Structured logging | pino | > **Assumed:** JSON output, low overhead, pino-pretty for dev |
| Validation | Zod | > **Assumed:** schema validation at all API boundaries |
| Dev port | 3100 | > **Assumed:** avoids conflict with common 3000 |
| Prod deployment | Cloud Run (GCP), domain: hiring.smalltech.in | Stated in brief |
| Scheduled sync | Cloud Scheduler → `POST /api/internal/sync-form-responses` | > **Assumed:** every 15 minutes; the manual "Sync form responses" button covers dev and ad-hoc use |

## Prisma Schema

File: `prisma/schema.prisma`. **This is the complete Phase 4 + Phase 5 schema and replaces the Phase 1–3 schema in full.** Conventions carried over from the implemented code: `provider = "sqlite"` in dev (prod switches to `postgresql`), no `Json` scalar, no native enums — every enum/JSON column is a `String` whose allowed values / shape are in the comment above it and in `src/types/prisma-json.ts`.

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  // Dev: SQLite (zero-setup). Prod: change provider to "postgresql" and
  // re-run `prisma migrate deploy`. Prisma 5.x does not support Json or enum
  // in the SQLite connector, so those fields use String; application-layer
  // Zod schemas enforce the enum values and JSON shapes.
  provider = "sqlite"
  url      = env("DATABASE_URL")
}

// ─── Org Settings (singleton — exactly one row) ───────────────────────────────

model OrgSettings {
  id                        String   @id @default("singleton")
  name                      String   @default("Zer0-ATS")
  // Org-wide default Calendly URL; Job.calendlyUrl overrides per job.
  calendlyUrl               String?
  smtpHost                  String?
  smtpPort                  Int?
  smtpUser                  String?
  smtpPass                  String?
  smtpFromName              String?
  smtpFromEmail             String?
  // Phase 4: when true, creating a candidate (upload or CSV) immediately sends
  // the SCREENING email and moves the application NEW → SCREENING_SENT.
  // Default false: screening emails go out in batches from the job page.
  autoSendScreeningOnCreate Boolean  @default(false)
  // IANA timezone used to format {{interview_datetime}} in emails and dates in
  // mirrored Google Docs.
  timezone                  String   @default("Asia/Kolkata")
  // Phase 5: Drive folder ID of the org's "Hiring/" root folder (shared with
  // the service account). Used by "Create job from Drive" to list role folders.
  hiringRootFolderId        String?
  updatedAt                 DateTime @updatedAt
}

// ─── Jobs ─────────────────────────────────────────────────────────────────────

model Job {
  id                  String   @id @default(cuid())
  title               String
  description         String?
  // JobStatus: "OPEN" | "CLOSED" | "ARCHIVED"
  status              String   @default("OPEN")

  // ── Phase 4: per-job process configuration ──
  // Public Google Form link (forms.gle/...) sent in the SCREENING email as {{form_link}}.
  screeningFormUrl    String?
  // Per-job Calendly link; falls back to OrgSettings.calendlyUrl when null.
  calendlyUrl         String?
  // The MVP-assignment paragraph pasted into each candidate's submission doc.
  assignmentText      String?

  // ── Phase 5: Google Drive / Sheets linkage ──
  // Drive folder ID of the role folder (e.g. "AI Engineer/").
  driveFolderId       String?
  // Subfolder IDs discovered/created by "Link Drive folder".
  resumesFolderId     String?   // "Candidate Resumes/"
  submissionsFolderId String?   // "Candidate Submissions/"
  feedbacksFolderId   String?   // "Candidate Feedbacks/"
  // Google Doc ID of the JD doc in the role folder (informational; "Open JD" link).
  jdDocId             String?
  // Spreadsheet that receives the Google Form responses + tab name of the responses tab.
  responsesSheetId    String?
  responsesTabName    String?   // e.g. "Form Responses 1"
  // Set after every successful form-response sync (manual or scheduled).
  lastFormSyncAt      DateTime?

  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt

  applications    Application[]
  scoringCriteria ScoringCriteria?
  importRuns      ImportRun[]
}

// ─── Candidates (person entity — one per unique email) ────────────────────────

model Candidate {
  id                     String    @id @default(cuid())
  firstName              String
  lastName               String
  // ALWAYS stored lower-cased and trimmed (normalised on every write) so that
  // sheet/form matching is a plain equality on SQLite and Postgres alike.
  email                  String    @unique
  phone                  String?
  linkedinUrl            String?
  githubUrl              String?   // Phase 4: "GitHub / Portfolio URL"
  location               String?
  // Storage key of the resume. local: "resumes/{candidateId}/{ts}-{name}"; drive: "drive:{fileId}".
  resumeUrl              String?
  coverLetterUrl         String?
  // Phase 5: Drive file IDs (set when STORAGE_TYPE=drive or by the Drive import).
  resumeDriveFileId      String?
  coverLetterDriveFileId String?
  rawResumeText          String?
  rawCoverLetterText     String?
  // Phase 4: recruiter-owned person-level fields (from the tracker's master tab).
  // Priority: "LOW" | "MEDIUM" | "HIGH" | null
  priority               String?
  nextFollowUpDate       DateTime?
  // Person-level recruiter notes ("Recruiter Notes" column). Per-application
  // working notes live in Application.manualNotes.
  recruiterNotes         String?
  createdAt              DateTime  @default(now())
  updatedAt              DateTime  @updatedAt

  profile      CandidateProfile?
  applications Application[]
}

// ─── Applications (Candidate × Job — one per unique pair) ────────────────────

model Application {
  id                  String    @id @default(cuid())
  candidateId         String
  jobId               String
  // PipelineStage: "NEW" | "SCREENING_SENT" | "FORM_FILLED" | "ON_HOLD" |
  //                "SHORTLISTED" | "INTERVIEW_SCHEDULED" | "HIRED" | "REJECTED"
  stage               String    @default("NEW")

  // ── Phase 4: process timestamps (all editable by the admin) ──
  appliedAt           DateTime  @default(now())
  screeningSentAt     DateTime?
  formFilledAt        DateTime?
  interviewAt         DateTime? // date + time of the panel interview
  decidedAt           DateTime? // when hiringDecision left PENDING (or stage became HIRED/REJECTED)

  // ── Phase 4: hiring decision (panel outcome) ──
  // HiringDecision: "PENDING" | "HIRE" | "REJECT" | "HOLD"
  hiringDecision      String    @default("PENDING")
  hiringDecisionNotes String?

  // Admin's per-application working notes (kept from Phase 1; manualScore removed in Phase 4).
  manualNotes         String?

  // ── Phase 5: mirrored Google Docs ──
  submissionDocId     String?   // "<Name>" doc in Candidate Submissions/
  feedbackDocId       String?   // "<Name> - Feedback" doc in Candidate Feedbacks/
  feedbackDocSyncedAt DateTime?

  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt

  candidate     Candidate           @relation(fields: [candidateId], references: [id], onDelete: Cascade)
  job           Job                 @relation(fields: [jobId], references: [id])
  score         ApplicationScore?
  formResponse  FormResponse?
  emailLogs     EmailLog[]
  stageHistory  StageHistory[]
  feedbacks     InterviewFeedback[]

  @@unique([candidateId, jobId])
}

// ─── AI-parsed + admin-edited candidate profile (per Candidate) ──────────────

model CandidateProfile {
  id                      String   @id @default(cuid())
  candidateId             String   @unique
  // JSON-serialised string[]
  skills                  String   @default("[]")
  totalExperienceYears    Float    @default(0)
  // JSON-serialised ExperienceEntry[]
  experienceEntries       String   @default("[]")
  // JSON-serialised EducationEntry[]
  educationEntries        String   @default("[]")
  // EducationLevel: "NONE" | "ASSOCIATE" | "BACHELOR" | "MASTER" | "PHD"
  educationLevel          String   @default("NONE")
  currentTitle            String?
  summary                 String?

  // ── Phase 4: tracker-sheet columns ──
  currentEmployer         String?
  relevantExperienceYears Float?
  // ExperienceLevel: "FRESHER" | "ENTRY_LEVEL" | "MID_LEVEL" | "SENIOR" | "LEAD" | null
  experienceLevel         String?
  degree                  String?  // highest degree, e.g. "B.Tech"
  fieldOfStudy            String?
  institution             String?
  graduationYear          Int?
  cgpa                    String?  // free text: "8.4 CGPA" or "82%"
  // JSON-serialised string[]
  programmingLanguages    String   @default("[]")
  frameworksTools         String   @default("[]")
  certifications          String   @default("[]")
  // JSON-serialised NotableProject[]  { name, description, url }
  notableProjects         String   @default("[]")

  // JSON-serialised string[] of CandidateProfile field names the admin has
  // edited (or the Drive import has populated). AI parse never overwrites
  // a field listed here.
  adminEditedFields       String   @default("[]")
  parsedAt                DateTime @default(now())
  updatedAt               DateTime @updatedAt

  candidate Candidate @relation(fields: [candidateId], references: [id], onDelete: Cascade)
}

// ─── Per-criterion AI score (per Application, recomputed after form answers) ──

model ApplicationScore {
  id                  String   @id @default(cuid())
  applicationId       String   @unique
  total               Float
  skillsScore         Float
  experienceScore     Float
  educationScore      Float
  relevanceScore      Float
  skillsReasoning     String
  experienceReasoning String
  educationReasoning  String
  relevanceReasoning  String
  includedFormAnswers Boolean  @default(false)
  scoredAt            DateTime @default(now())

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)
}

// ─── Stage transition audit trail (per Application) ──────────────────────────

model StageHistory {
  id            String    @id @default(cuid())
  applicationId String
  // PipelineStage or null for the initial NEW entry
  fromStage     String?
  toStage       String
  note          String?
  changedAt     DateTime  @default(now())

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)
}

// ─── Scoring criteria (per Job, configurable by admin) ───────────────────────

model ScoringCriteria {
  id                 String   @id @default(cuid())
  jobId              String   @unique
  skillsWeight       Float    @default(0.3)
  experienceWeight   Float    @default(0.25)
  educationWeight    Float    @default(0.2)
  relevanceWeight    Float    @default(0.25)
  // JSON-serialised string[]
  requiredSkills     String   @default("[]")
  preferredSkills    String   @default("[]")
  minExperienceYears Float?
  // EducationLevel: "NONE" | "ASSOCIATE" | "BACHELOR" | "MASTER" | "PHD"
  minEducationLevel  String   @default("NONE")
  updatedAt          DateTime @updatedAt

  job Job @relation(fields: [jobId], references: [id], onDelete: Cascade)
}

// ─── Google Form screening answers (one per Application) ─────────────────────
// Phase 4 removes the native form (ScreeningForm / FormQuestion are dropped).
// Answers arrive from the Google Form via the Sheets sync (Phase 5) or the
// one-time Drive import.

model FormResponse {
  id              String   @id @default(cuid())
  applicationId   String   @unique
  // FormResponseSource: "GOOGLE_FORM" | "IMPORT"
  source          String
  // JSON-serialised FormAnswer[]  { question: string, answer: string }
  // `question` is the sheet header text verbatim; order = column order.
  answers         String
  // Email typed into the form (already normalised); kept for audit.
  respondentEmail String?
  // 1-based row index in the responses tab at sync time (audit only).
  sheetRowIndex   Int?
  // From the form's "Timestamp" column.
  submittedAt     DateTime @default(now())
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)
}

// ─── Panel interview feedback (Phase 4) ───────────────────────────────────────

model InterviewFeedback {
  id              String   @id @default(cuid())
  applicationId   String
  interviewerName String   // free text, e.g. "Sai", "Vivek", "Gunjan"
  // 1 Strongly Don't Recommend · 2 Don't Recommend · 3 Recommend · 4 Strongly Recommend
  rating          Int
  // JSON-serialised CriteriaScores: all keys optional, each 0–10
  // { communication?, leadership?, problemDesign?, problemSolving?,
  //   programming?, systemDesign?, gtmStrategy?, analyticsData? }
  criteriaScores  String   @default("{}")
  notes           String   // "Recommendation Notes" — required, non-empty
  // FeedbackSource: "ATS" | "DRIVE_IMPORT"
  source          String   @default("ATS")
  submittedAt     DateTime @default(now())
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)

  // One feedback per interviewer per application (re-submission = update).
  @@unique([applicationId, interviewerName])
}

// ─── Email templates (global, not per-job) ───────────────────────────────────

model EmailTemplate {
  id        String   @id @default(cuid())
  // EmailType: "SCREENING" | "SHORTLIST" | "REJECTION_PRE_INTERVIEW" |
  //            "FORM_REMINDER" | "INTERVIEW_REMINDER" | "REJECTION_POST_INTERVIEW"
  type      String   @unique
  name      String
  subject   String
  body      String
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}

// ─── Email send log (per Application) ────────────────────────────────────────

model EmailLog {
  id            String   @id @default(cuid())
  applicationId String
  // EmailType (see EmailTemplate)
  type          String
  subject       String
  // EmailStatus: "PENDING" | "SENT" | "FAILED"
  status        String   @default("PENDING")
  errorMessage  String?
  sentAt        DateTime @default(now())

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)
}

// ─── Drive import runs (Phase 5) — one row per import invocation ─────────────

model ImportRun {
  id         String    @id @default(cuid())
  jobId      String
  dryRun     Boolean   @default(false)
  // ImportRunStatus: "RUNNING" | "COMPLETED" | "FAILED"
  status     String    @default("RUNNING")
  // JSON-serialised ImportReport (see src/types/prisma-json.ts)
  report     String    @default("{}")
  startedAt  DateTime  @default(now())
  finishedAt DateTime?

  job Job @relation(fields: [jobId], references: [id], onDelete: Cascade)
}
```

### Migration notes (Phase 4 → `prisma/migrations/<ts>_phase4_process_alignment/`)

Because enum columns are `String`, the stage/type renames are plain `UPDATE`s that run identically on SQLite and Postgres. The migration SQL (hand-edited after `prisma migrate dev --create-only`) must contain, in this order:

1. Add all new columns (with defaults) to `OrgSettings`, `Job`, `Candidate`, `Application`, `CandidateProfile`; create `InterviewFeedback`, `ImportRun`.
2. Data migration:
   ```sql
   UPDATE "Application"  SET "stage" = 'NEW'         WHERE "stage" = 'APPLIED';
   UPDATE "Application"  SET "stage" = 'FORM_FILLED' WHERE "stage" = 'SCREENING';
   UPDATE "StageHistory" SET "fromStage" = 'NEW'         WHERE "fromStage" = 'APPLIED';
   UPDATE "StageHistory" SET "fromStage" = 'FORM_FILLED' WHERE "fromStage" = 'SCREENING';
   UPDATE "StageHistory" SET "toStage"   = 'NEW'         WHERE "toStage"   = 'APPLIED';
   UPDATE "StageHistory" SET "toStage"   = 'FORM_FILLED' WHERE "toStage"   = 'SCREENING';
   UPDATE "Application"  SET "appliedAt" = "createdAt";
   UPDATE "EmailLog"     SET "type" = 'SCREENING' WHERE "type" = 'APPLICATION_RECEIVED';
   DELETE FROM "EmailTemplate";           -- re-seeded with the 6 Phase 4 templates
   UPDATE "Candidate"    SET "email" = lower(trim("email"));
   ```
3. Drop `Application.formToken`, `Application.manualScore`; drop tables `FormQuestion`, `ScreeningForm`; rebuild `FormResponse` with the new columns (SQLite table-rebuild; Postgres `ALTER`). **Existing `FormResponse` rows are discarded.**

> **Assumed:** No production data exists before Phase 4 (Phases 1–3 were exercised with test data only), so discarding native-form responses and the `manualScore` column is acceptable; real historical data is re-created by the Phase 5 Drive import. Lower-casing `Candidate.email` is assumed not to create unique-key collisions.

Phase 5 needs no further data migration (all its columns are added, nullable, in the Phase 4 migration).

### JSON field TypeScript interfaces (defined in `src/types/prisma-json.ts`)

```typescript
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
```

`src/types/prisma-json.ts` also exports the runtime constant arrays (`PIPELINE_STAGES`, `EMAIL_TYPES`, `HIRING_DECISIONS`, `PRIORITIES`, `EXPERIENCE_LEVELS`) used by Zod `z.enum(...)` in routes — the per-route `PIPELINE_STAGES` copies in the Phase 1–3 routes are replaced by these imports.

## API Routes

All under `src/app/api/`. Every handler returns a typed JSON envelope:

```typescript
type ApiSuccess<T> = { data: T };
type ApiError = { error: { code: string; message: string; details?: unknown } };
```

Helper module: `src/lib/api-response.ts` — exports `ok<T>(data: T, status = 200)` and `err(code, message, status, details?)`.

**Authentication**: all routes except `/api/auth/login`, `/api/auth/logout`, and `/api/internal/*` require an admin session. Checked via `requireAdmin()` in `src/lib/session.ts` which throws a 401 `NextResponse` (routes `catch (e) { return e as NextResponse }`). `/api/internal/*` routes require the `X-Internal-Secret` header matching `INTERNAL_SECRET` (403 otherwise).

**Validation**: every route parses its input with a Zod schema; returns `{ error: { code: "VALIDATION_ERROR", ... } }` with status 422 on failure.

Request/response shapes for every route are in `spec/api.md`. The table below is the route inventory with the owning phase (P1–P3 = built; P4/P5 = new; **removed** = deleted in P4).

### Auth

| Method | Path | File | Phase |
|---|---|---|---|
| POST | `/api/auth/login` | `auth/login/route.ts` | P1 |
| POST | `/api/auth/logout` | `auth/logout/route.ts` | P1 |

### Org Settings

| Method | Path | File | Phase |
|---|---|---|---|
| GET | `/api/settings` | `settings/route.ts` | P3 (P4 adds `autoSendScreeningOnCreate`, `timezone`; P5 adds `hiringRootFolderId`) |
| PUT | `/api/settings` | `settings/route.ts` | same |
| GET | `/api/google/status` | `google/status/route.ts` | P5 — service-account email, credential source (`json` / `adc` / `none`), reachability of `hiringRootFolderId` |
| GET | `/api/google/root-folders` | `google/root-folders/route.ts` | P5 — subfolders of `hiringRootFolderId` (for "Create job from Drive") |

### Jobs

| Method | Path | File | Phase |
|---|---|---|---|
| GET | `/api/jobs` | `jobs/route.ts` | P1 (P4: per-stage counts use the new stages) |
| POST | `/api/jobs` | `jobs/route.ts` | P1 (P4: accepts process fields; P5: accepts `driveFolderId` and links it) |
| GET | `/api/jobs/[id]` | `jobs/[id]/route.ts` | P1 (P4: no `screeningForm`; includes process + Drive fields) |
| PUT | `/api/jobs/[id]` | `jobs/[id]/route.ts` | P1 (P4/P5: all new Job fields editable) |
| DELETE | `/api/jobs/[id]` | `jobs/[id]/route.ts` | P1 |
| GET/PUT | `/api/jobs/[id]/scoring` | `jobs/[id]/scoring/route.ts` | P1 |
| POST | `/api/jobs/[id]/emails/bulk` | `jobs/[id]/emails/bulk/route.ts` | P4 — bulk SCREENING / FORM_REMINDER send |
| POST | `/api/jobs/[id]/link-drive` | `jobs/[id]/link-drive/route.ts` | P5 — discover/create the three subfolders |
| POST | `/api/jobs/[id]/sync-form-responses` | `jobs/[id]/sync-form-responses/route.ts` | P5 — manual sync button |
| POST | `/api/jobs/[id]/import-from-drive` | `jobs/[id]/import-from-drive/route.ts` | P5 — one-time import (dry-run flag) |
| GET | `/api/jobs/[id]/import-runs` | `jobs/[id]/import-runs/route.ts` | P5 — last 20 ImportRun rows |
| POST | `/api/jobs/from-drive` | `jobs/from-drive/route.ts` | P5 — create job from a Hiring-root subfolder |

### Candidates

| Method | Path | File | Phase |
|---|---|---|---|
| GET | `/api/candidates` | `candidates/route.ts` | P1 (P4: `?stage=` validates new stages; `?priority=`) |
| POST | `/api/candidates` | `candidates/route.ts` | P1 (P4: no auto email unless `autoSendScreeningOnCreate`; accepts `githubUrl`; P5: Drive upload when `STORAGE_TYPE=drive`) |
| POST | `/api/candidates/import` | `candidates/import/route.ts` | P2 (P4: no auto email unless toggle; CSV gains optional columns) |
| GET | `/api/candidates/[id]` | `candidates/[id]/route.ts` | P1 (P4: parses new JSON fields; P5: `driveLinks`) |
| PUT | `/api/candidates/[id]` | `candidates/[id]/route.ts` | P1 (P4: all person fields editable) |
| DELETE | `/api/candidates/[id]` | `candidates/[id]/route.ts` | P1 (P5: trashes Drive files) |
| PUT | `/api/candidates/[id]/profile` | `candidates/[id]/profile/route.ts` | P4 — admin edits CandidateProfile fields; records `adminEditedFields` |
| POST | `/api/candidates/[id]/resume` | `candidates/[id]/resume/route.ts` | P1 (P4: parse honours `adminEditedFields`; P5: Drive upload) |
| POST | `/api/candidates/[id]/reparse` | `candidates/[id]/reparse/route.ts` | P4 — re-run AI parse + re-score without re-uploading |

### Applications

| Method | Path | File | Phase |
|---|---|---|---|
| GET | `/api/applications` | `applications/route.ts` | P3 (P4: new stages, `hiringDecision`, avg rating) |
| GET | `/api/applications/[id]` | `applications/[id]/route.ts` | P1 (P4: includes `feedbacks`, `formResponse`; P5: `driveLinks`) |
| PUT | `/api/applications/[id]` | `applications/[id]/route.ts` | P1 (P4: `manualNotes`, `appliedAt`, `screeningSentAt`, `formFilledAt`, `interviewAt`) |
| PUT | `/api/applications/[id]/stage` | `applications/[id]/stage/route.ts` | P1 (P4: new matrix, timestamps, `interviewAt` on → INTERVIEW_SCHEDULED) |
| POST | `/api/applications/[id]/rescore` | `applications/[id]/rescore/route.ts` | P4 — re-run AI scoring (session-protected wrapper around `scoreApplication`) |
| POST | `/api/applications/[id]/emails` | `applications/[id]/emails/route.ts` | P4 — send one action email (SCREENING / SHORTLIST / REJECTION / FORM_REMINDER / INTERVIEW_REMINDER) |
| GET | `/api/applications/[id]/feedback` | `applications/[id]/feedback/route.ts` | P4 — list + aggregate |
| POST | `/api/applications/[id]/feedback` | `applications/[id]/feedback/route.ts` | P4 — create/upsert by interviewerName |
| PUT | `/api/applications/[id]/feedback/[fid]` | `applications/[id]/feedback/[fid]/route.ts` | P4 |
| DELETE | `/api/applications/[id]/feedback/[fid]` | `applications/[id]/feedback/[fid]/route.ts` | P4 |
| PUT | `/api/applications/[id]/decision` | `applications/[id]/decision/route.ts` | P4 — hiring decision (+ optional stage apply) |
| POST | `/api/applications/[id]/submission-doc` | `applications/[id]/submission-doc/route.ts` | P5 — create "<Name>" doc in Candidate Submissions/ |
| POST | `/api/applications/[id]/feedback-doc` | `applications/[id]/feedback-doc/route.ts` | P5 — (re)mirror feedback to "<Name> - Feedback" doc |

### Email Templates + Send

| Method | Path | File | Phase |
|---|---|---|---|
| GET | `/api/email-templates` | `email-templates/route.ts` | P2 (P4: 6 templates; auto-seeds any missing type) |
| GET/PUT | `/api/email-templates/[id]` | `email-templates/[id]/route.ts` | P2 |
| POST | `/api/email-templates/preview` | `email-templates/preview/route.ts` | P4 — render a template for an application (no send) |
| POST | `/api/email/send` | `email/send/route.ts` | P2 (P4: **kept as a thin alias** of `POST /api/applications/[id]/emails`; accepts the new EmailType values) |

### Internal (X-Internal-Secret)

| Method | Path | File | Phase |
|---|---|---|---|
| POST | `/api/internal/parse` | `internal/parse/route.ts` | P1 |
| POST | `/api/internal/score` | `internal/score/route.ts` | P1 |
| POST | `/api/internal/sync-form-responses` | `internal/sync-form-responses/route.ts` | P5 — Cloud Scheduler target; syncs all OPEN jobs with `responsesSheetId` |

### Removed in Phase 4

| Route | Reason |
|---|---|
| `GET/POST /api/jobs/[id]/form` | native screening form removed |
| `PUT/DELETE /api/forms/[id]`, `GET/POST /api/forms/[id]/questions`, `PUT/DELETE /api/forms/[id]/questions/[qid]` | native screening form removed |
| `GET/POST /api/submit/[token]` | native public submission removed |
| page `/apply/[token]` | native public form removed |
| page `/jobs/[id]/form` | replaced by the "Process" settings card on the job page |

### Allowed stage transitions (Phase 4 — `src/lib/pipeline/transitions.ts`)

```
NEW                 → SCREENING_SENT | ON_HOLD | REJECTED
SCREENING_SENT      → FORM_FILLED | ON_HOLD | SHORTLISTED | REJECTED
FORM_FILLED         → ON_HOLD | SHORTLISTED | REJECTED
ON_HOLD             → SHORTLISTED | REJECTED
SHORTLISTED         → INTERVIEW_SCHEDULED | ON_HOLD | REJECTED
INTERVIEW_SCHEDULED → HIRED | REJECTED
HIRED               → (terminal)
REJECTED            → (terminal)
```

REJECTED is reachable from every non-terminal stage. `ON_HOLD` → only `SHORTLISTED` or `REJECTED` (decision). The Drive import writes any stage directly (bypassing the matrix) with a StageHistory note `"Imported from Drive"`.

> **Assumed:** `NEW → ON_HOLD`, `SCREENING_SENT → SHORTLISTED` and `SHORTLISTED → ON_HOLD` are allowed because the tracker sheet shows candidates put on hold or shortlisted without a filled form; everything else follows the sheet order exactly.

## Layout

```
/Users/sai/Workspace/Code/Zer0-ATS/
├── README.md
├── .env.example
├── .env                           # gitignored
├── package.json                   # scripts: dev, build, start, lint, test, test:run, import:drive
├── pnpm-lock.yaml
├── tsconfig.json
├── next.config.ts
├── tailwind.config.ts
├── postcss.config.mjs
├── components.json                # shadcn/ui config
│
├── prisma/
│   ├── schema.prisma
│   ├── seed.ts                    # OrgSettings singleton + the 6 email templates
│   ├── dev.db / test.db           # SQLite files (gitignored)
│   └── migrations/
│       ├── 20260822105133_init/
│       └── <ts>_phase4_process_alignment/   # schema + data migration (see notes above)
│
├── scripts/
│   └── import-drive.ts            # CLI: pnpm import:drive --job <id> [--dry-run] [--sheet <id>]
│
├── spec/                          # committed with the code; all generators re-read this
├── uploads/                       # local dev file storage; gitignored
│
├── src/
│   ├── app/
│   │   ├── layout.tsx
│   │   ├── page.tsx               # server redirect → /dashboard
│   │   ├── globals.css
│   │   ├── login/page.tsx
│   │   │
│   │   ├── (admin)/
│   │   │   ├── layout.tsx
│   │   │   ├── dashboard/page.tsx
│   │   │   ├── jobs/
│   │   │   │   ├── page.tsx
│   │   │   │   ├── new/page.tsx               # + "Create from Drive" tab (P5)
│   │   │   │   └── [id]/
│   │   │   │       ├── page.tsx               # candidates table + bulk actions + Process card + Drive panel
│   │   │   │       ├── scoring/page.tsx
│   │   │   │       └── import/page.tsx        # P5: Drive import (dry-run → run → report)
│   │   │   ├── candidates/
│   │   │   │   ├── page.tsx
│   │   │   │   └── [id]/page.tsx              # profile (editable fields, Drive links)
│   │   │   ├── applications/[id]/page.tsx     # feedback panel, decision, email actions, timestamps
│   │   │   ├── pipeline/page.tsx              # 8 columns
│   │   │   ├── email-templates/page.tsx       # 6 templates
│   │   │   └── settings/page.tsx              # + Process toggle, timezone, Google section
│   │   │
│   │   └── api/
│   │       ├── auth/{login,logout}/route.ts
│   │       ├── settings/route.ts
│   │       ├── google/
│   │       │   ├── status/route.ts                          # P5
│   │       │   └── root-folders/route.ts                    # P5
│   │       ├── jobs/
│   │       │   ├── route.ts
│   │       │   ├── from-drive/route.ts                      # P5
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       ├── scoring/route.ts
│   │       │       ├── emails/bulk/route.ts                 # P4
│   │       │       ├── link-drive/route.ts                  # P5
│   │       │       ├── sync-form-responses/route.ts         # P5
│   │       │       ├── import-from-drive/route.ts           # P5
│   │       │       └── import-runs/route.ts                 # P5
│   │       ├── candidates/
│   │       │   ├── route.ts
│   │       │   ├── import/route.ts
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       ├── profile/route.ts                     # P4
│   │       │       ├── reparse/route.ts                     # P4
│   │       │       └── resume/route.ts
│   │       ├── applications/
│   │       │   ├── route.ts
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       ├── stage/route.ts
│   │       │       ├── rescore/route.ts                     # P4
│   │       │       ├── emails/route.ts                      # P4
│   │       │       ├── decision/route.ts                    # P4
│   │       │       ├── feedback/route.ts                    # P4
│   │       │       ├── feedback/[fid]/route.ts              # P4
│   │       │       ├── submission-doc/route.ts              # P5
│   │       │       └── feedback-doc/route.ts                # P5
│   │       ├── email-templates/
│   │       │   ├── route.ts
│   │       │   ├── preview/route.ts                         # P4
│   │       │   └── [id]/route.ts
│   │       ├── email/send/route.ts                          # alias (P4)
│   │       └── internal/
│   │           ├── parse/route.ts
│   │           ├── score/route.ts
│   │           └── sync-form-responses/route.ts             # P5
│   │
│   ├── lib/
│   │   ├── prisma.ts
│   │   ├── session.ts
│   │   ├── config.ts              # + GOOGLE_SERVICE_ACCOUNT_JSON, STORAGE_TYPE "drive", GOOGLE_TEST_FOLDER_ID
│   │   ├── logger.ts
│   │   ├── api-response.ts
│   │   ├── utils.ts
│   │   ├── names.ts               # P5: normaliseName(), nameTokens(), matchDocTitleToCandidate()
│   │   ├── email-normalise.ts     # P4: normaliseEmail(s) = s.trim().toLowerCase()
│   │   │
│   │   ├── ai/
│   │   │   ├── client.ts
│   │   │   ├── parse-resume.ts            # P4: extended schema, adminEditedFields guard, optional job context
│   │   │   ├── score-application.ts       # P4: FormAnswer {question, answer} formatting
│   │   │   └── parse-feedback-doc.ts      # P5: Google Doc text → InterviewFeedback rows
│   │   │
│   │   ├── email/
│   │   │   ├── smtp-client.ts
│   │   │   ├── render-template.ts
│   │   │   ├── send-email.ts              # P4: variables for all 6 types; per-job calendly/form link
│   │   │   ├── actions.ts                 # P4: sendActionEmail(applicationId, action) — resolves REJECTION, guards stage, transitions, timestamps
│   │   │   └── default-templates.ts       # P4: the 6 seed templates (single source for seed.ts + auto-seed route)
│   │   │
│   │   ├── files/
│   │   │   └── storage.ts                 # P5: adapters local | gcs | drive; async getFileUrl
│   │   │
│   │   ├── google/                        # P5
│   │   │   ├── auth.ts                    # getGoogleAuth(), getServiceAccountEmail(), credentialSource()
│   │   │   ├── drive.ts                   # folders/files: list, find, create, upload, download, export, trash, extractFileId
│   │   │   ├── sheets.ts                  # readTab(sheetId, tab) → { headers, rows }, listTabs()
│   │   │   ├── docs.ts                    # createDoc, getDocText, replaceDocBody
│   │   │   ├── link-job-folder.ts         # linkJobFolder(jobId, folderId) — subfolder discovery/creation
│   │   │   ├── sync-form-responses.ts     # syncFormResponses(jobId) → FormSyncReport
│   │   │   ├── mirror-feedback-doc.ts     # mirrorFeedbackDoc(applicationId)
│   │   │   ├── create-submission-doc.ts   # createSubmissionDoc(applicationId)
│   │   │   └── import/
│   │   │       ├── index.ts               # importFromDrive(jobId, opts) → ImportReport
│   │   │       ├── master-tab.ts          # parse "Candidate master" rows → CandidateInput
│   │   │       ├── status-tab.ts          # parse "Status tracker" rows → stage + timestamps
│   │   │       ├── responses-tab.ts       # parse "Form Responses" rows → FormAnswer[]
│   │   │       ├── resumes.ts             # resolve Resume Link → fileId; download + extract text
│   │   │       ├── docs-match.ts          # match Submissions/Feedbacks doc titles to candidates
│   │   │       └── status-map.ts          # sheet Status string → PipelineStage
│   │   │
│   │   ├── pipeline/
│   │   │   ├── transitions.ts             # P4: new matrix; applyTransition() helper with timestamps
│   │   │   └── feedback-aggregate.ts      # P4: averageRating, perCriteriaAverages
│   │   │
│   │   └── extract/text.ts
│   │
│   ├── prompts/
│   │   ├── parse-resume.txt               # P4: extended fields
│   │   ├── score-skills.txt
│   │   ├── score-relevance.txt
│   │   └── parse-feedback-doc.txt         # P5
│   │
│   ├── components/
│   │   ├── ui/
│   │   ├── layout/{sidebar,header}.tsx
│   │   ├── candidates/
│   │   │   ├── upload-form.tsx            # + githubUrl
│   │   │   ├── import-form.tsx
│   │   │   ├── profile-header.tsx         # + GitHub link, priority badge, "Open in Drive"
│   │   │   ├── profile-experience.tsx
│   │   │   ├── profile-education.tsx
│   │   │   ├── profile-skills.tsx
│   │   │   ├── profile-details-form.tsx   # P4: editable tracker fields (profile + person)
│   │   │   └── recruiter-notes-panel.tsx  # P4: replaces manual-score-panel (manualNotes only)
│   │   ├── applications/
│   │   │   ├── score-breakdown.tsx
│   │   │   ├── stage-badge.tsx            # P4: single source for the 8 stage colours/labels
│   │   │   ├── stage-history.tsx
│   │   │   ├── email-log.tsx
│   │   │   ├── form-responses.tsx         # P4: renders FormAnswer[] {question, answer}
│   │   │   ├── stage-select.tsx           # P4: new stages; interviewAt picker on → INTERVIEW_SCHEDULED
│   │   │   ├── email-actions.tsx          # P4: action buttons + confirm dialog
│   │   │   ├── timeline-dates.tsx         # P4: editable appliedAt/screeningSentAt/formFilledAt/interviewAt
│   │   │   ├── feedback-panel.tsx         # P4: aggregate + per-interviewer cards + add/edit form
│   │   │   ├── hiring-decision.tsx        # P4
│   │   │   └── drive-links.tsx            # P5: resume / submission / feedback doc links + create buttons
│   │   ├── jobs/
│   │   │   ├── job-form.tsx               # + process fields
│   │   │   ├── job-status-badge.tsx
│   │   │   ├── candidates-table.tsx       # P4: client table with checkboxes + bulk action bar
│   │   │   ├── process-card.tsx           # P4: form URL, calendly, assignment text
│   │   │   ├── drive-panel.tsx            # P5: link folder, subfolder status, sheet config, sync button
│   │   │   ├── import-report.tsx          # P5
│   │   │   └── create-from-drive.tsx      # P5
│   │   ├── pipeline/kanban.tsx            # 8 columns
│   │   └── email/template-editor.tsx      # variable toolbar for all variables
│   │
│   └── types/{index,prisma-json}.ts
│
└── tests/
    ├── vitest.config.ts
    ├── setup.ts                   # SQLite test DB (prisma/test.db) — see Conventions → Tests
    ├── fixtures/
    │   ├── sheets/                # P5: master.json, status.json, responses.json (recorded tab reads)
    │   └── docs/                  # P5: feedback-doc-*.txt (recorded Google Doc exports)
    ├── unit/
    │   ├── ai/{parse-resume,score-application,parse-feedback-doc}.test.ts
    │   ├── email/{render-template,actions}.test.ts
    │   ├── extract/text.test.ts
    │   ├── pipeline/{transitions,feedback-aggregate}.test.ts
    │   ├── google/{names,status-map,master-tab,docs-match}.test.ts
    │   └── files/storage-drive.test.ts   # googleapis mocked
    └── integration/
        ├── api/{auth,jobs,candidates,email,settings,applications-stage,feedback,email-actions,profile}.test.ts
        ├── api/{sync-form-responses,import-from-drive,link-drive}.test.ts   # real Google APIs against GOOGLE_TEST_FOLDER_ID
        └── e2e/smoke.spec.ts
```

## Environment Variables

Defined in `.env.example` (all vars; real values in `.env`, gitignored):

```bash
# ── Database ──────────────────────────────────────────────────────────────────
DATABASE_PROVIDER=sqlite
DATABASE_URL=file:./dev.db
# For prod (Cloud Run): DATABASE_PROVIDER=postgresql
# DATABASE_URL=postgresql://user:pass@/zer0ats?host=/cloudsql/project:region:instance

# ── Session auth ──────────────────────────────────────────────────────────────
ADMIN_PASSWORD=change-me
SESSION_SECRET=change-me-32-chars-minimum

# ── AI — primary (OpenAI-compatible) ─────────────────────────────────────────
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini

# ── AI — backup (Gemini) ─────────────────────────────────────────────────────
GEMINI_API_KEY=
GEMINI_MODEL=gemini-1.5-flash

# ── File storage ──────────────────────────────────────────────────────────────
STORAGE_TYPE=local                    # "local" | "gcs" | "drive"   (prod: drive)
UPLOAD_DIR=./uploads                  # local only
# GCS_BUCKET=                         # gcs only
# GCS_PROJECT=                        # gcs only

# ── Google Workspace (Phase 5) ────────────────────────────────────────────────
# Base64 of the service-account JSON key. Local dev only. On Cloud Run leave
# empty: the attached service account is used via Application Default Credentials.
GOOGLE_SERVICE_ACCOUNT_JSON=
# Drive folder the integration tests may write into (a sandbox folder shared
# with the service account). Google-touching tests are skipped when empty.
GOOGLE_TEST_FOLDER_ID=
# Spreadsheet ID for the form-sync integration test (a copy of the real tracker).
GOOGLE_TEST_SHEET_ID=

# ── Internal route secret (also used by Cloud Scheduler) ──────────────────────
INTERNAL_SECRET=change-me-internal

# ── App URL ───────────────────────────────────────────────────────────────────
NEXT_PUBLIC_APP_URL=http://localhost:3100
```

`src/lib/config.ts` additions: `STORAGE_TYPE: z.enum(["local","gcs","drive"])`, `GOOGLE_SERVICE_ACCOUNT_JSON: z.string().optional()`, `GOOGLE_TEST_FOLDER_ID: z.string().optional()`, `GOOGLE_TEST_SHEET_ID: z.string().optional()`. Refinement: `STORAGE_TYPE === "drive"` requires either `GOOGLE_SERVICE_ACCOUNT_JSON` or `NODE_ENV === "production"` (ADC); otherwise startup throws `Configuration error: STORAGE_TYPE=drive needs GOOGLE_SERVICE_ACCOUNT_JSON outside Cloud Run`.

> **Assumed:** SMTP settings (host, port, user, pass) are stored in the `OrgSettings` DB row and configured via the Settings UI after first login, not via env vars. The `send-email.ts` module reads them from DB at call time. Google credentials, by contrast, are env/ADC only (never stored in the DB) because they are a machine identity, not an admin preference.

## Google integration design (Phase 5)

### Credentials (`src/lib/google/auth.ts`)

```typescript
export function credentialSource(): "json" | "adc" | "none";
export function getGoogleAuth(): GoogleAuth;          // memoised
export async function getServiceAccountEmail(): Promise<string | null>;
```

- If `config.GOOGLE_SERVICE_ACCOUNT_JSON` is set: `Buffer.from(v, "base64")` → JSON → `new google.auth.GoogleAuth({ credentials, scopes })`.
- Else: `new google.auth.GoogleAuth({ scopes })` (ADC — Cloud Run attached service account).
- Scopes: `https://www.googleapis.com/auth/drive`, `https://www.googleapis.com/auth/spreadsheets.readonly`, `https://www.googleapis.com/auth/documents`.
- Every Google call goes through `withGoogleRetry(op, fn)` in `auth.ts`: retries once after 2 s on HTTP 429/5xx, logs `{ operation: "google.<api>.<op>", durationMs, status }`, throws typed `GoogleApiError { api, op, status, message }`.

**One-time admin step (documented in the Settings → Google card and README):** share the `Hiring` folder (and the tracker spreadsheet, owned by admin@smalltech.in) with the service-account email as **Editor**. Without this every Drive call returns 404 and `GET /api/google/status` reports `rootFolderReachable: false`.

### Drive (`src/lib/google/drive.ts`)

| Function | Drive API call |
|---|---|
| `listChildren(folderId, { mimeType? })` | `files.list` with `q = "'<id>' in parents and trashed = false"`, fields `id,name,mimeType,webViewLink,modifiedTime`, pages through `nextPageToken` |
| `findChildByName(folderId, name, mimeType?)` | `listChildren` + exact case-insensitive name match |
| `createFolder(parentId, name)` | `files.create` mimeType `application/vnd.google-apps.folder` |
| `uploadFile(parentId, name, mimeType, buffer)` | `files.create` multipart; returns `{ id, webViewLink }`. If a file with the same `name` exists in the folder, `files.update` its media instead (no "(1)" duplicates). |
| `downloadFile(fileId)` | `files.get(alt="media")` → Buffer (PDF/DOCX) |
| `exportDocText(fileId)` | `files.export(mimeType="text/plain")` for Google Docs |
| `getFile(fileId)` | `files.get` fields `id,name,mimeType,webViewLink,parents` |
| `trashFile(fileId)` | `files.update({ trashed: true })` |
| `extractFileId(urlOrId)` | regex `/[-\w]{25,}/` on `…/d/<id>/…`, `…?id=<id>`, `…/file/d/<id>`; returns the input unchanged if it already looks like an ID |
| `webViewLink(fileId)` | `https://drive.google.com/file/d/${id}/view` (no API call) |

### Sheets (`src/lib/google/sheets.ts`)

`readTab(sheetId, tabName)` → `spreadsheets.values.get(range = "'<tab>'")` → `{ headers: string[]; rows: Record<string, string>[] }` where headers are trimmed and each row is keyed by header text (missing cells → `""`). `listTabs(sheetId)` → `spreadsheets.get(fields="sheets.properties.title")`. Header lookup helper `col(row, ...aliases)` returns the first present header matching an alias case-insensitively after trimming.

### Docs (`src/lib/google/docs.ts`)

- `createDoc(parentFolderId, title, bodyText)` — `docs.create({ title })` then `files.update({ addParents: parentFolderId, removeParents: <root> })` then `documents.batchUpdate(insertText at index 1)`. Returns `{ docId, webViewLink }` with link `https://docs.google.com/document/d/${id}/edit`.
- `getDocText(docId)` — `drive.exportDocText`.
- `replaceDocBody(docId, bodyText)` — `documents.get` to find `endIndex`, `batchUpdate([{ deleteContentRange 1..end-1 }, { insertText at 1 }])`.

### Storage adapter (`src/lib/files/storage.ts`, Phase 5)

```typescript
export interface SaveFileOptions { filename: string; mimeType: string; driveFolderId?: string | null }
export async function saveFile(key: string, buffer: Buffer, opts: SaveFileOptions): Promise<string>;   // returns storage key
export async function getFileUrl(key: string): Promise<string>;
export async function deleteFile(key: string): Promise<void>;
export function isDriveKey(key: string): boolean;   // key.startsWith("drive:")
```

- `local`: unchanged behaviour (`opts` ignored); `getFileUrl` → `/uploads/<key>`.
- `gcs`: unchanged (still "not implemented" until needed; kept as an env option).
- `drive`: `saveFile` requires `opts.driveFolderId` (the job's `resumesFolderId`); throws `DriveFolderMissingError` (route maps to 400 `DRIVE_FOLDER_NOT_LINKED`) when null. Uploads as `opts.filename`, returns `"drive:<fileId>"`. `getFileUrl("drive:<id>")` → `webViewLink`. `deleteFile("drive:<id>")` → `trashFile`. Drive keys are recognised by prefix regardless of the current `STORAGE_TYPE`, so switching the env var never breaks existing records.
- Drive filename convention: `"{firstName} {lastName} - Resume.{ext}"` and `"{firstName} {lastName} - Cover Letter.{ext}"` (built by `buildDriveFilename()`); a re-upload overwrites the same file.
- Callers (ingest, resume upload) set `Candidate.resumeDriveFileId` when the returned key is a Drive key.

## Coding Conventions

### Naming

| Construct | Convention | Example |
|---|---|---|
| Files | kebab-case | `parse-resume.ts`, `feedback-panel.tsx` |
| React components | PascalCase default export | `FeedbackPanel`, `DrivePanel` |
| Utility functions | camelCase named export | `parseResume`, `syncFormResponses` |
| Constants | SCREAMING_SNAKE | `MAX_FILE_SIZE_MB`, `ALLOWED_TRANSITIONS` |
| Prisma models | PascalCase (generated) | `Application`, `InterviewFeedback` |
| Enum-ish String columns | SCREAMING_SNAKE values | `"SCREENING_SENT"`, `"REJECTION_PRE_INTERVIEW"` |
| API route exports | `GET`, `POST`, `PUT`, `DELETE` (named, no default) | Next.js App Router convention |
| Env vars | SCREAMING_SNAKE | `GOOGLE_SERVICE_ACCOUNT_JSON` |

### TypeScript

- `"strict": true` in `tsconfig.json`.
- No `any` at module boundaries; use `unknown` + Zod parse or explicit type assertion with comment.
- All API route request bodies validated with Zod schemas defined at the top of the route file; enum values come from the constant arrays in `src/types/prisma-json.ts`.
- All Prisma JSON-string fields are read via `JSON.parse` into the typed interfaces from `src/types/prisma-json.ts` and written with `JSON.stringify` — never stored or returned as raw strings from `GET` routes (routes parse them before responding, as `candidates/[id]/route.ts` already does).
- `src/lib/config.ts` exports a single `config` object parsed from `process.env` at module load; any missing required var throws at startup.
- `Candidate.email` is normalised with `normaliseEmail()` on every write path (ingest, CSV import, Drive import, sync matching).

### Error Shape

Every API route returns exactly one of:
```typescript
type ApiSuccess<T> = { data: T };
type ApiError   = { error: { code: string; message: string; details?: unknown } };
```

Common error codes: `VALIDATION_ERROR`, `NOT_FOUND`, `UNAUTHORIZED`, `CONFLICT`, `INTERNAL_ERROR`. Phase 4/5 additions: `INVALID_TRANSITION`, `TERMINAL_STAGE`, `SMTP_NOT_CONFIGURED`, `CALENDLY_NOT_CONFIGURED`, `FORM_URL_NOT_CONFIGURED`, `INTERVIEW_NOT_SCHEDULED`, `STAGE_NOT_ELIGIBLE`, `GOOGLE_NOT_CONFIGURED`, `GOOGLE_API_ERROR`, `DRIVE_FOLDER_NOT_LINKED`, `SHEET_NOT_CONFIGURED`, `IMPORT_IN_PROGRESS`.

### Logging (pino — required fields on every structured log)

```typescript
logger.info({
  requestId: string,   // nanoid(8); assigned on route entry, passed through
  operation: string,   // e.g. "candidate.ingest", "ai.parse", "email.send", "google.drive.upload", "import.drive", "sync.form"
  durationMs: number,
  model?: string, promptTokens?: number, completionTokens?: number, provider?: "openai" | "gemini",
  errorCode?: string, errorMessage?: string,
}, "human-readable message");
```

Google calls additionally log `api: "drive" | "sheets" | "docs"`, `status`, and the entity id (`fileId` / `sheetId` / `docId`). Never log file contents, sheet rows, or the service-account key.

### File Upload Constraints

- Max size: 10 MB (enforced in route handler before writing to storage).
- Accepted MIME types: `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`.
- Storage key format: local `resumes/{candidateId}/{timestamp}-{sanitized-filename}`; drive `drive:{fileId}`.

### Tests

- **Unit** (`tests/unit/`): fully deterministic; LLM calls mocked via `vi.mock("@/lib/ai/client")`; `googleapis` mocked via `vi.mock("googleapis")`; no DB.
- **Integration / API** (`tests/integration/api/`): call Next.js route handlers by importing them directly (no HTTP server); real LLM calls for the AI-touching tests (structural assertions, not exact prose); SMTP mocked via `nodemailer-mock`; **real Google APIs** for `sync-form-responses`, `import-from-drive`, `link-drive` tests against `GOOGLE_TEST_FOLDER_ID` / `GOOGLE_TEST_SHEET_ID` — those files `describe.skipIf(!process.env.GOOGLE_SERVICE_ACCOUNT_JSON)`.
- **Database engine in tests:** the implemented harness (`tests/setup.ts`) points Prisma at `prisma/test.db` (SQLite) and runs `prisma migrate deploy` (fallback `db push`) before all tests, then truncates every table (the truncate list must be extended with `interviewFeedback` and `importRun`, and `formQuestion`/`screeningForm` removed). > **Assumed:** this deviates from the original "tests on Postgres" intent; it is kept because the String-typed schema is engine-neutral and the migration SQL is written to run on both. A Postgres run of the same suite (`DATABASE_PROVIDER=postgresql DATABASE_URL=… pnpm test:run`) is the pre-deploy check, not the per-phase gate.
- **E2E** (`tests/integration/e2e/`): Playwright against live dev server (`pnpm dev`) on port 3100; asserts visible DOM content.
- Run unit + integration: `pnpm test:run` (= `vitest run --config tests/vitest.config.ts`).
- Run E2E: `pnpm playwright test`.

### Dev Port

`"dev": "next dev -p 3100"` in `package.json`. All commands run from the repo root.
