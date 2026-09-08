# Vision: Zer0-ATS

## Product in One Line

Zer0-ATS is a single-admin AI-driven applicant tracking tool for smallTech's hiring team: the team's Google Drive `Hiring/` folder and tracker spreadsheet **stay the record**, and the ATS **syncs with them on demand** — pulling every candidate, status, form answer, resume and feedback doc into a local mirror, adding what Drive cannot do (AI parsing and scoring, templated emails with logs, structured panel feedback), and writing stages, dates, profile fields, AI scores and docs back into the same sheet and folders — deployed on a single Cloud Run instance at hiring.smalltech.in.

## Problem

The team runs hiring out of a Drive folder per role (`Hiring/AI Engineer/` with a JD doc, an email-templates doc, a tracker spreadsheet with three tabs, and folders of resumes, live-assignment submission docs and per-candidate feedback docs). The sheet is where everyone on the team already looks, edits and filters — that must not change. But every step around it is manual: copying form responses next to the master row, updating a Status column, writing screening/shortlist/rejection emails by hand, opening feedback docs to compare interviewers, tracking who was reminded, and reading forty resumes to fill twenty profile columns. Duplicated resume files (`Name (1).pdf`) and inconsistent status values accumulate. There is no budget for an enterprise ATS and the team is small (three interviewers, one admin).

## Solution

**Drive stays the record; the ATS syncs.**

- **The tracker sheet and role folder are the source of truth.** Whatever the team types into the sheet wins. The ATS keeps a mirror of every row plus the data only the ATS produces (AI scores and reasoning, email logs, structured interview feedback, sync bookkeeping).
- **Two-way sync, only when asked.** A "Sync with Drive" button on every job (and a "Sync all" button) reads the sheet's master, status and form-responses tabs and the three candidate folders, merges them field by field with what changed in the ATS since the last sync, writes the ATS side's changes back to the sheet, and shows a report. Nothing runs in the background unless the admin later opts into a scheduled trigger.
- **Field-level merge, sheet wins.** For each mapped field the sync knows the value as of the last sync. If only the ATS changed it, the sheet is updated; if only the sheet changed it, the ATS is updated; if both changed it differently, the sheet's value is kept, the ATS value is replaced, and the conflict is listed in the report so the admin can re-apply it deliberately.
- **The sheet keeps its shape.** The ATS never reorders, renames or deletes columns. It only appends its own columns at the end (`AI Score`, `AI Score Breakdown`, `ATS Link`, `Last Synced`) the first time it syncs, and it fills the sheet's own `Recruiter Notes`, profile and status columns in place.
- **The first sync is the import.** There is no separate migration step: linking the job to its Drive folder and syncing pulls the ≈43 AI Engineer candidates, their statuses and dates, form answers, resumes (deduplicating `(1)` copies) and feedback docs (parsed into per-interviewer feedback) into the ATS. A dry run previews it.
- **Resumes uploaded to the ATS land in Drive.** Uploads go into the role's `Candidate Resumes/` folder and the file link is written into the sheet's `Resume Link` column. Feedback entered in the ATS is mirrored to `<Name> - Feedback` docs; one click creates the `<Name>` submission doc pre-filled with the assignment and the candidate's startup idea.
- **The Google Form stays.** Candidates keep receiving the same forms.gle link; the sync reads the responses tab, matches answers to candidates by email, moves them to Form Filled and re-scores them with the answers.
- **The process is encoded (Phase 4).** Stages match the tracker's Status vocabulary exactly (New → Screening Sent → Form Filled → On Hold / Shortlisted → Interview Scheduled → Hired / Rejected); the six org emails are templates with one-click and bulk sends (the seventh item in the org's templates doc, the screening-form link, is a per-job setting); a panel-feedback module captures each interviewer's 1–4 rating, optional per-criteria scores and notes, aggregates them, and records the hiring decision.

## Primary User

**Single admin / hiring manager (Sai)** — connects the ATS to Google once as the Workspace user that owns the hiring folder, creates jobs from Drive role folders, picks which sheet tabs are the master and status tabs, syncs, uploads or imports candidates, sends screening emails in batches, reviews AI profiles and form answers, shortlists, schedules interviews, enters (or lets the sync import) panel feedback for interviewers Sai, Vivek and Gunjan, records hiring decisions, and sends rejections. Interviewers and other teammates keep working in the sheet and Drive; their edits flow into the ATS at the next sync. Interviewers do not log in; their names are free text. Candidates never log in; they receive emails, fill the Google Form, and book on Calendly.

## Key User Journeys

### Journey 1 — Connect Google and set up a role (from Drive)
1. Admin logs in; in Settings → Google Workspace clicks "Connect Google", signs in as the Workspace account that owns the `Hiring/` folder and the tracker sheet, and grants Drive, Sheets and Docs access. Settings shows "Connected as admin@smalltech.in". No folder sharing is needed because that account owns everything.
2. Pastes the Hiring root folder ID → "Check access" → "Reachable: Hiring".
3. Jobs → New → "From Drive" tab → picks `AI Engineer` → Create. The job is created with the JD text as description, the three subfolders linked (created if missing), and the tracker spreadsheet detected.
4. On the job's Drive panel, confirms the tab pickers: Form Responses tab (auto-detected), Master tab and Status tab (chosen from the sheet's tab list, pre-selected by header sniffing). Saves.
5. On the Process card, pastes the screening form link, the Calendly panel-interview link and the live-assignment paragraph; checks Scoring Criteria and the six email templates.

### Journey 2 — First sync (the import)
1. Job → "Sync with Drive" → "Dry run". The report shows: would create 43 applications, 38 form responses, 41 resumes linked (dedupe of `(1)` copies), 9 submission docs and 7 feedback docs matched, 2 docs unmatched, 4 new columns to append, 0 conflicts (nothing existed in the ATS yet).
2. Runs the real sync. Every master row becomes a candidate + application with the tracker's profile columns, the status tab's stage and dates, the form answers, the resume text (AI parse and score run only where the sheet's profile columns were empty and a resume exists), and — for interviewed candidates — feedback rows parsed from the `<Name> - Feedback` docs. The sheet gains `AI Score`, `AI Score Breakdown`, `ATS Link` and `Last Synced` columns at the end, filled for every row.
3. Syncing again immediately reports 0 created, 0 updated, 0 pushed — the mirror is in step.

### Journey 3 — Working from both sides
1. A teammate changes a candidate's Status to "On Hold" in the sheet and adds a line to `Recruiter Notes`. Admin edits a different candidate's Priority in the ATS and uploads a resume for a third, which lands in `Candidate Resumes/`.
2. Admin clicks "Sync with Drive". Report: pulled 1 updated (stage → On Hold, recruiter notes), pushed 2 (Priority cell; Resume Link + AI Score for the new upload), 0 conflicts. The ATS timeline shows "On Hold — synced from Drive".
3. If both sides had edited the same candidate's `Current Employer`, the sheet's value stays, the ATS shows the sheet's value, and the report lists the conflict with both values.
4. A teammate deletes a row from the sheet: the next sync archives that application in the ATS (hidden from lists, never deleted) and lists it in the report. A teammate corrects a mistyped email: the old row is archived and the new email is treated as a new candidate — both are listed.

### Journey 4 — New candidates and screening
1. Admin uploads a resume (PDF/DOCX) with name and email, or imports a CSV. The file is stored in `Candidate Resumes/` as `<First Last> - Resume.pdf`; AI parses the profile and scores the application; the candidate is in **New**. No email is sent yet. At the next sync a master row and a status row are appended to the sheet with the profile columns, the Resume Link, and the ATS columns filled.
2. On the job page, selects all New candidates → "Send screening email (N)" → each gets the screening email with the form link and moves to **Screening Sent**; the send is logged. The next sync writes "Screening Sent" and the Screening Sent Date into the status tab.
3. Candidates fill the Google Form. On the next sync, answers are matched by email, stored, the application moves to **Form Filled**, is re-scored with the answers, and the status tab's "Screening Form Filled" cell becomes "Yes".
4. A week later, admin selects the still-Screening-Sent candidates → "Send form reminder".

### Journey 5 — Shortlisting, interview, feedback, decision
1. Admin reviews profile, AI score breakdown and form answers; edits any profile field (locked from future AI overwrites; pushed to the sheet at the next sync), sets priority and a follow-up date, adds notes.
2. Moves to **Shortlisted** → the shortlist email with the Calendly link goes out automatically; or **On Hold**; or "Send rejection" → pre-interview rejection email, stage **Rejected**.
3. When the candidate books, admin sets **Interview Scheduled** with the date and time (written to the status tab's Interview Date at the next sync); optionally "Send interview reminder"; clicks "Create submission doc".
4. After the 90-minute interview, feedback for Sai, Vivek and Gunjan is entered in the Feedback panel (or written straight into the `<Name> - Feedback` doc by an interviewer — the next sync parses it). The panel shows the average rating; the feedback doc in Drive is kept up to date from the ATS side.
5. Admin records the Hiring Decision (Hire / Reject / Hold); "Also move stage" sets **Hired** or **Rejected**, which the next sync writes into the sheet. Decisions are communicated within 24h.

### Journey 6 — Next role
Marketing Intern and Engineering Intern folders follow the same layout; the admin repeats Journey 1 for each and picks that sheet's tabs. Marketing feedback uses the GTM Strategy and Analytics & Data criteria.

## Out of Scope (all phases)

- Gmail inbox monitoring.
- Native calendar (Calendly URL only; the admin sets the interview date/time manually after the booking).
- Multi-user authentication; interviewers are free-text names on feedback, not logins.
- Candidate portal with login; any ATS-hosted candidate-facing page (the native screening form from Phase 2 is removed in Phase 4).
- Real-time or push-based sync (Drive change notifications, watchers, webhooks). Sync runs only on the button, the CLI, or an optional scheduled call the admin sets up.
- Restructuring the sheet: the ATS never creates tabs, reorders or deletes columns, rewrites existing headers, or changes cell formatting.
- Automatic merge of true conflicts in the ATS's favour (the sheet always wins; the admin re-applies deliberately).
- Hosting or building the screening form (Google Forms stays the form tool).
- Automatic rejection emails (rejections are always an explicit admin action); any email triggered by a sheet-side change.
- Bulk resume file upload (single upload + CSV metadata import + sync from the resumes folder).
- Scanned / image-based PDF parsing (text extraction only; scanned PDFs fail gracefully with a clear error).
- Service-account or multi-account Google access; the app acts as exactly one Workspace user.
- Probation/onboarding tracking, offers, billing, multi-tenancy.

## Success Metrics

- Admin can go from empty system to first AI-scored candidate profile in under 5 minutes.
- AI parsing extracts name, email, and at least two skills correctly for ≥ 90 % of standard digital PDFs; the extended fields (degree, institution, graduation year, programming languages) are populated for ≥ 80 %.
- Bulk screening send to 20 New candidates completes in under 60 seconds with one EmailLog per candidate and every application in Screening Sent.
- The first sync of the AI Engineer tracker reproduces it in the ATS: every master-tab row with a valid email becomes an application with the tracker's status, dates, profile columns and form answers; a second sync reports zero changes and creates zero duplicates.
- A sync of a 50-row job completes in under 90 seconds when nothing new needs AI, and uses at most 10 Google API calls plus one download per new resume or changed doc.
- A stage changed in the ATS appears in the sheet's Status column at the next sync; a Status typed into the sheet appears in the ATS at the next sync; an edit on both sides is reported as a conflict with the sheet's value kept — all verified by the automated round-trip test against a sandbox copy of the sheet.
- A resume uploaded in the ATS appears in the role's `Candidate Resumes/` folder within 10 seconds, and its link is in the sheet's `Resume Link` cell after the next sync.
- Saving feedback for three interviewers shows an average rating and updates the `<Name> - Feedback` Google Doc within 30 seconds; feedback written into that doc by an interviewer is parsed into the ATS at the next sync.
