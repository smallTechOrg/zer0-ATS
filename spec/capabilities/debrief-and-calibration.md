# Capability: Debrief and Calibration

## What It Does
Gives the final calibration conversation one page: all panel feedback for the role aggregated
and attributed, plus the finalists calibrated against each other on the same criteria — with
no recommendation of who to hire.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Role and its criteria | records | Database | Yes |
| Finalist applications | list of ids | User selection | Yes |
| All feedback entries for those candidates | records | Database | Yes |
| Criterion scores and justifications | records | Database | Yes |
| Calibrate action | action | User | Yes (for the AI section) |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Aggregated panel feedback grouped by candidate then panelist | screen | Browser |
| Per-criterion contrasts between the finalists | screen | Browser |
| Differentiators and open questions to probe | screen | Browser |
| Cost and decision entries | records | Cost ledger + decision log |
| Entry point to record the decision per finalist | screen | Browser |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| LLM (scoring tier) | **One call** producing per-criterion contrasts across the finalists | Retry; on final failure the page still renders the full aggregated feedback and the scores, with an error notice on the calibration section only |

## Business Rules
- **The system never recommends a hire.** The calibration output contrasts finalists per
  criterion and lists open questions; naming a preferred candidate is rejected by the same
  guardrail that governs scoring, and the page carries a standing note saying the decision is
  the human's.
- Calibration is **one batched call** across all finalists and criteria — never one call per
  candidate or per criterion.
- Feedback is shown attributed where the panelist gave a name; anonymity is not enforced and
  not required.
- Every contrast must cite each finalist's own criterion score or a quoted piece of feedback —
  no unsupported assertions.
- Panel feedback and AI criterion scores are shown side by side and labelled distinctly, so a
  human opinion is never confused with a model score.
- The debrief renders fully even when calibration has not been run or has failed — the
  aggregation is the primary content, the AI section is an addition.
- Each finalist card ends with the action to record a decision.

## Success Criteria
- [ ] The debrief page for a role with three interviewed candidates and five feedback entries
      shows all five, grouped by candidate then panelist, with names where given.
- [ ] Running calibration on two finalists returns exactly one contrast per role criterion,
      each mentioning both finalists.
- [ ] No calibration output contains recommendation vocabulary — asserted against real model
      output.
- [ ] Calibration makes exactly one entry in the cost ledger regardless of the number of
      finalists or criteria.
- [ ] With calibration not yet run, the page still renders all feedback and scores, and the
      calibration section shows its empty state with the Calibrate action.
- [ ] Forcing an LLM failure renders a human error message on the calibration section only
      while the rest of the page remains fully usable.
- [ ] Clicking Record decision from a finalist card opens the decision form pre-bound to that
      application.
