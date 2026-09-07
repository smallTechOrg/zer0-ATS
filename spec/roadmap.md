# Roadmap: Zer0-ATS

## Product

AI-driven applicant tracking for a single non-profit HR admin: upload resumes, get AI-scored profiles, manage the org's real hiring pipeline (screening email → Google Form → shortlist → panel interview → feedback → decision), send all seven org emails via SMTP, and use the team's Google Drive `Hiring/` folder as the storage backend — with a one-time import of the existing AI Engineer tracker.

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
| 23 | Google service-account integration (auth, Drive/Sheets/Docs libs, status check, Hiring root folder) | Phase 5 |
| 24 | Drive storage adapter (`STORAGE_TYPE=drive`): resumes uploaded into the job's `Candidate Resumes/`, "Open in Drive" | Phase 5 |
| 25 | Job ↔ Drive folder linking (discover/create subfolders, detect JD doc + tracker sheet) and "Create job from Drive" | Phase 5 |
| 26 | Google Form response sync (manual button + Cloud Scheduler internal route): match by email, store answers, FORM_FILLED, AI re-score | Phase 5 |
| 27 | One-time Drive import (3 sheet tabs + resumes + submission/feedback docs, LLM-parsed feedback) with dry-run and report, API + CLI | Phase 5 |
| 28 | Drive mirroring: feedback → `<Name> - Feedback` doc; "Create submission doc" pre-filled with assignment + startup idea | Phase 5 |

## Out of Scope (all phases)

- Gmail inbox monitoring.
- Native calendar (Calendly URL only; interview date/time entered manually).
- Multi-user authentication; the system is single-admin (interviewer names are free text).
- Candidate portal with login; any ATS-hosted candidate-facing page after Phase 4.
- Hosting/building the screening form (Google Forms stays); writing back to the tracker spreadsheet.
- Automated rejection emails (always an explicit admin action).
- Bulk resume file upload (single upload + CSV metadata import + Drive import only).
- Scanned / image-based PDF parsing.
- OAuth user sign-in with Google (service account only).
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

**Labelled stubs in Phase 4 (real in Phase 5):** Drive panel on `/jobs/[id]`; Drive card on `/applications/[id]`; "Import from Drive" button; "From Drive" tab on `/jobs/new`; Google Workspace section in `/settings`; "Sync to Drive" / "Create submission doc" buttons.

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
| P4-8: Job page UI | FE | `src/app/(admin)/jobs/[id]/page.tsx`, `src/components/jobs/candidates-table.tsx` (checkboxes + bulk bar), `src/components/jobs/process-card.tsx`, `src/components/jobs/job-form.tsx` (+ process fields), `src/app/(admin)/jobs/new/page.tsx` (blank tab real; "From Drive" tab stub), `src/components/jobs/drive-panel.tsx` (Phase 5 stub card), `src/components/applications/stage-badge.tsx` | Depends on P4-3, P4-4 |
| P4-9: Application page UI | FE | `src/app/(admin)/applications/[id]/page.tsx`, `src/components/applications/{stage-select,email-actions,timeline-dates,feedback-panel,hiring-decision,form-responses,email-log}.tsx`, `src/components/applications/drive-links.tsx` (stub), `src/components/candidates/recruiter-notes-panel.tsx` (replaces `manual-score-panel.tsx`, which is deleted) | Depends on P4-2, P4-3, P4-7 |
| P4-10: Candidate pages UI | FE | `src/app/(admin)/candidates/page.tsx` (priority/follow-up columns + filters), `src/app/(admin)/candidates/[id]/page.tsx`, `src/components/candidates/{profile-header,profile-details-form,upload-form,import-form}.tsx` | Depends on P4-5, P4-6 |
| P4-11: Templates, settings, pipeline, dashboard UI | FE | `src/app/(admin)/email-templates/page.tsx` + `src/components/email/template-editor.tsx` (6 templates, 7 variables, preview), `src/app/(admin)/settings/page.tsx` (Process section; Google section stub), `src/app/(admin)/pipeline/page.tsx` + `src/components/pipeline/kanban.tsx` (8 columns, interviewAt dialog), `src/app/(admin)/dashboard/page.tsx` (new stats, follow-ups due) | Depends on P4-2, P4-3 |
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
12. `/apply/anything` returns the Next.js 404 page; the job page has no "Screening Form" button. Drive panel, Drive card, Import button, "From Drive" tab and Google settings show "Available in Phase 5".

---

### Phase 5 — Google Drive Integration + Migration

**Goal:** Drive becomes the storage backend and the existing AI Engineer pipeline is imported: service-account auth, Drive/Sheets/Docs libraries, the `drive` storage adapter, job ↔ folder linking and "Create job from Drive", scheduled + manual Google Form response sync, the idempotent Drive import with dry-run and report (API + CLI), and feedback/submission doc mirroring. No stubs remain.

**Capabilities delivered:** #23 Google auth + libs, #24 Drive storage adapter, #25 folder linking + create-from-Drive, #26 form sync, #27 import + report, #28 doc mirroring. (6 capabilities.)

**Slices (independent unless noted):**

| Slice | Owner | Paths | Notes |
|---|---|---|---|
| P5-1: Google auth + client libs | BE | `package.json` (+ `googleapis`), `src/lib/config.ts` (+ `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_TEST_FOLDER_ID`, `GOOGLE_TEST_SHEET_ID`, `STORAGE_TYPE` "drive" + refinement), `.env.example`, `src/lib/google/{auth,drive,sheets,docs}.ts`, `src/app/api/google/status/route.ts`, `src/app/api/google/root-folders/route.ts`, `src/app/api/settings/route.ts` (+ `hiringRootFolderId`) | **P5-2…P5-7 depend on this.** |
| P5-2: Drive storage adapter | BE | `src/lib/files/storage.ts` (drive adapter, `SaveFileOptions`, async `getFileUrl`, `isDriveKey`, `buildDriveFilename`), `src/app/api/candidates/route.ts` + `src/app/api/candidates/[id]/resume/route.ts` (pass folder + filename; set `resumeDriveFileId`), `src/app/api/candidates/[id]/route.ts` (`driveLinks`; trash on delete) | Depends on P5-1 |
| P5-3: Job ↔ Drive linking | BE | `src/lib/google/link-job-folder.ts`, `src/app/api/jobs/[id]/link-drive/route.ts`, `src/app/api/jobs/from-drive/route.ts`, `src/app/api/jobs/route.ts` (POST with `driveFolderId`), `src/app/api/jobs/[id]/route.ts` (`driveLinks`, Drive fields on PUT) | Depends on P5-1 |
| P5-4: Form response sync | BE | `src/lib/google/sync-form-responses.ts`, `src/app/api/jobs/[id]/sync-form-responses/route.ts`, `src/app/api/internal/sync-form-responses/route.ts` | Depends on P5-1 (uses P4 `applyTransition`, `scoreApplication`) |
| P5-5: Feedback doc parsing (AI) | AI | `src/prompts/parse-feedback-doc.txt`, `src/lib/ai/parse-feedback-doc.ts`, `tests/fixtures/docs/*.txt`, `tests/unit/ai/parse-feedback-doc.test.ts` | Independent (pure function over text) |
| P5-6: Drive import + CLI | BE | `src/lib/names.ts`, `src/lib/google/import/{index,master-tab,status-tab,responses-tab,resumes,docs-match,status-map}.ts`, `src/app/api/jobs/[id]/import-from-drive/route.ts`, `src/app/api/jobs/[id]/import-runs/route.ts`, `scripts/import-drive.ts`, `package.json` script `import:drive`, `tests/fixtures/sheets/*.json` | Depends on P5-1, P5-5 |
| P5-7: Doc mirroring | BE | `src/lib/google/mirror-feedback-doc.ts`, `src/lib/google/create-submission-doc.ts`, `src/app/api/applications/[id]/submission-doc/route.ts`, `src/app/api/applications/[id]/feedback-doc/route.ts`, hooks in `src/app/api/applications/[id]/feedback/route.ts`, `feedback/[fid]/route.ts`, `decision/route.ts` (fire-and-forget mirror) | Depends on P5-1 |
| P5-8: UI — job Drive panel, create-from-Drive, import page | FE | `src/components/jobs/drive-panel.tsx` (real), `src/components/jobs/create-from-drive.tsx`, `src/app/(admin)/jobs/new/page.tsx` ("From Drive" tab real), `src/app/(admin)/jobs/[id]/import/page.tsx`, `src/components/jobs/import-report.tsx`, `src/app/(admin)/jobs/[id]/page.tsx` ("Import from Drive" button real) | Depends on P5-3, P5-4, P5-6 |
| P5-9: UI — application/candidate Drive links, settings Google section | FE | `src/components/applications/drive-links.tsx` (real), `src/components/applications/feedback-panel.tsx` (doc footer), `src/components/candidates/profile-header.tsx` ("Open in Drive"), `src/app/(admin)/settings/page.tsx` (Google Workspace section), `src/app/(admin)/applications/[id]/page.tsx` | Depends on P5-2, P5-7 |
| P5-10: Tests | TEST | `tests/unit/google/{names,status-map,master-tab,docs-match}.test.ts`, `tests/unit/files/storage-drive.test.ts` (googleapis mocked), `tests/integration/api/{link-drive,sync-form-responses,import-from-drive}.test.ts` (real Google against the sandbox folder/sheet; `describe.skipIf` without credentials), `tests/integration/e2e/smoke.spec.ts` (Drive journey) | Depends on all P5 slices |

**Gate:**
```bash
pnpm prisma migrate deploy
pnpm test:run
pnpm playwright test
```
Run against: real LLM, the SQLite test DB the harness provisions, real Google APIs via `GOOGLE_SERVICE_ACCOUNT_JSON` with `GOOGLE_TEST_FOLDER_ID` (a sandbox folder shared with the service account, containing `Candidate Resumes/` with one PDF, `Candidate Submissions/` with one doc, `Candidate Feedbacks/` with two docs titled `Test Candidate - Feedback` and `Nobody Known - Feedback`) and `GOOGLE_TEST_SHEET_ID` (a copy of the AI Engineer tracker with 12 rows on the master tab, 10 on status, 8 on responses, including one email present in responses but not in master, one row with a blank Status, and one with Status "On Hold"). `STORAGE_TYPE=drive` in E2E.

Integration tests must assert values, not shapes: `import-from-drive` (dry run) returns `created = 12`, `formResponsesImported = 8`, `unmatchedFormRows.length = 1`, `unmatchedDocs` contains the `Nobody Known` doc; the real run then returns the same counts, a second real run returns `created = 0, updated = 12`; the "On Hold" row reads back as `stage = "ON_HOLD"` and the blank-status row as `"NEW"`; the candidate matched to `Test Candidate - Feedback` has `feedbacks.length ≥ 1` with every `rating ∈ [1,4]`; `sync-form-responses` after appending a row (test writes it via the Sheets API with `spreadsheets` write scope on the sandbox sheet only) reports `createdResponses = 1` and the application moves `SCREENING_SENT → FORM_FILLED` with `score.includedFormAnswers = true`; `link-drive` on a fresh sandbox subfolder reports `resumes.created = true`; uploading a resume with `STORAGE_TYPE=drive` returns a key starting with `drive:` and `drive.getFile` on it returns the name `<First> <Last> - Resume.pdf`.

**How the admin tests it:**
1. **Drive share step (one time):** Settings → Google Workspace shows the service-account email (from the JSON key locally, or the Cloud Run service account in prod). In Google Drive, share the `Hiring` folder (ID `1c_lZaHfevBdFPsLjtoHD1UpgmMWZr_-H`) with that email as **Editor**; in Google Sheets, share `AI Engineer Candidates` (ID `1faEXj35UdDf1fgM0Zph5aeFhDiuOIyljTCuyr2ktGmw`, owner admin@smalltech.in) with the same email as Editor. Paste the Hiring folder ID into Settings → "Check access" → "Reachable: Hiring".
2. Jobs → New → "From Drive" → pick `AI Engineer` → Create. The job page's Drive panel lists Role folder, Candidate Resumes, Candidate Submissions, Candidate Feedbacks, JD doc with working "Open" links; Sheet ID and tab "Form Responses 1" (or the actual name) are filled. Adjust the Process card links if not already set.
3. Job → "Import from Drive" → check the three tab selects match the sheet → **Dry run** → read the report (Created ≈ 43, form responses, resumes linked, unmatched docs list). Fix anything obvious in Drive, then **Run import**. Open a few candidates: profile fields from the sheet, stage matching the tracker's Status, dates, form answers, and for interviewed candidates the parsed feedback cards ("via Drive import") and `<Name> - Feedback` link. Run the import again → Created 0, Updated 43.
4. Set `STORAGE_TYPE=drive` (already the prod setting). Upload a new resume → within seconds it appears in `Hiring/AI Engineer/Candidate Resumes/` as `<First> <Last> - Resume.pdf`; "Open in Drive" on the candidate page opens it. Upload again for the same candidate → the file is replaced, no "(1)" copy.
5. Submit the Google Form yourself with a test candidate's email → click "Sync form responses" on the job → report "1 new response"; the application is Form Filled with the answers shown and "Includes form answers" on the score. Leave it and confirm the Cloud Scheduler job (every 15 min, `X-Internal-Secret`) picks up a second submission without clicking anything.
6. Application page → "Create submission doc" → a doc named after the candidate appears in `Candidate Submissions/` containing the assignment paragraph and the candidate's startup-idea answer; the button now says "Open".
7. Add or edit feedback → within ~30 s the `<Name> - Feedback` doc in `Candidate Feedbacks/` shows every interviewer's rating, criteria and notes plus the hiring decision; "Sync to Drive" forces it immediately.
8. Delete a test candidate → their resume moves to Drive Trash.
9. Remove the share on the sandbox folder and click "Check access" → clear error "not found or not shared with <service-account email>". Restore the share.
10. No page shows an "Available in Phase 5" stub.

---

## Phase Gate Summary

| Phase | Gate command | Real services required |
|---|---|---|
| Scaffold | `pnpm vitest run tests/unit/smoke.test.ts` | SQLite (dev) |
| Phase 1 | `pnpm prisma migrate deploy && pnpm vitest run && pnpm playwright test tests/integration/e2e/smoke.spec.ts` | Postgres (test), OpenAI-compat LLM, local FS |
| Phase 2 | `pnpm prisma migrate deploy && pnpm vitest run && pnpm playwright test` | Postgres (test), OpenAI-compat LLM, SMTP (test inbox) |
| Phase 3 | `pnpm prisma migrate deploy && pnpm vitest run && pnpm playwright test` | Postgres (test), OpenAI-compat LLM, SMTP (test inbox) |
| Phase 4 | `pnpm prisma migrate deploy && pnpm prisma db seed && pnpm test:run && pnpm playwright test` | SQLite test DB (as provisioned by `tests/setup.ts`), OpenAI-compat LLM, SMTP (test inbox in E2E) |
| Phase 5 | `pnpm prisma migrate deploy && pnpm test:run && pnpm playwright test` | SQLite test DB, OpenAI-compat LLM, SMTP, Google Drive/Sheets/Docs via `GOOGLE_SERVICE_ACCOUNT_JSON` + `GOOGLE_TEST_FOLDER_ID` + `GOOGLE_TEST_SHEET_ID`, `STORAGE_TYPE=drive` in E2E |

> **Assumed:** Phases 1–3 rows above record the original intent ("Postgres (test)"); the implemented harness runs on SQLite, and Phase 4/5 gates state that honestly. A pre-deploy Postgres run (`DATABASE_PROVIDER=postgresql DATABASE_URL=… pnpm test:run`) is the production-engine check.
