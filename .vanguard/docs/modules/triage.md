---
id: triage
schema: module-contract
watches:
  paths:
    - "src/copybara/triage.py"
    - "src/copybara/yaml_io.py"
  review_after: 60d
---

# triage — Fingerprint Lifecycle and Build Metrics

Ingests shape-only diff records into the vanguard-tracked YAML ledgers (`fingerprints.yaml` and `builds.yaml`) and manages fingerprint status transitions.

## Interface

- `ingest_records(records_path, *, fp_ledger_path, build_ledger_path, summary_path=None, scope_note="") -> dict` — groups diff records by fingerprint, detects new and reopened kinds, and appends a build metric entry [triage.py:ingest_records].
- `mark_fingerprint(fp, status, *, note="", fp_ledger_path) -> dict` — transitions an existing fingerprint to a status in `VALID_STATUSES` [triage.py:mark_fingerprint].
- `summarize_status(fp_ledger_path) -> dict` — returns status counts and all fingerprints in `ACTIVE_STATUSES` [triage.py:summarize_status].
- `report_fingerprint(fp, fp_ledger_path) -> dict` — returns per-build counts and metadata for one fingerprint [triage.py:report_fingerprint].

## Invariants

- A fingerprint previously marked `resolved` automatically transitions to `reopened` if it reappears in a later ingested build [triage.py:ingest_records].
- Ledger entries are sorted deterministically by descending `total_count` then ascending `fp` before writing [triage.py:ingest_records].
- Status transitions reject any value outside `VALID_STATUSES` [triage.py:mark_fingerprint].
- YAML serialization emits strict block YAML without anchors, aliases, or merge keys [yaml_io.py:dump_yaml, yaml_io.py:load_yaml].

## Side effects

- Reads diff JSONL and optional summary JSON from disk [triage.py:ingest_records].
- Writes `.vanguard/docs/state/fingerprints.yaml` and `.vanguard/docs/state/builds.yaml` [triage.py:save_fingerprints, triage.py:save_builds].

## Verification

Covered by `tests/test_triage.py`: new fingerprint detection, per-build accumulation, `resolved` to `reopened` regression detection, invalid status rejection, and YAML round-trip fidelity.
