# AGENTS.md

Copybara is a verification-first migration harness where repository files are the harness and `vanguard-spec` manages specs, schemas, staleness, and human attestation.

Normative design: `.vanguard/docs/design/copybara.md`. File write permissions: `.vanguard/docs/design/permissions.md`.

## Commands

- Run tests: `node --test npm/copybara/test/copybara.test.js`
- Init workspace: `copybara init --dir <workspace> --target <real-repo> --mode A`
- Compare corpus: `copybara compare --old-cmd "<old>" --new-cmd "<new>" --corpus <dir> --out .copybara/records.jsonl --build <label>`
- Triage diffs: `copybara triage ingest .copybara/records.jsonl`
- Inspect status: `copybara triage status`
- Dry-run agent dispatch: `copybara dispatch --inner-check "<cmd>"`
- Record review lesson: `copybara memory add --title "<t>" --decision "<d>" --reason "<r>" --correct "<c>"`
- Verify diff guard: `copybara verify-diff`
- Run autopilot loop: `copybara autopilot --old-cmd "<old>" --new-cmd "<new>" --corpus <dir> --holdout-corpus <dir>`
- Run cutover gate: `copybara gate --min-rate 0.99`
- Check spec freshness: `vanguard check --format json`

## Invariants

- Never hand-edit `.vanguard/vanguard.lock`, `.vanguard/docs/state/fingerprints.yaml`, `builds.yaml`, `memory.yaml`, or `autopilot-log.yaml`; use the designated CLI commands only (see `.vanguard/docs/design/permissions.md`).
- Never edit `.vanguard/docs/state/autopilot-policy.yaml` as an agent; policy changes are human-only.
- Never run `vanguard observe` autonomously. An agent may run `vanguard observe <doc-id>` only after obtaining explicit human approval for that specific invocation; ask again before every run and never treat prior approval as standing permission.
- Never write raw corpus inputs or adapter outputs into diff records, logs, or prompts; diff records are shape-only.
- Never weaken, delete, or bypass existing test assertions to turn a check green.
- Never hardcode corpus outputs or input-specific branches to satisfy a verifier.
- Never change language/runtime and system architecture in one unverified step; prove parity after each step.
- Never decide autonomously whether a diff is a bug or an intentional divergence; escalate to a human reviewer.

## Working Rules

- Spec first: update `.vanguard/docs/design/copybara.md` or the relevant `.vanguard/docs/modules/<name>.md` contract before changing code.
- Before editing a watched module, run `vanguard check --path <dir> --format json`. If a watched document is stale, stop and ask the human reviewer to complete the review-and-observe loop first.
- Every rejected PR or human review correction triggers the memory loop: record the decision with `copybara memory add`, scan the codebase for sibling occurrences, and add a permanent test or rule.
- Before declaring a task done, run `node --test npm/copybara/test/copybara.test.js` and `vanguard check --format json`, and report exact exit codes.

## Boundaries

- Ask first: adding external npm dependencies (the core harness uses Node.js 18+ built-ins only), changing the checkpoint JSON wire format, or changing the fingerprint hash formula.
- Never commit `.copybara/` transient artifacts, secrets, or unanonymized production data.
