# Architecture: Zer0-ATS

## System Overview

Zer0-ATS is a single-process Next.js 15 App Router application. All API routes, server components, file handling, AI calls, and email sending run within the same Next.js process deployed as a single Cloud Run container. There is no separate backend service. The admin authenticates via a session cookie (iron-session, single password from env). Candidates access only the public screening form page.

## Stack

| Concern | Choice | Rationale |
|---|---|---|
| Framework | Next.js 15 (App Router) | Stated requirement |
| Language | TypeScript (strict mode) | Stated requirement |
| ORM | Prisma 5 | Stated requirement; typed client, migration CLI, SQLite + Postgres adapters |
| Database dev | SQLite | Stated requirement; zero-setup local dev |
| Database prod / test | PostgreSQL 15+ | Stated requirement (Cloud Run); tests use Postgres (same engine as prod) |
| AI primary | OpenAI SDK v4 (custom base URL) | Stated requirement; user supplies their own router |
| AI backup | `@google/generative-ai` (Gemini) | Stated requirement; wired as fallback behind LLM abstraction |
| Email | Nodemailer (SMTP via Gmail App Password) | Stated requirement; no OAuth |
| File storage | Local FS (dev) / Cloud Run ephemeral + GCS (prod) | > **Assumed:** Cloud Run has ephemeral disk; for prod persistence files go to GCS via `@google-cloud/storage`; abstracted behind `storage.ts` |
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

## Prisma Schema

File: `prisma/schema.prisma`. Complete definition:

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = env("DATABASE_PROVIDER") // "sqlite" | "postgresql"
  url      = env("DATABASE_URL")
}

// ─── Org Settings (singleton — exactly one row) ───────────────────────────────

model OrgSettings {
  id             String   @id @default("singleton")
  name           String   @default("Zer0-ATS")
  calendlyUrl    String?
  smtpHost       String?
  smtpPort       Int?
  smtpUser       String?
  smtpPass       String?  // stored as-is; env var preferred; never logged
  smtpFromName   String?
  smtpFromEmail  String?
  updatedAt      DateTime @updatedAt
}

// ─── Jobs ─────────────────────────────────────────────────────────────────────

model Job {
  id          String    @id @default(cuid())
  title       String
  description String?   // used verbatim in AI role-relevance scoring prompt
  status      JobStatus @default(OPEN)
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt

  applications   Application[]
  scoringCriteria ScoringCriteria?
  screeningForm  ScreeningForm?
}

enum JobStatus {
  OPEN
  CLOSED
  ARCHIVED
}

// ─── Candidates (person entity — one per unique email) ────────────────────────

model Candidate {
  id                 String    @id @default(cuid())
  firstName          String
  lastName           String
  email              String    @unique
  phone              String?
  linkedinUrl        String?
  location           String?
  resumeUrl          String?   // storage key; null until resume uploaded
  coverLetterUrl     String?   // storage key; null if not provided
  rawResumeText      String?   // extracted plain text from resume file
  rawCoverLetterText String?
  createdAt          DateTime  @default(now())
  updatedAt          DateTime  @updatedAt

  profile      CandidateProfile?
  applications Application[]
}

// ─── Applications (Candidate × Job — one per unique pair) ────────────────────

model Application {
  id          String        @id @default(cuid())
  candidateId String
  jobId       String
  stage       PipelineStage @default(APPLIED)
  formToken   String        @unique @default(cuid()) // used in /apply/[token] URL
  manualScore Int?          // 1–10, set by admin
  manualNotes String?
  createdAt   DateTime      @default(now())
  updatedAt   DateTime      @updatedAt

  candidate     Candidate      @relation(fields: [candidateId], references: [id], onDelete: Cascade)
  job           Job            @relation(fields: [jobId], references: [id])
  score         ApplicationScore?
  formResponses FormResponse[]
  emailLogs     EmailLog[]
  stageHistory  StageHistory[]

  @@unique([candidateId, jobId])
}

enum PipelineStage {
  APPLIED
  SCREENING
  SHORTLISTED
  INTERVIEW_SCHEDULED
  HIRED
  REJECTED
}

// ─── AI-parsed candidate profile (per Candidate, not per Application) ─────────

model CandidateProfile {
  id                   String         @id @default(cuid())
  candidateId          String         @unique
  skills               Json           // string[]
  totalExperienceYears Float
  experienceEntries    Json           // ExperienceEntry[]
  educationEntries     Json           // EducationEntry[]
  educationLevel       EducationLevel @default(NONE)
  currentTitle         String?
  summary              String?        // AI-written 3–5 sentence professional summary
  parsedAt             DateTime       @default(now())

  candidate Candidate @relation(fields: [candidateId], references: [id], onDelete: Cascade)
}

enum EducationLevel {
  NONE
  ASSOCIATE
  BACHELOR
  MASTER
  PHD
}

// ─── Per-criterion AI score (per Application, recomputed after form answers) ──

model ApplicationScore {
  id                  String   @id @default(cuid())
  applicationId       String   @unique
  total               Float    // 0–100 weighted composite
  skillsScore         Float    // 0–100
  experienceScore     Float    // 0–100
  educationScore      Float    // 0–100
  relevanceScore      Float    // 0–100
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
  id            String         @id @default(cuid())
  applicationId String
  fromStage     PipelineStage? // null for initial APPLIED entry
  toStage       PipelineStage
  note          String?
  changedAt     DateTime       @default(now())

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)
}

// ─── Scoring criteria (per Job, configurable by admin) ───────────────────────

model ScoringCriteria {
  id                 String         @id @default(cuid())
  jobId              String         @unique
  skillsWeight       Float          @default(0.3)    // must sum to 1.0 with others
  experienceWeight   Float          @default(0.25)
  educationWeight    Float          @default(0.2)
  relevanceWeight    Float          @default(0.25)
  requiredSkills     Json           @default("[]")   // string[]
  preferredSkills    Json           @default("[]")   // string[]
  minExperienceYears Float?
  minEducationLevel  EducationLevel @default(NONE)
  updatedAt          DateTime       @updatedAt

  job Job @relation(fields: [jobId], references: [id], onDelete: Cascade)
}

// ─── Screening form (one active form per Job) ─────────────────────────────────

model ScreeningForm {
  id          String   @id @default(cuid())
  jobId       String   @unique
  title       String   @default("Screening Questions")
  description String?  // shown above the form to the candidate
  isActive    Boolean  @default(true)
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  job       Job            @relation(fields: [jobId], references: [id], onDelete: Cascade)
  questions FormQuestion[]
  responses FormResponse[]
}

// ─── Free-text screening questions ───────────────────────────────────────────

model FormQuestion {
  id       String   @id @default(cuid())
  formId   String
  order    Int
  text     String
  required Boolean  @default(false)
  createdAt DateTime @default(now())

  form ScreeningForm @relation(fields: [formId], references: [id], onDelete: Cascade)
}

// ─── Candidate's form submission ─────────────────────────────────────────────

model FormResponse {
  id            String   @id @default(cuid())
  formId        String
  applicationId String
  answers       Json     // FormAnswer[]: { questionId: string, answer: string }[]
  submittedAt   DateTime @default(now())

  form        ScreeningForm @relation(fields: [formId], references: [id])
  application Application   @relation(fields: [applicationId], references: [id], onDelete: Cascade)

  @@unique([formId, applicationId]) // one submission per application per form
}

// ─── Email templates (global, not per-job) ───────────────────────────────────

model EmailTemplate {
  id        String    @id @default(cuid())
  type      EmailType @unique
  name      String
  subject   String    // may contain {{variable}} placeholders
  body      String    // HTML; may contain {{variable}} placeholders
  createdAt DateTime  @default(now())
  updatedAt DateTime  @updatedAt
}

enum EmailType {
  APPLICATION_RECEIVED // variables: candidate_name, role_title, form_link
  SHORTLIST            // variables: candidate_name, role_title, calendly_link
}

// ─── Email send log (per Application) ────────────────────────────────────────

model EmailLog {
  id            String      @id @default(cuid())
  applicationId String
  type          EmailType
  subject       String
  status        EmailStatus @default(PENDING)
  errorMessage  String?
  sentAt        DateTime    @default(now())

  application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)
}

enum EmailStatus {
  PENDING
  SENT
  FAILED
}
```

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
  degree: string | null;   // e.g. "Bachelor of Science"
  field: string | null;    // e.g. "Computer Science"
  graduationYear: number | null;
}

export interface FormAnswer {
  questionId: string;
  answer: string;          // free-text only
}
```

## API Routes

All under `src/app/api/`. Every handler returns a typed JSON envelope:

```typescript
type ApiSuccess<T> = { data: T };
type ApiError = { error: { code: string; message: string; details?: unknown } };
```

Helper module: `src/lib/api-response.ts` — exports `ok<T>(data: T, status = 200)` and `err(code: string, message: string, status: number)`.

**Authentication**: all routes except `/api/auth/login`, `/api/auth/logout`, and `/api/submit/[token]` require an admin session. Checked via `requireAdmin()` in `src/lib/session.ts` which reads the iron-session cookie; returns 401 if absent.

**Validation**: every route parses its input with a Zod schema; returns `{ error: { code: "VALIDATION_ERROR", ... } }` with status 422 on failure.

### Auth

| Method | Path | File | Description |
|---|---|---|---|
| POST | `/api/auth/login` | `auth/login/route.ts` | Body: `{ password: string }`. Checks against `ADMIN_PASSWORD` env. Sets iron-session cookie. Returns `{ data: { ok: true } }` or 401. |
| POST | `/api/auth/logout` | `auth/logout/route.ts` | Destroys iron-session cookie. |

### Org Settings

| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/settings` | `settings/route.ts` | Returns OrgSettings singleton. `smtpPass` is redacted (replaced with `"••••"` if set). |
| PUT | `/api/settings` | `settings/route.ts` | Upsert OrgSettings. Body: `{ name?, calendlyUrl?, smtpHost?, smtpPort?, smtpUser?, smtpPass?, smtpFromName?, smtpFromEmail? }`. Empty `smtpPass` = leave unchanged. |

### Jobs

| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/jobs` | `jobs/route.ts` | List jobs. Optional `?status=OPEN|CLOSED|ARCHIVED`. Response includes application count per stage. |
| POST | `/api/jobs` | `jobs/route.ts` | Create job. Body: `{ title: string, description?: string }`. Auto-creates ScoringCriteria with defaults. |
| GET | `/api/jobs/[id]` | `jobs/[id]/route.ts` | Get job + scoringCriteria + screeningForm (with questions). |
| PUT | `/api/jobs/[id]` | `jobs/[id]/route.ts` | Update: `{ title?, description?, status? }`. |
| DELETE | `/api/jobs/[id]` | `jobs/[id]/route.ts` | Sets `status = ARCHIVED`. |

### Scoring Criteria (per Job)

| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/jobs/[id]/scoring` | `jobs/[id]/scoring/route.ts` | Get ScoringCriteria for job. Returns defaults if none stored. |
| PUT | `/api/jobs/[id]/scoring` | `jobs/[id]/scoring/route.ts` | Upsert. Body: `{ skillsWeight, experienceWeight, educationWeight, relevanceWeight, requiredSkills, preferredSkills, minExperienceYears?, minEducationLevel? }`. Server validates weights sum to 1.0 (±0.001). |

### Screening Forms

| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/jobs/[id]/form` | `jobs/[id]/form/route.ts` | Get ScreeningForm + ordered questions for job. 404 if none. |
| POST | `/api/jobs/[id]/form` | `jobs/[id]/form/route.ts` | Create form. Body: `{ title?, description? }`. One active form per job (upserts). |
| PUT | `/api/forms/[id]` | `forms/[id]/route.ts` | Update form metadata: `{ title?, description?, isActive? }`. |
| DELETE | `/api/forms/[id]` | `forms/[id]/route.ts` | Delete form. 409 if form has submissions. |
| GET | `/api/forms/[id]/questions` | `forms/[id]/questions/route.ts` | List questions ordered by `order`. |
| POST | `/api/forms/[id]/questions` | `forms/[id]/questions/route.ts` | Add question. Body: `{ text: string, required?: boolean, order?: number }`. If `order` omitted, appends to end. |
| PUT | `/api/forms/[id]/questions/[qid]` | `forms/[id]/questions/[qid]/route.ts` | Update: `{ text?, required?, order? }`. Reorders siblings if `order` changes. |
| DELETE | `/api/forms/[id]/questions/[qid]` | `forms/[id]/questions/[qid]/route.ts` | Delete question and compact `order` of siblings. |

### Candidates

| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/candidates` | `candidates/route.ts` | List. Filters: `?jobId=`, `?stage=`, `?search=` (matches name or email, case-insensitive). Pagination: `?page=1&pageSize=20`. Response: `{ data: { candidates, total, page, pageSize } }`. |
| POST | `/api/candidates` | `candidates/route.ts` | Single ingest. `multipart/form-data`: `resume` (file, required), `coverLetter` (file, optional), `jobId` (string), `firstName` (string), `lastName` (string), `email` (string), `phone?`, `linkedinUrl?`. Max file size: 10 MB. Triggers: file storage → text extraction → AI parse → AI score → Application Received email. Returns created Application with Candidate and score. |
| POST | `/api/candidates/import` | `candidates/import/route.ts` | CSV bulk import. `multipart/form-data`: `csv` (file), `jobId` (string). CSV columns: `firstName,lastName,email,phone,linkedinUrl`. Skips rows where `email+jobId` already exists. Returns `{ data: { created: number, skipped: number, errors: string[] } }`. Triggers Application Received email for each created application. |
| GET | `/api/candidates/[id]` | `candidates/[id]/route.ts` | Get Candidate with profile, all Applications with scores + stageHistory + emailLogs + formResponses. |
| PUT | `/api/candidates/[id]` | `candidates/[id]/route.ts` | Update Candidate personal fields: `{ phone?, linkedinUrl?, location? }`. |
| DELETE | `/api/candidates/[id]` | `candidates/[id]/route.ts` | Hard delete Candidate (cascades to CandidateProfile, Applications). Also deletes files from storage. |

### Applications (Candidate × Job)

| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/applications/[id]` | `applications/[id]/route.ts` | Get Application with score, stageHistory, emailLogs, formResponses, candidate, job. |
| PUT | `/api/applications/[id]` | `applications/[id]/route.ts` | Update admin fields: `{ manualScore?, manualNotes? }`. |
| PUT | `/api/applications/[id]/stage` | `applications/[id]/stage/route.ts` | Transition stage. Body: `{ stage: PipelineStage, note?: string }`. Validates allowed transitions. Creates StageHistory row. Triggers email for SHORTLISTED. Returns updated Application. |

**Allowed stage transitions** (enforced server-side):
```
APPLIED             → SCREENING | SHORTLISTED | REJECTED
SCREENING           → SHORTLISTED | REJECTED
SHORTLISTED         → INTERVIEW_SCHEDULED | REJECTED
INTERVIEW_SCHEDULED → HIRED | REJECTED
HIRED               → (terminal — no further transitions)
REJECTED            → (terminal — no further transitions)
```

### Resume Upload (for existing candidates without a resume)

| Method | Path | File | Description |
|---|---|---|---|
| POST | `/api/candidates/[id]/resume` | `candidates/[id]/resume/route.ts` | Upload or replace resume for an existing candidate. `multipart/form-data`: `resume` (file). Triggers text extraction → AI parse (updates/replaces CandidateProfile) → AI re-score for all this candidate's Applications. |

### Public Form Submission (no auth — candidate-facing)

| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/submit/[token]` | `submit/[token]/route.ts` | Lookup Application by `formToken`. Returns `{ formTitle, formDescription, questions, candidateName, jobTitle }`. 404 if token invalid. 409 if already submitted (with message "Form already submitted"). |
| POST | `/api/submit/[token]` | `submit/[token]/route.ts` | Submit answers. Body: `{ answers: FormAnswer[] }`. Validates required questions answered. Creates FormResponse. Transitions Application to SCREENING (if currently APPLIED). Triggers AI re-score with form answers. Returns `{ data: { message: "Submitted successfully" } }`. 409 if already submitted. |

### Email Templates

| Method | Path | File | Description |
|---|---|---|---|
| GET | `/api/email-templates` | `email-templates/route.ts` | List both templates (auto-creates defaults if none exist). |
| GET | `/api/email-templates/[id]` | `email-templates/[id]/route.ts` | Get single template. |
| PUT | `/api/email-templates/[id]` | `email-templates/[id]/route.ts` | Update: `{ name?, subject?, body? }`. |

### Email Send (manual trigger)

| Method | Path | File | Description |
|---|---|---|---|
| POST | `/api/email/send` | `email/send/route.ts` | Send email manually. Body: `{ applicationId: string, type: EmailType }`. Renders template with variables, sends via SMTP, creates EmailLog. 400 if SMTP not configured in OrgSettings. |

### AI (internal — server-side only, not browser-callable)

Protected by `X-Internal-Secret` header matching `INTERNAL_SECRET` env var.

| Method | Path | File | Description |
|---|---|---|---|
| POST | `/api/internal/parse` | `internal/parse/route.ts` | Parse resume. Body: `{ candidateId: string }`. Calls LLM, writes/replaces CandidateProfile. Returns profile. |
| POST | `/api/internal/score` | `internal/score/route.ts` | Score application. Body: `{ applicationId: string, includeFormAnswers?: boolean }`. Reads CandidateProfile + ScoringCriteria + optionally FormResponse. Calls LLM for skills + relevance scores. Computes education + experience scores deterministically. Writes ApplicationScore. Returns score. |

## Layout

```
/Users/sai/Workspace/Code/Zer0-ATS/
├── README.md
├── .env.example
├── .env                           # gitignored
├── package.json
├── pnpm-lock.yaml
├── tsconfig.json
├── next.config.ts
├── tailwind.config.ts
├── postcss.config.mjs
├── components.json                # shadcn/ui config
│
├── prisma/
│   ├── schema.prisma
│   ├── seed.ts                    # creates singleton OrgSettings + default email templates
│   └── migrations/                # generated by prisma migrate dev
│
├── spec/                          # committed with the code; all generators re-read this
│
├── uploads/                       # local dev file storage; gitignored
│
├── src/
│   ├── app/
│   │   ├── layout.tsx             # root layout: Tailwind, fonts, Toaster provider
│   │   ├── page.tsx               # server redirect → /dashboard
│   │   ├── globals.css
│   │   │
│   │   ├── login/
│   │   │   └── page.tsx           # password form; POST /api/auth/login
│   │   │
│   │   ├── (admin)/               # route group: all pages require admin session
│   │   │   ├── layout.tsx         # middleware-like: reads session, redirects to /login if absent
│   │   │   ├── dashboard/
│   │   │   │   └── page.tsx       # open jobs count, candidates by stage, recent applications
│   │   │   ├── jobs/
│   │   │   │   ├── page.tsx       # job list table (title, status, open count)
│   │   │   │   ├── new/
│   │   │   │   │   └── page.tsx   # create job form
│   │   │   │   └── [id]/
│   │   │   │       ├── page.tsx   # job detail: candidate table + scoring sidebar
│   │   │   │       ├── form/
│   │   │   │       │   └── page.tsx   # screening form builder
│   │   │   │       └── scoring/
│   │   │   │           └── page.tsx   # scoring criteria editor
│   │   │   ├── candidates/
│   │   │   │   ├── page.tsx       # cross-job candidate list with filters
│   │   │   │   └── [id]/
│   │   │   │       └── page.tsx   # candidate detail: profile, applications, scores
│   │   │   ├── applications/
│   │   │   │   └── [id]/
│   │   │   │       └── page.tsx   # application detail: score breakdown, stage history,
│   │   │   │                      # form responses, email log, manual score panel
│   │   │   ├── pipeline/
│   │   │   │   └── page.tsx       # kanban view across all jobs
│   │   │   ├── email-templates/
│   │   │   │   └── page.tsx       # list + TipTap editor per template
│   │   │   └── settings/
│   │   │       └── page.tsx       # OrgSettings form: SMTP, Calendly URL, org name
│   │   │
│   │   ├── apply/
│   │   │   └── [token]/
│   │   │       └── page.tsx       # PUBLIC: candidate screening form (no auth)
│   │   │
│   │   └── api/
│   │       ├── auth/
│   │       │   ├── login/route.ts
│   │       │   └── logout/route.ts
│   │       ├── settings/route.ts
│   │       ├── jobs/
│   │       │   ├── route.ts
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       ├── scoring/route.ts
│   │       │       └── form/route.ts
│   │       ├── forms/
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       └── questions/
│   │       │           ├── route.ts
│   │       │           └── [qid]/route.ts
│   │       ├── candidates/
│   │       │   ├── route.ts
│   │       │   ├── import/route.ts
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       └── resume/route.ts
│   │       ├── applications/
│   │       │   └── [id]/
│   │       │       ├── route.ts
│   │       │       └── stage/route.ts
│   │       ├── submit/
│   │       │   └── [token]/route.ts
│   │       ├── email-templates/
│   │       │   ├── route.ts
│   │       │   └── [id]/route.ts
│   │       ├── email/
│   │       │   └── send/route.ts
│   │       └── internal/
│   │           ├── parse/route.ts
│   │           └── score/route.ts
│   │
│   ├── lib/
│   │   ├── prisma.ts              # Prisma client singleton; exports `prisma` and `resetPrisma()` for tests
│   │   ├── session.ts             # iron-session config; exports `getSession()` and `requireAdmin()`
│   │   ├── config.ts              # typed env config via Zod; fails loudly at startup if required vars absent
│   │   ├── logger.ts              # pino singleton; exports `logger` and `childLogger(fields)`
│   │   │
│   │   ├── ai/
│   │   │   ├── client.ts          # LLM abstraction: OpenAI-compat primary, Gemini fallback; exports `llmClient`
│   │   │   ├── parse-resume.ts    # parseResume(candidateId): reads rawResumeText, calls LLM, writes CandidateProfile
│   │   │   └── score-application.ts  # scoreApplication(applicationId, includeFormAnswers): reads profile + criteria, calls LLM for skills/relevance, computes education/experience deterministically, writes ApplicationScore
│   │   │
│   │   ├── email/
│   │   │   ├── smtp-client.ts     # Nodemailer transporter factory; reads SMTP config from OrgSettings or env
│   │   │   ├── render-template.ts # renderTemplate(template, vars): replaces {{variable}} in subject and body
│   │   │   └── send-email.ts      # sendEmail(applicationId, type): orchestrates render + SMTP send + EmailLog write
│   │   │
│   │   ├── files/
│   │   │   └── storage.ts         # abstract: saveFile(key, buffer) / getFileUrl(key) / deleteFile(key)
│   │   │                          # local: writes to UPLOAD_DIR; GCS: uploads to bucket
│   │   │
│   │   ├── pipeline/
│   │   │   └── transitions.ts     # ALLOWED_TRANSITIONS map; validateTransition(from, to); getEmailTrigger(toStage)
│   │   │
│   │   └── extract/
│   │       └── text.ts            # extractText(buffer, mimeType): pdf-parse for PDF, mammoth for DOCX; throws on unsupported
│   │
│   ├── prompts/                   # loaded at runtime via fs.readFileSync; never bundled as string literals
│   │   ├── parse-resume.txt
│   │   ├── score-skills.txt
│   │   └── score-relevance.txt
│   │
│   ├── components/
│   │   ├── ui/                    # shadcn/ui generated (button, card, badge, dialog, table, etc.)
│   │   ├── layout/
│   │   │   ├── sidebar.tsx        # nav links: Dashboard, Jobs, Candidates, Pipeline, Email Templates, Settings
│   │   │   └── header.tsx         # page title + logout button
│   │   ├── candidates/
│   │   │   ├── upload-form.tsx    # drag-drop file upload + job selector + contact fields
│   │   │   ├── import-form.tsx    # CSV upload + job selector
│   │   │   ├── profile-header.tsx # name, contact, current title, AI score badge (total)
│   │   │   ├── profile-experience.tsx
│   │   │   ├── profile-education.tsx
│   │   │   ├── profile-skills.tsx
│   │   │   └── manual-score-panel.tsx  # notes textarea + 1–10 number input; auto-saves on blur
│   │   ├── applications/
│   │   │   ├── score-breakdown.tsx     # per-criterion bar chart + reasoning text
│   │   │   ├── stage-history.tsx       # timeline of stage changes with timestamps
│   │   │   ├── email-log.tsx           # table of sent emails (type, date, status)
│   │   │   ├── form-responses.tsx      # renders submitted answers per question
│   │   │   └── stage-select.tsx        # dropdown for stage transition
│   │   ├── jobs/
│   │   │   ├── job-form.tsx
│   │   │   └── job-status-badge.tsx
│   │   ├── pipeline/
│   │   │   └── kanban.tsx         # drag-and-drop stage columns; @dnd-kit/core
│   │   ├── forms/
│   │   │   ├── form-builder.tsx   # list of questions + add/edit/delete/reorder
│   │   │   ├── question-editor.tsx
│   │   │   └── form-viewer.tsx    # public-facing: renders questions, collects answers
│   │   └── email/
│   │       └── template-editor.tsx  # TipTap editor + variable-insert toolbar
│   │
│   └── types/
│       ├── index.ts               # re-exports all public types
│       └── prisma-json.ts         # ExperienceEntry, EducationEntry, FormAnswer interfaces
│
└── tests/
    ├── vitest.config.ts           # Vitest config; uses setup.ts
    ├── setup.ts                   # global setup: TEST_DATABASE_URL → prisma migrate deploy; truncate between files
    ├── unit/
    │   ├── ai/
    │   │   ├── parse-resume.test.ts        # mocks LLM; asserts CandidateProfile written correctly
    │   │   └── score-application.test.ts   # mocks LLM for skills/relevance; asserts math for education/experience
    │   ├── email/
    │   │   └── render-template.test.ts     # pure function; no mocks
    │   ├── extract/
    │   │   └── text.test.ts                # real pdf-parse and mammoth on fixture files
    │   └── pipeline/
    │       └── transitions.test.ts         # validateTransition matrix; all allowed + disallowed cases
    └── integration/
        ├── api/
        │   ├── auth.test.ts         # login/logout; session cookie set/cleared
        │   ├── jobs.test.ts         # CRUD + scoring criteria upsert
        │   ├── candidates.test.ts   # ingest (real LLM call); CSV import; profile retrieval
        │   ├── forms.test.ts        # form CRUD + question reorder
        │   ├── submit.test.ts       # public form submission; stage transition; re-score triggered
        │   └── email.test.ts        # manual send; SMTP mocked via nodemailer-mock
        └── e2e/
            └── smoke.spec.ts        # Playwright: login → create job → upload resume → view profile with AI score
```

## Environment Variables

Defined in `.env.example` (all vars; real values in `.env`, gitignored):

```bash
# ── Database ──────────────────────────────────────────────────────────────────
DATABASE_PROVIDER=sqlite
DATABASE_URL=file:./dev.db
# For prod (Cloud Run): DATABASE_PROVIDER=postgresql
# DATABASE_URL=postgresql://user:pass@/zer0ats?host=/cloudsql/project:region:instance

# ── Test (Postgres, same engine as prod) ──────────────────────────────────────
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/zer0ats_test

# ── Session auth ──────────────────────────────────────────────────────────────
ADMIN_PASSWORD=change-me               # single admin password
SESSION_SECRET=change-me-32-chars-minimum  # iron-session encryption key (≥32 chars)

# ── AI — primary (OpenAI-compatible) ─────────────────────────────────────────
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini              # verified at startup with a minimal real call

# ── AI — backup (Gemini) ─────────────────────────────────────────────────────
GEMINI_API_KEY=
GEMINI_MODEL=gemini-1.5-flash

# ── File storage ──────────────────────────────────────────────────────────────
STORAGE_TYPE=local                    # "local" | "gcs"
UPLOAD_DIR=./uploads                  # local dev only
# GCS_BUCKET=                         # prod
# GCS_PROJECT=                        # prod

# ── Internal route secret ─────────────────────────────────────────────────────
INTERNAL_SECRET=change-me-internal

# ── App URL (used to build form links in emails) ──────────────────────────────
NEXT_PUBLIC_APP_URL=http://localhost:3100
# Prod: https://hiring.smalltech.in
```

> **Assumed:** SMTP settings (host, port, user, pass) are stored in the `OrgSettings` DB row and configured via the Settings UI after first login, not via env vars. This allows runtime config changes without redeploying. The `send-email.ts` module reads them from DB at call time.

## Coding Conventions

### Naming

| Construct | Convention | Example |
|---|---|---|
| Files | kebab-case | `parse-resume.ts`, `score-breakdown.tsx` |
| React components | PascalCase default export | `ScoreBreakdown`, `UploadForm` |
| Utility functions | camelCase named export | `parseResume`, `renderTemplate` |
| Constants | SCREAMING_SNAKE | `MAX_FILE_SIZE_MB`, `ALLOWED_TRANSITIONS` |
| Prisma models | PascalCase (generated) | `Application`, `ScoringCriteria` |
| DB enums | SCREAMING_SNAKE values | `PipelineStage.APPLIED` |
| API route exports | `GET`, `POST`, `PUT`, `DELETE` (named, no default) | Next.js App Router convention |
| Env vars | SCREAMING_SNAKE | `OPENAI_API_KEY`, `ADMIN_PASSWORD` |

### TypeScript

- `"strict": true` in `tsconfig.json`.
- No `any` at module boundaries; use `unknown` + Zod parse or explicit type assertion with comment.
- All API route request bodies validated with Zod schemas defined at the top of the route file.
- All Prisma JSON fields accessed through typed interfaces from `src/types/prisma-json.ts` — never typed inline as `unknown`.
- `src/lib/config.ts` exports a single `config` object parsed from `process.env` at module load; any missing required var throws at startup.

### Error Shape

Every API route returns exactly one of:
```typescript
type ApiSuccess<T> = { data: T };
type ApiError   = { error: { code: string; message: string; details?: unknown } };
```

Common error codes: `VALIDATION_ERROR`, `NOT_FOUND`, `UNAUTHORIZED`, `CONFLICT`, `INTERNAL_ERROR`.

### Logging (pino — required fields on every structured log)

```typescript
logger.info({
  requestId: string,   // nanoid(8); assigned on route entry, passed through
  operation: string,   // e.g. "candidate.ingest", "ai.parse", "email.send"
  durationMs: number,
  // AI calls also include:
  model?: string,
  promptTokens?: number,
  completionTokens?: number,
  provider?: "openai" | "gemini",
  // Errors also include:
  errorCode?: string,
  errorMessage?: string,
}, "human-readable message");
```

pino outputs JSON in production (Cloud Run). In dev (`NODE_ENV=development`), pino-pretty is used automatically.

### File Upload Constraints

- Max size: 10 MB (enforced in route handler before writing to storage).
- Accepted MIME types: `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`.
- Storage key format: `resumes/{candidateId}/{timestamp}-{sanitized-filename}`.

### Tests

- **Unit** (`tests/unit/`): fully deterministic; LLM calls mocked via `vi.mock`; no DB.
- **Integration / API** (`tests/integration/api/`): call Next.js route handlers by importing them directly (no HTTP server); use real Postgres (`TEST_DATABASE_URL`); real LLM calls for the AI-touching tests (structural assertions on shape, not exact prose); SMTP mocked via `nodemailer-mock`.
- **E2E** (`tests/integration/e2e/`): Playwright against live dev server (`pnpm dev`) on port 3100; asserts visible DOM content.
- Tests are isolated: `tests/setup.ts` runs `prisma migrate deploy` against the test DB before all tests and truncates all tables before each test file via a `beforeEach` hook.
- Run unit + integration: `pnpm vitest run`
- Run E2E: `pnpm playwright test`

### Dev Port

`"dev": "next dev -p 3100"` in `package.json`. All commands run from the repo root.
