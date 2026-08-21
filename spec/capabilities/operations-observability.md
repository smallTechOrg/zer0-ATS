# Capability: Operations and Observability

## What It Does
Makes the unattended system legible: the inbox watcher's status on every screen, a retryable
queue of every failure, the running LLM cost per role and overall, and structured logs plus a
per-candidate decision log — so silence is never mistaken for working and nothing fails
invisibly.

## Inputs
| Input | Type | Source | Required |
|---|---|---|---|
| Ingest run counters and status | records | Ingest service | Yes |
| Failures from any subsystem | records | Every service and integration | Yes |
| Per-call token counts and latency | records | LLM boundary | Yes |
| Configured token prices and daily cap | configuration | Environment | Yes |
| Retry / dismiss / poll-now actions | action | User | No |

## Outputs
| Output | Type | Destination |
|---|---|---|
| Watcher status strip (last poll, emails seen, candidates created, errors) | screen element | Every page |
| Ops page: recent runs, error queue, cost tables, non-applications | screen | Browser |
| Structured JSON log lines with trace ids | log | stdout + log file |
| Per-node decision log entries | records | Candidate dossier |
| Cost ledger rows | records | Database, aggregated per role and overall |
| Daily-cap breach banner | screen element | Every page |

## External Calls
| System | Operation | On Failure |
|---|---|---|
| Any (retry action) | Re-runs the failed unit of work | The retry itself is recorded; attempts increment; the item stays until it succeeds or is explicitly dismissed with a reason |

## Business Rules
- The watcher status is visible on **every** screen and colour-plus-text coded: healthy when
  the last successful run is recent, warning when stale, error when a run failed or is stalled.
- Every failure — email fetch, resume parse, LLM call, persistence, send, or any sync —
  creates a retryable item with an actionable message including the inputs that caused it.
  Nothing fails silently.
- Retries use exponential backoff at the integration boundary; only exhausted retries reach
  the queue.
- **A failure that cannot self-clear is never retried and is never offered a Retry button.**
  A provider spending or quota cap, a missing or revoked credential, and an unauthorised
  outbound sender are standing configuration problems, not congestion: retrying them wastes
  calls, delays the only useful message by the length of the backoff, and does so once per
  queued item. Such an item shows the provider's or the system's actionable message and what
  to change. Congestion-style failures are retried as normal.
- **Google access status is a first-class Ops surface**: which mailbox is being watched,
  whether impersonation works, the scope in force, and whether the outbound sender address is
  authorised — as statuses and addresses only, never any part of a credential. Unconfigured
  is shown as a visible amber state with the command to run, never as an apparently healthy
  system that silently does nothing.
- Token counts are exact and authoritative; the dollar figure is an estimate computed from
  configured prices and is labelled approximate.
- Cost is reported **per role and overall**, and per node, so an expensive step is visible.
- Breaching the daily cost cap pauses new pipeline work, raises a banner naming the cap
  variable, and queues the remaining messages — it neither spends on nor stops silently.
- Every log line carries a timestamp, level, event, and trace id; LLM and integration calls
  additionally carry the fields listed in the architecture conventions.
- Secrets are logged by presence only. Candidate personal data beyond an identifier is not
  logged at info level.
- Observability is wired from Phase 1 and never deferred.

## Success Criteria
- [ ] After one poll, the watcher strip shows a last-poll time within the last minute and the
      run's exact counters, and the same numbers appear on the Ops page.
- [ ] The end-to-end Phase 1 run emits structured JSON log lines containing `trace_id`,
      `node`, `tier`, `model`, `input_tokens`, `output_tokens`, `cost_usd`, and `duration_ms`
      for each LLM call — asserted by reading the log file in the test.
- [ ] A forced resume-parse failure creates a retryable item naming the file and the cause;
      clicking Retry after fixing the input resolves it and the item leaves the open list.
- [ ] The Ops cost table's overall total equals the sum of the ledger rows, and the per-role
      totals sum to the overall total.
- [ ] Setting the daily cap below the run's cost pauses processing, shows the banner naming
      the cap variable, and leaves the unprocessed messages queued rather than lost.
- [ ] Stopping the app mid-run leaves the run visible as stalled on the next start, not
      silently absent.
- [ ] No log line in the Phase 1 run contains an API key, an access or refresh token, any
      part of a service-account private key, or a raw `.env` value.
- [ ] The credential-verification commands print only booleans, counts, and operator-supplied
      addresses/ids — asserted by scanning their full output for credential-shaped strings.
- [ ] With Google unconfigured, the app still starts and serves, and Ops shows the amber
      "not configured" state with the command to run — it does not appear healthy and idle.
- [ ] A simulated cap-style provider rejection produces **exactly one** provider call (no
      retries), a non-retryable item carrying the provider's message, and no Retry control.
