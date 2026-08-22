# Data Model: Zer0-ATS

The canonical Prisma schema is in `spec/architecture.md` → `## Prisma Schema`. This file documents entity semantics, relationships, lifecycle, and constraints that are not obvious from field types alone.

## Entities and Relationships

```
OrgSettings (singleton)

Job ──< Application >── Candidate
  │
  ├─── ScoringCriteria (0..1)
  └─── ScreeningForm (0..1)
         └──< FormQuestion

Application ──< StageHistory
Application ──< FormResponse
Application ──< EmailLog
Application ── ApplicationScore (0..1)

Candidate ── CandidateProfile (0..1)
```

## Entity Semantics

### OrgSettings

Exactly one row; `id = "singleton"`. Upsert via `prisma.orgSettings.upsert({ where: { id: "singleton" } })`. SMTP password is stored plaintext in the DB row (not ideal; Cloud Run + private VPC reduces risk; encryption at rest is a future improvement). Never logged or returned in API responses — redacted to `"••••"` in GET `/api/settings`.

### Job

Represents a hiring role. `description` is passed verbatim to the AI relevance scoring prompt — hiring managers should include meaningful context about the role's responsibilities and requirements. `status` = ARCHIVED means the job is hidden from default listings but not deleted (data retained).

### Candidate

Represents a unique person identified by `email`. The same person can apply for multiple jobs; each job application is a separate `Application` row. If a candidate with the same email is imported via CSV for a different job, a new `Application` row is created but no new `Candidate` row — the existing `Candidate` is reused. `resumeUrl` stores the most recently uploaded resume; re-uploading replaces it. `rawResumeText` stores the extracted plain text; re-parsing replaces `CandidateProfile`.

### CandidateProfile

Created once per candidate after AI resume parsing succeeds. Replaced (not updated) on re-parse. Contains all structured data extracted by the LLM. The `skills` JSON field is a `string[]` of concrete skills (technologies, tools, certifications). The `experienceEntries` and `educationEntries` are typed JSON arrays (see `src/types/prisma-json.ts`). `educationLevel` is the highest degree attained, as an enum.

### Application

The join entity between a `Candidate` and a `Job`. Unique on `(candidateId, jobId)`. Owns the candidate's pipeline stage for that role, manual admin score/notes, and the screening form token. `formToken` is a CUID generated on creation; used to build the public form URL: `${NEXT_PUBLIC_APP_URL}/apply/${formToken}`.

### ApplicationScore

Computed by the AI scoring pipeline; stored per application. Replaced in full on re-score. `includedFormAnswers = true` when the score was computed after form submission. All per-criterion scores are `Float 0–100`. `total` is the weighted composite, clamped to `[0, 100]`.

### StageHistory

Append-only audit log. One row per stage transition. `fromStage` is null for the initial APPLIED entry (candidate creation). Created in the same DB transaction as the stage change on `Application`. Never updated or deleted.

### ScoringCriteria

One per job; auto-created with defaults when a job is created. `skillsWeight + experienceWeight + educationWeight + relevanceWeight` must equal `1.0` (validated server-side, tolerance ±0.001). Changing weights does not automatically re-score existing applications; the admin must manually trigger re-scoring per application (or re-upload the resume).

### ScreeningForm

One per job (unique on `jobId`). Only free-text questions (`FormQuestion`). Questions are ordered by `order` field (1-indexed, compact integers). Re-ordering a question updates `order` for affected siblings in the same transaction. A form cannot be deleted if it has any `FormResponse` rows (returns 409).

### FormQuestion

`order` is managed by the server: new questions appended at `max(order) + 1`; deletion compacts siblings' `order` values. `text` is the question shown to the candidate. `required = true` means the form submission is rejected if the answer is empty.

### FormResponse

One per `(formId, applicationId)` — unique; prevents double submission. The `answers` JSON is a `FormAnswer[]`: `{ questionId: string, answer: string }[]`. All question IDs must correspond to existing questions on the form at submission time; extra IDs are ignored; missing required question IDs cause a 422.

### EmailTemplate

Two rows (one per `EmailType`), created by `prisma/seed.ts` on first run. `type` is unique. Templates use `{{variable}}` placeholders replaced at send time:
- `APPLICATION_RECEIVED`: `{{candidate_name}}`, `{{role_title}}`, `{{form_link}}`
- `SHORTLIST`: `{{candidate_name}}`, `{{role_title}}`, `{{calendly_link}}`

### EmailLog

Append-only; one row per send attempt. `status` starts as `PENDING`, updated to `SENT` or `FAILED` after the SMTP call resolves. Multiple `FAILED` rows for the same application and type are allowed (each retry attempt creates a new row).

## Lifecycle: Candidate Ingestion

```
POST /api/candidates (multipart)
  → validate input (Zod)
  → extractText(resume buffer)       → rawResumeText
  → saveFile(resume buffer)          → resumeUrl
  → prisma.candidate.create(...)     → Candidate row
  → prisma.application.create(...)   → Application row (stage=APPLIED, formToken=cuid())
  → StageHistory created (fromStage=null, toStage=APPLIED)
  → POST /api/internal/parse         → CandidateProfile created
  → POST /api/internal/score         → ApplicationScore created
  → sendEmail(applicationId, APPLICATION_RECEIVED)  → EmailLog row
  → return Application with Candidate + score
```

## Lifecycle: Form Submission

```
POST /api/submit/[token]
  → lookup Application by formToken
  → check no existing FormResponse for (formId, applicationId)
  → validate required questions answered
  → prisma.formResponse.create(...)
  → if Application.stage === APPLIED:
      transition Application.stage → SCREENING
      create StageHistory row
  → POST /api/internal/score (includeFormAnswers=true)  → ApplicationScore replaced
  → return { message: "Submitted successfully" }
```

## Lifecycle: Stage Transition

```
PUT /api/applications/[id]/stage
  → validateTransition(current, requested)  → throws if invalid
  → prisma.application.update({ stage })
  → prisma.stageHistory.create({ fromStage: current, toStage: requested, note })
  → if requested === SHORTLISTED:
      sendEmail(applicationId, SHORTLIST)
  → return updated Application
```

## Default Seeds (`prisma/seed.ts`)

1. `OrgSettings` singleton with `id = "singleton"`, `name = "Zer0-ATS"`.
2. `EmailTemplate` APPLICATION_RECEIVED with subject `"Application received — {{role_title}}"` and a default HTML body.
3. `EmailTemplate` SHORTLIST with subject `"You've been shortlisted — {{role_title}}"` and a default HTML body including `{{calendly_link}}`.
