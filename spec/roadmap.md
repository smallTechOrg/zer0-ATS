# AI ATS — Product Spec & Roadmap

## What This Is

An AI-driven applicant tracking system for a small hiring team. It watches the real mail
sent to the team's hiring address for direct applicant emails with attached CVs (the
address is a shared group, so the watcher reads a member's mailbox filtered to group mail
only — `architecture.md` → `## Google Access Model`), judges whether each email is a
genuine application, extracts the resume and cover letter, and builds a fully-fleshed,
**evidence-linked** candidate profile scored against **human-authored** criteria for the
role it infers. It then drives each candidate through the hiring pipeline — screening
form, shortlist, interview scheduling, panel feedback, debrief, decision — with a human
initiating every outbound action.

The application's own database is the **single source of truth**. A Google Sheet is a
**one-way synced mirror** for viewing, filtering, and sharing. The **web dashboard is the
primary working surface**.

## Who Uses It

| User | Uses it for |
|---|---|
| Founder / recruiter (primary) | Everything: triage, pipeline work, deep dives, batch actions, decisions |
| Hiring manager | Reviews shortlists, comparison view, debrief pack, records the decision |
| Interview panelist | Submits interview feedback (Google Form now; in-app surface later) |

The dashboard runs **locally** for now; deployment is an explicit later phase (Phase 5).

## The Pipeline

Stage lives on the **application** (a candidate applying to a role), never on the
candidate — the same person may hold applications to several roles.

```
new → auto_rejected? → form_sent → form_returned → shortlisted →
interview_scheduled → interviewed → feedback_collected → debrief →
decided (hire | no_hire | hold)
```

- `rejected` may be entered from **any** stage.
- `auto_rejected` is entered only by the system, only on a **hard-criteria** mismatch, always
  with a stated reason, always **reversible**, and the record stays **fully visible** —
  nothing is ever hidden or discarded.
- `needs_attention` is a **flag on the application, not a stage** — it means the AI could
  not determine something and says exactly what. An application can be `new` *and*
  `needs_attention`.

> **Assumed:** modelling `needs_attention` as a flag rather than a stage. The brief called it
> a "bucket"; making it a stage would eject candidates from their real pipeline position and
> lose information every time the AI is unsure about one field.

## The Four Working Sessions

The dashboard must serve all four equally well:

1. **Triage** — a queue of new applicants, ranked best-first; skim profile + score; batch
   approve/reject via multi-select.
2. **Run a role** — one role's pipeline end-to-end, seen by stage.
3. **Deep dive** — one candidate on one page: raw email body, the original resume file,
   extracted fields, per-criterion score + reason, risk flags, full decision log.
4. **Unstick** — stalled candidates (no form response, no Calendly booking, missing panel
   feedback) surfaced as a view. The system **flags**; it never chases.

## Success Criteria

- [ ] A real applicant email sent to the hiring address becomes a scored, evidence-linked
      candidate profile visible in the dashboard within one poll interval, with no manual step.
- [ ] Mail in the watched mailbox that was **not** sent to the hiring address is never read,
      labelled, or recorded — the ATS is invisible outside its own scope.
- [ ] Every message the ATS sends shows the hiring address as its sender, and replies to it
      reach the whole team, not one individual.
- [ ] A burst of 60 applications is fully processed into a ranked queue automatically; every
      one is either ranked or explicitly `needs_attention` — none silently dropped.
- [ ] Every material claim in a profile cites the resume/cover-letter span it came from, and
      the cited text is visible on the candidate page next to the extracted field.
- [ ] Every criterion carries a numeric score and a one-line justification.
- [ ] A second application from the same person (same email address, or strong name+contact
      match) links to the existing candidate record rather than creating a duplicate.
- [ ] The same resume is never sent to the LLM twice — a re-poll of the same message
      produces zero new LLM calls.
- [ ] No message is ever sent to a candidate without a human-initiated action, and a crash,
      restart, or double-click can never send the same message twice.
- [ ] Watcher status (last poll, emails seen, candidates created, errors) is visible on the
      dashboard — silence is never mistaken for working.
- [ ] Running LLM cost (tokens and approximate USD) is visible per role and overall.
- [ ] A deletion request purges the candidate record, the stored resume file, and all
      derived AI data in one action.
- [ ] Full-text search across all past candidates returns a candidate by a skill that appears
      only in their resume body.

## Out of Scope (explicitly NOT built)

- **No "suggested next action" nudges** and **no auto-chasing** of non-responders. The
  system flags and displays; every action originates from a human.
- **No AI recommendation of the hiring decision.** The AI scores against criteria; the human
  decides.
- **No blind/anonymous enforcement** on panel feedback. Feedback is collected and shown, and
  may be attributed.
- **No two-way Sheet sync and no Sheet-as-database.** One-way mirror only; app edits win.
- **No multi-pass verify/critique chain** on extraction or scoring (cost).
- **No auto-generated interview questions.**
- **No auto-escalation to a stronger model** on low confidence — uncertainty goes to
  `needs_attention` instead.
- **No PII redaction.** Resume text may go to the hosted LLM; cloud storage is acceptable.
- **No multi-tenant accounts, no candidate-facing portal, no job-board scraping, no
  LinkedIn/ATS import.**

## The Quality Tension (recorded explicitly)

The user stated **production intent** — this runs a real hiring process, nothing may be
silently dropped, failures must surface, retries where sensible, full audit trail — *and*
that **prototype quality is acceptable for now**.

Resolution, binding on every phase: **design for the production bar; ship the
prototype-grade slice of it early.** Concretely — the audit log, the error queue, the
idempotency keys, the decision log, and the structured logging are present from Phase 1
because retrofitting them corrupts history. What ships prototype-grade early is
*operational surface*: no auth (Phase 5), no alerting beyond the daily digest (Phase 4),
single-process scheduler, local SQLite file, manual restart on crash.

---

## Assumptions the user should confirm

Decisions the brief did not dictate. Each is flagged `Assumed:` where it is specified; this
list exists so the root session can surface them in one pass.

| Assumption | Where it lives |
|---|---|
| Whole stack (Python 3.11 + uv, FastAPI + Jinja2, zero-build frontend, **SQLite as the production engine**, APScheduler, **service-account + domain-wide-delegation Google access**, polled Calendly, browser-print PDF) | `architecture.md` → `## Stack` |
| **The hiring address is a Google Group, so the ATS reads a member's real mailbox and sends as the group alias** — with the surgical-in-a-human-inbox rules that follow from it | `architecture.md` → `## Google Access Model` |
| **Pinned Gemini slugs, never `-latest` aliases** (an alias re-pointing mid-hire would corrupt the audit trail); `gemini-3.1-pro-preview` carries preview risk with `gemini-2.5-pro` as the named stable fallback | `architecture.md` → Model tiers |
| Dashboard port 8787 | `architecture.md` → Run commands |
| Token prices are config-only placeholders **not yet checked against the chosen slugs**; the USD figure is labelled approximate | `architecture.md` → Environment Variables |
| **`ATS_GMAIL_QUERY` does not filter `has:attachment`** — inline/linked CVs must still be ingested rather than made invisible | `architecture.md` → Environment Variables |
| **`gmail.settings.sharing` is deliberately not authorised** — the app reads the send-as alias, an admin provisions it | `architecture.md` → OAuth scopes |
| **Every credential is optional at boot and enforced at the point of use** — the app boots keyless into the labelled stub; gates still require real credentials | `architecture.md` → Secret resolution |
| **A cap/quota-exhausted 429 is never retried**, unlike a rate-limit 429 | `architecture.md` → `## Retry Policy` |
| Risk flags come from the **same** extraction call (no extra LLM round-trip) | `agent.md` → `extract` |
| Outbound idempotency design (claim-before-send, thread-header reconciliation) | `data.md` → `outbound_messages` |
| A `withdrawn` terminal stage added beyond the brief's list | `data.md` → Enumerations |
| Phase 1 carries six capabilities rather than the usual ~4 ceiling | Phase 1, below |
| **`needs_attention` is a flag on the application, not a pipeline stage** — an application can be `new` *and* needing attention | "The Pipeline", above |
| **Confidence threshold 0.6** for classification and role matching — below it the system asks rather than guesses | `agent.md` → node contracts |
| **Dedupe is deliberately strict** — exact email, or name equality plus a shared phone/alternate email; anything weaker creates a new candidate with a manual merge available, because a wrong merge is worse than a duplicate | `data.md` → `candidates` |
| **Stall threshold 3 days** per category, overridable | `capabilities/stalled-view.md` |

---

## Capabilities

See `capabilities/index.md` for the full list and their phase assignment.

---

## Phases of Development

Stack, layout, and conventions: `architecture.md`. AI design: `agent.md`.
Every gate command below is run **from the repo root on Windows (PowerShell)** and hits the
**real** Gmail / Gemini / Sheets / Forms / Calendly services with keys from `.env`, against
the production database engine (SQLite — see `architecture.md` → `## Stack`).

---

### Scaffold Gate — minimal runnable skeleton

**Goal.** The tree in `architecture.md` → `## Layout` exists as a booting, tested,
migrating skeleton with no feature logic.

**Slices (independent):**

| Slice | Owns |
|---|---|
| S-A · App shell | `pyproject.toml`, `src/ats/__main__.py`, `src/ats/config.py`, `src/ats/logging_setup.py`, `src/ats/web/app.py`, `src/ats/web/routes/health.py`, `src/ats/web/templates/base.html`, `src/ats/web/templates/dashboard.html`, `src/ats/web/static/css/app.css` |
| S-B · Persistence | `alembic.ini`, `src/ats/db/engine.py`, `src/ats/db/base.py`, `src/ats/migrations/**` (one empty baseline revision) |
| S-C · LLM boundary | `src/ats/llm/client.py`, `src/ats/llm/gemini.py`, `src/ats/llm/stub.py`, `src/ats/llm/tiers.py`, `src/ats/prompts/README.md`, `src/ats/cli.py` (`verify-llm` command only) |
| S-D · Test harness + docs | `tests/conftest.py`, `tests/unit/test_smoke.py`, `.env.example`, `README.md`, `.gitignore` additions |

**Gate (all must pass):**

```powershell
uv sync
uv run alembic upgrade head
uv run alembic current
uv run python -m ats.cli verify-llm
uv run python -m ats            # background; then GET http://127.0.0.1:8787/health
uv run pytest tests/unit -q
```

`verify-llm` makes one minimal **real** Gemini call on **each** configured tier and prints
the resolved model slug, latency, and token counts — this is the key-and-slug validation
required before any build work. If a slug 404s, fix `.env` before proceeding.

`.env.example` documents every variable in `architecture.md` → `## Environment Variables`.
First commit pushed and PR open.

---

### Phase 1 — Inbox → Scored, Evidence-Linked Candidate Profile

**Goal (the one core path).** A real applicant email sitting in the Gmail hiring inbox
becomes a scored, evidence-linked candidate profile visible in the web dashboard: poll →
classify → extract resume + cover letter → structured profile with risk flags → score
against the role's human-defined criteria → the candidate appears in a ranked list, and
their detail page shows the profile, per-criterion scores with reasons, risk flags, and the
raw source alongside every extraction.

**Capabilities delivered:** `role-definition`, `inbox-ingestion`, `candidate-profiling`,
`criteria-scoring`, `triage-and-dossier`, `operations-observability`.

> **Assumed:** six capabilities is above the usual Phase-1 ceiling of ~4, but they are not
> separable — the brief defines the core path as ingest→classify→extract→score→display, and
> a role with criteria must exist before scoring can happen. `operations-observability` is
> mandatory in Phase 1 by harness doctrine (observability is never deferred).

**Independent slices** (disjoint file ownership; fanned out concurrently):

| Slice | Owns | Depends on |
|---|---|---|
| P1-A · Schema + repositories | `src/ats/db/models/*.py`, `src/ats/db/repositories/*.py`, `src/ats/migrations/versions/0002_*.py` | — |
| P1-B · Google access + Gmail + file ingestion | `src/ats/integrations/google_auth.py` (service-account + `.with_subject()` impersonation; fallback user-OAuth loader), `src/ats/integrations/gmail.py` (group-scoped list/get/attachments/label), `src/ats/integrations/gmail_settings.py` (send-as alias lookup), `src/ats/integrations/resume_text.py`, `src/ats/services/file_store.py`, `src/ats/cli.py` (**`google-auth-check`**, `google-auth`, `poll-once`) | P1-A (model names only — declared in the slice brief) |
| P1-C · Agent pipeline + prompts | `src/ats/pipeline/**`, `src/ats/prompts/classify_email.md`, `src/ats/prompts/extract_profile.md`, `src/ats/prompts/score_application.md`, `src/ats/llm/cost.py` | P1-A |
| P1-D · Ingest orchestration + scheduler | `src/ats/services/ingest.py`, `src/ats/services/dedupe.py`, `src/ats/services/ranking.py`, `src/ats/scheduler.py` | P1-A, P1-B, P1-C |
| P1-E · Dashboard: roles + triage queue | `src/ats/web/routes/roles.py`, `src/ats/web/routes/queue.py`, `templates/roles_list.html`, `templates/role_edit.html`, `templates/queue.html`, `static/js/queue.js`, `static/css/queue.css` | P1-A |
| P1-F · Dashboard: candidate dossier | `src/ats/web/routes/candidates.py`, `templates/candidate_detail.html`, `templates/_evidence.html`, `static/js/evidence.js`, `static/css/candidate.css` | P1-A |
| P1-G · App shell + Ops surface | `templates/base.html` (nav, watcher strip, cost chip, stub panels), `templates/dashboard.html`, `templates/error.html`, `static/css/app.css`, `static/js/ops.js`, `src/ats/web/routes/dashboard.py`, `src/ats/web/routes/ops.py`, `src/ats/web/routes/costs.py`, `src/ats/services/error_queue.py`, `templates/ops.html`, `templates/non_applications.html` | P1-A |
| P1-H · Tests + fixtures + README | `tests/**`, `tests/fixtures/**`, `README.md` | all (lands last) |

`base.html` and `app.css` exist from the scaffold; P1-G owns them from here. P1-E and P1-F only
`{% extends "base.html" %}` and ship their own stylesheet (`static/css/queue.css`,
`static/css/candidate.css`) linked from their own template block — no slice ever edits another
slice's file. Every Phase-1 slice is otherwise fully disjoint.

**Real vs stubbed surfaces at the end of Phase 1:**

| Surface | State |
|---|---|
| Role list + role editor with criteria | **REAL** |
| Triage queue, ranked, with multi-select checkboxes | **REAL** (selection works; the action buttons are labelled stubs) |
| Candidate dossier — profile, evidence, scores, risk flags, decision log, raw email, resume download | **REAL** |
| Needs-attention filter + inline field correction | **REAL** |
| Ops page — watcher status, error queue, cost ledger | **REAL** |
| "Send screening form" / "Send Calendly" / "Reject" batch buttons | **STUB** — disabled, labelled `Phase 2` |
| Sheet mirror / Analytics / Compare / Debrief / Search nav items | **STUB** — visible nav entries rendering a labelled "Coming in Phase N" panel |

**Gate:**

```powershell
uv run alembic upgrade head; uv run alembic current
uv run python -m ats.cli google-auth-check # MUST pass before poll-once is meaningful
uv run python -m ats                       # background; GET http://127.0.0.1:8787/ must render the real dashboard
uv run python -m ats.cli poll-once
uv run pytest tests/unit tests/integration -q
uv run pytest tests/e2e -q
```

`google-auth-check` (contract in `api.md`) is the Google half of the credential gate and is
**blocking**: it proves service-account impersonation of `ATS_GOOGLE_IMPERSONATE_USER`
works, that the group-scoped `ATS_GMAIL_QUERY` returns a count, that
`contact@smalltech.in` exists as a **verified send-as alias**, and that Sheets/Forms are
reachable — printing booleans and counts only, never token material. It exits non-zero
naming the exact env var or Admin Console step to fix. A failure here is a **setup** failure,
not a code failure: the super-admin must complete the domain-wide-delegation step in
`architecture.md` → OAuth scopes. Do not proceed to `poll-once` until it is green.

The integration suite additionally asserts the **surgical-inbox** guarantees, which are not
optional politeness — the ATS is running inside a real person's mailbox:

- every `users.messages.list` call the ingestion path makes carries the group-scoped query;
- a message present in the mailbox but **outside** that query is neither fetched nor
  labelled nor recorded (asserted against the real mailbox);
- the only label written is `ATS_GMAIL_LABEL_PROCESSED`, no label is ever removed, and
  `INBOX`/`UNREAD` are unchanged on a processed message.

`tests/e2e` boots the app with the **documented run command** on `ATS_PORT` and drives Chromium
via Playwright (installed once with `uv run playwright install chromium`), asserting: the queue
page shows the polled candidate's name and score, the dossier shows a per-criterion
justification, clicking an evidence chip highlights the cited span, the batch buttons render
disabled with their `Phase 2` label, and the Ops page shows the just-completed run's counters.
The test also asserts a structured log line for the run appears in `ATS_LOG_FILE`.

The integration suite must include the **burst fixture**: ≥60 real-shaped applicant emails
replayed through the pipeline, asserting every one lands ranked or `needs_attention` and
that the ranked order of a known top-3 is exactly correct — a sampled or truncated
implementation produces a different order and fails.

**How the human tests it.**
1. `uv run python -m ats` → open `http://127.0.0.1:8787/`.
2. Create a role ("Backend Engineer"), add 5 criteria, mark 2 as **hard requirements**.
3. Send (or already have) 2–3 real applicant emails with PDF/DOCX CVs **to
   `contact@smalltech.in`** — they must arrive via the group so they match the scoped query.
4. Click **Poll now** on the Ops page (or wait ≤15 min). Watch last-poll time, emails seen,
   candidates created update.
5. Open the triage queue — candidates ranked best-first with total score.
6. Open one candidate — check the per-criterion scores and reasons, click an evidence chip
   and confirm it highlights the exact resume span, open the original resume file, read the
   decision log (classified → parsed → scored, each timestamped).
7. Confirm the batch action buttons are visibly disabled and labelled `Phase 2`.

---

### Phase 2 — Acting on the Queue: Batch Actions, Screening Form, Scheduling, Sheet Mirror

**Goal.** From the triage queue the user multi-selects candidates and — with one click that
*is* the approval — sends the screening form, sends a Calendly link, or sends a rejection,
each as a reply in the candidate's existing thread sent **`From: contact@smalltech.in`**
(the group send-as alias, so replies return to the group), from an editable AI-drafted
template. Form responses and Calendly bookings sync back and advance the stage. The Google
Sheet mirrors the candidate table. A stalled view shows who is stuck.

**Capabilities delivered:** `batch-actions-and-outbound`, `screening-form`,
`interview-scheduling`, `rejection-drafts`, `sheet-mirror`, `stalled-view`.

| Slice | Owns | Depends on |
|---|---|---|
| P2-A · Outbound engine | `src/ats/services/outbound.py`, `src/ats/services/idempotency.py`, `src/ats/integrations/gmail_send.py`, migration `0003_*` | — |
| P2-B · Draft templates | `src/ats/pipeline/nodes/draft_outbound.py`, `src/ats/prompts/draft_form_invite.md`, `draft_calendly_invite.md`, `draft_rejection.md`, `src/ats/services/templates.py` | — |
| P2-C · Google Forms pull-back | `src/ats/integrations/forms.py`, `src/ats/services/form_sync.py` | P2-A (stage constants) |
| P2-D · Calendly sync | `src/ats/integrations/calendly.py`, `src/ats/services/calendly_sync.py` | P2-A |
| P2-E · Sheet mirror | `src/ats/integrations/sheets.py`, `src/ats/services/sheet_mirror.py` | — |
| P2-F · Batch-action UI + review modal | `src/ats/web/routes/actions.py`, `templates/_draft_review.html`, `static/js/batch.js`, updates to `templates/queue.html` | P2-A, P2-B |
| P2-G · Pipeline board + stalled view | `src/ats/web/routes/pipeline.py`, `templates/pipeline.html`, `templates/stalled.html` | — |
| P2-H · Tests + README | `tests/integration/test_outbound*.py`, `tests/e2e/test_batch_actions.py`, `README.md` | all |

**Gate:**

```powershell
uv run alembic upgrade head; uv run alembic current
uv run pytest tests/integration -q -k "outbound or forms or calendly or sheets"
uv run pytest tests/e2e -q
```

The outbound integration test asserts **idempotency against the real Gmail API**: the same
send request executed twice (and once after a simulated mid-flight crash) results in exactly
one message in the thread and one `outbound_message` row in state `sent`.

It also asserts the **sender identity**, which is the whole point of the group setup: the
`From:` header of the message actually delivered is `ATS_GMAIL_SEND_AS`
(`contact@smalltech.in`) and **not** `ATS_GOOGLE_IMPERSONATE_USER`, and a separate test with
the alias configured to a bogus address asserts the send is **refused** with
`send_as_alias_missing` and that **zero** Gmail send calls are made — never a silent
fallback to the person's own address.

**How the human tests it.** Multi-select 2 candidates in the triage queue → **Send screening
form** → review and edit the drafted body → confirm → check the sent messages appear as
replies in the real Gmail threads **and that each shows `contact@smalltech.in` as the
sender**, then reply to one as the candidate and confirm the reply reaches the group. Submit one screening form as the candidate → within a
poll the stage becomes `form_returned` and the answers appear on the dossier. Shortlist one
→ **Send Calendly link** → book a slot → stage becomes `interview_scheduled` with the slot
shown. Open the Sheet — the candidate table matches. Open **Stalled** — the un-booked
candidate is listed with what is missing. Debrief/Compare/Analytics remain labelled stubs.

---

### Phase 3 — Deciding: Panel Feedback, Comparison, Debrief, Analytics, Export, Decision

**Goal.** After interviews, the user aggregates panel feedback, compares finalists
side-by-side on the role's criteria, runs a debrief that calibrates finalists against each
other, exports a shareable one-pager, and records the hiring decision with reasoning and
actor into the audit trail. Pipeline analytics show the funnel per role.

**Capabilities delivered:** `panel-feedback`, `candidate-comparison`,
`debrief-and-calibration`, `pipeline-analytics`, `one-pager-export`, `hiring-decision`.

| Slice | Owns | Depends on |
|---|---|---|
| P3-A · Feedback ingestion | `src/ats/integrations/feedback_forms.py`, `src/ats/services/feedback_sync.py`, migration `0004_*` | — |
| P3-B · Comparison + calibration compute | `src/ats/services/comparison.py`, `src/ats/services/calibration.py` | — |
| P3-C · Analytics | `src/ats/services/analytics.py`, `src/ats/web/routes/analytics.py`, `templates/analytics.html` | — |
| P3-D · Compare + debrief UI | `src/ats/web/routes/compare.py`, `src/ats/web/routes/debrief.py`, `templates/compare.html`, `templates/debrief.html`, `static/js/compare.js` | P3-B |
| P3-E · One-pager export | `src/ats/web/routes/export.py`, `templates/one_pager.html`, `static/css/print.css` | — |
| P3-F · Decision record | `src/ats/web/routes/decisions.py`, `src/ats/services/decisions.py`, `templates/_decision_form.html` | P3-A |
| P3-G · Tests + README | `tests/integration/test_feedback*.py`, `tests/integration/test_analytics.py`, `tests/e2e/test_debrief.py`, `README.md` | all |

**Gate:**

```powershell
uv run alembic upgrade head; uv run alembic current
uv run pytest tests/integration -q -k "feedback or analytics or comparison or decision"
uv run pytest tests/e2e -q
```

The analytics test runs against a seeded fixture of ≥60 applications across ≥3 roles with
known stage histories and asserts **exact computed values** — per-stage counts, median
time-in-stage in hours, and the largest drop-off transition — values a partial scan cannot
reproduce.

**How the human tests it.** Submit two panel feedback forms for an interviewed candidate →
they appear aggregated on the dossier and the stage becomes `feedback_collected`. Select 3
shortlisted candidates → **Compare** → criteria matrix side by side. Open **Debrief** for
the role → all panel feedback on one page plus the finalists calibrated on the same criteria.
Click **Export one-pager** → the print view opens and prints/saves to PDF cleanly. Record a
decision with reasoning → it appears in the decision log with your name and timestamp. Open
**Analytics** → funnel counts, time-in-stage, drop-off point per role.

---

### Phase 4 — Talent Pool, Digest, In-App Feedback, Deletion

**Goal.** Everything past the single hire: search the whole archive by skill to resurface a
past candidate for a new role, get a daily digest email, let panelists submit feedback
in-app instead of via Google Forms, and purge a candidate completely on request.

**Capabilities delivered:** `talent-pool-search`, `daily-digest`, `in-app-panel-feedback`,
`data-deletion`.

> **Assumed:** four capabilities, one of which (`in-app-panel-feedback`) is a second source
> for an existing record type rather than a new subsystem — this is the last requirements
> phase and collapsing it into Phase 3 would make that phase ten capabilities wide.

| Slice | Owns | Depends on |
|---|---|---|
| P4-A · Search index | `src/ats/services/search.py`, `src/ats/db/models/search_index.py`, migration `0005_*` (FTS5 virtual table + triggers) | — |
| P4-B · Search UI | `src/ats/web/routes/search.py`, `templates/search.html`, `static/js/search.js` | P4-A |
| P4-C · Daily digest | `src/ats/services/digest.py`, `src/ats/prompts/daily_digest.md`, scheduler job registration | — |
| P4-D · In-app feedback | `src/ats/web/routes/feedback.py`, `templates/feedback_form.html`, `templates/feedback_thanks.html` | — |
| P4-E · Purge | `src/ats/services/purge.py`, `src/ats/web/routes/purge.py`, `templates/_purge_confirm.html` | — |
| P4-F · Tests + README | `tests/integration/test_search.py`, `test_digest.py`, `test_purge.py`, `tests/e2e/test_search.py`, `README.md` | all |

**Gate:**

```powershell
uv run alembic upgrade head; uv run alembic current
uv run pytest tests/integration -q -k "search or digest or purge or feedback"
uv run pytest tests/e2e -q
```

The search test seeds ≥60 candidates whose resumes mention distinct skills, then asserts a
query for a skill appearing in exactly **one** resume body (and in no structured field)
returns exactly that candidate — proving the index covers full resume text, not just fields.

**How the human tests it.** Search "Kubernetes" → past candidates from closed roles appear
with the matching snippet. Wait for (or trigger) the digest → an email arrives listing new
applicants, who needs review, and anything stuck or failing. Open the in-app feedback link
for an interview → submit → it appears on the dossier identically to a Google-Form response.
Purge a test candidate → confirm dialog names exactly what will be lost → after confirming,
the candidate, their resume file, and all derived AI data are gone, and a tombstone remains
in the audit log.

---

### Phase 5 — Deployment + Hand-off *(trailing phase, explicitly requested)*

**Goal.** The dashboard runs somewhere other than the founder's laptop, continuously,
with the inbox watcher alive.

- Single-container deployment (app + in-process scheduler + SQLite file on a persistent
  volume), password-gated dashboard, scheduled DB + file-store backup, restart-on-crash.
- The Google **service-account JSON key** (mounted as a file or injected as a secret and
  written to `ATS_GOOGLE_SERVICE_ACCOUNT_FILE` at start), the Gemini key, and every other
  credential supplied as deployment secrets — never baked into an image, never committed.
- Final drift audit (`/zero-shot-sync`); README verified end-to-end from a clean clone.

**Gate:**

```powershell
uv run pytest -q
uv run python -m ats.cli healthcheck --remote $env:ATS_DEPLOY_URL
```

**How the human tests it.** Close the laptop. An hour later, open the deployed URL, log in,
and confirm the watcher polled while the laptop was shut.
