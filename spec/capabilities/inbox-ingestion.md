# Capability: Inbox Ingestion

## What It Does
Polls the mail sent to the team's hiring address on a schedule, judges whether each new
email is a genuine application, stores the email, its attachments and their extracted text,
and links each application to an existing candidate when the same person has applied before.

> **The hiring address is a shared group, not a mailbox.** It has no mailbox that can be read
> directly, so the watcher reads **one member's real, personal work mailbox** and filters it
> to group mail only. Every rule under *Scope discipline* below follows from that fact: the
> system is a guest in someone's inbox. Mechanics: `architecture.md` → `## Google Access
> Model`.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Poll trigger | schedule / manual click / CLI | Scheduler, Ops page, CLI | Yes |
| Group-scoped search query + date watermark | text + timestamp | Configuration + stored sync state | Yes |
| Email message (headers, body, attachments) | email | The watched mailbox, group mail only | Yes |
| Open roles and their titles/keywords | records | Database | Yes |
| Classification judgement | AI output | LLM (fast tier) | Yes |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Email record with classification and confidence | record | Database (`email_messages`) |
| Attachment records + original bytes | records + files | Database + content-addressed file store |
| Application linked to a new or existing candidate | records | Database (`applications`, `candidates`) |
| Ingest run counters and status | record | Database (`ingest_runs`), shown on Ops |
| Decision log entries | records | Database (`ai_decisions`) |
| Failures | records | Retryable error queue |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| Gmail | List messages **matching the group scope** and newer than the watermark | Retry with backoff, then an error-queue item; the watermark does not advance |
| Gmail | Fetch a full message and its attachments | Same; the specific message is retried next poll |
| Gmail | Apply the one processed label | Logged as a warning; ingestion is not blocked by a labelling failure |
| LLM (fast tier) | Classify: is this an application? | Retry, then one repair attempt, then `needs_attention` — never a guess |

## Business Rules

### Scope discipline (binding — the mailbox belongs to a person)
- **Only group mail is ever touched.** Every listing is scoped to mail sent to the hiring
  address. A message outside that scope is never read, never fetched, never labelled, never
  stored, and never counted. The owner's private and unrelated work mail is invisible to the
  system, and a code path that reaches a message the scoped query did not return is a defect.
- **Exactly one label, in its own namespace.** The single processed label lives under a
  dedicated `ATS/` prefix so the owner can filter, collapse, or delete everything the system
  did in one action, and so it can never collide with a label of theirs. Labelling is a
  **visible side effect in a person's daily inbox** and is deliberately the only one.
- **Nothing is removed or reorganised.** No label is ever removed, nothing is archived,
  nothing is marked read or unread — read state belongs to the person, not the system — and
  no message is ever deleted, on any path.
- The system's presence in the mailbox is therefore **additive and reversible**: deleting the
  `ATS/` label namespace restores the inbox exactly as it was.

### Processing
- **Never process the same message twice.** A message already recorded is skipped before any
  AI call.
- The date watermark advances only to the newest **contiguously successful** message, so a
  mid-burst failure can never skip a later email.
- A burst of ~60 applications is processed automatically into the ranked queue; each one ends
  either ranked or explicitly `needs_attention`. Nothing is dropped and nothing is hidden.
- An email judged **not** an application is still stored, still shown (under Ops → Not
  applications) with the reason, and reversible with one click.
- Classification confidence below the threshold produces `needs_attention:
  is_this_an_application` stating that, not a best guess.
- Duplicate and repeat applicants are **linked to the existing candidate record**: exact
  email match, or full-name equality plus a shared phone or alternate email. Anything weaker
  creates a new candidate — a wrong merge is worse than a duplicate — and a manual merge
  action exists.
- The same person applying to a **second role** creates a second application under the same
  candidate, never a second candidate.
- A second email for an existing person + role attaches to the existing application rather
  than creating another.
- Original attachment bytes are always retained and re-openable, even when text extraction
  fails.
- Applications within one poll are processed concurrently, bounded by configuration; each
  worker's failure is isolated to its own message.

## Success Criteria
- [ ] A message present in the watched mailbox but **not** sent to the hiring address is
      never fetched, never labelled, and produces no record of any kind — asserted against
      the real mailbox, with a zero-delta in fetch calls for that message id.
- [ ] After a successful poll, a processed message carries the one `ATS/` label and is
      otherwise untouched: still in the inbox, read state unchanged, no other label added or
      removed.
- [ ] A real applicant email with a PDF CV sent to the hiring address produces exactly one application,
      one candidate, one email record, and one stored attachment file whose SHA-256 matches
      the downloaded bytes.
- [ ] Running the poll twice over the same inbox creates zero additional records and makes
      **zero** additional LLM calls.
- [ ] Replaying the ≥60-email burst fixture ends with every email accounted for: applications
      + not-applications + needs-attention = 60, and the ingest run counters sum to 60.
- [ ] An email from an address already on a candidate record creates a new application linked
      to that same `candidate_id`, and the candidate count does not increase.
- [ ] An applicant emailing about a second open role gets a second application under the same
      candidate, each with its own stage.
- [ ] A recruiter-outreach email in the fixture set is stored with `is_application = false`
      and its reason, and is visible on the Ops non-applications page.
- [ ] Simulating a Gmail fetch failure mid-burst leaves the watermark at the last contiguous
      success and creates a retryable error-queue item; the next poll picks the failed message
      up and completes it.
