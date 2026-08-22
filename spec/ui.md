# UI: Zer0-ATS

## Design System

shadcn/ui components + Tailwind CSS 3. All admin pages use a two-panel layout: fixed left sidebar + scrollable content area. The public screening form is a minimal centred card layout (no sidebar, no header nav).

Color palette: neutral gray base (shadcn default), with accent colors:
- AI score badge: green (≥70), amber (40–69), red (<40).
- Stage badge: color per stage (Applied: blue, Screening: purple, Shortlisted: amber, Interview Scheduled: orange, Hired: green, Rejected: red-gray).

## Admin Pages

### `/login`

- Full-screen centred card.
- Logo / app name "Zer0-ATS" at top.
- Single password input field (type="password") + "Sign In" button.
- Submits `POST /api/auth/login`; on success, redirects to `/dashboard`.
- On error, shows inline "Incorrect password" message.
- No registration link, no "forgot password."

### `(admin)/layout.tsx` — shared admin shell

- Left sidebar (fixed, 240px): app logo; nav links: Dashboard, Jobs, Candidates, Pipeline, Email Templates, Settings; Logout button at bottom.
- Top header: current page title (from page metadata); responsive hamburger on mobile.
- Content area: scrollable, padded.
- Session check in layout's server component; redirects to `/login` if no session.

### `/dashboard`

- Stat cards row: "Open Jobs" (count), "Total Candidates" (count), "Shortlisted" (count), "Hired this month" (count).
- Recent Applications table: candidate name, job title, stage badge, AI score, date added; links to application detail.
- Phase 1: minimal (just open jobs count and a placeholder message "Upload your first candidate to see activity").
- Phase 3: full stats + recent activity table.

### `/jobs`

- Table: Job title, status badge, candidate count (total + per-stage breakdown on hover), created date, actions (View, Archive).
- "+ New Job" button → `/jobs/new`.
- Filter tabs: All / Open / Closed / Archived.

### `/jobs/new`

- Form: Title (required text input), Description (textarea, optional).
- "Create Job" button → `POST /api/jobs` → redirect to `/jobs/[id]`.

### `/jobs/[id]`

Two-column layout:
- Left: job title, description, status badge, "Edit" button; Candidates table for this job (name, email, AI score badge, stage badge, date added, "View Application" link); "+ Add Candidate" button (opens upload drawer); CSV Import button (Phase 1: labelled stub; Phase 2: real).
- Right sidebar: Scoring Criteria summary card (criterion weights and required skills, "Edit Weights" link → `/jobs/[id]/scoring`); Screening Form summary card ("X questions", "Edit Form" link → `/jobs/[id]/form`).

### `/jobs/[id]/scoring`

- Phase 1: labelled stub card ("Scoring criteria configuration — coming in Phase 3").
- Phase 3: Form with four weight sliders (skills, experience, education, relevance) that sum to 100 % in real time; required skills tag input; preferred skills tag input; minimum experience years number input; minimum education level select. "Save" → `PUT /api/jobs/[id]/scoring`.

### `/jobs/[id]/form`

- Phase 1: labelled stub card ("Screening form builder — coming in Phase 2").
- Phase 2: Form builder with ordered question list; each question shows text + required toggle + drag handle + delete; "+ Add Question" button; "Save Form" saves title/description; individual question edits auto-save on blur.

### `/candidates`

- Cross-job candidate list table.
- Columns: Name, Email, Jobs Applied (count + job titles on hover), Highest Stage, Best AI Score, Date Added.
- Filters: job selector dropdown, stage filter, search by name/email.
- Pagination.
- Click row → `/candidates/[id]`.

### `/candidates/[id]`

Shows the Candidate (person entity):
- Profile header: name, email, phone, LinkedIn link, location, current title.
- AI summary paragraph (from CandidateProfile.summary).
- Skills chips (from CandidateProfile.skills).
- Experience section (from CandidateProfile.experienceEntries): timeline list.
- Education section (from CandidateProfile.educationEntries): timeline list.
- Applications section: a card per application; each card shows job title, stage badge, AI score, "View Full Application" link → `/applications/[id]`.
- If no profile: "Resume not yet parsed" placeholder with "Upload Resume" button.

### `/applications/[id]`

The primary working page for an application. Sections:

1. **Header**: Candidate name + link to `/candidates/[id]`; Job title + link to `/jobs/[id]`; Stage badge + stage dropdown (to change stage); Date added.

2. **AI Score Breakdown**: Four criteria each shown as a row: criterion name, score bar (0–100), weight badge, reasoning text (collapsible). Total score shown prominently (large number, color-coded). If `includedFormAnswers = true`, badge "Includes form answers." Phase 1: real. Phase 2: badge added.

3. **Manual Score Panel**: Notes textarea (auto-saves on blur, debounced 500ms), Score input (1–10 stepper), "Save" button.

4. **Stage History Timeline**: Each StageHistory entry as a timeline node: arrow from → to, timestamp, note if any. Most recent at top.

5. **Screening Form Responses**: Phase 1: labelled stub ("Screening form — coming in Phase 2"). Phase 2: each question + answer in a card; "Submitted on [date]" header; if not yet submitted, shows "Awaiting form submission" with the form link for the admin to copy.

6. **Email Log**: Table of sent emails: type, subject, status badge, date. Phase 1: labelled stub. Phase 2: real. "+ Send Email" button (for manual sends; disabled if SMTP not configured).

### `/pipeline`

- Phase 1: labelled stub ("Pipeline kanban — coming in Phase 3").
- Phase 3: Kanban board with 6 columns (one per PipelineStage). Each card shows: candidate name, job title, AI score badge. Drag-and-drop (dnd-kit) to move a card triggers `PUT /api/applications/[id]/stage`. Job filter dropdown at top.

### `/email-templates`

- Phase 1: labelled stub.
- Phase 2: Two template cards (APPLICATION_RECEIVED, SHORTLIST); each shows name, type badge, subject preview; "Edit" → inline editor panel.
- Editor panel: subject text input; TipTap rich-text editor for body (HTML); variable toolbar buttons to insert `{{candidate_name}}`, `{{role_title}}`, `{{form_link}}`, `{{calendly_link}}`; "Save" → `PUT /api/email-templates/[id]`; "Preview" shows rendered HTML with sample values.

### `/settings`

- Phase 1: labelled stub with placeholder form fields.
- Phase 3: real settings form with sections:
  - **General**: Org name input.
  - **Calendar**: Calendly URL input (with link preview if set).
  - **SMTP Email**: Host, Port (number), Username, Password (masked), From Name, From Email; "Test Connection" button → sends a test email to the logged-in session's email (via `POST /api/email/send` with a test payload).
- "Save Settings" → `PUT /api/settings`.

---

## Public Pages (no auth)

### `/apply/[token]`

Candidate-facing screening form. Minimal layout: centred card, max-width 640px.

- **Header**: "Application for [Job Title]" + "Hi [Candidate Name]" greeting.
- Form description paragraph (from ScreeningForm.description if set).
- Each question as a labeled textarea (free-text), with "(Required)" indicator for required questions.
- "Submit" button.
- Submits `POST /api/submit/[token]`.
- On success: replaces form with a success message: "Thank you for completing the screening form! We'll be in touch soon."
- Error states:
  - Token not found: "This link is invalid or has expired."
  - Already submitted: "You've already submitted this form. Thank you!"
  - Validation error: inline "This field is required" under each missing required question.

---

## Stub Labelling Convention

All stubs use this exact pattern: a shadcn `Card` with a `Construction` icon (lucide-react), the feature name in bold, and the label "Available in Phase [N]". This makes stubs unambiguous — never mistaken for a broken feature.

```
┌─────────────────────────────────────────────────────┐
│  🚧  Screening Form Builder                         │
│      This feature is available in Phase 2.          │
└─────────────────────────────────────────────────────┘
```

## State Management

No global state library. All data fetching uses Next.js App Router server components (RSC) for initial load and `fetch` with `revalidatePath` / client-side `router.refresh()` after mutations. Forms use React's `useState` + `fetch` (no react-query in Phase 1; can be added in a later phase if needed).

## Toast Notifications

shadcn `Toaster` + `toast()` used for:
- Upload success / error.
- Stage transition success.
- Email send success / failure.
- Settings saved.
- Form submission (admin side).
