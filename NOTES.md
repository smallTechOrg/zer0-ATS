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

4. **Model slugs are unverified.** `gemini-3.1-flash` / `gemini-3.1-pro` are the spec's
   *assumed* defaults; no real call has been made. Slugs are read from env in exactly
   one place (`ats.llm.tiers`) and appear nowhere else in code, so a correction is an
   `.env` edit. `verify-llm` prints the slug it resolved and, on a 404, prints the
   provider's error verbatim plus a pointer to `verify-llm --list-models`.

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

9. **A spend-cap 429 is retried 3× for nothing.** The spec's retry rule says "retry on
   429", which is right for a per-minute rate limit and wasteful for an exhausted spend cap
   (it never self-clears). Left as the spec specifies; `verify-llm`'s copy distinguishes the
   two cases in prose. Worth tightening in Phase 1 if it becomes a nuisance.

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
