# UI: Zer0-ATS

## Design System

shadcn/ui components + Tailwind CSS 3. All admin pages use a two-panel layout: fixed left sidebar + scrollable content area. **There are no public pages from Phase 4 onward** (the native screening form is removed; candidates use the org's Google Form).

Color palette: neutral gray base (shadcn default), with accent colors:
- AI score badge: green (≥70), amber (40–69), red (<40).
- Stage badge (Phase 4, 8 stages): NEW slate, SCREENING_SENT blue, FORM_FILLED indigo, ON_HOLD yellow, SHORTLISTED purple, INTERVIEW_SCHEDULED orange, HIRED green, REJECTED red. Labels are Title Case with spaces ("Screening Sent") — the same words as the sheet's Status column. A single `StageBadge` component in `src/components/applications/stage-badge.tsx` replaces the ad-hoc `STAGE_COLORS` maps in the job page and kanban.
- Feedback rating badge: 1 red, 2 orange, 3 lime, 4 green, with the label text ("Strongly Recommend").
- Priority badge: HIGH red outline, MEDIUM amber outline, LOW gray outline.
- Hiring decision badge: HIRE green, REJECT red, HOLD yellow, PENDING gray.
- **Sync status badge** (`src/components/applications/sync-status-badge.tsx`, P5): "Synced 5 min ago" (gray, check icon) · "Changes not yet pushed" (amber, upload icon — `sync.pendingPush`) · "Not in sheet yet" (amber, when no snapshot) · "Archived — row removed from sheet" (red-gray) · "Never synced" (gray, when the job is not sync-ready). Tooltip shows the exact timestamp and the master row number.
- Source-of-truth reminder: every sheet-backed editable field carries a small sheet icon with tooltip "Synced with the tracker sheet — the sheet wins if both change." ATS-only fields (notes, decision, feedback, AI score) carry no icon.

## Admin Pages

### `/login`

Unchanged: full-screen centred card, password input, "Sign In" → `POST /api/auth/login` → `/dashboard`.

### `(admin)/layout.tsx` — shared admin shell

Left sidebar (240px): Dashboard, Jobs, Candidates, Pipeline, Email Templates, Settings; Logout at bottom. Session check in the layout's server component; redirects to `/login` if no session. Unchanged. P5: a slim top-of-content banner appears on every page when Google is configured but not connected ("Google is not connected — Drive sync and uploads are disabled. Connect in Settings.") or when the last connection check failed with a revoked token ("Google connection expired — reconnect.").

### `/dashboard` (changed P4/P5)

- Stat cards: "Open Jobs", "Total Candidates", "Awaiting Form" (SCREENING_SENT count), "Shortlisted", "Interviews Scheduled", "Hired this month". Archived applications excluded.
- **Sync strip** (P5): "Last sync: AI Engineer 12 min ago · Marketing Intern never" + button **"Sync all with Drive"** (`src/components/jobs/sync-button.tsx` in global mode → `POST /api/sync`); while running shows "Syncing 2 jobs…"; on completion a toast per job ("AI Engineer: 3 pulled, 5 pushed, 1 conflict") and a link "View reports". Disabled with tooltip when Google is not connected.
- "Follow-ups due" list: candidates with `nextFollowUpDate <= today` (name, job, priority badge, date) — links to candidate page. Empty state: "No follow-ups due."
- Recent Applications table: candidate name, job title, stage badge, AI score, avg rating (if any feedback), applied date.

### `/jobs` (changed P5)

Table: title, status badge, candidate count with per-stage breakdown on hover (8 stages), **Sync column** (last sync relative time + conflict count badge when the last run had conflicts; "—" when not sync-ready), Drive icon (shown when `driveFolderId` set; tooltip "Linked to Drive"), created date, actions (View, Archive). Header buttons: "+ New Job" → `/jobs/new`; **"Sync all with Drive"** (same component as dashboard). Filter tabs: All / Open / Closed / Archived.

### `/jobs/new` (changed P4/P5)

Two tabs:
1. **Blank job** — Title (required), Description (textarea), Screening form URL, Calendly URL, Assignment text (textarea, placeholder "Paste the live MVP assignment paragraph"). "Create Job" → `POST /api/jobs` → `/jobs/[id]`.
2. **From Drive** (P5; `src/components/jobs/create-from-drive.tsx`) — loads `GET /api/google/root-folders`; radio list of subfolders (name + "already linked to <job>" disabled state); Title prefilled with folder name (editable). "Create from Drive" → `POST /api/jobs/from-drive` → `/jobs/[id]` with a toast summarising the link result ("Found 3 subfolders, JD doc, tracker sheet — confirm the tabs on the job page"). If Google is not connected, the tab shows a labelled notice "Connect Google in Settings first" with a link.

### `/jobs/[id]` (changed P4/P5)

Header: title, status badge, application count; **sync line** under the title: `SyncStatusBadge` in job mode ("Last synced 12 min ago · 41 rows · 0 conflicts" / "Never synced — set up the tracker sheet below") + buttons **"Sync with Drive"** (`src/components/jobs/sync-button.tsx`: primary; dropdown caret with "Dry run (preview)" and "View sync history" → `/jobs/[id]/sync`) — the button shows a spinner and "Syncing…" while the request runs, then a toast "Pulled 3 · Pushed 5 · 1 conflict" with an "Open report" action; disabled with tooltip when not sync-ready ("Choose the master and status tabs in the Drive panel") or Google not connected. Other buttons: "Scoring Criteria" (→ `/jobs/[id]/scoring`), "Add Candidate" (→ `/candidates?jobId=`; opens the upload drawer). The old "Screening Form" button is removed.

Two-column layout:

**Left (main)**
- Job Description card (as built).
- **Candidates table** (`src/components/jobs/candidates-table.tsx`, client component):
  - Columns: checkbox, Name (link to candidate), Email, Stage badge, AI score, Avg rating (feedback), Form (check icon if `formResponse` exists), Applied date, Priority badge, **Sync** (compact sync-status icon: synced / pending push / not in sheet), "View" → `/applications/[id]`.
  - Filter chips by stage (counts), search box, "Show archived" toggle (archived rows appear muted with an "Archived" tag and a "Restore" action → `POST /api/applications/[id]/archive { archived: false }`).
  - **Bulk action bar** appears when ≥1 row selected: "Send screening email (N)" (enabled only if all selected are NEW, or with an "include re-sends" checkbox for SCREENING_SENT), "Send form reminder (N)" (SCREENING_SENT only). Confirm dialog shows the template subject and the recipient list; on confirm → `POST /api/jobs/[id]/emails/bulk`; result toast "Sent 12, failed 1" and an expandable result panel listing failures/skips. Rows refresh via `router.refresh()`.
  - "Select all NEW" shortcut link above the table.

**Right (sidebar)**
- **Scoring Criteria summary** card (as built) with "Edit" link.
- **Process card** (`src/components/jobs/process-card.tsx`, P4): editable Screening form URL (with "Open" link), Calendly URL (shows "using org default: …" when empty and org has one), Assignment text (collapsible textarea). "Save" → `PUT /api/jobs/[id]`. Warning banner when `screeningFormUrl` is empty: "Screening emails cannot be sent until a form URL is set."
- **Drive panel** (`src/components/jobs/drive-panel.tsx`, P5):
  - Not linked: input "Drive folder ID or URL" + "Link Drive folder" → `POST /api/jobs/[id]/link-drive`; shows result rows (Resumes ✓ found / created, Submissions, Feedbacks, JD doc, Tracker sheet) with "Open" links.
  - Linked: rows for Role folder, Candidate Resumes, Candidate Submissions, Candidate Feedbacks, JD doc — each with an external-link icon; "Re-scan" button (re-runs link-drive with the stored folder).
  - **Tracker sheet** sub-section: Sheet ID (input, accepts URL; "Open sheet" link) and three **tab pickers** (`src/components/jobs/tab-picker.tsx`) populated from `GET /api/jobs/[id]/sheet-tabs`: **Master tab** (required; options show the tab title and a hint "looks like master — has Recruiter Notes"), **Status tab** (required; hint "looks like status — has Screening Form Filled"), **Form responses tab** (optional; pre-selected to the first `Form Responses*` tab; option "— none (skip form answers) —"). Suggested tabs are pre-selected but never saved until the admin clicks "Save" → `PUT /api/jobs/[id]`. Validation: the three must differ. A "Refresh tabs" icon re-fetches. Below the pickers: "Sync-ready ✓" or "Choose the master and status tabs to enable sync".
  - If Google is not connected: the panel body is replaced by a labelled notice with a link to Settings.

### `/jobs/[id]/scoring`

Unchanged (Phase 3).

### `/jobs/[id]/sync` (P5) — Sync history and reports

Page `src/app/(admin)/jobs/[id]/sync/page.tsx` with `src/components/jobs/sync-runs-table.tsx` and `src/components/jobs/sync-report.tsx`.

- Header: job title, `SyncStatusBadge`, buttons "Sync with Drive" and "Dry run".
- **Preconditions panel**: Google connected ✓/✗ (link to Settings), Drive folder linked ✓/✗, Tracker sheet + tabs configured ✓/✗ (link to the job page's Drive panel). Buttons disabled until all ✓.
- **Latest report** (`SyncReport` renderer; also used inline after a sync from the job page via a slide-over):
  - Banner: "DRY RUN — nothing was written" when applicable; trigger (Manual / Scheduled / CLI), started, duration, API calls.
  - **Direction tiles**: Pulled — created N / updated N · Pushed N · Conflicts N (amber when > 0) · Archived N (red when > 0) · Errors N.
  - Detail accordion: Rows read (master/status/responses, duplicate emails), Form responses (created/updated/unchanged/rescored), Resumes (linked/downloaded/parsed/scored/duplicates skipped), Docs (submissions/feedbacks linked, feedback docs parsed, rows parsed, skipped ATS-authored, skipped unchanged), Push (rows appended master/status, cells written, **columns added** listed by name), Stage changes (candidate, from → to, direction arrow "sheet → ATS" or "ATS → sheet").
  - **Conflicts table** (the important one): Candidate (link), Field (sheet column name), "Sheet value (kept)" in bold, "ATS value (replaced)" struck-through-style, "Re-apply ATS value" button (→ `POST /api/sync-conflicts/[id]/reapply`; becomes "Re-applied — will push at next sync"). Empty state: "No conflicts."
  - **Archived** list (candidate, reason "Row deleted" / "Email changed to …", last row number) with "Restore" action; **Email changes** list (row, old → new email) with the hint "The new email was created as a new candidate; delete or merge in the sheet if this was a typo."
  - **Unmatched docs** (folder, title, "Open in Drive"), **Unmatched form rows** (row, email), **Errors** (phase, row/email/file, message).
- **Previous runs** table from `GET /api/jobs/[id]/sync-runs`: started at, trigger, dry-run badge, status, pulled/pushed/conflicts/archived/errors counts; click expands the stored report.

### `/candidates` (changed P4/P5)

Columns: Name, Email, Jobs (count + titles on hover), Highest Stage badge, Best AI Score, Priority badge, Next follow-up, Date added, Sync icon. Filters: job, stage (8), priority, search, "Show archived". Row click → `/candidates/[id]`. "Import CSV" and "Add Candidate" buttons (drawer with upload form; upload form gains GitHub URL and Location inputs). Add/import drawers show the note "New candidates are added to the tracker sheet at the next sync."

### `/candidates/[id]` (changed P4/P5)

- **Profile header** (`profile-header.tsx`): name, email, phone, LinkedIn, GitHub, location, current title @ current employer, experience level badge, priority badge, AI score of best application. P5: "Open resume in Drive" / "Open cover letter in Drive" buttons when `driveLinks.*` present (local storage: "Download resume" link to `/uploads/...`); "Open sheet row" link per application (from the application's `driveLinks.sheetRow`).
- **Recruiter fields** card (`profile-details-form.tsx`, P4): editable Priority (select), Next follow-up date (date input), Recruiter notes (textarea) → `PUT /api/candidates/[id]`; auto-save on blur with toast. Sheet icons on all three (synced fields).
- **AI summary**, **Skills** chips, **Experience** timeline, **Education** timeline (as built).
- **Profile details** card (P4, same component): editable grid — Current employer, Current title, Total experience (yrs), Relevant experience (yrs), Experience level (select), Degree, Field of study, Institution, Graduation year, CGPA/Percentage, Programming languages (tag input), Frameworks & tools (tag input), Certifications (tag input), Notable projects (list editor: name, description, URL). "Save" → `PUT /api/candidates/[id]/profile`. Fields in `adminEditedFields` show a lock icon with tooltip "Set by you or the sheet — AI re-parse won't overwrite". Sheet icons on sheet-backed fields. Buttons: "Re-parse resume" (→ `POST /api/candidates/[id]/reparse`), "Re-parse (overwrite my edits)" (`force: true`, confirm dialog warning that the next sync will push the AI values to the sheet), "Upload new resume".
- **Applications** section: card per application — job title, stage badge, AI score, avg rating, hiring decision badge, `SyncStatusBadge`, "View Full Application"; archived ones muted with "Restore".
- If no profile: "Resume not yet parsed" placeholder with "Upload Resume" button and the editable Profile details card still available.
- Delete button (danger zone): confirm dialog states "Deletes the candidate from the ATS and trashes their Drive files. Their rows stay in the tracker sheet and will be re-imported at the next sync unless you delete them there too."

### `/applications/[id]` (changed P4/P5)

The primary working page. Layout: breadcrumb (job / candidate / Application), `ProfileHeader`, a **sync line** (`SyncStatusBadge` + "Sync with Drive" button that syncs the whole job and re-renders this page + "Open sheet row" link), then a 2:1 grid.

**Main column**
1. **AI Score Breakdown** (as built) + "Includes form answers" badge + "Re-score" button → `POST /api/applications/[id]/rescore` (spinner while pending, toast with the new total; note "pushed to the sheet's AI Score column at the next sync").
2. **Screening form answers** (`form-responses.tsx`, P4/P5): renders `formResponse.answers` as Question / Answer rows with "Submitted <date> · via Google Form (row N)"; empty state: "No form response yet." plus, when stage is SCREENING_SENT, a "Send reminder" button and a "Sync with Drive now" link.
3. **Interview Feedback panel** (`feedback-panel.tsx`, P4/P5):
   - Summary strip: "Average rating 3.3 / 4 · 3 interviewers · 3 recommend"; per-criteria averages as small bars (only criteria with data).
   - One card per interviewer: name, rating badge with label, criteria chips ("Programming 8/10"), notes (pre-wrap), "from Drive doc" tag when `source = DRIVE_IMPORT`, edit / delete icons.
   - "+ Add feedback" opens a dialog: Interviewer name (combobox with existing names + suggestions Sai, Vivek, Gunjan), Rating (4 radio cards with labels), Criteria section with two groups — Common (Communication, Leadership) and Technical (Problem Design, Problem Solving, Programming, System Design) / Marketing (GTM Strategy, Analytics & Data) — each an optional 0–10 stepper; Notes (required textarea). Submit → `POST /api/applications/[id]/feedback`.
   - P5 footer: "Feedback doc: Open in Drive" (when `feedbackDocId`) · "Doc written <time>" · "Write doc now" button → `POST /api/applications/[id]/feedback-doc` · when the doc was last parsed from Drive: "Parsed from doc <time>".
4. **Stage History** timeline (as built, new stage labels; sheet-driven entries show a sheet icon and the note "Synced from Drive (row N)").
5. **Email Log** table (as built) — type column shows the resolved template name.

**Sidebar**
1. **Stage** card (`stage-select.tsx`): select limited to allowed next stages, note input; choosing INTERVIEW_SCHEDULED reveals a datetime-local input (required, prefilled with `interviewAt` if set). Shows "Shortlist email will be sent" hint when SHORTLISTED is selected. Terminal stage → select disabled with "Final stage". Sheet icon + helper "Written to the status tab at the next sync; a Status typed in the sheet overrides this." Archived → card replaced by "Archived (row removed from sheet) — Restore".
2. **Email actions** card (`email-actions.tsx`, P4): buttons with eligibility from the current stage — "Send screening email", "Send form reminder", "Send shortlist email" (enabled at SHORTLISTED — this is how a sheet-driven shortlist gets its email), "Send interview reminder", "Send rejection" (destructive; dialog explains which template will be used and that the stage becomes Rejected). Ineligible buttons disabled with a tooltip stating the reason. Each has a "Preview" link (`POST /api/email-templates/preview`).
3. **Hiring decision** card (`hiring-decision.tsx`, P4): 4 radio buttons (Pending / Hire / Reject / Hold), notes textarea, checkbox "Also move stage" (default on; hidden for Hold/Pending), "Save decision" → `PUT /api/applications/[id]/decision`; shows `decidedAt`. ATS-only (no sheet icon); note: "Only the resulting stage is written to the sheet."
4. **Dates** card (`timeline-dates.tsx`, P4): Applied, Screening sent, Form filled, Interview (datetime), Decided — each inline-editable → `PUT /api/applications/[id]`. Sheet icons on the first four.
5. **Notes (this application)** (`recruiter-notes-panel.tsx`): textarea auto-saving `manualNotes` (debounced 500 ms). Label "ATS only — not written to the sheet".
6. **Drive** card (`drive-links.tsx`, P5): links — Resume, Cover letter, Submission doc, Feedback doc, Sheet row (each "Open in Drive" or "—"); "Create submission doc" button (disabled with tooltip when job has no submissions folder or the doc exists; on 409 shows "Already exists — open"). Success toast with link.
7. **Recent sync conflicts** card (`sync-conflicts-card.tsx`, P5): shown only when `sync.recentConflicts` is non-empty — each row: field, sheet value (kept), ATS value (replaced), date, "Re-apply ATS value" button. Link "All conflicts for this job" → `/jobs/[id]/sync`.

### `/pipeline` (changed P4/P5)

Kanban with **8 columns** in stage order. Card: candidate name, job title, AI score badge, avg rating (if any), priority dot, pending-push dot when the application has unsynced changes. Drag-and-drop only onto columns allowed by the transition matrix (others are dimmed while dragging); dropping onto INTERVIEW_SCHEDULED opens the datetime dialog before calling `PUT /api/applications/[id]/stage`; dropping onto SHORTLISTED shows the "shortlist email sent" toast. Job filter dropdown at top; "Sync with Drive" button for the selected job (hidden for "All jobs"). Archived applications are not shown.

### `/email-templates` (changed P4)

Six template cards in `EMAIL_TYPES` order (Screening, Shortlisting, Rejection — pre-interview, Screening form reminder, Interview slot reminder, Rejection — post-interview); each shows name, type badge, subject preview, "Edit". Editor panel: subject input, TipTap body editor, variable toolbar inserting `{{candidate_name}}`, `{{first_name}}`, `{{role_title}}`, `{{org_name}}`, `{{form_link}}`, `{{calendly_link}}`, `{{interview_datetime}}`; required-variable indicator per type; "Preview" (sample values via `POST /api/email-templates/preview` with unsaved content); "Save" → `PUT /api/email-templates/[id]` (422 message shown inline when a required variable is missing).

### `/settings` (changed P4/P5)

Sections:
- **General**: Org name, Timezone (select of common IANA zones + free text).
- **Process** (P4): toggle "Send screening email automatically when a candidate is created" (default off, helper text "When off, send screening emails in batches from the job page."); Default Calendly URL.
- **SMTP Email**: as built (host, port, user, password masked, from name/email, "Test Connection").
- **Google Workspace** (P5, `src/components/settings/google-connection-card.tsx`):
  - Not configured (env vars missing): notice "Google client credentials are not configured on the server (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`)." with a link to the README section.
  - Not connected: explanation "Zer0-ATS syncs with the tracker sheet and role folders as one Google Workspace user. Connect with the account that owns the Hiring folder and the tracker spreadsheets (admin@smalltech.in). No folder sharing is needed." + **"Connect Google"** button (a plain link to `/api/google/oauth/start`, full-page navigation). Lists the four permissions that will be requested.
  - Connected: green check "Connected as admin@smalltech.in · since <date>"; granted scopes as chips (a missing scope is shown red with "Reconnect to grant"); "Access token valid until <time> (refreshed automatically)"; buttons **"Reconnect"** (same start link, `login_hint` prefilled) and **"Disconnect"** (confirm dialog: "Sync and Drive uploads will stop working until you reconnect.") → `POST /api/google/disconnect`.
  - Query-param toasts on return from Google: `?google=connected` → "Google connected as …"; `?google=error&reason=…` → mapped message (`NO_REFRESH_TOKEN`: "Google did not return a refresh token. Remove Zer0-ATS at myaccount.google.com/permissions and connect again."; `SCOPES_MISSING`: "Please accept all requested permissions."; `ACCESS_DENIED`: "Connection cancelled."; `OAUTH_STATE_MISMATCH`: "Session mismatch — try again.").
  - Hiring root folder ID/URL input; "Check access" button (re-fetches `GET /api/google/status`; shows folder name on success or the error). Link "Create job from Drive" → `/jobs/new?tab=drive`.
- "Save Settings" → `PUT /api/settings`.

---

## Removed pages (Phase 4)

- `/apply/[token]` (public form) — deleted, including `src/components/forms/form-viewer.tsx`.
- `/jobs/[id]/form` (form builder) — deleted, including `form-builder.tsx`, `question-editor.tsx`, `create-form-button.tsx`.
- `manual-score-panel.tsx` — replaced by `recruiter-notes-panel.tsx` (notes only; the 1–10 score is gone).

Never built (earlier Phase 5 draft): `/jobs/[id]/import` and `import-report.tsx` — superseded by `/jobs/[id]/sync` and `sync-report.tsx`.

## Stub Labelling Convention

All stubs use this exact pattern: a shadcn `Card` with a `Construction` icon (lucide-react), the feature name in bold, and the label "Available in Phase [N]".

**Phase 4 stubs (real in Phase 5):** Drive panel on the job page ("Google Drive sync — Available in Phase 5"), "Sync with Drive" buttons (disabled, tooltip "Available in Phase 5"), sync status badges (hidden), Drive card and Recent sync conflicts card on the application page, "From Drive" tab on `/jobs/new`, Google Workspace section in Settings, "Sync all" button on dashboard/jobs, `/jobs/[id]/sync` page (stub card). Phase 5 leaves no stubs.

## State Management

No global state library. Server components for initial load; client components use `fetch` + `router.refresh()` after mutations. Long-running actions (bulk send, sync) keep a local `pending` state, disable their trigger while in flight, and — for sync — show an indeterminate progress bar with the phase name polled from `GET /api/jobs/[id]/sync-runs` every 2 s (the run's progressive `report` carries the current phase in `errors`-free `detail`); if the browser tab is closed the run continues server-side and the history page shows the result.

## Toast Notifications

shadcn `Toaster`/sonner `toast()` for: upload success/error; stage transition (incl. "Shortlist email sent/failed"); email action result; bulk send summary; feedback saved; decision saved; settings saved; Google connected/disconnected; Drive link result; **sync completion** ("Pulled 3 · Pushed 5 · 1 conflict" with "Open report" action; error variant when `errors.length > 0` or the run failed); "Re-applied — will push at next sync"; Google errors with the reconnect hint when status 409 `GOOGLE_NOT_CONNECTED`.
