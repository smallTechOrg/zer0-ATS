# Build Journal — AI ATS

Harness/runtime friction only. **Not** an application changelog — what fought the build,
what was assumed, what a future run should do differently. Newest entry last.

---

## 2026-08-21 — run start ~16:54 local — Scaffold Gate

**Context.** First `/zero-shot-build` run. Branch `feature/ai-ats-20260821-1654-v0.1`
cut from `main`. Spec (`spec/`) already committed at `ad3ccfc`.

### Environment
- Windows 11, Git Bash + PowerShell both available.
- `uv 0.11.7`, CPython 3.11.15 (uv-managed), Node v24.12.0, git 2.37.3, gh 2.96.0.
- Spec gate commands are written for PowerShell. They run in Git Bash too except for
  `;` chaining, which Git Bash treats as sequential-unconditional rather than
  PowerShell's statement separator — same practical effect here, but the **documented**
  command in `README.md` stays the PowerShell form the spec specifies.

### Friction / decisions taken at scaffold time

1. **No git remote yet.** The user is creating the GitHub remote by hand. Scaffold
   commits are therefore **local only** — no `git push`, no `gh pr create`. This breaks
   the harness's "commit and push are one atomic action" rule for exactly this run;
   the root session wires up the remote and opens the PR afterwards. Nothing else in
   the git discipline was relaxed (explicit staging, no `git add -A`, `.env` never staged).

2. **`.env` did not exist during the scaffold gate.** The user was creating it in
   parallel. Consequence: `verify-llm` could only be exercised on its **failure path**.
   Every other gate step ran for real. Real-key validation is deferred to the root
   session.

3. **Spec tension — required env vars vs. `ATS_LLM_PROVIDER=auto`.**
   `architecture.md` → `## Environment Variables` says config "validates all required
   vars at startup — a missing `ATS_GEMINI_API_KEY` fails the boot", and marks
   `ATS_GEMINI_API_KEY`, `ATS_GOOGLE_CLIENT_ID`, `ATS_GOOGLE_CLIENT_SECRET` as
   *(required)*. The same table also defines `ATS_LLM_PROVIDER=auto` as "real when the
   key is present, **else the labelled stub**" — which only means anything if the app
   can boot without a key.
   **Resolution taken:** the strict reading loses. Secrets are optional on the Settings
   model; the app boots keyless and resolves the LLM provider to the visibly-labelled
   stub with a loud warning. A key is *demanded* at the point of use: `verify-llm`
   always requires a real key, and setting `ATS_LLM_PROVIDER=gemini` explicitly with no
   key fails loudly at startup. Without this the scaffold gate is unrunnable before the
   user has finished creating `.env`, and every unit test would need a fake key.

   **RESOLVED 2026-08-21** — the spec now states this rule outright and extends it to the
   Google credentials: `architecture.md` -> `### Secret resolution` ("optional at load,
   mandatory at the point of use"). The tension is gone; the code already matched.

4. **Model slugs are unverified.** `gemini-3.1-flash` / `gemini-3.1-pro` are the spec's
   *assumed* defaults; no real call has been made. Slugs are read from env in exactly
   one place (`ats.llm.tiers`) and appear nowhere else in code, so a correction is an
   `.env` edit. `verify-llm` prints the slug it resolved and, on a 404, prints the
   provider's error verbatim plus a pointer to `verify-llm --list-models`.

   **RESOLVED 2026-08-21** — they were wrong, as item 7 records. The spec now pins the
   `ListModels`-confirmed `gemini-3.7-flash` / `gemini-3.1-pro-preview`
   (`architecture.md` -> `### Model tiers`, and the `## Environment Variables` table), with
   `gemini-2.5-pro` named as the stable fallback for the preview scoring slug. `config.py`
   and `.env.example` now carry those defaults.

5. **`src/ats/errors.py` is in `## Layout` but in no scaffold slice's ownership row.**
   Assigned to S-A (app shell) because `verify-llm` needs `LLMError` to produce a clean,
   traceback-free failure message. It ships as the exception hierarchy only, no
   handlers — those are Phase 1.

6. **Slice independence is file-level, not runtime-level.** S-A owns `pyproject.toml`,
   so S-B/S-C/S-D could not run `uv sync` until S-A landed it. They were fanned out
   concurrently anyway (writing files is the long pole) with a bounded wait-for-venv
   loop, and the orchestrator re-ran the full gate afterwards. A future spec could make
   this explicit by naming `pyproject.toml` a pre-slice.

### Scaffold gate results (verified by the orchestrator, not taken on a worker's word)

`uv sync`, `alembic upgrade head`, `alembic current` (→ `0001 (head)`), boot via the
documented `uv run python -m ats` + `GET /health` → 200, and `pytest tests/unit -q`
(7 passed) all pass for real. `ruff check` clean, `ruff format --check` clean.

**`verify-llm` does NOT pass.** Two independent, real blockers — both found *by* the gate,
which is the gate doing its job:

7. **The spec's assumed model slugs do not exist.** Confirmed live:
   `models/gemini-3.1-flash is not found for API version v1beta` and the same for
   `models/gemini-3.1-pro`. `verify-llm --list-models` works (ListModels is unbilled) and
   the key grants ~50 models. There is **no** plain `gemini-3.1-flash` or `gemini-3.1-pro`;
   the nearest real slugs are `gemini-3.7-flash` / `gemini-3.6-flash` / `gemini-3.5-flash`
   (fast) and `gemini-3.1-pro-preview` / `gemini-pro-latest` / `gemini-2.5-pro` (scoring).
   **Fix is an `.env` edit, plus a correction to `spec/architecture.md` → Model tiers and
   to `.env.example`, which currently ship the dead slugs as defaults.** No slug is
   hardcoded in code — `ats.llm.tiers` is the only resolver — so no code change is needed.
   This is exactly the failure the spec predicted and told `verify-llm` to catch.

8. **The API key's Google project has exceeded its monthly spending cap.** Verified with a
   *known-good* slug (`gemini-3.7-flash`, via a process-env override so `.env` was never
   touched): `429 RESOURCE_EXHAUSTED — Your project has exceeded its monthly spending cap`.
   So no `generateContent` call can succeed on **any** slug right now. This is a billing
   action at https://ai.studio/spend, not a code defect. `verify-llm` cannot reach PASS
   until the cap is raised — and per doctrine it must not be faked green, because a stubbed
   pass is not a pass.

   Consequence for Phase 1: the whole pipeline gate (classify/extract/score) runs against
   the real Gemini API and is therefore **blocked on the same billing action**. Phase 1
   cannot start until a real call succeeds.

   **RESOLVED as a design question 2026-08-21** — how the app must *behave* in this state is
   now settled by `architecture.md` -> `## Retry Policy` (fail fast, provider message
   verbatim, `error_queue_item(retryable=false)`, pipeline pauses). The billing state itself
   is still live and still an action for the user at <https://ai.studio/spend>; no code
   change can clear it, and none pretends to.

9. **A spend-cap 429 is retried 3× for nothing.** The spec's retry rule says "retry on
   429", which is right for a per-minute rate limit and wasteful for an exhausted spend cap
   (it never self-clears). Left as the spec specifies; `verify-llm`'s copy distinguishes the
   two cases in prose. Worth tightening in Phase 1 if it becomes a nuisance.

   **RESOLVED 2026-08-21** — the spec took the tightening: `architecture.md` ->
   `## Retry Policy` is now the single owner of the classification (rate-limit 429 retries,
   cap 429 fails fast and unretried, an unrecognised 429 defaults to retry), restated in
   `agent.md` -> failure table. Implemented in `llm/gemini.py` (`_classify_429`) and covered
   by `tests/unit/test_retry_policy.py`.

10. **`.env` appeared mid-run** (~17:05 local, created by the user). It was never opened by
    any agent with a file tool; it is loaded only programmatically via pydantic-settings, and
    `git check-ignore` confirms `.gitignore:1` covers it. Because the key was present by the
    time the gate ran, the **real** `verify-llm` path was exercised in addition to the
    keyless one, which is strictly better evidence than the brief anticipated.

11. **Windows: `proc.terminate()` does not kill `uv run`'s child.** A first boot-check
    attempt leaked a listener on 8787; the working pattern is `taskkill /PID <pid> /T /F`.
    The Phase-1 Playwright server fixture must use the tree-kill or CI will hang.

12. **`google-genai` v2.19.0 surface notes** (cost the S-C worker real discovery time):
    `HttpOptions(timeout=...)` is in **milliseconds**; usage metadata exposes
    `prompt_token_count` / `candidates_token_count` / `thoughts_token_count` /
    `total_token_count`, and **thinking tokens are billed as output** but are a separate
    field — `total_token_count` is therefore not always `input + output`, so `llm/cost.py`
    must not assert that identity.

---

## 2026-08-21 — spec-sync after the Google access model and the model slugs changed

**Context.** The spec was revised mid-build for two real-world findings, and the scaffold's
code and docs were re-synced to it (spec wins). No feature work: configuration, the LLM
retry policy, and documentation only. `google-auth-check` and everything under
`src/ats/integrations/` remain Phase 1 slice P1-B and were deliberately not written.

### What the spec changed, and why

1. **`contact@smalltech.in` is a Google Group, not a mailbox.** A group has no API-readable
   mailbox at all, so the whole desktop-OAuth-on-the-hiring-inbox design was unbuildable as
   written. `architecture.md` -> `## Google Access Model` replaces it with a service account
   using domain-wide delegation, impersonating one real member mailbox, with ingestion
   scoped hard to group mail and outbound sent `From:` the group via a verified send-as
   alias. The old OAuth path survives as a documented, demoted fallback
   (`ATS_GOOGLE_AUTH_MODE=user_oauth`).

2. **The assumed Gemini slugs did not exist** (item 7 above). Replaced with the
   `ListModels`-confirmed pair.

### Durable lesson — verify a model slug before it becomes a spec default

`gemini-3.1-flash` / `gemini-3.1-pro` were plausible, consistent, and completely fictional.
They cost a gate failure, a spec revision and a sync slice. **An assumed model slug must be
confirmed by a real `ListModels` (or one minimal `generateContent`) call on the project's own
key before it is written into a spec as a default.** `ListModels` is unbilled and takes one
second, so there is no excuse to defer it — and it works even when, as here, the billing cap
blocks every `generateContent`.

The gate caught it, which is the system working: no slug is hardcoded in code, `llm/tiers.py`
is the single resolver, and `verify-llm` exists precisely to prove slugs. But the honest
reading is that the spec should never have *asserted* an unverified slug as a default in the
first place — an assumption stated as a default reads as a decision to everyone downstream.
A future spec-writer should either verify it or mark it `(unverified — verify before use)`
in the table itself, not only in prose further down the page.

### Second lesson — "retry on 429" is not one rule

Item 9 above was filed as a nuisance and turned out to be load-bearing: with the project
sitting behind a spending cap, the blanket retry cost 3 calls and ~21s of backoff per queued
message and delayed the only actionable error. Two failure modes that share an HTTP status
are still two failure modes. Detect the non-self-clearing one **positively** (from the
provider's own message and quota metric) and default the ambiguous case to the recoverable
behaviour — failing fast on a transient blip loses work, which is the worse error.

### Friction in this slice

- `google-genai`'s `Client.models` is a read-only property, so the transport cannot be
  swapped by assigning to it. The unit tests patch
  `provider._client.models.generate_content` instead, which keeps every layer above the wire
  — classification, retryability, the backoff loop, `LLMError` construction — as real
  shipped code rather than a mock of the thing under test.
- `.env.example` was re-diffed against `architecture.md` -> `## Environment Variables`
  mechanically (name set, ordering, and every literal default, three-way against `config.py`
  as well): 57 variables, zero discrepancies. Keeping that check mechanical is what stops
  the template drifting from the table one edit at a time.

### Gate results

`ruff check`, `ruff format --check`, `mypy src/ats`, `pytest tests/unit` (19 passed),
`alembic upgrade head` + `alembic current` (`0001 (head)`), and the documented boot with
`GET /health` -> 200 all pass for real.

`verify-llm` still **FAILS**, and correctly so — the spending cap of item 8 is unchanged. The
difference is the one this slice was for: `attempt: 1`, kind `quota_exhausted`, 522 ms for
the fast tier and 387 ms for the scoring tier, carrying Google's own message verbatim —
instead of three attempts and ~21 s of backoff per tier.

### Open items carried out of this slice

13. **The user's live `.env` still pins the dead slugs.** `verify-llm` run plainly still
    404s, because a real environment value outranks the code default and `.env` says
    `ATS_LLM_MODEL_FAST=gemini-3.1-flash` / `ATS_LLM_MODEL_SCORING=gemini-3.1-pro`. The
    cap-429 path above was therefore proved by passing the pinned slugs as **process**
    environment variables for that one command — `.env` was never opened or edited by any
    agent. **Action for the user:** set `ATS_LLM_MODEL_FAST=gemini-3.7-flash` and
    `ATS_LLM_MODEL_SCORING=gemini-3.1-pro-preview` in `.env`. A correction to a default in
    `config.py` and `.env.example` cannot reach an existing `.env`, which is exactly the
    behaviour we want and exactly the thing that will be forgotten.

14. **`cli.py`'s `_HEADLINES` has no entry for the new `quota_exhausted` kind**, so the cap
    failure prints the generic banner "the Gemini call did not succeed" above an otherwise
    fully actionable body. `src/ats/cli.py` belongs to Phase-1 slice **P1-B**, so it was
    left alone rather than edited across a slice boundary. P1-B should add the headline and
    a short `elif kind == "quota_exhausted"` branch when it takes the file.
