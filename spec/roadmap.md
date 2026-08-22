# Roadmap: Zer0-ATS

## Product

AI-driven applicant tracking for a single non-profit HR admin: upload resumes, get AI-scored profiles, manage a hiring pipeline, send screening and shortlist emails via SMTP, collect screening form answers from candidates.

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

## Out of Scope (all phases)

- Gmail inbox monitoring.
- Native calendar (Calendly URL embed only).
- Multi-user authentication; the system is single-admin.
- Candidate portal with login.
- Automated rejection emails.
- Bulk resume file upload (single upload + CSV metadata import only).
- Scanned / image-based PDF parsing.
- Multi-tenancy, billing.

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

## Phase Gate Summary

| Phase | Gate command | Real services required |
|---|---|---|
| Scaffold | `pnpm vitest run tests/unit/smoke.test.ts` | SQLite (dev) |
| Phase 1 | `pnpm prisma migrate deploy && pnpm vitest run && pnpm playwright test tests/integration/e2e/smoke.spec.ts` | Postgres (test), OpenAI-compat LLM, local FS |
| Phase 2 | `pnpm prisma migrate deploy && pnpm vitest run && pnpm playwright test` | Postgres (test), OpenAI-compat LLM, SMTP (test inbox) |
| Phase 3 | `pnpm prisma migrate deploy && pnpm vitest run && pnpm playwright test` | Postgres (test), OpenAI-compat LLM, SMTP (test inbox) |
