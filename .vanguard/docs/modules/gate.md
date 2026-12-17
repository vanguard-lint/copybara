---
id: gate
schema: module-contract
watches:
  paths:
    - "npm/copybara/lib/gate.js"
  review_after: 60d
---

# gate — Vanguard Cutover Gate and Two-Way Merge Check

Combines `vanguard check` freshness enforcement with Copybara parity thresholds and moving-target merge checks.

## Interface

- `runVanguardCheck(options)` — invokes `vanguard check --format json` read-only and returns its parsed envelope and exit bitmask [gate.js:runVanguardCheck].
- `evaluateGate(options)` — evaluates vanguard exit bits, active fingerprints, and latest build match rate [gate.js:evaluateGate].
- `checkTwoWayMerge(options)` — verifies that commits touching `sourcePrefix` either touch `targetPrefix` or carry an explicit exemption token [gate.js:checkTwoWayMerge].

## Invariants

- Fail-closed: any vanguard fatal error (bit 1), stale document (bit 2), dirty worktree (bit 4), failing binding (bit 16), or observed-range change (bit 32) blocks the gate [gate.js:evaluateGate].
- Any unresolved fingerprint in `ACTIVE_STATUSES` or missing build measurement blocks the gate [gate.js:evaluateGate].
- `gate` never invokes `vanguard observe` and never writes to `.vanguard/vanguard.lock` [gate.js:runVanguardCheck].

## Side effects

- Spawns read-only `vanguard check` and `git diff`/`git log` child processes [gate.js:runVanguardCheck, gate.js:checkTwoWayMerge].

## Verification

Covered by `npm/copybara/test/copybara.test.js`: blocker aggregation for open fingerprints, low match rate, missing builds, and two-way merge-check pass/fail/exempt paths.
