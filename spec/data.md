# Data Model

Storage engine, naming, and type conventions: `architecture.md`.
All primary keys are UUIDv4 hex strings (`id`), all timestamps are UTC-naive `*_at`, all
enum-like columns are `str` backed by a `StrEnum` in `ats.db.models.enums`.

Phase column marks when the table first exists.

---

## Enumerations

```
Stage            = new | auto_rejected | form_sent | form_returned | shortlisted |
                   interview_scheduled | interviewed | feedback_collected | debrief |
                   decided | rejected | withdrawn
DecisionOutcome  = hire | no_hire | hold
Actor            = human | system
SenderIntent     = application | referral | recruiter_outreach | vendor | newsletter |
                   reply_to_us | other
RiskKind         = employment_gap | job_hopping | unverified_claim | overqualified |
                   underqualified
OutboundChannel  = screening_form | calendly | rejection | custom
OutboundState    = drafted | queued | claimed | sent | failed | cancelled
ErrorKind        = gmail_fetch | gmail_send | resume_parse | llm | persist | sheet_sync |
                   forms_sync | calendly_sync | feedback_sync | google_auth
LlmTier          = fast | scoring
EvidenceSource   = resume | cover_letter | email_body | form_response
```

`withdrawn` exists so a candidate who pulls out is not misrecorded as `rejected`.
> **Assumed:** `withdrawn` was not in the brief's stage list; it is added because the brief's
> audit-trail requirement makes an inaccurate terminal stage a data-integrity problem.

---

## Entities

### `roles` — *Phase 1*
The persistent definition of an open position; its criteria are reused for every applicant.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `title` | str | e.g. "Backend Engineer" |
| `slug` | str unique | url-safe |
| `description` | text | free text shown to the scorer |
| `keywords` | json list[str] | deterministic subject-line role matching (`agent.md` → `match_role`) |
| `status` | str | `open` \| `closed` |
| `criteria_version` | int | **bumped on every criteria edit** — part of the scoring cache key |
| `screening_form_id` | str null | overrides `ATS_SCREENING_FORM_ID` |
| `screening_form_url` | str null | |
| `calendly_event_type_url` | str null | overrides the env default |
| `opened_at` / `closed_at` / `created_at` / `updated_at` | datetime | |

### `criteria` — *Phase 1*
Human-authored. The AI never creates or edits a criterion.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `role_id` | fk → roles | cascade delete |
| `title` | str | "5+ years backend Python" |
| `description` | text | what good looks like; fed verbatim to the scorer |
| `is_hard_requirement` | bool | false → auto-reject on `meets_hard_requirement=false` |
| `weight` | int 1–5 | default 3; used by the deterministic total |
| `scale_hint` | text null | optional anchor text for 0 and 5 |
| `position` | int | display order |
| `created_at` / `updated_at` | datetime | |

Editing any field on any criterion bumps `roles.criteria_version`, which invalidates cached
scores for that role — existing scores stay visible, labelled `scored against criteria v<n>`,
with a **Rescore** button.

### `candidates` — *Phase 1*
The **person**, independent of any role. Repeat and duplicate applicants link here.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `full_name` | str | best known |
| `primary_email` | str indexed | the dedupe key |
| `alternate_emails` | json list[str] | |
| `phones` | json list[str] | normalised E.164-ish for matching |
| `location` | str null | |
| `links` | json list[{kind,url}] | |
| `headline` | str null | |
| `first_seen_at` / `updated_at` | datetime | |
| `deleted_at` | datetime null | set only by a purge tombstone (see `deletion_records`) |

**Dedupe rule** (`services/dedupe.py`, deterministic, no LLM): match on
(a) exact case-folded `primary_email` or membership in `alternate_emails`, else
(b) case-folded full-name equality **and** a shared normalised phone or alternate email.
Anything weaker creates a new candidate — a wrong merge is worse than a duplicate, and the
dossier offers a manual **Merge into…** action that records a `stage_event`.

> **Assumed:** this strictness. The brief said "same email address, or strong name+contact
> match"; "strong" is interpreted as name equality **plus** a shared contact detail, because a
> wrong merge silently fuses two people's hiring history and is far harder to undo than a
> duplicate the user merges by hand.

### `applications` — *Phase 1*
One candidate applying to one role. **Stage lives here, not on the candidate.**

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `candidate_id` | fk → candidates | |
| `role_id` | fk → roles null | null while `needs_attention: role` |
| `stage` | Stage | default `new` |
| `stage_entered_at` | datetime | powers time-in-stage analytics |
| `total_score` | float null | 0–100, deterministic (`agent.md` → `score`) |
| `score_is_partial` | bool | true when a criterion is missing from the scoring output |
| `scored_criteria_version` | int null | what version the scores were computed against |
| `auto_reject_reason` | text null | the failing hard-criteria titles; presence never hides the record |
| `needs_attention` | json list[{field, why, raw_pointer}] | empty list = clear |
| `source_email_id` | fk → email_messages | the email that created it |
| `created_at` / `updated_at` | datetime | |

Unique constraint `(candidate_id, role_id)` where `role_id is not null` — a second email for
the same person + role appends to the existing application (a new `email_message` linked to
it) rather than creating a second one.

### `email_messages` — *Phase 1*
Every email seen, application or not. Never deleted except by purge.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `gmail_message_id` | str **unique** | the ingest idempotency key |
| `gmail_thread_id` | str indexed | outbound replies target this thread |
| `direction` | str | `inbound` \| `outbound` |
| `from_name` / `from_email` / `to_email` | str | |
| `subject` | str | |
| `body_text` | text | plain text, as received |
| `body_html` | text null | kept for faithful raw display |
| `received_at` | datetime | Gmail internalDate |
| `is_application` | bool null | classifier output; null until classified |
| `classification_confidence` | float null | |
| `sender_intent` | SenderIntent null | |
| `application_id` | fk → applications null | |
| `ingest_run_id` | fk → ingest_runs | |
| `created_at` | datetime | |

### `attachments` — *Phase 1*

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `email_message_id` | fk → email_messages | |
| `filename` | str | |
| `mime_type` | str | |
| `size_bytes` | int | |
| `sha256` | str indexed | content address; the file lives at `ATS_FILE_STORAGE_DIR/<sha[:2]>/<sha>` |
| `is_resume` | bool | the chosen primary resume for the application |
| `extracted_text` | text null | plain text with stable character offsets for evidence spans |
| `extraction_error` | text null | exact cause when text extraction failed |
| `created_at` | datetime | |

The **original file is always retained and re-openable** from the dossier, regardless of
whether text extraction succeeded.

### `extractions` — *Phase 1*
One structured profile produced by one `extract` call. Cached by content hash.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `content_key` | str **unique** | `sha256(resume_sha + body_hash) + ":" + prompt_version` — the never-re-process key |
| `application_id` | fk → applications | |
| `prompt_version` | str | from the prompt file front-matter |
| `model` / `tier` | str | |
| `summary` | text | neutral factual summary |
| `total_years_experience` | float null | |
| `positions` | json | list of {title, company, start, end, highlights} |
| `education` | json | list of {qualification, institution, year} |
| `skills` | json list[str] | |
| `raw_output` | json | the validated model response, for audit |
| `could_not_determine` | json list[{field, why}] | |
| `created_at` | datetime | |

### `profile_claims` — *Phase 1*
The evidence links. **Every material claim in the UI reads from here.**

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `extraction_id` | fk → extractions | |
| `field_path` | str | e.g. `positions[0].title`, `skills[3]`, `full_name` |
| `value` | text | the extracted value as displayed |
| `source` | EvidenceSource | |
| `source_ref` | str | `attachment:<id>` or `email_message:<id>` |
| `quote` | text | the cited span, verbatim |
| `char_start` / `char_end` | int | offsets into the source's `extracted_text`/`body_text` |
| `evidence_verified` | bool | false when `quote` is not a verbatim substring — rendered with an "unverified quote" badge |

### `criterion_scores` — *Phase 1*

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `application_id` | fk → applications | |
| `criterion_id` | fk → criteria | |
| `criteria_version` | int | what the score was computed against |
| `score` | int 0–5 | 0 = no evidence found (distinct from a low score) |
| `justification` | str ≤200 | one line, always present |
| `meets_hard_requirement` | bool null | null when the criterion is not hard |
| `evidence_claim_id` | fk → profile_claims null | |
| `model` / `tier` / `prompt_version` | str | |
| `created_at` | datetime | |

Unique `(application_id, criterion_id, criteria_version)`.

### `risk_flags` — *Phase 1*

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `application_id` | fk → applications | |
| `kind` | RiskKind | |
| `severity` | str | `low` \| `medium` \| `high` |
| `detail` | text | one sentence |
| `evidence_claim_id` | fk → profile_claims null | |
| `dismissed_at` | datetime null | a human may dismiss a flag; it is greyed, never removed |
| `dismissed_by` | str null | |

### `stage_events` — *Phase 1*
The stage audit trail. Append-only; **never updated, never deleted** (except by purge).

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `application_id` | fk → applications | |
| `from_stage` / `to_stage` | Stage null / Stage | |
| `actor_type` | Actor | `human` \| `system` |
| `actor_name` | str | `ATS_ACTOR_NAME`, or `system:<job>` |
| `reason` | text null | required for `auto_rejected`, `rejected`, and every reversal |
| `metadata` | json | e.g. `{"outbound_message_id": "…"}` |
| `occurred_at` | datetime | |

### `ai_decisions` — *Phase 1*
The AI decision log rendered on every dossier. One row per pipeline node execution.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `application_id` | fk → applications null | null for a non-application email |
| `email_message_id` | fk → email_messages null | |
| `node` | str | `classify` \| `extract` \| `match_role` \| `score` \| `finalize` \| `draft_outbound` \| `calibrate` |
| `outcome` | str | `ok` \| `cache_hit` \| `needs_attention` \| `guardrail_violation` \| `error` \| `not_an_application` |
| `reasoning` | text | the model's own one-line reasoning, or the deterministic reason |
| `input_digest` | str | sha256 of the exact prompt input, for reproducibility |
| `raw_output` | json null | stored on guardrail violations and errors |
| `llm_call_id` | fk → llm_calls null | null on cache hits and deterministic nodes |
| `duration_ms` | int | |
| `trace_id` | str indexed | ties to the structured logs |
| `occurred_at` | datetime | |

### `llm_calls` — *Phase 1*
Cost ledger; one row per real provider call.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `node` | str | |
| `tier` | LlmTier | |
| `model` | str | resolved slug |
| `prompt_version` | str | |
| `input_tokens` / `output_tokens` | int | exact, from the provider response |
| `cost_usd_estimate` | float | tokens × the configured price; labelled "approximate" in the UI |
| `duration_ms` | int | |
| `attempt` | int | 1-based; a retried call writes one row per attempt |
| `error` | text null | |
| `application_id` | fk null · `role_id` | fk null — powers per-role cost |
| `occurred_at` | datetime | |

### `ingest_runs` — *Phase 1*
Watcher status. Silence must never be mistaken for working.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `trigger` | str | `schedule` \| `manual` \| `cli` |
| `started_at` / `finished_at` | datetime null | |
| `messages_seen` / `messages_skipped_duplicate` / `applications_created` / `applications_updated` / `not_applications` / `needs_attention_count` / `errors` | int | |
| `watermark_before` / `watermark_after` | datetime | Gmail internalDate watermark |
| `status` | str | `running` \| `ok` \| `partial` \| `failed` |
| `error_summary` | text null | |

A run left in `running` past `3 × ATS_POLL_INTERVAL_MINUTES` is displayed as **stalled** on
the Ops page.

### `error_queue_items` — *Phase 1*
Retryable failures. Nothing fails invisibly.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `kind` | ErrorKind | |
| `subject_ref` | str | `email_message:<id>`, `application:<id>`, `outbound_message:<id>`… |
| `message` | text | actionable, includes the inputs that caused it |
| `detail` | json null | |
| `retryable` | bool | Set from `architecture.md` → `## Retry Policy`. **False** for conditions that cannot self-clear — a provider spending/quota cap, a revoked or unconfigured credential, a missing send-as alias — so Ops shows the actionable message with **no Retry button** instead of inviting a click that is guaranteed to fail |
| `attempts` | int | |
| `last_attempt_at` | datetime null | |
| `resolved_at` | datetime null | set by a successful retry or a manual dismiss |
| `resolved_by` | str null | |
| `created_at` | datetime | |

### `sync_states` — *Phase 1 (row per integration, used from Phase 2)*

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `system` | str **unique** | `gmail` \| `sheets` \| `screening_forms` \| `feedback_forms` \| `calendly` |
| `watermark` | str | timestamp or cursor, system-specific |
| `last_success_at` / `last_error_at` | datetime null | |
| `last_error` | text null | |

### `outbound_messages` — *Phase 2*
Human-initiated sends. The idempotency record **is** this row.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `application_id` | fk → applications | |
| `channel` | OutboundChannel | |
| `idempotency_key` | str **unique** | `sha256(application_id + channel + trigger_token)` — claimed in the DB **before** the API call |
| `state` | OutboundState | `drafted → queued → claimed → sent \| failed \| cancelled` |
| `subject` | str · `body_text` text | the **edited** bytes actually sent, stored verbatim |
| `draft_subject` / `draft_body_text` | str/text | the AI's original draft, kept for comparison |
| `prompt_version` / `model` | str null | |
| `gmail_thread_id` | str · `gmail_message_id` str null | set on success |
| `from_address` | str | the sender actually used, resolved from `ATS_GMAIL_SEND_AS` and recorded **per message**, not inferred from current config at read time. A later config change must not rewrite history: the audit trail has to be able to answer "what address did this candidate actually see?" years later |
| `approved_by` | str · `approved_at` datetime | the human whose click was the approval |
| `sent_at` / `failed_at` | datetime null · `error` text null | |

**Idempotency contract (`services/idempotency.py`):**
1. Insert the row with `state=queued` and the unique `idempotency_key`. A duplicate click
   hits the unique constraint and is answered "already queued/sent" — no second send.
2. Transition `queued → claimed` in a single conditional `UPDATE … WHERE state='queued'`;
   only the winning transaction proceeds to the API.
3. Every outgoing MIME carries header `X-ATS-Idempotency-Key: <key>`.
4. On an unknown outcome (timeout, crash between call and commit), the reconciler searches
   the Gmail thread for that header **before** any retry. Found → mark `sent`; absent → retry.
5. A row stuck in `claimed` for > 10 minutes is surfaced on Ops for reconciliation, never
   auto-resent blindly.

> **Assumed:** this idempotency design was not requested explicitly. It is a correctness
> requirement — a crash, restart, or double-click must never send the same message twice to
> the same candidate.

### `form_responses` — *Phase 2*
Screening-form answers pulled back from Google Forms.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `application_id` | fk → applications null | null when unmatched — surfaced, never discarded |
| `form_id` | str · `google_response_id` str **unique** | |
| `respondent_email` | str null | |
| `answers` | json list[{question_id, question_text, answer_text}] | question text stored alongside the id so a later form edit cannot orphan history |
| `submitted_at` | datetime · `synced_at` datetime | |
| `match_note` | text null | why it did or did not match |

### `interview_bookings` — *Phase 2*

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `application_id` | fk → applications null | null when unmatched |
| `calendly_event_uri` | str **unique** | |
| `event_name` | str | |
| `start_at` / `end_at` | datetime | the recorded slot |
| `join_url` | str null · `location` str null | |
| `invitee_name` / `invitee_email` | str | |
| `status` | str | `active` \| `canceled` |
| `canceled_reason` | text null | |
| `synced_at` | datetime | |

A new `active` booking moves the application to `interview_scheduled` (system actor,
`stage_event` recorded). A cancellation does **not** silently move it back — it flags the
application on the stalled view with "interview cancelled, not rebooked".

### `feedback_responses` — *Phase 3*
Panel feedback. **Deliberately source-agnostic** so the Phase-4 in-app surface is a drop-in
second producer of identical records.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `application_id` | fk → applications null | |
| `source` | str | `google_form` \| `in_app` — the ONLY field that differs by origin |
| `external_id` | str null unique | Google response id; null for in-app |
| `panelist_name` | str null · `panelist_email` str null | attribution is allowed, not enforced |
| `interview_booking_id` | fk null | which interview this is about |
| `ratings` | json list[{criterion_id \| label, score, comment}] | `criterion_id` when the question maps to a role criterion, else a free label |
| `overall_comment` | text | |
| `recommendation` | str null | the panelist's own view (`yes` \| `no` \| `maybe`) — a **human** opinion, never AI-generated |
| `submitted_at` / `synced_at` | datetime | |

### `hiring_decisions` — *Phase 3*

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `application_id` | fk → applications **unique** | |
| `outcome` | DecisionOutcome | |
| `reasoning` | text **required** | the audit trail's point |
| `decided_by` | str **required** · `decided_at` datetime | |
| `superseded_by_id` | fk → hiring_decisions null | a changed decision is a new row; the old one is never edited |

### `search_index` — *Phase 4*
SQLite **FTS5** virtual table (`content=''`, external content managed by triggers).

| Column | Source |
|---|---|
| `candidate_id` (unindexed) | |
| `name_text` | candidate name + headline |
| `contact_text` | emails, phones, links |
| `resume_text` | **full** attachment `extracted_text` for every resume |
| `profile_text` | extraction summary, positions, education, skills |
| `role_text` | titles of every role applied to |

Rebuilt on write via triggers on `candidates`, `extractions`, and `attachments`, and fully
rebuildable with `uv run python -m ats.cli reindex`.

### `deletion_records` — *Phase 4*
The tombstone left behind by a purge, so the audit trail records that a deletion happened
without retaining what was deleted.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `candidate_id_hash` | str | sha256 of the deleted candidate id — no PII retained |
| `requested_by` / `reason` | str | |
| `deleted_counts` | json | `{"applications": 2, "emails": 5, "attachments": 3, "files": 3, "extractions": 2, "scores": 10, "feedback": 4}` |
| `deleted_at` | datetime | |

### `purged_sources` — *Phase 4*
Prevents a purge from being undone by the next inbox poll.

| Field | Type | Notes |
|---|---|---|
| `id` | str pk | |
| `gmail_message_id` | str **unique** | the source message(s) of a purged candidate |
| `deletion_record_id` | fk → deletion_records | |
| `created_at` | datetime | |

Ingestion checks this table before processing: a match is skipped with the visible reason
"source of a purged candidate", zero LLM calls, and an Ops entry — the message is never
silently reprocessed into a resurrected record.

---

## Relationships

```
roles 1─* criteria
roles 1─* applications
candidates 1─* applications                         (a person may apply to several roles)
applications 1─* email_messages                     (inbound thread + outbound replies)
email_messages 1─* attachments
applications 1─* extractions 1─* profile_claims
applications 1─* criterion_scores  *─1 criteria
applications 1─* risk_flags
applications 1─* stage_events        (append-only)
applications 1─* ai_decisions        (append-only)
applications 1─* llm_calls
applications 1─* outbound_messages
applications 1─* form_responses
applications 1─* interview_bookings 1─* feedback_responses
applications 1─1 hiring_decisions    (superseding chain)
ingest_runs 1─* email_messages
```

## Lifecycle

**Application.** Created by `finalize` in stage `new` (or `auto_rejected`). Stage advances
only by a **human-initiated** action or a **sync service** confirming an external event
(form returned, booking made, feedback received). Every transition writes a `stage_event`
with actor and, where the stage requires it, a reason. `auto_rejected → new` is a one-click
reversal that records the reversal reason. Terminal states are `decided`, `rejected`,
`withdrawn` — and all three remain fully visible and searchable.

**Candidate.** Created on first unmatched application; enriched (never overwritten blindly)
by later applications — a new alternate email or phone is appended, and a differing name
raises a `needs_attention: name_conflict` rather than silently replacing the stored one.
Removed only by purge.

**Retention.** Nothing is auto-deleted. The talent pool is permanent by design (Phase 4
search resurfaces closed-role candidates). The only deletion path is the explicit
`data-deletion` capability, which removes the candidate, every application, email,
attachment row **and the file bytes on disk**, extraction, claim, score, risk flag,
`ai_decision`, `llm_call` linkage, form response, booking, feedback, and decision — in one
transaction — leaving only a `deletion_record` tombstone and the Sheet row removed on the
next mirror sync.
