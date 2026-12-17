---
id: triage
schema: module-contract
watches:
  paths:
    - "npm/copybara/lib/triage.js"
    - "npm/copybara/lib/yaml_io.js"
  review_after: 60d
---

# triage — Fingerprint Lifecycle and Build Metrics

Ingests shape-only diff records into the vanguard-tracked YAML ledgers (`fingerprints.yaml` and `builds.yaml`) and manages fingerprint status transitions.

## Interface

- `ingestRecords(recordsPath, options)` — groups diff records by fingerprint, detects new and reopened kinds, and appends a build metric entry [triage.js:ingestRecords].
- `markFingerprint(fp, status, options)` — transitions an existing fingerprint to a status in `VALID_STATUSES` [triage.js:markFingerprint].
- `summarizeStatus(fpLedgerPath)` — returns status counts and all fingerprints in `ACTIVE_STATUSES` [triage.js:summarizeStatus].
- `reportFingerprint(fp, fpLedgerPath)` — returns per-build counts and metadata for one fingerprint [triage.js:reportFingerprint].

## Invariants

- A fingerprint previously marked `resolved` automatically transitions to `reopened` if it reappears in a later ingested build [triage.js:ingestRecords].
- Ledger entries are sorted deterministically by descending `total_count` then ascending `fp` before writing [triage.js:ingestRecords].
- Status transitions reject any value outside `VALID_STATUSES` [triage.js:markFingerprint].
- YAML serialization emits strict block YAML without anchors, aliases, or merge keys [yaml_io.js:dumpYaml, yaml_io.js:loadYaml].

## Side effects

- Reads diff JSONL and optional summary JSON from disk [triage.js:ingestRecords].
- Writes `.vanguard/docs/state/fingerprints.yaml` and `.vanguard/docs/state/builds.yaml` [triage.js:saveFingerprints, triage.js:saveBuilds].

## Verification

Covered by `npm/copybara/test/copybara.test.js`: new fingerprint detection, per-build accumulation, `resolved` to `reopened` regression detection, invalid status rejection, and YAML round-trip fidelity.
