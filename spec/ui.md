# UI: Zer0-ATS

## Design System

shadcn/ui components + Tailwind CSS 3. All admin pages use a two-panel layout: fixed left sidebar + scrollable content area. **There are no public pages from Phase 4 onward** (the native screening form is removed; candidates use the org's Google Form).

Color palette: neutral gray base (shadcn default), with accent colors:
- AI score badge: green (≥70), amber (40–69), red (<40).
- Stage badge (Phase 4, 9 stages): NEW slate, SCREENING_SENT blue, FORM_FILLED indigo, ON_HOLD yellow, SHORTLISTED purple, INTERVIEW_SCHEDULED orange, FEEDBACK_COMPLETED teal, HIRED green, REJECTED red. Labels are Title Case with spaces ("Screening Sent", "Feedback Completed") — the same words as the sheet's Status column. A single `StageBadge` component in `src/components/applications/stage-badge.tsx` replaces the ad-hoc `STAGE_COLORS` maps in the job page and kanban.
- Feedback rating badge: 1 red, 2 orange, 3 lime, 4 green, with the label text ("Strongly Recommend").
- Priority badge: HIGH red outline, MEDIUM amber outline, LOW gray outline.
- Hiring decision badge: HIRE green, REJECT red, HOLD yellow, PENDING gray.
- **Sync freshness** (P5): there is no reusable sync-status badge component. Freshness is shown only as plain "Last synced <date/time>" / "Never synced" text, inline in `drive-panel.tsx` (per job) and as a per-run list in `drive-summary-card.tsx` (dashboard). No per-row/per-card sync indicator exists elsewhere (jobs list, candidates table, pipeline kanban, application page).
- Source-of-truth reminder: every sheet-backed editable field carries a small sheet icon with tooltip "Synced with the tracker sheet — the sheet wins if both change." ATS-only fields (notes, decision, feedback, AI score) carry no icon.

## Admin Pages

### `/login`

Unchanged: full-screen centred card, password input, "Sign In" → `POST /api/auth/login` → `/dashboard`.

### `(admin)/layout.tsx` — shared admin shell

Left sidebar (240px): Dashboard, Jobs, Candidates, Pipeline, Email Templates, Settings; Logout at bottom. Session check in the layout's server component; redirects to `/login` if no session. Unchanged. P5: a slim top-of-content banner appears on every page when Google is configured but not connected ("Google is not connected — Drive sync and uploads are disabled. Connect in Settings.") or when the last connection check failed with a revoked token ("Google connection expired — reconnect.").

### `/dashboard` (changed P4/P5)

- Stat cards: "Open Jobs", "Total Candidates", "Awaiting Form" (SCREENING_SENT count), "Shortlisted", "Interviews Scheduled", "Hired this month". Archived applications excluded.
- **Drive summary card** (`src/components/dashboard/drive-summary-card.tsx`, P5): shows connection state (not configured / not connected with a link to Settings / "Connected as <email>"), "Open jobs linked to Drive" and "Sync-ready" counts, and a "Recent sync runs" list (job title, pulled/pushed/conflicts counts, status icon, timestamp) sourced from the latest `SyncRun` rows fetched server-side. Button **"Sync all"** (enabled only when connected and ≥1 job is sync-ready) calls `handleSyncAll` → `POST /api/sync` (`dryRun: false`, no UI toggle for dry run); shows a spinner while in flight, then a toast summarizing totals across jobs ("2 jobs synced, 3 pulled, 5 pushed, 1 conflict") plus a separate warning toast listing any skipped jobs, then `router.refresh()`.
- "Follow-ups due" list: candidates with `nextFollowUpDate <= today` (name, job, priority badge, date) — links to candidate page. Empty state: "No follow-ups due."
- Recent Applications table: candidate name, job title, stage badge, AI score, avg rating (if any feedback), applied date.

### `/jobs` (changed P5)

Table: title, status badge, candidate count with per-stage breakdown on hover (9 stages), Drive icon (shown when `driveFolderId` set; tooltip "Linked to Drive"), created date, actions (View, Archive). No sync-status column — per-job sync state lives on the job detail page's Drive panel. Header button: "+ New Job" → `/jobs/new`. Filter tabs: All / Open / Closed / Archived.

### `/jobs/new` (changed P4/P5)

Two tabs:
1. **Blank job** — Title (required), Description (textarea), Screening form URL, Calendly URL, Assignment text (textarea, placeholder "Paste the live MVP assignment paragraph"). "Create Job" → `POST /api/jobs` → `/jobs/[id]`.
2. **From Drive** (P5; `src/components/jobs/create-from-drive.tsx`) — loads `GET /api/google/root-folders`; radio list of subfolders (name + "already linked to <job>" disabled state); Title prefilled with folder name (editable). "Create from Drive" → `POST /api/jobs/from-drive` → `/jobs/[id]` with a toast summarising the link result ("Found 3 subfolders, JD doc, tracker sheet — confirm the tabs on the job page"). If Google is not connected, the tab shows a labelled notice "Connect Google in Settings first" with a link.

### `/jobs/[id]` (changed P4/P5)

Header: title, status badge, application count. There is no dedicated header-level sync line or button — sync state and the "Sync now" action live in the **Drive panel** in the sidebar (see below). Other buttons: "Scoring Criteria" (→ `/jobs/[id]/scoring`), "Add Candidate" (→ `/candidates?jobId=`; opens the upload drawer). The old "Screening Form" button is removed.

Two-column layout:

**Left (main)**
- Job Description card (as built).
- **Candidates table** (`src/components/jobs/candidates-table.tsx`, client component):
  - Columns: checkbox, Name (link to candidate), Email, Stage badge, AI score, Avg rating (feedback), Form (check icon if `formResponse` exists), Applied date, Priority badge, "View" → `/applications/[id]`. No per-row sync column — see the job's Drive panel for sync state.
  - Filter chips by stage (counts), search box, "Show archived" toggle (archived rows appear muted with an "Archived" tag and a "Restore" action → `POST /api/applications/[id]/archive { archived: false }`).
  - **Bulk action bar** appears when ≥1 row selected: "Send screening email (N)" (enabled only if all selected are NEW, or with an "include re-sends" checkbox for SCREENING_SENT), "Send form reminder (N)" (SCREENING_SENT only). Confirm dialog shows the template subject and the recipient list; on confirm → `POST /api/jobs/[id]/emails/bulk`; result toast "Sent 12, failed 1" and an expandable result panel listing failures/skips. Rows refresh via `router.refresh()`.
  - "Select all NEW" shortcut link above the table.

**Right (sidebar)**
- **Scoring Criteria summary** card (as built) with "Edit" link.
- **Process card** (`src/components/jobs/process-card.tsx`, P4): editable Screening form URL (with "Open" link), Calendly URL (shows "using org default: …" when empty and org has one), Assignment text (collapsible textarea). "Save" → `PUT /api/jobs/[id]`. Warning banner when `screeningFormUrl` is empty: "Screening emails cannot be sent until a form URL is set."
- **Drive panel** (`src/components/jobs/drive-panel.tsx`, P5, one card, all logic inline — no separate sub-components):
  - Not linked: input "Drive folder (ID or URL)" + "Link" button → `POST /api/jobs/[id]/link-drive` (`createMissing: true`); toast reports the result ("Job linked to Drive folder", or a warning listing any issues found).
  - Linked: "Open job folder in Drive" link. If no tracker spreadsheet is found in the folder yet: "No tracker spreadsheet found in this folder yet."
  - When a tracker sheet is found: two inline `<select>` tab pickers fed by `GET /api/jobs/[id]/sheet-tabs` — **Master tab** and **Status tab** (options show the tab title plus a `looksLike` hint in parentheses when the API suggests one); both default to "— none —" unless a value is already saved or the API suggests one. A line shows the auto-detected responses tab name (or "auto-detected on next sync") — there is no separate Form-responses picker. "Save tabs" → `PUT /api/jobs/[id]` (`masterTabName`, `statusTabName`). No client-side "tabs must differ" validation and no explicit sync-ready indicator in the panel.
  - Footer row: "Last synced <date/time>" or "Never synced", and a **"Sync now"** button (`handleSync` → `POST /api/jobs/[id]/sync`, `dryRun: false`, no dry-run UI, disabled while running or when there's no tracker sheet); on completion a toast summarizes created/updated/pushed/conflicts/archived counts (or lists errors), then `router.refresh()`.
  - This card has no "not connected" empty state of its own; Google-connection gating is surfaced via the admin-shell banner (see layout) and Settings.

### `/jobs/[id]/scoring`

Unchanged (Phase 3).

#### Sync history and conflicts (no dedicated page)

There is no dedicated sync-history/report page. Sync run history and conflicts are surfaced inline instead: the dashboard's Drive summary card (`src/components/dashboard/drive-summary-card.tsx`, reading `GET /api/jobs/[id]/sync-runs` per job) lists recent runs with pulled/pushed/conflicts/error counts, and each application page shows its own recent conflicts inline via the **Recent sync conflicts** card (`src/components/applications/sync-conflicts-card.tsx`, reading `GET /api/jobs/[id]/sync-conflicts?applicationId=`) — see below. Neither surface offers a dry-run toggle, a preconditions panel, or a detail accordion; a sync's full report is not rendered anywhere beyond these summary counts and the toast shown at the moment of the sync.

### `/candidates` (changed P4/P5)

Columns: Name, Email, Jobs (count + titles on hover), Highest Stage badge, Best AI Score, Priority badge, Next follow-up, Date added. Filters: job, stage (9), priority, search, "Show archived". Row click → `/candidates/[id]`. "Import CSV" and "Add Candidate" buttons (drawer with upload form; upload form gains GitHub URL and Location inputs). Add/import drawers show the note "New candidates are added to the tracker sheet at the next sync."

### `/candidates/[id]` (changed P4/P5)

- **Profile header** (`profile-header.tsx`): name, email, phone, LinkedIn, GitHub, location, current title @ current employer, experience level badge, priority badge, AI score of best application. P5: "Open resume in Drive" / "Open cover letter in Drive" buttons when `driveLinks.*` present (local storage: "Download resume" link to `/uploads/...`); "Open sheet row" link per application (from the application's `driveLinks.sheetRow`).
- **Recruiter fields** card (`profile-details-form.tsx`, P4): editable Priority (select), Next follow-up date (date input), Recruiter notes (textarea) → `PUT /api/candidates/[id]`; auto-save on blur with toast. Sheet icons on all three (synced fields).
- **AI summary**, **Skills** chips, **Experience** timeline, **Education** timeline (as built).
- **Profile details** card (P4, same component): editable grid — Current employer, Current title, Total experience (yrs), Relevant experience (yrs), Experience level (select), Degree, Field of study, Institution, Graduation year, CGPA/Percentage, Programming languages (tag input), Frameworks & tools (tag input), Certifications (tag input), Notable projects (list editor: name, description, URL). "Save" → `PUT /api/candidates/[id]/profile`. Fields in `adminEditedFields` show a lock icon with tooltip "Set by you or the sheet — AI re-parse won't overwrite". Sheet icons on sheet-backed fields. Buttons: "Re-parse resume" (→ `POST /api/candidates/[id]/reparse`), "Re-parse (overwrite my edits)" (`force: true`, confirm dialog warning that the next sync will push the AI values to the sheet), "Upload new resume".
- **Applications** section: card per application — job title, stage badge, AI score, avg rating, hiring decision badge, "View Full Application"; archived ones muted with "Restore".
- If no profile: "Resume not yet parsed" placeholder with "Upload Resume" button and the editable Profile details card still available.
- Delete button (danger zone): confirm dialog states "Deletes the candidate from the ATS and trashes their Drive files. Their rows stay in the tracker sheet and will be re-imported at the next sync unless you delete them there too."

### `/applications/[id]` (changed P4/P5)

The primary working page. Layout: breadcrumb (job / candidate / Application), `ProfileHeader`, then a 2:1 grid. There is no dedicated sync line on this page — syncing happens from the job page's Drive panel or the dashboard's "Sync all"; this page reflects the result after a `router.refresh()`.

**Main column**
1. **AI Score Breakdown** (as built) + "Includes form answers" badge + "Re-score" button → `POST /api/applications/[id]/rescore` (spinner while pending, toast with the new total; note "pushed to the sheet's AI Score column at the next sync").
2. **Screening form answers** (`form-responses.tsx`, P4/P5): renders `formResponse.answers` as Question / Answer rows with "Submitted <date> · via Google Form (row N)"; empty state: "No form response yet." plus, when stage is SCREENING_SENT, a "Send reminder" button and a "Sync form responses now" link (calls `POST /api/jobs/[id]/sync`).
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
7. **Recent sync conflicts** card (`sync-conflicts-card.tsx`, P5): fetches `GET /api/jobs/[id]/sync-conflicts?applicationId=` client-side and renders nothing when empty; otherwise each row shows the field, the ATS value, the sheet value (which won), and the resolution timestamp. No link to a broader conflicts page — this card is the only place conflicts are shown.

### `/pipeline` (changed P4/P5)

Kanban with **9 columns** in stage order. Card: candidate name, job title, AI score badge, avg rating (if any), priority dot — no pending-push indicator (there is no per-application unsynced-changes concept surfaced in the UI). Drag-and-drop only onto columns allowed by the transition matrix (others are dimmed while dragging); dropping onto INTERVIEW_SCHEDULED opens the datetime dialog before calling `PUT /api/applications/[id]/stage`; dropping onto SHORTLISTED shows the "shortlist email sent" toast. Job filter dropdown at top; a "Sync with Drive" button shows for the selected job, calling `POST /api/jobs/[id]/sync` (`dryRun: false`, no dry-run toggle) and toasting a pulled/pushed/conflicts summary on completion. Archived applications are not shown.

### `/email-templates` (changed P4)

Six template cards in `EMAIL_TYPES` order (Screening, Shortlisting, Rejection — pre-interview, Screening form reminder, Interview slot reminder, Rejection — post-interview); each shows name, type badge, subject preview, "Edit". Editor panel: subject input, TipTap body editor, variable toolbar inserting `{{candidate_name}}`, `{{first_name}}`, `{{role_title}}`, `{{org_name}}`, `{{form_link}}`, `{{calendly_link}}`, `{{interview_datetime}}`; required-variable indicator per type; "Preview" (sample values via `POST /api/email-templates/preview` with unsaved content); "Save" → `PUT /api/email-templates/[id]` (422 message shown inline when a required variable is missing).

### `/settings` (changed P4/P5)

Sections:
- **General**: Org name, Timezone (select of common IANA zones + free text).
- **Process** (P4): toggle "Send screening email automatically when a candidate is created" (default off, helper text "When off, send screening emails in batches from the job page."); Default Calendly URL.
- **SMTP Email**: as built (host, port, user, password masked, from name/email, "Test Connection").
- **Google Workspace** (P5, `src/components/settings/google-workspace-card.tsx`):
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

Never built (earlier Phase 5 draft): `/jobs/[id]/import`, `import-report.tsx`, `/jobs/[id]/sync`, `sync-report.tsx`, `sync-runs-table.tsx`, `src/components/applications/sync-status-badge.tsx`, `src/components/jobs/sync-button.tsx`, `src/components/jobs/tab-picker.tsx` — none of these were built for v0.1; the shipped design has no dedicated sync-history page or shared sync-status/sync-button/tab-picker components (see the Drive panel, Drive summary card, and Recent sync conflicts card above for what actually ships).

## Stub Labelling Convention

All stubs use this exact pattern: a shadcn `Card` with a `Construction` icon (lucide-react), the feature name in bold, and the label "Available in Phase [N]".

Every Phase 4 Drive/sync stub (Drive panel, Drive card and Recent sync conflicts card on the application page, "From Drive" tab on `/jobs/new`, Google Workspace section in Settings, "Sync all" on the dashboard, and the pipeline kanban's per-job "Sync with Drive" button) is real as of Phase 5 — no Drive/sync stub remains.

## State Management

No global state library. Server components for initial load; client components use `fetch` + `router.refresh()` after mutations. Long-running actions (bulk send, sync) keep a local `pending` state and disable their trigger while in flight; sync runs synchronously from the caller's perspective (the button spins until the `POST /api/jobs/[id]/sync` or `POST /api/sync` response returns) — there is no background polling or progress bar, and closing the tab does not preserve a way to see the result short of the next dashboard/job-page load.

## Toast Notifications

shadcn `Toaster`/sonner `toast()` for: upload success/error; stage transition (incl. "Shortlist email sent/failed"); email action result; bulk send summary; feedback saved; decision saved; settings saved; Google connected/disconnected; Drive link result; **sync completion** (per-job: "Sync complete — 3 created, 5 pushed, 1 conflicts"; sync-all: totals across jobs plus a warning toast for skipped jobs; error variant when the report has errors or the request fails); Google errors with the reconnect hint when status 409 `GOOGLE_NOT_CONNECTED`.
