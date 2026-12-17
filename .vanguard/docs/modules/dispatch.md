---
id: dispatch
schema: module-contract
watches:
  paths:
    - "npm/copybara/lib/dispatch.js"
  review_after: 60d
---

# dispatch — Inner-Loop Agent Dispatcher

Assembles self-contained prompts from vanguard-tracked specs and memory ledgers, then dispatches one active fingerprint per worker job.

## Interface

- `buildWorkerPrompt(fpEntry, options)` — renders the prompt template with fingerprint shape metadata, matching memory entries, migration plan, and agent rules [dispatch.js:buildWorkerPrompt].
- `dispatchFingerprints(options)` — selects up to `limit` active fingerprints and runs or dry-runs each worker [dispatch.js:dispatchFingerprints].

## Invariants

- Dry-run is the default mode (`dryRun = true`); no runner process executes unless the caller explicitly enables execution [dispatch.js:dispatchFingerprints].
- Every job writes its rendered prompt to `<logDir>/<fp>.prompt.md` before any runner invocation [dispatch.js:runOneJob].
- Runner processes receive the prompt on stdin via argv without invoking a shell [dispatch.js:runOneJob].
- Dispatch returns results sorted deterministically by `fp` [dispatch.js:dispatchFingerprints].

## Side effects

- Writes prompt and output logs under `.copybara/agent-logs/` [dispatch.js:runOneJob].
- When `dryRun = false`, spawns `--runner` child processes in `workdir` [dispatch.js:runOneJob].

## Verification

Covered by `npm/copybara/test/copybara.test.js`: prompt substitution, memory injection, dry-run log creation, and execution against a deterministic stub runner.
