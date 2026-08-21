# Capability: Rejection Drafts

## What It Does
Drafts a polite, role-appropriate rejection email for each selected candidate, shows it to the
human to review and edit, and sends it only on their explicit approval — recording the
rejection with a reason in the audit trail.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Selected applications | list of ids | Queue / pipeline multi-select | Yes |
| Role title and candidate first name | text | Database | Yes |
| Stage the candidate reached | stage | Database | Yes |
| Rejection reason | text | User | Yes |
| Edited draft | text | User | Yes |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Editable draft per candidate | screen | Draft review modal |
| Sent rejection email as a thread reply | email | Gmail |
| Stage change to rejected with the reason and actor | records | Stage events |
| Outbound record with the sent bytes | records | Database |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| LLM (fast tier) | Draft the rejection body | Retry; on final failure fall back to the plain template so the user is never blocked |
| Gmail | Send the reply (see batch actions) | See batch actions |

## Business Rules
- **Approved by the human before sending, always.** The draft is never sent automatically and
  never on a timer.
- The tone is polite and role-appropriate, references the role by title and the candidate by
  first name, and thanks them for their time.
- The draft must **not** disclose per-criterion scores, the AI's reasoning, or any internal
  judgement, and must **not** promise future consideration.
- Rejection is available from **any** stage, including auto-rejected.
- An auto-rejected candidate is not emailed unless the human explicitly sends a rejection —
  auto-rejection is an internal state, not an outbound action.
- Sending moves the application to rejected with the human's reason and actor recorded; the
  record remains fully visible and searchable.
- The same idempotency and **sender** guarantees as every other outbound message apply: the
  rejection is sent from the team's hiring address, never from a named individual's — a
  rejection arriving from one person's personal address makes an institutional decision look
  personal, and sends the candidate's reply to the wrong place.
- The draft signs off as the team, never with an individual's name.

## Success Criteria
- [ ] Drafting rejections for three candidates returns three distinct drafts, each containing
      the correct role title and that candidate's first name.
- [ ] No generated draft contains a numeric score, a criterion title, or the words
      "recommend", "score", or "AI" — asserted against real model output on the golden set.
- [ ] Editing a draft and approving sends the edited text; the stored sent body matches it.
- [ ] Sending moves the application to rejected with a stage event carrying the human actor and
      the reason.
- [ ] An auto-rejected candidate receives no email until a human explicitly sends one — the
      test asserts zero Gmail send calls during auto-rejection.
- [ ] The rejected candidate remains visible in the queue's rejected filter and in search.
