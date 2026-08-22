# Vision: Zer0-ATS

## Product in One Line

Zer0-ATS is a single-admin AI-driven applicant tracking tool for a non-profit hiring team: upload or bulk-import resumes, get AI-scored structured candidate profiles, manage a hiring pipeline with automated screening emails, and drive shortlisting through Calendly scheduling — all deployed on a single Cloud Run instance at hiring.smalltech.in.

## Problem

A non-profit HR admin manually reads every resume, copies contact details into a spreadsheet, writes bespoke screening emails, and loses track of where each candidate stands across multiple open roles (operations, research, programs, tech). There is no budget for enterprise ATS, and the team is too small for complex multi-user tooling.

## Solution

The admin uploads a resume (PDF or DOCX) — or bulk-imports a CSV of candidates — and Zer0-ATS does the rest: extracts a structured profile with AI, scores the candidate against the role's configurable criteria, sends an application confirmation email with a screening form link, and presents a full profile page (skills, experience, score breakdown by criterion, email history, form responses, stage timeline). Shortlisting with one click fires a Calendly email.

## Primary User

**Single admin / hiring manager** — creates jobs, configures scoring criteria and screening forms, uploads or imports candidates, reviews AI profiles, manages the pipeline stage by stage, and sends emails. There is no candidate-facing login; candidates receive a unique link to the screening form and fill it anonymously.

## Key User Journeys

### Journey 1 — Set up a role
1. Admin logs in with the app password (single-user session auth).
2. Creates a new Job: title + description (used by AI for relevance scoring).
3. Configures Scoring Criteria: required/preferred skills, minimum experience, minimum education, and criterion weights (skills %, experience %, education %, role-relevance %) that must sum to 100 %.
4. Opens the Screening Form builder: adds custom free-text questions for the role.
5. Verifies the "Application Received" email template is correct (editable, variable placeholders: `{{candidate_name}}`, `{{form_link}}`, `{{role_title}}`).

### Journey 2 — Single candidate upload
1. Admin opens a Job page, clicks "Add Candidate."
2. Uploads a PDF or DOCX resume; optionally attaches a cover letter.
3. AI parses the resume → builds structured profile (name, contact, skills, experience entries, education entries, summary).
4. AI scores the candidate on four criteria (skills match, experience years, education level, role relevance), applies configured weights, stores per-criterion breakdown.
5. Candidate lands in **Applied** stage; stage history records the entry with a timestamp.
6. Application Received email is sent automatically via SMTP; email log entry created.

### Journey 3 — CSV bulk import
1. Admin uploads a CSV (columns: firstName, lastName, email, phone, jobId).
2. System creates Candidate + Application records for each valid row (skips duplicates by email+jobId).
3. No resume is attached; AI parsing and scoring happen per-candidate when a resume is later uploaded.
4. Application Received emails are sent to each new candidate.

### Journey 4 — Screening
1. Admin reads the candidate profile, sees the AI score with per-criterion breakdown.
2. Adds manual notes and a subjective score (1–10).
3. Candidate receives the form link from the Application Received email, fills out the screening form at `hiring.smalltech.in/apply/[token]` (no login).
4. On submission: application moves to **Screening** automatically; AI re-scores incorporating form answers; the profile page reflects the updated score with `includedFormAnswers: true`.

### Journey 5 — Shortlisting and interview scheduling
1. Admin reviews form responses and updated score on the candidate profile.
2. Moves candidate to **Shortlisted** → system sends the Shortlist email containing the org's Calendly URL.
3. Candidate books via Calendly; admin manually moves to **Interview Scheduled** after confirmation.
4. After interview: moves to **Hired** or **Rejected**. No automated email for these terminal stages.

## Out of Scope (all phases)

- Gmail inbox monitoring (listed in brief as Phase 2+ future idea; not in this spec).
- Native calendar (Calendly URL embed only).
- Multi-user / role-based access; the system is single-admin.
- Candidate portal with login.
- Automated rejection emails.
- Bulk resume upload (only single-file upload + CSV metadata import).
- Scanned/image-based PDF parsing (text extraction only; scanned PDFs fail gracefully with a clear error).
- Billing, SaaS multi-tenancy.
- Interview scorecards or panel feedback.

## Success Metrics

- Admin can go from empty system to first AI-scored candidate profile in under 5 minutes.
- AI parsing extracts name, email, and at least two skills correctly for ≥ 90 % of standard digital PDFs.
- Application Received email delivers within 30 seconds of candidate creation.
- Screening form loads and submits without login using the emailed token link.
- AI re-score after form submission completes and is visible on the profile page within 60 seconds.
- Per-criterion score breakdown (skills, experience, education, role relevance) is visible on every candidate profile.
