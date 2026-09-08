# Roadmap: Zer0-ATS

## Product

AI-driven applicant tracking for a single non-profit HR admin: upload resumes, get AI-scored profiles, manage the org's real hiring pipeline (screening email → Google Form → shortlist → panel interview → feedback → decision), send all six org emails via SMTP, and **sync two-way, on demand, with the team's Google Drive `Hiring/` folder and tracker spreadsheet — which remain the source of truth**. The first sync imports the existing AI Engineer tracker; every later sync merges both sides field by field (sheet wins on conflict) and writes ATS-only data (AI scores, links) back into appended sheet columns.

## Capabilities

| # | Capability | Phase |
|---|---|---|
| 1 | Job management (CRUD: create, list, detail, edit, archive) | Phase 1 |
| 2 | Single resume upload + text extraction (PDF/DOCX) | Phase 1 |
| 3 | AI resume parsing → structured CandidateProfile | Phase 1 |
| 4 | AI application scoring (4 criteria: skills, experience, education, relevance) with per-criterion breakdown | Phase 1 |
| 5 | Candidate profile page (parsed data, score breakdown, stage history, email log, form responses, manual score) | Phase 1 |
| 6 | CSV bulk candidate import | Phase 2 |
| 7 | Screening form builder (custom free-text questions per job) | Phase 2 |
| 8 | Public screening form submission (candidate fills via token URL) | Phase 2 |
| 9 | AI re-scoring with form answers incorporated | Phase 2 |
| 10 | Application Received email (auto-sent via SMTP; includes form link) | Phase 2 |
| 11 | Shortlist email (manually triggered; includes Calendly link) | Phase 2 |
| 12 | Email template editor (TipTap; variable placeholders) | Phase 2 |
| 13 | Pipeline stage management (stage transitions with audit trail) | Phase 3 |
| 14 | Pipeline kanban view (drag-and-drop across stages) | Phase 3 |
| 15 | Org settings (SMTP config, Calendly URL, org name) | Phase 3 |
| 16 | Dashboard (stats: open jobs, candidates by stage, recent activity) | Phase 3 |
| 17 | Process-aligned pipeline stages (NEW → SCREENING_SENT → FORM_FILLED → ON_HOLD / SHORTLISTED → INTERVIEW_SCHEDULED → HIRED / REJECTED) with data migration and process timestamps | Phase 4 |
| 18 | Six org email templates (screening, shortlist, pre/post-interview rejection, form reminder, interview reminder) with per-job form/Calendly links | Phase 4 |
| 19 | Email actions: single + bulk screening send, auto shortlist email, one-click rejection (template auto-picked), manual reminders; `autoSendScreeningOnCreate` toggle | Phase 4 |
| 20 | Extended candidate profile (tracker columns: GitHub, employer, relevant experience, level, degree, institution, CGPA, languages, tools, certifications, projects, priority, follow-up, recruiter notes) with admin-edit lock against AI overwrite + updated parse prompt | Phase 4 |
| 21 | Panel interview feedback module (per-interviewer rating 1–4, criteria /10, notes, aggregate) + hiring decision | Phase 4 |
| 22 | Removal of the native screening form (routes, pages, components, models, tests) | Phase 4 |
| 23 | Google connection: OAuth 2.0 web flow as one Workspace user (Connect/Disconnect/status), encrypted tokens, transparent refresh, Drive/Sheets/Docs client libs | Phase 5 |
| 24 | Drive storage adapter (`STORAGE_TYPE=drive`): resumes uploaded into the job's `Candidate Resumes/` (no `(1)` duplicates), "Open in Drive", Resume Link written back | Phase 5 |
| 25 | Job ↔ Drive folder linking (discover/create subfolders, detect JD doc + tracker sheet), tab pickers for master/status/responses tabs, "Create job from Drive" | Phase 5 |
| 26 | Column mapping + three-way merge engine (pure, unit-tested): field ↔ column table for both tabs, status vocabulary, appended ATS columns, sheet-wins conflict rule, row lifecycle (new / deleted / email changed) | Phase 5 |
| 27 | Sync **pull**: master/status/responses tabs → candidates, profiles, stages, dates, form answers; resumes folder → resume text (Resume Link first, filename match, newest duplicate); AI parse/score for new material; the first sync is the import; dry run + report | Phase 5 |
| 28 | Sync **push**: stage/dates/form-filled → status tab; profile + recruiter fields → master tab; `AI Score`, `AI Score Breakdown`, `ATS Link`, `Last Synced` appended columns; new rows for ATS-created candidates; batched writes | Phase 5 |
| 29 | Feedback-doc parsing during sync (AI): new/changed `<Name> - Feedback` docs → InterviewFeedback rows; ATS-authored docs skipped | Phase 5 |
| 30 | Doc mirroring: feedback → `<Name> - Feedback` doc; "Create submission doc" pre-filled with assignment + startup idea | Phase 5 |
| 31 | Sync surfaces: per-job and global Sync buttons, last-synced badges, sync history/report page with conflicts list and "Re-apply ATS value", archive/restore, optional scheduler route + CLI | Phase 5 |

## Out of Scope (all phases)

- Gmail inbox monitoring.
- Native calendar (Calendly URL only; interview date/time entered manually).
- Multi-user authentication; the system is single-admin (interviewer names are free text).
- Candidate portal with login; any ATS-hosted candidate-facing page after Phase 4.
- Hosting/building the screening form (Google Forms stays).
- Real-time / push-based sync (Drive watchers, webhooks); sync is on demand (button, CLI, optional scheduled call).
- Restructuring the sheet (creating tabs, reordering/deleting columns, rewriting existing headers, formatting).
- Resolving true conflicts in the ATS's favour automatically (sheet always wins; re-apply is a manual action).
- Any email triggered by a sheet-side change; automated rejection emails (always an explicit admin action).
- Bulk resume file upload (single upload + CSV metadata import + sync from the resumes folder only).
- Scanned / image-based PDF parsing.
- Service accounts, multiple Google accounts, or per-user Google sign-in (one OAuth connection as the folder-owning Workspace user only).
- Multi-tenancy, billing, onboarding/probation tracking.

## Phases of Development

---

### Scaffold — Minimal Runnable Skeleton

**Goal:** Next.js 15 boots, Prisma wired (SQLite dev), iron-session auth works, structured logging active, one smoke test green, `.env.example` complete.

**Slices (independent):**

| Slice | Owner | Paths |
|---|---|---|
| S-1: Project init | BE | `package.json`, `tsconfig.json`, `next.config.ts`, `tailwind.config.ts`, `postcss.config.mjs`, `components.json`, `.env.example`, `pnpm-lock.yaml` |
| S-2: Prisma + DB | BE | `prisma/schema.prisma`, `prisma/seed.ts`, `prisma/migrations/` |
| S-3: Core lib | BE | `src/lib/prisma.ts`, `src/lib/config.ts`, `src/lib/logger.ts`, `src/lib/session.ts` |
| S-4: Auth routes | BE | `src/app/api/auth/login/route.ts`, `src/app/api/auth/logout/route.ts` |
| S-5: Root layout + login page | FE | `src/app/layout.tsx`, `src/app/globals.css`, `src/app/login/page.tsx` |
| S-6: LLM client scaffold | AI | `src/lib/ai/client.ts`, `src/prompts/parse-resume.txt`, `src/prompts/score-skills.txt`, `src/prompts/score-relevance.txt` |
| S-7: Test harness | TEST | `tests/vitest.config.ts`, `tests/setup.ts`, `tests/unit/smoke.test.ts` |

**Dependencies:** S-3 depends on S-1. S-4 depends on S-3. S-5 depends on S-1. All others independent.

**Gate (all must pass before Phase 1 begins):**
```bash
pnpm prisma migrate deploy
pnpm prisma db seed
pnpm vitest run tests/unit/smoke.test.ts
```
Verify: app boots with `pnpm dev` (port 3100); `/login` page renders; no import or startup error.

---

### Phase 1 — Core Ingestion + AI Profile + Scoring

**Goal:** Admin can create a job, upload a resume, and view a fully AI-parsed and AI-scored candidate profile. This is the smallest user-testable win — the complete primary journey end-to-end.

**Labelled stubs in Phase 1 (clearly marked in the UI as "Coming soon"):**
- Screening form builder page (`/jobs/[id]/form`) — stub with label.
- CSV import button on candidate list — stub with label.
- Email sending — stub: "Emails will be sent automatically in Phase 2."
- Pipeline kanban page — stub with label.
- Settings page — stub with placeholder fields.
- Dashboard stats — minimal (just open jobs count).

**Slices (independent unless noted):**

| Slice | Owner | Paths | Notes |
|---|---|---|---|
| P1-1: Job CRUD API | BE | `src/app/api/jobs/route.ts`, `src/app/api/jobs/[id]/route.ts`, `src/app/api/jobs/[id]/scoring/route.ts` | Depends on scaffold DB |
| P1-2: File storage + text extraction | BE | `src/lib/files/storage.ts`, `src/lib/extract/text.ts`, `uploads/` | Independent |
| P1-3: AI parse pipeline | AI | `src/lib/ai/parse-resume.ts`, `src/app/api/internal/parse/route.ts` | Depends on P1-2 (needs rawResumeText) |
| P1-4: AI score pipeline | AI | `src/lib/ai/score-application.ts`, `src/app/api/internal/score/route.ts` | Depends on P1-3 (needs CandidateProfile) |
| P1-5: Candidate ingest API | BE | `src/app/api/candidates/route.ts`, `src/app/api/candidates/[id]/route.ts`, `src/app/api/candidates/[id]/resume/route.ts`, `src/lib/pipeline/transitions.ts` | Depends on P1-2, P1-3, P1-4 |
| P1-6: Applications API | BE | `src/app/api/applications/[id]/route.ts`, `src/app/api/applications/[id]/stage/route.ts` | Depends on scaffold DB |
| P1-7: Admin layout + nav | FE | `src/app/(admin)/layout.tsx`, `src/components/layout/sidebar.tsx`, `src/components/layout/header.tsx` | Independent |
| P1-8: Jobs UI | FE | `src/app/(admin)/jobs/page.tsx`, `src/app/(admin)/jobs/new/page.tsx`, `src/app/(admin)/jobs/[id]/page.tsx`, `src/components/jobs/job-form.tsx`, `src/components/jobs/job-status-badge.tsx` | Depends on P1-7, P1-1 |
| P1-9: Candidate upload + profile UI | FE | `src/app/(admin)/candidates/page.tsx`, `src/app/(admin)/candidates/[id]/page.tsx`, `src/app/(admin)/applications/[id]/page.tsx`, `src/components/candidates/upload-form.tsx`, `src/components/candidates/profile-header.tsx`, `src/components/candidates/profile-experience.tsx`, `src/components/candidates/profile-education.tsx`, `src/components/candidates/profile-skills.tsx`, `src/components/candidates/manual-score-panel.tsx`, `src/components/applications/score-breakdown.tsx`, `src/components/applications/stage-history.tsx`, `src/components/applications/stage-select.tsx`, `src/components/applications/email-log.tsx` | Depends on P1-7, P1-5, P1-6 |
| P1-10: Stub pages | FE | `src/app/(admin)/dashboard/page.tsx`, `src/app/(admin)/pipeline/page.tsx`, `src/app/(admin)/settings/page.tsx`, `src/app/(admin)/jobs/[id]/form/page.tsx`, `src/app/(admin)/jobs/[id]/scoring/page.tsx`, `src/app/(admin)/email-templates/page.tsx` | Independent of other Phase 1 slices |
| P1-11: Unit + integration tests | TEST | `tests/unit/ai/parse-resume.test.ts`, `tests/unit/ai/score-application.test.ts`, `tests/unit/extract/text.test.ts`, `tests/unit/pipeline/transitions.test.ts`, `tests/integration/api/jobs.test.ts`, `tests/integration/api/candidates.test.ts` | Depends on all BE slices |
| P1-12: E2E smoke | TEST | `tests/integration/e2e/smoke.spec.ts` | Depends on all slices |

**Gate:**
```bash
pnpm prisma migrate deploy
pnpm vitest run
pnpm playwright test tests/integration/e2e/smoke.spec.ts
```
Run against: real LLM (OPENAI_API_KEY from `.env`), real Postgres (`TEST_DATABASE_URL`), local file storage.

**How the admin tests it:**
1. Start the app: `pnpm dev` → open `http://localhost:3100`.
2. Log in with `ADMIN_PASSWORD`.
3. Click "New Job" → create a job with title "Software Engineer" and a description.
4. On the job page, click "Add Candidate" → upload a real PDF resume → fill in name and email.
5. Wait ~10 seconds → page redirects to the candidate profile.
6. Verify: name, email, skills list, experience entries, education, AI summary are populated.
7. Verify: AI score (0–100) appears with per-criterion breakdown (Skills X%, Experience X%, Education X%, Relevance X%) and reasoning text for each.
8. Set a manual score (1–10) and notes → save → values persist on page reload.
9. Change stage to "Screening" → verify StageHistory shows "Applied → Screening" with timestamp.
10. Stub pages (/pipeline, /settings, /jobs/[id]/form) show clearly-labelled "Coming in Phase 2" placeholders.

---

### Phase 2 — Screening Forms + Email Workflows + CSV Import

**Goal:** Admin can build screening forms, bulk-import candidates from CSV, send automated emails, and see re-scored candidates after form submission.

**Capabilities delivered:** CSV bulk import, Screening form builder, Public form submission, AI re-scoring with form answers, Application Received email (auto), Shortlist email (manual), Email template editor. (≥ 3 capabilities — 7 delivered.)

**Slices (independent unless noted):**

| Slice | Owner | Paths | Notes |
|---|---|---|---|
| P2-1: SMTP email client | BE | `src/lib/email/smtp-client.ts`, `src/lib/email/render-template.ts`, `src/lib/email/send-email.ts`, `src/app/api/email-templates/route.ts`, `src/app/api/email-templates/[id]/route.ts`, `src/app/api/email/send/route.ts` | Independent |
| P2-2: Auto-send on ingest | BE | Modify `src/app/api/candidates/route.ts` to call `sendEmail` after creation | Depends on P2-1 |
| P2-3: Auto-send on stage SHORTLISTED | BE | Modify `src/app/api/applications/[id]/stage/route.ts` to trigger SHORTLIST email | Depends on P2-1 |
| P2-4: Form builder API | BE | `src/app/api/jobs/[id]/form/route.ts`, `src/app/api/forms/[id]/route.ts`, `src/app/api/forms/[id]/questions/route.ts`, `src/app/api/forms/[id]/questions/[qid]/route.ts` | Independent |
| P2-5: Public form submission API | BE | `src/app/api/submit/[token]/route.ts` (GET + POST); triggers stage → SCREENING + AI re-score | Depends on P2-4, score pipeline from Phase 1 |
| P2-6: CSV import API | BE | `src/app/api/candidates/import/route.ts` | Depends on P2-1 (sends emails) |
| P2-7: Email template editor UI | FE | `src/app/(admin)/email-templates/page.tsx` (real, replaces stub), `src/components/email/template-editor.tsx` | Depends on P2-1 |
| P2-8: Screening form builder UI | FE | `src/app/(admin)/jobs/[id]/form/page.tsx` (real, replaces stub), `src/components/forms/form-builder.tsx`, `src/components/forms/question-editor.tsx` | Depends on P2-4 |
| P2-9: Public form page | FE | `src/app/apply/[token]/page.tsx` (real, replaces stub), `src/components/forms/form-viewer.tsx` | Depends on P2-5 |
| P2-10: CSV import UI | FE | `src/components/candidates/import-form.tsx`; add import button to candidates page | Depends on P2-6 |
| P2-11: Form responses on profile | FE | `src/components/applications/form-responses.tsx`; wire into application detail page | Depends on P2-5 |
| P2-12: Tests | TEST | `tests/unit/email/render-template.test.ts`, `tests/integration/api/forms.test.ts`, `tests/integration/api/submit.test.ts`, `tests/integration/api/email.test.ts`, `tests/integration/e2e/smoke.spec.ts` (updated) | Depends on all P2 slices |

**Gate:**
```bash
pnpm prisma migrate deploy
pnpm vitest run
pnpm playwright test
```
Run against: real LLM, real Postgres, SMTP mocked in integration tests (nodemailer-mock), real SMTP in E2E (use a test Gmail App Password).

**How the admin tests it:**
1. Go to Settings → enter SMTP credentials → save.
2. Go to a Job page → Form Builder (now real) → add 2 questions → save.
3. Upload a new resume → candidate created → verify Application Received email arrives in the test inbox with a form link.
4. Open the form link in a new browser tab (no login) → fill answers → submit.
5. Return to the application profile → stage is now "Screening," score breakdown shows "Includes form answers: Yes," reasoning reflects the answers.
6. Move candidate to "Shortlisted" → verify Shortlist email arrives with the Calendly URL placeholder (or real URL if configured in Settings).
7. Go to Email Templates → edit the APPLICATION_RECEIVED body → save → upload another candidate → verify the updated template was used.
8. Upload a CSV with 3 candidate rows → verify 3 new applications created and emails sent.

---

### Phase 3 — Pipeline Management + Settings + Dashboard

**Goal:** Admin has a full operational overview: kanban pipeline across all jobs, working Settings page (SMTP + Calendly), and a dashboard with live stats.

**Capabilities delivered:** Pipeline kanban view, Org settings (full), Stage audit trail display, Dashboard with stats. (4 capabilities.)

**Slices (independent unless noted):**

| Slice | Owner | Paths | Notes |
|---|---|---|---|
| P3-1: Settings API (full) | BE | `src/app/api/settings/route.ts` (already exists; make smtpPass write-only in response) | Independent |
| P3-2: Settings UI (real) | FE | `src/app/(admin)/settings/page.tsx` (real, replaces stub) | Depends on P3-1 |
| P3-3: Pipeline kanban API support | BE | Extend `GET /api/applications` route: `src/app/api/applications/route.ts` (new) — lists all applications across all jobs with stage + candidate + job info, supports `?jobId=` filter | Independent |
| P3-4: Pipeline kanban UI | FE | `src/app/(admin)/pipeline/page.tsx` (real, replaces stub), `src/components/pipeline/kanban.tsx` | Depends on P3-3; uses `@dnd-kit/core` for drag-and-drop |
| P3-5: Scoring criteria UI (real) | FE | `src/app/(admin)/jobs/[id]/scoring/page.tsx` (real, replaces stub) | Depends on existing Phase 1 scoring API |
| P3-6: Dashboard (real) | FE + BE | `src/app/(admin)/dashboard/page.tsx` (real, replaces stub); adds server-side aggregation query | Independent |
| P3-7: Tests | TEST | `tests/integration/api/settings.test.ts`, `tests/integration/e2e/smoke.spec.ts` (updated for full journey) | Depends on all P3 slices |

**Gate:**
```bash
pnpm prisma migrate deploy
pnpm vitest run
pnpm playwright test
```
No stubs remain after Phase 3.

**How the admin tests it:**
1. Go to Settings → enter org name, SMTP credentials, Calendly URL → save → reload → values persist (password shows as "••••").
2. Go to Pipeline → kanban view shows all open jobs' candidates in their current stages.
3. Drag a candidate card from "Applied" to "Shortlisted" → verify stage transition works and Shortlist email fires.
4. Go to Job → Scoring Criteria (now real) → change skillsWeight to 0.5 and relevanceWeight to 0.1 → save → re-upload a resume for that job → verify score reflects the new weights.
5. Dashboard shows open jobs count, total candidates by stage, and at least one recently updated application.

---

### Phase 4 — Process Alignment

**Goal:** The ATS runs smallTech's real hiring process end-to-end without Google: exact tracker stages with migrated data, the six org email templates and their send actions (single, bulk, auto-shortlist, one-click rejection, reminders), the full tracker-sheet candidate profile with AI-overwrite protection, a panel feedback module with hiring decision, and the native screening form removed. Every Google-dependent surface is a labelled Phase 5 stub.

**Capabilities delivered:** #17 stages + migration, #18 templates, #19 email actions, #20 profile fields + parse prompt, #21 feedback + decision, #22 native form removal. (6 capabilities.)

**Labelled stubs in Phase 4 (real in Phase 5):** Drive panel on `/jobs/[id]`; "Sync with Drive" / "Sync all" buttons (disabled, tooltip "Available in Phase 5"); Drive card and sync-conflicts card on `/applications/[id]`; "From Drive" tab on `/jobs/new`; Google Workspace section in `/settings`; `/jobs/[id]/sync` page (stub card); "Write doc now" / "Create submission doc" buttons.

**Slices (independent unless noted):**

| Slice | Owner | Paths | Notes |
|---|---|---|---|
| P4-1: Schema + migration + types | BE | `prisma/schema.prisma`, `prisma/migrations/<ts>_phase4_process_alignment/migration.sql` (hand-edited data migration per architecture.md), `src/types/prisma-json.ts` (new types + constant arrays), `tests/setup.ts` (truncate list) | **All other P4 slices depend on this.** Must also drop ScreeningForm/FormQuestion and rebuild FormResponse. |
| P4-2: Transitions + stage route + timestamps | BE | `src/lib/pipeline/transitions.ts` (new matrix, `applyTransition()`), `src/app/api/applications/[id]/stage/route.ts`, `src/app/api/applications/[id]/route.ts` (PUT timestamps, no manualScore), `src/app/api/applications/[id]/rescore/route.ts`, `src/app/api/applications/route.ts` (new stages, feedbackSummary) | Depends on P4-1 |
| P4-3: Email templates + send + actions | BE | `src/lib/email/default-templates.ts`, `prisma/seed.ts`, `src/lib/email/send-email.ts` (7 variables, per-job links, timezone formatting), `src/lib/email/actions.ts`, `src/app/api/applications/[id]/emails/route.ts`, `src/app/api/jobs/[id]/emails/bulk/route.ts`, `src/app/api/email/send/route.ts` (alias), `src/app/api/email-templates/route.ts` (6 types + auto-seed + `variables`), `src/app/api/email-templates/[id]/route.ts` (required-variable check), `src/app/api/email-templates/preview/route.ts` | Depends on P4-1, P4-2 (`applyTransition`) |
| P4-4: Remove native form | BE+FE | Delete: `src/app/api/jobs/[id]/form/`, `src/app/api/forms/`, `src/app/api/submit/`, `src/app/apply/`, `src/app/(admin)/jobs/[id]/form/`, `src/components/forms/`, `tests/integration/api/forms.test.ts`, `tests/integration/api/submit.test.ts`. Edit: `src/app/api/jobs/[id]/route.ts` (no screeningForm include; new Job fields), `src/app/api/jobs/route.ts` (byStage counts; process fields on POST) | Depends on P4-1 |
| P4-5: Profile fields + parse prompt | AI+BE | `src/prompts/parse-resume.txt`, `src/lib/ai/parse-resume.ts` (schema, merge with `adminEditedFields`, job context), `src/lib/ai/score-application.ts` (FormAnswer `{question, answer}`, richer skills, projects), `src/prompts/score-relevance.txt`, `src/prompts/score-skills.txt`, `src/app/api/candidates/[id]/profile/route.ts`, `src/app/api/candidates/[id]/reparse/route.ts`, `src/app/api/candidates/[id]/route.ts` (PUT person fields; parse all JSON fields), `src/app/api/internal/parse/route.ts`, `src/app/api/internal/score/route.ts`, `src/lib/email-normalise.ts` | Depends on P4-1 |
| P4-6: Ingest without auto-email | BE | `src/app/api/candidates/route.ts` (stage NEW, `githubUrl`/`location`, normaliseEmail, toggle-driven screening send, `?priority=`), `src/app/api/candidates/import/route.ts` (new columns, toggle), `src/app/api/settings/route.ts` (+ `autoSendScreeningOnCreate`, `timezone`) | Depends on P4-1, P4-3 (`sendActionEmail`) |
| P4-7: Feedback + decision API | BE | `src/lib/pipeline/feedback-aggregate.ts`, `src/app/api/applications/[id]/feedback/route.ts`, `src/app/api/applications/[id]/feedback/[fid]/route.ts`, `src/app/api/applications/[id]/decision/route.ts`, `src/app/api/applications/[id]/route.ts` GET include (`feedbacks`, `formResponse`, `feedbackSummary`, `wasInterviewed`) | Depends on P4-1, P4-2 |
| P4-8: Job page UI | FE | `src/app/(admin)/jobs/[id]/page.tsx`, `src/components/jobs/candidates-table.tsx` (checkboxes + bulk bar), `src/components/jobs/process-card.tsx`, `src/components/jobs/job-form.tsx` (+ process fields), `src/app/(admin)/jobs/new/page.tsx` (blank tab real; "From Drive" tab stub), `src/components/jobs/drive-panel.tsx` (Phase 5 stub card), `src/components/jobs/sync-button.tsx` (disabled stub), `src/app/(admin)/jobs/[id]/sync/page.tsx` (stub card), `src/components/applications/stage-badge.tsx` | Depends on P4-3, P4-4 |
| P4-9: Application page UI | FE | `src/app/(admin)/applications/[id]/page.tsx`, `src/components/applications/{stage-select,email-actions,timeline-dates,feedback-panel,hiring-decision,form-responses,email-log}.tsx`, `src/components/applications/drive-links.tsx` (stub), `src/components/applications/sync-conflicts-card.tsx` (stub), `src/components/candidates/recruiter-notes-panel.tsx` (replaces `manual-score-panel.tsx`, which is deleted) | Depends on P4-2, P4-3, P4-7 |
| P4-10: Candidate pages UI | FE | `src/app/(admin)/candidates/page.tsx` (priority/follow-up columns + filters), `src/app/(admin)/candidates/[id]/page.tsx`, `src/components/candidates/{profile-header,profile-details-form,upload-form,import-form}.tsx` | Depends on P4-5, P4-6 |
| P4-11: Templates, settings, pipeline, dashboard UI | FE | `src/app/(admin)/email-templates/page.tsx` + `src/components/email/template-editor.tsx` (6 templates, 7 variables, preview), `src/app/(admin)/settings/page.tsx` (Process section; Google section stub), `src/app/(admin)/pipeline/page.tsx` + `src/components/pipeline/kanban.tsx` (8 columns, interviewAt dialog), `src/app/(admin)/dashboard/page.tsx` (new stats, follow-ups due; "Sync all" stub) | Depends on P4-2, P4-3 |
| P4-12: Tests | TEST | `tests/unit/pipeline/{transitions,feedback-aggregate}.test.ts`, `tests/unit/email/{render-template,actions}.test.ts`, `tests/unit/ai/{parse-resume,score-application}.test.ts` (updated schemas), `tests/integration/api/{jobs,candidates,email,settings}.test.ts` (updated), `tests/integration/api/{applications-stage,feedback,email-actions,profile}.test.ts` (new), `tests/integration/e2e/smoke.spec.ts` (journey below) | Depends on all P4 slices |

**Gate:**
```bash
pnpm prisma migrate deploy
pnpm prisma db seed
pnpm test:run
pnpm playwright test
```
Run against: real LLM (`OPENAI_API_KEY` from `.env`), the SQLite test DB the harness provisions (`prisma/test.db`), SMTP mocked (nodemailer-mock) in integration, real SMTP test inbox in E2E. The E2E smoke must assert: after "Send screening email" the stage badge reads "Screening Sent" and the Email Log shows "Screening email · Sent"; after adding two feedbacks (ratings 3 and 4) the panel shows "Average rating 3.5 / 4"; the `/apply/...` URL returns 404.

Integration tests must include: transition matrix (every allowed pair passes, every other pair → `INVALID_TRANSITION`/`TERMINAL_STAGE`); migration check — seed an application with `stage = "APPLIED"` via raw SQL before `migrate deploy` in a dedicated test and assert it reads back as `NEW`; `sendActionEmail("REJECTION")` picks `REJECTION_POST_INTERVIEW` when a StageHistory row with `toStage = INTERVIEW_SCHEDULED` exists, else `REJECTION_PRE_INTERVIEW`; `parseResume` leaves a field listed in `adminEditedFields` unchanged; bulk send returns `sent = 3` for three NEW applications and `skipped[0].reason = "STAGE_NOT_ELIGIBLE"` for a SHORTLISTED one.

**How the admin tests it:**
1. Pull the branch, run `pnpm prisma migrate deploy && pnpm prisma db seed && pnpm dev`; log in. Existing candidates now show stages "New" / "Form Filled" instead of "Applied" / "Screening".
2. Email Templates: six cards are listed with the org subjects ("Next Step in Your Application – {{role_title}}", …) and the smallTech sign-off; "Preview" renders sample values.
3. Job page → Process card: paste the forms.gle link and the Calendly link → Save. The "cannot send" warning disappears.
4. Upload a resume → candidate is "New"; **no email was sent** (Email Log empty). Profile shows the new fields (employer, degree, institution, CGPA, languages, tools, projects) where the resume has them.
5. Job page → select 2–3 New candidates → "Send screening email (3)" → confirm → toast "Sent 3"; each is now "Screening Sent"; the test inbox has the screening email with the form link.
6. Application page → "Send form reminder" → reminder arrives. Move stage to Shortlisted → shortlist email with the Calendly link arrives automatically.
7. Stage → Interview Scheduled → date/time dialog → "Send interview reminder" → email contains the formatted date in Asia/Kolkata.
8. Feedback panel → add feedback for Sai (4, Programming 8, notes), Vivek (3, notes), Gunjan (3) → average 3.33, three cards. Hiring decision → Hire + "Also move stage" → stage Hired, decidedAt set.
9. On another candidate at Form Filled, "Send rejection" → dialog says "Pre-interview rejection" → send → stage Rejected, email in inbox. On an interviewed candidate the dialog says "Post-interview rejection".
10. Candidate page → edit "Institution" → Save → lock icon appears; "Re-parse resume" keeps your value; "Re-parse (overwrite)" replaces it.
11. Settings → turn on "Send screening email automatically" → upload a candidate → they land in "Screening Sent" with the email logged. Turn it back off.
12. `/apply/anything` returns the Next.js 404 page; the job page has no "Screening Form" button. Drive panel, Sync buttons, Drive card, "From Drive" tab, `/jobs/[id]/sync` and the Google settings section show "Available in Phase 5".

---

### Phase 5 — Google Drive Two-Way Sync

**Goal:** Drive is the source of truth and the ATS syncs with it on demand: a one-time Google connection (OAuth as the folder-owning Workspace user), the `drive` storage adapter, job ↔ folder linking with tab pickers, a pure column-mapping + three-way-merge engine, sync pull (the first sync imports the AI Engineer tracker, resumes and feedback docs), sync push (stages, dates, profile fields, AI columns, new rows), feedback-doc parsing, doc mirroring, and the sync UI with report and conflicts. No stubs remain.

**Capabilities delivered:** #23 Google connection + libs, #24 Drive storage adapter, #25 folder linking + tab pickers + create-from-Drive, #26 mapping + merge engine, #27 sync pull, #28 sync push, #29 feedback-doc parsing, #30 doc mirroring, #31 sync surfaces. (9 capabilities.)

**Slices (independent unless noted):**

| Slice | Owner | Paths | Notes |
|---|---|---|---|
| P5-1: Google connection + client libs | BE | `package.json` (+ `googleapis`, script `sync:drive`), `src/lib/config.ts` (+ `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TEST_*`, `STORAGE_TYPE` "drive" + refinement), `.env.example`, `prisma/schema.prisma` + `prisma/migrations/<ts>_phase5_drive_sync/` (all P5 columns + `SyncRun`/`SyncSnapshot`/`SyncConflict`), `src/types/prisma-json.ts` (sync types), `tests/setup.ts` (truncate list), `src/lib/crypto.ts`, `src/lib/google/{auth,drive,sheets,docs}.ts`, `src/app/api/google/oauth/{start,callback}/route.ts`, `src/app/api/google/{disconnect,status,root-folders}/route.ts`, `src/app/api/settings/route.ts` (+ `hiringRootFolderId`, `google` block), `scripts/print-google-refresh-token.ts` | **P5-2…P5-9 depend on this** (schema + auth). Consent screen Internal; scopes drive, spreadsheets, documents, userinfo.email; `access_type=offline`, `prompt=consent`. |
| P5-2: Drive storage adapter | BE | `src/lib/files/storage.ts` (drive adapter, `SaveFileOptions`, async `getFileUrl`, `isDriveKey`, `buildDriveFilename`, replace-on-reupload), `src/app/api/candidates/route.ts` + `src/app/api/candidates/[id]/resume/route.ts` (pass folder + filename + existing file id; set `resumeDriveFileId`), `src/app/api/candidates/[id]/route.ts` (`driveLinks`; trash on delete; `sheetRowsRetained`) | Depends on P5-1 |
| P5-3: Job ↔ Drive linking + tabs + create-from-Drive | BE | `src/lib/google/link-job-folder.ts` (incl. `detectTabs` wiring), `src/app/api/jobs/[id]/link-drive/route.ts`, `src/app/api/jobs/[id]/sheet-tabs/route.ts`, `src/app/api/jobs/from-drive/route.ts`, `src/app/api/jobs/route.ts` (POST with `driveFolderId`; `syncReady`, `lastSyncSummary`), `src/app/api/jobs/[id]/route.ts` (`driveLinks`, sheet/tab fields on PUT with distinct-tab validation) | Depends on P5-1 (`detectTabs` itself lives in P5-4's `columns.ts`; P5-3 imports it — build P5-4 first or stub `detectTabs` until it lands) |
| P5-4: Column mapping + merge engine (pure) | BE | `src/lib/google/sync/columns.ts` (`FIELD_SPECS` for both tabs, aliases, `STATUS_VOCAB`, `ATS_COLUMNS`, `resolveHeaders`, `detectTabs`, `normaliseCell`, `cellsEqual`, `atsToCell`, `cellToPatch`, date parse/format), `src/lib/google/sync/merge.ts` (`mergeRow`, `hashRow`), `src/lib/google/sync/resumes.ts`, `src/lib/google/sync/docs-match.ts`, `src/lib/names.ts`, `tests/fixtures/sheets/{tracker-template,merge-cases}.json`, `tests/unit/google/{columns,merge,resumes,docs-match,names}.test.ts` | **Independent of Google I/O** (no Prisma, no googleapis); P5-5/P5-6 depend on it. Ships with its own unit tests (every merge case in data.md → Merge rules, every column in the mapping table round-trips `fromSheet → toSheet`). |
| P5-5: Sync pull | BE | `src/lib/google/sync/pull.ts` (`readSheet`, `matchRows`, `applyPulls`, `pullFormResponses`, `pullResumes`, `pullDocs`, `runAi`), `src/lib/google/sync/snapshot.ts`, `src/lib/google/sync/index.ts` (`syncJob` orchestration steps 0–8, 10–11; `syncAll`; `SyncInProgressError`; progressive report), `src/app/api/jobs/[id]/sync/route.ts`, `src/app/api/jobs/[id]/sync-runs/route.ts`, `src/app/api/jobs/[id]/sync-conflicts/route.ts`, `src/app/api/sync/route.ts`, `src/app/api/sync-runs/[id]/route.ts`, `src/app/api/sync-conflicts/[id]/reapply/route.ts`, `src/app/api/internal/sync/route.ts`, `src/app/api/applications/[id]/archive/route.ts`, `src/app/api/applications/route.ts` + `[id]/route.ts` (`includeArchived`, `sync` block, `driveLinks.sheetRow`), `scripts/sync-drive.ts` | Depends on P5-1, P5-4, P5-7 (`parseFeedbackDoc`); calls P4 `applyTransition`-free direct stage writes, `parseResume`, `scoreApplication`. Push step is a no-op hook until P5-6 lands. |
| P5-6: Sync push | BE | `src/lib/google/sync/push.ts` (`planPushes`, `ensureAtsColumns`, `writePushes`, row append + index capture), `src/lib/google/sheets.ts` write helpers (`batchWriteCells`, `appendRows`, `appendHeaderColumns`), wiring of step 9 in `src/lib/google/sync/index.ts` | Depends on P5-1, P5-4, P5-5 (shares `SyncContext`; owns only `push.ts` + the sheets write helpers + the step-9 call site) |
| P5-7: Feedback doc parsing (AI) | AI | `src/prompts/parse-feedback-doc.txt`, `src/lib/ai/parse-feedback-doc.ts` (incl. marker pre-check), `tests/fixtures/docs/*.txt`, `tests/unit/ai/parse-feedback-doc.test.ts` | Independent (pure function over text) |
| P5-8: Doc mirroring | BE | `src/lib/google/mirror-feedback-doc.ts` (marker line, `feedbackDocParsedModifiedTime` update), `src/lib/google/create-submission-doc.ts`, `src/app/api/applications/[id]/submission-doc/route.ts`, `src/app/api/applications/[id]/feedback-doc/route.ts`, hooks in `src/app/api/applications/[id]/feedback/route.ts`, `feedback/[fid]/route.ts`, `decision/route.ts` (fire-and-forget mirror) | Depends on P5-1 |
| P5-9: UI — sync surfaces, Drive panel, settings, create-from-Drive | FE | `src/components/jobs/{drive-panel,tab-picker,sync-button,sync-report,sync-runs-table,create-from-drive}.tsx` (real), `src/app/(admin)/jobs/[id]/sync/page.tsx` (real), `src/app/(admin)/jobs/[id]/page.tsx` (sync line), `src/app/(admin)/jobs/page.tsx` + `dashboard/page.tsx` ("Sync all", sync column/strip), `src/app/(admin)/jobs/new/page.tsx` ("From Drive" tab real), `src/components/applications/{sync-status-badge,sync-conflicts-card,drive-links}.tsx` (real), `src/components/applications/feedback-panel.tsx` (doc footer), `src/components/candidates/profile-header.tsx` ("Open in Drive", sheet row), `src/components/candidates/profile-details-form.tsx` (sheet icons, force-reparse warning), `src/components/settings/google-connection-card.tsx`, `src/app/(admin)/settings/page.tsx` (Google Workspace section), `src/app/(admin)/layout.tsx` (not-connected banner), `src/app/(admin)/applications/[id]/page.tsx`, `src/app/(admin)/pipeline/page.tsx` (sync button per job, pending dot) | Depends on P5-3, P5-5, P5-6, P5-8 |
| P5-10: Tests | TEST | `tests/unit/crypto.test.ts`, `tests/unit/google/auth-refresh.test.ts` (googleapis mocked: refresh when expiring, persistence of rotated token, `invalid_grant` → disconnect), `tests/unit/files/storage-drive.test.ts` (googleapis mocked), `tests/integration/api/google-oauth.test.ts` (start sets state + redirects; callback rejects bad state; status shape), `tests/integration/api/link-drive.test.ts`, `tests/integration/api/sync-round-trip.test.ts` (real Google against a fresh copy of the sandbox template sheet + sandbox folder; `describe.skipIf(!GOOGLE_TEST_REFRESH_TOKEN)`), `tests/integration/e2e/smoke.spec.ts` (Drive journey) | Depends on all P5 slices |

**Gate:**
```bash
pnpm prisma migrate deploy
pnpm test:run
pnpm playwright test
```
Run against: real LLM, the SQLite test DB the harness provisions, real Google APIs through the OAuth client using `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` + `GOOGLE_TEST_REFRESH_TOKEN` (the test harness writes that token, encrypted, into the test DB's `OrgSettings` before Google tests), `GOOGLE_TEST_FOLDER_ID` (a sandbox folder owned by the connected account containing `Candidate Resumes/` with one PDF named `Test Candidate - Resume.pdf` plus a `Test Candidate - Resume (1).pdf` copy with a newer modifiedTime, `Candidate Submissions/` with one doc, `Candidate Feedbacks/` with three docs titled `Test Candidate - Feedback` (three interviewer sections), `Nobody Known - Feedback`, and `Ats Authored - Feedback` containing the marker line) and `GOOGLE_TEST_SHEET_ID` (a **template** copy of the AI Engineer tracker with 12 rows on the master tab, 10 on status, 8 on responses — including one email present in responses but not in master, one row with a blank Status, one with Status "On Hold", one candidate `test.candidate@example.com` matching the sandbox docs, and **no** ATS columns). The round-trip test copies the template into the sandbox folder in `beforeAll` and trashes the copy in `afterAll`. `STORAGE_TYPE=drive` in E2E.

Integration tests must assert values, not shapes:
- **Dry run** on the fresh copy: `pulledCreated = 12`, `pushed = 0`, `conflicts = 0`, `detail.formResponses.created = 8`, `unmatchedFormRows.length = 1`, `detail.push.columnsAdded` equals `["AI Score","AI Score Breakdown","ATS Link","Last Synced"]` (planned), `unmatchedDocs` contains the `Nobody Known` doc, `detail.docs.skippedAtsAuthored = 1`, and the DB has 0 applications afterwards.
- **First real sync**: same counts; the "On Hold" row reads back `stage = "ON_HOLD"`, the blank-status row `"NEW"`; the master tab's header row now ends with the four ATS columns and every data row has a non-empty `ATS Link` and `Last Synced`; the test candidate's `resumeDriveFileId` is the **newer** `(1)` file and `rawResumeText` is non-null; `feedbacks.length = 3` with every `rating ∈ [1,4]` and names `{Sai, Vivek, Gunjan}`; `SyncSnapshot` count = 12.
- **Second sync** immediately: `pulledCreated = 0`, `pulledUpdated = 0`, `pushed = 0`, `conflicts = 0`, `apiCalls ≤ 6`.
- **Round trip, sheet → ATS**: the test writes `Shortlisted` into the status tab's Status cell of row 3 and `Acme Corp` into the master tab's `Current Employer` of the same candidate via the Sheets API → sync → `stage = "SHORTLISTED"` with a StageHistory note starting `Synced from Drive`, `profile.currentEmployer = "Acme Corp"`, `adminEditedFields` contains `currentEmployer`, `EmailLog` count unchanged (no email sent).
- **Round trip, ATS → sheet**: the test sets another application's stage to `SCREENING_SENT` via `PUT /api/applications/[id]/stage` and `priority = HIGH` via `PUT /api/candidates/[id]` → sync → `pushed = 1`; reading the sheet back shows `Screening Sent`, a `Screening Sent Date` equal to today (`dd/MM/yyyy`), and `Priority = High`.
- **True conflict**: the test sets `Candidate.location = "Pune"` via the API and writes `Mumbai` into the sheet's `Current Location` for the same row → sync → `conflicts = 1`, the ATS `location = "Mumbai"`, `SyncConflict { field: "location", atsValue: "Pune", sheetValue: "Mumbai" }`, and the sheet still reads `Mumbai`. Then `POST /api/sync-conflicts/[id]/reapply` → ATS `location = "Pune"` → next sync `pushed = 1` and the sheet reads `Pune`.
- **Row deleted**: the test deletes master row 5 (and its status row) → sync → `archived = 1`, that application has `archivedAt` set and `archivedReason = "ROW_DELETED"`, `GET /api/applications` omits it and `?includeArchived=true` includes it.
- **Email changed**: the test edits the email cell of row 6 → sync → `emailChanged.length = 1`, the old application archived with `EMAIL_CHANGED`, a new application with the new email created (`pulledCreated = 1`).
- **ATS-created candidate**: `POST /api/candidates` with `STORAGE_TYPE=drive` (a PDF) → the returned key starts with `drive:` and `drive.getFile` returns the name `<First> <Last> - Resume.pdf` inside the sandbox `Candidate Resumes/` → sync → `detail.push.masterRowsAppended = 1`, `statusRowsAppended = 1`, the new master row's `Resume Link` cell contains the file ID, `AI Score` is an integer 0–100, and a snapshot exists for it.
- **Form response**: the test appends a responses row for an existing `SCREENING_SENT` application → sync → `detail.formResponses.created = 1`, stage `FORM_FILLED`, `score.includedFormAnswers = true`, and the status tab's `Screening Form Filled` cell reads `Yes`.
- **Feedback doc changed**: the test appends a fourth interviewer section to `Test Candidate - Feedback` → sync → `detail.docs.feedbackDocsParsed = 1`, `feedbacks.length = 4`; a sync without changes → `skippedUnchanged ≥ 1`, no LLM call (asserted via the run's `aiFeedbackCalls = 0` log field captured through the pino test transport).
- **Not connected**: with the Google fields cleared, `POST /api/jobs/[id]/sync` → 409 `GOOGLE_NOT_CONNECTED`; `GET /api/google/status` → `connected = false`.

**How the admin tests it:**
1. **Create the OAuth client (one time, in the Cloud Run GCP project):** APIs & Services → OAuth consent screen → User type **Internal** → app name "Zer0-ATS" → save. Enable the **Google Drive API**, **Google Sheets API** and **Google Docs API**. Credentials → Create credentials → OAuth client ID → type **Web application** → Authorized redirect URIs: `http://localhost:3100/api/google/oauth/callback` **and** `https://hiring.smalltech.in/api/google/oauth/callback` → copy the client ID and secret into `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) and the Cloud Run env. Restart `pnpm dev`.
2. Settings → Google Workspace → "Connect Google" → sign in as **admin@smalltech.in** (the account that owns the `Hiring` folder and the tracker sheet — no sharing step is needed) → accept the four permissions → you land back on Settings with "Connected as admin@smalltech.in" and the scope chips. Paste the Hiring folder ID (`1c_lZaHfevBdFPsLjtoHD1UpgmMWZr_-H`) → "Check access" → "Reachable: Hiring".
3. Jobs → New → "From Drive" → pick `AI Engineer` → Create. The job page's Drive panel lists Role folder, Candidate Resumes, Candidate Submissions, Candidate Feedbacks, JD doc with working "Open" links; the Tracker sheet section shows the sheet and the three tab pickers pre-selected (responses = "Form Responses 1", master = the tab with Recruiter Notes, status = the tab with Screening Form Filled). Confirm → Save → "Sync-ready ✓". Fill the Process card links if not already set.
4. Job page → Sync dropdown → **Dry run** → the report slide-over shows "would create ≈ 43", form responses ≈ 38, resumes linked ≈ 41 (duplicates skipped listed), submission/feedback docs matched, unmatched docs, and "Columns to add: AI Score, AI Score Breakdown, ATS Link, Last Synced". Nothing changed in the sheet or ATS.
5. **Sync with Drive** (real). Open the sheet: the master tab now has the four new columns at the far right, filled; nothing else moved. Open a few candidates in the ATS: profile fields from the sheet (lock icons), stage matching the tracker's Status, dates, form answers, and for interviewed candidates the parsed feedback cards ("from Drive doc") and the `<Name> - Feedback` link. Sync again → toast "Pulled 0 · Pushed 0 · 0 conflicts".
6. **Sheet → ATS:** in the sheet, change one candidate's Status to `On Hold` and add a line to their Recruiter Notes → Sync → the ATS shows On Hold (timeline: "Synced from Drive (row N)") and the notes; no email was sent.
7. **ATS → sheet:** in the ATS, set another candidate's Priority to High and move a third to Shortlisted (shortlist email goes out) → Sync → the sheet shows `High`, `Shortlisted` and today's date in Screening Sent Date / the status tab.
8. **Conflict:** edit the same candidate's Current Employer in both the sheet and the ATS to different values → Sync → toast "1 conflict"; the ATS shows the sheet's value; `/jobs/[id]/sync` lists the conflict with both values; "Re-apply ATS value" → Sync → the sheet now has the ATS value.
9. **Deleted row / changed email:** delete a test row in the sheet → Sync → the candidate disappears from lists, shows under "Show archived" as "Archived — row removed from sheet". Fix a typo in another row's email → Sync → report lists the email change; the old application is archived and a new one exists.
10. `STORAGE_TYPE=drive`: upload a new resume in the ATS → within seconds it appears in `Hiring/AI Engineer/Candidate Resumes/` as `<First> <Last> - Resume.pdf`; "Open in Drive" opens it; the candidate shows "Not in sheet yet". Sync → a new row appears at the bottom of the master and status tabs with the Resume Link, profile columns, AI Score and ATS Link. Upload again for the same candidate → the file is replaced, no `(1)` copy.
11. Submit the Google Form with a test candidate's email → Sync → "1 form response"; the application is Form Filled with the answers shown, "Includes form answers" on the score, and `Yes` in the status tab's Screening Form Filled.
12. Application page → "Create submission doc" → a doc named after the candidate appears in `Candidate Submissions/` with the assignment paragraph and the startup-idea answer. Add feedback in the ATS → the `<Name> - Feedback` doc is written within ~30 s (ends with "Updated from Zer0-ATS on …"). Have an interviewer write a fresh feedback doc for another candidate (no marker) → Sync → their feedback cards appear "from Drive doc".
13. Dashboard → "Sync all with Drive" → one toast per open, sync-ready job; jobs without tabs configured are listed as skipped.
14. Settings → "Disconnect" → the banner "Google is not connected" appears; Sync buttons are disabled; "Connect Google" restores everything without re-linking jobs.
15. Optional: create the Cloud Scheduler job (README) hitting `POST /api/internal/sync` every 2 hours; verify a run with `trigger = Scheduled` appears in `/jobs/[id]/sync` history.
16. No page shows an "Available in Phase 5" stub.

---

## Phase Gate Summary

| Phase | Gate command | Real services required |
|---|---|---|
| Scaffold | `pnpm vitest run tests/unit/smoke.test.ts` | SQLite (dev) |
| Phase 1 | `pnpm prisma migrate deploy && pnpm vitest run && pnpm playwright test tests/integration/e2e/smoke.spec.ts` | Postgres (test), OpenAI-compat LLM, local FS |
| Phase 2 | `pnpm prisma migrate deploy && pnpm vitest run && pnpm playwright test` | Postgres (test), OpenAI-compat LLM, SMTP (test inbox) |
| Phase 3 | `pnpm prisma migrate deploy && pnpm vitest run && pnpm playwright test` | Postgres (test), OpenAI-compat LLM, SMTP (test inbox) |
| Phase 4 | `pnpm prisma migrate deploy && pnpm prisma db seed && pnpm test:run && pnpm playwright test` | SQLite test DB (as provisioned by `tests/setup.ts`), OpenAI-compat LLM, SMTP (test inbox in E2E) |
| Phase 5 | `pnpm prisma migrate deploy && pnpm test:run && pnpm playwright test` | SQLite test DB, OpenAI-compat LLM, SMTP, Google Drive/Sheets/Docs via the OAuth client (`GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` + `GOOGLE_TEST_REFRESH_TOKEN`) against `GOOGLE_TEST_FOLDER_ID` and a fresh copy of `GOOGLE_TEST_SHEET_ID`; `STORAGE_TYPE=drive` in E2E |

> **Assumed:** Phases 1–3 rows above record the original intent ("Postgres (test)"); the implemented harness runs on SQLite, and Phase 4/5 gates state that honestly. A pre-deploy Postgres run (`DATABASE_PROVIDER=postgresql DATABASE_URL=… pnpm prisma migrate deploy && pnpm test:run`) is the production-engine check.
