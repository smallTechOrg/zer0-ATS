# Capability: Pipeline Analytics

## What It Does
Shows, per role and across all roles, how the hiring funnel is actually performing: how many
candidates are at each stage, how long they spend there, and where the biggest drop-off is.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Applications with current stage | records | Database | Yes |
| Full stage-event history with timestamps | records | Database | Yes |
| Role filter | selection | User | No (defaults to all roles) |
| Date range | selection | User | No (defaults to all time) |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Funnel counts per stage | numbers + bars | Browser |
| Median and 90th-percentile time-in-stage per stage | durations | Browser |
| The largest drop-off transition, stated in a sentence | text | Browser |
| Auto-rejection rate and needs-attention rate | percentages | Browser |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| *(none)* | Computed in the database from the full stage-event history; no LLM call | — |

## Business Rules
- **All figures are computed over the full dataset in the database** — never a sample, never a
  model's description of a sample, never an LLM-produced number.
- Funnel counts are *ever-reached* counts derived from stage events, not current-stage counts,
  so a candidate who passed through a stage still counts toward it.
- Time-in-stage is measured between consecutive stage events; applications still in a stage
  count from entry to now, and are labelled as in-progress rather than silently excluded.
- The drop-off point is the transition with the largest proportional loss between consecutive
  stages, stated in plain language.
- Auto-rejected candidates are counted and reported as their own line, never omitted.
- Analytics are read-only and never change any record.

## Success Criteria
- [ ] Against a seeded fixture of at least sixty applications across at least three roles with
      known stage histories, the per-stage funnel counts equal the pre-computed expected values
      exactly.
- [ ] The median time-in-stage for a stage with a known distribution equals the pre-computed
      value in hours.
- [ ] The reported largest drop-off transition equals the expected transition in the fixture.
- [ ] Filtering to one role reproduces that role's pre-computed values, and the per-role counts
      sum to the all-roles counts.
- [ ] Applications currently sitting in a stage are included in time-in-stage as in-progress
      and are labelled as such.
- [ ] The cost ledger gains zero rows across an analytics page load.
- [ ] With no applications, every chart renders its empty state rather than a blank panel or a
      division-by-zero error.
