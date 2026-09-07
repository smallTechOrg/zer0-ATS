# Vision: Zer0-ATS

## Product in One Line

Zer0-ATS is a single-admin AI-driven applicant tracking tool for smallTech's hiring team: it is the source of truth for every candidate's state, it stores documents in the team's existing Google Drive `Hiring/` folder, reads screening answers from the team's Google Form, scores candidates with AI, drives the real interview process (screening email → form → shortlist → 90-minute panel interview → anonymous 1–4 feedback → hiring decision within 24h), and sends every candidate email from templates — deployed on a single Cloud Run instance at hiring.smalltech.in.

## Problem

The team runs hiring out of a Drive folder per role (`Hiring/AI Engineer/` with a JD doc, an email-templates doc, a tracker spreadsheet with three tabs, and folders of resumes, live-assignment submission docs and per-candidate feedback docs). Every step is manual: copying form responses next to the master row, updating a Status column, writing screening/shortlist/rejection emails by hand, opening feedback docs to compare interviewers, and tracking who was reminded. Duplicated resume files ("Name (1).pdf") and inconsistent status values accumulate. There is no budget for an enterprise ATS and the team is small (three interviewers, one admin).

## Solution

The ATS becomes the system of record while Drive stays the storage backend the team already trusts:

- **Jobs mirror role folders.** A job links to its Drive folder; resumes uploaded to the ATS land in `Candidate Resumes/`, feedback entered in the ATS is mirrored to `<Name> - Feedback` docs, and a one-click action creates the `<Name>` submission doc pre-filled with the assignment and the candidate's startup idea.
- **The Google Form stays.** Candidates keep receiving the same forms.gle link; the ATS syncs the responses tab, matches answers to candidates by email, moves them to Form Filled and re-scores them with the answers.
- **The process is encoded.** Stages match the tracker exactly (New → Screening Sent → Form Filled → On Hold / Shortlisted → Interview Scheduled → Hired / Rejected); the six org emails are templates with one-click and bulk sends (the seventh item in the org's templates doc, the screening-form link, is a per-job setting); a panel-feedback module captures each interviewer's 1–4 rating, optional per-criteria scores and notes, aggregates them, and records the hiring decision.
- **Existing data is imported once.** The AI Engineer tracker (≈43 candidates), form responses, resumes, submission docs and feedback docs are imported idempotently into the ATS; the sheet is retired afterwards.

## Primary User

**Single admin / hiring manager (Sai)** — creates jobs (blank or from a Drive role folder), configures per-job process settings (form link, Calendly link, assignment text), uploads or imports candidates, sends screening emails in batches, reviews AI profiles and form answers, shortlists, schedules interviews, enters (or imports) panel feedback on behalf of interviewers Sai, Vivek and Gunjan, records hiring decisions, and sends rejections. Interviewers do not log in; their names are free text. Candidates never log in; they receive emails, fill the Google Form, and book on Calendly.

## Key User Journeys

### Journey 1 — Set up a role (from Drive)
1. Admin logs in; in Settings → Google, confirms the service-account email is shown, shares the `Hiring/` folder and the tracker spreadsheet with it, pastes the Hiring root folder ID, clicks "Check access" → "Reachable: Hiring".
2. Jobs → New → "From Drive" tab → picks `AI Engineer` → Create. The job is created with the JD text as description, the three subfolders linked (created if missing), the tracker sheet and "Form Responses" tab detected.
3. On the job page's Process card, pastes the screening form link and the Calendly panel-interview link, and the live-assignment paragraph; saves.
4. Checks Scoring Criteria (weights, required skills) and the six email templates (already seeded with the org wording and sign-off).

### Journey 2 — Import the existing AI Engineer pipeline (one time)
1. Job → "Import from Drive" → Dry run: report shows Created 43, form responses 38, resumes linked 41, submission docs 9, feedback docs 7, 2 unmatched docs, 1 error (unparseable resume link).
2. Fixes the two doc titles in Drive (or accepts them as unmatched), runs the real import.
3. Every candidate now has a profile from the sheet columns (AI parse only ran for rows with an empty profile and a resume), the correct stage and dates, their form answers, and — for interviewed candidates — parsed InterviewFeedback rows per interviewer. Re-running the import updates in place (Created 0, Updated 43).

### Journey 3 — New candidates
1. Admin uploads a resume (PDF/DOCX) with name and email, or imports a CSV. The file is stored in `Candidate Resumes/` under `<First Last> - Resume.pdf` (no duplicates); AI parses the profile and scores the application; the candidate is in **New**. No email is sent yet.
2. On the job page, selects all New candidates → "Send screening email (N)" → each gets the screening email with the form link and moves to **Screening Sent**; the send is logged.
3. Candidates fill the Google Form. Every 15 minutes (or on "Sync form responses"), answers are matched by email, stored, the application moves to **Form Filled** and is re-scored with the answers.
4. A week later, admin selects the still-Screening-Sent candidates → "Send form reminder".

### Journey 4 — Screening and shortlisting
1. Admin reviews profile, AI score breakdown and the form answers (startup idea, preferred language, self-rated fluency, Big Tech view).
2. Edits any profile field (locked from future AI overwrites), sets priority and a follow-up date, adds notes.
3. Moves to **Shortlisted** → the shortlist email with the Calendly link goes out automatically; or **On Hold**; or "Send rejection" → pre-interview rejection email, stage **Rejected**.
4. When the candidate books, admin sets stage **Interview Scheduled** with the date and time; optionally "Send interview reminder"; clicks "Create submission doc" so the panel has the `<Name>` doc ready with the assignment and the candidate's startup idea.

### Journey 5 — Panel interview, feedback, decision
1. After the 90-minute interview each interviewer's feedback (rating 1–4, optional criteria /10, notes) is entered in the Feedback panel — the admin enters it for Sai, Vivek and Gunjan within 15 minutes; the panel shows the average rating and each card. The `<Name> - Feedback` doc in Drive is updated automatically.
2. Admin records the Hiring Decision (Hire / Reject / Hold) with notes; "Also move stage" sets **Hired** or **Rejected**.
3. For a reject, "Send rejection" uses the post-interview template. Decisions are communicated within 24h; the hired candidate starts a 1-month paid probation (outside the ATS).

### Journey 6 — Next role
Marketing Intern and Engineering Intern folders follow the same layout; the admin repeats Journey 1 for each. Marketing feedback uses the GTM Strategy and Analytics & Data criteria.

## Out of Scope (all phases)

- Gmail inbox monitoring.
- Native calendar (Calendly URL only; the admin sets the interview date/time manually after the booking).
- Multi-user authentication; interviewers are free-text names on feedback, not logins.
- Candidate portal with login; any ATS-hosted candidate-facing page (the native screening form from Phase 2 is removed in Phase 4).
- Writing back to the tracker spreadsheet (read-only after import; the sheet is retired).
- Hosting or building the screening form (Google Forms stays the form tool).
- Automatic rejection emails (rejections are always an explicit admin action).
- Bulk resume file upload (single upload + CSV metadata import + Drive import).
- Scanned / image-based PDF parsing (text extraction only; scanned PDFs fail gracefully with a clear error).
- OAuth "sign in with Google"; the app uses a service account only.
- Probation/onboarding tracking, offers, billing, multi-tenancy.

## Success Metrics

- Admin can go from empty system to first AI-scored candidate profile in under 5 minutes.
- AI parsing extracts name, email, and at least two skills correctly for ≥ 90 % of standard digital PDFs; the extended fields (degree, institution, graduation year, programming languages) are populated for ≥ 80 %.
- Bulk screening send to 20 New candidates completes in under 60 seconds with one EmailLog per candidate and every application in Screening Sent.
- A Google Form response is visible on the application (stage Form Filled, re-scored with "Includes form answers") within 15 minutes of submission without any admin action, or within 30 seconds of clicking "Sync form responses".
- The one-time AI Engineer import reproduces the tracker: every master-tab row with a valid email becomes an application with the tracker's status, dates and form answers; re-running creates zero duplicates.
- A resume uploaded in the ATS appears in the role's `Candidate Resumes/` Drive folder within 10 seconds and "Open in Drive" opens it.
- Saving feedback for three interviewers shows an average rating and updates the `<Name> - Feedback` Google Doc within 30 seconds.
