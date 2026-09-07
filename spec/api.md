# API Reference: Zer0-ATS

All routes are Next.js App Router handlers under `src/app/api/`. See `spec/architecture.md` → `## API Routes` for the route inventory with owning phase. This file documents request/response shapes, validation rules, and error codes. Routes marked **(P4)** / **(P5)** are new in that phase; **(changed P4/P5)** lists the delta from the built Phase 1–3 behaviour; the "Removed" section lists deleted routes.

## Common Patterns

### Response Envelope

```typescript
// Success
{ "data": T }

// Error
{ "error": { "code": string, "message": string, "details"?: unknown } }
```

### Authentication

All routes except `POST /api/auth/login`, `POST /api/auth/logout` and `/api/internal/*` require the admin session cookie. Missing or invalid session → HTTP 401 `{ "error": { "code": "UNAUTHORIZED", "message": "Login required" } }`.

Internal routes (`/api/internal/*`) require the `X-Internal-Secret` header matching `INTERNAL_SECRET` → HTTP 403 `FORBIDDEN` if absent/wrong. They never read the session.

### Pagination

Routes that list collections accept `?page=1&pageSize=20` (1-indexed, `pageSize` ≤ 100). Response:
```json
{ "data": { "items": [...], "total": number, "page": number, "pageSize": number } }
```
(`GET /api/candidates` returns the key `candidates` instead of `items` — kept as built.)

### JSON-string fields

Every response parses the String-typed JSON columns before returning (`skills`, `experienceEntries`, `educationEntries`, `programmingLanguages`, `frameworksTools`, `certifications`, `notableProjects`, `adminEditedFields`, `answers`, `criteriaScores`, `report`). Request bodies send them as real JSON arrays/objects; routes `JSON.stringify` on write.

### Google errors (P5)

Any route touching Google maps failures to:
- 400 `GOOGLE_NOT_CONFIGURED` — no credentials (`credentialSource() === "none"`)
- 400 `DRIVE_FOLDER_NOT_LINKED` — job lacks the required folder ID
- 400 `SHEET_NOT_CONFIGURED` — job lacks `responsesSheetId`/`responsesTabName`
- 502 `GOOGLE_API_ERROR` — Google returned an error after one retry; `details: { api, op, status, message }` (404 from Google usually means the folder is not shared with the service account; message says so)

---

## Auth Routes

### `POST /api/auth/login`

Request body: `{ "password": "string" }`. Success (200): `{ "data": { "ok": true } }`, sets `zer0ats-session` cookie (HttpOnly, Secure in prod, SameSite=Lax). Error (401): `UNAUTHORIZED` "Invalid password".

### `POST /api/auth/logout`

No body. Clears session cookie. Returns `{ "data": { "ok": true } }`.

---

## Settings Routes

### `GET /api/settings` (changed P4/P5)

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
    "autoSendScreeningOnCreate": false,
    "timezone": "Asia/Kolkata",
    "hiringRootFolderId": "string | null",
    "updatedAt": "ISO8601"
  }
}
```

### `PUT /api/settings` (changed P4/P5)

Partial update; omit any field to leave it unchanged. Empty string `""` for `smtpPass` = leave unchanged.
```json
{
  "name": "string?",
  "calendlyUrl": "string? | null (valid URL if non-null)",
  "smtpHost": "string? | null", "smtpPort": "number? | null (1–65535)", "smtpUser": "string? | null",
  "smtpPass": "string? | null", "smtpFromName": "string? | null", "smtpFromEmail": "string? | null (valid email)",
  "autoSendScreeningOnCreate": "boolean?",
  "timezone": "string? (must be accepted by Intl.DateTimeFormat; else 422)",
  "hiringRootFolderId": "string? | null (extractFileId applied; a Drive URL is accepted)"
}
```
Returns updated OrgSettings (smtpPass redacted).

### `GET /api/google/status` (P5)

```json
{
  "data": {
    "credentialSource": "json | adc | none",
    "serviceAccountEmail": "string | null",
    "hiringRootFolderId": "string | null",
    "rootFolderReachable": "boolean",
    "rootFolderName": "string | null",
    "error": "string | null"
  }
}
```
Never throws for Google failures — `rootFolderReachable: false` + `error` text ("404: folder not found or not shared with <email>").

### `GET /api/google/root-folders` (P5)

Lists subfolders of `hiringRootFolderId` with whether a Job already references them.
```json
{ "data": { "folders": [{ "id": "string", "name": "string", "webViewLink": "string", "linkedJobId": "string | null" }] } }
```
Errors: 400 `GOOGLE_NOT_CONFIGURED`; 400 `DRIVE_FOLDER_NOT_LINKED` ("Set the Hiring root folder in Settings first"); 502 `GOOGLE_API_ERROR`.

---

## Job Routes

### `GET /api/jobs` (changed P4)

Query params: `status` (optional, `OPEN|CLOSED|ARCHIVED`).
```json
{
  "data": {
    "items": [{
      "id": "string", "title": "string", "description": "string | null", "status": "OPEN | CLOSED | ARCHIVED",
      "screeningFormUrl": "string | null", "calendlyUrl": "string | null",
      "driveFolderId": "string | null", "responsesSheetId": "string | null", "lastFormSyncAt": "ISO8601 | null",
      "createdAt": "ISO8601", "updatedAt": "ISO8601",
      "_count": {
        "applications": number,
        "byStage": { "NEW": number, "SCREENING_SENT": number, "FORM_FILLED": number, "ON_HOLD": number,
                     "SHORTLISTED": number, "INTERVIEW_SCHEDULED": number, "HIRED": number, "REJECTED": number }
      }
    }],
    "total": number
  }
}
```

### `POST /api/jobs` (changed P4/P5)

```json
{
  "title": "string (required, 1–200)",
  "description": "string?",
  "screeningFormUrl": "string? (URL)", "calendlyUrl": "string? (URL)", "assignmentText": "string?",
  "driveFolderId": "string? (ID or Drive URL)"
}
```
Creates the Job + default ScoringCriteria. If `driveFolderId` is provided, runs the same logic as `POST /api/jobs/[id]/link-drive` before returning (Google errors → job is still created; response carries `"driveLink": { "ok": false, "error": "..." }`). HTTP 201. Response: `{ "data": { "job": Job, "driveLink": { "ok": boolean, "error"?: string } | null } }`.

### `POST /api/jobs/from-drive` (P5)

```json
{ "driveFolderId": "string (required; must be a child of hiringRootFolderId)", "title": "string? (default = folder name)", "description": "string?" }
```
Creates the job, links the folder (discover/create subfolders, detect JD doc + tracker sheet), and if a JD Google Doc is found and `description` is omitted, sets `description` to the exported JD text (first 8,000 chars). Errors: 409 `CONFLICT` if a job already references that folder; Google errors as above. HTTP 201, returns `{ "data": { "job": Job, "linked": LinkDriveResult } }`.

### `GET /api/jobs/[id]` (changed P4/P5)

Returns Job (all fields) with `scoringCriteria`, `_count.byStage`, and `driveLinks` (P5): `{ folder, resumes, submissions, feedbacks, jd, sheet }` each `{ id, webViewLink } | null` (links built without API calls). No `screeningForm` any more.

### `PUT /api/jobs/[id]` (changed P4/P5)

```json
{
  "title": "string?", "description": "string? | null", "status": "OPEN | CLOSED | ARCHIVED?",
  "screeningFormUrl": "string? | null (URL)", "calendlyUrl": "string? | null (URL)", "assignmentText": "string? | null",
  "driveFolderId": "string? | null", "resumesFolderId": "string? | null", "submissionsFolderId": "string? | null",
  "feedbacksFolderId": "string? | null", "jdDocId": "string? | null",
  "responsesSheetId": "string? | null (ID or Sheets URL)", "responsesTabName": "string? | null"
}
```
Folder/sheet/doc IDs pass through `extractFileId`. No Google calls.

### `DELETE /api/jobs/[id]`

Sets `status = ARCHIVED`. HTTP 200. Returns updated Job.

### `GET /api/jobs/[id]/scoring` · `PUT /api/jobs/[id]/scoring`

Unchanged from Phase 1 (weights must sum to 1.0 ±0.001 → 422 `VALIDATION_ERROR` "Weights must sum to 1.0").

### `POST /api/jobs/[id]/emails/bulk` (P4)

```json
{
  "type": "SCREENING | FORM_REMINDER",
  "applicationIds": "string[]? (default: every application of this job eligible for the type)"
}
```
Eligibility: `SCREENING` → stage `NEW` (re-send to `SCREENING_SENT` allowed only when IDs are explicit); `FORM_REMINDER` → stage `SCREENING_SENT`. Sends sequentially via `sendActionEmail`.

Response (200 even if some fail):
```json
{
  "data": {
    "requested": number,
    "sent": number,
    "failed": [{ "applicationId": "string", "candidateName": "string", "error": "string" }],
    "skipped": [{ "applicationId": "string", "candidateName": "string", "reason": "STAGE_NOT_ELIGIBLE | NOT_IN_JOB" }]
  }
}
```
Errors (whole request): 400 `SMTP_NOT_CONFIGURED`; 400 `FORM_URL_NOT_CONFIGURED`; 404 job.

### `POST /api/jobs/[id]/link-drive` (P5)

```json
{ "driveFolderId": "string (ID or URL; required unless job.driveFolderId already set)", "createMissing": "boolean (default true)" }
```
Steps: `getFile(folderId)` (must be a folder) → for each of `Candidate Resumes`, `Candidate Submissions`, `Candidate Feedbacks`: `findChildByName` (case-insensitive) else `createFolder` when `createMissing`, else report missing → detect `JD - *` Google Doc → detect the single spreadsheet + first `Form Responses*` tab (only fills `responsesSheetId`/`responsesTabName` when currently null) → save to Job.

```json
{
  "data": {
    "driveFolderId": "string", "folderName": "string",
    "resumes":     { "id": "string", "created": boolean } | null,
    "submissions": { "id": "string", "created": boolean } | null,
    "feedbacks":   { "id": "string", "created": boolean } | null,
    "jdDocId": "string | null",
    "responsesSheetId": "string | null", "responsesTabName": "string | null",
    "warnings": ["string"]
  }
}
```
Errors: 400 `GOOGLE_NOT_CONFIGURED`; 422 `VALIDATION_ERROR` "not a folder"; 502 `GOOGLE_API_ERROR`.

### `POST /api/jobs/[id]/sync-form-responses` (P5)

No body. Runs `syncFormResponses(jobId)` synchronously (bounded by sheet size; ~50 rows ≈ seconds plus re-score time). Returns `{ "data": FormSyncReport }` (shape in architecture → JSON interfaces). Errors: 400 `GOOGLE_NOT_CONFIGURED`, 400 `SHEET_NOT_CONFIGURED`, 502 `GOOGLE_API_ERROR`. Per-row failures (e.g. AI re-score) are in `report.errors`, never a 5xx.

### `POST /api/jobs/[id]/import-from-drive` (P5)

```json
{
  "dryRun": "boolean (default false)",
  "sheetId": "string? (override job.responsesSheetId; ID or URL)",
  "tabs": { "master": "string?", "status": "string?", "responses": "string?" }
}
```
Defaults: `tabs.master = "Candidate master"`, `tabs.status = "Status tracker"`, `tabs.responses = job.responsesTabName ?? "Form Responses 1"`. > **Assumed:** these tab titles; the import page shows the sheet's actual tabs (`listTabs`) as a dropdown so the admin can correct them before running.

Runs `importFromDrive` synchronously and returns `{ "data": { "importRunId": "string", "report": ImportReport } }`. Errors: 400 `GOOGLE_NOT_CONFIGURED`, 400 `DRIVE_FOLDER_NOT_LINKED`, 400 `SHEET_NOT_CONFIGURED`, 409 `IMPORT_IN_PROGRESS`, 422 `VALIDATION_ERROR` "Tab '<name>' not found in sheet" (with `details.availableTabs`), 502 `GOOGLE_API_ERROR` (only for the initial tab reads; later per-row Google failures go to `report.errors`).

> **Assumed:** Cloud Run request timeout is set to 900 s for this deployment; a 43-row import with resume downloads + AI calls completes well within that. If the import ever grows beyond ~200 rows, the CLI (`pnpm import:drive`) is the intended path.

### `GET /api/jobs/[id]/import-runs` (P5)

Returns `{ "data": { "items": ImportRun[] } }` — last 20 runs, newest first, `report` parsed.

---

## Candidate Routes

### `GET /api/candidates` (changed P4)

Filters: `?jobId=`, `?stage=` (validated against the 8 stages), `?priority=LOW|MEDIUM|HIGH`, `?search=` (name or email). Pagination `?page&pageSize`. Response `{ "data": { "candidates": [...], "total", "page", "pageSize" } }`; each candidate includes `priority`, `nextFollowUpDate`, `profile: { currentTitle, totalExperienceYears, experienceLevel }`, `applications: [{ id, stage, jobId, hiringDecision, job: { title } }]`.

### `POST /api/candidates` (multipart/form-data) (changed P4/P5)

Fields: `resume` (File, required), `coverLetter` (File, optional), `jobId`, `firstName`, `lastName`, `email`, `phone?`, `linkedinUrl?`, `githubUrl?`, `location?`.

Behaviour delta: email normalised; storage via the configured adapter (Drive filename `"<First> <Last> - Resume.<ext>"`); stage `NEW`; **no email unless `OrgSettings.autoSendScreeningOnCreate`**.

Errors: 400 `FILE_TOO_LARGE`, 400 `UNSUPPORTED_FILE_TYPE`, 400 `DRIVE_FOLDER_NOT_LINKED` (STORAGE_TYPE=drive and job has no `resumesFolderId`), 404 job, 409 `CONFLICT`, 502 `GOOGLE_API_ERROR`.

Success (201): `{ "data": { "application": Application(with candidate+profile, score, stageHistory), "warnings": ["string"], "screeningEmail": { "status": "SENT | FAILED | SKIPPED" } } }`.

### `POST /api/candidates/import` (multipart/form-data) (changed P4)

CSV header: `firstName,lastName,email,phone,linkedinUrl,githubUrl,location` (first three required). Same email/no-email rules as single ingest. Returns `{ "data": { "created", "skipped", "errors": ["Row N: ..."] } }` (string errors, as built).

### `GET /api/candidates/[id]` (changed P4/P5)

Returns Candidate (all person fields) with `profile` (all fields, JSON parsed), `applications` (each with `job`, `score`, `stageHistory`, `emailLogs`, `formResponse`, `feedbacks`), and `driveLinks: { resume: string | null, coverLetter: string | null }` (webViewLinks built from the file IDs, no API call).

### `PUT /api/candidates/[id]` (changed P4)

```json
{
  "firstName": "string?", "lastName": "string?", "phone": "string? | null",
  "linkedinUrl": "string? | null (URL)", "githubUrl": "string? | null (URL)", "location": "string? | null",
  "priority": "LOW | MEDIUM | HIGH | null?", "nextFollowUpDate": "ISO8601 date | null?", "recruiterNotes": "string? | null"
}
```
(`email` is not editable — it is the identity key.)

### `PUT /api/candidates/[id]/profile` (P4)

Partial update of CandidateProfile; creates the row if absent. Every key present in the body is added to `adminEditedFields`.
```json
{
  "skills": "string[]?", "totalExperienceYears": "number? (0–60)", "experienceEntries": "ExperienceEntry[]?",
  "educationEntries": "EducationEntry[]?", "educationLevel": "NONE|ASSOCIATE|BACHELOR|MASTER|PHD?",
  "currentTitle": "string? | null", "summary": "string? | null", "currentEmployer": "string? | null",
  "relevantExperienceYears": "number? | null", "experienceLevel": "FRESHER|ENTRY_LEVEL|MID_LEVEL|SENIOR|LEAD | null?",
  "degree": "string? | null", "fieldOfStudy": "string? | null", "institution": "string? | null",
  "graduationYear": "number? | null (1950–2100)", "cgpa": "string? | null",
  "programmingLanguages": "string[]?", "frameworksTools": "string[]?", "certifications": "string[]?",
  "notableProjects": "NotableProject[]?"
}
```
Returns the parsed profile. Does not re-score (the admin uses "Re-score" on the application page).

### `DELETE /api/candidates/[id]` (changed P5)

Hard deletes Candidate (cascades). Calls `deleteFile` for both storage keys — for Drive keys this **trashes** the Drive file. Returns `{ "data": { "deleted": true } }`.

### `POST /api/candidates/[id]/resume` (multipart) (changed P4/P5)

Field `resume`. Replaces `rawResumeText` and the stored file (Drive: overwrites `"<First> <Last> - Resume.<ext>"` in the job folder of the candidate's most recent application; `DRIVE_FOLDER_NOT_LINKED` if none linked). Re-runs `parseResume` (honouring `adminEditedFields`) and re-scores all this candidate's applications (`includeFormAnswers` = whether each has a FormResponse). Returns updated profile.

### `POST /api/candidates/[id]/reparse` (P4)

```json
{ "force": "boolean (default false)", "jobId": "string? (job title used as parse context; default: most recent application's job)" }
```
Re-runs AI parse from stored `rawResumeText` (422 `MISSING_RESUME_TEXT` if null). `force: true` clears `adminEditedFields` first. Then re-scores all applications. Returns `{ "data": { "profile": CandidateProfile, "rescored": number } }`.

---

## Application Routes

### `GET /api/applications` (changed P4)

Query: `?jobId=`, `?stage=`, `?hiringDecision=`, `?page=1&pageSize=50`. Items: `{ id, stage, hiringDecision, appliedAt, screeningSentAt, formFilledAt, interviewAt, candidate: { id, firstName, lastName, email, priority }, job: { id, title }, score: { total } | null, feedbackSummary: { count, averageRating } }`.

### `GET /api/applications/[id]` (changed P4/P5)

Returns Application (all fields) with: `candidate` (+ parsed `profile`), `job` (+ `scoringCriteria`, process + Drive fields), `score`, `stageHistory` (asc), `emailLogs` (desc), `formResponse` (parsed `answers`) or null, `feedbacks` (parsed `criteriaScores`, asc by submittedAt), `feedbackSummary` (aggregate), `wasInterviewed: boolean`, and `driveLinks: { resume, coverLetter, submissionDoc, feedbackDoc }` (each `string | null`).

### `PUT /api/applications/[id]` (changed P4)

```json
{
  "manualNotes": "string? | null",
  "appliedAt": "ISO8601?", "screeningSentAt": "ISO8601? | null", "formFilledAt": "ISO8601? | null", "interviewAt": "ISO8601? | null"
}
```
Timestamps are editable freely (the admin corrects imported data). `manualScore` is gone (422 if sent).

### `PUT /api/applications/[id]/stage` (changed P4)

```json
{ "stage": "PipelineStage", "note": "string?", "interviewAt": "ISO8601? (used when stage = INTERVIEW_SCHEDULED)" }
```
Validates the Phase 4 matrix (architecture → Allowed stage transitions), applies timestamps, creates StageHistory. `→ SHORTLISTED` triggers the SHORTLIST email (non-blocking; failure recorded as EmailLog FAILED, response still 200 with `"email": { "status": "FAILED", "error": "..." }`). `→ INTERVIEW_SCHEDULED` with neither `body.interviewAt` nor existing `interviewAt` → 422 `VALIDATION_ERROR` "interviewAt required".

Errors: 400 `INVALID_TRANSITION`; 400 `TERMINAL_STAGE`.

Response: `{ "data": { "application": Application, "email": { "type": "SHORTLIST", "status": "SENT | FAILED | SKIPPED", "error"?: string } | null } }`.

### `POST /api/applications/[id]/rescore` (P4)

No body. Runs `scoreApplication(id, includeFormAnswers = formResponse exists)`. Returns `{ "data": { "score": ApplicationScore } }`. Errors: 422 `PROFILE_MISSING`; 500 `AI_SCORE_FAILED`; 404.

### `POST /api/applications/[id]/emails` (P4)

Send one action email.
```json
{ "type": "SCREENING | SHORTLIST | REJECTION | FORM_REMINDER | INTERVIEW_REMINDER", "force": "boolean (default false)" }
```

Rules (`src/lib/email/actions.ts`):

| type | eligible stages | template | side effects on SENT |
|---|---|---|---|
| `SCREENING` | NEW, SCREENING_SENT | `SCREENING` | NEW → SCREENING_SENT; `screeningSentAt ??= now` |
| `SHORTLIST` | SHORTLISTED (or any non-terminal with `force`) | `SHORTLIST` | none |
| `REJECTION` | any non-terminal, or REJECTED (re-send) | `REJECTION_POST_INTERVIEW` if `wasInterviewed`, else `REJECTION_PRE_INTERVIEW` | stage → REJECTED if not already (note "Rejection email sent"); `decidedAt ??= now`; `hiringDecision = REJECT` if PENDING |
| `FORM_REMINDER` | SCREENING_SENT (or `force`) | `FORM_REMINDER` | none |
| `INTERVIEW_REMINDER` | INTERVIEW_SCHEDULED | `INTERVIEW_REMINDER` | none |

Errors: 400 `SMTP_NOT_CONFIGURED`; 400 `FORM_URL_NOT_CONFIGURED` (SCREENING/FORM_REMINDER); 400 `CALENDLY_NOT_CONFIGURED` (SHORTLIST); 400 `INTERVIEW_NOT_SCHEDULED` (INTERVIEW_REMINDER with null `interviewAt`); 400 `STAGE_NOT_ELIGIBLE` (with `details.currentStage`); 400 `TERMINAL_STAGE` for HIRED; 404.

On SMTP failure: HTTP 200 `{ "data": { "ok": false, "emailLogId", "resolvedType", "error": "SMTP message" } }` with EmailLog FAILED; **no stage change**. On success: `{ "data": { "ok": true, "emailLogId", "resolvedType": "EmailType", "stage": "PipelineStage" } }`.

### `POST /api/email/send` (changed P4 — alias)

Body `{ "applicationId": "string", "type": "<same union as above>" }`. Identical behaviour to `POST /api/applications/[id]/emails`; kept so the Phase 2 email-log "+ Send Email" client keeps working.

### `GET /api/applications/[id]/feedback` (P4)

```json
{
  "data": {
    "items": [{ "id", "interviewerName", "rating", "criteriaScores": CriteriaScores, "notes", "source", "submittedAt", "updatedAt" }],
    "summary": { "count": number, "averageRating": "number | null", "recommendCount": number,
                 "perCriteriaAverage": { "communication"?: number, "...": number } },
    "hiringDecision": "PENDING | HIRE | REJECT | HOLD", "hiringDecisionNotes": "string | null", "decidedAt": "ISO8601 | null",
    "feedbackDocId": "string | null", "feedbackDocSyncedAt": "ISO8601 | null"
  }
}
```

### `POST /api/applications/[id]/feedback` (P4)

```json
{
  "interviewerName": "string (1–80, trimmed)",
  "rating": "integer 1–4",
  "criteriaScores": { "communication"?: 0-10, "leadership"?: 0-10, "problemDesign"?: 0-10, "problemSolving"?: 0-10,
                      "programming"?: 0-10, "systemDesign"?: 0-10, "gtmStrategy"?: 0-10, "analyticsData"?: 0-10 },
  "notes": "string (required, min 1 after trim)",
  "submittedAt": "ISO8601? (default now)"
}
```
Upserts on `(applicationId, interviewerName)` (case-insensitive name match → updates the existing row, keeps its casing). Returns 201 (created) or 200 (updated) with the row + refreshed `summary`. Triggers `mirrorFeedbackDoc` fire-and-forget (P5); response includes `"driveMirror": { "queued": boolean }`.

### `PUT /api/applications/[id]/feedback/[fid]` (P4)

Same fields, all optional. 404 if `fid` not on this application. Returns row + `summary`.

### `DELETE /api/applications/[id]/feedback/[fid]` (P4)

Returns `{ "data": { "deleted": true, "summary": ... } }`.

### `PUT /api/applications/[id]/decision` (P4)

```json
{ "hiringDecision": "PENDING | HIRE | REJECT | HOLD", "hiringDecisionNotes": "string? | null", "applyStage": "boolean (default true)" }
```
See `spec/data.md` → Lifecycle: Hiring decision. Response: `{ "data": { "application": Application, "stageChanged": boolean, "stageError": "string | null" } }`. `stageError` is set (and HTTP stays 200) when `applyStage` was requested but the transition is not allowed from the current stage — the decision itself is always saved.

### `POST /api/applications/[id]/submission-doc` (P5)

No body. Creates the `"<First Last>"` doc in `Candidate Submissions/` (see data.md lifecycle). Returns 201 `{ "data": { "docId": "string", "webViewLink": "string" } }`. Errors: 400 `GOOGLE_NOT_CONFIGURED`, 400 `DRIVE_FOLDER_NOT_LINKED`, 409 `CONFLICT` (`details: { docId, webViewLink }`), 502 `GOOGLE_API_ERROR`.

### `POST /api/applications/[id]/feedback-doc` (P5)

No body. Runs `mirrorFeedbackDoc` synchronously (manual "Sync to Drive" button). Returns `{ "data": { "docId", "webViewLink", "feedbackDocSyncedAt" } }`. Same error set as above (no 409 — it always overwrites).

---

## Email Template Routes

### `GET /api/email-templates` (changed P4)

Returns all six templates ordered by the `EMAIL_TYPES` constant order; auto-seeds any missing type from `default-templates.ts`.
```json
{ "data": [{ "id", "type": "EmailType", "name", "subject", "body": "HTML", "variables": ["candidate_name", "..."], "updatedAt" }] }
```
`variables` is the static per-type list the editor toolbar shows (all seven variables for every type; `form_link` / `calendly_link` / `interview_datetime` flagged `"required": true` for SCREENING+FORM_REMINDER / SHORTLIST / INTERVIEW_REMINDER respectively).

### `GET /api/email-templates/[id]` · `PUT /api/email-templates/[id]`

`PUT` body `{ "name"?, "subject"?, "body"? }`. 422 if a required variable for that type is missing from `subject + body` (e.g. SCREENING without `{{form_link}}`).

### `POST /api/email-templates/preview` (P4)

```json
{ "type": "EmailType", "applicationId": "string?" , "subject": "string?", "body": "string?" }
```
Renders the stored template (or the supplied unsaved `subject`/`body`) with real variables for the application, or sample values when `applicationId` is omitted. Returns `{ "data": { "subject", "html", "missingVariables": ["calendly_link"] } }` — `missingVariables` lists placeholders that resolved to empty.

---

## Internal Routes (X-Internal-Secret)

### `POST /api/internal/parse`

`{ "candidateId": "string", "jobTitle": "string?" , "force": "boolean?" }`. Reads `rawResumeText`; writes CandidateProfile honouring `adminEditedFields` (cleared first when `force`). Returns `{ "data": { "profile": CandidateProfile } }`. Errors: 422 `MISSING_RESUME_TEXT`; 500 `AI_PARSE_FAILED` (`details.rawLlmOutput` truncated to 2,000 chars).

### `POST /api/internal/score`

`{ "applicationId": "string", "includeFormAnswers": "boolean (default: true if a FormResponse exists)" }`. Returns `{ "data": { "score": ApplicationScore } }`. Errors: 422 `PROFILE_MISSING`; 500 `AI_SCORE_FAILED`.

### `POST /api/internal/sync-form-responses` (P5)

Body optional: `{ "jobId": "string?" }`. Without `jobId`: every `OPEN` job with `responsesSheetId` and `responsesTabName` set. Returns `{ "data": { "runs": FormSyncReport[], "skippedJobs": [{ "jobId", "reason": "SHEET_NOT_CONFIGURED" }] } }`. Per-job Google failures are captured as `{ jobId, errors: [...] }` and never fail the whole request (Cloud Scheduler sees 200 unless credentials are absent → 400 `GOOGLE_NOT_CONFIGURED`).

Cloud Scheduler job definition (documented in README): HTTP POST, URI `https://hiring.smalltech.in/api/internal/sync-form-responses`, header `X-Internal-Secret: <INTERNAL_SECRET>`, body `{}`, schedule `*/15 * * * *`.

---

## Removed in Phase 4

The following routes and their tests are deleted, not stubbed. Requests to them 404 like any unknown route.

- `GET /api/jobs/[id]/form`, `POST /api/jobs/[id]/form`
- `PUT /api/forms/[id]`, `DELETE /api/forms/[id]`
- `GET /api/forms/[id]/questions`, `POST /api/forms/[id]/questions`
- `PUT /api/forms/[id]/questions/[qid]`, `DELETE /api/forms/[id]/questions/[qid]`
- `GET /api/submit/[token]`, `POST /api/submit/[token]`
- Page `/apply/[token]`; page `/jobs/[id]/form`
- Files: `src/app/api/jobs/[id]/form/`, `src/app/api/forms/`, `src/app/api/submit/`, `src/app/apply/`, `src/app/(admin)/jobs/[id]/form/`, `src/components/forms/` (all four components), `tests/integration/api/forms.test.ts`, `tests/integration/api/submit.test.ts`
- `EmailType` value `APPLICATION_RECEIVED` (migrated to `SCREENING` in EmailLog)

---

## CLI (Phase 5)

### `pnpm import:drive --job <jobId> [--dry-run] [--sheet <sheetId>] [--master <tab>] [--status <tab>] [--responses <tab>]`

`scripts/import-drive.ts` (run with `tsx`, loads `.env`). Calls `importFromDrive` directly (no HTTP, no session) and prints the `ImportReport` as pretty JSON to stdout; exit code 1 if `report.errors.length > 0` and `--strict` is passed, else 0. Logs go to stderr via pino.
