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

Coming in Phase 1, and **not yet working**: `uv run python -m ats.cli google-auth-check`,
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

### Google access setup — needed from Phase 1 onward, not for the scaffold

**Why it looks like this.** `contact@smalltech.in` is a **Google Group**, not a mailbox. The
Gmail API can only read *user* mailboxes, and a group's archive is exposed by no read API at
all — so the ATS reads **one real member's mailbox** (yours) instead, and still sends with
`From: contact@smalltech.in` via a verified send-as alias. It does that as a **service
account with domain-wide delegation**, which needs no browser consent and has no refresh
token to babysit — the two things an unattended 24/7 poller cannot rely on. Full reasoning:
[`spec/architecture.md` -> *Google Access Model*](spec/architecture.md).

You need to be a **Google Workspace super-admin of `smalltech.in`** to complete step 2.

#### 1. Create the service account and its key

1. Open <https://console.cloud.google.com/> and select (or create) a **project**.
2. **APIs & Services -> Library**: enable **Gmail API**, **Google Sheets API** and
   **Google Forms API** on that project.
3. **APIs & Services -> Credentials -> Create credentials -> Service account**.
   Name it e.g. `ats-poller`, click **Create and continue**, skip the optional role and
   access steps, then **Done**.
4. Click the new service account -> **Keys** tab -> **Add key -> Create new key -> JSON ->
   Create**. A `.json` file downloads.
5. Move that file to `.secrets/ats-service-account.json` in this repository (create the
   `.secrets` folder if it does not exist). The whole folder is gitignored.
   **This file is a credential**: never commit it, never paste it into a chat or an issue,
   never print it. Nothing but the running app ever opens it.
6. Still on the service account page, open the **Details** tab and copy the
   **Unique ID** — a long **numeric client ID** (e.g. `114735...`). That number, *not* the
   service account's email address, is what the Admin Console asks for next.

#### 2. Authorise it for domain-wide delegation

1. Open the Admin Console at <https://admin.google.com/> signed in as a **super-admin**.
2. Go to **Security -> Access and data control -> API controls**.
3. Under *Domain-wide delegation*, click **Manage domain-wide delegation -> Add new**.
4. Paste the **numeric client ID** from step 1.6 into *Client ID*.
5. Paste this **exact** scope string into *OAuth scopes*, as one comma-separated line:

   ```
   https://www.googleapis.com/auth/gmail.modify,https://www.googleapis.com/auth/gmail.send,https://www.googleapis.com/auth/gmail.settings.basic,https://www.googleapis.com/auth/spreadsheets,https://www.googleapis.com/auth/forms.body.readonly,https://www.googleapis.com/auth/forms.responses.readonly
   ```

6. Click **Authorise**. The change can take a few minutes to propagate.

`gmail.settings.sharing` is deliberately **absent** from that list. It is the scope required
to *create* a send-as alias, and creating an alias on a human being's mailbox is a change
this app must never make on its own — the app only *reads* the alias, to check it exists
(step 3). Add that scope to the delegation list yourself only if you later decide you want
the app to self-provision.

#### 3. Verify `contact@smalltech.in` as a send-as alias

A separate, one-time step. Nothing outbound works without it, and the ATS cannot do it for
you — by design, it does not hold the scope.

1. Sign in to Gmail as the mailbox the ATS will impersonate (your own Workspace account —
   the one you will put in `ATS_GOOGLE_IMPERSONATE_USER`).
2. **Settings (gear) -> See all settings -> Accounts and Import -> *Send mail as* -> Add
   another email address**.
3. Enter `contact@smalltech.in` and complete the confirmation. Because both addresses are
   inside the same Workspace domain and you are a member of the group, this normally
   completes without an email round-trip.
4. Confirm the entry now appears as verified in that same *Send mail as* list.

If the alias is missing or unverified, every send **fails loudly** with
`send_as_alias_missing`. It never quietly falls back to sending as you personally — a
candidate receiving a rejection from a named individual's personal address is a real harm,
and it would be invisible in the audit trail.

#### 4. Point `.env` at it

```
ATS_GOOGLE_AUTH_MODE=service_account
ATS_GOOGLE_SERVICE_ACCOUNT_FILE=./.secrets/ats-service-account.json
ATS_GOOGLE_IMPERSONATE_USER=you@smalltech.in
ATS_GOOGLE_GROUP_ADDRESS=contact@smalltech.in
ATS_GMAIL_SEND_AS=contact@smalltech.in
```

`ATS_GOOGLE_IMPERSONATE_USER` is your real mailbox, **never** the group address.

Then, from Phase 1 onward, prove the whole path in one command:

```powershell
uv run python -m ats.cli google-auth-check
```

It checks impersonation, the group-scoped query, the send-as alias, and Sheets/Forms
reachability; prints booleans and counts only (never a token, never a subject line); writes
nothing; and exits non-zero naming the exact variable or Admin Console step to fix.

**The ATS is a guest in a human inbox.** It reads only what `ATS_GMAIL_QUERY` matches (mail
addressed to, copied to, or distributed by the group), applies exactly one label —
`ATS/Processed`, namespaced so you can filter or delete the whole `ATS/` tree in one action —
removes no label ever, never archives, never touches read state, and deletes nothing.

<details>
<summary>Fallback: user OAuth, only if domain-wide delegation cannot be enabled</summary>

If admin policy blocks domain-wide delegation, set `ATS_GOOGLE_AUTH_MODE=user_oauth`, create
an **OAuth client of type _Desktop app_**, add yourself as a test user on the consent screen,
and set `ATS_GOOGLE_CLIENT_ID`, `ATS_GOOGLE_CLIENT_SECRET` and `ATS_GOOGLE_TOKEN_FILE`.
`uv run python -m ats.cli google-auth` (Phase 1) then opens a browser once and writes a
refresh token to `.secrets/google_token.json`. The same scopes, the same group-scoped query,
the same send-as requirement and the same surgical rules apply — only how the credential is
obtained differs. The known cost is refresh-token fragility: a password change, an idle
expiry or a consent-screen edit silently kills a watcher that is meant to run for months,
which is exactly why this is not the primary path.

</details>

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

> The default slugs are `gemini-3.7-flash` (fast) and `gemini-3.1-pro-preview` (scoring).
> Both were confirmed to exist on this project's key by a real `ListModels` call — the
> previously-specified `gemini-3.1-flash` / `gemini-3.1-pro` do **not** exist and return 404.
> `verify-llm` is what proves the current pair actually answers. `gemini-3.1-pro-preview` is
> a **preview** slug and can be withdrawn without notice; the named stable fallback is
> `gemini-2.5-pro`, set in `.env`, never in code.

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
