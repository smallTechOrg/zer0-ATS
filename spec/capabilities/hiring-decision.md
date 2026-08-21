# Capability: Hiring Decision Record

## What It Does
Records the final hiring decision — hire, no-hire, or hold — with the reasoning and the person
who made it, as a permanent part of the candidate's audit trail.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Application identifier | id | User navigation | Yes |
| Outcome (hire / no-hire / hold) | choice | User | Yes |
| Reasoning | long text | User | **Yes** |
| Decided-by name | text | Configuration, editable | Yes |
| Change-of-decision | action | User | No |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Decision record with outcome, reasoning, actor, timestamp | record | Database |
| Stage change to decided | records | Stage events |
| Decision entry in the candidate's decision log | screen | Dossier |
| Decision line on the one-pager and in the debrief pack | screen | Browser |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| *(none)* | Purely local; **no AI is involved in the decision** | — |

## Business Rules
- **The AI never recommends and never records a decision.** Only a human does.
- Reasoning is **required** — a decision without a stated reason cannot be saved. That is the
  point of the audit trail.
- Recording a decision moves the application to decided; a no-hire decision does not
  automatically send a rejection email — sending remains an explicit human action.
- A changed decision creates a **new** record superseding the previous one; the previous record
  is never edited or deleted, and both appear in the decision log in order.
- Only one current decision exists per application; the superseding chain preserves the history.
- The decision is visible on the dossier, the debrief pack, the one-pager, and the Sheet mirror.

## Success Criteria
- [ ] Recording a hire decision with reasoning creates the record with the outcome, the
      reasoning text, the actor, and a timestamp, and moves the application to decided.
- [ ] Attempting to save with empty reasoning is refused with a message naming the missing
      field, and no record is created.
- [ ] The decision appears in the dossier's decision log with actor and timestamp.
- [ ] Changing the decision to hold creates a second record, marks the first as superseded, and
      both remain retrievable in order.
- [ ] Recording a no-hire decision sends zero emails — asserted by a zero-delta in Gmail send
      calls.
- [ ] The recorded decision appears on the candidate's one-pager and in the Sheet mirror after
      the next sync.
- [ ] The cost ledger gains zero rows across recording a decision.
