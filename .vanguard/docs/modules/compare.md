---
id: compare
schema: module-contract
watches:
  paths:
    - "src/copybara/compare.py"
  review_after: 60d
---

# compare — Stage-by-Stage Shape Comparator

Executes oracle and target checkpoint adapters over a corpus directory and emits shape-only diff records plus a per-build summary.

## Interface

- `compute_fingerprint(step, piece, kind, offset, len_delta) -> str` — returns the deterministic 16-hex SHA-256 prefix over the shape tuple [compare.py:compute_fingerprint].
- `parse_checkpoint_payload(raw_stdout) -> list[tuple[str, dict[str, str]]]` — validates and normalizes adapter JSON into ordered `(step, pieces)` pairs [compare.py:parse_checkpoint_payload].
- `compare_payloads(old_steps, new_steps, *, build, input_id) -> DiffRecord | None` — returns the first differing stage or piece as a shape-only record, or `None` on exact match [compare.py:compare_payloads].
- `run_adapter(cmd, input_path, *, timeout_sec=30.0)` — executes one adapter via argv without a shell and maps non-zero exit, timeout, and malformed JSON to numeric error deltas [compare.py:run_adapter].
- `compare_corpus(*, old_cmd, new_cmd, corpus_dir, out_records, build, timeout_sec=30.0) -> dict` — iterates over every file in `corpus_dir`, writes JSONL diff records, and writes `<out_records>.summary.json` [compare.py:compare_corpus].

## Invariants

- Diff records never contain raw corpus inputs or adapter output strings; only hashed `input_id`, `step`, `piece`, `kind`, `offset`, `len_delta`, and `fp` are serialized [compare.py:DiffRecord, compare.py:compare_corpus].
- Comparison halts at the first differing step and sorted piece per input so cascading downstream differences do not inflate fingerprint counts [compare.py:compare_payloads].
- An empty or missing corpus directory raises an error rather than reporting a clean match [compare.py:compare_corpus].
- Adapters are always invoked via argv (`subprocess.run` without `shell=True`) [compare.py:run_adapter].

## Side effects

- Spawns child processes for `old_cmd` and `new_cmd` once per corpus file [compare.py:run_adapter].
- Writes `<out_records>` and `<out_records>.summary.json` to disk [compare.py:compare_corpus].

## Verification

Covered by `tests/test_compare.py`: fingerprint determinism, byte-offset calculation, missing/extra steps and pieces, shape-only payload redaction, empty corpus rejection, and adapter timeout/error handling.
