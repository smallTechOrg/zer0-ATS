# Capability: Talent Pool Search

## What It Does
Searches the full text of every candidate ever received — resume body, extracted profile,
contacts, and the roles they applied to — so someone from a closed role can be resurfaced for
a new one.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Search query | text | User | Yes |
| Role filter | selection | User | No |
| Stage filter | selection | User | No |
| Page | number | User | No |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Ranked results with name, headline, matched snippet, roles applied to, last seen | screen | Browser |
| Result count | number | Browser |
| Link to each candidate's dossier | link | Browser |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| *(none)* | Local full-text index; **no LLM and no embedding service** — recruiters search exact skill tokens, where lexical matching wins and costs nothing | — |

## Business Rules
- The index covers the **full resume text**, not just structured fields — a skill that appears
  only in a resume paragraph must be findable.
- The archive is permanent: candidates from closed, rejected, and decided applications remain
  searchable. Nothing ages out.
- The index is maintained on write and is fully rebuildable with one command, so a bug can
  never leave it permanently stale.
- Results show a snippet with the matched term highlighted, so relevance is visible without
  opening the record.
- Purged candidates are removed from the index in the same transaction as the purge.
- Multi-word queries match all terms by default; quoted phrases match exactly.

## Success Criteria
- [ ] With at least sixty candidates indexed, searching a skill that appears in exactly one
      resume body — and in no structured field — returns exactly that candidate.
- [ ] A search by a candidate's name returns them, and a search by their email address returns
      them.
- [ ] A candidate from a closed role with a rejected application is returned by a matching
      query, proving the archive is not filtered by status.
- [ ] Each result shows a snippet containing the query term, highlighted.
- [ ] Filtering by role narrows the results to candidates who applied to that role, and the
      filtered count is less than or equal to the unfiltered count.
- [ ] Rebuilding the index from scratch produces the same result set for the same query.
- [ ] Purging a candidate removes them from the results immediately.
- [ ] The cost ledger gains zero rows across a search.
- [ ] An empty query renders the guidance copy, not an error and not the whole database.
