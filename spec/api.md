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

All routes except `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/google/oauth/callback` and `/api/internal/*` require the admin session cookie. Missing or invalid session → HTTP 401 `{ "error": { "code": "UNAUTHORIZED", "message": "Login required" } }`.

`GET /api/google/oauth/callback` is reached by a browser redirect from Google; it requires the iron-session cookie to be present **and** the `state` query param to equal the nonce stored in that session by `/api/google/oauth/start` (else 400 `OAUTH_STATE_MISMATCH`). It therefore effectively requires the admin session too.

Internal routes (`/api/internal/*`) require the `X-Internal-Secret` header matching `INTERNAL_SECRET` → HTTP 403 `FORBIDDEN` if absent/wrong. They never read the session.

### Pagination

Routes that list collections accept `?page=1&pageSize=20` (1-indexed, `pageSize` ≤ 100). Response:
```json
{ "data": { "items": [...], "total": number, "page": number, "pageSize": number } }
```
(`GET /api/candidates` returns the key `candidates` instead of `items` — kept as built.)

### JSON-string fields

Every response parses the String-typed JSON columns before returning (`skills`, `experienceEntries`, `educationEntries`, `programmingLanguages`, `frameworksTools`, `certifications`, `notableProjects`, `adminEditedFields`, `answers`, `criteriaScores`, `report`, `values`, `googleScopes`). Request bodies send them as real JSON arrays/objects; routes `JSON.stringify` on write.

### Archived applications

List routes exclude applications with `archivedAt != null` unless `?includeArchived=true`. Detail routes return them with `archivedAt`/`archivedReason` set.

### Google errors (P5)

Any route touching Google maps failures to:
- 400 `GOOGLE_NOT_CONFIGURED` — `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` not set in env (deployment problem).
- 409 `GOOGLE_NOT_CONNECTED` — no valid connection in `OrgSettings` (never connected, disconnected, or the refresh token was rejected with `invalid_grant`). `details: { reason: "NOT_CONNECTED" | "TOKEN_REVOKED" | "SECRET_ROTATED" }`. The UI shows a "Connect Google" button.
- 400 `DRIVE_FOLDER_NOT_LINKED` — job lacks the required folder ID.
- 400 `SHEET_NOT_CONFIGURED` — job lacks `trackerSheetId`, `masterTabName` or `statusTabName`.
- 422 `TAB_NOT_FOUND` — a configured tab title is not in the spreadsheet; `details: { tab, availableTabs }`.
- 409 `SYNC_IN_PROGRESS` — a `RUNNING` SyncRun exists for the job; `details: { syncRunId, startedAt }`.
- 502 `GOOGLE_API_ERROR` — Google returned an error after one retry; `details: { api, op, status, message }` (a 403 `insufficientPermissions` message tells the admin to reconnect and accept all scopes).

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
    "smtpHost": "string | null", "smtpPort": "number | null", "smtpUser": "string | null",
    "smtpPass": "•••• | null", "smtpFromName": "string | null", "smtpFromEmail": "string | null",
    "autoSendScreeningOnCreate": false,
    "timezone": "Asia/Kolkata",
    "hiringRootFolderId": "string | null",
    "google": {
      "configured": "boolean  (env client id/secret present)",
      "connected": "boolean",
      "email": "string | null",
      "scopes": ["string"],
      "expiresAt": "ISO8601 | null",
      "connectedAt": "ISO8601 | null"
    },
    "updatedAt": "ISO8601"
  }
}
```
Token fields are never included.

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
Google token/email fields are not writable here (422 if sent). Returns the `GET` shape.

---

## Google Connection Routes (P5)

### `GET /api/google/oauth/start`

Admin session required. Generates a 32-byte random `state`, stores it in the iron-session (`googleOauthState`, with a 10-minute expiry), and responds **302** to Google's consent URL built by `buildAuthUrl(state)` (`client_id`, `redirect_uri = ${NEXT_PUBLIC_APP_URL}/api/google/oauth/callback`, `response_type=code`, `scope` = the four scopes, `access_type=offline`, `prompt=consent`, `include_granted_scopes=true`, `login_hint` = current `googleConnectedEmail` if any). Errors: 400 `GOOGLE_NOT_CONFIGURED`.

### `GET /api/google/oauth/callback`

Query: `code`, `state` (or `error` from Google). Validates `state` against the session (400 `OAUTH_STATE_MISMATCH`), exchanges the code, fetches the account email via `oauth2.userinfo.get`, and upserts `OrgSettings` (`googleRefreshToken` + `googleAccessToken` encrypted, `googleTokenExpiresAt`, `googleConnectedEmail`, `googleScopes`, `googleConnectedAt = now`). If Google returns no refresh token (consent already granted earlier without `prompt=consent`), responds with the error redirect below and instructs the admin to remove the app at myaccount.google.com/permissions and retry. Responds **302** to `/settings?google=connected` on success, or `/settings?google=error&reason=<OAUTH_STATE_MISMATCH|ACCESS_DENIED|NO_REFRESH_TOKEN|SCOPES_MISSING|EXCHANGE_FAILED>` on failure. `SCOPES_MISSING` when any of the four scopes was not granted (connection is not stored).

### `POST /api/google/disconnect`

No body. Best-effort `oauth2.revoke(refreshToken)` (errors ignored, logged), then clears all six Google fields. Returns `{ "data": { "ok": true } }`.

### `GET /api/google/status`

```json
{
  "data": {
    "configured": "boolean",
    "connected": "boolean",
    "email": "string | null",
    "scopes": ["string"],
    "expiresAt": "ISO8601 | null",
    "hiringRootFolderId": "string | null",
    "rootFolderReachable": "boolean",
    "rootFolderName": "string | null",
    "error": "string | null"
  }
}
```
Never throws for Google failures — `rootFolderReachable: false` + `error` text. When `connected` is true the route performs one `getFile(hiringRootFolderId)` (refreshing the access token if needed); when the refresh fails with `invalid_grant` the connection is cleared and `connected` becomes false with `error = "Google rejected the stored token — reconnect"`.

### `GET /api/google/root-folders`

Lists subfolders of `hiringRootFolderId` with whether a Job already references them.
```json
{ "data": { "folders": [{ "id": "string", "name": "string", "webViewLink": "string", "linkedJobId": "string | null" }] } }
```
Errors: 409 `GOOGLE_NOT_CONNECTED`; 400 `DRIVE_FOLDER_NOT_LINKED` ("Set the Hiring root folder in Settings first"); 502 `GOOGLE_API_ERROR`.

---

## Job Routes

### `GET /api/jobs` (changed P4/P5)

Query params: `status` (optional, `OPEN|CLOSED|ARCHIVED`).
```json
{
  "data": {
    "items": [{
      "id": "string", "title": "string", "description": "string | null", "status": "OPEN | CLOSED | ARCHIVED",
      "screeningFormUrl": "string | null", "calendlyUrl": "string | null",
      "driveFolderId": "string | null", "trackerSheetId": "string | null",
      "syncReady": "boolean", "lastSyncAt": "ISO8601 | null", "lastSyncRunId": "string | null",
      "lastSyncSummary": { "pulledCreated": number, "pulledUpdated": number, "pushed": number, "conflicts": number, "archived": number, "errors": number } | null,
      "createdAt": "ISO8601", "updatedAt": "ISO8601",
      "_count": {
        "applications": number,
        "byStage": { "NEW": number, "SCREENING_SENT": number, "FORM_FILLED": number, "ON_HOLD": number,
                     "SHORTLISTED": number, "INTERVIEW_SCHEDULED": number, "FEEDBACK_COMPLETED": number,
                     "HIRED": number, "REJECTED": number }
      }
    }],
    "total": number
  }
}
```
Counts exclude archived applications.

### `POST /api/jobs` (changed P4/P5)

```json
{
  "title": "string (required, 1–200)",
  "description": "string?",
  "screeningFormUrl": "string? (URL)", "calendlyUrl": "string? (URL)", "assignmentText": "string?",
  "driveFolderId": "string? (ID or Drive URL)"
}
```
Creates the Job + default ScoringCriteria. If `driveFolderId` is provided, runs the same logic as `POST /api/jobs/[id]/link-drive` before returning (Google errors → job is still created; response carries `"driveLink": { "ok": false, "error": "..." }`). HTTP 201. Response: `{ "data": { "job": Job, "driveLink": LinkDriveResult | { "ok": false, "error": string } | null } }`.

### `POST /api/jobs/from-drive` (P5)

```json
{ "driveFolderId": "string (required; must be a child of hiringRootFolderId)", "title": "string? (default = folder name)", "description": "string?" }
```
Creates the job, links the folder (discover/create subfolders, detect JD doc, tracker sheet and tabs), and if a JD Google Doc is found and `description` is omitted, sets `description` to the exported JD text (first 8,000 chars). Errors: 409 `CONFLICT` if a job already references that folder; Google errors as above. HTTP 201, returns `{ "data": { "job": Job, "linked": LinkDriveResult } }`.

### `GET /api/jobs/[id]` (changed P4/P5)

Returns Job (all fields) with `scoringCriteria`, `_count.byStage`, `syncReady`, `lastSyncSummary`, and `driveLinks` (P5): `{ folder, resumes, submissions, feedbacks, jd, sheet }` each `{ id, webViewLink } | null` (links built without API calls). No `screeningForm`.

### `PUT /api/jobs/[id]` (changed P4/P5)

```json
{
  "title": "string?", "description": "string? | null", "status": "OPEN | CLOSED | ARCHIVED?",
  "screeningFormUrl": "string? | null (URL)", "calendlyUrl": "string? | null (URL)", "assignmentText": "string? | null",
  "driveFolderId": "string? | null", "resumesFolderId": "string? | null", "submissionsFolderId": "string? | null",
  "feedbacksFolderId": "string? | null", "jdDocId": "string? | null",
  "trackerSheetId": "string? | null (ID or Sheets URL)",
  "masterTabName": "string? | null", "statusTabName": "string? | null", "responsesTabName": "string? | null"
}
```
Folder/sheet/doc IDs pass through `extractFileId`. No Google calls. `masterTabName` and `statusTabName` must differ from each other and from `responsesTabName` (422).

### `DELETE /api/jobs/[id]`

Sets `status = ARCHIVED`. HTTP 200. Returns updated Job.

### `GET /api/jobs/[id]/scoring` · `PUT /api/jobs/[id]/scoring`

Unchanged from Phase 1 (weights must sum to 1.0 ±0.001 → 422 `VALIDATION_ERROR` "Weights must sum to 1.0").

### `POST /api/jobs/[id]/emails/bulk` (P4)

```json
{
  "type": "SCREENING | FORM_REMINDER",
  "applicationIds": "string[]? (default: every non-archived application of this job eligible for the type)"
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
    "skipped": [{ "applicationId": "string", "candidateName": "string", "reason": "STAGE_NOT_ELIGIBLE | NOT_IN_JOB | ARCHIVED" }]
  }
}
```
Errors (whole request): 400 `SMTP_NOT_CONFIGURED`; 400 `FORM_URL_NOT_CONFIGURED`; 404 job.

### `POST /api/jobs/[id]/link-drive` (P5)

```json
{ "driveFolderId": "string (ID or URL; required unless job.driveFolderId already set)", "createMissing": "boolean (default true)" }
```
Steps: `getFile(folderId)` (must be a folder) → for each of `Candidate Resumes`, `Candidate Submissions`, `Candidate Feedbacks`: `findChildByName` (case-insensitive) else `createFolder` when `createMissing`, else report missing → detect `JD - *` Google Doc → detect the single spreadsheet → `detectTabs()` (fills `trackerSheetId`, `responsesTabName`, `masterTabName`, `statusTabName` only when currently null) → save to Job.

```json
{
  "data": {
    "driveFolderId": "string", "folderName": "string",
    "resumes":     { "id": "string", "created": boolean } | null,
    "submissions": { "id": "string", "created": boolean } | null,
    "feedbacks":   { "id": "string", "created": boolean } | null,
    "jdDocId": "string | null",
    "trackerSheetId": "string | null",
    "tabs": { "available": ["string"], "responsesTabName": "string | null", "masterTabName": "string | null", "statusTabName": "string | null", "detectedBy": { "master": "header | existing | null", "status": "header | existing | null" } },
    "syncReady": boolean,
    "warnings": ["string"]
  }
}
```
Errors: 409 `GOOGLE_NOT_CONNECTED`; 422 `VALIDATION_ERROR` "not a folder"; 502 `GOOGLE_API_ERROR`.

### `GET /api/jobs/[id]/sheet-tabs` (P5)

Query: `?sheetId=` (optional override; ID or URL; default `job.trackerSheetId`). Returns the spreadsheet's tabs with header sniffing so the UI can populate the three pickers:
```json
{
  "data": {
    "sheetId": "string", "title": "string",
    "tabs": [{ "title": "string", "index": number, "rowCount": number, "headers": ["string"], "looksLike": "responses | master | status | null" }],
    "suggested": { "responsesTabName": "string | null", "masterTabName": "string | null", "statusTabName": "string | null" }
  }
}
```
Uses 1 meta call + 1 batchGet of row 1 of every tab. Errors: 400 `SHEET_NOT_CONFIGURED` (no sheet id), 409 `GOOGLE_NOT_CONNECTED`, 502.

### `POST /api/jobs/[id]/sync` (P5)

```json
{ "dryRun": "boolean (default false)", "aiEnabled": "boolean (default false) — opt in to resume parsing / scoring / feedback-doc AI parsing for this run" }
```
Runs `syncJob(jobId, { dryRun, trigger: "MANUAL", aiEnabled })` synchronously (a 50-row job with nothing new to parse completes in seconds; AI work adds ~5–10 s per new resume) and returns `{ "data": { "syncRunId": "string", "report": SyncReport } }` (shape in `spec/architecture.md` → JSON interfaces). HTTP 200 even when `report.errors` is non-empty; HTTP 500 `INTERNAL_ERROR` with `details.report` (partial) only when the run itself failed (status `FAILED`).

Errors before the run starts: 409 `GOOGLE_NOT_CONNECTED`, 400 `DRIVE_FOLDER_NOT_LINKED`, 400 `SHEET_NOT_CONFIGURED`, 422 `TAB_NOT_FOUND`, 409 `SYNC_IN_PROGRESS`, 502 `GOOGLE_API_ERROR` (initial reads only; later per-row Google failures go to `report.errors`).

> **Assumed:** Cloud Run request timeout is set to 900 s for this deployment; the largest expected job (≈ 50–100 rows) completes well within that even on first sync. The CLI is the fallback for anything larger.

### `GET /api/jobs/[id]/sync-runs` (P5)

Query `?limit=20` (≤ 100). Returns `{ "data": { "items": [{ "id", "dryRun", "trigger", "status", "startedAt", "finishedAt", "summary": { "pulledCreated", "pulledUpdated", "pushed", "conflicts", "archived", "errors": number }, "report": SyncReport }] } }` newest first.

### `GET /api/jobs/[id]/sync-conflicts` (P5)

Query: `?since=ISO8601` (default: last 30 days), `?applicationId=`, `?includeReapplied=false`. Returns `{ "data": { "items": [{ "id", "syncRunId", "resolvedAt", "applicationId", "candidateId", "candidateName", "email", "entity", "field", "sheetColumn", "atsValue", "sheetValue", "resolution", "reappliedAt" }] } }` newest first.

---

## Sync Routes (global, P5)

### `POST /api/sync`

```json
{ "dryRun": "boolean (default false)", "jobIds": "string[]? (default: every OPEN, sync-ready job)", "aiEnabled": "boolean (default false) — opt in to AI for every job in this run" }
```
Runs the jobs sequentially. Returns `{ "data": { "runs": SyncReport[], "skippedJobs": [{ "jobId", "title", "reason": "NOT_SYNC_READY | SYNC_IN_PROGRESS | NOT_OPEN" }] } }`. A failed job does not stop the others (its report has `status: FAILED` in `runs[]` via `errors[]`). Errors before starting: 409 `GOOGLE_NOT_CONNECTED`.

### `GET /api/sync-runs/[id]`

Returns `{ "data": { "run": SyncRun (report parsed), "job": { "id", "title" }, "conflicts": SyncConflict[] } }`.

### `POST /api/sync-conflicts/[id]/reapply`

No body. Writes `atsValue` back into the ATS field named by `entity`/`field` (using the same `cellToPatch` transform the pull uses), sets `reappliedAt`, and returns `{ "data": { "conflict": SyncConflict, "willPushAtNextSync": true } }`. 409 `CONFLICT` if already re-applied; 404 if the application was archived or deleted.

---

## Candidate Routes

### `GET /api/candidates` (changed P4/P5)

Filters: `?jobId=`, `?stage=` (validated against the 9 stages), `?priority=LOW|MEDIUM|HIGH`, `?search=` (name or email), `?includeArchived=`. Pagination `?page&pageSize`. Response `{ "data": { "candidates": [...], "total", "page", "pageSize" } }`; each candidate includes `priority`, `nextFollowUpDate`, `profile: { currentTitle, totalExperienceYears, experienceLevel }`, `applications: [{ id, stage, jobId, hiringDecision, archivedAt, job: { title } }]`.

### `POST /api/candidates` (multipart/form-data) (changed P4/P5)

Fields: `resume` (File, required), `coverLetter` (File, optional), `jobId`, `firstName`, `lastName`, `email`, `phone?`, `linkedinUrl?`, `githubUrl?`, `location?`.

Behaviour delta: email normalised; storage via the configured adapter (Drive filename `"<First> <Last> - Resume.<ext>"`, replacing the candidate's existing Drive file); stage `NEW`; **no email unless `OrgSettings.autoSendScreeningOnCreate`**; an archived application for the same pair is unarchived instead of 409.

Errors: 400 `FILE_TOO_LARGE`, 400 `UNSUPPORTED_FILE_TYPE`, 400 `DRIVE_FOLDER_NOT_LINKED` (STORAGE_TYPE=drive and job has no `resumesFolderId`), 409 `GOOGLE_NOT_CONNECTED` (STORAGE_TYPE=drive), 404 job, 409 `CONFLICT`, 502 `GOOGLE_API_ERROR`.

Success (201): `{ "data": { "application": Application(with candidate+profile, score, stageHistory), "warnings": ["string"], "screeningEmail": { "status": "SENT | FAILED | SKIPPED" }, "sheet": { "status": "NOT_YET_PUSHED" } } }`.

### `POST /api/candidates/import` (multipart/form-data) (changed P4)

CSV header: `firstName,lastName,email,phone,linkedinUrl,githubUrl,location` (first three required). Same email/no-email rules as single ingest. Returns `{ "data": { "created", "skipped", "errors": ["Row N: ..."] } }`.

### `GET /api/candidates/[id]` (changed P4/P5)

Returns Candidate (all person fields) with `profile` (all fields, JSON parsed), `applications` (each with `job`, `score`, `stageHistory`, `emailLogs`, `formResponse`, `feedbacks`, `archivedAt`, `sync: { lastSyncAt (job), snapshotAt, masterRowIndex }`), and `driveLinks: { resume: string | null, coverLetter: string | null }` (webViewLinks built from the file IDs, no API call).

### `PUT /api/candidates/[id]` (changed P4)

```json
{
  "firstName": "string?", "lastName": "string?", "phone": "string? | null",
  "linkedinUrl": "string? | null (URL)", "githubUrl": "string? | null (URL)", "location": "string? | null",
  "priority": "LOW | MEDIUM | HIGH | null?", "nextFollowUpDate": "ISO8601 date | null?", "recruiterNotes": "string? | null"
}
```
(`email` is not editable — it is the identity key and the sheet row key.) Changes reach the master tab at the next sync.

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
Returns the parsed profile. Does not re-score.

### `DELETE /api/candidates/[id]` (changed P5)

Hard deletes Candidate (cascades, including snapshots and conflicts). Calls `deleteFile` for both storage keys — for Drive keys this **trashes** the Drive file. The sheet rows are **not** touched; the response says so: `{ "data": { "deleted": true, "sheetRowsRetained": number } }`. (The next sync re-creates the candidate from any remaining row; to remove someone for good, delete the row in the sheet and sync — the ATS then archives.)

### `POST /api/candidates/[id]/resume` (multipart) (changed P4/P5)

Field `resume`. Replaces `rawResumeText` and the stored file (Drive: overwrites the candidate's existing file in the job folder of the most recent non-archived application; `DRIVE_FOLDER_NOT_LINKED` if none linked). Re-runs `parseResume` (honouring `adminEditedFields`) and re-scores all this candidate's applications (`includeFormAnswers` = whether each has a FormResponse). Returns updated profile. The new `Resume Link` is pushed at the next sync.

### `POST /api/candidates/[id]/reparse` (P4)

```json
{ "force": "boolean (default false)", "jobId": "string? (job title used as parse context; default: most recent application's job)" }
```
Re-runs AI parse from stored `rawResumeText` (422 `MISSING_RESUME_TEXT` if null). `force: true` clears `adminEditedFields` first. Then re-scores all applications. Returns `{ "data": { "profile": CandidateProfile, "rescored": number } }`.

---

## Application Routes

### `GET /api/applications` (changed P4/P5)

Query: `?jobId=`, `?stage=` (validated against the 9 stages), `?hiringDecision=`, `?includeArchived=`, `?page=1&pageSize=50`. Items: `{ id, stage, hiringDecision, appliedAt, screeningSentAt, formFilledAt, interviewAt, archivedAt, candidate: { id, firstName, lastName, email, priority }, job: { id, title }, score: { total } | null, feedbackSummary: { count, averageRating } }`.

### `GET /api/applications/[id]` (changed P4/P5)

Returns Application (all fields) with: `candidate` (+ parsed `profile`), `job` (+ `scoringCriteria`, process + Drive fields, `lastSyncAt`), `score`, `stageHistory` (asc), `emailLogs` (desc), `formResponse` (parsed `answers`) or null, `feedbacks` (parsed `criteriaScores`, asc by submittedAt), `feedbackSummary`, `wasInterviewed: boolean`, `driveLinks: { resume, coverLetter, submissionDoc, feedbackDoc, sheetRow }` (each `string | null`; `sheetRow` is a `#gid=<sheetId>&range=A<row>` link to the master row), and `sync: { lastSyncAt, snapshotAt, masterRowIndex, statusRowIndex, pendingPush: boolean, recentConflicts: SyncConflict[] (last 10) }`. `pendingPush` = the application has no snapshot, or `updatedAt`/candidate `updatedAt`/profile `updatedAt`/score `scoredAt` is newer than `snapshot.syncedAt`.

### `PUT /api/applications/[id]` (changed P4)

```json
{
  "manualNotes": "string? | null",
  "appliedAt": "ISO8601?", "screeningSentAt": "ISO8601? | null", "formFilledAt": "ISO8601? | null", "interviewAt": "ISO8601? | null"
}
```
Timestamps are editable freely. `manualScore` is gone (422 if sent).

### `PUT /api/applications/[id]/stage` (changed P4)

```json
{ "stage": "PipelineStage", "note": "string?", "interviewAt": "ISO8601? (used when stage = INTERVIEW_SCHEDULED)" }
```
Validates the Phase 4 matrix, applies timestamps, creates StageHistory. `→ SHORTLISTED` triggers the SHORTLIST email (non-blocking; failure recorded as EmailLog FAILED, response still 200 with `"email": { "status": "FAILED", "error": "..." }`). `→ INTERVIEW_SCHEDULED` with neither `body.interviewAt` nor existing `interviewAt` → 422 `VALIDATION_ERROR` "interviewAt required". 409 `CONFLICT` "Application is archived" when archived.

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

Errors: 400 `SMTP_NOT_CONFIGURED`; 400 `FORM_URL_NOT_CONFIGURED` (SCREENING/FORM_REMINDER); 400 `CALENDLY_NOT_CONFIGURED` (SHORTLIST); 400 `INTERVIEW_NOT_SCHEDULED` (INTERVIEW_REMINDER with null `interviewAt`); 400 `STAGE_NOT_ELIGIBLE` (with `details.currentStage`); 400 `TERMINAL_STAGE` for HIRED; 409 archived; 404.

On SMTP failure: HTTP 200 `{ "data": { "ok": false, "emailLogId", "resolvedType", "error": "SMTP message" } }` with EmailLog FAILED; **no stage change**. On success: `{ "data": { "ok": true, "emailLogId", "resolvedType": "EmailType", "stage": "PipelineStage" } }`.

### `POST /api/email/send` (changed P4 — alias)

Body `{ "applicationId": "string", "type": "<same union as above>" }`. Identical behaviour to `POST /api/applications/[id]/emails`.

### `GET /api/applications/[id]/feedback` (P4)

```json
{
  "data": {
    "items": [{ "id", "interviewerName", "rating", "criteriaScores": CriteriaScores, "notes", "source", "submittedAt", "updatedAt" }],
    "summary": { "count": number, "averageRating": "number | null", "recommendCount": number,
                 "perCriteriaAverage": { "communication"?: number, "...": number } },
    "hiringDecision": "PENDING | HIRE | REJECT | HOLD", "hiringDecisionNotes": "string | null", "decidedAt": "ISO8601 | null",
    "feedbackDocId": "string | null", "feedbackDocSyncedAt": "ISO8601 | null", "feedbackDocParsedModifiedTime": "ISO8601 | null"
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

### `PUT /api/applications/[id]/feedback/[fid]` · `DELETE /api/applications/[id]/feedback/[fid]` (P4)

Same fields, all optional / returns `{ "data": { "deleted": true, "summary": ... } }`. 404 if `fid` not on this application.

### `PUT /api/applications/[id]/decision` (P4)

```json
{ "hiringDecision": "PENDING | HIRE | REJECT | HOLD", "hiringDecisionNotes": "string? | null", "applyStage": "boolean (default true)" }
```
See `spec/data.md` → Lifecycle: Hiring decision. Response: `{ "data": { "application": Application, "stageChanged": boolean, "stageError": "string | null" } }`.

### `POST /api/applications/[id]/submission-doc` (P5)

No body. Creates the `"<First Last>"` doc in `Candidate Submissions/`. Returns 201 `{ "data": { "docId": "string", "webViewLink": "string" } }`. Errors: 409 `GOOGLE_NOT_CONNECTED`, 400 `DRIVE_FOLDER_NOT_LINKED`, 409 `CONFLICT` (`details: { docId, webViewLink }`), 502 `GOOGLE_API_ERROR`.

### `POST /api/applications/[id]/feedback-doc` (P5)

No body. Runs `mirrorFeedbackDoc` synchronously ("Write feedback doc now"). Returns `{ "data": { "docId", "webViewLink", "feedbackDocSyncedAt" } }`. Same error set as above (no 409 — it always overwrites).

### `POST /api/applications/[id]/archive` (P5)

```json
{ "archived": "boolean" }
```
Sets/clears `archivedAt` (`archivedReason = MANUAL`). Unarchiving an application that has no sheet row makes the next sync append one. Returns the Application.

---

## Email Template Routes

### `GET /api/email-templates` (changed P4)

Returns all six templates ordered by the `EMAIL_TYPES` constant order; auto-seeds any missing type from `default-templates.ts`.
```json
{ "data": [{ "id", "type": "EmailType", "name", "subject", "body": "HTML", "variables": [{ "name": "candidate_name", "required": boolean }], "updatedAt" }] }
```

### `GET /api/email-templates/[id]` · `PUT /api/email-templates/[id]`

`PUT` body `{ "name"?, "subject"?, "body"? }`. 422 if a required variable for that type is missing from `subject + body` (SCREENING/FORM_REMINDER need `{{form_link}}`, SHORTLIST needs `{{calendly_link}}`, INTERVIEW_REMINDER needs `{{interview_datetime}}`).

### `POST /api/email-templates/preview` (P4)

```json
{ "type": "EmailType", "applicationId": "string?", "subject": "string?", "body": "string?" }
```
Renders the stored template (or the supplied unsaved `subject`/`body`) with real variables for the application, or sample values when `applicationId` is omitted. Returns `{ "data": { "subject", "html", "missingVariables": ["calendly_link"] } }`.

---

## Internal Routes (X-Internal-Secret)

### `POST /api/internal/parse`

`{ "candidateId": "string", "jobTitle": "string?", "force": "boolean?" }`. Reads `rawResumeText`; writes CandidateProfile honouring `adminEditedFields` (cleared first when `force`). Returns `{ "data": { "profile": CandidateProfile } }`. Errors: 422 `MISSING_RESUME_TEXT`; 500 `AI_PARSE_FAILED` (`details.rawLlmOutput` truncated to 2,000 chars).

### `POST /api/internal/score`

`{ "applicationId": "string", "includeFormAnswers": "boolean (default: true if a FormResponse exists)" }`. Returns `{ "data": { "score": ApplicationScore } }`. Errors: 422 `PROFILE_MISSING`; 500 `AI_SCORE_FAILED`.

### `POST /api/internal/sync` (P5, optional scheduler)

Body optional: `{ "jobIds": "string[]?", "dryRun": "boolean?", "aiEnabled": "boolean (default false)" }`. Same as `POST /api/sync` with `trigger = "SCHEDULED"`; `aiEnabled` defaults to `false` here too — the scheduler does not spend on AI unless the body explicitly sets it. Returns the same shape. HTTP 200 even when individual jobs fail; 409 `GOOGLE_NOT_CONNECTED` when there is no connection (the scheduler's failure alert is then the signal to reconnect).

Cloud Scheduler job definition (documented in README, **optional — not created by default**): HTTP POST, URI `https://hiring.smalltech.in/api/internal/sync`, header `X-Internal-Secret: <INTERNAL_SECRET>`, body `{}`, suggested schedule `0 */2 * * *`.

---

## Removed

**Phase 4** (deleted, not stubbed; requests 404 like any unknown route): `GET|POST /api/jobs/[id]/form`, `PUT|DELETE /api/forms/[id]`, `GET|POST /api/forms/[id]/questions`, `PUT|DELETE /api/forms/[id]/questions/[qid]`, `GET|POST /api/submit/[token]`; pages `/apply/[token]`, `/jobs/[id]/form`; files `src/app/api/jobs/[id]/form/`, `src/app/api/forms/`, `src/app/api/submit/`, `src/app/apply/`, `src/app/(admin)/jobs/[id]/form/`, `src/components/forms/`, `tests/integration/api/forms.test.ts`, `tests/integration/api/submit.test.ts`; `EmailType` value `APPLICATION_RECEIVED` (migrated to `SCREENING` in EmailLog).

**Earlier Phase 5 draft** (never built; must not appear): `POST /api/jobs/[id]/import-from-drive`, `GET /api/jobs/[id]/import-runs`, `POST /api/jobs/[id]/sync-form-responses`, `POST /api/internal/sync-form-responses`, page `/jobs/[id]/import`, CLI `import:drive`, `credentialSource`/service-account fields in `GET /api/google/status`.

---

## CLI (Phase 5)

### `pnpm sync:drive --job <jobId> | --all [--dry-run] [--json]`

`scripts/sync-drive.ts` (run with `tsx`, loads `.env`). Calls `syncJob` / `syncAll` directly with `trigger: "CLI"` (no HTTP, no session) and prints one human-readable summary line per job (`AI Engineer: created 0, updated 3, pushed 5, conflicts 1, archived 0, errors 0 (7 API calls, 12.3 s)`) or the full `SyncReport` JSON with `--json`. Exit code 1 if any run `FAILED` or `--strict` is passed and any `errors[]` exist, else 0. Logs go to stderr via pino. Requires the Google connection to exist in the DB (the CLI cannot connect; it reports `GOOGLE_NOT_CONNECTED` and exits 2).
