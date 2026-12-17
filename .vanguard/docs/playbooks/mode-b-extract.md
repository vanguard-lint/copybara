---
id: mode-b-extract
schema: playbook
watches:
  paths:
    - "npm/copybara/lib/compare.js"
    - "npm/copybara/lib/gate.js"
  review_after: 180d
---

# Playbook B — Module Extraction to Independent Repo or Package

## Mode

Extracting a tightly coupled module from a monorepo or monolith into a standalone package or repository while preserving identical runtime behavior.

## Oracle

The module executed in-place inside the original repository before extraction.

## Primary Risks

- Hidden coupling: shared global state, implicit environment variables, circular imports, and direct database table reads outside the module boundary.
- Configuration drift: defaults inherited from the parent repository vanish once extracted.
- Double change: extracting and rewriting in another language at the same time obscures root causes. Complete extraction and prove parity before starting a rewrite.

## Sequence

1. Map all inbound callers and outbound dependencies of the module; record the narrowed boundary in `migration-plan.md`.
2. Write checkpoint adapters calling the in-place module (old) and the extracted package (new) over identical fixtures.
3. Run `copybara compare` and `copybara triage ingest` until all coupling-induced diffs are fingerprinted.
4. Resolve each fingerprint through the inner loop without altering the module's external contract.
5. Run `copybara gate` to confirm parity before switching callers in the parent repository to the extracted package.

## Exit Criteria

- Extracted package builds and passes tests with zero imports from the parent repository.
- Match rate reaches `1.0` on the boundary corpus with zero open or reopened fingerprints.
- Parent repository callers pass integration tests against the extracted package.
- `vanguard check` exits `0`.
