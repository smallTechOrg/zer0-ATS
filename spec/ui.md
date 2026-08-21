# UI

Routes: `api.md`. Visual/accessibility bar: `support/patterns/ui-ux.md` (the default for
anything this file is silent on). Frontend conventions: `architecture.md` → `## Conventions`.

The dashboard is the **primary working surface**. It must serve the four working sessions
(`roadmap.md`) equally well: triage a queue, run one role's pipeline, deep-dive a candidate,
check what is stalled.

---

## Shell

`base.html` provides:

- **Left nav** (persistent): Home · Queue · Pipeline · Stalled · Compare · Debrief ·
  Analytics · Search · Roles · Ops. Items belonging to a future phase are still rendered,
  marked with a small `Phase N` chip, and open a `.stub-panel` reading
  **"Not built yet — arrives in Phase N."** A stub is never mistaken for a bug.
- **Watcher strip** (top, every page): `Last poll 4 min ago · 12 emails · 3 new candidates ·
  0 errors`. Green when the last successful run is within `2 × ATS_POLL_INTERVAL_MINUTES`,
  amber when older, **red** when a run failed or is stalled. Clicking it goes to Ops.
  This is the "silence is never mistaken for working" guarantee, present on every screen.
- **Cost chip**: `$1.24 · 890k tok` — links to Ops → Costs.
- A **stub-provider banner** if `ATS_LLM_PROVIDER` resolved to the stub (no key present), so
  demo output is never mistaken for real output.

Every screen designs all four states — empty, loading, error, populated — as below.

---

## Phase 1 screens

### Home `/`
Open roles as cards: title, `new` count, `needs attention` count, median score of the
current queue, last application received. One primary action per card: **Triage queue**.
**Empty:** "No roles yet. Create the role you're hiring for, then add the criteria you'll
judge against." + **Create role**.

### Roles `/roles`, `/roles/{id}`
Role form (title, description, keywords, status) and the criteria editor: a reorderable list
of rows — title, description, **Hard requirement** toggle, weight 1–5, optional scale hint.
The header shows `Criteria v7 · 24 applications scored against v6` with a **Rescore all**
action when they differ. Hard-requirement rows are visually distinct and carry the inline
warning: *"Candidates who fail this are auto-rejected — reversibly, and still visible."*
**Empty:** "No criteria yet — the AI can't score anyone until you say what good looks like."

### Triage queue `/queue`
The default triage session.

- **Filters:** role, stage (default `new`), needs-attention (`all` / `only` / `none`),
  sort (score ▾ default, or newest).
- **Rows** (ranked best-first): checkbox · name · headline · **score bar 0–100 with the
  number** · risk-flag icons · needs-attention chip · received-ago · role. Auto-rejected rows
  are shown greyed with a strikethrough score and the reason inline — **never hidden**, and a
  filter toggle brings them forward.
- **Multi-select:** header checkbox selects the page; a sticky action bar appears
  ("3 selected") with **Send screening form** / **Send Calendly link** / **Reject** —
  all `disabled` and chip-labelled `Phase 2` in Phase 1, tooltip
  *"Batch actions arrive in Phase 2."*
- Row click opens the dossier; the row keeps focus on return.
- **Empty:** "Nothing in this queue. Applications appear here within 15 minutes of arriving
  at contact@smalltech.in." + **Poll now**. Naming the watched address (from configuration,
  not hard-coded) makes the commonest cause of an empty queue — an application sent to some
  other address, so outside the scope the system reads — self-diagnosing.
- **Loading:** skeleton rows with the copy "Loading queue…".

### Candidate dossier `/candidates/{id}` — the deep-dive session
Everything on **one page**, in this order:

1. **Header** — name, headline, contacts (each with an evidence chip), links, the roles they
   have applied to as tabs when there is more than one application, current stage,
   total score, **Reopen** if auto-rejected.
2. **Needs attention** (only when non-empty) — a prominent amber panel listing *exactly*
   what could not be determined, one line each, with the inline control that fixes it
   (assign role / paste resume text / confirm this is an application / correct a field).
   Copy names the unknown, never a vague "check this".
3. **Risk flags** — chips (gap, job-hopping, unverified claim, over/under-qualified) with
   severity colour, each expanding to its one-sentence detail and its evidence. Dismissable;
   dismissed flags grey out, never disappear.
4. **Scores** — one row per criterion: title, hard-requirement marker, weight, the 0–5
   score, the one-line justification, and an evidence chip. `0` renders as
   **"No evidence found"**, visually distinct from a low score. Partial scoring shows
   `Partial — 1 criterion could not be scored`.
5. **Profile** — summary, positions, education, skills. Every value carries an evidence chip.
6. **Source panel — the split view.** Tabs: *Resume text* · *Email body* · *Original file*.
   Clicking any evidence chip scrolls this panel to the cited span and highlights it
   (`char_start`/`char_end`). An unverified quote shows an **"unverified quote"** badge and
   does not highlight. *Original file* renders the stored PDF/DOCX inline where the browser
   can, and always offers **Download original**.
7. **Decision log** — reverse-chronological, one line per `ai_decision` and `stage_event`:
   `14:02 classify → application (0.94) · "attached CV, references the Backend Engineer posting"`.
   Cache hits, guardrail violations, human corrections, and stage changes with actor all
   appear here. This is the transparency requirement, on the page, not in a log file.
8. **Emails** — every message in the thread, inbound and (from Phase 2) outbound.

**Every fact appears exactly once** — the score is on the score row, not repeated in the
header narrative; the evidence quote lives in the source panel, not duplicated beside the
field.

### Ops `/ops`
- **Watcher**: last run, trigger, duration, and the counters from `ingest_run` (seen,
  skipped-duplicate, created, updated, not-applications, needs-attention, errors); the last
  10 runs as a sparkline table. **Poll now** button (returns immediately, status polls).
- **Google access**: a status strip showing, as booleans and one address each, whether
  mailbox impersonation is working, which mailbox is being watched, the scope query in force,
  and whether the outbound sender alias is verified. **Amber** when Google is not configured
  ("Google not configured — the watcher is idle. Run `google-auth-check`."), **red** with the
  actionable message when it is configured but broken (e.g. the sender alias is missing).
  Never shows a token, a key, or any part of one — presence and status only.
- **Error queue**: kind, subject, message, attempts, age; **Retry** and **Dismiss** per row.
  Items marked non-retryable (e.g. a provider spending cap) show the provider's own message
  and **no Retry button** — offering a retry that cannot succeed is a lie in the UI.
  **Empty:** "No errors. When something fails it lands here — it is never dropped."
- **Costs**: overall tokens and approximate USD, then a per-role table, then per-node. The
  dollar column is labelled *approximate (token counts are exact)*. A red banner when the
  daily cap is hit, naming `ATS_LLM_DAILY_COST_LIMIT_USD`.
- **Not applications** (`/ops/non-applications`): what the classifier rejected and why, each
  with **This is an application** to re-run it.

---

## Phase 2 screens

- **Draft review modal** — opens on any batch action. One card per selected candidate with
  the AI-drafted subject and body, fully editable, showing "3 messages will be sent as
  replies in the existing thread, from **contact@smalltech.in**." — the sender is stated
  explicitly, and is the actual configured send-as address rather than hard-coded copy, so
  the user can never be surprised by which address a candidate sees. The confirm button reads
  **Send 3 messages** — *that click is the approval*. It disables immediately and shows
  per-item progress; partial failures are listed per candidate with a retry, never a blanket
  "something went wrong". Destructive/irreversible copy on the rejection variant names the
  stage change.
- **Pipeline board `/pipeline`** — one role, columns by stage, counts per column, cards
  showing name + score + days-in-stage. Read-only ordering; the stage change is an explicit
  action with a reason, not a silent drag.
- **Stalled `/stalled`** — grouped by *what* is missing (no form response / no booking /
  no feedback), each row with days waiting and the action that would unstick it. Header copy:
  **"Nothing here is chased automatically — this is your list."**

## Phase 3 screens

- **Compare `/compare`** — 2–6 shortlisted candidates as columns, the role's criteria as
  rows, each cell the 0–5 score with the justification on hover/expand; the best score in a
  row is emphasised. Horizontal scroll only inside the matrix, never the page.
- **Debrief `/debrief`** — all panel feedback for the role aggregated on one page, grouped by
  candidate then panelist (attributed where given), plus a **Calibrate finalists** section:
  per-criterion contrasts between the finalists. A standing note: *"No recommendation is
  produced — the decision is yours."* Each finalist card ends with **Record decision**.
- **Decision form** — outcome (hire / no-hire / hold), **required** reasoning textarea, actor
  name; on save it appears immediately in the decision log.
- **Analytics `/analytics`** — funnel bars per stage, median and p90 time-in-stage, and the
  largest drop-off transition called out in a sentence. Per role, and all roles combined.
- **One-pager `/export/one-pager/{id}`** — a single print-clean page: header, summary,
  criteria scores with justifications, risk flags, panel feedback, decision. **Print / Save
  as PDF** triggers `window.print()`; `print.css` hides nav and chrome.

## Phase 4 screens

- **Search `/search`** — one query box across everyone ever. Results show name, headline,
  matched snippet with the query term highlighted, roles applied to, and when. Filters by
  role and stage. **Empty:** "Search every candidate you've ever received — try a skill,
  a company, or a name."
- **In-app feedback `/feedback/{token}`** — a token-linked form mirroring the Google Form's
  questions; on submit, a thank-you page. Produces the identical `feedback_response` record.
- **Purge confirmation** — a modal naming exactly what will be destroyed
  ("2 applications, 5 emails, 3 files, all AI-derived data") and requiring the candidate's
  name typed to confirm. Irreversible; says so.

---

## Interaction guarantees

- Every action acknowledges within ~100ms (button disables, row highlights, toast appears).
- Long work (poll, send, rescore, calibrate) shows **real** progress from the server — no
  fake spinners, no spinner over an instant operation.
- Destructive or irreversible actions (reject, purge, merge) confirm and name what is lost.
- All errors render a human sentence and a next step; never a stack trace, never a bare code.
- Full keyboard operation: `j`/`k` move the queue selection, `x` toggles a checkbox, `Enter`
  opens the dossier, `Esc` closes any modal — and every one of these is also reachable by
  Tab + Space/Enter with a visible focus ring.
- `prefers-reduced-motion` is respected; no state is conveyed by colour alone (every colour
  signal carries an icon or text label).
