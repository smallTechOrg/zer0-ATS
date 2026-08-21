# Capability: Criteria Scoring

## What It Does
Scores a candidate's profile against every criterion the human authored for the role — a
numeric score and a one-line justification per criterion, each with its evidence — computes a
deterministic total for ranking, and marks the application auto-rejected when a hard
requirement is not met.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| The role's criteria (title, description, hard flag, weight, scale hint) | records | Database | Yes |
| Structured profile + evidence | record | Candidate profiling | Yes |
| Raw resume text | text | Attachment extraction | Yes |
| Criteria version | number | Role | Yes |
| Rescore request | action | User | No |

## Outputs
| Output | Type | Destination |
|---|---|---|
| One score (0–5) + one-line justification + evidence per criterion | records | Database (`criterion_scores`) |
| Deterministic total 0–100 | number | Application, used for ranking |
| Auto-reject reason naming the failing hard criteria | text | Application + a stage event |
| Partial-score marker when a criterion is missing | flag | Application |
| Cost and decision entries | records | Cost ledger + decision log |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| LLM (scoring tier) | **One batched call over all of the role's criteria** | Retry with backoff; one schema-repair attempt; then `needs_attention` — never a partial score presented as complete |

## Business Rules
- One batched call for all criteria. **Never one call per criterion.**
- The scoring tier is the only place the stronger model is used on the ingest path.
- Exactly one score per criterion. A missing criterion produces a named unknown and a
  partial-score marker; the scores that did come back are still kept and shown.
- Score `0` means "no evidence found" and is displayed as such — it is not the same as a low
  score.
- **The total is deterministic arithmetic, never an AI output:** the weighted sum of the
  criterion scores normalised to 0–100. The AI supplies per-criterion judgement only.
- A hard requirement judged not met sets the stage to auto-rejected, with the failing
  criteria named, the total still computed and shown, the record still fully visible, and the
  action reversible in one click (which records the reversal reason).
- **No hire/no-hire language.** Any recommendation vocabulary in the model's overall note is
  rejected by the guardrail; the system never recommends a hiring decision.
- Scores are cached by profile + criteria version + prompt version. Editing criteria does not
  silently invalidate them: existing scores stay visible labelled with their version, with a
  Rescore action.
- No auto-escalation to a stronger model on low confidence — uncertainty becomes a named
  unknown instead.

## Success Criteria
- [ ] Scoring an application against a 5-criterion role produces exactly 5 score rows, each
      with a score in 0–5 and a non-empty justification of at most 200 characters.
- [ ] The stored total equals the weighted formula recomputed independently in the test, to
      two decimal places.
- [ ] A candidate failing a hard requirement lands in `auto_rejected` with the failing
      criterion's title in the reason, is still returned by the queue's "show auto-rejected"
      filter, and still shows a total score.
- [ ] Reopening an auto-rejected application returns it to `new` and writes a stage event with
      actor, timestamp, and the reversal reason.
- [ ] Rescoring after a criteria edit creates new score rows at the new version while the old
      rows remain queryable at the old version.
- [ ] No `overall_note` in the golden-set run contains recommendation vocabulary
      (`recommend`, `should hire`, `strong yes`, `pass on`).
- [ ] On the ≥60-application burst fixture the ranked top three match the expected fixture
      exactly — an order a truncated or sampled implementation cannot reproduce.
- [ ] A scoring response omitting one criterion yields a partial-score marker plus a named
      unknown, and the other four scores are persisted and displayed.
