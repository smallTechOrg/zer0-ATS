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
  dashboard @ :8787           Google Sheets              (as the user,
  (server-rendered HTML)                                  in-thread)
```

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
| `ats.integrations` | Thin typed wrappers over Gmail, Sheets, Forms, Calendly, Google OAuth, resume text extraction |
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
| Google APIs | `google-api-python-client` + `google-auth-oauthlib`, **installed-app (desktop) OAuth client** with a stored refresh token | The user has no Google Cloud project and this is a personal Gmail, not necessarily Workspace — a service account with domain-wide delegation is unavailable. Desktop OAuth done once in a browser yields a refresh token that keeps the unattended watcher alive. |
| Calendly | REST v2 with a **Personal Access Token**, **polled** (not webhooks) | Local app has no public HTTPS endpoint for a webhook; polling matches the 15–30 min tolerance. |
| Logging | **structlog** → JSON lines to stdout and `data/logs/ats.jsonl` | Requirement: failures must surface; "silence must never be mistaken for working". |
| HTTP client | **httpx** | Calendly + any non-Google REST; one client, timeouts configured centrally. |
| Testing | **pytest**, `pytest-asyncio` not required (sync code), **Playwright** (Chromium) for E2E | The batch-action and evidence surfaces are JS-driven, so the smoke must be a headless-browser run. |
| PDF export | **Browser print** (`print.css` + `window.print()`), no server-side PDF engine | "printable/PDF one-pager" — a print stylesheet gives a real PDF via the OS print dialog on Windows with zero extra dependency (no wkhtmltopdf/GTK install). |
| Formatting / lint | **ruff** (format + lint), **mypy** on `src/ats` | Dev-only; not gate-blocking but run before each commit. |

### Model tiers

| Tier | Env var | Default slug | Used by |
|---|---|---|---|
| `fast` | `ATS_LLM_MODEL_FAST` | `gemini-3.1-flash` | classify, extract, role-tiebreak, outbound drafts, digest |
| `scoring` | `ATS_LLM_MODEL_SCORING` | `gemini-3.1-pro` | criteria scoring, debrief calibration |

> **Assumed:** these default slugs. **Both are mandatorily verified by
> `uv run python -m ats.cli verify-llm` at the scaffold gate** with one minimal real call
> per tier against the live ListModels/GenerateContent API. A 404 means the slug moved —
> update `.env`, never the code, and never proceed on an unverified slug.

### Deploy-time dependencies (main dependency block, never dev-only)

`fastapi`, `uvicorn[standard]`, `jinja2`, `sqlalchemy`, `alembic`, `apscheduler`,
`pydantic`, `pydantic-settings`, `python-dotenv`, `structlog`, `httpx`, `google-genai`,
`google-api-python-client`, `google-auth`, `google-auth-oauthlib`, `pypdf`, `python-docx`,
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
│     │  ├─ google_auth.py        # installed-app flow + refresh-token credential loading
│     │  ├─ gmail.py              # list/get/attachments/labels
│     │  ├─ gmail_send.py         # in-thread reply as the user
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
└─ .secrets/                      # GITIGNORED — google_token.json
```

### Run commands (Windows PowerShell, from the repo root)

```powershell
uv sync
uv run playwright install chromium        # once, for the E2E gate
uv run alembic upgrade head
uv run alembic current                    # verify: prints the head revision
uv run python -m ats.cli google-auth      # once: opens a browser, writes .secrets/google_token.json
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
  Ops page can re-run.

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
| **Gmail (read)** | `users.messages.list` (q + `after:` watermark), `users.messages.get(format=full)`, `users.messages.attachments.get`, `users.labels.*` | `gmail.modify` | Retry 3×; then `error_queue_item(kind=gmail_fetch)`; watermark NOT advanced past the failed message |
| **Gmail (send)** | `users.messages.send` with `threadId` + `In-Reply-To`/`References` headers, `raw` MIME as the authenticated user | `gmail.send` | Send is guarded by an idempotency key claimed *before* the API call; on unknown outcome the reconciler searches the thread for the key's `X-ATS-Idempotency-Key` header before ever retrying |
| **Google Sheets** | `spreadsheets.values.update` on `<tab>!A1` with the full candidate table (header + rows), one write per sync | `spreadsheets` | One-way only. Retry 3×; then `error_queue_item(kind=sheet_sync)`; the app never reads the Sheet back |
| **Google Forms (screening + feedback)** | `forms.get` (question schema), `forms.responses.list` (`filter=timestamp > <watermark>`) | `forms.responses.readonly`, `forms.body.readonly` | Read-only pull-back; unmatched responses (no email match) land in `needs_attention` on the form-response record, never discarded |
| **Calendly** | `GET /scheduled_events?user=<uri>&min_start_time=<watermark>`, `GET /scheduled_events/{uuid}/invitees` | Personal Access Token, bearer | Polled every 30 min; booking matched to an application by invitee email, then by the tracking UTM on the sent link; unmatched → Ops error queue |
| **Gemini** | `generate_content` with `response_mime_type=application/json` + a response schema, per tier | API key | Retry 3× with backoff on 429/5xx; schema-invalid output gets exactly **one** repair attempt (`agent.md`), then `needs_attention` — never a silent best guess |

**Google OAuth setup (documented in the README so `.env.example` matches):** the user creates
a Google Cloud project, enables Gmail/Sheets/Forms APIs, creates an **OAuth client of type
Desktop app**, adds themselves as a test user on the consent screen, and puts the client id +
secret in `.env`. `uv run python -m ats.cli google-auth` then opens a browser once and writes
the refresh token to `.secrets/google_token.json` (gitignored). All later runs are unattended.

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
| `ATS_GEMINI_API_KEY` | *(required)* | Google AI API key |
| `ATS_LLM_PROVIDER` | `auto` | `auto` → real when the key is present, else the labelled stub |
| `ATS_LLM_MODEL_FAST` | `gemini-3.1-flash` | Fast tier slug — verify with `verify-llm` |
| `ATS_LLM_MODEL_SCORING` | `gemini-3.1-pro` | Scoring tier slug — verify with `verify-llm` |
| `ATS_LLM_MAX_OUTPUT_TOKENS` | `8192` | Per call |
| `ATS_LLM_TIMEOUT_SECONDS` | `120` | Per call |
| `ATS_LLM_DAILY_COST_LIMIT_USD` | `5.00` | Soft cap; on breach the pipeline pauses and raises an Ops banner rather than spending on |
| `ATS_LLM_PRICE_FAST_INPUT_PER_MTOK` | `0.30` | For the USD estimate (prices change — this is config, not code) |
| `ATS_LLM_PRICE_FAST_OUTPUT_PER_MTOK` | `2.50` | |
| `ATS_LLM_PRICE_SCORING_INPUT_PER_MTOK` | `2.00` | |
| `ATS_LLM_PRICE_SCORING_OUTPUT_PER_MTOK` | `12.00` | |

> **Assumed:** the four price values are placeholders for the USD *estimate* only; token
> counts are exact and authoritative. The Ops page labels the dollar figure "approximate".

### Google
| Var | Default | Purpose |
|---|---|---|
| `ATS_GOOGLE_CLIENT_ID` | *(required)* | Desktop OAuth client |
| `ATS_GOOGLE_CLIENT_SECRET` | *(required)* | |
| `ATS_GOOGLE_TOKEN_FILE` | `./.secrets/google_token.json` | Written by `cli google-auth`; gitignored |
| `ATS_GMAIL_USER_ID` | `me` | |
| `ATS_GMAIL_QUERY` | `in:inbox -in:chats -from:me` | Base Gmail search; combined with the stored date watermark |
| `ATS_GMAIL_LOOKBACK_DAYS` | `30` | Watermark floor on first ever run |
| `ATS_GMAIL_LABEL_PROCESSED` | `ATS/Processed` | Applied after successful processing (created if absent) |
| `ATS_POLL_INTERVAL_MINUTES` | `15` | |
| `ATS_POLL_MAX_MESSAGES_PER_RUN` | `100` | |
| `ATS_INGEST_CONCURRENCY` | `4` | Applications processed in parallel per poll (`agent.md` → Concurrency) |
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
strips inline `#` comments and whitespace from enum-like values in resolved properties, wraps
every secret in `SecretStr`, and **validates all required vars at startup** — a missing
`ATS_GEMINI_API_KEY` fails the boot with a message naming the variable and `.env`, never at
the first request.
