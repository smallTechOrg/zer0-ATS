# Capability: Triage Queue and Candidate Dossier

## What It Does
Gives the recruiter the two surfaces the daily work happens on: a ranked, filterable,
multi-selectable queue of applicants, and a single-page candidate deep dive showing the raw
email, the original resume file, the extracted fields, per-criterion scores with reasons, risk
flags, named unknowns, and the full decision log — with every extraction sitting beside the
source it came from.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Queue filters (role, stage, needs-attention, sort) | selection | User | No (sensible defaults) |
| Candidate or application identifier | id | User navigation | Yes (dossier) |
| Field correction | text | User | No |
| Role assignment for an unmatched application | selection | User | No |
| Manually pasted resume text | text | User | No |
| Reopen / dismiss-flag / merge actions | action | User | No |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Ranked queue page (best-first) | screen | Browser |
| Candidate dossier page | screen | Browser |
| Original resume file stream | file | Browser (inline + download) |
| Field corrections and role assignments | records | Database + decision log |
| Multi-selection state for batch actions | client state | Queue action bar (buttons real from Phase 2) |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| *(none)* | Reads persisted state only; corrections may resume the pipeline, which owns its own failure handling | — |

## Business Rules
- The queue is ranked **best-first by total score** by default, with newest-first available.
- Auto-rejected applications are **greyed, not hidden**, with their reason inline, and a
  filter brings them forward. Nothing is ever deleted or concealed.
- Needs-attention applications are filterable as their own view and state **exactly** what
  could not be determined, each with the inline control that resolves it.
- The dossier shows the raw source (email body, extracted resume text, original file)
  **alongside** the extraction; clicking any evidence chip highlights the exact cited span.
- Unverified evidence quotes are badged as unverified and do not highlight.
- The decision log shows every AI decision and every stage change with actor, timestamp, and
  reasoning — including cache hits, guardrail violations, and human corrections.
- One candidate page covers **all** of that person's applications, as tabs — the memory
  requirement made visible.
- Every fact appears exactly once per screen.
- Multi-select works in Phase 1; the batch action buttons are visibly disabled and labelled
  as arriving in Phase 2, so a stub is never mistaken for a bug.
- Every view designs its empty, loading, error, and populated states.

## Success Criteria
- [ ] With ten scored applications, the queue lists them in strictly descending total score
      and the top row matches the highest stored total.
- [ ] Filtering to needs-attention-only returns exactly the applications with a non-empty
      unknowns list, and each row shows the specific unknown.
- [ ] The auto-rejected filter reveals auto-rejected rows with their reason text; the default
      view greys rather than removes them.
- [ ] On the dossier, clicking an evidence chip for a skill highlights that skill's quoted
      span in the resume-text panel.
- [ ] The original resume downloads and its bytes hash to the stored SHA-256.
- [ ] A candidate with applications to two roles shows both as tabs on one page, each with its
      own stage and score.
- [ ] Correcting an extracted email address persists it, clears the matching unknown, and adds
      a human-correction entry to the decision log with actor and timestamp.
- [ ] Assigning a role to an unmatched application clears the role unknown and produces
      criterion scores for that role without re-extracting the resume.
- [ ] The Phase-2 batch buttons render disabled with their phase label, and the headless
      browser smoke asserts that label text.
- [ ] An empty queue renders its guidance copy and the poll action, not a blank panel.
