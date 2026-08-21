# Capability: Role Definition

## What It Does
Lets the hiring team define an open role and the human-authored criteria — including which
are hard requirements — that every applicant to that role is scored against, and keeps those
definitions for reuse across every applicant and every future re-open.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Role title | text | User (role editor) | Yes |
| Role description | long text | User | Yes |
| Role keywords | list of text | User | No (falls back to the title) |
| Criterion title | text | User | Yes (≥1 per role) |
| Criterion description ("what good looks like") | long text | User | Yes |
| Hard requirement | yes/no | User | Yes (defaults to no) |
| Weight 1–5 | number | User | Yes (defaults to 3) |
| Scale hint | text | User | No |
| Screening form / booking link overrides | text | User | No |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Role record with a criteria version | record | Database (`roles`) |
| Criterion records in display order | records | Database (`criteria`) |
| Criteria-version bump on every edit | number | Database; invalidates cached scores |
| Rescore-needed indicator | state | Role editor and the queue |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| *(none)* | Purely local; the AI never creates, edits, or suggests a criterion | — |

## Business Rules
- Criteria are **human-authored only**. No AI-suggested criteria, ever.
- A role must have at least one criterion before any applicant to it can be scored; an
  unscoreable application is held as `needs_attention`, not guessed at.
- Any create/update/delete of a criterion bumps the role's criteria version.
- Existing scores are **never silently invalidated**: they stay visible, labelled with the
  version they were computed against, alongside a Rescore action.
- Marking a criterion as a hard requirement is what enables auto-rejection for that criterion;
  the editor states this consequence inline.
- Closing a role stops it from being matched to new applications but changes nothing about
  existing records, which remain visible and searchable.

## Success Criteria
- [ ] Creating a role with 5 criteria, 2 of them hard requirements, persists all 5 with the
      correct `is_hard_requirement` and weight values and sets `criteria_version = 1`.
- [ ] Editing one criterion's description bumps `criteria_version` to 2 while every existing
      `criterion_score` row retains `criteria_version = 1`.
- [ ] The role page shows "24 applications scored against v1" and a Rescore action when the
      current version is 2.
- [ ] Deleting a role cascades to its criteria and leaves its applications with `role_id`
      null and `needs_attention: role` — no orphaned score rows and no crash.
- [ ] A role with zero criteria renders the empty-state copy and blocks scoring rather than
      scoring against nothing.
