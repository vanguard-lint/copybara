---
id: autopilot
schema: module-contract
watches:
  paths:
    - "npm/copybara/lib/autopilot.js"
  review_after: 60d
---

# autopilot — Policy-Guarded Autonomous Migration Loop

Coordinates public comparison, triage, bounded dispatch, diff verification, hidden holdout verification, circuit breakers, and append-only audit logging.

## Interface

- `loadAutopilotLog(logPath)` — loads `.vanguard/docs/state/autopilot-log.yaml` or initializes an empty `autopilot-log` document [autopilot.js:loadAutopilotLog].
- `appendAutopilotRun(entry, logPath)` — appends a sequential `RUN-XXXX` audit entry to `autopilot-log.yaml` [autopilot.js:appendAutopilotRun].
- `runAutopilot(options)` — runs bounded autonomous iterations governed by `autopilot-policy.yaml`, holdout verification, and circuit breakers [autopilot.js:runAutopilot].

## Invariants

- Exceeding `max_attempts_per_fp` transitions the fingerprint to `needs_human` and halts dispatch [autopilot.js:runAutopilot].
- Reopening a fingerprint `max_oscillations` times triggers `BLOCKED_OSCILLATION` and marks it `needs_human` [autopilot.js:runAutopilot].
- Passing the public corpus never clears the loop if a configured holdout corpus falls below `min_holdout_rate` (`BLOCKED_HOLDOUT`) [autopilot.js:runAutopilot].
- `observe_eligible` becomes `true` only when both `policy.allow_agent_observe` and explicit `--allow-agent-observe` are set and holdout parity passes [autopilot.js:runAutopilot].

## Side effects

- Runs checkpoint adapters, dispatches workers, and appends run records to `.vanguard/docs/state/autopilot-log.yaml` [autopilot.js:runAutopilot, autopilot.js:appendAutopilotRun].

## Verification

Covered by `npm/copybara/test/copybara.test.js`: holdout reward-hacking block, `max_attempts_per_fp` circuit breaker to `needs_human`, `observe_eligible` gating, and append-only `RUN-XXXX` audit logging.
