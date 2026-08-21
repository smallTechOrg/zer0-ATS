# Capability: Candidate One-Pager Export

## What It Does
Produces a clean, printable single-page summary of a candidate — profile, criterion scores
with justifications, risk flags, panel feedback, decision — that can be printed or saved as a
PDF and shared with someone who does not have access to the tool.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Application identifier | id | User navigation | Yes |
| Include-feedback toggle | choice | User | No (default include) |
| Include-evidence-quotes toggle | choice | User | No (default include) |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Print-optimised one-page document | screen / print | Browser, then PDF via the print dialog |
| Header identifying candidate, role, date generated, and total score | text | The document |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| *(none)* | Renders persisted state; no LLM call, no server-side PDF engine | — |

## Business Rules
- The export is a **print stylesheet**, not a generated binary — the browser's own print
  dialog produces the PDF, so no additional runtime dependency is required.
- Navigation, action buttons, and app chrome are hidden in the printed output.
- The document must be legible standalone: it names the role, the criteria, and what the score
  means, because the reader may not know the tool.
- It contains **no** hiring recommendation, and it labels AI-produced scores as such,
  distinctly from human panel feedback.
- Where the evidence toggle is on, each criterion's justification is accompanied by its quoted
  evidence.
- A generation timestamp and the criteria version are printed, so a stale printout is
  identifiable.
- No content is truncated silently: if it exceeds one page, it flows to a second page with a
  page number rather than being cut.

## Success Criteria
- [ ] The one-pager route for a scored candidate renders their name, role title, total score,
      and every criterion with its score and justification.
- [ ] The print stylesheet hides the left navigation, the watcher strip, and every button —
      asserted by checking the print-media rules apply to those elements.
- [ ] Turning off the feedback toggle removes the panel-feedback section and nothing else.
- [ ] The document shows the generation timestamp and the criteria version.
- [ ] The document contains no recommendation vocabulary.
- [ ] A candidate with no decision and no feedback still renders a complete document with
      those sections showing their empty-state copy.
- [ ] The cost ledger gains zero rows across an export.
