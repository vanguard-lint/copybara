---
id: gate
schema: module-contract
watches:
  paths:
    - "src/copybara/gate.py"
  review_after: 60d
---

# gate — Vanguard Cutover Gate and Two-Way Merge Check

Combines `vanguard check` freshness enforcement with Copybara parity thresholds and moving-target merge checks.

## Interface

- `run_vanguard_check(*, workdir, strict=False, vanguard_bin="vanguard") -> dict` — invokes `vanguard check --format json` read-only and returns its parsed envelope and exit bitmask [gate.py:run_vanguard_check].
- `evaluate_gate(*, workdir, fp_ledger_path, build_ledger_path, min_rate=0.99, require_vanguard=True, strict_vanguard=False, allow_unobserved=False, vanguard_bin="vanguard") -> dict` — evaluates vanguard exit bits, active fingerprints, and latest build match rate [gate.py:evaluate_gate].
- `check_two_way_merge(*, source_prefix, target_prefix, base_ref="HEAD~1", head_ref="HEAD", exemption_token="[copybara-exempt:", workdir) -> dict` — verifies that commits touching `source_prefix` either touch `target_prefix` or carry an explicit exemption token [gate.py:check_two_way_merge].

## Invariants

- Fail-closed: any vanguard fatal error (bit 1), stale document (bit 2), dirty worktree (bit 4), failing binding (bit 16), or observed-range change (bit 32) blocks the gate [gate.py:evaluate_gate].
- Any unresolved fingerprint in `ACTIVE_STATUSES` or missing build measurement blocks the gate [gate.py:evaluate_gate].
- `gate` never invokes `vanguard observe` and never writes to `.vanguard/vanguard.lock` [gate.py:run_vanguard_check].

## Side effects

- Spawns read-only `vanguard check` and `git diff`/`git log` child processes [gate.py:run_vanguard_check, gate.py:check_two_way_merge].

## Verification

Covered by `tests/test_gate.py`: blocker aggregation for open fingerprints, low match rate, missing builds, vanguard exit bits, and two-way merge-check pass/fail/exempt paths.
