# HTTP + CLI Contract

Single origin: `http://127.0.0.1:8787` (`ATS_HOST`/`ATS_PORT`). Screens: `ui.md`.
Error envelope and status conventions: `architecture.md` → `## Conventions`.

Two surfaces share the process:
- **HTML routes** (`GET`) render server-side Jinja2 pages. On failure they render
  `templates/error.html` with a human sentence and a link back — never a stack trace.
- **JSON routes** (`POST`, and the few `GET`s the JS polls) always return the envelope
  `{"ok": true, "data": …}` / `{"ok": false, "error": {"code","message","detail"}}`.

There is no authentication until Phase 5 (local-only by design); Phase 5 adds a
password-gated session when `ATS_ENV=production`. All `POST` routes are CSRF-protected by a
same-origin token rendered into `base.html`.

---

## Phase 1

### HTML

| Method | Path | Renders |
|---|---|---|
| GET | `/` | Dashboard home: watcher status strip, open roles with queue counts, `needs_attention` count |
| GET | `/health` | Plain `{"ok":true,"data":{"status":"ok","version":"…","db":"ok"}}` (JSON; used by the boot check) |
| GET | `/roles` | Role list |
| GET | `/roles/new` | Role editor (create) |
| GET | `/roles/{role_id}` | Role editor + criteria list + `criteria_version` |
| GET | `/queue` | Triage queue. Query: `role_id`, `stage` (default `new`), `attention` (`all\|only\|none`), `sort` (`score_desc` default \| `received_desc`), `page` |
| GET | `/candidates/{candidate_id}` | Candidate dossier (all applications for the person) |
| GET | `/applications/{application_id}` | Dossier scrolled to one application (same template) |
| GET | `/attachments/{attachment_id}/file` | The original resume bytes, `Content-Disposition: inline`, original filename and mime |
| GET | `/ops` | Watcher status, recent ingest runs, error queue, cost totals |
| GET | `/ops/non-applications` | Emails classified `is_application=false`, with the classifier's reason and a "This **is** an application" button |

### JSON

| Method | Path | Body / effect |
|---|---|---|
| POST | `/api/roles` | `{title, description, keywords[], status}` → creates a role |
| PATCH | `/api/roles/{role_id}` | Partial role update |
| POST | `/api/roles/{role_id}/criteria` | `{title, description, is_hard_requirement, weight, scale_hint}` → bumps `criteria_version` |
| PATCH | `/api/criteria/{criterion_id}` | Partial update → bumps `criteria_version` |
| DELETE | `/api/criteria/{criterion_id}` | → bumps `criteria_version` |
| POST | `/api/ops/poll` | Runs one inbox poll **in the background**, returns `{ingest_run_id}` immediately |
| GET | `/api/ops/status` | `{last_run: {...}, running: bool, stalled: bool, open_errors: int, cost: {overall_usd, overall_tokens, by_role: [...]}}` — polled by `ops.js` every 5s |
| POST | `/api/ops/errors/{item_id}/retry` | Re-runs the failed unit; returns the new outcome |
| POST | `/api/ops/errors/{item_id}/dismiss` | `{reason}` → sets `resolved_at`/`resolved_by` |
| POST | `/api/applications/{id}/assign-role` | `{role_id}` → clears `needs_attention: role`, resumes the pipeline at `score` |
| POST | `/api/applications/{id}/rescore` | Rescores against the current `criteria_version` |
| POST | `/api/applications/{id}/reopen` | `{reason}` → reverses `auto_rejected` back to `new`, writes a `stage_event` |
| PATCH | `/api/applications/{id}/fields` | `{field_path, value}` → a **human correction** to an extracted field; writes an `ai_decision(outcome="human_correction")` and clears the matching `needs_attention` item |
| POST | `/api/attachments/{id}/text` | `{text}` → manually supplied resume text when extraction failed; resumes the pipeline at `extract` |
| POST | `/api/emails/{id}/mark-application` | Re-classifies a non-application email as an application and runs the pipeline |
| POST | `/api/candidates/{id}/merge` | `{into_candidate_id, reason}` → manual duplicate merge |

Pagination is `page` + `page_size` (default 50, max 200); every list response carries
`{"items": [...], "page", "page_size", "total"}` inside `data`.

---

## Phase 2

| Method | Path | Body / effect |
|---|---|---|
| GET | `/pipeline` | HTML board of one role's applications by stage. Query: `role_id` |
| GET | `/stalled` | HTML: applications missing a form response, a booking, or panel feedback, with days-waiting |
| POST | `/api/actions/draft` | `{application_ids[], channel}` → returns one editable draft **per application** (`{application_id, subject, body_text, draft_id}`). No send. |
| POST | `/api/actions/send` | `{items: [{application_id, channel, subject, body_text}], trigger_token}` → **this call is the approval**. Claims idempotency keys, sends, returns per-item `{application_id, state, outbound_message_id, error?}`. Partial success is reported per item, never as a blanket failure. |
| POST | `/api/actions/reject` | `{items: [...], trigger_token}` → same contract, `channel=rejection`, also moves each to `rejected` with the reason |
| POST | `/api/applications/{id}/stage` | `{to_stage, reason}` → manual stage change by a human |
| POST | `/api/sync/forms` \| `/api/sync/calendly` \| `/api/sync/sheet` | Runs that sync now; returns counts |
| GET | `/api/outbound/{id}` | Current state of one outbound message |

`trigger_token` is a per-page-render nonce; replaying the same token with the same
`(application_id, channel)` is answered "already sent" from the existing
`outbound_message` — the double-click and page-refresh defence (`data.md` → idempotency).

---

## Phase 3

| Method | Path | Body / effect |
|---|---|---|
| GET | `/compare` | HTML side-by-side criteria matrix. Query: `application_ids` (2–6, comma-separated) |
| GET | `/debrief` | HTML debrief pack for a role: aggregated panel feedback + finalist calibration. Query: `role_id` |
| GET | `/analytics` | HTML funnel + time-in-stage + drop-off. Query: `role_id` (or all) |
| GET | `/export/one-pager/{application_id}` | Print-optimised HTML one-pager (`print.css`); the browser's print dialog produces the PDF |
| POST | `/api/debrief/{role_id}/calibrate` | `{application_ids[]}` → runs the `calibrate` node; returns per-criterion comparisons. Never names a preferred candidate. |
| POST | `/api/applications/{id}/decision` | `{outcome, reasoning, decided_by}` → creates a `hiring_decision`, moves to `decided` |
| GET | `/api/analytics/{role_id}` | JSON funnel counts, median/p90 time-in-stage per stage, largest drop-off transition |

---

## Phase 4

| Method | Path | Body / effect |
|---|---|---|
| GET | `/search` | HTML full-text search across all candidates ever. Query: `q`, `role_id`, `stage`, `page` |
| GET | `/api/search` | `?q=` → `{items: [{candidate_id, full_name, headline, snippet, roles_applied[], last_seen_at}], total}` — snippet from FTS5 `snippet()` |
| GET | `/feedback/{token}` | HTML in-app panel feedback form for one interview (unguessable token, no login) |
| POST | `/api/feedback/{token}` | `{ratings[], overall_comment, recommendation, panelist_name?, panelist_email?}` → writes a `feedback_response` with `source="in_app"` |
| POST | `/api/candidates/{id}/purge` | `{reason, confirm_name}` → the one-action deletion; `confirm_name` must equal the candidate's name |
| POST | `/api/ops/digest/send-now` | Sends the daily digest immediately (for testing) |

---

## CLI

`uv run python -m ats.cli <command>` — run from the repo root.

| Command | Purpose | Phase |
|---|---|---|
| `google-auth-check` | **Verifies the whole Google access path** against the real APIs (see below); prints booleans and counts only | 1 |
| `verify-llm` | One minimal real call per tier; prints slug, latency, tokens | Scaffold |
| `google-auth` | *Fallback path only* (`ATS_GOOGLE_AUTH_MODE=user_oauth`): one-time desktop OAuth flow; writes `ATS_GOOGLE_TOKEN_FILE`. Not used on the primary service-account path | 1 |
| `poll-once` | One synchronous inbox poll with a printed per-message report | 1 |
| `reprocess --message-id <gmail_id> [--force]` | Re-run the pipeline for one message (`--force` bypasses the content-hash cache) | 1 |
| `costs [--role <slug>] [--since <date>]` | Print the cost ledger | 1 |
| `sync forms\|calendly\|sheet\|feedback` | Run one sync now | 2/3 |
| `digest --send` | Build and send the digest | 4 |
| `reindex` | Rebuild the FTS5 index from scratch | 4 |
| `purge --candidate-id <id> --reason "<why>"` | Deletion on request | 4 |
| `healthcheck [--remote <url>]` | Local or remote liveness + watcher freshness | 5 |

Every command exits non-zero on failure, writes errors to stderr, and honours `--json` for
machine-readable output where it prints a report.

### `google-auth-check`

The Google counterpart of `verify-llm`: it proves the access model in
`architecture.md` → `## Google Access Model` actually works, against the **real** APIs, in
one command. It performs five checks in order and **stops at the first failure**, printing
what to fix:

| # | Check | Passes when | Printed |
|---|---|---|---|
| 1 | **Impersonation** | A service-account credential with `ATS_GOOGLE_IMPERSONATE_USER` as subject mints a token and `users.getProfile` succeeds | `impersonation: ok`, `mailbox: <address>` |
| 2 | **Scoped query** | `users.messages.list` with `ATS_GMAIL_QUERY` + the lookback window returns without error | `query_matched_messages: <count>` |
| 3 | **Send-as alias** | `users.settings.sendAs.list` contains `ATS_GMAIL_SEND_AS`, verified | `send_as_alias: <address>`, `verified: true` |
| 4 | **Sheets reachable** | A metadata read of `ATS_SHEETS_SPREADSHEET_ID` succeeds (skipped, and reported as `skipped`, if unset) | `sheets: ok`, `tab_present: true` |
| 5 | **Forms reachable** | `forms.get` on each configured form id succeeds (skipped and reported if unset) | `forms: ok`, `forms_checked: <count>` |

Rules:

- **Never prints token material** — no access token, no refresh token, no private key, no
  key-file contents, no client secret. Output is booleans, counts, and the addresses/ids the
  operator themselves configured. This is `support/rules/secret-hygiene.md` applied to a
  diagnostic command, which is exactly where such leaks normally happen.
- **Read-only.** It sends no mail, writes no Sheet cell, applies no label, and creates no
  alias. Running it against the production mailbox must be harmless and repeatable.
- Check 2 reports a **count only** — never subjects, senders, or bodies from a real person's
  mailbox.
- Exits non-zero on any failure, naming the exact env var, the missing scope, or the Admin
  Console step required.
- `--json` emits the same fields as one object for gate scripting.
