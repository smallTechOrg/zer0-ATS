# Data Model: Zer0-ATS

The canonical Prisma schema is in `spec/architecture.md` → `## Prisma Schema` (Phase 4+5 schema, replaces Phases 1–3 in full; migration notes there). This file documents entity semantics, relationships, the sheet ↔ ATS field mapping, the merge rules, and the lifecycles.

## Entities and Relationships

```
OrgSettings (singleton; holds the single Google connection)

Job ──< Application >── Candidate
  │          │                │
  ├─ ScoringCriteria (0..1)   └─ CandidateProfile (0..1)
  └──< SyncRun ──< SyncConflict

Application ──< StageHistory
Application ──< EmailLog
Application ──< InterviewFeedback
Application ── FormResponse (0..1)
Application ── ApplicationScore (0..1)
Application ── SyncSnapshot (0..1)      ← "what the sheet row looked like at the last sync"
Application ──< SyncConflict

External (Google — SOURCE OF TRUTH; referenced by ID, mirrored by sync):
  OrgSettings.hiringRootFolderId ── Drive folder "Hiring/"
  Job.driveFolderId ─────────────── Drive folder "<Role>/"
    Job.resumesFolderId ─────────── "Candidate Resumes/"     ──< Candidate.resumeDriveFileId
    Job.submissionsFolderId ─────── "Candidate Submissions/" ──< Application.submissionDocId
    Job.feedbacksFolderId ───────── "Candidate Feedbacks/"   ──< Application.feedbackDocId
    Job.jdDocId ─────────────────── "JD - <Role>" doc
  Job.trackerSheetId ────────────── tracker spreadsheet
    Job.masterTabName ───────────── master tab  (pull + push)   ──< SyncSnapshot.masterRowIndex
    Job.statusTabName ───────────── status tab  (pull + push)   ──< SyncSnapshot.statusRowIndex
    Job.responsesTabName ────────── Form Responses tab (pull only) ──< FormResponse.sheetRowIndex
```

**Authority.** Drive is the source of truth for every field that has a sheet column or a Drive file/doc. The ATS is authoritative only for what Drive has no column for: `ApplicationScore` (mirrored *out* to the `AI Score` columns), `EmailLog`, `InterviewFeedback` rows (mirrored *out* to the feedback doc; parsed *in* from docs the team wrote), `hiringDecision`, `manualNotes`, `ScoringCriteria`, `EmailTemplate`, and the sync tables. When both sides changed the same sheet-backed field since the last sync, the sheet wins (see Merge rules).

Removed in Phase 4: `ScreeningForm`, `FormQuestion`, `Application.formToken`, `Application.manualScore`, `EmailType.APPLICATION_RECEIVED`. Removed relative to the earlier Phase 5 draft: `ImportRun` (→ `SyncRun`), one-time import, form-response-only sync.

Added relative to the built Phase 4 revision: pipeline stage `FEEDBACK_COMPLETED` — sits between `INTERVIEW_SCHEDULED` and the final decision, meaning "interview happened, panel feedback is in, awaiting the hiring decision" (`NEW → SCREENING_SENT → FORM_FILLED → ON_HOLD | SHORTLISTED → INTERVIEW_SCHEDULED → FEEDBACK_COMPLETED → HIRED | REJECTED`, with `ON_HOLD` reachable from several working stages rather than a single linear step — see Merge rules and `src/lib/pipeline/transitions.ts`). It is an optional intermediate stage, not a required gate: `INTERVIEW_SCHEDULED → HIRED`/`REJECTED` remain allowed directly.

## Entity Semantics

### OrgSettings

Exactly one row; `id = "singleton"`. SMTP password stored plaintext, never logged or returned (redacted to `"••••"`).

- `calendlyUrl` — org default; `Job.calendlyUrl` wins when set.
- `autoSendScreeningOnCreate` (default `false`) — when true, every candidate creation (upload or CSV row) immediately sends the SCREENING email and moves `NEW → SCREENING_SENT`. Default: **no email on creation**; screening emails are sent in batches from the job page.
- `timezone` — IANA name; used to format `{{interview_datetime}}`, the dates written to the sheet, and dates in mirrored docs. Default `Asia/Kolkata`.
- Google connection (Phase 5): `googleRefreshToken` and `googleAccessToken` (both AES-256-GCM encrypted, never returned), `googleTokenExpiresAt`, `googleConnectedEmail`, `googleScopes`, `googleConnectedAt`. "Connected" = refresh token present and the last refresh did not fail with `invalid_grant`. Disconnecting clears all six.
- `hiringRootFolderId` — Drive folder ID of `Hiring/`. > **Assumed:** seeded empty; the admin pastes `1c_lZaHfevBdFPsLjtoHD1UpgmMWZr_-H` in Settings → Google Workspace.

### Job

A hiring role; mirrors one subfolder of `Hiring/` and one tracker spreadsheet. `description` is passed verbatim to the AI relevance prompt. `status = ARCHIVED` hides the job but retains data; archived/closed jobs are skipped by "Sync all". When `jdDocId` is set, `description` is **one-way overwritten from Drive on every non-dry sync run** (see Lifecycle: Sync, docs phase) — Drive is the source of truth for the JD; an admin edit made directly to `description` in the ATS (not reflected back into the JD doc) is silently overwritten at the next sync.

Process fields (Phase 4): `screeningFormUrl` (rendered as `{{form_link}}`; SCREENING/FORM_REMINDER fail with `FORM_URL_NOT_CONFIGURED` when null), `calendlyUrl` (per-job, falls back to org; both null → `CALENDLY_NOT_CONFIGURED`), `assignmentText` (inserted into submission docs).

Drive/sheet fields (Phase 5): `driveFolderId`, `resumesFolderId`, `submissionsFolderId`, `feedbacksFolderId`, `jdDocId`, `trackerSheetId`, `masterTabName`, `statusTabName`, `responsesTabName`, `lastSyncAt`, `lastSyncRunId`. A job is **Drive-linked** when `driveFolderId` and the three subfolder IDs are set; it is **sync-ready** when additionally `trackerSheetId`, `masterTabName` and `statusTabName` are set (`responsesTabName` is optional — without it the responses phase is skipped and reported). Subfolder names are fixed constants (`Candidate Resumes`, `Candidate Submissions`, `Candidate Feedbacks`); the JD doc is discovered by title prefix `JD - `; the tracker sheet is the single spreadsheet in the role folder. Tab pre-selection (`detectTabs`): responses = first tab whose title starts with `Form Responses`; master = tab whose header row contains `Recruiter Notes`; status = tab whose header row contains `Screening Form Filled`. The admin confirms or changes master/status in the UI; the sync refuses to run (`SHEET_NOT_CONFIGURED`) until both are set and (`TAB_NOT_FOUND`) if a configured tab no longer exists.

### Candidate

A unique person identified by `email` (**always lower-cased and trimmed** — `normaliseEmail`). The same person can apply for several jobs; each is a separate `Application`, each with its own `SyncSnapshot` against that job's sheet.

- `resumeUrl` / `coverLetterUrl` — storage keys. Drive keys are `drive:<id>`; `resumeDriveFileId` / `coverLetterDriveFileId` hold the bare IDs for "Open in Drive" and for the sheet's `Resume Link` cell (written as the file's `webViewLink`).
- `rawResumeText` — extracted text; filled by upload or by the sync when it downloads a sheet-linked resume.
- Recruiter-owned person fields (Phase 4): `githubUrl`, `priority`, `nextFollowUpDate`, `recruiterNotes` — all sheet-backed (master tab), so they are merged two-way.

> **Assumed:** the tracker's `Recruiter Notes` column maps to `Candidate.recruiterNotes` (person-level) while `Application.manualNotes` is the per-application working notes shown on the application page and never written to the sheet; the UI labels them "Recruiter notes (candidate — synced to sheet)" and "Notes (this application — ATS only)".

Deleting a candidate in the ATS (`DELETE /api/candidates/[id]`) trashes their Drive files but **never deletes sheet rows**; the next sync will re-create the candidate from the row unless the row was removed in the sheet too. The UI warns about this; the recommended action is "Archive" (ATS-side hide) or deleting the row in the sheet.

### CandidateProfile

Created by AI resume parsing, by the sync (from the master tab's profile columns), or by an admin edit. **Updated, not replaced.** Every field the admin edits (`PUT /api/candidates/[id]/profile`) or that the sync pulls from the sheet is recorded in `adminEditedFields` (JSON `string[]`). `parseResume()` writes only fields **not** in that list; `POST /api/candidates/[id]/reparse { force: true }` clears the list first. Rationale: the sheet is the record; an AI re-parse must never silently overwrite what a human typed in the sheet.

Field groups:
- Core (Phase 1): `skills`, `totalExperienceYears`, `experienceEntries`, `educationEntries`, `educationLevel`, `currentTitle`, `summary`.
- Tracker columns (Phase 4): `currentEmployer`, `relevantExperienceYears`, `experienceLevel`, `degree`, `fieldOfStudy`, `institution`, `graduationYear`, `cgpa`, `programmingLanguages[]`, `frameworksTools[]`, `certifications[]`, `notableProjects[]`.

`relevantExperienceYears` is role-relative; the parser receives the job title (see `spec/agent.md`). `experienceEntries`, `educationEntries`, `summary` and `educationLevel` have no sheet column and are ATS-only (AI-produced, admin-editable, never pushed).

### Application

Join entity between a `Candidate` and a `Job`; unique on `(candidateId, jobId)`. Owns the pipeline stage, process timestamps, hiring decision, working notes, mirrored-doc IDs, and archive state.

Timestamps (editable via `PUT /api/applications/[id]`; all sheet-backed on the status tab except `decidedAt`):
- `appliedAt` — defaults to creation; the sync maps the status tab's `Applied Date` (falling back to the master tab's `Date`).
- `screeningSentAt` — set on the first successful SCREENING send / transition to `SCREENING_SENT`; ↔ `Screening Sent Date`.
- `formFilledAt` — set when a FormResponse is stored or on transition to `FORM_FILLED`; drives the `Screening Form Filled` Yes/No cell.
- `interviewAt` — date+time; required to send INTERVIEW_REMINDER; ↔ `Interview Date`.
- `decidedAt` — set when `hiringDecision` leaves `PENDING` or stage becomes `HIRED`/`REJECTED`; ATS-only.

`hiringDecision` (`PENDING | HIRE | REJECT | HOLD`) is ATS-only (the sheet has no column; the resulting stage is what gets pushed). "Was ever interviewed" = `interviewAt != null OR any StageHistory.toStage == "INTERVIEW_SCHEDULED"`; selects the rejection template.

Archive state (Phase 5): `archivedAt` + `archivedReason` (`ROW_DELETED | EMAIL_CHANGED | MANUAL`). Archived applications are excluded from lists, kanban, dashboard counts and bulk actions unless `?includeArchived=true`, are never pushed to the sheet, keep all their data, and can be unarchived manually (which makes the next sync append a fresh row for them). The candidate row itself is not archived (a person can be active in another job).

### ApplicationScore

Computed by the AI scoring pipeline; replaced in full on re-score. ATS-only, **pushed** to the master tab's appended `AI Score` (total, integer 0–100) and `AI Score Breakdown` (`"skills 80 / exp 100 / edu 60 / rel 72"`, integers) columns. Never pulled.

### StageHistory

Append-only. One row per stage change, including sheet-driven ones: the sync writes `(from → to, "Synced from Drive (row N)")`; a first-time pull writes `(null → <stage>, "Synced from Drive (row N)")`. Created in the same transaction as the stage change.

### ScoringCriteria

Unchanged from Phase 1. ATS-only.

### FormResponse

One per application. `answers` is `FormAnswer[]` = `{ question, answer }[]` in sheet column order, excluding `Timestamp` and the email column (→ `submittedAt` / `respondentEmail`). **Pull-only**: the responses tab is never written. On each sync a row whose `Timestamp` is newer than `submittedAt` replaces the answers (and triggers re-score); older/equal rows are `unchanged`. Rows whose email matches no application of this job are reported as `unmatchedFormRows` and never create candidates.

> **Assumed:** the email column header is one of `Email address`, `Email Address`, `Email` (first match wins); the responses tab title defaults to the Google Form's default (`Form Responses 1`).

### InterviewFeedback

One row per (application, interviewer) — unique, case-insensitive on name at the API layer. `rating` 1–4 (labels: 1 Strongly Don't Recommend, 2 Don't Recommend, 3 Recommend, 4 Strongly Recommend); `criteriaScores` integers 0–10, all optional; `notes` required. `source = DRIVE_IMPORT` rows were parsed by the sync from a feedback doc the team wrote; they are editable like any other. Suggested interviewer names in the UI: distinct names already used, seeded with Sai, Vivek, Gunjan (a UI constant).

Aggregate (`src/lib/pipeline/feedback-aggregate.ts`, never stored): `averageRating` (2 decimals), `count`, `perCriteriaAverage`, `recommendCount` (rating ≥ 3).

Every ATS-side create/update/delete (and every decision change) triggers `mirrorFeedbackDoc(applicationId)` fire-and-forget when the job has `feedbacksFolderId`. Feedback docs are two-way: the sync parses docs the team edited (see Lifecycle: Sync, phase docs); docs the ATS wrote carry a marker line and are not re-parsed.

### EmailTemplate

Six rows, one per `EmailType`, seeded by `prisma/seed.ts` and auto-seeded per missing type by `GET /api/email-templates`. Variables available to every template: `{{candidate_name}}`, `{{first_name}}`, `{{role_title}}`, `{{org_name}}`, `{{form_link}}`, `{{calendly_link}}`, `{{interview_datetime}}` (formatted `EEE, d MMM yyyy 'at' h:mm a zzz` in `OrgSettings.timezone`; empty when `interviewAt` is null).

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

Append-only; one row per send attempt (`SENT` / `FAILED`; `PENDING` only transiently). ATS-only; never pushed.

### SyncRun

One row per sync of one job (a global sync or `POST /api/sync` creates one per job, sequentially). `report` is the `SyncReport` JSON, written progressively (after each phase) so the UI can poll `GET /api/jobs/[id]/sync-runs`. Only one `RUNNING` run per job (`SYNC_IN_PROGRESS` 409); a run still `RUNNING` after 30 minutes is treated as `FAILED`. Dry runs are stored too (`dryRun = true`) so their reports can be reviewed, but they never update `Job.lastSyncAt`.

### SyncSnapshot

The merge base. One per application: `values` = JSON `Record<fieldKey, string>` holding the **normalised cell string** of every mapped field (master + status tabs) as of the last successful, non-dry sync; `masterRowIndex` / `statusRowIndex` / `responsesRowIndex` (1-based data-row indexes, header excluded); `masterRowHash` / `statusRowHash` (sha256 of the normalised mapped cells). An application without a snapshot has never been synced (ATS-created and not yet pushed, or brand-new from the sheet before commit). Snapshots are written only at the end of a successful run, in one transaction with `Job.lastSyncAt`.

### SyncConflict

One row per true conflict: both sides changed the same field to different values since the snapshot. `sheetValue` was applied to the ATS; `atsValue` is preserved here. `reappliedAt` is set when the admin clicks "Re-apply ATS value" (the value is written back into the ATS and, being now an ATS-only change relative to the new snapshot, is pushed at the next sync).

## Field ↔ column mapping (`src/lib/google/sync/columns.ts`)

Headers are matched case-insensitively, trimmed, with the listed aliases; a header matched by prefix is noted. Unknown columns are ignored and never written. Direction: **both** = three-way merged; **pull** = sheet → ATS only; **push** = ATS → sheet only; **key** = row identity. `toSheet` is the string the ATS writes and the form both sides are normalised to before comparison; `equals` is the comparison used by the merge (default: trimmed, whitespace-collapsed, case-sensitive string equality).

### Master tab (`Job.masterTabName`)

| # | Sheet column (aliases) | Field key | ATS field | Dir | fromSheet (pull) | toSheet (push) / equals |
|---|---|---|---|---|---|---|
| 1 | `Date` | `master.date` | `Application.appliedAt` (fallback when status tab has no `Applied Date`) | pull | date/datetime parse (below) | — |
| 2 | `Candidate Name` (`Name`) | `master.name` | `Candidate.firstName` + `lastName` | both | first token → firstName, rest → lastName; single token → lastName `""` | `"<First> <Last>"` trimmed; equals: case-insensitive, whitespace-collapsed |
| 3 | `Email Address` (`Email address`, `Email`) | `master.email` | `Candidate.email` | **key** | `normaliseEmail`; invalid → row skipped + error | never written except on row append |
| 4 | `Phone Number` (`Phone`) | `master.phone` | `Candidate.phone` | both | trim; `Not Provided`/`NA`/`-` → null | value or `""`; equals: digits-only comparison |
| 5 | `Resume Link` | `master.resumeLink` | `Candidate.resumeDriveFileId` (+ `resumeUrl = "drive:<id>"`) | both | `extractFileId`; `No Attachment`/blank → null; non-Drive URL → kept as-is, error logged | `webViewLink` of the file; equals: compare extracted file IDs |
| 6 | `Current Location` (`Location`) | `master.location` | `Candidate.location` | both | trim | |
| 7 | `Status` | `master.status` | — (**ignored**; the status tab is authoritative; see status.stage) | ignore | | never written |
| 8 | `LinkedIn URL` (`LinkedIn`) | `master.linkedinUrl` | `Candidate.linkedinUrl` | both | trim | equals: strip scheme/`www.`/trailing `/` |
| 9 | `GitHub / Portfolio URL` (`GitHub`, `Portfolio`) | `master.githubUrl` | `Candidate.githubUrl` | both | trim | as above |
| 10 | `Current Employer` (`Employer`) | `master.currentEmployer` | `profile.currentEmployer` | both | trim | |
| 11 | `Current Job Title` (`Job Title`, `Current Title`) | `master.currentTitle` | `profile.currentTitle` | both | trim | |
| 12 | `Total Experience (Years)` (prefix `Total Experience`) | `master.totalExperienceYears` | `profile.totalExperienceYears` | both | parseFloat; blank → 0 | number, ≤ 1 decimal; equals: numeric ±0.05 |
| 13 | `Relevant AI/ML Experience (Years)` (prefix `Relevant`) | `master.relevantExperienceYears` | `profile.relevantExperienceYears` | both | parseFloat; blank → null | as above |
| 14 | `Experience Level` (prefix `Experience Level`) | `master.experienceLevel` | `profile.experienceLevel` | both | fresher→FRESHER, entry→ENTRY_LEVEL, mid→MID_LEVEL, senior→SENIOR, lead/principal→LEAD; other non-blank → null + error | `Fresher`/`Entry-level`/`Mid-level`/`Senior`/`Lead`; equals: mapped enum |
| 15 | `Position` | `master.position` | — (validated = `Job.title`; mismatch → error, row still synced) | pull | | written as `Job.title` on row append only |
| 16 | `Highest Degree` (`Degree`) | `master.degree` | `profile.degree` + `educationLevel` (derived: phd/doctor→PHD; master/m.tech/msc/mba/me→MASTER; bachelor/b.tech/b.e/bsc/bca/b.com→BACHELOR; diploma/associate→ASSOCIATE; else NONE) | both | trim | `profile.degree` as written |
| 17 | `Field of Study` | `master.fieldOfStudy` | `profile.fieldOfStudy` | both | trim | |
| 18 | `College / University` (`College`, `University`, `Institution`) | `master.institution` | `profile.institution` | both | trim | |
| 19 | `Graduation Year` | `master.graduationYear` | `profile.graduationYear` | both | first 4-digit number 1950–2100; else null | 4-digit string; equals: numeric |
| 20 | `CGPA / Percentage` (`CGPA`) | `master.cgpa` | `profile.cgpa` | both | trim | |
| 21 | `Programming Languages` | `master.programmingLanguages` | `profile.programmingLanguages[]` | both | split on `,`/`;`/`\|`, trim, dedupe | join `", "`; equals: case-insensitive set |
| 22 | `Recruiter Notes` (`Notes`) | `master.recruiterNotes` | `Candidate.recruiterNotes` | both | trim (multi-line kept) | verbatim |
| 23 | `AI/ML Frameworks & Tools` (prefix `AI/ML Frameworks`, `Frameworks`) | `master.frameworksTools` | `profile.frameworksTools[]` | both | list split | list join; set equals |
| 24 | `Key Technical Skills` (`Skills`) | `master.skills` | `profile.skills[]` | both | list split | list join; set equals |
| 25 | `Certifications` | `master.certifications` | `profile.certifications[]` | both | list split | list join; set equals |
| 26 | `Notable Projects` (`Projects`) | `master.notableProjects` | `profile.notableProjects[]` | both | split on newline/`;` → `{ name: line, description: null, url: null }` | join `"; "` of `name` (+ ` — description` when present); equals: case-insensitive set of names |
| 27 | `Next Follow-up Date` (prefix `Next Follow`) | `master.nextFollowUpDate` | `Candidate.nextFollowUpDate` | both | date parse | `dd/MM/yyyy`; equals: calendar date |
| 28 | `Priority` | `master.priority` | `Candidate.priority` | both | high/medium/low → enum; else null | `High`/`Medium`/`Low` |
| A1 | **`AI Score`** (appended) | `master.aiScore` | `ApplicationScore.total` | push | never read | integer 0–100 or `""` |
| A2 | **`AI Score Breakdown`** (appended) | `master.aiScoreBreakdown` | `ApplicationScore.*Score` | push | never read | `"skills 80 / exp 100 / edu 60 / rel 72"` |
| A3 | **`ATS Link`** (appended) | `master.atsLink` | `Application.id` | push | never read | `${NEXT_PUBLIC_APP_URL}/applications/<id>` |
| A4 | **`Last Synced`** (appended) | `master.lastSynced` | run time | push | never read | `dd/MM/yyyy HH:mm` in `OrgSettings.timezone` |

Appended columns are created (header only, in that order) at the end of the master tab on the first push that needs them; if a header with the same text already exists anywhere, it is reused in place. `Recruiter Notes` is an existing column and is **not** appended. Existing headers are never rewritten; the real sheet's mangled header cell (a tab-separated paste in column AC) is left untouched and ignored.

### Status tab (`Job.statusTabName`)

| # | Sheet column (aliases) | Field key | ATS field | Dir | fromSheet | toSheet / equals |
|---|---|---|---|---|---|---|
| 1 | `Applied Date` | `status.appliedDate` | `Application.appliedAt` | both | date parse | `dd/MM/yyyy`; equals: calendar date |
| 2 | `Screening Sent Date` | `status.screeningSentDate` | `Application.screeningSentAt` | both | date parse; blank → null | `dd/MM/yyyy` or `""`; calendar date |
| 3 | `Interview Date` | `status.interviewDate` | `Application.interviewAt` | both | date or datetime parse | `dd/MM/yyyy HH:mm` (timezone) or `""`; equals: minute precision (date-only cell ↔ 00:00) |
| 4 | `Candidate Name` | `status.name` | (mirror of master) | push | ignored | `"<First> <Last>"` |
| 5 | `Email Address` (`Email`) | `status.email` | `Candidate.email` | **key** | `normaliseEmail` | written on row append only |
| 6 | `Status` | `status.stage` | `Application.stage` | both | vocabulary map below; blank → `New`; unknown → error + no change | vocabulary map |
| 7 | `Phone Number` | `status.phone` | (mirror) | push | ignored | as master |
| 8 | `Resume Link` | `status.resumeLink` | (mirror) | push | ignored | as master |
| 9 | `Current Location` | `status.location` | (mirror) | push | ignored | as master |
| 10 | `Screening Form Filled` (prefix `Screening Form`) | `status.formFilled` | derived: `formResponse exists || formFilledAt != null` | both | `Yes`/`Y`/`TRUE` → `formFilledAt ??= run time` (no FormResponse is fabricated); `No`/blank → no-op (an ATS "Yes" cannot be undone from the sheet; logged as `errors[]` with phase `merge` if the sheet says No while the ATS has a FormResponse) | `Yes` / `No` |

Mirror columns (4, 7, 8, 9) are push-only so the status tab stays consistent with the master tab; the master tab is the authority for them.

**Status vocabulary** (`STATUS_VOCAB`, case-insensitive, trimmed on read): `New` ↔ `NEW`, `Screening Sent` ↔ `SCREENING_SENT`, `Form Filled` ↔ `FORM_FILLED`, `On Hold` ↔ `ON_HOLD`, `Shortlisted` ↔ `SHORTLISTED`, `Interview Scheduled` ↔ `INTERVIEW_SCHEDULED`, `Feedback Completed` ↔ `FEEDBACK_COMPLETED`, `Hired` ↔ `HIRED` (also reads `Selected`), `Rejected` ↔ `REJECTED` (also reads `Not Selected`). Writes always use the canonical spelling.

### Date parsing and formatting

Reads accept `d/M/yyyy`, `dd/MM/yyyy`, `d/M/yy` (two-digit year → 20yy), `yyyy-MM-dd`, `M/d/yyyy` (only when the first number > 12 is impossible — i.e. day-first is tried first), optionally followed by ` H:mm[:ss]`; Google's formatted timestamp `dd/MM/yyyy HH:mm:ss`. Naive values are interpreted in `OrgSettings.timezone`. Writes use `dd/MM/yyyy` (dates) and `dd/MM/yyyy HH:mm` (Interview Date) so that the sheet's existing style is preserved. > **Assumed:** the sheet uses a day-first (en-GB/en-IN) locale, as the samples `07/07/2026 17:18:42` and `25/08/26` show.

### Value normalisation

`normaliseCell(spec, raw)`: trim, collapse internal whitespace, treat `""`, `-`, `NA`, `N/A`, `Not Provided`, `No Attachment` as blank (`""`) for non-notes fields. List fields are stored in the snapshot as the joined canonical string. All snapshot values are the `toSheet` form of the value (so a pulled `25/08/26` becomes `25/08/2026` in the snapshot but compares equal to the sheet cell via the `equals` rule and is **not** pushed back).

## Merge rules (`src/lib/google/sync/merge.ts`)

Inputs per application and per mapped field `f` with direction `both`:

- `base` = `SyncSnapshot.values[f]` (undefined when there is no snapshot)
- `ats`  = `atsToCell(f)` — the ATS value rendered in `toSheet` form
- `sheet` = normalised current cell (undefined when the row has no such column; `""` when blank)

| Case | Condition | Action |
|---|---|---|
| unchanged | `eq(ats, base) && eq(sheet, base)` | none |
| ATS-only change | `!eq(ats, base) && eq(sheet, base)` | **push** `ats` |
| sheet-only change | `eq(ats, base) && !eq(sheet, base)` | **pull** `sheet` |
| converged | both changed, `eq(ats, sheet)` | none (snapshot updated) |
| **true conflict** | both changed, `!eq(ats, sheet)` | **pull** `sheet` (sheet wins) + `SyncConflict { atsValue: ats, sheetValue: sheet }` |
| no snapshot, sheet non-blank | `base === undefined && sheet !== ""` | **pull** `sheet`; if `ats !== ""` and `!eq(ats, sheet)` → also a `SyncConflict` (the first sync is the import: the sheet wins over whatever the ATS already had) |
| no snapshot, sheet blank, ATS non-blank | `base === undefined && sheet === "" && ats !== ""` | **push** `ats` |
| no snapshot, both blank | | none |
| column missing in sheet | `sheet === undefined` | no pull, no push, no conflict (field is reported once per run in `errors[]` phase `match` as "column not found") |

Direction `pull` fields only ever pull (never conflict); direction `push` fields push when `!eq(ats, base)` or when there is no snapshot and `ats !== ""` — except `Last Synced`, which is written on every non-dry run for every row touched or created, and `ATS Link`, written when blank. Empty ATS values push `""` only when `base` was non-blank (an ATS-side clearing), never on first sync.

**Existing-row push scope (`src/lib/google/sync/push.ts`).** Drive is the source of truth for anything a human can edit in the sheet, so for an **existing** sheet row the sync only ever writes the four ATS-computed columns — `AI Score`, `AI Score Breakdown`, `ATS Link`, `Last Synced` (field kinds `aiScore`, `aiBreakdown`, `atsLink`, `lastSynced`). This overrides what the three-way merge above would otherwise compute as an "ATS-only change" push for a `both`-direction field (e.g. Status, Priority, Recruiter Notes, any profile field): the merge still runs and still flags the row as an ATS-side change for conflict-detection purposes, but nothing beyond the four ATS columns is ever written back into an existing row's cells, even when the ATS value legitimately changed (bulk edit, auto-derived value). Conflicts are still detected and logged the same as before, and the sheet's value still wins on conflict for pull purposes — this restriction only affects what the ATS pushes **out**. A **brand-new** row appended for an ATS-originated candidate (no matching sheet row yet) is unaffected: it is populated with every mapped field on creation (see "APPEND" in the row lifecycle below).

Row-level fast path: if `hashRow(sheetCells) === snapshot.masterRowHash` (resp. `statusRowHash`) **and** every `ats` equals its `base`, the row is skipped without per-field work.

The new snapshot for the row is: for every mapped field, the value that will be true on both sides after this run (`sheet` for pulls, `ats` for pushes, `base`/`ats` when unchanged, `""` for blanks) — written only if the run completes.

Cross-job note: candidate-level fields (name, phone, links, recruiter notes, profile columns) appear in every job sheet the person is in. Each application merges against its own sheet; a pull from job A's sheet makes the field an "ATS-only change" relative to job B's snapshot, so job B's sheet is updated at its next sync. Two sheets edited to different values conflict in the order the jobs are synced (the later sheet wins); the conflict is logged against the later application. > **Assumed:** acceptable at this scale (the same person in two open roles is rare).

**Stage pulls bypass the transition matrix.** The sheet is the record; if the sheet says `Hired`, the ATS becomes `HIRED` regardless of the previous stage. Side effects of a pulled stage: `StageHistory` row (note `Synced from Drive (row N)`); `screeningSentAt ??= status.screeningSentDate ?? run time` when the new stage is at or past `SCREENING_SENT`; `formFilledAt ??= run time` when at or past `FORM_FILLED` (only if not already set); `decidedAt ??= run time` and `hiringDecision = HIRE`/`REJECT` (if `PENDING`) when the new stage is `HIRED`/`REJECTED`. **No email is ever sent by a sync** — moving a candidate to Shortlisted in the sheet does not send the shortlist email; the admin sends it from the ATS ("Send shortlist email" is enabled at SHORTLISTED). > **Assumed:** sheet-driven changes must never cause outbound mail the team did not explicitly trigger.

**Row identity and lifecycle.**
- Rows are matched to applications by normalised email (master tab first; a status-tab row is joined to the master row by email; a status row with no master row is treated as a row for the same application if an application with that email exists, otherwise reported as an error and ignored).
- Duplicate emails within a tab: the **last** row wins; the others are reported (`detail.rows.duplicateEmails`, `errors[]`) and never written to.
- A master row whose email matches no application: **new** — `Candidate` (found or created by email) + `Application` are created, the row is pulled in full (first-sync rules), a snapshot is recorded; this is how the import happens.
- An application **with** a snapshot whose email is absent from the master tab: **archived** (`archivedAt`, `archivedReason = ROW_DELETED`), `archivedList[]`. If the snapshot's `masterRowIndex` now holds a different email that is itself new, both entries are logged and `emailChanged[]` records `{ rowIndex, oldEmail, newEmail }` — the admin can fix the ATS side manually (e.g. delete the duplicate candidate) — the new email is a **new** candidate.
- An application **without** a snapshot that is absent from the sheet (created in the ATS): **pushed** — a master row and a status row are appended (all mapped columns + ATS columns), then snapshotted.
- Archived applications are ignored by matching and pushing. If an archived application's email reappears in the sheet, it is **unarchived** and treated as a sheet-only change for every field (logged).

## Lifecycle: Candidate Ingestion (Phase 4/5 revision)

```
POST /api/candidates (multipart)
  → validate input (Zod); email = normaliseEmail(email)
  → find or create Candidate
  → 409 if Application(candidate, job) exists (archived ones are unarchived instead, reason cleared)
  → saveFile(resume, { filename: "<First> <Last> - Resume.<ext>", mimeType, driveFolderId: job.resumesFolderId, replaceDriveFileId: candidate.resumeDriveFileId })
      local → key "resumes/…"; drive → key "drive:<id>" + resumeDriveFileId   [400 DRIVE_FOLDER_NOT_LINKED if drive and folder null; 409 GOOGLE_NOT_CONNECTED]
  → extractText(resume)                       → rawResumeText (warning on failure)
  → prisma.application.create(stage=NEW, appliedAt=now, StageHistory(null→NEW))
  → if rawResumeText: parseResume(candidateId, { jobTitle }) → CandidateProfile (respecting adminEditedFields)
                      scoreApplication(applicationId, includeFormAnswers=false)
  → if OrgSettings.autoSendScreeningOnCreate: sendActionEmail(applicationId, "SCREENING")   (NEW→SCREENING_SENT, screeningSentAt)
  → return Application with Candidate + score   (the sheet gets its row at the next sync; the UI shows "Not yet in sheet — sync to push")
```

CSV import follows the same rules per row. CSV columns: `firstName,lastName,email,phone,linkedinUrl,githubUrl,location` (last two optional).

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

Bulk (`POST /api/jobs/[id]/emails/bulk`): sequential over the selected applications (default: all NEW for SCREENING; all SCREENING_SENT for FORM_REMINDER), collecting `{ sent, failed[], skipped[] }`; one failure does not stop the batch. Archived applications are skipped.

## Lifecycle: Stage Transition (Phase 4, admin-initiated)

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
  → return updated Application      (stage + dates reach the status tab at the next sync)
```

No email is sent automatically for any other transition. Rejection emails are always explicit ("Send rejection"), which itself transitions to REJECTED when the send succeeds.

## Lifecycle: Hiring decision

```
PUT /api/applications/[id]/decision  { hiringDecision, hiringDecisionNotes?, applyStage = true }
  → set hiringDecision + notes; decidedAt = now if decision != PENDING (null if PENDING)
  → if applyStage: HIRE → stage HIRED; REJECT → stage REJECTED (no email); HOLD / PENDING → no stage change
        (400 INVALID_TRANSITION if not allowed from current; decision still saved)
  → mirrorFeedbackDoc(id) (fire-and-forget)
```

## Lifecycle: Sync (Phase 5) — `syncJob(jobId, { dryRun, trigger })`

```
0. Preconditions
     Google connected (else 409 GOOGLE_NOT_CONNECTED); job Drive-linked + sync-ready (else DRIVE_FOLDER_NOT_LINKED / SHEET_NOT_CONFIGURED)
     no RUNNING SyncRun for this job (else 409 SYNC_IN_PROGRESS) → create SyncRun(RUNNING, dryRun, trigger); clock = now
1. read     (≤ 5 API calls)
     meta   = getSpreadsheetMeta(trackerSheetId)                       → 422 TAB_NOT_FOUND if a configured tab is missing
     tabs   = readTabs(trackerSheetId, [master, status, responses?])   (ONE values.batchGet)
     files  = listChildren(resumesFolderId) ; subs = listChildren(submissionsFolderId, google-doc) ; fbs = listChildren(feedbacksFolderId, google-doc)
     headers resolved per tab via resolveHeaders(); missing mapped columns → errors[] (phase "match"), field skipped
2. match
     masterByEmail, statusByEmail, responsesByEmail (latest Timestamp wins; duplicates reported)
     apps = all applications of the job incl. archived, with candidate, profile, score, formResponse, snapshot
     classify each master email: EXISTING (app found, not archived) | REAPPEARED (archived app) | NEW (no app)
     classify each app with snapshot but no master row: ARCHIVE (ROW_DELETED; EMAIL_CHANGED if its old row index now holds a NEW email)
     classify each app without snapshot and no row: APPEND
3. merge    (pure; per EXISTING/REAPPEARED app; per NEW row with an empty ATS side)
     mergeRow(FIELD_SPECS, snapshot.values, atsCells(app), sheetCells(masterRow, statusRow)) → { pulls, pushes, conflicts, nextValues }
4. apply    (skipped in dryRun; one transaction per application)
     NEW rows: create Candidate (by email) + Application(stage from status tab, appliedAt) + StageHistory(null → stage, "Synced from Drive (row N)")
     pulls → Candidate / CandidateProfile (fields added to adminEditedFields) / Application (stage via direct write + StageHistory; timestamps; formFilledAt rule)
     conflicts → SyncConflict rows (syncRunId)
     ARCHIVE → archivedAt = clock, archivedReason; REAPPEARED → archivedAt = null
5. responses (pull-only; skipped when responsesTabName null)
     for each responses row: email → app of this job (else unmatchedFormRows); ts newer than FormResponse.submittedAt → upsert FormResponse(answers, respondentEmail, sheetRowIndex, submittedAt=ts)
        formFilledAt ??= ts; if stage == SCREENING_SENT → stage FORM_FILLED (StageHistory "Form response synced") ; mark app for re-score
6. resumes  (per app lacking rawResumeText, or whose Resume Link file ID changed)
     fileId = extractFileId(master Resume Link) → getFile; if not found: matchResumeFile(files, candidate) — filename tokens ⊇ {first-name token, last-name token} (last name "" → first token only, must be unique), "(n)" suffixes and extension ignored, newest modifiedTime wins among duplicates → resumeDriveFileId, resumeUrl="drive:<id>" (linked)
     downloadFile / exportDocText (Google Doc resumes) → extractText → rawResumeText (downloaded); failures → errors[] (phase "resumes"); files matching no candidate → unmatchedDocs (folder "resumes")
     ATS-uploaded resume with blank Resume Link cell → push planned for master.resumeLink (+ status mirror)
7. docs
     JD doc (once per job, not per application; skipped in dryRun): if Job.jdDocId is set, exportDocText(jdDocId), truncate to 8000 chars (same limit as `POST /api/jobs/from-drive`), and overwrite Job.description when the text differs — one-way, no conflict tracking (unlike sheet-backed fields there is no SyncSnapshot/SyncConflict for this field: Drive always wins). A failed export is a soft error (errors[], phase "docs") and does not fail the sync.
     submissions: matchDocTitleToCandidate(title) → Application.submissionDocId (ambiguous/none → unmatchedDocs)
     feedbacks:   match → Application.feedbackDocId; if doc.modifiedTime > feedbackDocParsedModifiedTime:
                    text = exportDocText; if isAtsAuthoredFeedbackDoc(text) (contains "Updated from Zer0-ATS") → skippedAtsAuthored
                    else parseFeedbackDoc(text) (LLM, spec/agent.md capability 3) → upsert InterviewFeedback rows (source DRIVE_IMPORT; ATS-sourced rows for the same interviewer are NOT overwritten); parsed hiringDecision applied only if PENDING; feedbackDocParsedModifiedTime = doc.modifiedTime
8. ai       (skipped in dryRun; counted as "would parse/score")
     parse: apps whose candidate has rawResumeText and NO profile, or a profile whose tracker columns are all empty and not admin-edited → parseResume(candidateId, { jobTitle })
     score: apps with a profile and (no ApplicationScore, or profile parsed/pulled in this run, or FormResponse created/updated in this run) → scoreApplication(id, includeFormAnswers = formResponse exists)
     per-app AI errors → errors[] (phase "ai"); the run continues
9. push     (skipped in dryRun; planned pushes reported)
     ensureAtsColumns(master tab) → columnsAdded[]
     cells: pushes from step 3 + AI columns for apps scored/re-scored or whose AI cell is blank + Last Synced for every row touched + Resume Link from step 6 + status mirrors when master changed
     rows:  APPEND apps → master row + status row (all mapped columns, ATS columns, Position = job.title)
     writes: ONE values.batchUpdate per tab (+ ONE values.append per tab if rows appended; + ONE appendDimension if the grid is full)
     rowsAppended → their new row indexes recorded for snapshots (values.append response range)
10. snapshot (skipped in dryRun; one transaction)
     upsert SyncSnapshot per touched/created app (nextValues, row indexes, hashes, syncRunId); Job.lastSyncAt = clock; lastSyncRunId
11. finish
     SyncRun.status = COMPLETED (FAILED on uncaught error in steps 1–4/9–10, with the partial report and errors[] phase); report stored; return SyncReport
```

Order guarantees: pulls are applied before AI so a sheet-provided profile suppresses parsing; AI runs before push so `AI Score` cells are fresh in the same run; snapshots commit last so a crash before step 10 replays as "sheet-only changes" next time (idempotent; pushes already written compare equal and are not re-written).

Idempotency: syncing twice in a row yields `pulledCreated = 0, pulledUpdated = 0, pushed = 0, conflicts = 0`. Dry run: identical computation with no DB writes, no sheet writes, no downloads except the doc/resume metadata already listed, and no AI calls; counts are "would".

API-call budget per job: 1 meta + 1 batchGet + 3 folder lists + ≤ 2 batchUpdate + ≤ 2 append (+ 1 appendDimension) = **≤ 10**, plus one download/export per new resume or changed doc (bounded by what changed, typically 0 on steady state).

`syncAll(opts)`: every `OPEN` job that is sync-ready, sequentially; jobs that are not sync-ready are listed in `skippedJobs`. `POST /api/internal/sync` = `syncAll({ trigger: "SCHEDULED" })`.

## Lifecycle: Feedback mirroring and submission doc (Phase 5)

```
mirrorFeedbackDoc(applicationId)
  → job.feedbacksFolderId null or Google not connected → skip (log)
  → body = renderFeedbackDocText(application):   (plain text, deterministic)
        "<First Last> — Feedback\nRole: <job.title>\nInterview: <interview_datetime or 'not scheduled'>\n\n"
        per feedback (ordered by submittedAt): "## <interviewerName>\nRating: <n>/4 — <label>\n<criteria lines 'Communication: 7/10' for present keys>\nNotes:\n<notes>\n\n"
        "## Hiring Decision\n<decision> — <notes or '-'>\n\nUpdated from Zer0-ATS on <timestamp tz>"      ← marker line; the sync never re-parses a doc containing it
  → if application.feedbackDocId: replaceDocBody
     else: existing = findChildByName(feedbacksFolderId, "<First Last> - Feedback", google-doc) → replaceDocBody + store id
           else createDoc(feedbacksFolderId, "<First Last> - Feedback", body) → store feedbackDocId
  → feedbackDocSyncedAt = now; feedbackDocParsedModifiedTime = (doc modifiedTime after write) so the next sync does not re-parse our own text

createSubmissionDoc(applicationId)
  → job.submissionsFolderId null → DRIVE_FOLDER_NOT_LINKED
  → if submissionDocId set (or a doc titled "<First Last>" exists in the folder) → 409 CONFLICT { docId, webViewLink }
  → body = "<First Last> — <job.title> Live Assignment\n\n" + (job.assignmentText ?? "") +
           "\n\nCandidate's startup idea (from screening form):\n" + (answer whose question matches /startup|build/i, else "(not provided)") +
           "\n\nAll screening answers:\n" + each "Q: <question>\nA: <answer>\n"
  → createDoc(submissionsFolderId, "<First Last>", body) → submissionDocId; return { docId, webViewLink }
```

Interviewers may also edit the feedback doc directly (adding their section under the ATS text): the marker check means such a doc is **not** re-parsed. > **Assumed:** to have hand-written feedback parsed, the team writes it in a doc without the marker (e.g. a fresh `<Name> - Feedback` doc before the ATS has written one), which is how all existing docs are; the report lists `skippedAtsAuthored` so the admin can see when a doc was skipped.

## Default Seeds (`prisma/seed.ts`)

1. `OrgSettings` singleton with `id = "singleton"`, `name = "smallTech"`, `autoSendScreeningOnCreate = false`, `timezone = "Asia/Kolkata"`, Google fields null. > **Assumed:** org name "smallTech" (from the email sign-off); editable in Settings.
2. The six `EmailTemplate` rows from `src/lib/email/default-templates.ts` (upsert by `type`; existing rows are not overwritten).
