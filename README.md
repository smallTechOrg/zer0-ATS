# Zer0-ATS

An AI-assisted applicant tracking system for a small hiring team. It ingests
resumes (PDF/DOCX upload or CSV import), builds a structured candidate profile
with an LLM, scores each application against the job's criteria, and drives the
real hiring process: screening email with a Google Form link, shortlist email
with a Calendly link, interview reminders, panel feedback, and a hiring decision.

Built with Next.js 15 (App Router), Prisma, SQLite (dev) / PostgreSQL (prod),
iron-session auth, and an OpenAI-compatible LLM (Gemini as backup). The full
specification lives in `spec/`.

## Prerequisites

- Node.js 20 or newer
- pnpm (`corepack enable` ships it with Node)
- An OpenAI-compatible API key (resume parsing and scoring make real LLM calls)

## Setup

All commands run from the repository root (`/path/to/Zer0-ATS`).

```bash
cp .env.example .env        # then fill in the keys below
pnpm install
pnpm prisma migrate deploy  # applies migrations to DATABASE_URL (SQLite dev.db by default)
pnpm prisma db seed         # OrgSettings singleton ("smallTech") + the six email templates
pnpm dev                    # http://localhost:3100
```

Values to fill in `.env`:

| Variable | Purpose |
| --- | --- |
| `ADMIN_PASSWORD`, `SESSION_SECRET` | Single-admin login; the secret must be at least 32 characters |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL` | Primary LLM for parsing and scoring |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Optional backup LLM |
| `DATABASE_URL` | `file:./dev.db` for local SQLite; a PostgreSQL URL in production |
| `INTERNAL_SECRET` | Protects the internal parse/score routes |
| `NEXT_PUBLIC_APP_URL` | Base URL used in generated links |

SMTP (host, port, user, password, from) is configured in the app under
Settings, not in `.env`. Until it is set, email actions are disabled with the
reason "SMTP is not configured (Settings)".

Log in at http://localhost:3100/login with `ADMIN_PASSWORD`.

## Tests

```bash
pnpm test:run                       # vitest: unit + integration (SQLite test DB in prisma/test.db)
pnpm tsc --noEmit                   # type-check
pnpm playwright test                # E2E smoke; the dev server must already be running on :3100
```

- `pnpm test:run` provisions `prisma/test.db` itself (see `tests/setup.ts`).
  Unit tests mock the LLM; integration tests mock SMTP. No dev server needed.
- `pnpm playwright test` reads `playwright.config.ts` (baseURL
  `http://localhost:3100`, no auto-start). Start `pnpm dev` in another terminal
  first. The journey uploads `tests/unit/extract/fixtures/sample-resume.pdf`
  and makes a real LLM call to parse it, so `OPENAI_API_KEY` must be set. If
  SMTP is not configured in Settings the "Send screening email" step asserts
  the visible blocked-with-reason state instead of a sent email.

## The hiring process (Phase 4)

### Pipeline stages

`New` → `Screening Sent` → `Form Filled` → `Shortlisted` → `Interview Scheduled`
→ `Hired`, with `On Hold` and `Rejected` reachable from the working stages.
Allowed transitions are enforced by `src/lib/pipeline/transitions.ts`; every
change is recorded in the application's stage history. Uploading a resume
creates the application at `New` and sends nothing.

### Six email templates

Seeded by `pnpm prisma db seed` and editable under Email Templates (each
template is previewed with sample values before sending):

| Type | Sent from | Effect |
| --- | --- | --- |
| `SCREENING` | New / Screening Sent | Moves the candidate to Screening Sent; needs the job's screening form URL |
| `FORM_REMINDER` | Screening Sent | Reminder to fill the form |
| `SHORTLIST` | Shortlisted | Sends the Calendly link to book an interview |
| `INTERVIEW_REMINDER` | Interview Scheduled | Includes the formatted interview date/time in the org timezone |
| `REJECTION_PRE_INTERVIEW` | any non-final stage | Chosen automatically when the candidate was never interviewed |
| `REJECTION_POST_INTERVIEW` | any non-final stage | Chosen automatically when an interview had been scheduled |

Variables available in every template: `{{candidate_name}}`, `{{first_name}}`,
`{{role_title}}`, `{{org_name}}`, `{{form_link}}`, `{{calendly_link}}`,
`{{interview_datetime}}`. Bulk sending from a job's candidate table is
supported for the screening email and form reminder.

### Per-job links

Each job carries its own screening form URL (Google Form) and Calendly URL
(falling back to the org-wide Calendly link in Settings), plus the assignment
text. Screening emails cannot be sent until the form URL is set; the job page
warns about this.

### Feedback and decision

On an application page the panel adds one feedback per interviewer: a 1–4
rating, optional per-criterion scores (0–10) and required notes. The panel
shows the aggregate ("Average rating 3.5 / 4", interviewer count). The hiring
decision (Pending / Hire / Reject / Hold) is recorded separately and drives the
final stage.

### `autoSendScreeningOnCreate`

Off by default. When switched on in Settings, every candidate created by
upload or CSV import immediately receives the screening email (if SMTP and the
job's form URL are configured) and moves to Screening Sent; failures are
recorded in the candidate's Email Log rather than blocking the ingest.

## Coming in Phase 5

These appear in the UI as disabled, labelled stubs ("Available in Phase 5"):

- Google Workspace connection in Settings (account, Hiring root folder, tracker sheet sync)
- Drive links and "Create submission doc" on applications
- "Open in Drive" on candidate profiles and job pages
- "Sync form responses now" (Google Form responses into the application)
- Feedback doc sync for panel feedback
- Drive panel on jobs (folder linking, form-response sync)
- Pipeline and dashboard Drive/sheet sync buttons
