# Capability: Candidate Comparison

## What It Does
Puts two to six shortlisted candidates side by side on the role's criteria, so the recruiter
can see exactly where they differ without opening six tabs.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Selected applications (2–6, same role) | list of ids | Queue / pipeline multi-select | Yes |
| The role's criteria in display order | records | Database | Yes |
| Criterion scores, justifications, evidence | records | Database | Yes |
| Risk flags and total scores | records | Database | Yes |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Criteria matrix: criteria as rows, candidates as columns | screen | Browser |
| Per-cell score, justification, and evidence link | screen | Browser |
| Best-in-row emphasis and total-score row | screen | Browser |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| *(none)* | Reads persisted scores; makes no AI call | — |

## Business Rules
- Comparison is **arithmetic and display only** — no LLM call, no re-scoring, no ranking
  advice, no recommendation.
- All compared candidates must belong to the same role; a mixed selection is refused with a
  clear message naming the problem.
- Candidates scored against different criteria versions are shown with a version badge and a
  Rescore action, so an apples-to-oranges comparison is visible rather than hidden.
- A criterion a candidate was not scored on renders as "not scored", visually distinct from a
  score of zero ("no evidence found").
- Each cell links to that candidate's dossier at the matching criterion.
- Risk flags and needs-attention markers are shown per column so a comparison never
  accidentally hides a caveat.

## Success Criteria
- [ ] Comparing three candidates on a five-criterion role renders a 5×3 matrix whose cell
      values equal the stored criterion scores.
- [ ] The highest score in each row is emphasised, and the emphasis carries a text/icon signal
      as well as colour.
- [ ] The total-score row matches each application's stored total.
- [ ] Selecting candidates from two different roles is refused with a message naming the roles.
- [ ] Comparing candidates scored against different criteria versions shows the version badge
      and the Rescore action.
- [ ] A candidate missing a score for one criterion renders "not scored" in that cell, distinct
      from a zero.
- [ ] The cost ledger gains zero rows across a comparison — proving no LLM call is made.
- [ ] The matrix survives a narrow window: only the matrix scrolls horizontally, never the page.
