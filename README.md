# AI ATS

An AI-driven applicant tracking system for a small hiring team. It watches a real Gmail
hiring inbox for applicant emails with attached CVs, judges whether each one is a genuine
application, and builds an evidence-linked candidate profile scored against human-authored
criteria — then drives each candidate through screening, scheduling, feedback and decision,
with a human initiating every outbound action.

The app's own database is the single source of truth; the web dashboard is the primary
working surface. The full specification lives in [`spec/`](spec/) — start with
[`spec/roadmap.md`](spec/roadmap.md) and [`spec/architecture.md`](spec/architecture.md).

---

## Project status — scaffold only

This repository is currently at the **scaffold gate**. What exists:

- a booting FastAPI app shell with `GET /health` and a **placeholder** dashboard page,
- Alembic wired up with one empty baseline revision (`0001`),
- the LLM boundary (tier → slug resolution, Gemini adapter, labelled stub) and the
  `verify-llm` command,
- this test harness and documentation.

**There is no feature logic yet.** The dashboard renders a panel reading
*"Not built yet — arrives in Phase 1"* — that is the designed scaffold state, not a broken
product. Phase 1 (inbox → scored, evidence-linked candidate profile) is next.

Coming in Phase 1, and **not yet working**: `uv run python -m ats.cli google-auth`,
`uv run python -m ats.cli poll-once`, `uv run playwright install chromium`, and the
`tests/integration` / `tests/e2e` suites.

---

## Prerequisites

- **Windows** with PowerShell. All commands below are run **from the repository root**.
- **[uv](https://docs.astral.sh/uv/)** — verified with `uv 0.11.7`.
- **Python 3.11** — uv installs and manages it (`3.11.15` in use here); no system Python
  install is required.

---

## Setup

```powershell
Copy-Item .env.example .env
```

Then open `.env` and fill in the real values. `.env` is gitignored and must never be
committed. `.env.example` documents every `ATS_*` variable with its purpose and the spec's
default; for the scaffold you only need `ATS_GEMINI_API_KEY`.

Install the locked dependencies:

```powershell
uv sync
```

Create the database schema:

```powershell
uv run alembic upgrade head
uv run alembic current      # prints the head revision, e.g. `0001 (head)`
```

### Google OAuth setup — needed from Phase 1 onward, not for the scaffold

The Gmail, Sheets and Forms integrations arrive in Phase 1. When you get there:

1. Create a **Google Cloud project**.
2. Enable the **Gmail API**, **Google Sheets API** and **Google Forms API** on it.
3. Create an **OAuth client of type _Desktop app_**.
4. On the OAuth consent screen, **add yourself as a test user**.
5. Put the client id and client secret into `.env` as `ATS_GOOGLE_CLIENT_ID` and
   `ATS_GOOGLE_CLIENT_SECRET`.

`uv run python -m ats.cli google-auth` (Phase 1) then opens a browser once and writes the
refresh token to `.secrets/google_token.json`, which is gitignored. Every later run is
unattended.

---

## Run

```powershell
uv run python -m ats
```

serves the dashboard at **<http://127.0.0.1:8787/>** (the port comes from `ATS_PORT`; bind
address from `ATS_HOST`). `GET /health` returns the standard JSON envelope and reports which
secrets are configured **by presence only** — never a value.

---

## Verifying your Gemini key and model slugs

```powershell
uv run python -m ats.cli verify-llm
```

This makes **one minimal real Gemini call per tier** and prints the resolved model slug,
latency, and token counts. It never falls back to the stub — a stubbed pass is not a pass.

> The default slugs `gemini-3.1-flash` (fast) and `gemini-3.1-pro` (scoring) are **assumed
> and unverified**. `verify-llm` is what proves them.

If a slug returns **404**, the model name has moved. List what your key actually grants:

```powershell
uv run python -m ats.cli verify-llm --list-models
```

then correct `ATS_LLM_MODEL_FAST` / `ATS_LLM_MODEL_SCORING` **in `.env` — never in the
code**. No model slug is hardcoded anywhere; `src/ats/llm/tiers.py` resolves every one of
them from configuration.

With no API key configured the app still boots: the LLM boundary resolves to a stub whose
every response is prefixed `[STUB LLM - no ATS_GEMINI_API_KEY configured]`, so stub output
can never be mistaken for a real answer.

---

## Tests

```powershell
uv run pytest tests/unit -q
```

The unit suite needs no API key, no `.env` and no network. It runs against the production
database engine (SQLite) pointed at `ATS_TEST_DATABASE_URL` (`data/ats_test.db`), which
`tests/conftest.py` creates at the start of the session and deletes at the end.

---

## Layout

```
ai-ats/
├─ spec/            the specification — the source of truth
├─ src/ats/         all application code (one package root)
│  ├─ web/          FastAPI app, routes, Jinja2 templates, static css/js
│  ├─ db/           SQLAlchemy engine, models, repositories
│  ├─ migrations/   Alembic revisions
│  └─ llm/          the provider-agnostic LLM boundary
├─ tests/           unit/ (now) · integration/ · e2e/ (Phase 1)
├─ data/            GITIGNORED runtime state: ats.db, files/, logs/
└─ .secrets/        GITIGNORED Google OAuth token
```

Full tree and the reasoning behind every stack choice:
[`spec/architecture.md`](spec/architecture.md).
