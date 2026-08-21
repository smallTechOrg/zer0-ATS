# Capability: Batch Actions and Outbound Email

## What It Does
Lets the user multi-select candidates and, with one click that **is** the approval, send the
screening form, a booking link, or a rejection — each as an editable AI-drafted message sent
from the user's own Gmail as a reply in the existing thread, with idempotency strong enough
that a crash, restart, or double-click can never send the same message twice.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Selected applications | list of ids | Queue multi-select | Yes |
| Channel (screening form / booking link / rejection / custom) | choice | User | Yes |
| Draft subject and body per candidate | text | AI draft, then user edits | Yes |
| Per-render trigger token | token | Server-rendered page | Yes |
| Actor name | text | Configuration (a login from Phase 5) | Yes |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Outbound message records with idempotency keys and state | records | Database |
| Sent email as a reply in the candidate's existing thread | email | Gmail |
| Stage change with actor and reason | records | Stage events |
| Per-item result (sent / failed / already sent) | screen | Draft review modal |
| Failures | records | Retryable error queue |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| LLM (fast tier) | Draft the message body per candidate | Retry; on final failure fall back to the plain non-AI template so the user is never blocked from sending |
| Gmail | Send a MIME reply in the existing thread, as the authenticated user, carrying an idempotency header | Mark failed with the error, create a retryable item; on an *unknown* outcome, reconcile by searching the thread for the idempotency header **before** any retry |

## Business Rules
- **There is no separate pending-approval queue.** The user's click on "Send N messages" is
  the approval.
- **Nothing is ever sent to a candidate without a human-initiated action.** No scheduled send,
  no auto-chasing, no follow-up nudges.
- Bodies come from editable AI-drafted templates; the bytes actually sent are the **edited**
  ones and are stored verbatim, alongside the original draft.
- Idempotency: the key is claimed in the database **before** the send call; a duplicate click
  or a page refresh is answered "already sent" from the existing record; an interrupted send is
  reconciled against the thread rather than blindly resent; a record stuck mid-flight is
  surfaced for reconciliation, never auto-resent.
- Every send replies **in the existing thread** with correct threading headers, from the
  user's own Gmail, as them.
- Partial batch failure is reported per candidate with a retry — never a blanket failure and
  never a silent partial success.
- A global outbound kill switch refuses sends with a visible banner; it never drops them
  silently.
- Every send writes its stage change with actor, timestamp, and reason.

## Success Criteria
- [ ] Selecting three candidates and sending the screening form produces exactly three Gmail
      messages, each in the correct existing thread, and three outbound records in state sent.
- [ ] Submitting the same send request twice with the same trigger token results in exactly
      one Gmail message and one outbound record; the second call returns "already sent".
- [ ] Killing the process between claiming the key and committing, then restarting and
      retrying, results in exactly one message in the thread — verified by counting messages
      carrying the idempotency header via the real Gmail API.
- [ ] An edited draft body is what arrives in the candidate's inbox, byte-for-byte, and the
      stored sent body matches it while the original draft is still retrievable.
- [ ] One invalid recipient in a batch of three yields two sent and one failed, each reported
      per candidate, with a retryable item for the failure.
- [ ] With the outbound kill switch off, the send is refused with a banner and zero Gmail API
      calls are made.
- [ ] Every successful send has a corresponding stage event naming the human actor.
