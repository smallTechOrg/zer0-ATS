# Capability: Screening Form

## What It Does
Sends the team's **existing Google screening form** to selected candidates and pulls their
responses back onto the candidate record, advancing the application from form-sent to
form-returned.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Selected applications | list of ids | Queue multi-select | Yes |
| Screening form id and public URL | text | Role override, else configuration | Yes |
| Form question schema | records | Google Forms | Yes |
| Form responses since the watermark | records | Google Forms | Yes |
| Sync trigger | schedule / manual | Scheduler, Ops | Yes |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Outbound invite messages | emails | Gmail (via batch actions) |
| Stage change to form-sent | records | Stage events |
| Form response records with question text stored alongside answers | records | Database |
| Stage change to form-returned | records | Stage events |
| Unmatched responses flagged for a human | records | Needs attention / Ops |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| Google Forms | Fetch the form's question schema | Retry, then a retryable item; the invite can still be sent |
| Google Forms | List responses newer than the watermark | Retry, then a retryable item; the watermark does not advance |
| Gmail | Send the invite (see batch actions) | See batch actions |

## Business Rules
- The form is the team's existing Google Form. The system does **not** create forms.
- The invite is only ever sent by an explicit human batch action, from the team's hiring
  address like every outbound message (`batch-actions-and-outbound`), so a candidate who
  replies with a question instead of filling the form reaches the whole team.
- Responses are pulled back on a schedule; near-real-time is not required.
- A response is matched to an application by respondent email, then by any alternate email on
  the candidate. An unmatched response is stored and surfaced as needing attention — **never
  discarded**.
- Question text is stored alongside the question id, so editing the form later cannot orphan
  historical answers.
- Arrival of a matched response moves the application to form-returned with a system actor and
  a stage event; it does not skip stages and does not overwrite a later manual stage.
- Answers appear on the dossier in question order and are available to the debrief pack.
- A candidate who never responds is surfaced on the stalled view — the system does **not**
  chase them.

## Success Criteria
- [ ] Sending the form to two candidates moves both to form-sent with a stage event naming the
      human actor, and the invite email contains the configured form URL.
- [ ] Submitting the real Google Form as one of those candidates and running the sync moves
      exactly that application to form-returned and stores every answer with its question text.
- [ ] Running the sync twice creates no duplicate response records (the Google response id is
      unique).
- [ ] A response from an email address not on any candidate is stored with a match note and
      appears in the needs-attention list rather than being dropped.
- [ ] The dossier renders the returned answers in the form's question order.
- [ ] After a forms API failure, the watermark is unchanged and the next sync retrieves the
      responses that were missed.
