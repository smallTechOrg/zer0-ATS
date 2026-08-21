# Capability: Daily Digest

## What It Does
Sends the recruiter one email a day summarising what arrived, what needs their review, and
what is stuck or failing — so the unattended system reports in even on a day nobody opens the
dashboard.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| New applications since the last digest | records | Database | Yes |
| Applications needing attention | records | Database | Yes |
| Stalled applications by category | records | Database | Yes |
| Open error-queue items and watcher health | records | Database | Yes |
| Cost since the last digest | numbers | Cost ledger | Yes |
| Send time and recipient | configuration | Environment | Yes |

## Outputs
| Output | Type | Destination |
|---|---|---|
| A digest email with counts, named lists, and links back to the dashboard | email | The configured recipient, via Gmail |
| Record of the send | record | Outbound / sync state |
| Failures | records | Retryable error queue |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| LLM (fast tier) | Write the short prose around the pre-computed numbers | Retry; on final failure send the plain templated digest — the digest is never skipped because the model was unavailable |
| Gmail | Send the digest to the configured recipient | Retry, then a retryable item; the next day's digest states that the previous one failed |

## Business Rules
- **Every number in the digest is computed in the database before the model is called.** The
  model writes prose around fixed figures and is never asked to count, aggregate, or judge.
- The digest is a **report to the operator**, not an action: it contains no suggestions, no
  nudges, and never touches a candidate.
- It always includes the watcher's health and any open errors, even when there is nothing else
  to report — a quiet day still produces a digest, so silence still means something is wrong.
- Sending is idempotent per day: a restart cannot send two digests for the same date.
- It is off by default and enabled by configuration.
- Links go to the dashboard; candidate personal data beyond names is kept out of the email body.
- The digest is sent from the team's hiring address like every other outbound message, and is
  subject to the same refusal if that address is not an authorised sender — an internal report
  is not a reason to relax the sender rule.

## Success Criteria
- [ ] Triggering the digest with three new applications, two needing attention, and one open
      error produces an email whose counts equal the values computed independently in the test.
- [ ] The digest names each application needing attention and states what is unknown for it.
- [ ] Triggering the digest twice for the same date sends exactly one email.
- [ ] With no new applications, the digest is still sent and still reports watcher health.
- [ ] Forcing the LLM to fail still sends the digest, using the plain template, with the same
      numbers.
- [ ] After a failed send, the next digest states that the previous one failed.
- [ ] The digest body contains no API key, token, or candidate email address.
