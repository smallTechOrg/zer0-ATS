# Capability: In-App Panel Feedback

## What It Does
Lets a panelist submit interview feedback directly in the app via a link-shared form, producing
records identical to the Google Form path so both sources feed one aggregation.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Interview feedback link token | token | Shared with the panelist | Yes |
| Rating and comment per criterion | number + text | Panelist | Yes (rating) |
| Overall comment | long text | Panelist | Yes |
| The panelist's own yes/no/maybe | choice | Panelist | No |
| Panelist name and email | text | Panelist | No |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Feedback entry marked as in-app source | record | Database (same table as Google Form feedback) |
| Stage change to feedback-collected on the first response | records | Stage events |
| Confirmation page | screen | Browser |
| Aggregated view including both sources | screen | Dossier and debrief pack |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| *(none)* | Local form submission; no AI involvement | — |

## Business Rules
- This is a **second producer of the same record type** — the only difference from a Google
  Form submission is the source marker. The dossier, debrief pack, and stalled view read both
  identically, with no branching on source.
- The form's rating questions are generated from the **role's criteria**, so panel ratings sit
  directly beside the AI's criterion scores in the debrief.
- The link token is unguessable and scoped to one interview; it requires no login (panelists
  are not app users) and expires after the role is closed.
- Attribution is optional and displayed when given; anonymity is neither enforced nor required.
- The panelist's overall view is their own human opinion. The AI never fills it in and never
  derives a recommendation from it.
- A double submission from the same panelist appends a second entry rather than overwriting —
  history is never destroyed — and the UI shows both with their timestamps.
- Google Forms remains supported; neither path is removed.

## Success Criteria
- [ ] Opening a valid feedback link renders one rating row per role criterion, labelled with
      the criterion titles.
- [ ] Submitting the form creates a feedback entry whose fields are identical in shape to a
      Google Form entry, differing only in the source marker.
- [ ] The dossier renders in-app and Google Form feedback in one list with no visual or
      structural difference beyond a source label.
- [ ] The first in-app submission for an interviewed candidate moves them to feedback-collected.
- [ ] An invalid or expired token renders a human error page, not a stack trace, and creates no
      record.
- [ ] Submitting without a name stores the entry as unattributed and displays it without error.
- [ ] The debrief pack's aggregation includes in-app entries alongside form entries, and the
      calibration input contains both.
- [ ] The cost ledger gains zero rows across an in-app feedback submission.
