# Architecture: Zer0-ATS

## System Overview

Zer0-ATS is a single-process Next.js 15 App Router application. All API routes, server components, file handling, AI calls, email sending and Google API calls run within the same Next.js process deployed as a single Cloud Run container. There is no separate backend service, no queue and no background worker. The admin authenticates via a session cookie (iron-session, single password from env). From Phase 4 onward there are **no candidate-facing pages** (candidates use the org's Google Form).

From Phase 5 the system has two stores with a clear division of authority:

| Store | Owns | Role |
|---|---|---|
| **Google Drive** — the tracker spreadsheet (master tab, status tab, form-responses tab) and the role folder (`Candidate Resumes/`, `Candidate Submissions/`, `Candidate Feedbacks/`, JD doc) | Candidate identity and profile columns, status and process dates, form answers, resume files, submission and feedback docs | **Source of truth.** Whatever the team edits in the sheet or Drive wins. |
| **ATS database** (Prisma; SQLite dev / PostgreSQL prod) | A mirror of every sheet row plus ATS-only data: AI scores and reasoning, email templates and logs, structured `InterviewFeedback` rows and the hiring decision, scoring criteria, per-field sync snapshots, conflict log, sync runs | **Mirror / cache + ATS-only data.** Rebuildable from Drive except for the ATS-only tables. |

Synchronisation is **two-way, on demand only**: a per-job "Sync with Drive" button, a global "Sync all" button, a CLI, and an optional `POST /api/internal/sync` for Cloud Scheduler. There are no Drive watchers, push notifications or webhooks. Each sync reads the three tabs in one batched Sheets call, lists the three folders, runs a **three-way merge per mapped field** (last-synced snapshot vs ATS vs sheet; sheet wins on true conflict), applies pulls to the DB, runs AI parse/score where new material arrived, and writes all pushes back with one batched Sheets write per tab (≈ 6–10 Google API calls per job regardless of row count, plus one download per new resume or changed doc). For an **existing** sheet row, only the four ATS-computed columns (`AI Score`, `AI Score Breakdown`, `ATS Link`, `Last Synced`) are ever written back — Drive is authoritative for every human-editable field, so the sync never pushes Status, Priority, Recruiter Notes or profile fields into a row that already exists in the sheet (new, ATS-originated rows are still populated in full on append). The design is in `src/lib/google/sync/` and specified in `spec/data.md` → Lifecycle: Sync.

Google access is a **single OAuth 2.0 web-flow connection as one Workspace user** (`admin@smalltech.in`, the owner of the sheet and folder), established once from Settings and refreshed transparently. There is no service account and no per-user Google login.

## Stack

| Concern | Choice | Rationale |
|---|---|---|
| Framework | Next.js 15 (App Router) | Stated requirement |
| Language | TypeScript (strict mode) | Stated requirement |
| ORM | Prisma 5 | Stated requirement; typed client, migration CLI, SQLite + Postgres connectors. Prisma 5 has no `Json`/`enum` on SQLite, so JSON and enum columns are `String` with Zod-enforced shapes at the application layer |
| Database dev / test | SQLite (`prisma/dev.db`, `prisma/test.db`) | Stated requirement; zero-setup; the test harness (`tests/setup.ts`) provisions `prisma/test.db` |
| Database prod | PostgreSQL 15+ (Cloud SQL) | Stated requirement (Cloud Run). Same schema; `DATABASE_PROVIDER=postgresql`. Pre-deploy check: run the suite once against Postgres |
| AI primary | OpenAI SDK v4 (custom base URL) | Stated requirement; user supplies their own router |
| AI backup | `@google/generative-ai` (Gemini) | Stated requirement; wired as fallback behind the LLM abstraction |
| Email | Nodemailer (SMTP via Gmail App Password) | Stated requirement; no OAuth for mail |
| Google Workspace | `googleapis` (official Node client) with **OAuth 2.0 web flow, one Workspace user** | Decision (final): the app acts as `admin@smalltech.in`, which owns the `Hiring/` folder and the tracker sheet, so no sharing step is needed and files the app did not create are readable/writable. Scopes: `https://www.googleapis.com/auth/drive` (full — required to read/write files not created by the app), `https://www.googleapis.com/auth/spreadsheets`, `https://www.googleapis.com/auth/documents`, `https://www.googleapis.com/auth/userinfo.email`. `access_type=offline` + `prompt=consent` so a refresh token is always issued. OAuth consent screen type **Internal** (Workspace) — no Google verification needed. Tokens live in `OrgSettings`, refresh token encrypted at rest |
| Token encryption | Node `crypto` AES-256-GCM, key derived from `SESSION_SECRET` via HKDF-SHA256 | > **Assumed:** no KMS at this scale; `SESSION_SECRET` is already the one secret the deployment must protect |
| File storage | `local` (dev) / `gcs` / **`drive`** (Phase 5, the production default) | Decision: Drive is the storage backend. `STORAGE_TYPE=drive` uploads resumes into the job's `Candidate Resumes/` folder. `local` stays for dev/tests; `gcs` remains a documented-but-unused option. Abstracted behind `src/lib/files/storage.ts` |
| Auth (admin) | iron-session (encrypted cookie, single admin password) | Stated requirement: "simple session auth / single hardcoded admin password" |
| UI | shadcn/ui + Tailwind CSS 3 | Stated requirement |
| PDF / DOCX text extraction | pdf-parse / mammoth | Stated requirement |
| Rich-text editor | TipTap (headless, shadcn-compatible) | > **Assumed:** email template body needs HTML editing |
| CSV parsing | papaparse | As built in Phase 2 |
| Drag-and-drop | @dnd-kit | As built in Phase 3 |
| Package manager | pnpm | > **Assumed:** fast installs, strict hoisting |
| Test runner | Vitest (`pnpm test:run` = `vitest run --config tests/vitest.config.ts`) | > **Assumed:** first-class ESM + TypeScript |
| E2E | Playwright | > **Assumed:** JS-driven flows require a headless browser |
| Structured logging | pino (pino-pretty in dev) | > **Assumed:** JSON output, low overhead |
| Validation | Zod | > **Assumed:** schema validation at all API boundaries |
| Scripts | tsx (`prisma/seed.ts`, `scripts/sync-drive.ts`) | As built |
| Dev port | 3100 | > **Assumed:** avoids conflict with common 3000 |
| Prod deployment | Cloud Run (GCP), domain: hiring.smalltech.in | Stated in brief |

## Prisma Schema

File: `prisma/schema.prisma`. This is the complete Phase 4+5 schema (replaces Phases 1–3 in full). Enum-like and JSON columns are `String` (SQLite); the accepted values/shapes are given in comments and enforced by Zod schemas and the constant arrays in `src/types/prisma-json.ts`.

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  // Dev/test: SQLite. Prod: provider "postgresql" (set via DATABASE_PROVIDER at
  // generate time) and the same migrations. Prisma 5 has no Json/enum on SQLite,
  // so those columns are String; Zod enforces the enum values and JSON shapes.
  provider = "sqlite"
  url      = env("DATABASE_URL")
}

// ─── Org Settings (singleton — exactly one row) ───────────────────────────────

model OrgSettings {
  id             String   @id @default("singleton")
  name           String   @default("Zer0-ATS")
  calendlyUrl    String?  // org default; Job.calendlyUrl overrides
  smtpHost       String?
  smtpPort       Int?
  smtpUser       String?
  smtpPass       String?  // stored as-is; never logged or returned
  smtpFromName   String?
  smtpFromEmail  String?

  // ── Phase 4: process settings ──
  // When true, creating a candidate (upload or CSV) immediately sends the
  // SCREENING email and moves NEW → SCREENING_SENT. Default false: screening
  // emails go out in batches from the job page.
  autoSendScreeningOnCreate Boolean  @default(false)
  // IANA timezone used to format {{interview_datetime}} in emails, dates written
  // to the sheet and dates in mirrored Google Docs.
  timezone                  String   @default("Asia/Kolkata")

  // ── Phase 5: Google connection (OAuth 2.0, single Workspace user) ──
  // Encrypted with AES-256-GCM (src/lib/crypto.ts); never returned by the API.
  googleRefreshToken    String?
  googleAccessToken     String?   // encrypted; refreshed transparently by getAuthorizedClient()
  googleTokenExpiresAt  DateTime?
  googleConnectedEmail  String?   // shown in Settings, e.g. "admin@smalltech.in"
  // JSON-serialised string[] of granted scopes (from the token response)
  googleScopes          String    @default("[]")
  googleConnectedAt     DateTime?
  // Drive folder ID of the org's "Hiring/" root folder. Used by "Create job from
  // Drive" to list role folders.
  hiringRootFolderId    String?

  updatedAt      DateTime @updatedAt
}

// ─── Jobs ─────────────────────────────────────────────────────────────────────

model Job {
  id          String   @id @default(cuid())
  title       String
  description String?  // used verbatim in AI role-relevance scoring prompt
  // JobStatus: "OPEN" | "CLOSED" | "ARCHIVED"
  status      String   @default("OPEN")

  // ── Phase 4: process settings ──
  // Public Google Form link rendered as {{form_link}}.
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
  // Google Doc ID of the JD doc in the role folder. Not merely informational:
  // its text is re-exported and one-way overwritten into Job.description on
  // every non-dry sync run when different (see data.md → Lifecycle: Sync, docs
  // phase) — Drive is authoritative for the JD, so admin edits to `description`
  // in the ATS are overwritten at the next sync unless also made in the doc.
  jdDocId             String?
  // The tracker spreadsheet and its three tab titles. The responses tab is
  // auto-detected (first tab starting with "Form Responses"); master and status
  // tabs are chosen by the admin from the sheet's tab list (pre-selected by
  // header sniffing — see src/lib/google/sync/columns.ts → detectTabs()).
  trackerSheetId      String?
  masterTabName       String?   // e.g. "Candidate master"
  statusTabName       String?   // e.g. "Status tracker"
  responsesTabName    String?   // e.g. "Form Responses 1"
  // Set after every COMPLETED sync run for this job (manual, scheduled or CLI).
  lastSyncAt          DateTime?
  lastSyncRunId       String?

  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt

  applications    Application[]
  scoringCriteria ScoringCriteria?
  syncRuns        SyncRun[]
}

// ─── Candidates (person entity — one per unique, normalised email) ───────────

model Candidate {
  id                     String    @id @default(cuid())
  firstName              String
  lastName               String
  email                  String    @unique   // always lower-cased + trimmed (normaliseEmail)
  phone                  String?
  linkedinUrl            String?
  githubUrl              String?   // Phase 4: "GitHub / Portfolio URL"
  location               String?
  // Storage keys (see storage adapter). Drive keys look like "drive:<fileId>".
  resumeUrl              String?
  coverLetterUrl         String?
  // Bare Drive file IDs for "Open in Drive" links and the sheet's Resume Link cell.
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
  syncConflicts SyncConflict[]
}

// ─── Applications (Candidate × Job — one per unique pair) ────────────────────

model Application {
  id                  String    @id @default(cuid())
  candidateId         String
  jobId               String
  // PipelineStage: "NEW" | "SCREENING_SENT" | "FORM_FILLED" | "ON_HOLD" |
  //                "SHORTLISTED" | "INTERVIEW_SCHEDULED" | "FEEDBACK_COMPLETED" |
  //                "HIRED" | "REJECTED"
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

  // Admin's per-application working notes (kept from Phase 1; manualScore removed in Phase 4)
  manualNotes         String?

  // ── Phase 5: Drive mirrors ──
  submissionDocId     String?   // "<Name>" doc in Candidate Submissions/
  feedbackDocId       String?   // "<Name> - Feedback" doc in Candidate Feedbacks/
  feedbackDocSyncedAt DateTime? // last time the ATS wrote the feedback doc
  // Drive modifiedTime of the feedback doc when it was last LLM-parsed by the
  // sync; docs whose modifiedTime is not newer are not re-parsed.
  feedbackDocParsedModifiedTime DateTime?
  // Set when the sheet row for this application disappeared (row deleted or its
  // email changed). Archived applications are hidden by default, never deleted,
  // and never pushed back to the sheet.
  archivedAt          DateTime?
  archivedReason      String?   // "ROW_DELETED" | "EMAIL_CHANGED" | "MANUAL"

  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt

  candidate     Candidate           @relation(fields: [candidateId], references: [id], onDelete: Cascade)
  job           Job                 @relation(fields: [jobId], references: [id])
  score         ApplicationScore?
  formResponse  FormResponse?
  emailLogs     EmailLog[]
  stageHistory  StageHistory[]
  feedbacks     InterviewFeedback[]
  syncSnapshot  SyncSnapshot?
  syncConflicts SyncConflict[]

  @@unique([candidateId, jobId])
}

// ─── AI-parsed + sheet-imported candidate profile (per Candidate) ────────────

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
  summary                 String?  // AI-written 3–5 sentence professional summary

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
  // JSON-serialised string[] of profile field names the admin edited (or that
  // were pulled from the sheet). parseResume() never overwrites these.
  adminEditedFields       String   @default("[]")
  parsedAt                DateTime @default(now())
  updatedAt               DateTime @updatedAt

  candidate Candidate @relation(fields: [candidateId], references: [id], onDelete: Cascade)
}

// ─── Per-criterion AI score (per Application, recomputed after form answers) ──

model ApplicationScore {
  id                  String   @id @default(cuid())
  applicationId       String   @unique
  total               Float    // 0–100 weighted composite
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
  fromStage     String?   // null for the initial NEW entry
  toStage       String
  note          String?   // e.g. "Screening email sent", "Synced from Drive (row 17)"
  changedAt     DateTime  @default(now())

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)
}

// ─── Scoring criteria (per Job, configurable by admin) ───────────────────────

model ScoringCriteria {
  id                 String   @id @default(cuid())
  jobId              String   @unique
  skillsWeight       Float    @default(0.3)    // must sum to 1.0 with others
  experienceWeight   Float    @default(0.25)
  educationWeight    Float    @default(0.2)
  relevanceWeight    Float    @default(0.25)
  // JSON-serialised string[]
  requiredSkills     String   @default("[]")
  preferredSkills    String   @default("[]")
  minExperienceYears Float?
  // EducationLevel
  minEducationLevel  String   @default("NONE")
  updatedAt          DateTime @updatedAt

  job Job @relation(fields: [jobId], references: [id], onDelete: Cascade)
}

// ─── Google Form response (one per Application; pulled from the responses tab) ─

model FormResponse {
  id              String   @id @default(cuid())
  applicationId   String   @unique
  // FormResponseSource: "GOOGLE_FORM" (pulled by sync) | "IMPORT" (legacy value, treated the same)
  source          String   @default("GOOGLE_FORM")
  // JSON-serialised FormAnswer[]  { question: string, answer: string }
  // `question` is the sheet header text verbatim; order = column order.
  answers         String
  // Email typed into the form (already normalised); kept for audit.
  respondentEmail String?
  // 1-based row index in the responses tab at the last sync.
  sheetRowIndex   Int?
  submittedAt     DateTime @default(now())   // the form Timestamp
  updatedAt       DateTime @updatedAt

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)
}

// ─── Panel interview feedback (one row per application × interviewer) ─────────

model InterviewFeedback {
  id              String   @id @default(cuid())
  applicationId   String
  interviewerName String   // free text, e.g. "Sai", "Vivek", "Gunjan"
  // 1 Strongly Don't Recommend · 2 Don't Recommend · 3 Recommend · 4 Strongly Recommend
  rating          Int
  // JSON-serialised CriteriaScores: all keys optional, each 0–10
  // { communication?, leadership?, problemDesign?, problemSolving?, programming?, systemDesign?, gtmStrategy?, analyticsData? }
  criteriaScores  String   @default("{}")
  notes           String   // "Recommendation Notes" — required, non-empty
  // FeedbackSource: "ATS" | "DRIVE_IMPORT" (parsed from the feedback doc by a sync)
  source          String   @default("ATS")
  submittedAt     DateTime @default(now())
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)

  @@unique([applicationId, interviewerName])
}

// ─── Email templates (global; six rows, one per EmailType) ───────────────────

model EmailTemplate {
  id        String   @id @default(cuid())
  // EmailType: "SCREENING" | "SHORTLIST" | "REJECTION_PRE_INTERVIEW" |
  //            "FORM_REMINDER" | "INTERVIEW_REMINDER" | "REJECTION_POST_INTERVIEW"
  type      String   @unique
  name      String
  subject   String   // may contain {{variable}} placeholders
  body      String   // HTML; may contain {{variable}} placeholders
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}

// ─── Email send log (per Application) ────────────────────────────────────────

model EmailLog {
  id            String   @id @default(cuid())
  applicationId String
  // EmailType (resolved template type, e.g. REJECTION_POST_INTERVIEW)
  type          String
  subject       String
  // EmailStatus: "PENDING" | "SENT" | "FAILED"
  status        String   @default("PENDING")
  errorMessage  String?
  sentAt        DateTime @default(now())

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)
}

// ─── Phase 5: sync bookkeeping ───────────────────────────────────────────────

// One row per sync run of one job (a global sync creates one run per job).
model SyncRun {
  id          String    @id @default(cuid())
  jobId       String
  dryRun      Boolean   @default(false)
  // SyncTrigger: "MANUAL" | "SCHEDULED" | "CLI"
  trigger     String    @default("MANUAL")
  // SyncRunStatus: "RUNNING" | "COMPLETED" | "FAILED"
  status      String    @default("RUNNING")
  // JSON-serialised SyncReport (see src/types/prisma-json.ts); written progressively
  report      String    @default("{}")
  startedAt   DateTime  @default(now())
  finishedAt  DateTime?

  job       Job            @relation(fields: [jobId], references: [id], onDelete: Cascade)
  conflicts SyncConflict[]
}

// Per-application memory of the sheet as of the last successful sync — the
// "base" of the three-way merge. One per Application (a candidate in two jobs
// has two snapshots, one per tracker sheet).
model SyncSnapshot {
  id              String   @id @default(cuid())
  applicationId   String   @unique
  // 1-based data-row indexes in each tab at the last sync (null = no row yet)
  masterRowIndex  Int?
  statusRowIndex  Int?
  responsesRowIndex Int?
  // sha256 of the normalised mapped cells of each row at the last sync
  masterRowHash   String?
  statusRowHash   String?
  // JSON-serialised Record<fieldKey, string> — the normalised cell string for
  // every mapped field (both tabs) as of the last successful sync.
  values          String   @default("{}")
  syncedAt        DateTime @default(now())
  syncRunId       String?

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)
}

// A true conflict (both sides changed the same field differently since the
// snapshot). The sheet value was applied; the ATS value is recorded here.
model SyncConflict {
  id            String   @id @default(cuid())
  syncRunId     String
  applicationId String?
  candidateId   String?
  // SyncEntity: "Candidate" | "CandidateProfile" | "Application"
  entity        String
  field         String   // ATS field name, e.g. "currentEmployer", "stage"
  sheetColumn   String   // header text, e.g. "Current Employer"
  atsValue      String?  // normalised cell string the ATS had
  sheetValue    String?  // normalised cell string the sheet had (applied)
  // ConflictResolution: "SHEET_WINS" (only value in Phase 5)
  resolution    String   @default("SHEET_WINS")
  resolvedAt    DateTime @default(now())
  // Set when the admin clicks "Re-apply ATS value" in the UI (the value is then
  // written to the ATS again and pushed at the next sync).
  reappliedAt   DateTime?

  syncRun     SyncRun      @relation(fields: [syncRunId], references: [id], onDelete: Cascade)
  application Application? @relation(fields: [applicationId], references: [id], onDelete: Cascade)
  candidate   Candidate?   @relation(fields: [candidateId], references: [id], onDelete: Cascade)
}
```

Removed relative to Phases 1–3: `ScreeningForm`, `FormQuestion`, `Application.formToken`, `Application.manualScore`, `EmailType.APPLICATION_RECEIVED`. Removed relative to the earlier Phase 5 draft: `ImportRun` (→ `SyncRun`), `Job.responsesSheetId` (→ `trackerSheetId`), `Job.lastFormSyncAt` (→ `lastSyncAt`), all service-account fields.

### Migration notes

**Phase 4 → `prisma/migrations/<ts>_phase4_process_alignment/`.** Because enum columns are `String`, the stage/type renames are plain `UPDATE`s that run identically on SQLite and Postgres. The migration SQL (hand-edited after `prisma migrate dev --create-only`) must contain, in this order:

1. Add all new Phase 4 columns (with defaults) to `OrgSettings`, `Job`, `Candidate`, `Application`, `CandidateProfile`; create `InterviewFeedback`.
2. Data migration:
   ```sql
   UPDATE "Application"  SET "stage" = 'NEW'         WHERE "stage" = 'APPLIED';
   UPDATE "Application"  SET "stage" = 'FORM_FILLED' WHERE "stage" = 'SCREENING';
   UPDATE "StageHistory" SET "fromStage" = 'NEW'         WHERE "fromStage" = 'APPLIED';
   UPDATE "StageHistory" SET "fromStage" = 'FORM_FILLED' WHERE "fromStage" = 'SCREENING';
   UPDATE "StageHistory" SET "toStage"   = 'NEW'         WHERE "toStage"   = 'APPLIED';
   UPDATE "StageHistory" SET "toStage"   = 'FORM_FILLED' WHERE "toStage"   = 'SCREENING';
   UPDATE "EmailLog"     SET "type" = 'SCREENING' WHERE "type" = 'APPLICATION_RECEIVED';
   DELETE FROM "EmailTemplate" WHERE "type" = 'APPLICATION_RECEIVED';
   ```
   `Application.appliedAt` is backfilled from `createdAt`.
3. Rebuild `FormResponse` (SQLite cannot drop columns with constraints in place): create `FormResponse_new` with the Phase 4 shape, copy rows converting `answers` from `{questionId, answer}[]` to `{question, answer}[]` by joining `FormQuestion.text` (done in a small `tsx` data script invoked from the migration folder's README; rows whose questions no longer exist keep `question = questionId`), drop the old table, rename.
4. Drop `ScreeningForm` and `FormQuestion`; drop `Application.formToken` and `Application.manualScore` (table rebuild on SQLite).
5. Update `tests/setup.ts` `cleanDatabase()` to the new table list (`interviewFeedback`, `syncConflict`, `syncSnapshot`, `syncRun` first; no `formQuestion`/`screeningForm`).

**Phase 5 → `prisma/migrations/<ts>_phase5_drive_sync/`.** Additive only: new `OrgSettings` Google columns, new `Job` Drive/sheet columns, `Candidate.*DriveFileId`, `Application.submissionDocId/feedbackDocId/feedbackDocSyncedAt/feedbackDocParsedModifiedTime/archivedAt/archivedReason`, `FormResponse.respondentEmail/sheetRowIndex`, and the three new tables. If the parked Phase 4 WIP already created `ImportRun`/`responsesSheetId`/`lastFormSyncAt`, the Phase 5 migration drops/renames them (`ALTER TABLE "Job" RENAME COLUMN "responsesSheetId" TO "trackerSheetId"` on Postgres; table rebuild on SQLite).

### JSON field TypeScript interfaces (`src/types/prisma-json.ts`)

```typescript
export interface ExperienceEntry { company: string; title: string; startDate: string; endDate: string | null; description: string | null; }
export interface EducationEntry  { institution: string; degree: string | null; field: string | null; graduationYear: number | null; }
export interface NotableProject  { name: string; description: string | null; url: string | null; }
export interface FormAnswer      { question: string; answer: string; }          // Phase 4: keyed by header text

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

// ── Phase 5: sync ──
export type SyncTrigger   = "MANUAL" | "SCHEDULED" | "CLI";
export type SyncRunStatus = "RUNNING" | "COMPLETED" | "FAILED";
export type SyncEntity    = "Candidate" | "CandidateProfile" | "Application";
export type SyncPhase     = "read" | "match" | "merge" | "apply" | "resumes" | "docs" | "ai" | "push" | "snapshot";

export interface SyncConflictSummary {
  applicationId: string | null; candidateId: string | null; candidateName: string; email: string;
  entity: SyncEntity; field: string; sheetColumn: string; atsValue: string | null; sheetValue: string | null;
}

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
    docs: { submissionsLinked: number; feedbacksLinked: number; feedbackDocsParsed: number; feedbackRowsParsed: number; skippedAtsAuthored: number; skippedUnchanged: number };
    push: { masterRowsAppended: number; statusRowsAppended: number; cellsWritten: number; columnsAdded: string[] };
    stageChanges: { applicationId: string; email: string; from: string; to: string; direction: "pull" | "push" }[];
  };
  conflictList: SyncConflictSummary[];
  archivedList: { applicationId: string; email: string; reason: "ROW_DELETED" | "EMAIL_CHANGED"; lastRowIndex: number | null }[];
  emailChanged: { rowIndex: number; oldEmail: string; newEmail: string }[];
  unmatchedDocs: { folder: "submissions" | "feedbacks" | "resumes"; fileId: string; title: string; webViewLink: string }[];
  unmatchedFormRows: { rowIndex: number; email: string }[];
  errors: { phase: SyncPhase; rowIndex?: number; email?: string; fileId?: string; message: string }[];
}

export type JobStatus       = "OPEN" | "CLOSED" | "ARCHIVED";
export type PipelineStage   = "NEW" | "SCREENING_SENT" | "FORM_FILLED" | "ON_HOLD" | "SHORTLISTED" | "INTERVIEW_SCHEDULED" | "FEEDBACK_COMPLETED" | "HIRED" | "REJECTED";
export type HiringDecision  = "PENDING" | "HIRE" | "REJECT" | "HOLD";
export type Priority        = "LOW" | "MEDIUM" | "HIGH";
export type ExperienceLevel = "FRESHER" | "ENTRY_LEVEL" | "MID_LEVEL" | "SENIOR" | "LEAD";
export type EducationLevel  = "NONE" | "ASSOCIATE" | "BACHELOR" | "MASTER" | "PHD";
export type EmailType       = "SCREENING" | "SHORTLIST" | "REJECTION_PRE_INTERVIEW" | "FORM_REMINDER" | "INTERVIEW_REMINDER" | "REJECTION_POST_INTERVIEW";
export type EmailStatus     = "PENDING" | "SENT" | "FAILED";
export type FeedbackSource  = "ATS" | "DRIVE_IMPORT";

export const PIPELINE_STAGES: readonly PipelineStage[] = [/* in order */];
export const EMAIL_TYPES: readonly EmailType[] = [/* in order */];
export const HIRING_DECISIONS, PRIORITIES, EXPERIENCE_LEVELS, EDUCATION_LEVELS, SYNC_TRIGGERS, SYNC_RUN_STATUSES /* likewise */;
```

## API Routes

All under `src/app/api/`. Every handler returns the typed JSON envelope from `src/lib/api-response.ts` (`ok<T>(data, status = 200)` / `err(code, message, status, details?)`):

```typescript
type ApiSuccess<T> = { data: T };
type ApiError = { error: { code: string; message: string; details?: unknown } };
```

**Authentication**: all routes except `/api/auth/login`, `/api/auth/logout`, `/api/google/oauth/callback` (validated by the OAuth `state` bound to the admin session — see below) and `/api/internal/*` require an admin session via `requireAdmin()` in `src/lib/session.ts` (401 if absent). Internal routes require `X-Internal-Secret` = `INTERNAL_SECRET` (403 otherwise).

**Validation**: every route parses its input with a Zod schema; 422 `VALIDATION_ERROR` on failure.

Request/response shapes and error codes are in `spec/api.md`. Inventory (P4/P5 = phase introduced; "changed" = existing route with new behaviour):

### Auth
| Method | Path | File | Description |
|---|---|---|---|
| POST | `/api/auth/login` | `auth/login/route.ts` | Password → iron-session cookie |
| POST | `/api/auth/logout` | `auth/logout/route.ts` | Destroy session |

### Settings + Google connection
| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/settings` | `settings/route.ts` | changed P4/P5 — process + Google summary fields; secrets redacted/omitted |
| PUT | `/api/settings` | `settings/route.ts` | changed P4/P5 — `autoSendScreeningOnCreate`, `timezone`, `hiringRootFolderId` |
| GET | `/api/google/oauth/start` | `google/oauth/start/route.ts` | P5 — admin session required; stores `state` nonce in the session; 302 to Google consent |
| GET | `/api/google/oauth/callback` | `google/oauth/callback/route.ts` | P5 — validates `state`, exchanges `code`, stores encrypted tokens + email, 302 to `/settings?google=connected` |
| POST | `/api/google/disconnect` | `google/disconnect/route.ts` | P5 — best-effort token revoke, clears Google fields |
| GET | `/api/google/status` | `google/status/route.ts` | P5 — `{ connected, email, scopes, expiresAt, hiringRootFolderId, rootFolderReachable, rootFolderName, error }` |
| GET | `/api/google/root-folders` | `google/root-folders/route.ts` | P5 — subfolders of the Hiring root with linked-job info |

### Jobs
| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/jobs` | `jobs/route.ts` | changed P4/P5 — `byStage` counts, sync summary fields |
| POST | `/api/jobs` | `jobs/route.ts` | changed P4/P5 — process fields; optional `driveFolderId` (links before returning) |
| POST | `/api/jobs/from-drive` | `jobs/from-drive/route.ts` | P5 — create + link from a Hiring-root subfolder; JD text → description |
| GET | `/api/jobs/[id]` | `jobs/[id]/route.ts` | changed P4/P5 — `driveLinks`, sync fields, no `screeningForm` |
| PUT | `/api/jobs/[id]` | `jobs/[id]/route.ts` | changed P4/P5 — process + Drive/sheet/tab fields |
| DELETE | `/api/jobs/[id]` | `jobs/[id]/route.ts` | Sets `status = ARCHIVED` |
| GET/PUT | `/api/jobs/[id]/scoring` | `jobs/[id]/scoring/route.ts` | Unchanged (Phase 1) |
| POST | `/api/jobs/[id]/emails/bulk` | `jobs/[id]/emails/bulk/route.ts` | P4 — bulk SCREENING / FORM_REMINDER |
| POST | `/api/jobs/[id]/link-drive` | `jobs/[id]/link-drive/route.ts` | P5 — discover/create subfolders, detect JD doc + tracker sheet + tabs |
| GET | `/api/jobs/[id]/sheet-tabs` | `jobs/[id]/sheet-tabs/route.ts` | P5 — tab list of the tracker sheet (or `?sheetId=`) with header sniffing suggestions |
| POST | `/api/jobs/[id]/sync` | `jobs/[id]/sync/route.ts` | P5 — run a sync (`dryRun` flag) → `SyncReport` |
| GET | `/api/jobs/[id]/sync-runs` | `jobs/[id]/sync-runs/route.ts` | P5 — last 20 runs with reports |
| GET | `/api/jobs/[id]/sync-conflicts` | `jobs/[id]/sync-conflicts/route.ts` | P5 — conflicts for the job (`?since=`, `?applicationId=`) |

### Sync (global)
| Method | Path | File | Description |
|---|---|---|---|
| POST | `/api/sync` | `sync/route.ts` | P5 — sync every OPEN, Drive-linked job sequentially → `SyncReport[]` |
| GET | `/api/sync-runs/[id]` | `sync-runs/[id]/route.ts` | P5 — one run with report + conflicts |
| POST | `/api/sync-conflicts/[id]/reapply` | `sync-conflicts/[id]/reapply/route.ts` | P5 — write the recorded ATS value back to the ATS (pushed at the next sync) |

### Candidates
| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/candidates` | `candidates/route.ts` | changed P4 — priority/stage filters; `?includeArchived=` |
| POST | `/api/candidates` | `candidates/route.ts` | changed P4/P5 — no auto-email (toggle), Drive storage |
| POST | `/api/candidates/import` | `candidates/import/route.ts` | changed P4 — CSV columns + toggle |
| GET | `/api/candidates/[id]` | `candidates/[id]/route.ts` | changed P4/P5 — profile fields, `driveLinks`, feedbacks |
| PUT | `/api/candidates/[id]` | `candidates/[id]/route.ts` | changed P4 — person + recruiter fields |
| DELETE | `/api/candidates/[id]` | `candidates/[id]/route.ts` | changed P5 — trashes Drive files; sheet row is **not** touched (logged) |
| PUT | `/api/candidates/[id]/profile` | `candidates/[id]/profile/route.ts` | P4 — partial profile update, records `adminEditedFields` |
| POST | `/api/candidates/[id]/resume` | `candidates/[id]/resume/route.ts` | changed P4/P5 — Drive upload, re-parse honouring locks, re-score |
| POST | `/api/candidates/[id]/reparse` | `candidates/[id]/reparse/route.ts` | P4 — re-run parse (`force` clears locks) |

### Applications
| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/applications` | `applications/route.ts` | changed P4 — 9 stages, `feedbackSummary`; `?includeArchived=` |
| GET | `/api/applications/[id]` | `applications/[id]/route.ts` | changed P4/P5 — feedbacks, formResponse, driveLinks, `sync: { lastSyncAt, snapshotAt, recentConflicts }` |
| PUT | `/api/applications/[id]` | `applications/[id]/route.ts` | changed P4 — notes + timestamps; no `manualScore` |
| PUT | `/api/applications/[id]/stage` | `applications/[id]/stage/route.ts` | changed P4 — new matrix, `interviewAt`, SHORTLIST email |
| POST | `/api/applications/[id]/rescore` | `applications/[id]/rescore/route.ts` | P4 — re-run AI scoring (session-protected wrapper around `scoreApplication`) |
| POST | `/api/applications/[id]/emails` | `applications/[id]/emails/route.ts` | P4 — send one action email (SCREENING / SHORTLIST / REJECTION / FORM_REMINDER / INTERVIEW_REMINDER) |
| GET/POST | `/api/applications/[id]/feedback` | `applications/[id]/feedback/route.ts` | P4 — list + upsert feedback |
| PUT/DELETE | `/api/applications/[id]/feedback/[fid]` | `applications/[id]/feedback/[fid]/route.ts` | P4 |
| PUT | `/api/applications/[id]/decision` | `applications/[id]/decision/route.ts` | P4 — hiring decision (+ optional stage) |
| POST | `/api/applications/[id]/submission-doc` | `applications/[id]/submission-doc/route.ts` | P5 — create `<Name>` doc |
| POST | `/api/applications/[id]/feedback-doc` | `applications/[id]/feedback-doc/route.ts` | P5 — write the feedback doc now |
| POST | `/api/applications/[id]/archive` | `applications/[id]/archive/route.ts` | P5 — `{ archived: boolean }` manual archive/unarchive (`archivedReason = MANUAL`) |

### Email
| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/email-templates` | `email-templates/route.ts` | changed P4 — six types, auto-seed, `variables` |
| GET/PUT | `/api/email-templates/[id]` | `email-templates/[id]/route.ts` | changed P4 — required-variable check |
| POST | `/api/email-templates/preview` | `email-templates/preview/route.ts` | P4 |
| POST | `/api/email/send` | `email/send/route.ts` | changed P4 — alias of `/api/applications/[id]/emails` |

### Internal (X-Internal-Secret)
| Method | Path | File | Description |
|---|---|---|---|
| POST | `/api/internal/parse` | `internal/parse/route.ts` | changed P4 — `jobTitle`, `force` |
| POST | `/api/internal/score` | `internal/score/route.ts` | changed P4 — default `includeFormAnswers` |
| POST | `/api/internal/sync` | `internal/sync/route.ts` | P5 — optional Cloud Scheduler trigger; same as `POST /api/sync` with `trigger = SCHEDULED` |

### Removed in Phase 4
`/api/jobs/[id]/form`, `/api/forms/*`, `/api/submit/[token]`, page `/apply/[token]`, page `/jobs/[id]/form`. Removed relative to the earlier Phase 5 draft: `/api/jobs/[id]/import-from-drive`, `/api/jobs/[id]/import-runs`, `/api/jobs/[id]/sync-form-responses`, `/api/internal/sync-form-responses`, page `/jobs/[id]/import` (→ `/jobs/[id]/sync`), CLI `import:drive` (→ `sync:drive`).

**Allowed stage transitions** (Phase 4, `src/lib/pipeline/transitions.ts`, enforced for admin-initiated changes; sheet-driven stage pulls bypass the matrix — see data.md):
```
NEW                 → SCREENING_SENT | ON_HOLD | REJECTED
SCREENING_SENT      → FORM_FILLED | ON_HOLD | SHORTLISTED | REJECTED
FORM_FILLED         → ON_HOLD | SHORTLISTED | REJECTED
ON_HOLD             → SHORTLISTED | REJECTED
SHORTLISTED         → INTERVIEW_SCHEDULED | ON_HOLD | REJECTED
INTERVIEW_SCHEDULED → FEEDBACK_COMPLETED | HIRED | REJECTED
FEEDBACK_COMPLETED  → HIRED | REJECTED
HIRED               → (terminal)
REJECTED            → (terminal)
```
`NEW → ON_HOLD`, `SCREENING_SENT → SHORTLISTED` and `SHORTLISTED → ON_HOLD` are allowed because the tracker sheet shows candidates put on hold or shortlisted without a filled form; everything else follows the sheet order exactly. `FEEDBACK_COMPLETED` ("interview happened, panel feedback is in, awaiting the hiring decision") is an optional intermediate stage between `INTERVIEW_SCHEDULED` and the final decision — `INTERVIEW_SCHEDULED → HIRED`/`REJECTED` remain allowed directly, so using it is never required.

## Google integration modules

### `src/lib/google/auth.ts` (OAuth 2.0, single Workspace user)

```typescript
export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/userinfo.email",
] as const;
export function oauthRedirectUri(): string;                 // `${config.NEXT_PUBLIC_APP_URL}/api/google/oauth/callback`
export function buildAuthUrl(state: string): string;        // access_type=offline, prompt=consent, include_granted_scopes=true, scope=GOOGLE_SCOPES
export async function exchangeCode(code: string): Promise<{ refreshToken: string; accessToken: string; expiresAt: Date; scopes: string[]; email: string }>;
export async function getAuthorizedClient(): Promise<OAuth2Client>;   // throws GoogleNotConnectedError
export async function disconnect(): Promise<void>;          // revoke (best effort) + clear OrgSettings fields
export async function isConnected(): Promise<boolean>;
export class GoogleNotConnectedError extends Error {}
export class GoogleApiError extends Error { api: "drive" | "sheets" | "docs" | "oauth"; op: string; status?: number }
```

`getAuthorizedClient()` reads `OrgSettings`, decrypts the tokens, creates an `OAuth2Client` with `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, and if `googleTokenExpiresAt` is within 60 s (or null) calls `refreshAccessToken()` and persists the new encrypted access token + expiry. A `400 invalid_grant` on refresh clears the connection and throws `GoogleNotConnectedError` (the admin must reconnect). The client instance is cached per process for its lifetime with the `tokens` event re-persisting rotations. All Drive/Sheets/Docs calls go through this client; there is no service-account or ADC path.

### `src/lib/crypto.ts`

`encrypt(plain: string): string` / `decrypt(payload: string): string`. Key = HKDF-SHA256(`SESSION_SECRET`, salt `"zer0-ats-google-tokens"`, info `"aes-256-gcm"`, 32 bytes). Output format `v1:<base64 iv>:<base64 ciphertext>:<base64 tag>`. Never logs plaintext. Rotating `SESSION_SECRET` invalidates stored tokens (Settings then shows "Reconnect Google").

### `src/lib/google/drive.ts`

`listChildren(folderId, { mimeType?, pageSize = 1000 })` (fields: id, name, mimeType, modifiedTime, webViewLink, size), `findChildByName(folderId, name, mimeType?)` (case-insensitive exact), `getFile(id)`, `createFolder(parentId, name)`, `uploadFile(parentId, name, mimeType, buffer, { replaceExistingId? })`, `downloadFile(id): Buffer`, `exportDocText(id): string`, `trashFile(id)`, `copyFile(id, name, parentId)`, `extractFileId(urlOrId): string | null` (handles `/file/d/<id>/`, `/document/d/<id>/`, `/spreadsheets/d/<id>/`, `open?id=`, `/folders/<id>`, bare IDs). Every call: one retry on 429/5xx with 1 s backoff, then `GoogleApiError`.

### `src/lib/google/sheets.ts`

`getSpreadsheetMeta(sheetId): { title, tabs: { title, sheetId, index, rowCount, columnCount }[] }`, `readTabs(sheetId, tabs: string[]): Record<tab, { headers: string[]; rows: string[][] }>` (**one** `spreadsheets.values.batchGet` with ranges `'<tab>'!A1:ZZ`; cells returned as formatted strings, `valueRenderOption: FORMATTED_VALUE`, `dateTimeRenderOption: FORMATTED_STRING`), `batchWriteCells(sheetId, writes: { tab, rowIndex, colIndex, value }[])` (**one** `spreadsheets.values.batchUpdate` per tab, `valueInputOption: USER_ENTERED`, writes coalesced into contiguous ranges), `appendRows(sheetId, tab, rows: string[][])` (`values.append`, `insertDataOption: INSERT_ROWS`), `appendHeaderColumns(sheetId, tab, headers: string[])` (writes into the first empty header cells after the last non-empty header; grows the grid with `spreadsheets.batchUpdate` `appendDimension` only if needed). `a1(tab, row, col)` helper. All reads/writes count towards `SyncReport.apiCalls`.

### `src/lib/google/docs.ts`

`createDoc(parentFolderId, title, bodyText)`, `getDocText(id)` (via `documents.get`, paragraphs joined by `\n`), `replaceDocBody(id, bodyText)` (one `documents.batchUpdate`: delete range 1..end, insert text). Plain text only (no styling).

### `src/lib/google/link-job-folder.ts`

`linkJobFolder(jobId, folderId, { createMissing = true })` → discovers/creates `Candidate Resumes`, `Candidate Submissions`, `Candidate Feedbacks`; detects `JD - *` Google Doc; detects the single spreadsheet in the folder as `trackerSheetId`; calls `detectTabs()` to pre-fill `responsesTabName` (first tab starting `Form Responses`), `masterTabName` (tab whose header row contains `Recruiter Notes`), `statusTabName` (tab whose header row contains `Screening Form Filled`) — only when currently null. Returns `LinkDriveResult`.

### `src/lib/google/sync/` (Phase 5 core)

| File | Exports | Role |
|---|---|---|
| `columns.ts` | `FIELD_SPECS: FieldSpec[]`, `STATUS_VOCAB`, `ATS_COLUMNS`, `resolveHeaders(headers, tab)`, `detectTabs(meta, headerRows)`, `normaliseCell(spec, raw)`, `cellsEqual(spec, a, b)`, `atsToCell(spec, ctx)`, `cellToPatch(spec, cell)` | The single field ↔ column mapping (both tabs, both directions), header aliases, per-field normalisation/equality, the sheet's Status vocabulary, and the four ATS-appended columns. **Pure** (no I/O). |
| `merge.ts` | `mergeRow(specs, base, ats, sheet): MergeResult`, `hashRow(specs, cells)` | The three-way merge per field (sheet wins on true conflict). **Pure**, unit-tested exhaustively. |
| `pull.ts` | `readSheet(job)`, `matchRows(...)`, `applyPulls(...)`, `pullResumes(...)`, `pullDocs(...)`, `runAi(...)` | Read tabs + folders, match rows to applications by normalised email, apply merge pulls to the DB, link/download resumes, link/parse docs, run parse/score for new material. |
| `push.ts` | `planPushes(...)`, `ensureAtsColumns(...)`, `writePushes(...)` | Compute cells/rows to write (incl. AI/ATS columns), append missing headers, batched writes, return counts. |
| `index.ts` | `syncJob(jobId, opts: { dryRun?: boolean; trigger?: SyncTrigger }): Promise<SyncReport>`, `syncAll(opts)`, `SyncInProgressError` | Orchestrates the phases in order, owns the `SyncRun` row, progressive report writes, snapshot commit, error capture. |
| `snapshot.ts` | `loadSnapshots(jobId)`, `commitSnapshots(...)` | Snapshot read/write helpers. |
| `resumes.ts` | `matchResumeFile(files, candidate, resumeLinkCell)`, `pickNewest(files)` | Resume Link → file ID first; else filename token match; `(1)`/`(2)` duplicates collapsed to the newest `modifiedTime`. Pure. |
| `docs-match.ts` | `matchDocTitleToCandidate(title, candidates)`, `isAtsAuthoredFeedbackDoc(text)` | Title → candidate (uses `src/lib/names.ts`), marker detection for docs the ATS wrote. Pure. |

Other Phase 5 modules: `src/lib/google/mirror-feedback-doc.ts` (`mirrorFeedbackDoc(applicationId)`), `src/lib/google/create-submission-doc.ts` (`createSubmissionDoc(applicationId)`), `src/lib/names.ts` (`normaliseName`, `nameTokens`, `matchByTokens`), `src/lib/email-normalise.ts` (Phase 4, `normaliseEmail`).

### Storage adapter (`src/lib/files/storage.ts`, Phase 5)

```typescript
export interface SaveFileOptions { filename: string; mimeType: string; driveFolderId?: string | null; replaceDriveFileId?: string | null }
export async function saveFile(key: string, buffer: Buffer, opts: SaveFileOptions): Promise<string>;   // returns storage key
export async function getFileUrl(key: string): Promise<string>;   // local: /uploads/<key>; drive: webViewLink
export async function deleteFile(key: string): Promise<void>;     // drive: trashFile
export function isDriveKey(key: string): boolean;                  // "drive:" prefix
export function driveFileIdFromKey(key: string): string | null;
export function buildDriveFilename(first: string, last: string, kind: "Resume" | "Cover Letter", ext: string): string;  // "<First> <Last> - Resume.pdf"
export function buildResumeKey(candidateId: string, filename: string): string;  // local keys (as built)
```
`STORAGE_TYPE=drive`: `saveFile` uploads into `opts.driveFolderId` (400 `DRIVE_FOLDER_NOT_LINKED` from the route when null), replacing `opts.replaceDriveFileId` if given (so re-uploads never create `(1)` copies), and returns `drive:<fileId>`. Requires the Google connection (`GoogleNotConnectedError` → 409 `GOOGLE_NOT_CONNECTED`).

## Layout

```
/Users/sai/Workspace/Code/Zer0-ATS/
├── README.md
├── .env.example
├── .env                           # gitignored
├── package.json                   # scripts: dev, build, start, lint, test, test:run, sync:drive
├── pnpm-lock.yaml
├── tsconfig.json
├── next.config.ts
├── tailwind.config.ts
├── postcss.config.mjs
├── components.json                # shadcn/ui config
│
├── prisma/
│   ├── schema.prisma
│   ├── seed.ts                    # singleton OrgSettings + six email templates
│   ├── dev.db / test.db           # SQLite, gitignored
│   └── migrations/                # incl. <ts>_phase4_process_alignment, <ts>_phase5_drive_sync
│
├── scripts/
│   └── sync-drive.ts              # CLI: pnpm sync:drive --job <id> | --all [--dry-run]
│
├── spec/                          # committed with the code; all generators re-read this
├── uploads/                       # local dev file storage; gitignored
│
├── src/
│   ├── app/
│   │   ├── layout.tsx
│   │   ├── page.tsx               # redirect → /dashboard
│   │   ├── globals.css
│   │   ├── login/page.tsx
│   │   │
│   │   ├── (admin)/
│   │   │   ├── layout.tsx
│   │   │   ├── dashboard/page.tsx             # stats, follow-ups due, DriveSummaryCard (connection state, linked/sync-ready counts, recent runs, "Sync all")
│   │   │   ├── jobs/
│   │   │   │   ├── page.tsx                   # job list (no sync column)
│   │   │   │   ├── new/page.tsx               # tabs: Blank job | From Drive
│   │   │   │   └── [id]/
│   │   │   │       ├── page.tsx               # job detail: candidates table, process card, Drive panel (link, inline tab pickers, "Sync now")
│   │   │   │       └── scoring/page.tsx
│   │   │   ├── candidates/
│   │   │   │   ├── page.tsx
│   │   │   │   └── [id]/page.tsx
│   │   │   ├── applications/
│   │   │   │   └── [id]/page.tsx              # + drive-links card, sync-conflicts-card
│   │   │   ├── pipeline/page.tsx
│   │   │   ├── email-templates/page.tsx
│   │   │   └── settings/page.tsx              # General, Process, SMTP, Google Workspace (Connect/Disconnect)
│   │   │
│   │   └── api/
│   │       ├── auth/{login,logout}/route.ts
│   │       ├── settings/route.ts
│   │       ├── google/
│   │       │   ├── oauth/start/route.ts                 # P5
│   │       │   ├── oauth/callback/route.ts              # P5
│   │       │   ├── disconnect/route.ts                  # P5
│   │       │   ├── status/route.ts                      # P5
│   │       │   └── root-folders/route.ts                # P5
│   │       ├── jobs/
│   │       │   ├── route.ts
│   │       │   ├── from-drive/route.ts                  # P5
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       ├── scoring/route.ts
│   │       │       ├── emails/bulk/route.ts             # P4
│   │       │       ├── link-drive/route.ts              # P5
│   │       │       ├── sheet-tabs/route.ts              # P5
│   │       │       ├── sync/route.ts                    # P5
│   │       │       ├── sync-runs/route.ts               # P5
│   │       │       └── sync-conflicts/route.ts          # P5
│   │       ├── sync/route.ts                            # P5 (global)
│   │       ├── sync-runs/[id]/route.ts                  # P5
│   │       ├── sync-conflicts/[id]/reapply/route.ts     # P5
│   │       ├── candidates/
│   │       │   ├── route.ts
│   │       │   ├── import/route.ts
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       ├── resume/route.ts
│   │       │       ├── profile/route.ts                 # P4
│   │       │       └── reparse/route.ts                 # P4
│   │       ├── applications/
│   │       │   ├── route.ts
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       ├── stage/route.ts
│   │       │       ├── rescore/route.ts                 # P4
│   │       │       ├── emails/route.ts                  # P4
│   │       │       ├── feedback/route.ts                # P4
│   │       │       ├── feedback/[fid]/route.ts          # P4
│   │       │       ├── decision/route.ts                # P4
│   │       │       ├── submission-doc/route.ts          # P5
│   │       │       ├── feedback-doc/route.ts            # P5
│   │       │       └── archive/route.ts                 # P5
│   │       ├── email-templates/
│   │       │   ├── route.ts
│   │       │   ├── preview/route.ts                     # P4
│   │       │   └── [id]/route.ts
│   │       ├── email/send/route.ts
│   │       └── internal/
│   │           ├── parse/route.ts
│   │           ├── score/route.ts
│   │           └── sync/route.ts                        # P5
│   │
│   ├── lib/
│   │   ├── prisma.ts · session.ts · config.ts · logger.ts · api-response.ts · utils.ts
│   │   ├── crypto.ts                  # P5: encrypt/decrypt (AES-256-GCM, HKDF from SESSION_SECRET)
│   │   ├── names.ts                   # P5: name normalisation + token matching
│   │   ├── email-normalise.ts         # P4: normaliseEmail()
│   │   ├── ai/
│   │   │   ├── client.ts
│   │   │   ├── parse-resume.ts            # P4: extended schema, adminEditedFields merge, job context
│   │   │   ├── score-application.ts       # P4: {question, answer} form answers, richer skills
│   │   │   └── parse-feedback-doc.ts      # P5: feedback doc → InterviewFeedback rows
│   │   ├── email/
│   │   │   ├── smtp-client.ts · render-template.ts · send-email.ts
│   │   │   ├── default-templates.ts       # P4: six seeded templates
│   │   │   └── actions.ts                 # P4: sendActionEmail() eligibility + side effects
│   │   ├── files/storage.ts               # local | gcs | drive
│   │   ├── pipeline/
│   │   │   ├── transitions.ts             # P4: matrix, validateTransition(), applyTransition()
│   │   │   └── feedback-aggregate.ts      # P4
│   │   ├── extract/text.ts
│   │   └── google/
│   │       ├── auth.ts                    # P5: OAuth client, refresh, GoogleNotConnectedError
│   │       ├── drive.ts · sheets.ts · docs.ts
│   │       ├── link-job-folder.ts
│   │       ├── mirror-feedback-doc.ts
│   │       ├── create-submission-doc.ts
│   │       └── sync/
│   │           ├── index.ts               # syncJob(), syncAll()
│   │           ├── columns.ts             # field ↔ column mapping (pure)
│   │           ├── merge.ts               # three-way merge (pure)
│   │           ├── pull.ts
│   │           ├── push.ts
│   │           ├── snapshot.ts
│   │           ├── resumes.ts             # resume file matching (pure)
│   │           └── docs-match.ts          # doc title matching + ATS-authored marker (pure)
│   │
│   ├── prompts/
│   │   ├── parse-resume.txt · score-skills.txt · score-relevance.txt
│   │   └── parse-feedback-doc.txt         # P5
│   │
│   ├── components/
│   │   ├── ui/ · layout/{sidebar,header}.tsx
│   │   ├── candidates/{upload-form,import-form,profile-header,profile-details-form,profile-experience,profile-education,profile-skills,recruiter-notes-panel}.tsx
│   │   ├── applications/{score-breakdown,stage-badge,stage-history,stage-select,email-log,email-actions,form-responses,timeline-dates,feedback-panel,hiring-decision,drive-links,sync-conflicts-card}.tsx
│   │   ├── jobs/{job-form,job-status-badge,candidates-table,process-card,drive-panel,create-from-drive}.tsx
│   │   ├── dashboard/drive-summary-card.tsx
│   │   ├── pipeline/kanban.tsx
│   │   ├── settings/google-workspace-card.tsx   # P5
│   │   └── email/template-editor.tsx
│   │
│   └── types/
│       ├── index.ts
│       └── prisma-json.ts
│
└── tests/
    ├── vitest.config.ts
    ├── setup.ts                       # provisions prisma/test.db (migrate deploy, fallback db push); truncates tables
    ├── fixtures/
    │   ├── resumes/*.pdf|docx
    │   ├── docs/*.txt                 # feedback doc exports
    │   └── sheets/
    │       ├── tracker-template.json  # header rows + 12/10/8 sample rows (also the shape of the sandbox template sheet)
    │       └── merge-cases.json       # table-driven three-way merge cases
    ├── unit/
    │   ├── ai/{parse-resume,score-application,parse-feedback-doc}.test.ts
    │   ├── email/{render-template,actions}.test.ts
    │   ├── extract/text.test.ts
    │   ├── pipeline/{transitions,feedback-aggregate}.test.ts
    │   ├── crypto.test.ts                                   # P5
    │   ├── google/{auth-refresh,columns,merge,resumes,docs-match,names}.test.ts   # P5 (googleapis mocked in auth-refresh)
    │   └── files/storage-drive.test.ts                      # P5 (googleapis mocked)
    └── integration/
        ├── api/{auth,jobs,candidates,email,settings,applications-stage,feedback,email-actions,profile}.test.ts
        ├── api/{google-oauth,link-drive,sync-round-trip}.test.ts   # P5, describe.skipIf(!GOOGLE_TEST_REFRESH_TOKEN)
        └── e2e/smoke.spec.ts
```

## Environment Variables

Defined in `.env.example` (real values in `.env`, gitignored):

```bash
# ── Database ──────────────────────────────────────────────────────────────────
DATABASE_PROVIDER=sqlite
DATABASE_URL=file:./dev.db
# Prod (Cloud Run): DATABASE_PROVIDER=postgresql
# DATABASE_URL=postgresql://user:pass@/zer0ats?host=/cloudsql/project:region:instance

# ── Session auth ──────────────────────────────────────────────────────────────
ADMIN_PASSWORD=change-me
SESSION_SECRET=change-me-32-chars-minimum     # iron-session key AND the root of the Google-token encryption key

# ── AI — primary (OpenAI-compatible) / backup (Gemini) ────────────────────────
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini
GEMINI_API_KEY=
GEMINI_MODEL=gemini-1.5-flash

# ── File storage ──────────────────────────────────────────────────────────────
STORAGE_TYPE=local                    # "local" | "gcs" | "drive"  (prod: drive)
UPLOAD_DIR=./uploads                  # local only
# GCS_BUCKET= / GCS_PROJECT=          # gcs only (unused)

# ── Google Workspace (Phase 5) — OAuth 2.0 web application client ─────────────
# Create in the Cloud Run GCP project: APIs & Services → Credentials → OAuth client
# ID → type "Web application". Consent screen: User type "Internal". Authorized
# redirect URIs (add BOTH):
#   http://localhost:3100/api/google/oauth/callback
#   https://hiring.smalltech.in/api/google/oauth/callback
# Enable the Google Drive API, Google Sheets API and Google Docs API in the project.
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
# Tests only: a refresh token for a sandbox Workspace account/session obtained by
# connecting once locally and copying OrgSettings.googleRefreshToken (decrypted via
# `pnpm tsx scripts/print-google-refresh-token.ts`). Google-touching tests are
# skipped when empty.
GOOGLE_TEST_REFRESH_TOKEN=
# Sandbox Drive folder the tests may create files in, and the TEMPLATE spreadsheet
# the round-trip test copies (never edited in place).
GOOGLE_TEST_FOLDER_ID=
GOOGLE_TEST_SHEET_ID=

# ── Internal route secret (also used by Cloud Scheduler) ─────────────────────
INTERNAL_SECRET=change-me-internal

# ── App URL (builds ATS Link cells, email links and the OAuth redirect URI) ────
NEXT_PUBLIC_APP_URL=http://localhost:3100
# Prod: https://hiring.smalltech.in
```

`src/lib/config.ts` additions: `STORAGE_TYPE: z.enum(["local","gcs","drive"])`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` optional strings (Google features report "not configured" when absent — distinct from "not connected"), `GOOGLE_TEST_*` optional. Refinement: `STORAGE_TYPE=drive` requires both Google client vars.

> **Assumed:** SMTP settings stay in `OrgSettings` (Settings UI), as built. Google **client** credentials are env (deploy-time), the Google **connection** (tokens) is DB (runtime, established via the UI).

## Coding Conventions

### Naming

| Construct | Convention | Example |
|---|---|---|
| Files | kebab-case | `parse-resume.ts`, `drive-panel.tsx` |
| React components | PascalCase default export | `SyncButton`, `FeedbackPanel` |
| Utility functions | camelCase named export | `syncJob`, `mergeRow`, `normaliseEmail` |
| Constants | SCREAMING_SNAKE | `FIELD_SPECS`, `ALLOWED_TRANSITIONS`, `GOOGLE_SCOPES` |
| Prisma models | PascalCase (generated) | `SyncSnapshot`, `InterviewFeedback` |
| Enum-like String values | SCREAMING_SNAKE, listed in `src/types/prisma-json.ts` | `"SCREENING_SENT"`, `"SHEET_WINS"` |
| Sheet field keys (`FieldSpec.key`) | `<tab>.<camelCase>` | `master.currentEmployer`, `status.stage`, `master.aiScore` |
| API route exports | `GET`, `POST`, `PUT`, `DELETE` | Next.js convention |
| Env vars | SCREAMING_SNAKE | `GOOGLE_CLIENT_ID` |

### TypeScript

- `"strict": true`; no `any` at module boundaries; `unknown` + Zod parse.
- All request bodies validated with Zod schemas at the top of the route file.
- Prisma String-JSON columns are read/written only through the typed helpers in `src/types/prisma-json.ts` (`parseJsonField<T>(raw, schema)`, `stringifyJsonField`).
- Enum-like columns are validated with `z.enum(PIPELINE_STAGES)` etc.; never compared to string literals outside the constants module.
- `src/lib/config.ts` parses `process.env` once at module load; missing required vars throw at startup.
- Email identity: every place that reads an email from a request, CSV or sheet calls `normaliseEmail()` (lower-case, trim) before matching or storing.
- Google API calls only through `src/lib/google/*`; never import `googleapis` elsewhere. Every wrapper increments the run's `apiCalls` counter when called with a `SyncContext`.
- The merge engine and column mapping (`columns.ts`, `merge.ts`, `resumes.ts`, `docs-match.ts`, `names.ts`) are **pure** (no Prisma, no googleapis, no `Date.now()` — the sync clock is passed in) so they are unit-testable from JSON fixtures.

### Error Shape

Every API route returns exactly one of:
```typescript
type ApiSuccess<T> = { data: T };
type ApiError   = { error: { code: string; message: string; details?: unknown } };
```
Common codes: `VALIDATION_ERROR` (422), `NOT_FOUND` (404), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `CONFLICT` (409), `INTERNAL_ERROR` (500). Phase 4: `INVALID_TRANSITION`, `TERMINAL_STAGE`, `STAGE_NOT_ELIGIBLE`, `SMTP_NOT_CONFIGURED`, `FORM_URL_NOT_CONFIGURED`, `CALENDLY_NOT_CONFIGURED`, `INTERVIEW_NOT_SCHEDULED`, `MISSING_RESUME_TEXT`, `PROFILE_MISSING`, `AI_PARSE_FAILED`, `AI_SCORE_FAILED`. Phase 5: `GOOGLE_NOT_CONFIGURED` (400 — env client vars missing), `GOOGLE_NOT_CONNECTED` (409 — no valid connection; UI shows "Connect Google"), `GOOGLE_API_ERROR` (502), `DRIVE_FOLDER_NOT_LINKED` (400), `SHEET_NOT_CONFIGURED` (400), `TAB_NOT_FOUND` (422), `SYNC_IN_PROGRESS` (409), `OAUTH_STATE_MISMATCH` (400).

### Logging (pino — required fields)

```typescript
logger.info({
  requestId: string,   // nanoid(8); assigned on route entry, passed through
  operation: string,   // e.g. "candidate.ingest", "ai.parse", "email.send", "sync.job", "google.sheets.batchGet"
  durationMs: number,
  // AI calls: model, promptTokens, completionTokens, provider
  // Google calls: api ("drive"|"sheets"|"docs"|"oauth"), op, status, apiCalls (running total in a sync)
  // Sync: jobId, syncRunId, phase, pulledCreated, pulledUpdated, pushed, conflicts, archived
  // Errors: errorCode, errorMessage
}, "human-readable message");
```
Never log tokens, `smtpPass`, or full sheet rows (log row indexes and emails only). JSON in prod, pino-pretty in dev.

### File Upload Constraints

- Max size 10 MB; MIME `application/pdf` or DOCX.
- Local key: `resumes/{candidateId}/{timestamp}-{sanitized-filename}`. Drive: `<First> <Last> - Resume.<ext>` in the job's `Candidate Resumes/`, replacing the candidate's existing file ID on re-upload.

### Sheet write discipline (Phase 5)

- Never reorder, delete or rename existing columns; never touch a header cell except to append `AI Score`, `AI Score Breakdown`, `ATS Link`, `Last Synced` after the last non-empty header of the master tab.
- Never write a cell whose field did not change per the merge; never write to the Form Responses tab at all.
- For an existing sheet row, only cells for `AI Score`, `AI Score Breakdown`, `ATS Link` and `Last Synced` are ever written; every other field is pull-only against an existing row (Drive is authoritative for anything a human can edit). New, ATS-originated rows are appended with every mapped field.
- Never delete rows. Appended rows fill only mapped columns; unmapped columns stay blank.
- All writes for a tab go in one `values.batchUpdate`; appends in one `values.append` per tab.
- Dry run performs zero writes and zero AI calls.

### Tests

- **Unit** (`tests/unit/`): deterministic; LLM and `googleapis` mocked via `vi.mock`; no DB. The merge engine is table-driven from `tests/fixtures/sheets/merge-cases.json`.
- **Integration / API** (`tests/integration/api/`): import route handlers directly; SQLite `prisma/test.db` provisioned by `tests/setup.ts`; real LLM for AI-touching tests (structural assertions); SMTP mocked (`nodemailer-mock`); Google tests wrapped in `describe.skipIf(!process.env.GOOGLE_TEST_REFRESH_TOKEN)` and run against a **fresh copy** of the template sheet (`GOOGLE_TEST_SHEET_ID` copied into `GOOGLE_TEST_FOLDER_ID` in `beforeAll`, trashed in `afterAll`) so runs are isolated and repeatable. They assert computed values, not shapes.
- **E2E** (`tests/integration/e2e/`): Playwright against `pnpm dev` on 3100; asserts visible DOM content.
- Run unit + integration: `pnpm test:run`. Run E2E: `pnpm playwright test`.
- Production-engine check before deploy: `DATABASE_PROVIDER=postgresql DATABASE_URL=<postgres> pnpm prisma migrate deploy && pnpm test:run`.

### Dev Port

`"dev": "next dev -p 3100"`. All commands run from the repo root.
