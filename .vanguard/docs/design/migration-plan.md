---
id: migration-plan
schema: migration-plan
watches:
  paths:
    - "examples/invoice-parser/**/*.py"
  review_after: 30d
---

# Migration Plan — Invoice Parser (Reference Example)

This document demonstrates the vanguard-bound migration plan contract (`schema: migration-plan`). Replace the values below when starting a new migration.

## Scope

- **Mode**: Mode A (implementation rewrite with identical external contract).
- **Source (oracle)**: `examples/invoice-parser/old_impl.py`.
- **Target**: `examples/invoice-parser/new_impl.py`.
- **Live traffic**: No; offline deterministic corpus in `examples/invoice-parser/corpus/`.
- **Moving target**: No; source is frozen for this reference example.
- **Side effects**: None (pure file-in, JSON-out computation).
- **Nondeterminism**: None.
- **Sensitive data**: None in the example corpus; production runs still enforce shape-only diff records.

## Oracle and Correctness

Correctness is defined by three sources combined:

1. **Machine-checked schemas**: `.vanguard/schemas/*.schema.json` enforced by `vanguard check`.
2. **Independent boundary tests**: `tests/test_end_to_end.py` running against both adapters.
3. **Behavioral oracle**: `examples/invoice-parser/old_impl.py`, including legacy formatting and rounding quirks unless explicitly approved under Intentional Divergences.

## Pipeline Checkpoints

Each adapter emits three ordered checkpoints per invoice input:

1. `parse`: emits piece `items` (canonical JSON list of normalized line items).
2. `calculate`: emits piece `totals` (subtotal, tax, and grand total in minor units).
3. `render`: emits piece `summary` (formatted single-line receipt summary).

## Success Criteria

- Corpus match rate reaches `1.0` (`100%`) across all inputs in `examples/invoice-parser/corpus/`.
- Zero fingerprints in status `open`, `in_progress`, or `reopened`.
- `vanguard check` reports zero structure errors and zero stale documents.
- `python -m unittest discover -s tests` exits `0`.

## Intentional Divergences

None approved. Every difference between `old_impl.py` and `new_impl.py` is treated as a defect until a human reviewer records an explicit decision here and marks the fingerprint `intentional`.

## Cutover and Rollback

1. Verify `copybara gate --min-rate 1.0` exits `0`.
2. Switch callers from `old_impl.py` to `new_impl.py` behind a configuration flag.
3. Rollback by reverting the configuration flag to `old_impl.py`; retain `old_impl.py` for one full release cycle after cutover.
