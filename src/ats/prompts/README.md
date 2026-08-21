# Prompts — the version bump protocol

Prompts are **files**, not string literals. They live here as `.md`, are loaded from disk at
runtime, and are versioned. A prompt is production behaviour: changing one changes how a real
hiring process judges real people, so it is governed exactly like a schema migration.

Authority: `spec/agent.md` §6 (Evaluation), §4 (Cost control),
`spec/architecture.md` → Data Flow → *Content-hash idempotency*.

---

## Naming

One file per node, named for the node, `snake_case.md`:

| File | Node | Tier |
|---|---|---|
| `classify_email.md` | `classify` | `fast` |
| `extract_profile.md` | `extract` | `fast` |
| `score_application.md` | `score` | `scoring` |
| `draft_form_invite.md` / `draft_calendly_invite.md` / `draft_rejection.md` | `draft_outbound` | `fast` |
| `calibrate_finalists.md` | `calibrate` | `scoring` |
| `daily_digest.md` | `digest` | `fast` |

No file lives here that is not loaded by a named node. A prompt with no node is dead weight
and drifts silently.

## Front matter

Every prompt file starts with a `version:` line, before anything else:

```markdown
version: 3
---
You are classifying an inbound email ...
```

- The version is a **monotonically increasing integer**. Never reuse one, never go backwards.
- It is the *only* line the loader parses; everything after the `---` is prompt text.
- A prompt file with no `version:` line is a load error, not a default of 1 — an unversioned
  prompt would poison every cache key it touches.

## The protocol — changing a prompt

Changing so much as a word in a prompt file requires **all four** steps, in order:

1. **Edit the prompt text.**
2. **Bump the `version:` integer** in the same commit. Same commit, always — a text change
   without a version bump silently reuses cached results produced by the *old* prompt, which
   is a correctness bug that is invisible until someone audits a decision.
3. **Re-run the eval** — `uv run pytest tests/integration/test_pipeline_eval.py -q` against
   the **real** Gemini API over the golden set in `tests/fixtures/emails/`.
4. **Compare against the bars** in `spec/agent.md` §6.

**A regression on any eval bar is a BLOCKER.** Not a warning, not a follow-up ticket: the
change does not land. The bars are classification accuracy (≥ 18/20 and **zero** genuine
applications classified as non-applications), required-field extraction (100% present or
explicitly in `could_not_determine`), evidence verifiability (100% verbatim or flagged
`evidence_verified=false`), criterion coverage (exactly one score per criterion), risk-flag
recall, ranking correctness on the burst fixture, the recommendation guardrail, and
idempotency (a replay makes zero new LLM calls).

## Why the version matters: cache keys

Prompt versions are **components of the content-hash cache keys**. Bumping a version is what
invalidates the affected cache — that is the mechanism, and it is the whole reason the
version exists.

| Cached artifact | Key | A prompt bump invalidates |
|---|---|---|
| `extraction` | `sha256(resume_bytes) + email_body_hash` **+ `extract_prompt_version`** | every extraction, and therefore every score derived from one |
| `criterion_score` | `(extraction_id, role.criteria_version, score_prompt_version)` | every score for every role |

Consequences to hold in mind before bumping:

- **Bumping `extract_profile.md` re-runs extraction *and* scoring for anything reprocessed** —
  the scoring key contains `extraction_id`, so a new extraction row is a new scoring key.
  This is the expensive bump.
- **Bumping `score_application.md` re-runs scoring only.** Extractions are untouched.
- `classify_email.md` has no persisted cache of its own; a re-poll of the same
  `gmail_message_id` short-circuits before the pipeline runs at all, so a classify bump
  affects new mail only.
- A cache **hit** makes zero LLM calls and is still recorded — as an `ai_decision` row with
  `outcome="cache_hit"`. Bumping a version therefore shows up as a visible, costed change in
  the Ops cost ledger, not as a mystery spike.

Versions are recorded per call on the `llm_call` and `ai_decision` rows (`prompt_version` is
one of the mandatory LLM-call log fields in `spec/architecture.md` → Logging fields), so any
past decision can be traced to the exact prompt text that produced it.

## Scope of this directory in the scaffold

The scaffold ships **this protocol and nothing else**. The prompt files themselves land with
the phases that use them — `classify_email.md`, `extract_profile.md`, and
`score_application.md` in Phase 1; the draft prompts in Phase 2; `calibrate_finalists.md` in
Phase 3; `daily_digest.md` in Phase 4.
