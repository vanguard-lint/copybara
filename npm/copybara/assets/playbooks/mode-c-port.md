---
id: mode-c-port
schema: playbook
watches:
  paths:
    - "npm/copybara/lib/compare.js"
    - "npm/copybara/lib/gate.js"
  review_after: 180d
---

# Playbook C — Porting Logic from a Reference Repository

## Mode

Porting an algorithm, protocol handler, or module from an external reference repository into the target repository under local conventions.

## Oracle

The reference repository implementation executed against a shared input corpus.

## Primary Risks

- Convention mismatch: error types, logging formats, and naming conventions in the reference repo conflict with the target repo.
- Transitive dependency bloat: pulling helpers from the reference repo drags in unwanted dependencies.
- License incompatibility: copying or translating code without checking license compatibility violates legal obligations.

## Sequence

1. Verify license compatibility and record the exact reference commit SHA in `migration-plan.md`.
2. Define checkpoints at algorithm boundaries rather than internal helper functions so target conventions remain clean.
3. Build adapters for the reference commit (old) and the target implementation (new).
4. Run `copybara compare`, `copybara triage ingest`, and the inner/memory loops until behavioral parity is reached.
5. Document any convention-driven output difference in `migration-plan.md` under Intentional Divergences and mark the fingerprint `intentional`.

## Exit Criteria

- Reference commit SHA and license decision are recorded in `migration-plan.md`.
- Zero `open` or `reopened` fingerprints remain.
- Target implementation introduces no unapproved dependencies.
- `vanguard check` exits `0`.
