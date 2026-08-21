# Capability: Sheet Mirror

## What It Does
Keeps a Google Sheet up to date as a **one-way, read-only mirror** of the candidate table, so
the pipeline can be viewed, filtered, and shared outside the app without the Sheet ever
becoming a second source of truth.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Candidate/application table (current state) | records | Database | Yes |
| Target spreadsheet id and tab name | text | Configuration | Yes |
| Sync trigger | schedule / manual | Scheduler, Ops | Yes |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Header row + one row per application | values | Google Sheet |
| Last-synced timestamp and row count | record | Sync state, shown on Ops |
| Failures | records | Retryable error queue |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| Google Sheets | Overwrite the mirrored range with the full current table in one write | Retry, then a retryable item; the previous Sheet contents remain until the next successful sync |

## Business Rules
- **One-way only.** The app never reads the Sheet back and never treats it as input. Edits made
  in the Sheet are overwritten on the next sync — the Sheet states this in a frozen note row.
- **The app's database is the single source of truth.** App edits always win.
- The mirror is written as a whole-range overwrite, so a deleted or purged candidate disappears
  from the Sheet on the next sync without any diffing logic.
- Mirrored columns: candidate name, primary email, role, stage, total score, needs-attention,
  auto-reject reason, risk flags, applied date, stage-entered date, dossier link.
- A sync failure never blocks any other work; it surfaces on Ops.
- The Sheet is a **mirror, not a feature surface** — no formulas, validation, or scripts are
  written into it.

## Success Criteria
- [ ] After a sync, the Sheet's row count equals the number of applications and the header row
      matches the specified columns exactly.
- [ ] Changing a candidate's stage in the app and re-syncing updates that Sheet cell.
- [ ] Manually editing a cell in the Sheet and re-syncing restores the app's value — proving
      the app wins and there is no read-back.
- [ ] Deleting an application in the app and re-syncing removes its Sheet row.
- [ ] A Sheets API failure creates a retryable item, leaves the Sheet's prior contents intact,
      and does not interrupt the inbox poll.
- [ ] The dossier link in each row opens that candidate's page.
