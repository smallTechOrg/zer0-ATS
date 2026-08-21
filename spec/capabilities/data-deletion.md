# Capability: Data Deletion on Request

## What It Does
Purges a candidate on request — the candidate record, every application, every email and
attachment including the stored resume files on disk, and all derived AI data — in one action,
leaving only a non-identifying tombstone that records the deletion happened.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Candidate identifier | id | User navigation | Yes |
| Reason for deletion | text | User | Yes |
| Typed name confirmation | text | User | Yes |
| Requested-by name | text | Configuration, editable | Yes |

## Outputs
| Output | Type | Destination |
|---|---|---|
| All of the candidate's records removed | deletion | Database |
| Stored resume and attachment files removed | deletion | File store |
| Tombstone with counts of what was deleted and no personal data | record | Database |
| Removal from the search index and from the Sheet mirror | deletion | Index; Sheet on the next sync |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| Google Sheets | Row removal happens implicitly at the next whole-range mirror sync | Retry handled by the mirror; the local deletion is already complete and is not rolled back |

## Business Rules
- **One action deletes everything**: the candidate, applications, emails, attachments (rows
  **and** the bytes on disk), extractions, evidence claims, criterion scores, risk flags, AI
  decision entries, stage events, outbound messages, form responses, bookings, feedback
  entries, and the hiring decision.
- Cost-ledger rows are **retained but disassociated** — the financial record survives without
  linking to a person.
- The deletion is a single transaction: either everything goes or nothing does. A file-removal
  failure surfaces as an error item naming the file path, and the transaction does not
  half-complete.
- The tombstone contains a hash of the identifier and counts only — no name, no email, no
  content. It exists so the audit trail records that a deletion occurred.
- The action is irreversible and the confirmation says so, names exactly what will be lost with
  counts, and requires the candidate's name typed to proceed.
- Deletion is available from the dossier and from the command line.
- A purge removes the candidate from search immediately and from the Sheet on the next sync.
- **A purge never touches the watched mailbox.** It deletes the system's own copies; the
  original emails remain in the mailbox owner's inbox, where they are that person's mail to
  keep or delete. The system deletes no mail on any path (`inbox-ingestion` → Scope
  discipline). The confirmation copy states this, so "deleted" is never misread as "deleted
  from Gmail too".
- Because a purged message is still in the mailbox, a later poll would re-ingest it. The
  tombstone's identifier hash is therefore consulted during ingestion: a purged message is
  skipped and counted as `purged_skipped` on the run, not silently re-created.

## Success Criteria
- [ ] Purging a candidate with two applications, five emails, and three attachments removes
      every one of those rows and the three files from disk, verified by direct filesystem and
      database checks.
- [ ] The tombstone exists afterwards with the correct counts and contains no name, email, or
      phone number.
- [ ] The purged candidate returns zero search results immediately after the purge.
- [ ] Cost-ledger rows for that candidate still exist with their application link cleared.
- [ ] Confirming with the wrong name is refused and deletes nothing.
- [ ] A simulated file-removal failure leaves the database unchanged and creates an error item
      naming the file — no half-deleted state.
- [ ] After the next Sheet sync, the candidate's row is gone from the Sheet.
- [ ] Re-polling the inbox does **not** resurrect the purged candidate from the original email
      — the source message is recorded as purged and skipped, with the reason visible in Ops.
