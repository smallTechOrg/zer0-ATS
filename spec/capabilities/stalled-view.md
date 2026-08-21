# Capability: Stalled View

## What It Does
Surfaces, as its own view, every application that is stuck — no screening-form response, no
booking made, an interview cancelled and not rebooked, or missing panel feedback — with how
long it has been waiting and the action that would unstick it.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Applications with their stage and stage-entered time | records | Database | Yes |
| Form responses, bookings, feedback responses | records | Database | Yes |
| Stall thresholds per category | configuration | Defaults, overridable | Yes |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Grouped list of stalled applications with days waiting and what is missing | screen | Browser |
| Counts per stall category | numbers | Dashboard home |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| *(none)* | Computed from persisted state | — |

## Business Rules
- **The system flags; it never chases.** No reminder emails, no follow-up scheduling, no
  "suggested next action" nudges. Every action originates from a human.
- Stall categories: form sent with no response; shortlisted with no booking; interview
  cancelled and not rebooked; interviewed with missing panel feedback.
- Each row states **exactly** what is missing and how long it has been waiting, and offers the
  action that resolves it (resend, message, change stage) — as an option, not a prompt.
- The view header states plainly that nothing here is chased automatically.
- Rejected, decided, and withdrawn applications never appear.
- The default threshold is three days per category, overridable.

> **Assumed:** three days. The brief did not name a threshold; three days is short enough to
> catch a stall inside a normal hiring week and long enough not to flag a weekend.

## Success Criteria
- [ ] An application in form-sent for longer than the threshold with no response appears under
      "No screening-form response" with the correct number of days waiting.
- [ ] Once that candidate's response syncs in, the row disappears on reload.
- [ ] A shortlisted candidate with no booking appears under "No interview booked"; booking a
      slot removes them.
- [ ] A cancelled, un-rebooked interview appears with the cancellation reason.
- [ ] An interviewed candidate with zero feedback responses appears under "Missing panel
      feedback" and disappears once one response lands.
- [ ] No outbound email is sent as a result of anything appearing on this view — the test
      asserts zero Gmail send calls while stalled items exist.
- [ ] With nothing stalled, the view renders its empty-state copy, not a blank panel.
