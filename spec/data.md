# Data Model: Zer0-ATS

The canonical Prisma schema is in `spec/architecture.md` → `## Prisma Schema` (Phase 4+5 schema, replaces Phases 1–3 in full; migration notes there). This file documents entity semantics, relationships, lifecycle, and constraints that are not obvious from field types alone.

## Entities and Relationships

```
OrgSettings (singleton)

Job ──< Application >── Candidate
  │                          │
  ├─── ScoringCriteria (0..1)└─── CandidateProfile (0..1)
  └──< ImportRun

Application ──< StageHistory
Application ──< EmailLog
Application ──< InterviewFeedback
Application ── FormResponse (0..1)
Application ── ApplicationScore (0..1)

External (Google, Phase 5 — referenced by ID only, never copied into the DB except extracted text):
  OrgSettings.hiringRootFolderId ── Drive folder "Hiring/"
  Job.driveFolderId ─────────────── Drive folder "<Role>/"
    Job.resumesFolderId ─────────── "Candidate Resumes/"     ──< Candidate.resumeDriveFileId
    Job.submissionsFolderId ─────── "Candidate Submissions/" ──< Application.submissionDocId
    Job.feedbacksFolderId ───────── "Candidate Feedbacks/"   ──< Application.feedbackDocId
    Job.jdDocId ─────────────────── "JD - <Role>" doc
  Job.responsesSheetId / responsesTabName ── tracker spreadsheet, "Form Responses" tab (read-only)
```

Removed in Phase 4: `ScreeningForm`, `FormQuestion`, `Application.formToken`, `Application.manualScore`, `EmailType.APPLICATION_RECEIVED`.

## Entity Semantics

### OrgSettings

Exactly one row; `id = "singleton"`. Upsert via `prisma.orgSettings.upsert({ where: { id: "singleton" } })`. SMTP password is stored plaintext in the DB row; never logged or returned in API responses — redacted to `"••••"` in `GET /api/settings`.

- `calendlyUrl` — org default; `Job.calendlyUrl` wins when set.
- `autoSendScreeningOnCreate` (default `false`) — when true, every candidate creation (upload or CSV row) immediately sends the SCREENING email and moves the application `NEW → SCREENING_SENT`. Default behaviour is **no email on creation**; screening emails are sent in batches from the job page.
- `timezone` — IANA name; used to format `{{interview_datetime}}` and dates written into mirrored Google Docs. Default `Asia/Kolkata`.
- `hiringRootFolderId` — Drive folder ID of `Hiring/`. > **Assumed:** seeded empty; the admin pastes `1c_lZaHfevBdFPsLjtoHD1UpgmMWZr_-H` in Settings → Google.

### Job

Represents a hiring role and mirrors one subfolder of `Hiring/`. `description` is passed verbatim to the AI relevance scoring prompt. `status = ARCHIVED` hides the job from default listings but retains data.

Process fields (Phase 4):
- `screeningFormUrl` — the public Google Form link (e.g. `https://forms.gle/84Mr3xBvKEWKJ1xe8`). Rendered as `{{form_link}}`. Sending SCREENING or FORM_REMINDER when null fails with `FORM_URL_NOT_CONFIGURED`.
- `calendlyUrl` — per-job panel-interview link (e.g. `https://calendly.com/d/dz6v-h5t-y8b/ai-engineer-panel-interview`). Rendered as `{{calendly_link}}`, falling back to `OrgSettings.calendlyUrl`; both null → `CALENDLY_NOT_CONFIGURED`.
- `assignmentText` — the MVP-assignment paragraph inserted into every submission doc.

Drive fields (Phase 5): `driveFolderId`, `resumesFolderId`, `submissionsFolderId`, `feedbacksFolderId`, `jdDocId`, `responsesSheetId`, `responsesTabName`, `lastFormSyncAt`. A job is "Drive-linked" when `driveFolderId` and all three subfolder IDs are non-null. The subfolder names are fixed constants in `src/lib/google/link-job-folder.ts`: `Candidate Resumes`, `Candidate Submissions`, `Candidate Feedbacks`; the JD doc is discovered by title prefix `JD - ` (Google Doc mime); the tracker sheet by mime `application/vnd.google-apps.spreadsheet` — if exactly one spreadsheet exists in the role folder it becomes `responsesSheetId` and the first tab whose title starts with `Form Responses` becomes `responsesTabName`.

### Candidate

Represents a unique person identified by `email` (**always lower-cased and trimmed**). The same person can apply for multiple jobs; each job application is a separate `Application` row.

- `resumeUrl` / `coverLetterUrl` — storage keys (see architecture → storage adapter). When the key is a Drive key (`drive:<id>`), `resumeDriveFileId` / `coverLetterDriveFileId` hold the bare file ID for "Open in Drive" links. The Drive import sets `resumeDriveFileId` from the sheet's `Resume Link` and sets `resumeUrl = "drive:<id>"` — the file is not copied.
- `rawResumeText` — extracted plain text; re-uploading replaces it.
- Person-level recruiter fields (Phase 4, admin-owned, never touched by AI): `githubUrl`, `priority`, `nextFollowUpDate`, `recruiterNotes`.

> **Assumed:** the tracker's "Recruiter Notes" column maps to `Candidate.recruiterNotes` (person-level) while `Application.manualNotes` remains the per-application working notes shown on the application page; the two are labelled "Recruiter notes (candidate)" and "Notes (this application)" in the UI.

### CandidateProfile

Created after AI resume parsing or by the Drive import. **Updated, not replaced** from Phase 4: every field the admin edits via `PUT /api/candidates/[id]/profile`, or that the Drive import populates from the master tab, is recorded in `adminEditedFields` (JSON `string[]` of column names). `parseResume()` writes only fields **not** in that list. `POST /api/candidates/[id]/reparse` accepts `{ force: true }` to clear `adminEditedFields` first.

Field groups:
- Core (Phase 1): `skills`, `totalExperienceYears`, `experienceEntries`, `educationEntries`, `educationLevel`, `currentTitle`, `summary`.
- Tracker columns (Phase 4): `currentEmployer`, `relevantExperienceYears`, `experienceLevel`, `degree`, `fieldOfStudy`, `institution`, `graduationYear`, `cgpa`, `programmingLanguages[]`, `frameworksTools[]`, `certifications[]`, `notableProjects[]`.

`relevantExperienceYears` is role-relative; the parser receives the triggering job's title as context (see `spec/agent.md`). When a candidate has applications to several jobs, the value reflects the most recent parse and the admin may override it.

Master-tab column → field mapping (Drive import, `src/lib/google/import/master-tab.ts`; header match is case-insensitive, trimmed):

| Sheet column | Target | Transform |
|---|---|---|
| `Date` | `Application.appliedAt` | parse `dd/MM/yyyy`, `yyyy-MM-dd`, or `M/d/yyyy`; fallback: row order + today |
| `Candidate Name` | `Candidate.firstName` / `lastName` | first token / remaining tokens; single token → `lastName = ""` |
| `Email Address` | `Candidate.email` | `normaliseEmail`; row skipped if invalid |
| `Phone Number` | `Candidate.phone` | trim |
| `Resume Link` | `Candidate.resumeDriveFileId`, `resumeUrl` | `extractFileId`; unresolvable → `errors[]` |
| `Current Location` | `Candidate.location` | |
| `Status` | (ignored; the Status tracker tab is authoritative) | |
| `LinkedIn URL` | `Candidate.linkedinUrl` | |
| `GitHub / Portfolio URL` | `Candidate.githubUrl` | |
| `Current Employer` | `profile.currentEmployer` | |
| `Current Job Title` | `profile.currentTitle` | |
| `Total Experience (Years)` | `profile.totalExperienceYears` | parseFloat; blank → 0 |
| `Relevant AI/ML Experience (Years)` | `profile.relevantExperienceYears` | parseFloat; header matched by prefix `Relevant` |
| `Experience Level (Fresher/Entry-level/…)` | `profile.experienceLevel` | map: fresher→FRESHER, entry→ENTRY_LEVEL, mid→MID_LEVEL, senior→SENIOR, lead/principal→LEAD; else null |
| `Position` | (must equal job title; mismatch → `errors[]`, row still imported) | |
| `Highest Degree` | `profile.degree` + `educationLevel` | level: contains "phd/doctor"→PHD, "master/m.tech/msc/mba/me "→MASTER, "bachelor/b.tech/be /bsc/bca"→BACHELOR, "diploma/associate"→ASSOCIATE, else NONE |
| `Field of Study` | `profile.fieldOfStudy` | |
| `College / University` | `profile.institution` | |
| `Graduation Year` | `profile.graduationYear` | parseInt 1950–2100 |
| `CGPA / Percentage` | `profile.cgpa` | trim |
| `Programming Languages` | `profile.programmingLanguages` | split on `,` / `;` / `|`, trim, dedupe |
| `Recruiter Notes` | `Candidate.recruiterNotes` | |
| `AI/ML Frameworks & Tools` | `profile.frameworksTools` | split as above |
| `Key Technical Skills` | `profile.skills` | split as above |
| `Certifications` | `profile.certifications` | split as above |
| `Notable Projects` | `profile.notableProjects` | split on newline / `;` → `{ name: line, description: null, url: null }` |
| `Next Follow-up Date` | `Candidate.nextFollowUpDate` | date parse as above |
| `Priority` | `Candidate.priority` | high/medium/low → enum; else null |

Every profile field populated from the sheet is added to `adminEditedFields`. If a row has none of the profile columns filled and a resume exists, the import runs AI parse instead.

### Application

Join entity between a `Candidate` and a `Job`. Unique on `(candidateId, jobId)`. Owns the candidate's pipeline stage for that role, process timestamps, hiring decision, working notes, and mirrored-doc IDs.

Timestamps (all editable via `PUT /api/applications/[id]`):
- `appliedAt` — defaults to creation; import sets it from the Status tracker's `Applied Date` (falls back to master `Date`).
- `screeningSentAt` — set on the first successful SCREENING send or first transition to `SCREENING_SENT`.
- `formFilledAt` — set by the form sync / import when a FormResponse is stored, or on transition to `FORM_FILLED`.
- `interviewAt` — date+time; required to send INTERVIEW_REMINDER; set via the stage dialog (→ INTERVIEW_SCHEDULED) or the dates panel.
- `decidedAt` — set when `hiringDecision` leaves `PENDING` or when stage becomes `HIRED`/`REJECTED`.

`hiringDecision` (`PENDING | HIRE | REJECT | HOLD`) is the panel outcome; independent of stage but usually applied to it (see `PUT /api/applications/[id]/decision`). "Was ever interviewed" = `interviewAt != null OR any StageHistory.toStage == "INTERVIEW_SCHEDULED"`; this selects the rejection template.

### ApplicationScore

Computed by the AI scoring pipeline; stored per application. Replaced in full on re-score. `includedFormAnswers = true` when the score was computed after a `FormResponse` existed. All per-criterion scores are `Float 0–100`. `total` is the weighted composite, clamped to `[0, 100]`.

### StageHistory

Append-only audit log. One row per stage transition. `fromStage` is null for the initial `NEW` entry. Created in the same DB transaction as the stage change. Import writes one row `(null → <imported stage>, "Imported from Drive")` on create; on re-run it writes `(old → new, "Imported from Drive")` only if the stage actually changed.

### ScoringCriteria

Unchanged from Phase 1. One per job; weights sum to 1.0 (±0.001).

### FormResponse

One per application (`applicationId` unique). `answers` is `FormAnswer[]` = `{ question, answer }[]` in sheet column order, **excluding** the `Timestamp` and `Email address` columns (those go to `submittedAt` / `respondentEmail`). `source` = `GOOGLE_FORM` (sync) or `IMPORT` (one-time import). On sync, a newer sheet row (`Timestamp` greater than stored `submittedAt`) replaces the answers; older/equal rows are ignored (`unchanged`).

Matching rule (sync and import): `normaliseEmail(row["Email address"])` equals `Candidate.email` for an application of this job. Rows with no application are reported as `unmatched` and never create candidates. > **Assumed:** the email column header is one of `Email address`, `Email Address`, `Email` (first match wins).

### InterviewFeedback

One row per (application, interviewer). `rating` 1–4 with fixed labels: 1 Strongly Don't Recommend, 2 Don't Recommend, 3 Recommend, 4 Strongly Recommend. `criteriaScores` is a `CriteriaScores` object — all keys optional, integers 0–10. `notes` required (min 1 char after trim). `source = DRIVE_IMPORT` rows come from LLM-parsed Feedback docs and are editable like any other. Interviewer names are free text; the UI offers the distinct names already used across the DB as suggestions (initially seeded suggestions: Sai, Vivek, Gunjan — a UI constant, not a table).

Aggregate (computed in `src/lib/pipeline/feedback-aggregate.ts`, never stored): `averageRating` (mean of `rating`, 2 decimals), `count`, `perCriteriaAverage` (mean over feedbacks that have that key), `recommendCount` (rating ≥ 3).

Every create/update/delete triggers `mirrorFeedbackDoc(applicationId)` (Phase 5, fire-and-forget) when the job has `feedbacksFolderId`.

### EmailTemplate

Six rows, one per `EmailType`, created by `prisma/seed.ts` and auto-seeded (per missing type) by `GET /api/email-templates`. Templates use `{{variable}}` placeholders replaced at send time. Variables available to every template: `{{candidate_name}}`, `{{first_name}}`, `{{role_title}}`, `{{org_name}}`, `{{form_link}}`, `{{calendly_link}}`, `{{interview_datetime}}` (formatted `EEE, d MMM yyyy 'at' h:mm a zzz` in `OrgSettings.timezone`; empty when `interviewAt` is null).

Seed content (`src/lib/email/default-templates.ts`) — subjects and bodies follow the org's "Email Templates & Forms" doc; the sign-off on every body is:

```html
<p>Best Regards,<br/>{{org_name}}<br/><a href="https://smalltech.in/">https://smalltech.in/</a><br/><em>replicable success</em></p>
```

| type | name | subject | body (HTML paragraphs, before the sign-off) |
|---|---|---|---|
| `SCREENING` | Screening email | `Next Step in Your Application – {{role_title}}` | Hi {{first_name}}, / Thank you for applying for the {{role_title}} role at {{org_name}}. As the next step, please fill out this short screening form: `<a href="{{form_link}}">{{form_link}}</a>` / It should not take more than a few minutes. Shortlisted candidates will receive a link to schedule their interview. |
| `SHORTLIST` | Shortlisting email | `You're Shortlisted – {{role_title}} Interview at {{org_name}}` | Hi {{first_name}}, / We're pleased to let you know that you have been shortlisted for the {{role_title}} role. Please pick a slot for your panel interview here: `<a href="{{calendly_link}}">{{calendly_link}}</a>` / The interview is about 90 minutes and includes a hands-on session. Looking forward to speaking with you. |
| `REJECTION_PRE_INTERVIEW` | Rejection (pre-interview) | `Update on Your Application – {{role_title}}` | Hi {{first_name}}, / Thank you for your interest in the {{role_title}} role at {{org_name}}. After reviewing your application, we have decided not to move forward at this time. / We'd be happy to keep your profile in our talent pipeline and reach out when a suitable role opens up. We wish you the best in your search. |
| `FORM_REMINDER` | Screening form reminder | `Reminder: Screening Form – {{role_title}}` | Hi {{first_name}}, / A quick reminder to complete the screening form for the {{role_title}} role: `<a href="{{form_link}}">{{form_link}}</a>` / It is short and should not take more than 2 minutes. We can only consider applications once the form is filled. |
| `INTERVIEW_REMINDER` | Interview slot reminder | `Reminder: Your {{role_title}} Interview – {{interview_datetime}}` | Hi {{first_name}}, / This is a reminder of your panel interview for the {{role_title}} role scheduled for {{interview_datetime}}. Please keep your development environment ready — the session includes building a small MVP live. / If you need to reschedule, use your Calendly confirmation email. |
| `REJECTION_POST_INTERVIEW` | Rejection (post-interview) | `Update on Your Application – {{role_title}}` | Hi {{first_name}}, / Thank you for taking the time to interview with us for the {{role_title}} role. We really appreciated the effort you put into the session. / After careful consideration, we have decided not to proceed further at this time. We'd be glad to keep your profile in our talent pipeline for future opportunities. |

> **Assumed:** exact wording is editable by the admin; the seed is a faithful paraphrase of the org doc with placeholders, not a character-exact copy.

### EmailLog

Append-only; one row per send attempt. `status` is `SENT` or `FAILED` (`PENDING` only transiently). Multiple `FAILED` rows for the same application and type are allowed. Bulk sends create one row per application.

### ImportRun

One row per `POST /api/jobs/[id]/import-from-drive` or CLI run. `report` is the `ImportReport` JSON, written progressively (updated every 10 rows) so the UI can poll `GET /api/jobs/[id]/import-runs`. Only one `RUNNING` run per job at a time (`IMPORT_IN_PROGRESS` 409 otherwise; a run older than 30 minutes still `RUNNING` is treated as `FAILED`).

## Lifecycle: Candidate Ingestion (Phase 4/5 revision)

```
POST /api/candidates (multipart)
  → validate input (Zod); email = normaliseEmail(email)
  → find or create Candidate
  → 409 if Application(candidate, job) exists
  → saveFile(resume, { filename: "<First> <Last> - Resume.<ext>", mimeType, driveFolderId: job.resumesFolderId })
      local → key "resumes/…"; drive → key "drive:<id>" + resumeDriveFileId   [400 DRIVE_FOLDER_NOT_LINKED if drive and folder null]
  → extractText(resume)                       → rawResumeText (warning on failure)
  → prisma.application.create(stage=NEW, appliedAt=now, StageHistory(null→NEW))
  → if rawResumeText: parseResume(candidateId, { jobTitle }) → CandidateProfile (respecting adminEditedFields)
                      scoreApplication(applicationId, includeFormAnswers=false)
  → if OrgSettings.autoSendScreeningOnCreate: sendActionEmail(applicationId, "SCREENING")   (NEW→SCREENING_SENT, screeningSentAt)
  → return Application with Candidate + score
```

CSV import follows the same rules per row (no email unless the toggle is on). CSV columns: `firstName,lastName,email,phone,linkedinUrl,githubUrl,location` (last two optional, Phase 4).

## Lifecycle: Screening email (single or bulk)

```
sendActionEmail(applicationId, "SCREENING")           (src/lib/email/actions.ts)
  → job.screeningFormUrl null → throw FORM_URL_NOT_CONFIGURED
  → stage must be NEW or SCREENING_SENT (re-send allowed) else STAGE_NOT_ELIGIBLE
  → sendEmail(applicationId, "SCREENING")  → EmailLog
  → if EmailLog.status == SENT:
        if stage == NEW: applyTransition(NEW → SCREENING_SENT, note "Screening email sent")
        if screeningSentAt == null: set screeningSentAt = now
  → return { emailLogId, status, stage }
```

Bulk (`POST /api/jobs/[id]/emails/bulk`): iterates sequentially over the selected applications (default: all in stage NEW for SCREENING; all in SCREENING_SENT for FORM_REMINDER), collecting `{ sent, failed[], skipped[] }`; one failure does not stop the batch.

## Lifecycle: Google Form response sync (Phase 5)

```
syncFormResponses(jobId)                              (src/lib/google/sync-form-responses.ts)
  → job.responsesSheetId / responsesTabName null → throw SHEET_NOT_CONFIGURED
  → { headers, rows } = sheets.readTab(sheetId, tab)
  → for each row (index i, 1-based data row):
       email = normaliseEmail(col(row, "Email address", "Email Address", "Email"));  blank → skip
       app   = Application where jobId && candidate.email == email;                  none → unmatched
       ts    = parse(row["Timestamp"]) (Google Sheets locale "d/M/yyyy H:mm:ss" or ISO; invalid → now)
       answers = headers.filter(h ∉ {Timestamp, email header}).map(h => ({ question: h, answer: row[h] ?? "" }))
       existing = FormResponse(applicationId)
       if existing && existing.submittedAt >= ts → unchanged
       else upsert FormResponse { source: GOOGLE_FORM, answers, respondentEmail, sheetRowIndex: i, submittedAt: ts }
            if app.formFilledAt == null: set formFilledAt = ts
            if app.stage == SCREENING_SENT: applyTransition(→ FORM_FILLED, "Form response synced")
            if candidate.profile exists: scoreApplication(app.id, includeFormAnswers=true)   (errors → report.errors, continue)
  → job.lastFormSyncAt = now
  → return FormSyncReport
```

Scheduled: `POST /api/internal/sync-form-responses` runs this for every `OPEN` job with a sheet configured and returns `FormSyncReport[]`.

## Lifecycle: Stage Transition (Phase 4)

```
PUT /api/applications/[id]/stage  { stage, note?, interviewAt? }
  → validateTransition(current, requested)  → 400 INVALID_TRANSITION / TERMINAL_STAGE
  → applyTransition() in one transaction:
      application.stage = requested
      + StageHistory(from, to, note)
      + timestamps: →SCREENING_SENT: screeningSentAt ??= now
                    →FORM_FILLED:    formFilledAt ??= now
                    →INTERVIEW_SCHEDULED: interviewAt = body.interviewAt ?? existing (422 if both null)
                    →HIRED:    decidedAt ??= now; hiringDecision = HIRE   if PENDING
                    →REJECTED: decidedAt ??= now; hiringDecision = REJECT if PENDING
                    →ON_HOLD:  no timestamp or decision change (ON_HOLD is a screening-phase hold, not a panel outcome)
  → if requested == SHORTLISTED: sendActionEmail(id, "SHORTLIST") (non-blocking; failure logged + EmailLog FAILED)
  → return updated Application
```

No email is sent automatically for any other transition. Rejection emails are always explicit ("Send rejection" action), which itself transitions to REJECTED when the send succeeds.

## Lifecycle: Hiring decision

```
PUT /api/applications/[id]/decision  { hiringDecision, hiringDecisionNotes?, applyStage = true }
  → set hiringDecision + notes; decidedAt = now if decision != PENDING (null if PENDING)
  → if applyStage:
        HIRE   → stage HIRED   (if transition allowed from current; else 400 INVALID_TRANSITION, decision still saved)
        REJECT → stage REJECTED (no email)
        HOLD / PENDING → no stage change
  → mirrorFeedbackDoc(id) (Phase 5, fire-and-forget)
```

## Lifecycle: Drive import (Phase 5)

```
importFromDrive(jobId, { dryRun, sheetId?, tabs? })   (src/lib/google/import/index.ts)
  0. job must be Drive-linked (resumesFolderId, submissionsFolderId, feedbacksFolderId) → else DRIVE_FOLDER_NOT_LINKED
     sheetId = opts.sheetId ?? job.responsesSheetId → else SHEET_NOT_CONFIGURED
     tabs = { responses: job.responsesTabName ?? "Form Responses 1", master: "Candidate master", status: "Status tracker" } merged with opts.tabs
     create ImportRun(RUNNING)
  1. master = readTab(sheetId, tabs.master)  → CandidateInput[] (mapping table above); dedupe by email (last row wins)
  2. status = readTab(sheetId, tabs.status)  → by email: { stage, appliedAt, screeningSentAt, interviewAt, formFilled }
        Status → stage map (status-map.ts, case-insensitive, trimmed):
          "New"→NEW, "Screening Sent"→SCREENING_SENT, "Form Filled"→FORM_FILLED, "On Hold"→ON_HOLD,
          "Shortlisted"→SHORTLISTED, "Interview Scheduled"→INTERVIEW_SCHEDULED, "Hired"/"Selected"→HIRED,
          "Rejected"→REJECTED, blank/unknown→NEW (unknown values also go to report.errors)
        "Screening Form Filled" Yes + stage SCREENING_SENT → FORM_FILLED
  3. responses = readTab(sheetId, tabs.responses) → by email (latest Timestamp wins)
  4. for each master row (upsert, keyed by email):
        Candidate upsert (person fields; existing non-null fields are NOT overwritten unless sheet value non-blank)
        CandidateProfile upsert (mapped fields → adminEditedFields ∪ mapped names)
        Application upsert (jobId): stage (direct write + StageHistory "Imported from Drive"), timestamps
        FormResponse upsert (source IMPORT) if a responses row exists; formFilledAt ??= submittedAt
        Resume: fileId = extractFileId(Resume Link); getFile → if found: resumeDriveFileId, resumeUrl="drive:<id>";
                if rawResumeText null: downloadFile → extractText (Google Doc → exportDocText) → rawResumeText
        AI parse: ONLY if profile has no tracker fields and rawResumeText exists → parseResume(candidateId, { jobTitle })
        AI score: if profile exists and no ApplicationScore → scoreApplication(app.id, includeFormAnswers = FormResponse exists)
        created / updated counters
  5. docs: listChildren(submissionsFolderId, google-doc) and listChildren(feedbacksFolderId, google-doc)
        title → candidate via matchDocTitleToCandidate (names.ts):
          normalise: lower-case, strip " - feedback", strip parentheses, collapse whitespace, remove punctuation
          tokens = split; match if tokens ⊇ {firstToken(candidate.firstName), firstToken(candidate.lastName)} (lastName "" → firstName token only, unique among candidates)
          ambiguous (2+ candidates) or none → unmatchedDocs[]
        submissions: Application.submissionDocId = doc.id
        feedbacks:   Application.feedbackDocId = doc.id; text = exportDocText; parseFeedbackDoc(text) →
                     for each parsed feedback: upsert InterviewFeedback(applicationId, interviewerName) with source DRIVE_IMPORT
                     (existing ATS-sourced rows for the same interviewer are NOT overwritten);
                     parsed hiringDecision applied only if Application.hiringDecision == PENDING
        resumes folder: files not referenced by any resumeDriveFileId → unmatchedDocs (folder "resumes") for the admin to review
  6. dryRun: everything above runs inside a report-only mode — no DB writes, no AI calls (counts reflect what WOULD happen; feedbackRowsParsed = 0 with note)
  7. ImportRun.status = COMPLETED (or FAILED on uncaught error), report stored; return ImportReport
```

Idempotency: re-running with the same sheet produces `updated = N, created = 0`, re-parses no resumes (text already present), re-creates no feedback rows (upsert by interviewer name).

## Lifecycle: Feedback mirroring and submission doc (Phase 5)

```
mirrorFeedbackDoc(applicationId)
  → job.feedbacksFolderId null → skip (log)
  → body = renderFeedbackDocText(application):   (plain text, deterministic)
        "<First Last> — Feedback\nRole: <job.title>\nInterview: <interview_datetime or 'not scheduled'>\n\n"
        per feedback (ordered by submittedAt): "## <interviewerName>\nRating: <n>/4 — <label>\n<criteria lines 'Communication: 7/10' for present keys>\nNotes:\n<notes>\n\n"
        "## Hiring Decision\n<decision> — <notes or '-'>\nUpdated from Zer0-ATS on <timestamp tz>"
  → if application.feedbackDocId: replaceDocBody
     else: existing = findChildByName(feedbacksFolderId, "<First Last> - Feedback", google-doc) → replaceDocBody + store id
           else createDoc(feedbacksFolderId, "<First Last> - Feedback", body) → store feedbackDocId
  → feedbackDocSyncedAt = now

createSubmissionDoc(applicationId)
  → job.submissionsFolderId null → DRIVE_FOLDER_NOT_LINKED
  → if submissionDocId set (or a doc titled "<First Last>" exists in the folder) → 409 CONFLICT { docId, webViewLink }
  → body = "<First Last> — <job.title> Live Assignment\n\n" + (job.assignmentText ?? "") +
           "\n\nCandidate's startup idea (from screening form):\n" + (answer whose question matches /startup|build/i, else "(not provided)") +
           "\n\nAll screening answers:\n" + each "Q: <question>\nA: <answer>\n"
  → createDoc(submissionsFolderId, "<First Last>", body) → submissionDocId; return { docId, webViewLink }
```

## Default Seeds (`prisma/seed.ts`)

1. `OrgSettings` singleton with `id = "singleton"`, `name = "smallTech"`, `autoSendScreeningOnCreate = false`, `timezone = "Asia/Kolkata"`. > **Assumed:** org name "smallTech" (from the email sign-off); editable in Settings.
2. The six `EmailTemplate` rows from `src/lib/email/default-templates.ts` (upsert by `type`; existing rows are not overwritten).
