# UI: Zer0-ATS

## Design System

shadcn/ui components + Tailwind CSS 3. All admin pages use a two-panel layout: fixed left sidebar + scrollable content area. **There are no public pages from Phase 4 onward** (the native screening form is removed; candidates use the org's Google Form).

Color palette: neutral gray base (shadcn default), with accent colors:
- AI score badge: green (≥70), amber (40–69), red (<40).
- Stage badge (Phase 4, 8 stages): NEW slate, SCREENING_SENT blue, FORM_FILLED indigo, ON_HOLD yellow, SHORTLISTED purple, INTERVIEW_SCHEDULED orange, HIRED green, REJECTED red. Labels are Title Case with spaces ("Screening Sent"). A single `StageBadge` component in `src/components/applications/stage-badge.tsx` replaces the ad-hoc `STAGE_COLORS` maps in the job page and kanban.
- Feedback rating badge: 1 red, 2 orange, 3 lime, 4 green, with the label text ("Strongly Recommend").
- Priority badge: HIGH red outline, MEDIUM amber outline, LOW gray outline.
- Hiring decision badge: HIRE green, REJECT red, HOLD yellow, PENDING gray.

## Admin Pages

### `/login`

Unchanged: full-screen centred card, password input, "Sign In" → `POST /api/auth/login` → `/dashboard`.

### `(admin)/layout.tsx` — shared admin shell

Left sidebar (240px): Dashboard, Jobs, Candidates, Pipeline, Email Templates, Settings; Logout at bottom. Session check in the layout's server component; redirects to `/login` if no session. Unchanged.

### `/dashboard` (changed P4)

- Stat cards: "Open Jobs", "Total Candidates", "Awaiting Form" (SCREENING_SENT count), "Shortlisted", "Interviews Scheduled", "Hired this month".
- "Follow-ups due" list: candidates with `nextFollowUpDate <= today` (name, job, priority badge, date) — links to candidate page. Empty state: "No follow-ups due."
- Recent Applications table: candidate name, job title, stage badge, AI score, avg rating (if any feedback), applied date.

### `/jobs`

Table: title, status badge, candidate count with per-stage breakdown on hover (8 stages), Drive icon (P5, shown when `driveFolderId` set; tooltip "Linked to Drive"), created date, actions (View, Archive). "+ New Job" → `/jobs/new`. Filter tabs: All / Open / Closed / Archived.

### `/jobs/new` (changed P4/P5)

Two tabs:
1. **Blank job** — Title (required), Description (textarea), Screening form URL, Calendly URL, Assignment text (textarea, placeholder "Paste the live MVP assignment paragraph"). "Create Job" → `POST /api/jobs` → `/jobs/[id]`.
2. **From Drive** (P5; `src/components/jobs/create-from-drive.tsx`) — loads `GET /api/google/root-folders`; radio list of subfolders (name + "already linked to <job>" disabled state); Title prefilled with folder name (editable). "Create from Drive" → `POST /api/jobs/from-drive` → `/jobs/[id]` with a toast summarising the link result ("Found 3 subfolders, JD doc, tracker sheet"). If Google is not configured, the tab shows a labelled notice "Connect Google in Settings first" with a link.

### `/jobs/[id]` (changed P4/P5)

Header: title, status badge, application count; buttons: "Scoring Criteria" (→ `/jobs/[id]/scoring`), "Import from Drive" (P5, → `/jobs/[id]/import`), "Add Candidate" (→ `/candidates?jobId=`; opens the upload drawer). The old "Screening Form" button is removed.

Two-column layout:

**Left (main)**
- Job Description card (as built).
- **Candidates table** (`src/components/jobs/candidates-table.tsx`, client component):
  - Columns: checkbox, Name (link to candidate), Email, Stage badge, AI score, Avg rating (feedback), Form (check icon if `formResponse` exists), Applied date, Priority badge, "View" → `/applications/[id]`.
  - Filter chips by stage (counts), search box.
  - **Bulk action bar** appears when ≥1 row selected: "Send screening email (N)" (enabled only if all selected are NEW, or with an "include re-sends" checkbox for SCREENING_SENT), "Send form reminder (N)" (SCREENING_SENT only). Confirm dialog shows the template subject and the recipient list; on confirm → `POST /api/jobs/[id]/emails/bulk`; result toast "Sent 12, failed 1" and an expandable result panel listing failures/skips. Rows refresh via `router.refresh()`.
  - "Select all NEW" shortcut link above the table.

**Right (sidebar)**
- **Scoring Criteria summary** card (as built) with "Edit" link.
- **Process card** (`src/components/jobs/process-card.tsx`, P4): editable Screening form URL (with "Open" link), Calendly URL (shows "using org default: …" when empty and org has one), Assignment text (collapsible textarea). "Save" → `PUT /api/jobs/[id]`. Warning banner when `screeningFormUrl` is empty: "Screening emails cannot be sent until a form URL is set."
- **Drive panel** (`src/components/jobs/drive-panel.tsx`, P5):
  - Not linked: input "Drive folder ID or URL" + "Link Drive folder" → `POST /api/jobs/[id]/link-drive`; shows result rows (Resumes ✓ found / created, Submissions, Feedbacks, JD doc, Tracker sheet) with "Open" links.
  - Linked: rows for Role folder, Candidate Resumes, Candidate Submissions, Candidate Feedbacks, JD doc — each with an external-link icon; "Re-scan" button (re-runs link-drive with the stored folder).
  - **Form responses** sub-section: Sheet ID (input, accepts URL), Tab name (select populated from `listTabs` when a sheet ID is present; free text fallback) → "Save"; "Sync form responses" button → `POST /api/jobs/[id]/sync-form-responses`; shows "Last synced: <relative time>" and, after a run, a compact report line "Read 41 rows · matched 39 · 2 new responses · 1 unmatched" with an expandable list of unmatched emails.
  - If Google is not configured: the panel body is replaced by a labelled notice with a link to Settings.

### `/jobs/[id]/scoring`

Unchanged (Phase 3).

### `/jobs/[id]/import` (P5)

Page `src/app/(admin)/jobs/[id]/import/page.tsx` + `src/components/jobs/import-report.tsx`.

- Preconditions panel: Google configured ✓/✗, Drive folder linked ✓/✗ (link to job page), Sheet configured ✓/✗. Buttons disabled until all ✓.
- Config form: Sheet ID (prefilled from job), tab selects for Master / Status / Responses (options from `listTabs`; defaults "Candidate master", "Status tracker", "Form Responses 1" pre-selected when present).
- Buttons: **"Dry run"** (`dryRun: true`) and **"Run import"** (confirm dialog: "This will create/update candidates in the ATS from the sheet. Re-running is safe."). Both show a spinner with "Importing… this can take a few minutes" and disable navigation prompts.
- **Report** (rendered for dry-run and real runs; header shows "DRY RUN — nothing was written" when applicable): stat tiles — Created, Updated, Skipped, Form responses, Resumes linked, Submission docs, Feedback docs, Feedback rows parsed; then three collapsible tables: Unmatched docs (folder, title, "Open in Drive" link), Unmatched form rows (row, email), Errors (row/email/file, message). Below: "View job" button.
- **Previous runs** table from `GET /api/jobs/[id]/import-runs`: started at, dry-run badge, status, created/updated/errors counts; click expands the stored report.

### `/candidates` (changed P4)

Columns: Name, Email, Jobs (count + titles on hover), Highest Stage badge, Best AI Score, Priority badge, Next follow-up, Date added. Filters: job, stage (8), priority, search. Row click → `/candidates/[id]`. "Import CSV" and "Add Candidate" buttons (drawer with upload form; upload form gains GitHub URL and Location inputs).

### `/candidates/[id]` (changed P4/P5)

- **Profile header** (`profile-header.tsx`): name, email, phone, LinkedIn, GitHub, location, current title @ current employer, experience level badge, priority badge, AI score of best application. P5: "Open resume in Drive" / "Open cover letter in Drive" buttons when `driveLinks.*` present (local storage: "Download resume" link to `/uploads/...`).
- **Recruiter fields** card (`profile-details-form.tsx`, P4): editable Priority (select), Next follow-up date (date input), Recruiter notes (textarea) → `PUT /api/candidates/[id]`; auto-save on blur with toast.
- **AI summary**, **Skills** chips, **Experience** timeline, **Education** timeline (as built).
- **Profile details** card (P4, same component): editable grid — Current employer, Current title, Total experience (yrs), Relevant experience (yrs), Experience level (select), Degree, Field of study, Institution, Graduation year, CGPA/Percentage, Programming languages (tag input), Frameworks & tools (tag input), Certifications (tag input), Notable projects (list editor: name, description, URL). "Save" → `PUT /api/candidates/[id]/profile`. Fields in `adminEditedFields` show a small lock icon with tooltip "Edited by you — AI re-parse won't overwrite". Buttons: "Re-parse resume" (→ `POST /api/candidates/[id]/reparse`), "Re-parse (overwrite my edits)" (`force: true`, confirm dialog), "Upload new resume".
- **Applications** section: card per application — job title, stage badge, AI score, avg rating, hiring decision badge, "View Full Application".
- If no profile: "Resume not yet parsed" placeholder with "Upload Resume" button and the editable Profile details card still available (creates the profile on save).

### `/applications/[id]` (changed P4/P5)

The primary working page. Layout: breadcrumb (job / candidate / Application), `ProfileHeader`, then a 2:1 grid.

**Main column**
1. **AI Score Breakdown** (as built) + "Includes form answers" badge + "Re-score" button → `POST /api/applications/[id]/rescore` (admin-session route; re-runs scoring with `includeFormAnswers = formResponse exists`); spinner while pending, toast with the new total.
2. **Screening form answers** (`form-responses.tsx`, P4): renders `formResponse.answers` as Question / Answer rows with "Submitted <date> · via Google Form | imported"; empty state: "No form response yet." plus, when stage is SCREENING_SENT, a "Send reminder" button and (P5) a "Sync form responses now" link that triggers the job sync and refreshes.
3. **Interview Feedback panel** (`feedback-panel.tsx`, P4):
   - Summary strip: "Average rating 3.3 / 4 · 3 interviewers · 3 recommend"; per-criteria averages as small bars (only criteria with data).
   - One card per interviewer: name, rating badge with label, criteria chips ("Programming 8/10"), notes (pre-wrap), "via Drive import" tag when `source = DRIVE_IMPORT`, edit / delete icons.
   - "+ Add feedback" opens a dialog: Interviewer name (combobox with existing names + suggestions Sai, Vivek, Gunjan), Rating (4 radio cards with labels), Criteria section with two groups — Common (Communication, Leadership) and Technical (Problem Design, Problem Solving, Programming, System Design) / Marketing (GTM Strategy, Analytics & Data) — each an optional 0–10 stepper; Notes (required textarea). Submit → `POST /api/applications/[id]/feedback`. Validation messages inline.
   - P5 footer: "Feedback doc: Open in Drive" (when `feedbackDocId`) · "Last synced <time>" · "Sync to Drive" button → `POST /api/applications/[id]/feedback-doc`.
4. **Stage History** timeline (as built, new stage labels).
5. **Email Log** table (as built) — type column shows the resolved template name.

**Sidebar**
1. **Stage** card (`stage-select.tsx`): select limited to allowed next stages for the current stage (from `ALLOWED_TRANSITIONS`), note input; choosing INTERVIEW_SCHEDULED reveals a datetime-local input (required, prefilled with `interviewAt` if set). Shows "Shortlist email will be sent" hint when SHORTLISTED is selected. Terminal stage → select disabled with "Final stage".
2. **Email actions** card (`email-actions.tsx`, P4): buttons with eligibility from the current stage — "Send screening email", "Send form reminder", "Send shortlist email", "Send interview reminder", "Send rejection" (destructive style; dialog explains which template will be used: "Post-interview rejection (candidate was interviewed)" / "Pre-interview rejection", and that the stage becomes Rejected). Ineligible buttons are disabled with a tooltip stating the reason (e.g. "Set a screening form URL on the job"). Each has a "Preview" link opening a dialog with the rendered subject/HTML from `POST /api/email-templates/preview`.
3. **Hiring decision** card (`hiring-decision.tsx`, P4): 4 radio buttons (Pending / Hire / Reject / Hold), notes textarea, checkbox "Also move stage" (default on; hidden for Hold/Pending), "Save decision" → `PUT /api/applications/[id]/decision`; shows `decidedAt`. Note under the card: "Decisions are communicated within 24h — use Send rejection / mark Hired."
4. **Dates** card (`timeline-dates.tsx`, P4): Applied, Screening sent, Form filled, Interview (datetime), Decided — each an inline-editable date/datetime → `PUT /api/applications/[id]`.
5. **Notes (this application)** (`recruiter-notes-panel.tsx`): textarea auto-saving `manualNotes` (debounced 500 ms).
6. **Drive** card (`drive-links.tsx`, P5): links — Resume, Cover letter, Submission doc, Feedback doc (each "Open in Drive" or "—"); "Create submission doc" button (disabled with tooltip when job has no submissions folder or the doc exists; on 409 shows "Already exists — open"). Success toast with link.

### `/pipeline` (changed P4)

Kanban with **8 columns** in stage order. Card: candidate name, job title, AI score badge, avg rating (if any), priority dot. Drag-and-drop only onto columns allowed by the transition matrix (others are dimmed while dragging); dropping onto INTERVIEW_SCHEDULED opens the datetime dialog before calling `PUT /api/applications/[id]/stage`; dropping onto SHORTLISTED shows the "shortlist email sent" toast. Job filter dropdown at top.

### `/email-templates` (changed P4)

Six template cards in `EMAIL_TYPES` order (Screening, Shortlisting, Rejection — pre-interview, Screening form reminder, Interview slot reminder, Rejection — post-interview); each shows name, type badge, subject preview, "Edit". Editor panel: subject input, TipTap body editor, variable toolbar inserting `{{candidate_name}}`, `{{first_name}}`, `{{role_title}}`, `{{org_name}}`, `{{form_link}}`, `{{calendly_link}}`, `{{interview_datetime}}`; required-variable indicator per type; "Preview" (sample values via `POST /api/email-templates/preview` with unsaved content); "Save" → `PUT /api/email-templates/[id]` (422 message shown inline when a required variable is missing).

### `/settings` (changed P4/P5)

Sections:
- **General**: Org name, Timezone (select of common IANA zones + free text).
- **Process** (P4): toggle "Send screening email automatically when a candidate is created" (default off, helper text "When off, send screening emails in batches from the job page."); Default Calendly URL.
- **SMTP Email**: as built (host, port, user, password masked, from name/email, "Test Connection").
- **Google Workspace** (P5): status block from `GET /api/google/status` — credential source (JSON key / Cloud Run service account / not configured), service-account email with a copy button and the instruction "Share the Hiring folder and the tracker spreadsheet with this email as Editor"; Hiring root folder ID/URL input; "Check access" button (re-fetches status; shows folder name on success or the 404 explanation). Link "Create job from Drive" → `/jobs/new?tab=drive`.
- "Save Settings" → `PUT /api/settings`.

---

## Removed pages (Phase 4)

- `/apply/[token]` (public form) — deleted, including `src/components/forms/form-viewer.tsx`.
- `/jobs/[id]/form` (form builder) — deleted, including `form-builder.tsx`, `question-editor.tsx`, `create-form-button.tsx`.
- `manual-score-panel.tsx` — replaced by `recruiter-notes-panel.tsx` (notes only; the 1–10 score is gone).

## Stub Labelling Convention

All stubs use this exact pattern: a shadcn `Card` with a `Construction` icon (lucide-react), the feature name in bold, and the label "Available in Phase [N]".

**Phase 4 stubs (real in Phase 5):** Drive panel on the job page ("Google Drive integration — Available in Phase 5"), Drive card on the application page, "Import from Drive" button (disabled, tooltip "Available in Phase 5"), "From Drive" tab on `/jobs/new`, Google Workspace section in Settings, "Sync to Drive" and "Create submission doc" buttons. Phase 5 leaves no stubs.

## State Management

No global state library. Server components for initial load; client components use `fetch` + `router.refresh()` after mutations. Long-running actions (bulk send, sync, import) keep a local `pending` state and disable their trigger while in flight.

## Toast Notifications

shadcn `Toaster`/sonner `toast()` for: upload success/error; stage transition (incl. "Shortlist email sent/failed"); email action result ("Screening email sent", "Rejection sent — stage set to Rejected"); bulk send summary; feedback saved; decision saved; settings saved; Drive link/sync/import completion; Google errors (with the "not shared with service account" hint when status 404).
