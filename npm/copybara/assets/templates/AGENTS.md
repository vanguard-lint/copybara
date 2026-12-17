# AGENTS.md

This is a decoupled Copybara migration workspace. Real application code lives outside this directory (see `.vanguard/vanguard.yaml`).

## Commands

- Compare corpus: `copybara compare --old-cmd "<old>" --new-cmd "<new>" --corpus corpus --out .copybara/records.jsonl --build <label>`
- Ingest diffs: `copybara triage ingest .copybara/records.jsonl`
- Inspect status: `copybara triage status`
- Dry-run dispatch: `copybara dispatch --inner-check "<fast-cmd>"`
- Record review decision: `copybara memory add --title "<t>" --decision "<d>" --reason "<r>" --correct "<c>"`
- Run cutover gate: `copybara gate --min-rate 0.99`
- Check spec freshness: `vanguard check --format json`

## Invariants

- Never hand-edit `.vanguard/vanguard.lock`. Never run `vanguard observe` autonomously; obtain explicit human approval before every single invocation and never treat prior approval as standing permission.
- Never write raw corpus payloads into diff records or prompts.
- Never weaken test assertions or hardcode corpus outputs to make a verifier pass.
- Never decide autonomously whether a diff is intentional; escalate to a human reviewer.
