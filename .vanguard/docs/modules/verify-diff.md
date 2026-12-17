---
id: verify-diff
schema: module-contract
watches:
  paths:
    - "npm/copybara/lib/verify_diff.js"
  review_after: 60d
---

# verify-diff — Mechanical Policy and Assertion Guard

Validates git diffs produced by autonomous workers against the human-owned `autopilot-policy.yaml` before any patch is accepted.

## Interface

- `loadPolicy(policyPath)` — loads and validates `.vanguard/docs/state/autopilot-policy.yaml` [verify_diff.js:loadPolicy].
- `countAssertionDelta(diffText)` — counts added and removed assertion lines across test files in unified diff output [verify_diff.js:countAssertionDelta].
- `verifyDiff(options)` — checks changed paths against `forbidden_paths` and `writable_paths` and rejects net assertion reductions [verify_diff.js:verifyDiff].

## Invariants

- Fail closed: any edit matching `forbidden_paths` or outside non-empty `writable_paths` produces a violation and `passed = false` [verify_diff.js:verifyDiff].
- Any net decrease in test assertions (`delta < 0`) inside test files produces a violation [verify_diff.js:verifyDiff, verify_diff.js:countAssertionDelta].
- Rejects policy files whose `schema` is not `autopilot-policy` [verify_diff.js:loadPolicy].

## Side effects

- Reads `autopilot-policy.yaml` and spawns read-only `git diff` child processes [verify_diff.js:loadPolicy, verify_diff.js:verifyDiff].

## Verification

Covered by `npm/copybara/test/copybara.test.js`: forbidden path rejection, out-of-scope path rejection, weakened test assertion detection, and clean target edit pass.
