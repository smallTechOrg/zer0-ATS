# AI-Native Design

The AI-native lens applied to this product, per `support/patterns/agentic-ai.md`.
**Conclusion: AI capabilities are core.** This product does not exist without them — the
whole value is judging unstructured inbound email + resumes against human-authored criteria.

Stack and file locations: `architecture.md`. Entities: `data.md`.

---

## 1. Pattern selection

### Patterns adopted

| # | Pattern | Where it is used | Why |
|---|---|---|---|
| **2** | **Routing** | `classify` node routes each email to `application` / `not_application` / `uncertain`, and each application to a role | Inbound email falls into genuinely distinct categories needing different handling; a classifier is the cheapest correct answer. |
| **1** | **Prompt Chaining** | `classify → extract → match_role → score → finalize` | The steps are strictly ordered and each consumes the prior output. There are **no tools the model may call** on this path (all I/O is deterministic and human-owned), so a ReAct loop would be a loop with nothing to act on — the documented "reach down when there are no tools" case. |
| **16** | **Resource-Aware Optimization** | Two model tiers; content-hash caching; one batched call per artifact | Binding cost constraint: cheap tier for classification/extraction, stronger tier only for scoring, never re-process the same resume, never a per-field loop. |
| **18** | **Guardrails / Safety** | `pipeline/guardrails.py`: JSON-schema validation of every LLM response, evidence-span verification against the source text, score-range clamping, one repair attempt | Inputs are untrusted email attachments; outputs drive a real hiring process. An unverifiable evidence span is a fabrication and must not reach the UI. |
| **12** | **Exception Handling and Recovery** | Retry/backoff at the provider boundary; `needs_attention` as the designed terminal state for uncertainty; retryable `error_queue` | Production intent — nothing may be silently dropped. |
| **13** | **Human-in-the-Loop** | Every outbound message and every stage advance past `new` is human-initiated; drafts are editable; `auto_rejected` is reversible | Binding: "every action originates from a human." |
| **8** | **Memory Management** | Long-term memory in the relational store: candidates, prior applications, role criteria, full decision history; retrieved and shown on every dossier | Repeat applicants must link, not duplicate; roles and their criteria persist and are reused. |
| **19** | **Evaluation and Monitoring** | Per-call instrumentation (`llm_call`), the `ai_decision` log, and a golden eval set with human-labelled expectations | Prompt changes must be provably non-regressive before they touch a live hiring process. |
| **20** | **Prioritization** | Ranking of the triage queue by total weighted criterion score, hard-fails sunk | The core triage session is "best-first". Ranking itself is **deterministic arithmetic**, not an LLM call. |
| **3** | **Parallelization (sectioning)** | Independent applications processed concurrently, bounded by `ATS_INGEST_CONCURRENCY` = 4 | A burst of ~60 must clear in reasonable wall-clock; the applications are fully independent. **Not** used inside one application — scoring is one batched call, by cost mandate. |

### Patterns considered and rejected

| # | Pattern | Rejected because |
|---|---|---|
| 4 | Reflection | Explicitly out of scope — "do not build a multi-pass verify/critique chain (cost)". The single repair attempt on schema-invalid JSON is error recovery (#12), not a critique loop. |
| 5 | Tool Use | The model has no legitimate side effects to take: sending mail, changing stage, and querying the DB are all human-initiated or deterministic. Giving the model tools would hand it the one authority the product deliberately withholds. |
| 6 | Planning | The pipeline is a fixed five-step sequence known in advance; a generated plan would add a round-trip and a nondeterminism source for zero gain. |
| 7 | Multi-Agent | One sequential chain with two tiers already separates the concerns; role-specialised agents would multiply cost against an explicit low-cost constraint. |
| 9 | Learning and Adaptation | Hiring decisions must be auditable and reproducible; behaviour that drifts from past outcomes would make a score unexplainable and invite bias amplification. |
| 10 | MCP | The four integrations are bespoke in-process wrappers; a protocol layer is pure overhead here. |
| 11 | Goal Setting and Monitoring | The stopping condition is a single obvious end-state (application scored) — no long-running autonomous goal exists. |
| 14 | Knowledge Retrieval (RAG) | The relevant corpus for one judgement is one resume + one cover letter + one criteria list — all comfortably in-context. Talent-pool search (Phase 4) is **lexical FTS5**, not embedding retrieval: recruiters search exact skill tokens ("Kubernetes"), where lexical beats semantic and costs nothing. |
| 15 | Inter-Agent Communication | Single process, shared state object. |
| 17 | Heavy reasoning (ToT / self-consistency) | Multi-sample consensus is a direct multiplier on the cost constraint; per-criterion justification already gives the auditability that reasoning transparency is wanted for. |
| 21 | Exploration and Discovery | The procedure is fully known. |
| 22 | LLM-Generated Code Execution | Analytics questions are a **fixed, pre-specified set** (funnel counts, time-in-stage, drop-off) computed in SQL. No open-ended user questions over data exist in this product; if free-form analytics is ever added, this pattern becomes the correct answer and this line is the trigger to revisit. |

---

## 2. The Application Pipeline (Phase 1 — the core composition)

Module: `src/ats/pipeline/`. The code structure mirrors this section 1:1 so the drift audit
can compare mechanically.

### State — `pipeline/state.py`

```python
class ApplicationPipelineState(BaseModel):
    trace_id: str
    ingest_run_id: str

    # inputs (set before the graph runs)
    email: EmailInput            # gmail_message_id, from_name, from_email, subject,
                                 # body_text, received_at, thread_id
    attachments: list[AttachmentInput]   # filename, mime, sha256, extracted_text|None,
                                         # extraction_error|None
    open_roles: list[RoleSummary]        # id, title, criteria_version, keywords

    # node outputs
    classification: Classification | None = None
    extraction: ProfileExtraction | None = None
    matched_role_id: str | None = None
    role_match_reason: str | None = None
    scoring: ScoringResult | None = None

    # control
    needs_attention: list[UnknownItem] = []   # field, why, raw_pointer
    error: PipelineError | None = None
    decisions: list[AiDecisionRecord] = []    # one per node, appended by the graph
    llm_calls: list[LlmCallRecord] = []
    halted_at: str | None = None
```

`needs_attention` items are **not** failures — they are the designed uncertainty output.
`error` is reserved for infrastructure failure (provider down, budget exceeded).

### Nodes and edges — `pipeline/graph.py`

```
        ┌──────────────┐
        │   classify   │  tier=fast, prompt=classify_email.md
        └──────┬───────┘
               │ is_application == false ──────────────▶ finalize(not_an_application)
               │ confidence < 0.6 ────────────────────▶ finalize(needs_attention: is_this_an_application)
               ▼ true
        ┌──────────────┐
        │   extract    │  tier=fast, prompt=extract_profile.md
        └──────┬───────┘   ONE call over (email body + all attachment text)
               │ no usable resume text ──────────────▶ finalize(needs_attention: resume_text)
               ▼
        ┌──────────────┐
        │  match_role  │  deterministic first; fast-tier tiebreak ONLY if ambiguous
        └──────┬───────┘
               │ no role matched ────────────────────▶ finalize(needs_attention: role)
               ▼
        ┌──────────────┐
        │    score     │  tier=scoring, prompt=score_application.md
        └──────┬───────┘   ONE call over ALL criteria of the matched role
               ▼
        ┌──────────────┐
        │   finalize   │  persist; compute rank; apply hard-criteria auto-reject
        └──────────────┘
```

Every edge out of a node is one of exactly three kinds: **continue**, **finalize-early with
a stated reason**, or **error**. There is no implicit fall-through and no silent best guess.

### Node contracts

> **Assumed:** the confidence threshold of **0.6** used by `classify` and `match_role`. Below
> it the system says what it could not determine instead of guessing; the value is a constant
> in `pipeline/guardrails.py` so it can be tuned against the golden set without a schema change.

#### `classify` — tier `fast`, prompt `prompts/classify_email.md`

Input: sender, subject, body text (truncated to 6000 chars), attachment filenames + mime
types, the first 1500 chars of each attachment's text, and the list of open role titles.

Output schema (`response_mime_type=application/json`):
```json
{
  "is_application": true,
  "confidence": 0.0,
  "reasoning": "one sentence",
  "signals": ["attached CV", "mentions the Backend Engineer posting"],
  "suggested_role_title": "Backend Engineer or null",
  "sender_intent": "application | referral | recruiter_outreach | vendor | newsletter | reply_to_us | other"
}
```
Rules: `confidence < 0.6` → `needs_attention`, never a guess. `is_application=false` still
persists the email and the decision — visible under Ops → *Not an application*, reversible by
the user with one click ("This **is** an application" re-runs the pipeline from `extract`).

#### `extract` — tier `fast`, prompt `prompts/extract_profile.md`

**One batched call** covering resume text + cover letter (email body, or a cover-letter
attachment). Never per-field, never per-line.

Output schema:
```json
{
  "full_name": {"value": "…", "evidence": {"source": "resume", "quote": "…", "char_start": 0, "char_end": 12}},
  "emails": [ {"value": "…", "evidence": {...}} ],
  "phones": [ {"value": "…", "evidence": {...}} ],
  "location": {"value": "…|null", "evidence": {...}},
  "links": [ {"kind": "linkedin|github|portfolio|other", "url": "…", "evidence": {...}} ],
  "headline": {"value": "…", "evidence": {...}},
  "summary": "3–5 sentence neutral factual summary, no judgement",
  "total_years_experience": {"value": 7.5, "evidence": {...}},
  "positions": [ {"title": "…", "company": "…", "start": "YYYY-MM|null", "end": "YYYY-MM|present|null",
                  "highlights": ["…"], "evidence": {...}} ],
  "education": [ {"qualification": "…", "institution": "…", "year": "YYYY|null", "evidence": {...}} ],
  "skills": [ {"name": "…", "evidence": {...}} ],
  "cover_letter_points": [ {"point": "…", "evidence": {"source": "cover_letter", ...}} ],
  "risk_flags": [ {"kind": "employment_gap|job_hopping|unverified_claim|overqualified|underqualified",
                   "severity": "low|medium|high", "detail": "…", "evidence": {...}} ],
  "could_not_determine": [ {"field": "…", "why": "…"} ]
}
```

> **Assumed:** risk flags are produced by this **same single call** rather than a separate
> pass — it costs zero extra tokens beyond the output, keeps a Phase-1 promise (anomaly flags)
> without adding an LLM round-trip, and satisfies the "one batched call per artifact" mandate.

**Evidence is mandatory on every material claim.** `evidence.source` names the artifact
(`resume:<sha256>` or `cover_letter`) and `quote` must be a **verbatim substring** of that
artifact's extracted text.

#### `match_role` — deterministic, with a bounded fast-tier tiebreak

1. Exact role-title or role-keyword match in the subject line → done, no LLM call.
2. Exactly one role open → assign it, no LLM call.
3. Otherwise a single fast-tier call given the open role titles + criteria titles and the
   extracted headline/skills, returning `{"role_id": "...|null", "confidence": 0.0, "reason": "…"}`.
4. `role_id == null` or `confidence < 0.6` → `needs_attention: role`. The user assigns the
   role from the dossier with one click, which resumes the pipeline at `score`.

#### `score` — tier `scoring`, prompt `prompts/score_application.md`

**One batched call over all of the role's criteria.** Input: the criteria (title,
description, `is_hard_requirement`, `weight`, `scale_hint`) plus the extracted profile plus
the raw resume text.

Output schema:
```json
{
  "criterion_scores": [
    {"criterion_id": "…", "score": 0..5, "justification": "one line, ≤200 chars",
     "meets_hard_requirement": true,
     "evidence": {"source": "resume|cover_letter", "quote": "…", "char_start": 0, "char_end": 0}}
  ],
  "overall_note": "one neutral sentence — NOT a recommendation",
  "could_not_determine": [ {"criterion_id": "…", "why": "…"} ]
}
```

Hard rules enforced in the prompt **and** in `guardrails.py`:
- Exactly one entry per criterion, no extras, no omissions (an omission → `needs_attention`).
- Score is an integer 0–5. `0` means "no evidence found", which is distinct from a low score.
- **No hire/no-hire language anywhere** — the model scores criteria; the human decides
  (`roadmap.md` → out of scope). `overall_note` is rejected by the guardrail if it contains
  recommendation vocabulary (`recommend`, `should hire`, `strong yes`, `pass on`, …).
- A `criterion_id` not in the request is dropped and logged as a guardrail violation.

**Total score** (`ranking.py`) is deterministic arithmetic, never an LLM output:
`total = Σ(score_i × weight_i) / Σ(5 × weight_i)`, expressed 0–100.
Any hard requirement with `meets_hard_requirement=false` → stage `auto_rejected`, reason =
the failing criteria titles, `total` still computed and shown so nothing is hidden.

#### `finalize`

Persists in one transaction: `extraction`, `profile_claim` rows, `criterion_score` rows,
`risk_flag` rows, the `application` with its computed `total_score`, one `stage_event`, and
one `ai_decision` per node executed. Appends `needs_attention` items to the application. On
any DB failure the whole transaction rolls back and the Gmail watermark is **not** advanced —
the message is reprocessed next poll, and the content-hash cache means the LLM is not re-billed.

### Concurrency

`ingest.py` fans applications out over a `ThreadPoolExecutor(max_workers=ATS_INGEST_CONCURRENCY)`
(default 4). Each worker owns its own DB session. The Gmail watermark advances only to the
**lowest** contiguously-successful message date, so a mid-burst failure never skips a later
message.

### Assembly pseudocode

```python
# pipeline/graph.py
NODES = [classify, extract, match_role, score, finalize]

def run(state: ApplicationPipelineState, llm: LLMClient, log) -> ApplicationPipelineState:
    for node in NODES:
        if state.halted_at or state.error:
            break
        started = perf_counter()
        try:
            state = node.run(state, llm)
        except LLMError as exc:                     # already retried in the adapter
            state.error = PipelineError.from_exc(exc)
        except GuardrailViolation as exc:
            state.needs_attention.append(exc.as_unknown_item())
            state.halted_at = node.name
        state.decisions.append(AiDecisionRecord(
            node=node.name, duration_ms=ms(started),
            outcome=outcome_of(state, node), reasoning=reason_of(state, node)))
        log.info("pipeline.node", node=node.name, trace_id=state.trace_id,
                 outcome=state.decisions[-1].outcome, duration_ms=ms(started))
    return finalize.persist(state)
```

`finalize.persist` runs even on `error` or `halt` — a halted application is still a visible,
`needs_attention` record with its partial results and full decision log. **Nothing is dropped.**

---

## 3. Later-phase LLM capabilities

| Node | Phase | Tier | Prompt | Contract |
|---|---|---|---|---|
| `draft_outbound` | 2 | fast | `draft_form_invite.md`, `draft_calendly_invite.md`, `draft_rejection.md` | `{"subject": "…", "body_text": "…"}`. Given role title, candidate first name, the thread's prior subject, and the user's tone settings. **Always** returned to the user in an editable review modal before sending; the sent bytes are the *edited* ones and are stored verbatim on `outbound_message`. Rejection drafts must be polite, role-appropriate, give no per-criterion detail, and make no promises about future roles. The model writes **only** subject and body — it never sets, sees, or influences the sender: `From:` is always the verified group send-as alias, set deterministically outside the graph (`architecture.md` → Google Access Model). Any sign-off in the body is the team/company, never a named individual, because replies return to the group. |
| `calibrate` | 3 | scoring | `calibrate_finalists.md` | Given ≥2 finalists' criterion scores + aggregated panel feedback, returns `{"criteria": [{"criterion_id": "…", "comparison": "one line contrasting the finalists on THIS criterion, citing each"}], "differentiators": ["…"], "open_questions": ["…"]}`. **Must not** name a preferred candidate — the same recommendation guardrail applies. |
| `digest` | 4 | fast | `daily_digest.md` | Given pre-computed counts and lists (all arithmetic done in SQL first), returns a short plain-text summary. The numbers in the email come from the SQL, not the model; the model only writes prose around them. |

Talent-pool search (Phase 4) uses **no LLM** — SQLite FTS5 over resume text, extracted
fields, and profile claims.

---

## 4. Cost control

1. **Tiering** — classify/extract/tiebreak/draft/digest on `fast` (`gemini-3.7-flash`);
   score/calibrate on `scoring` (`gemini-3.1-pro-preview`, stable fallback
   `gemini-2.5-pro`). Tier→slug resolution lives in `llm/tiers.py`, driven entirely by env
   (`architecture.md` → Model tiers, which owns the slugs and their rationale). Slugs are
   **pinned, never `-latest` aliases**: an alias that re-points mid-hire would mean two
   candidates recorded under the same model name were judged by different models, which the
   `ai_decision` audit trail could not honestly represent. Changing a tier's model is
   therefore always a deliberate `.env` edit, and every `llm_call` row stores the **resolved
   slug actually used**, not the tier name, so a change is legible after the fact.
2. **Content-hash idempotency** — `extraction` is keyed by
   `(sha256(resume_bytes) + email_body_hash, extract_prompt_version)`;
   `scoring` by `(extraction_id, role.criteria_version, score_prompt_version)`. A cache hit
   makes **zero** LLM calls and is recorded as an `ai_decision` with `outcome="cache_hit"`.
   A re-poll of the same `gmail_message_id` short-circuits even earlier, before the pipeline.
3. **One batched call per artifact** — never per criterion, per position, or per line. The
   guardrail that asserts "exactly one entry per criterion" is what keeps this honest.
4. **Input truncation with a stated budget** — email body 6000 chars, each resume 40000 chars
   (≈15 pages); truncation is recorded as a `needs_attention` item naming the truncated
   artifact, never silent.
5. **Per-call accounting** — `llm/cost.py` writes one `llm_call` row per call with
   `input_tokens`, `output_tokens`, `tier`, `model`, `cost_usd_estimate`, `node`,
   `application_id`, `role_id`. Ops shows the running total **per role and overall**.
6. **Daily soft cap** — `ATS_LLM_DAILY_COST_LIMIT_USD`. On breach the pipeline stops taking
   new work, raises a red Ops banner naming the cap, and queues the remaining messages; it
   does not silently continue and does not silently stop.
7. **No auto-escalation** — a low-confidence result never gets retried on a bigger model
   (explicitly out of scope). It goes to `needs_attention`.

---

## 5. Failure and uncertainty handling

| Situation | Behaviour |
|---|---|
| Provider **rate-limit** 429 / 5xx / timeout | 3 retries, exponential backoff 1s/4s/16s with jitter, in `llm/gemini.py` only. Then `error_queue_item(kind="llm", retryable=true)`, application left un-advanced, Gmail watermark not advanced past it. |
| Provider **cap/quota-exhausted** 429 (project spending cap, billing cap, exhausted daily quota) | **Zero retries — fail fast.** A spending cap never self-clears, so retrying burns three calls and ~21s of backoff per queued message and delays the only useful signal. `LLMError(code="provider_quota_exhausted", retryable=False)`, `error_queue_item(retryable=false)`, red Ops banner carrying the provider's own message verbatim, pipeline pauses new work exactly as for the local daily cap. Classification rules: `architecture.md` → `## Retry Policy` (the single owner of this policy). |
| Provider 401 / invalid key | Fail loudly: red Ops banner naming `ATS_GEMINI_API_KEY` and `.env`. Never a silent stub fallback while a key is configured. (A *keyless* boot is a different, supported state — `auto` runs the visibly labelled stub; see `architecture.md` → Secret resolution.) |
| Model returns non-JSON or schema-invalid JSON | **Exactly one** repair attempt: the same prompt plus the validation error and the offending output, same tier. Still invalid → `needs_attention` with `why="model output did not match the expected shape"`, raw output stored on the `ai_decision` for inspection. This is recovery (#12), not reflection (#4). |
| Evidence quote is not a verbatim substring of the cited artifact | The claim is kept but marked `evidence_verified=false` and rendered in the UI with an "unverified quote" badge; a `guardrail_violation` is logged. Fabricated evidence is never shown as verified. |
| Classifier confidence < 0.6 | `needs_attention: is_this_an_application`, with the classifier's reasoning shown and two one-click buttons (Yes → resume pipeline / No → mark not-an-application). |
| Resume text extraction fails (corrupt, encrypted, scanned image, legacy `.doc`) | `needs_attention: resume_text` naming the exact cause; the original file is still stored and downloadable; the user may paste text in manually, which resumes the pipeline at `extract`. **No OCR** is attempted. |
| No role matched / ambiguous | `needs_attention: role`; the user picks the role; the pipeline resumes at `score`. |
| Criterion missing from the scoring output | `needs_attention: criterion:<id>`; the other criteria's scores are kept and shown; the total is shown as "partial". |
| Daily cost cap breached | Pipeline pauses, Ops banner, remaining messages queued, nothing lost. |
| DB write failure in `finalize` | Full rollback; watermark not advanced; `error_queue_item(kind="persist")`. |

**Universal rule:** the system never silently best-guesses and never hides a record. Every
uncertainty is a named `needs_attention` item saying *exactly what it could not determine*,
shown next to the raw source so the user can fix it by hand in one place.

---

## 6. Evaluation

`tests/integration/test_pipeline_eval.py`, run as part of every phase gate that touches a
prompt, against the **real** Gemini API.

**Golden set:** ≥20 hand-labelled fixture emails under `tests/fixtures/emails/` covering:
genuine applications (PDF, DOCX, RTF, TXT resumes), a recruiter outreach email, a vendor
pitch, a newsletter, a referral forwarding someone else's CV, a reply in an existing
candidate thread, an application with no attachment (resume pasted inline), an encrypted PDF,
a scanned-image PDF, a resume with a 3-year employment gap, one with five jobs in four years,
and one whose cover letter claims a qualification the resume does not support.

**Assertions (structural and value-based, tolerant of prose):**

| Metric | Bar |
|---|---|
| Classification accuracy on the labelled set | ≥ 18/20 correct, and **zero** genuine applications classified as non-applications (false negatives are the unacceptable direction) |
| Required-field extraction (name, at least one email, at least one position) | 100% present or explicitly in `could_not_determine` — never absent-and-unflagged |
| Evidence verifiability | 100% of returned evidence quotes are verbatim substrings of the cited artifact, or are flagged `evidence_verified=false` |
| Criterion coverage | exactly one score per criterion on every scored fixture |
| Risk-flag recall | the gap / job-hopping / unsupported-claim fixtures each raise their expected `risk_flag.kind` |
| Ranking correctness | on the ≥60-email burst fixture, the top 3 in the ranked queue match `tests/fixtures/expected/ranking.json` exactly |
| Recommendation guardrail | no `overall_note` or calibration output contains recommendation vocabulary |
| Idempotency | replaying the whole burst fixture a second time makes **zero** new LLM calls |

**Prompt versioning.** Each prompt file starts with a `version:` front-matter line. Changing
a prompt requires bumping the version (which invalidates the relevant cache key) and
re-running the eval; a regression on any bar above is a BLOCKER. Protocol lives in
`src/ats/prompts/README.md`.

**Production monitoring.** Every call is logged with the fields in `architecture.md` →
`## Conventions` → Logging fields, and every node outcome is persisted as an `ai_decision`
row, so the live decision log on each dossier *is* the trace.
