---
id: migration-plan
schema: migration-plan
watches:
  paths:
    - "adapters/**/*"
  review_after: 30d
---

# Migration Plan

## Scope

- **Mode**: {{MODE_LABEL}}.
- **Source (oracle)**: `{{SOURCE}}`.
- **Target**: `{{TARGET}}`.
- **Live traffic**: Describe whether shadow traffic or offline corpus is used.
- **Moving target**: State whether the oracle still receives feature commits.
- **Side effects**: List external writes or billing calls mocked by adapters.
- **Nondeterminism**: List clocks, seeds, or external calls captured once and replayed.
- **Sensitive data**: Confirm shape-only diffing is sufficient and raw payloads stay excluded.

## Oracle and Correctness

1. **Machine-checked schemas**: `.vanguard/schemas/*.schema.json` enforced by `vanguard check`.
2. **Boundary tests**: language-independent tests exercising both old and new paths.
3. **Behavioral oracle**: `{{SOURCE}}`, including legacy quirks unless listed under Intentional Divergences.

## Pipeline Checkpoints

List ordered stages emitted by both `adapters/old_adapter` and `adapters/new_adapter`:

1. `parse`: normalized input structure.
2. `compute`: core business result.
3. `serialize`: final external output format.

## Success Criteria

- Corpus match rate reaches the agreed threshold (default `>= 0.99`) across representative inputs.
- Zero fingerprints in status `open`, `in_progress`, or `reopened`.
- `vanguard check` exits `0` with human attestation in `.vanguard/vanguard.lock`.

## Intentional Divergences

None approved. Record every human-approved behavioral change here before marking its fingerprint `intentional`.

## Cutover and Rollback

1. Verify `copybara gate --min-rate 0.99` exits `0`.
2. Roll out traffic in stages behind a feature flag inside `{{TARGET}}`.
3. Rollback by reverting the feature flag; retain the oracle for one full release cycle.
