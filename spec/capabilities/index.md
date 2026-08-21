# Capabilities

One file per capability. Phase assignment and slices: `../roadmap.md`.

| # | Capability | Phase | One line |
|---|---|---|---|
| 1 | [role-definition](role-definition.md) | 1 | Human-authored roles and the criteria every applicant is scored against |
| 2 | [inbox-ingestion](inbox-ingestion.md) | 1 | Poll mail sent to the hiring address (scoped inside a member's mailbox), classify each email, store it and its attachments, link duplicates |
| 3 | [candidate-profiling](candidate-profiling.md) | 1 | Extract an evidence-linked structured profile (with risk flags) from resume + cover letter |
| 4 | [criteria-scoring](criteria-scoring.md) | 1 | Score the profile against the role's criteria — score + one-line justification each; auto-reject on hard mismatch |
| 5 | [triage-and-dossier](triage-and-dossier.md) | 1 | The ranked queue and the one-page candidate deep dive with raw source beside every extraction |
| 6 | [operations-observability](operations-observability.md) | 1 | Watcher status, retryable error queue, LLM cost ledger, structured logs, decision log |
| 7 | [batch-actions-and-outbound](batch-actions-and-outbound.md) | 2 | Multi-select + one click that *is* the approval; idempotent in-thread sends from the team's hiring address |
| 8 | [screening-form](screening-form.md) | 2 | Send the existing Google screening form and pull the responses back onto the record |
| 9 | [interview-scheduling](interview-scheduling.md) | 2 | Send a Calendly link; sync bookings back into `interview_scheduled` with the slot |
| 10 | [rejection-drafts](rejection-drafts.md) | 2 | Polite, role-appropriate rejection drafts the human edits and approves before sending |
| 11 | [sheet-mirror](sheet-mirror.md) | 2 | One-way mirror of the candidate table into a Google Sheet |
| 12 | [stalled-view](stalled-view.md) | 2 | Surface who is stuck and on what — flagged, never chased |
| 13 | [panel-feedback](panel-feedback.md) | 3 | Collect interview feedback via Google Form into source-agnostic records |
| 14 | [candidate-comparison](candidate-comparison.md) | 3 | Shortlisted candidates side by side on the role's criteria |
| 15 | [debrief-and-calibration](debrief-and-calibration.md) | 3 | All panel feedback on one page plus finalists calibrated against each other |
| 16 | [pipeline-analytics](pipeline-analytics.md) | 3 | Funnel counts, time-in-stage, drop-off per role |
| 17 | [one-pager-export](one-pager-export.md) | 3 | Printable/PDF candidate one-pager to share outside the tool |
| 18 | [hiring-decision](hiring-decision.md) | 3 | Record the decision with reasoning and actor into the audit trail |
| 19 | [talent-pool-search](talent-pool-search.md) | 4 | Full-text search across every candidate ever, to resurface someone for a new role |
| 20 | [daily-digest](daily-digest.md) | 4 | A daily email: new applicants, who needs review, what is stuck or failing |
| 21 | [in-app-panel-feedback](in-app-panel-feedback.md) | 4 | A second, in-app source producing identical feedback records |
| 22 | [data-deletion](data-deletion.md) | 4 | Purge a candidate, their files, and all derived AI data in one action |
