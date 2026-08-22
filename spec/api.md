# API Reference: Zer0-ATS

All routes are Next.js App Router handlers under `src/app/api/`. See `spec/architecture.md` → `## API Routes` for the complete route table. This file documents request/response shapes, validation rules, and error codes.

## Common Patterns

### Response Envelope

```typescript
// Success
{ "data": T }

// Error
{ "error": { "code": string, "message": string, "details"?: unknown } }
```

### Authentication

All routes except `POST /api/auth/login` and `GET|POST /api/submit/[token]` require an admin session cookie set by `POST /api/auth/login`. Missing or invalid session → HTTP 401 `{ "error": { "code": "UNAUTHORIZED", "message": "Login required" } }`.

Internal routes (`/api/internal/*`) additionally require the `X-Internal-Secret` header matching `INTERNAL_SECRET` env var → HTTP 403 if absent/wrong.

### Pagination

Routes that list collections accept `?page=1&pageSize=20` (1-indexed). Response:
```json
{ "data": { "items": [...], "total": number, "page": number, "pageSize": number } }
```

---

## Auth Routes

### `POST /api/auth/login`

Request body:
```json
{ "password": "string" }
```

Success (200):
```json
{ "data": { "ok": true } }
```
Sets `Set-Cookie: zer0ats-session=...` (HttpOnly, Secure in prod, SameSite=Lax).

Error (401):
```json
{ "error": { "code": "UNAUTHORIZED", "message": "Invalid password" } }
```

### `POST /api/auth/logout`

No body. Clears session cookie. Returns `{ "data": { "ok": true } }`.

---

## Settings Routes

### `GET /api/settings`

Returns current OrgSettings. `smtpPass` is redacted:
```json
{
  "data": {
    "id": "singleton",
    "name": "string",
    "calendlyUrl": "string | null",
    "smtpHost": "string | null",
    "smtpPort": "number | null",
    "smtpUser": "string | null",
    "smtpPass": "•••• | null",
    "smtpFromName": "string | null",
    "smtpFromEmail": "string | null",
    "updatedAt": "ISO8601"
  }
}
```

### `PUT /api/settings`

Partial update; omit any field to leave it unchanged. Empty string `""` for `smtpPass` = leave unchanged.
```json
{
  "name": "string?",
  "calendlyUrl": "string? (must be valid URL if provided)",
  "smtpHost": "string?",
  "smtpPort": "number? (1–65535)",
  "smtpUser": "string?",
  "smtpPass": "string?",
  "smtpFromName": "string?",
  "smtpFromEmail": "string? (must be valid email if provided)"
}
```
Returns updated OrgSettings (smtpPass redacted).

---

## Job Routes

### `GET /api/jobs`

Query params: `status` (optional, one of `OPEN|CLOSED|ARCHIVED`).

Response items include application counts:
```json
{
  "data": {
    "items": [{
      "id": "string",
      "title": "string",
      "description": "string | null",
      "status": "OPEN | CLOSED | ARCHIVED",
      "createdAt": "ISO8601",
      "updatedAt": "ISO8601",
      "_count": {
        "applications": number,
        "appliedCount": number,
        "screeningCount": number,
        "shortlistedCount": number
      }
    }],
    "total": number
  }
}
```

### `POST /api/jobs`

```json
{ "title": "string (required)", "description": "string?" }
```
Returns created Job with auto-created ScoringCriteria (default weights). HTTP 201.

### `GET /api/jobs/[id]`

Returns Job with `scoringCriteria`, `screeningForm` (with ordered questions), and application count per stage.

### `PUT /api/jobs/[id]`

```json
{ "title": "string?", "description": "string?", "status": "OPEN | CLOSED | ARCHIVED?" }
```

### `DELETE /api/jobs/[id]`

Sets `status = ARCHIVED`. HTTP 200. Returns updated Job. (Hard delete not allowed if applications exist.)

---

## Scoring Criteria Routes

### `GET /api/jobs/[id]/scoring`

Returns ScoringCriteria for job. If none stored (shouldn't happen after Phase 1 auto-create), returns default values without persisting.
```json
{
  "data": {
    "id": "string",
    "jobId": "string",
    "skillsWeight": 0.3,
    "experienceWeight": 0.25,
    "educationWeight": 0.2,
    "relevanceWeight": 0.25,
    "requiredSkills": ["string"],
    "preferredSkills": ["string"],
    "minExperienceYears": "number | null",
    "minEducationLevel": "NONE | ASSOCIATE | BACHELOR | MASTER | PHD"
  }
}
```

### `PUT /api/jobs/[id]/scoring`

```json
{
  "skillsWeight": "number (0–1)",
  "experienceWeight": "number (0–1)",
  "educationWeight": "number (0–1)",
  "relevanceWeight": "number (0–1)",
  "requiredSkills": ["string"],
  "preferredSkills": ["string"],
  "minExperienceYears": "number | null",
  "minEducationLevel": "NONE | ASSOCIATE | BACHELOR | MASTER | PHD"
}
```

Validation: `skillsWeight + experienceWeight + educationWeight + relevanceWeight` must equal `1.0` (±0.001). Fails with HTTP 422 `{ "error": { "code": "VALIDATION_ERROR", "message": "Weights must sum to 1.0" } }`.

---

## Candidate Routes

### `POST /api/candidates` (multipart/form-data)

Fields:
- `resume`: File (required; PDF or DOCX; max 10 MB)
- `coverLetter`: File (optional; PDF or DOCX; max 10 MB)
- `jobId`: string (required; must exist)
- `firstName`: string (required)
- `lastName`: string (required)
- `email`: string (required; valid email)
- `phone`: string (optional)
- `linkedinUrl`: string (optional; valid URL if provided)

Errors:
- 400 `FILE_TOO_LARGE`: resume > 10 MB
- 400 `UNSUPPORTED_FILE_TYPE`: not PDF or DOCX
- 404 `NOT_FOUND`: jobId not found
- 409 `CONFLICT`: candidate with this email already has an application for this job
- 422 `TEXT_EXTRACTION_FAILED`: could not extract text (scanned PDF etc.) — candidate is created but profile/score are not; error included in response

On success (201), returns:
```json
{
  "data": {
    "application": { /* Application with candidate, score, stageHistory */ },
    "warnings": ["string"] /* e.g. "Cover letter text extraction failed; proceeding without it" */
  }
}
```

### `POST /api/candidates/import` (multipart/form-data)

Fields:
- `csv`: File (CSV; max 5 MB; required)
- `jobId`: string (required; must exist)

CSV columns (header row required): `firstName,lastName,email,phone,linkedinUrl`

Returns:
```json
{
  "data": {
    "created": number,
    "skipped": number,
    "errors": [{ "row": number, "email": "string", "reason": "string" }]
  }
}
```

### `GET /api/candidates/[id]`

Returns Candidate with CandidateProfile and all Applications (each with score, stageHistory, emailLogs, formResponses, job).

### `PUT /api/candidates/[id]`

Update personal fields: `{ phone?, linkedinUrl?, location? }`.

### `DELETE /api/candidates/[id]`

Hard deletes Candidate, CandidateProfile, all Applications (cascades). Also calls `storage.deleteFile` for `resumeUrl` and `coverLetterUrl`. Returns 204.

### `POST /api/candidates/[id]/resume` (multipart/form-data)

Fields: `resume`: File (required; PDF or DOCX; max 10 MB).

Replaces `rawResumeText` and `resumeUrl`, re-runs AI parse (replaces CandidateProfile), re-scores all Applications for this candidate. Returns updated CandidateProfile.

---

## Application Routes

### `GET /api/applications/[id]`

Returns Application with: candidate (+ profile), job (+ scoringCriteria), score, stageHistory, emailLogs, formResponses (with form + questions).

### `PUT /api/applications/[id]`

Update admin fields: `{ manualScore?: number (1–10 integer), manualNotes?: string }`.

### `PUT /api/applications/[id]/stage`

```json
{ "stage": "PipelineStage", "note": "string?" }
```

Validates transition is allowed (see `spec/architecture.md` → allowed stage transitions). On SHORTLISTED: triggers SMTP email (non-blocking; failure logged but does not fail the response). Creates StageHistory row.

Errors:
- 400 `INVALID_TRANSITION`: transition not in allowed list
- 400 `TERMINAL_STAGE`: current stage is HIRED or REJECTED

### `GET /api/applications` (Phase 3)

Query params: `?jobId=` (optional), `?stage=` (optional), `?page=1&pageSize=50`.

Returns Application list with candidate name, job title, stage, total AI score, manualScore.

---

## Screening Form Routes

### `POST /api/jobs/[id]/form`

```json
{ "title": "string?", "description": "string?" }
```
Upserts (updates existing if already exists for this job). Returns ScreeningForm with questions (empty array if new). HTTP 201 for new, 200 for update.

### `PUT /api/forms/[id]`

```json
{ "title": "string?", "description": "string?", "isActive": "boolean?" }
```

### `DELETE /api/forms/[id]`

Returns 409 if any FormResponse exists for this form.

### `POST /api/forms/[id]/questions`

```json
{ "text": "string (required)", "required": "boolean (default false)", "order": "number?" }
```
If `order` not provided, appends at end. Returns created FormQuestion.

### `PUT /api/forms/[id]/questions/[qid]`

```json
{ "text": "string?", "required": "boolean?", "order": "number?" }
```
If `order` changes, compacts siblings' order values in the same transaction.

### `DELETE /api/forms/[id]/questions/[qid]`

Compacts siblings' order values after deletion.

---

## Public Form Submission Routes (no auth)

### `GET /api/submit/[token]`

Lookup Application by `formToken`. Returns:
```json
{
  "data": {
    "formId": "string",
    "formTitle": "string",
    "formDescription": "string | null",
    "jobTitle": "string",
    "candidateName": "string",
    "questions": [{ "id": "string", "order": number, "text": "string", "required": boolean }]
  }
}
```

Errors:
- 404 if token not found
- 409 `{ "error": { "code": "ALREADY_SUBMITTED", "message": "Form already submitted" } }` if FormResponse exists

### `POST /api/submit/[token]`

```json
{
  "answers": [{ "questionId": "string", "answer": "string" }]
}
```

Validation:
- All `questionId` values must be IDs of questions belonging to this form (unknown IDs → 422)
- Required questions must have a non-empty `answer` (→ 422 with list of missing question texts)

Success (200):
```json
{ "data": { "message": "Submitted successfully" } }
```

---

## Email Template Routes

### `GET /api/email-templates`

Returns both templates (APPLICATION_RECEIVED and SHORTLIST). Auto-seeds defaults if missing.
```json
{
  "data": [{ "id": "string", "type": "EMAIL_TYPE", "name": "string", "subject": "string", "body": "string (HTML)", "updatedAt": "ISO8601" }]
}
```

### `PUT /api/email-templates/[id]`

```json
{ "name": "string?", "subject": "string?", "body": "string? (HTML)" }
```

---

## Email Send Route

### `POST /api/email/send`

```json
{ "applicationId": "string", "type": "APPLICATION_RECEIVED | SHORTLIST" }
```

Errors:
- 400 `SMTP_NOT_CONFIGURED`: OrgSettings has no SMTP credentials
- 400 `CALENDLY_NOT_CONFIGURED`: type is SHORTLIST and no `calendlyUrl` in OrgSettings
- 404: applicationId not found

On SMTP send failure (after attempt): returns HTTP 200 with `{ "data": { "ok": false, "error": "SMTP error message" } }` and creates EmailLog with `status = FAILED`. Does not throw 500 — the admin needs to know the attempt was made.

On success: `{ "data": { "ok": true, "emailLogId": "string" } }`.

---

## Internal AI Routes

### `POST /api/internal/parse`

Header: `X-Internal-Secret: {INTERNAL_SECRET}`

```json
{ "candidateId": "string" }
```

Reads `rawResumeText` from DB. Calls LLM. Writes CandidateProfile.

Returns:
```json
{
  "data": {
    "profile": { /* CandidateProfile fields */ }
  }
}
```

Errors:
- 422 `MISSING_RESUME_TEXT`: `rawResumeText` is null for candidate
- 500 `AI_PARSE_FAILED`: LLM or validation failure (includes `rawLlmOutput` for debugging)

### `POST /api/internal/score`

Header: `X-Internal-Secret: {INTERNAL_SECRET}`

```json
{ "applicationId": "string", "includeFormAnswers": "boolean (default false)" }
```

Returns:
```json
{
  "data": {
    "score": {
      "total": number,
      "skillsScore": number,
      "experienceScore": number,
      "educationScore": number,
      "relevanceScore": number,
      "skillsReasoning": "string",
      "experienceReasoning": "string",
      "educationReasoning": "string",
      "relevanceReasoning": "string",
      "includedFormAnswers": boolean
    }
  }
}
```

Errors:
- 422 `PROFILE_MISSING`: no CandidateProfile for this application's candidate
- 500 `AI_SCORE_FAILED`: LLM failure on skills or relevance call
