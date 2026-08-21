# Architecture

Product definition and phases: `roadmap.md`. AI design: `agent.md`. Data model: `data.md`.
HTTP contract: `api.md`. Screens: `ui.md`.

---

## System Overview

A single Python process serves everything:

```
                    ┌──────────────────────────────────────────────┐
   Gmail  ─poll──▶  │  Scheduler (APScheduler, in-process)         │
   Forms  ─poll──▶  │   · poll_inbox        every 15 min           │
 Calendly ─poll──▶  │   · sync_forms        every 30 min           │
                    │   · sync_calendly     every 30 min           │
                    │   · mirror_sheet      every 15 min           │
                    │   · daily_digest      once daily             │
                    └───────────────┬──────────────────────────────┘
                                    │ enqueues work
                    ┌───────────────▼──────────────────────────────┐
                    │  Ingest service  →  Application Pipeline     │
                    │  (dedupe, idempotency)   (agent.md graph)    │
                    └───────────────┬──────────────────────────────┘
                                    │
   Gemini  ◀──LLM boundary──────────┤
                                    ▼
                    ┌──────────────────────────────────────────────┐
                    │  SQLite (source of truth) + file store       │
                    └───────────────┬──────────────────────────────┘
                                    │
        ┌───────────────────────────┼──────────────────────────┐
        ▼                           ▼                          ▼
  FastAPI + Jinja2            Sheet mirror (one-way)     Gmail send
  dashboard @ :8787           Google Sheets              (in-thread, From:
  (server-rendered HTML)                                  the group alias)
```

**Google identity.** Every Google call (Gmail read, Gmail send, Sheets, Forms) is made by a
**Workspace service account with domain-wide delegation, impersonating one real member
mailbox** — see `## Google Access Model` below. The ATS never holds a human's password and
never runs a browser consent flow on the primary path.

**Direction of truth.** Everything flows *into* the database and *out* to the Sheet. No
external system ever writes back into the app's records except through a **sync service**
that owns exactly one field group (form answers, Calendly booking, feedback responses) and
records an audit event for the change.

## Components

| Component | Responsibility |
|---|---|
| `ats.web` | FastAPI app: server-rendered dashboard + a small JSON action API |
| `ats.scheduler` | APScheduler jobs; every job is also invocable as a CLI command and from the Ops page |
| `ats.services.ingest` | Gmail poll → per-message idempotent processing → pipeline invocation → persistence |
| `ats.pipeline` | The agent graph (`agent.md`): classify → extract → score → finalize |
| `ats.llm` | Provider-agnostic LLM client; Gemini adapter; tier routing; retry/backoff; cost accounting |
| `ats.integrations` | Thin typed wrappers over Gmail, Sheets, Forms, Calendly, Google credentials (service-account impersonation), resume text extraction |
| `ats.services.outbound` | Human-initiated outbound sends with idempotency keys and state machine |
| `ats.db` | SQLAlchemy models, repositories, Alembic migrations |
| `ats.services.file_store` | Original resume/attachment bytes on disk, content-addressed |

## Data Flow — the Phase 1 core path

1. `poll_inbox` lists Gmail message IDs matching `ATS_GMAIL_QUERY` newer than the stored
   `history_id` / internal date watermark, capped at `ATS_POLL_MAX_MESSAGES_PER_RUN`.
2. For each message ID: if an `email_message` row with that `gmail_message_id` exists →
   **skip, zero LLM calls**. Otherwise fetch the full message, persist headers, body text,
   and every attachment to the file store (content-addressed by SHA-256).
3. Extract plain text from each attachment (`.pdf`, `.docx`, `.doc`, `.txt`, `.rtf`).
   Failure → `needs_attention` with `could_not: resume_text`, plus an `error_queue` row.
4. The pipeline runs (`agent.md`): **classify** (fast tier) → if not an application, mark the
   email `not_an_application` and stop, still logged and visible. → **extract** (fast tier,
   one batched call over resume text + email body) → **role match** (deterministic, then a
   fast-tier tiebreak only when ambiguous) → **score** (scoring tier, one batched call over
   all criteria).
5. `dedupe` links the application to an existing candidate on exact email match or a strong
   name + phone/alternate-email match; otherwise creates a candidate.
6. Hard-criteria mismatch → stage `auto_rejected` with the failing criteria named. Otherwise
   stage `new`.
7. Every step writes an `ai_decision` row (input digest, output digest, model, tier, tokens,
   latency, reasoning) and every stage change writes a `stage_event`.
8. The dashboard reads it back: ranked queue, dossier, ops.

**Content-hash idempotency.** A resume is keyed by `sha256(bytes)`. If an `extraction` row
already exists for that hash **and** the same `extraction_prompt_version`, the extraction is
reused rather than re-called. Scoring is keyed by `(extraction_id, role_criteria_version)`.
This is what makes "never re-process the same resume twice" mechanical rather than a promise.

---

## Stack

> **Assumed:** intake said "no preference — you choose" for everything except the LLM
> provider (Gemini, binding) and the access model (local web dashboard, binding). Every
> choice below is derived from a requirement and is not re-litigated mid-build.

| Layer | Choice | Rationale (traced to a requirement) |
|---|---|---|
| Language / runtime | **Python 3.11** (the 3.11.15 already on the machine), managed by **uv** | Gmail/Sheets/Forms need `google-api-python-client`; resume parsing needs `pypdf`/`python-docx`; both ecosystems are strongest and most stable in Python. Node has no comparable DOCX/PDF text extraction story. |
| Package/venv manager | **uv** | One tool for venv + lock + `uv run` prefix; works identically on Windows PowerShell, satisfying the "run commands must work on Windows" constraint. |
| Web framework | **FastAPI** + **Uvicorn** | Needs both server-rendered HTML pages and a small JSON action API in one process; FastAPI does both with typed request/response models (the "types at boundaries" rule). |
| Templating | **Jinja2**, server-rendered | The four working sessions are read-heavy tables and detail pages — no complex client state. |
| Frontend | **Zero-build static**: one hand-written `app.css`, a few ES-module `.js` files, served single-origin by the backend at `http://127.0.0.1:8787/` | Harness default; the only genuinely interactive surfaces (multi-select, draft-review modal, evidence highlighting, comparison matrix) are ~300 lines of vanilla JS. A bundler would add a build step to every gate for no capability. |
| Database | **SQLite** (`data/ats.db`), accessed via **SQLAlchemy 2.0** ORM | Scale is hundreds of records, one writer process, one user, running **locally** (binding). SQLite *is* the production engine here — not a stand-in — so tests run on the production engine as doctrine requires. It also ships **FTS5** in CPython's bundled SQLite, which delivers the talent-pool full-text search with zero extra infrastructure. WAL mode enabled. |
| Migrations | **Alembic** (declared as a main dependency, not dev-only) | Schema evolves every phase; `alembic current` is the verify command the scaffold gate requires. |
| Scheduler | **APScheduler** `BackgroundScheduler`, in-process, started with the app | "~15 minutes is fine, near-real-time not required" — a separate worker/broker (Celery + Redis) is unjustified infrastructure for five cron-shaped jobs. |
| LLM provider | **Google Gemini** via `google-genai` (binding) | Stated at intake. |
| LLM boundary | Internal `LLMClient` protocol in `ats.llm.client`; `GeminiProvider` adapter; tier chosen by name (`fast` / `scoring`), model slug from env | Requirement: "make the provider layer thin so the tier can be swapped by config". App code never imports `google.genai`. |
| Resume text | **pypdf** (PDF), **python-docx** (DOCX), **striprtf** (RTF), plain read (TXT); legacy `.doc` is unsupported → `needs_attention` | Covers what applicants actually attach; no external binary (LibreOffice/`antiword`) may be assumed on the Windows host. |
| Google APIs | `google-api-python-client` + `google-auth`, **Workspace service account with domain-wide delegation**, impersonating one real member mailbox (`google.oauth2.service_account.Credentials.with_subject`) | The hiring address `contact@smalltech.in` is a **Google Group**, which has no API-readable mailbox, so the ATS must read a member's real mailbox instead; the user is a **super-admin of `smalltech.in`**, so DWD is available. A service-account key needs no browser consent step and has no refresh token to babysit, which is what an unattended 24/7 poller requires. See `## Google Access Model`. |
| Calendly | REST v2 with a **Personal Access Token**, **polled** (not webhooks) | Local app has no public HTTPS endpoint for a webhook; polling matches the 15–30 min tolerance. |
| Logging | **structlog** → JSON lines to stdout and `data/logs/ats.jsonl` | Requirement: failures must surface; "silence must never be mistaken for working". |
| HTTP client | **httpx** | Calendly + any non-Google REST; one client, timeouts configured centrally. |
| Testing | **pytest**, `pytest-asyncio` not required (sync code), **Playwright** (Chromium) for E2E | The batch-action and evidence surfaces are JS-driven, so the smoke must be a headless-browser run. |
| PDF export | **Browser print** (`print.css` + `window.print()`), no server-side PDF engine | "printable/PDF one-pager" — a print stylesheet gives a real PDF via the OS print dialog on Windows with zero extra dependency (no wkhtmltopdf/GTK install). |
| Formatting / lint | **ruff** (format + lint), **mypy** on `src/ats` | Dev-only; not gate-blocking but run before each commit. |

### Model tiers

| Tier | Env var | Default slug | Used by |
|---|---|---|---|
| `fast` | `ATS_LLM_MODEL_FAST` | `gemini-3.7-flash` | classify, extract, role-tiebreak, outbound drafts, digest |
| `scoring` | `ATS_LLM_MODEL_SCORING` | `gemini-3.1-pro-preview` | criteria scoring, debrief calibration |

Both slugs were confirmed present and `generateContent`-capable on the project's own key via
a real `ListModels` call. The previously-specified `gemini-3.1-flash` / `gemini-3.1-pro` do
**not exist** — they return `404 NOT_FOUND` — and must not reappear anywhere in this repo.

> **Assumed:** slugs are **explicitly pinned**, never the `-latest` aliases
> (`gemini-flash-latest`, `gemini-pro-latest`). An alias re-points silently, which would
> change scoring behaviour part-way through a live hire and make the `ai_decision` audit
> trail dishonest — two candidates recorded under "the same model" would in fact have been
> judged by different ones. A slug change must be a visible `.env` edit.

> **Assumed:** `gemini-3.1-pro-preview` carries **preview-status risk** (previews can be
> withdrawn or re-versioned without notice). **`gemini-2.5-pro` is the named stable
> fallback** for the scoring tier: if `verify-llm` 404s on the preview slug, set
> `ATS_LLM_MODEL_SCORING=gemini-2.5-pro` in `.env` and re-run. Never change code for this.
> Other verified-available slugs on this key, in preference order for the fast tier:
> `gemini-3.6-flash`, `gemini-3.5-flash`, `gemini-2.5-flash`.

> **Assumed:** the `ATS_LLM_PRICE_*` values are **placeholders that have not been checked
> against the chosen slugs**. Before any dollar figure in the cost ledger is treated as
> real, the four prices must be re-read from Google's published pricing page for
> `gemini-3.7-flash` and the scoring slug actually in use, and written into `.env`. Until
> then the Ops page's USD column is an order-of-magnitude indication only; the token counts
> beside it are exact and authoritative.

### Deploy-time dependencies (main dependency block, never dev-only)

`fastapi`, `uvicorn[standard]`, `jinja2`, `sqlalchemy`, `alembic`, `apscheduler`,
`pydantic`, `pydantic-settings`, `python-dotenv`, `structlog`, `httpx`, `google-genai`,
`google-api-python-client`, `google-auth` (service-account credentials + impersonation),
`google-auth-oauthlib` (fallback user-OAuth path only), `pypdf`, `python-docx`,
`striprtf`, `python-multipart`.

Dev group: `pytest`, `pytest-cov`, `playwright`, `ruff`, `mypy`, `types-*`.

---

## Layout

All commands run from the repo root. Application source lives only under `src/ats/` — one
package root, extended in place, never duplicated.

```
ai-ats/
├─ README.md
├─ pyproject.toml                 # deps, ruff/mypy/pytest config, [project.scripts]
├─ uv.lock
├─ alembic.ini
├─ .env.example                   # every var in ## Environment Variables
├─ .gitignore                     # .env, data/, .secrets/, .venv/
├─ spec/                          # this spec — committed with the code it governs
│  ├─ roadmap.md  architecture.md  agent.md  data.md  api.md  ui.md
│  └─ capabilities/  index.md + one file per capability
├─ src/
│  └─ ats/
│     ├─ __init__.py
│     ├─ __main__.py              # `uv run python -m ats` → uvicorn on ATS_PORT
│     ├─ cli.py                   # `uv run python -m ats.cli <cmd>`
│     ├─ config.py                # Settings (pydantic-settings, env_prefix ATS_, extra=ignore)
│     ├─ logging_setup.py         # structlog config + request/trace id middleware helpers
│     ├─ scheduler.py             # APScheduler job registry; each job also a CLI command
│     ├─ errors.py                # AppError hierarchy + the response envelope shape
│     ├─ db/
│     │  ├─ engine.py             # engine, SessionLocal, WAL pragma, reset_engine() seam
│     │  ├─ base.py               # DeclarativeBase, TimestampMixin, UUID pk helper
│     │  ├─ models/
│     │  │  ├─ role.py  criterion.py  candidate.py  application.py
│     │  │  ├─ email_message.py  attachment.py  extraction.py  profile_claim.py
│     │  │  ├─ criterion_score.py  risk_flag.py
│     │  │  ├─ stage_event.py  ai_decision.py  llm_call.py
│     │  │  ├─ outbound_message.py  form_response.py  interview_booking.py
│     │  │  ├─ feedback_response.py  hiring_decision.py
│     │  │  ├─ ingest_run.py  error_queue_item.py  sync_state.py
│     │  │  └─ search_index.py    # FTS5 virtual table (Phase 4)
│     │  └─ repositories/         # one module per aggregate; typed in/out, no ORM leakage
│     ├─ migrations/
│     │  ├─ env.py
│     │  └─ versions/             # 0001_baseline … 0005_search
│     ├─ llm/
│     │  ├─ client.py             # LLMClient protocol, LLMRequest/LLMResponse, tier enum
│     │  ├─ gemini.py             # the only file importing google.genai; retry/backoff here
│     │  ├─ stub.py               # optional offline fallback, node-tagged, visibly labelled
│     │  ├─ tiers.py              # tier → model slug + price resolution from settings
│     │  └─ cost.py               # token → USD estimate; writes llm_call rows
│     ├─ prompts/                 # prompts are FILES, loaded at runtime, versioned
│     │  ├─ classify_email.md  extract_profile.md  score_application.md
│     │  ├─ draft_form_invite.md  draft_calendly_invite.md  draft_rejection.md
│     │  ├─ calibrate_finalists.md  daily_digest.md
│     │  └─ README.md             # prompt-version bump protocol
│     ├─ pipeline/                # the agent graph — mirrors agent.md 1:1
│     │  ├─ state.py              # ApplicationPipelineState
│     │  ├─ graph.py              # node registry, edges, run()
│     │  ├─ guardrails.py         # JSON-schema validation, span verification, repair pass
│     │  └─ nodes/
│     │     ├─ classify.py  extract.py  match_role.py  score.py
│     │     ├─ draft_outbound.py  calibrate.py  digest.py
│     │     └─ finalize.py
│     ├─ integrations/
│     │  ├─ google_auth.py        # service-account creds + .with_subject() impersonation;
│     │  │                        #   scope sets per API; fallback user-OAuth loader
│     │  ├─ gmail.py              # list/get/attachments/labels (group-scoped query only)
│     │  ├─ gmail_send.py         # in-thread reply, From: the verified group send-as alias
│     │  ├─ gmail_settings.py     # sendAs alias lookup/verification for google-auth-check
│     │  ├─ sheets.py  forms.py  feedback_forms.py  calendly.py
│     │  └─ resume_text.py        # bytes + mime → plain text + page/paragraph offsets
│     ├─ services/
│     │  ├─ ingest.py  dedupe.py  ranking.py  file_store.py  error_queue.py
│     │  ├─ outbound.py  idempotency.py  templates.py
│     │  ├─ form_sync.py  calendly_sync.py  feedback_sync.py  sheet_mirror.py
│     │  ├─ comparison.py  calibration.py  analytics.py  decisions.py
│     │  └─ search.py  digest.py  purge.py
│     └─ web/
│        ├─ app.py                # create_app(): routers, middleware, static, templates
│        ├─ deps.py               # request-scoped session, settings, current actor
│        ├─ routes/
│        │  ├─ health.py  dashboard.py  roles.py  queue.py  candidates.py
│        │  ├─ ops.py  costs.py  actions.py  pipeline.py
│        │  ├─ analytics.py  compare.py  debrief.py  export.py  decisions.py
│        │  └─ search.py  feedback.py  purge.py
│        ├─ templates/            # base.html + one per screen + _partials
│        └─ static/
│           ├─ css/app.css  queue.css  candidate.css  compare.css  print.css
│           └─ js/ops.js  queue.js  evidence.js  batch.js  compare.js  search.js
├─ tests/
│  ├─ conftest.py                 # test DB create/drop, app client, Playwright server fixture
│  ├─ fixtures/
│  │  ├─ emails/                  # ≥60 real-shaped applicant .eml files (burst fixture)
│  │  ├─ resumes/                 # pdf/docx/txt/rtf incl. scanned-image and corrupt files
│  │  └─ expected/                # known ranking + known analytics values
│  ├─ unit/  integration/  e2e/
└─ data/                          # GITIGNORED — runtime state
   ├─ ats.db  ats_test.db
   ├─ files/<sha256[:2]>/<sha256> # content-addressed originals
   └─ logs/ats.jsonl
└─ .secrets/                      # GITIGNORED — the service-account JSON key
                                  #   (and google_token.json on the fallback path)
```

`.secrets/` is gitignored **before** any file is created in it. The service-account JSON key
is a credential under `support/rules/secret-hygiene.md`: it is never committed, never
printed, never pasted into a chat or a log, and **never opened by an agent tool** — only the
running application reads it, by path, from `ATS_GOOGLE_SERVICE_ACCOUNT_FILE`.

### Run commands (Windows PowerShell, from the repo root)

```powershell
uv sync
uv run playwright install chromium        # once, for the E2E gate
uv run alembic upgrade head
uv run alembic current                    # verify: prints the head revision
uv run python -m ats.cli google-auth-check # impersonation, query count, send-as alias, Sheets/Forms
uv run python -m ats.cli verify-llm       # one real call per tier
uv run python -m ats                      # http://127.0.0.1:8787/
uv run python -m ats.cli poll-once        # one inbox poll, synchronously, with a printed report
uv run pytest tests/unit tests/integration -q
uv run pytest tests/e2e -q
```

> **Assumed:** port **8787** (not uvicorn's default 8000), overridable via `ATS_PORT`, per
> the no-default-dev-port rule.

---

## Conventions

### Naming
- Modules and functions `snake_case`; classes `PascalCase`; constants `UPPER_SNAKE`.
- Table names plural `snake_case` (`criterion_scores`); model classes singular
  (`CriterionScore`).
- Primary keys are `id: str` holding a UUIDv4 hex string (SQLite has no native UUID); all
  foreign keys `<entity>_id`.
- Timestamps are `*_at`, stored **UTC-naive** ISO-8601, rendered in `ATS_TIMEZONE`.
- Booleans read as assertions: `is_hard_requirement`, `has_evidence`, never `flag`.
- Enum-like columns are `str` + a `StrEnum` in `ats.db.models.enums` — never bare literals.

### Types at boundaries
- Every function crossing a module boundary takes and returns Pydantic models or dataclasses
  — never a raw `dict`. ORM objects never escape `ats.db.repositories`; repositories return
  Pydantic read-models.
- LLM node inputs/outputs are Pydantic models; the raw provider JSON is validated against the
  model before anything else touches it.

### Error shape
- One hierarchy in `ats.errors`: `AppError(code, message, detail, retryable)` with
  `IntegrationError`, `LLMError`, `ParseError`, `ValidationAppError`, `NotFoundError`.
- **JSON routes** return one envelope, always:
  `{"ok": true, "data": {...}}` or
  `{"ok": false, "error": {"code": "...", "message": "...", "detail": {...}}}`.
  Never a naked 500, never a stack trace to the client.
- **HTML routes** render `templates/error.html` with a human sentence and a link back — the
  pipeline's failure reaches the page via the state's `error` field, never as a framework
  exception.
- Retryable integration/LLM failures are retried in the adapter (3 attempts, exponential
  backoff 1s/4s/16s, jittered); on final failure they create an `error_queue_item` that the
  Ops page can re-run. **What counts as retryable is defined once in `## Retry Policy`** —
  in particular a cap/quota-exhausted 429 is `retryable=False` and is never retried.

### Logging fields
structlog JSON; every line carries `timestamp`, `level`, `event`, `trace_id`. Contextual:

| Context | Additional fields |
|---|---|
| HTTP request | `method`, `path`, `status`, `duration_ms` |
| LLM call | `node`, `tier`, `model`, `prompt_version`, `input_chars`, `input_tokens`, `output_tokens`, `cost_usd`, `duration_ms`, `attempt`, `error` |
| Integration call | `system`, `operation`, `duration_ms`, `attempt`, `error` |
| Ingest | `ingest_run_id`, `gmail_message_id`, `decision`, `candidate_id`, `application_id` |
| Outbound | `outbound_message_id`, `idempotency_key`, `state`, `channel` |

Secrets are logged by presence only (`api_key_present: true`); never a token, never a raw
`.env` value. Candidate PII beyond `candidate_id` and email-domain is not logged at INFO.

### Testing conventions
- `tests/unit` — pure, deterministic; clock injected as a `clock: Callable[[], datetime]`
  parameter; the stub LLM provider may be used; no network.
- `tests/integration` — **real** Gemini, Gmail, Sheets, Forms, Calendly with keys from
  `.env`; real SQLite engine at `ATS_TEST_DATABASE_URL` (`data/ats_test.db`), created and
  dropped by `conftest.py`. Assert structural invariants and computed values, not LLM prose.
- `tests/e2e` — `conftest.py` boots the real app via the documented run command on
  `ATS_PORT`, drives Chromium (Playwright), asserts rendered **content**.
- Test names are sentences: `test_second_application_from_same_email_links_to_existing_candidate`.
- Arrange / Act / Assert visibly separated; one concept per test.
- Stateful capabilities get a **second-interaction** test and a **restart-survival** test
  (e.g. poll twice → the second poll makes zero LLM calls; restart the process → the ranked
  queue and watcher watermark are unchanged).
- A missing required key BLOCKS the gate — a skipped real-key test is not a pass.

### Frontend conventions
- Semantic HTML (`<button>`, `<nav>`, `<main>`, `<label for>`); every interactive element
  keyboard-reachable with a visible focus ring.
- One spacing scale (4px base), one type scale, body text 16px, WCAG AA contrast.
- Every view designs all four states: empty (with the one action that fills it), loading
  (with context copy), error (human sentence + retry), populated.
- Each fact appears exactly once per screen — no dual representation.
- JS is plain ES modules, no bundler, no framework, no CDN dependency at runtime.
- Stubbed surfaces render a `.stub-panel` with the literal text
  `Not built yet — arrives in Phase N` and disabled controls, so a stub is never read as a bug.

---

## Integration Boundaries

Each integration module is the **only** place its SDK is imported, exposes typed functions,
and never touches the ORM.

| System | Operations used | Scope / auth | Failure behaviour |
|---|---|---|---|
| **Gmail (read)** | `users.messages.list` (q + `after:` watermark), `users.messages.get(format=full)`, `users.messages.attachments.get`, `users.labels.*` | `gmail.modify`, as the impersonated subject; **`userId` is always the impersonated mailbox and `q` always carries the group scope** | Retry 3×; then `error_queue_item(kind=gmail_fetch)`; watermark NOT advanced past the failed message |
| **Gmail (send)** | `users.messages.send` with `threadId` + `In-Reply-To`/`References` headers, `raw` MIME whose `From:` is the **verified `contact@smalltech.in` send-as alias** | `gmail.send` | Send is guarded by an idempotency key claimed *before* the API call; on unknown outcome the reconciler searches the thread for the key's `X-ATS-Idempotency-Key` header before ever retrying. **A missing/unverified alias fails the send loudly — never a silent fall back to the person's own address** |
| **Gmail (settings)** | `users.settings.sendAs.list` (and `.create`/`.get` only if the app is asked to provision the alias) | `gmail.settings.basic`; `gmail.settings.sharing` **only** if the app must create the alias | Read-only at verification time; absence is reported as an actionable failure by `google-auth-check`, never auto-worked-around |
| **Google Sheets** | `spreadsheets.values.update` on `<tab>!A1` with the full candidate table (header + rows), one write per sync | `spreadsheets` | One-way only. Retry 3×; then `error_queue_item(kind=sheet_sync)`; the app never reads the Sheet back |
| **Google Forms (screening + feedback)** | `forms.get` (question schema), `forms.responses.list` (`filter=timestamp > <watermark>`) | `forms.responses.readonly`, `forms.body.readonly` | Read-only pull-back; unmatched responses (no email match) land in `needs_attention` on the form-response record, never discarded |
| **Calendly** | `GET /scheduled_events?user=<uri>&min_start_time=<watermark>`, `GET /scheduled_events/{uuid}/invitees` | Personal Access Token, bearer | Polled every 30 min; booking matched to an application by invitee email, then by the tracking UTM on the sent link; unmatched → Ops error queue |
| **Gemini** | `generate_content` with `response_mime_type=application/json` + a response schema, per tier | API key | Retry 3× with backoff on **rate-limit** 429/5xx; a **cap/quota-exhausted 429 is not retried** (see `## Retry Policy`); schema-invalid output gets exactly **one** repair attempt (`agent.md`), then `needs_attention` — never a silent best guess |

---

## Google Access Model

### The constraint that decides everything here

The hiring address **`contact@smalltech.in` is a Google Group** in the `smalltech.in`
Workspace domain — **not** a user mailbox. A Google Group has no mailbox the Gmail API can
read: `users.messages.list` operates only against real user mailboxes, and the group's
archive is not exposed by any read API. This is a hard platform constraint, not a
preference, and no amount of scope-granting changes it.

Therefore:

- The ATS **reads an existing group member's real mailbox** — the user's own Workspace
  account, which already receives `contact@smalltech.in` mail by group distribution.
- That mailbox is **a real person's inbox**, not a dedicated `ats@` service account. The ATS
  is a guest in it and must be surgical: see *Surgical-in-a-human-inbox rules* below.
- Outbound is nevertheless sent **`From: contact@smalltech.in`**, so candidates see one
  consistent hiring address and their replies return to the group (and so to every member).

### Primary path — service account with domain-wide delegation

The user is a **Google Workspace super-admin for `smalltech.in`**, so domain-wide delegation
is available. This is the primary and only supported production path.

| Aspect | Decision |
|---|---|
| Credential | A Google Cloud **service account** JSON key at `ATS_GOOGLE_SERVICE_ACCOUNT_FILE` |
| Identity used | `Credentials.from_service_account_file(...).with_subject(ATS_GOOGLE_IMPERSONATE_USER)` — every Gmail/Sheets/Forms client is built from the impersonated credential |
| Why | Unattended 24/7 polling with **no browser consent step and no refresh token to babysit**. A user-OAuth refresh token can be revoked by a password change, an idle-expiry, or a consent-screen edit, each of which silently kills a watcher that is supposed to run for months. A DWD key does not expire and re-mints access tokens on demand. |
| Setup | Super-admin pastes the service account's **client ID** plus the scope list in *Admin Console → Security → Access and data control → API controls → Domain-wide delegation*. |

### OAuth scopes to authorise

These are the exact strings the super-admin must enter in the domain-wide delegation screen
alongside the service account's numeric client ID. Copy verbatim:

```
https://www.googleapis.com/auth/gmail.modify
https://www.googleapis.com/auth/gmail.send
https://www.googleapis.com/auth/gmail.settings.basic
https://www.googleapis.com/auth/spreadsheets
https://www.googleapis.com/auth/forms.body.readonly
https://www.googleapis.com/auth/forms.responses.readonly
```

The Admin Console accepts them comma-separated on one line:

```
https://www.googleapis.com/auth/gmail.modify,https://www.googleapis.com/auth/gmail.send,https://www.googleapis.com/auth/gmail.settings.basic,https://www.googleapis.com/auth/spreadsheets,https://www.googleapis.com/auth/forms.body.readonly,https://www.googleapis.com/auth/forms.responses.readonly
```

What each is for:

| Scope | Needed for |
|---|---|
| `gmail.modify` | Read messages/attachments and apply the single processed label. Read-only would forbid labelling. |
| `gmail.send` | `users.messages.send` for the in-thread outbound reply and the daily digest. |
| `gmail.settings.basic` | Read `users.settings.sendAs` to *verify* the `contact@smalltech.in` alias exists and is verified. |
| `spreadsheets` | The one-way Sheet mirror (`values.update`). |
| `forms.body.readonly` | Read the screening/feedback form question schema. |
| `forms.responses.readonly` | Pull form responses since the watermark. |

> **Assumed:** `gmail.settings.sharing` is **NOT** in the authorised set. It is only required
> to *create* a send-as alias, and creating an alias on a human's mailbox is a change the
> ATS must not make on its own. The alias is provisioned once by the admin; the app only
> reads it. If the user later wants the app to self-provision, add
> `https://www.googleapis.com/auth/gmail.settings.sharing` to the delegation list — that is
> the only change required.

### Sending as the group address

`contact@smalltech.in` **must exist as a verified send-as alias on the impersonated
mailbox** (`ATS_GOOGLE_IMPERSONATE_USER`). Because both are inside the same Workspace
domain and the address is a group the user belongs to, an admin can add it without an
email round-trip verification, but the app must not assume that.

- Every outbound MIME sets `From: <ATS_GMAIL_SEND_AS>` (default `contact@smalltech.in`) and
  `Reply-To` the same, so candidate replies land back in the group.
- **At verification and at first send in a process**, the app lists `users.settings.sendAs`
  and requires an entry whose `sendAsEmail` equals `ATS_GMAIL_SEND_AS` with
  `verificationStatus` of `accepted` (or the entry being the primary address).
- **If the alias is absent or unverified, the send FAILS LOUDLY**: an `IntegrationError`
  with code `send_as_alias_missing`, a red Ops banner, and the message
  *"`contact@smalltech.in` is not a verified send-as alias on `<impersonated user>`. Add it
  in Gmail → Settings → Accounts → 'Send mail as', then re-run `google-auth-check`."*
  The outbound record goes to `failed` with that reason and is retryable once fixed.
- **Silently falling back to sending as the person is forbidden.** A candidate receiving a
  rejection from a named individual's personal address instead of the hiring address is a
  real-world harm (it exposes an individual and breaks reply routing), and it would be
  invisible in the audit trail. Zero messages are sent rather than one wrong-From message.

### Surgical-in-a-human-inbox rules

The impersonated mailbox belongs to a person who uses it for everything. Binding:

1. **Ingestion is scoped to group mail only.** Every `users.messages.list` call sends
   `ATS_GMAIL_QUERY`, which is anchored on the group address. The ATS **must never read,
   label, archive, mark-read, move, or modify any message outside that query.** A code path
   that fetches a message id not returned by the scoped query is a defect.
2. **Exactly one label, namespaced.** `ATS_GMAIL_LABEL_PROCESSED` = `ATS/Processed`. It sits
   under a dedicated `ATS/` parent so the person can collapse, filter, or delete the whole
   namespace in one action, and so no existing label of theirs can collide. The ATS creates
   only this label, applies only this label, and **removes no label ever** — in particular it
   never removes `INBOX` (no archiving) and never touches `UNREAD` (the person's read state
   is theirs). Labelling is a *visible side effect in someone's daily inbox* and is
   deliberately the only one.
3. **No deletion, ever**, on any path, including the data-deletion capability — that purges
   the ATS's own store, never the mailbox.
4. A labelling failure is a warning, never a blocker (`capabilities/inbox-ingestion.md`).

### Fallback path — user OAuth (only if DWD cannot be enabled)

Retained so the option is not lost. Use **only** if domain-wide delegation is blocked (e.g.
admin policy forbids it, or the account ceases to be super-admin). Set
`ATS_GOOGLE_AUTH_MODE=user_oauth` and provide `ATS_GOOGLE_CLIENT_ID`,
`ATS_GOOGLE_CLIENT_SECRET`, `ATS_GOOGLE_TOKEN_FILE`; the user creates an OAuth client of
type **Desktop app**, and `uv run python -m ats.cli google-auth` opens a browser once and
writes a refresh token to `.secrets/google_token.json` (gitignored). The same scope list
applies. Everything downstream — the group-scoped query, the send-as alias requirement, the
surgical rules — is **identical**; only how the credential is obtained differs. The known
cost of this path is refresh-token fragility, which is exactly why it is not primary.

---

## Retry Policy

Applies to every external boundary (Gemini, Gmail, Sheets, Forms, Calendly).

| Class | Behaviour |
|---|---|
| Transient: 5xx, timeout, connection reset | Retry 3×, exponential backoff 1s/4s/16s, jittered |
| **Rate-limit 429** (per-minute/per-second quota) | Retry 3× with the same backoff; honour `Retry-After` when present. It self-clears. |
| **Cap/quota-exhausted 429** — a project spending cap, a billing cap, or an exhausted daily/lifetime quota | **DO NOT RETRY. Fail fast on the first response.** |
| 401 / 403 (invalid key, revoked credential, scope not granted, DWD not configured) | Do not retry; fail loudly naming the variable or the missing scope |

**Why cap-429 is not retried.** A spending-cap 429 never self-clears — the cap is a
standing configuration, not a moment of congestion. Retrying it burns three calls and ~21
seconds of backoff, delays the *actionable* error reaching the Ops page, and does so once
per queued message across a whole burst. Distinguishing the two is therefore load-bearing,
not a nicety.

**How they are distinguished.** On any 429, the adapter inspects the error payload
(`error.status`, `error.message`, and the `reason`/`quotaMetric` of any
`QuotaFailure`/`ErrorInfo` detail). If it matches a **cap/exhaustion** signal — text or
reason indicating a *spending cap*, *billing*, *quota exceeded* for a daily/total metric,
`RESOURCE_EXHAUSTED` with a non-rate `quotaMetric`, or a consumer-suspended/billing-disabled
reason — it is classified `cap`. Otherwise it is classified `rate_limit` and retried. **The
default on an unrecognised 429 is `rate_limit`** (retry), because wrongly failing fast on a
transient blip loses work, while the cap case is the one we can detect positively.

A `cap` classification produces: zero retries, an `error_queue_item` marked
`retryable=false`, a red Ops banner carrying **the provider's own message verbatim** (it
names the cap and the project), and `LLMError(code="provider_quota_exhausted",
retryable=False)`. The pipeline pauses new work exactly as it does for the local daily soft
cap — nothing is dropped, everything remaining is queued.

---

## Environment Variables

Every variable below appears in `.env.example` with a placeholder or the stated default.
All are prefixed `ATS_`. Secrets are never committed (`support/rules/secret-hygiene.md`).

### Core
| Var | Default | Purpose |
|---|---|---|
| `ATS_ENV` | `local` | `local` \| `production` |
| `ATS_HOST` | `127.0.0.1` | Bind address |
| `ATS_PORT` | `8787` | Dashboard port (non-default by rule) |
| `ATS_TIMEZONE` | `UTC` | IANA zone for all rendered times and the digest hour |
| `ATS_LOG_LEVEL` | `INFO` | |
| `ATS_LOG_FILE` | `data/logs/ats.jsonl` | JSON-lines log sink (stdout always on) |
| `ATS_DATABASE_URL` | `sqlite:///./data/ats.db` | Production engine |
| `ATS_TEST_DATABASE_URL` | `sqlite:///./data/ats_test.db` | Dedicated test DB, created/dropped by `conftest.py` |
| `ATS_FILE_STORAGE_DIR` | `./data/files` | Content-addressed originals |
| `ATS_ACTOR_NAME` | `Founder` | Name recorded as the human actor on audited actions (Phase 5 replaces this with a login) |

### LLM
| Var | Default | Purpose |
|---|---|---|
| `ATS_GEMINI_API_KEY` | *(unset)* | Google AI API key. **Optional at boot, required at the point of use** — see *Secret resolution* below |
| `ATS_LLM_PROVIDER` | `auto` | `auto` → real when the key is present, else the labelled stub. `real` \| `stub` force the choice |
| `ATS_LLM_MODEL_FAST` | `gemini-3.7-flash` | Fast tier slug — verify with `verify-llm` |
| `ATS_LLM_MODEL_SCORING` | `gemini-3.1-pro-preview` | Scoring tier slug — verify with `verify-llm`; stable fallback `gemini-2.5-pro` |
| `ATS_LLM_MAX_OUTPUT_TOKENS` | `8192` | Per call |
| `ATS_LLM_TIMEOUT_SECONDS` | `120` | Per call |
| `ATS_LLM_DAILY_COST_LIMIT_USD` | `5.00` | Soft cap; on breach the pipeline pauses and raises an Ops banner rather than spending on |
| `ATS_LLM_PRICE_FAST_INPUT_PER_MTOK` | `0.30` | For the USD estimate (prices change — this is config, not code) |
| `ATS_LLM_PRICE_FAST_OUTPUT_PER_MTOK` | `2.50` | |
| `ATS_LLM_PRICE_SCORING_INPUT_PER_MTOK` | `2.00` | |
| `ATS_LLM_PRICE_SCORING_OUTPUT_PER_MTOK` | `12.00` | |

> **Assumed:** the four price values are placeholders for the USD *estimate* only; token
> counts are exact and authoritative. The Ops page labels the dollar figure "approximate".
> They have **not** been checked against `gemini-3.7-flash` / `gemini-3.1-pro-preview` — see
> the `Assumed:` note under *Model tiers*.

### Google — identity
| Var | Default | Purpose |
|---|---|---|
| `ATS_GOOGLE_AUTH_MODE` | `service_account` | `service_account` (primary, DWD) \| `user_oauth` (documented fallback only) |
| `ATS_GOOGLE_SERVICE_ACCOUNT_FILE` | `./.secrets/ats-service-account.json` | Path to the service-account JSON key. Gitignored; never printed; never opened by an agent tool |
| `ATS_GOOGLE_IMPERSONATE_USER` | *(required for Google features)* | The **real member mailbox** the service account acts as, e.g. `you@smalltech.in`. Not the group |
| `ATS_GOOGLE_GROUP_ADDRESS` | `contact@smalltech.in` | The hiring **Google Group**. Anchors the ingestion query and is the outbound `From` |

### Google — fallback user-OAuth only (unused when `ATS_GOOGLE_AUTH_MODE=service_account`)
| Var | Default | Purpose |
|---|---|---|
| `ATS_GOOGLE_CLIENT_ID` | *(unset)* | Desktop OAuth client id — fallback path only |
| `ATS_GOOGLE_CLIENT_SECRET` | *(unset)* | Fallback path only |
| `ATS_GOOGLE_TOKEN_FILE` | `./.secrets/google_token.json` | Written by `cli google-auth`; gitignored; fallback path only |

### Google — Gmail
| Var | Default | Purpose |
|---|---|---|
| `ATS_GMAIL_USER_ID` | `me` | Gmail API `userId`. `me` resolves to **the impersonated subject** (`ATS_GOOGLE_IMPERSONATE_USER`), never to the group — a group address here is a configuration error and is rejected at verification |
| `ATS_GMAIL_QUERY` | `(to:contact@smalltech.in OR cc:contact@smalltech.in OR list:contact@smalltech.in) -in:chats -in:sent` | **Group-scoped** base search, combined with the stored date watermark (`after:`). The `list:` disjunct matches the `List-ID`/`List-Post` headers Google Groups adds, which is the most reliable signal for group-distributed mail; `to:`/`cc:` catch direct addressing. Nothing outside this query is ever read or modified |
| `ATS_GMAIL_LOOKBACK_DAYS` | `30` | Watermark floor on first ever run |
| `ATS_GMAIL_LABEL_PROCESSED` | `ATS/Processed` | The **only** label the ATS ever creates or applies, namespaced under `ATS/` so the mailbox owner can filter or delete the whole namespace in one action. No label is ever removed; `INBOX`/`UNREAD` are never touched |
| `ATS_GMAIL_SEND_AS` | `contact@smalltech.in` | The verified send-as alias used as `From:`/`Reply-To` on every outbound. Absent or unverified → the send fails loudly; there is no fallback to the person's own address |
| `ATS_POLL_INTERVAL_MINUTES` | `15` | |
| `ATS_POLL_MAX_MESSAGES_PER_RUN` | `100` | |
| `ATS_INGEST_CONCURRENCY` | `4` | Applications processed in parallel per poll (`agent.md` → Concurrency) |

> **Assumed:** `ATS_GMAIL_QUERY` deliberately does **not** include `has:attachment`. The
> group scope is the surgical constraint that keeps the ATS out of the person's private
> mail; an attachment filter would additionally make *invisible* every application whose CV
> is pasted inline or linked from a drive — those must still be ingested, classified, and
> land as `needs_attention: resume_text` rather than never being seen at all, which the
> "nothing is silently dropped" rule requires. Append `has:attachment` in `.env` if the
> volume of non-application group mail ever justifies it; it is a config change, not code.

### Google — Sheets & Forms
| Var | Default | Purpose |
|---|---|---|
| `ATS_SHEETS_SPREADSHEET_ID` | *(Phase 2)* | Mirror target |
| `ATS_SHEETS_TAB_NAME` | `Candidates` | |
| `ATS_SHEETS_SYNC_INTERVAL_MINUTES` | `15` | |
| `ATS_SCREENING_FORM_ID` | *(Phase 2)* | Default screening form; a role may override it |
| `ATS_SCREENING_FORM_URL` | *(Phase 2)* | Public URL sent to candidates |
| `ATS_FEEDBACK_FORM_ID` | *(Phase 3)* | Panel feedback form |
| `ATS_FEEDBACK_FORM_URL` | *(Phase 3)* | |
| `ATS_FORMS_POLL_INTERVAL_MINUTES` | `30` | |

### Calendly
| Var | Default | Purpose |
|---|---|---|
| `ATS_CALENDLY_API_TOKEN` | *(Phase 2)* | Personal Access Token |
| `ATS_CALENDLY_USER_URI` | *(Phase 2)* | `https://api.calendly.com/users/<uuid>` |
| `ATS_CALENDLY_EVENT_TYPE_URL` | *(Phase 2)* | The booking link sent to candidates |
| `ATS_CALENDLY_POLL_INTERVAL_MINUTES` | `30` | |

### Operations
| Var | Default | Purpose |
|---|---|---|
| `ATS_SCHEDULER_ENABLED` | `true` | Off for tests and one-shot CLI runs |
| `ATS_OUTBOUND_ENABLED` | `true` | Global kill switch — when false, sends are refused with a visible banner, never silently dropped |
| `ATS_STALL_THRESHOLD_DAYS` | `3` | Days before an application counts as stalled (Phase 2) |
| `ATS_DIGEST_ENABLED` | `false` | Phase 4 |
| `ATS_DIGEST_TO_EMAIL` | *(Phase 4)* | Digest recipient |
| `ATS_DIGEST_HOUR_LOCAL` | `8` | Hour in `ATS_TIMEZONE` |
| `ATS_DEPLOY_URL` | *(Phase 5)* | Target of `cli healthcheck --remote` |
| `ATS_DASHBOARD_PASSWORD` | *(Phase 5)* | Password gate when `ATS_ENV=production` |
| `ATS_SESSION_SECRET` | *(Phase 5)* | Cookie signing key |

`config.py` uses `SettingsConfigDict(env_prefix="ATS_", env_file=".env", extra="ignore")`,
strips inline `#` comments and whitespace from enum-like values in resolved properties, and
wraps every secret in `SecretStr`.

### Secret resolution — optional at load, enforced at the point of use

**Every credential is optional at config load and mandatory at the point of use.** This is
the single rule; there is no variable whose absence prevents the process from starting.

- **The app always boots.** With no `ATS_GEMINI_API_KEY` and no Google credentials, the
  process starts, migrations run, the dashboard serves, and `/health` is green. This is what
  makes `ATS_LLM_PROVIDER=auto` ("real when the key is present, **else** the labelled stub")
  a meaningful setting rather than dead configuration — the keyless boot into the visibly
  labelled stub is a *supported state*, used by `tests/unit`, by a first-run clone, and by
  anyone reading the UI before wiring credentials.
- **Enforcement happens where the credential is actually needed**, raising a typed
  `AppError` whose message names the exact variable and `.env` — never a `KeyError`, never a
  `None` deref, never a silent no-op.

| Credential | Missing at boot | Missing at point of use |
|---|---|---|
| `ATS_GEMINI_API_KEY` | Boots. `auto` resolves to the labelled stub provider; the UI and logs mark every stub output as such | `verify-llm` **fails** (it must make a real call — a stub pass is not a pass). `ATS_LLM_PROVIDER=real` raises `LLMError("ATS_GEMINI_API_KEY is not set — add it to .env")` |
| Google service-account key / `ATS_GOOGLE_IMPERSONATE_USER` | Boots. The Google-dependent scheduler jobs register but self-skip, and the Ops page shows an amber "Google not configured" strip — visible, never silent | The **first inbox poll, send, Sheet sync, or Forms sync fails loudly** with `IntegrationError(code="google_not_configured")` naming the missing variable, plus an `error_queue_item`. `google-auth-check` fails non-zero |
| `ATS_GMAIL_SEND_AS` alias not verified | Boots | Every send fails with `send_as_alias_missing` and the actionable message in `## Google Access Model`; zero messages leave |

The distinction that matters: **absent credentials degrade the app to a visibly-labelled,
honestly-reported reduced state; they never produce a stubbed *pass*.** A gate command
(`verify-llm`, `google-auth-check`, `tests/integration`, `tests/e2e`) requires the real
credential and fails without it, per `support/rules/ai-agents.md`.
