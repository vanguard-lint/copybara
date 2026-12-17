---
id: compare
schema: module-contract
watches:
  paths:
    - "npm/copybara/lib/compare.js"
  review_after: 60d
---

# compare — Stage-by-Stage Shape Comparator

Executes oracle and target checkpoint adapters over a corpus directory and emits shape-only diff records plus a per-build summary.

## Interface

- `computeFingerprint(step, piece, kind, offset, lenDelta)` — returns the deterministic 16-hex SHA-256 prefix over the shape tuple [compare.js:computeFingerprint].
- `parseCheckpointPayload(rawStdout)` — validates and normalizes adapter JSON into ordered `[step, pieces]` pairs [compare.js:parseCheckpointPayload].
- `comparePayloads(oldSteps, newSteps, { build, inputId })` — returns the first differing stage or piece as a shape-only record, or `null` on exact match [compare.js:comparePayloads].
- `runAdapter(cmd, inputPath, timeoutSec)` — executes one adapter via argv without a shell and maps non-zero exit, timeout, and malformed JSON to numeric error deltas [compare.js:runAdapter].
- `compareCorpus({ oldCmd, newCmd, corpusDir, outRecords, build, timeoutSec })` — iterates over every file in `corpusDir`, writes JSONL diff records, and writes `<outRecords>.summary.json` [compare.js:compareCorpus].

## Invariants

- Diff records never contain raw corpus inputs or adapter output strings; only hashed `input_id`, `step`, `piece`, `kind`, `offset`, `len_delta`, and `fp` are serialized [compare.js:comparePayloads, compare.js:compareCorpus].
- Comparison halts at the first differing step and sorted piece per input so cascading downstream differences do not inflate fingerprint counts [compare.js:comparePayloads].
- An empty or missing corpus directory throws an error rather than reporting a clean match [compare.js:compareCorpus].
- Adapters are always invoked via argv (`spawnSync` without a shell) [compare.js:runAdapter].

## Side effects

- Spawns child processes for `oldCmd` and `newCmd` once per corpus file [compare.js:runAdapter].
- Writes `<outRecords>` and `<outRecords>.summary.json` to disk [compare.js:compareCorpus].

## Verification

Covered by `npm/copybara/test/copybara.test.js`: fingerprint determinism, byte-offset calculation, shape-only payload redaction, empty corpus rejection, and adapter error handling.
