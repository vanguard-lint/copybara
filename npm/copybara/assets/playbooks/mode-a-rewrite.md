---
id: mode-a-rewrite
schema: playbook
watches:
  paths:
    - "npm/copybara/lib/compare.js"
    - "npm/copybara/lib/gate.js"
  review_after: 180d
---

# Playbook A — Language or Framework Rewrite

## Mode

Rewriting an existing service, library, or pipeline from language or framework A to B (for example, Python to Rust or JavaScript to TypeScript) without changing external behavior.

## Oracle

The existing system running in parallel (shadow traffic with single-run replay for nondeterministic calls, or an anonymized input corpus when live traffic is unavailable).

## Primary Risks

- Implicit runtime quirks: JSON key order, floating-point rounding, Unicode normalization, null-vs-missing fields, and error message formats.
- Cross-boundary overhead: partial rewrites that cross FFI or IPC boundaries repeatedly can erase performance gains. Measure one slice before committing to a partial boundary.
- Weakened legacy tests: ported unit tests often mirror old internals rather than real traffic combinations. Audit assertion counts before and after porting.
- Moving target: ongoing feature commits in the source codebase silently create new drift unless guarded by `copybara merge-check`.

## Sequence

1. Complete `.vanguard/docs/design/migration-plan.md` with scope, oracle, checkpoints, and measurable success criteria.
2. Audit existing tests: record assertion counts and move assertions to language-independent boundaries (HTTP, CLI, file I/O).
3. Implement old and new checkpoint adapters under `adapters/` using single-run replay for any nondeterministic call and mocks for side effects.
4. Run `copybara compare` and `copybara triage ingest` to establish the baseline match rate and initial fingerprint set.
5. Run the inner loop (`copybara dispatch` or manual agent work) one fingerprint per task; review every PR at the inner/outer seam.
6. Record every rejected fix or review lesson with `copybara memory add` and promote recurring rules into `AGENTS.md` and CI tests.
7. Enable `copybara merge-check` in CI whenever the source repository still receives feature commits.
8. Run `copybara gate` before staged traffic cutover.

## Exit Criteria

- Match rate meets or exceeds the threshold declared in `migration-plan.md` across representative builds.
- Zero fingerprints remain in `open`, `in_progress`, or `reopened`.
- Every `intentional` or `wontfix` fingerprint has a human-approved entry in `migration-plan.md`.
- `vanguard check` exits `0` with human attestation recorded in `.vanguard/vanguard.lock`.
