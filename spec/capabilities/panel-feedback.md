# Capability: Panel Feedback

## What It Does
Collects interview feedback from panelists via the team's Google Form and attaches it to the
candidate's record as source-agnostic feedback entries, advancing the application to
feedback-collected.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Feedback form id and URL | text | Configuration | Yes |
| Form question schema | records | Google Forms | Yes |
| Responses since the watermark | records | Google Forms | Yes |
| Which interview the feedback is about | reference | Response answer or the candidate's most recent booking | No |
| Sync trigger | schedule / manual | Scheduler, Ops | Yes |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Feedback entries (per-question ratings and comments, overall comment, panelist's own view) | records | Database |
| Stage change to feedback-collected | records | Stage events |
| Aggregated feedback on the dossier and in the debrief pack | screen | Browser |
| Unmatched responses flagged | records | Ops |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| Google Forms | Fetch question schema and responses since the watermark | Retry, then a retryable item; the watermark does not advance |

## Business Rules
- **Feedback records are source-agnostic by design.** Only one field distinguishes a Google
  Form submission from an in-app one, so the Phase-4 in-app surface is a drop-in second
  producer of identical records with no schema change and no read-path change.
- **No blind or anonymous enforcement.** Feedback is collected and shown; attribution is
  allowed and displayed when given, and never required.
- A rating question that maps to one of the role's criteria is stored against that criterion so
  it can sit beside the AI's score in the debrief; other questions keep their free-text label.
- The panelist's own yes/no/maybe is a **human** opinion. The system never generates one and
  never derives a hiring recommendation from it.
- Responses are matched to an application by respondent email and by the interview reference;
  unmatched responses are stored and surfaced, never discarded.
- The first matched response moves the application to feedback-collected; later responses
  append without changing the stage.
- Missing feedback surfaces on the stalled view; panelists are never chased automatically.

## Success Criteria
- [ ] Submitting the real feedback Google Form for an interviewed candidate and running the
      sync stores one feedback entry with every answer and moves the application to
      feedback-collected.
- [ ] A second panelist's submission appends a second entry without changing the stage.
- [ ] Re-running the sync creates no duplicate entries (the Google response id is unique).
- [ ] A rating question whose title matches a role criterion is stored against that criterion
      id; a non-matching question is stored with its free-text label.
- [ ] An attributed response displays the panelist's name on the dossier; an unattributed one
      displays as unattributed without error.
- [ ] A response that cannot be matched to any application is stored and appears in Ops as
      unmatched.
- [ ] No AI call is made anywhere in this capability's path — asserted by a zero-delta on the
      cost ledger across a feedback sync.
