---
id: init-workspace
schema: module-contract
watches:
  paths:
    - "npm/copybara/lib/init_workspace.js"
  review_after: 60d
---

# init-workspace — Decoupled Migration Workspace Scaffolder

Scaffolds a standalone `.vanguard/` store, state ledgers, templates, and adapter layout from bundled package assets so users initialize migrations with `copybara init` without cloning the repository.

## Interface

- `initWorkspace(options)` — creates `.vanguard/` (config, lock, schemas, playbooks, migration plan, empty state ledgers), `templates/worker-prompt.md`, `AGENTS.md`, `adapters/README.md`, `corpus/.gitkeep`, and `.gitignore` [init_workspace.js:initWorkspace].

## Invariants

- Fail closed: refuses to overwrite an existing `.vanguard/` directory unless `force = true` [init_workspace.js:initWorkspace].
- Rejects any migration mode outside `["A", "B", "C"]` [init_workspace.js:initWorkspace].
- Generates valid strict YAML for `.vanguard/vanguard.yaml` supporting single `target.path` or named `targets` (`source` and `target`) [init_workspace.js:renderVanguardYaml].
- Copies all schemas, playbooks, and prompt templates from bundled package assets (`ASSETS_DIR`) with zero network or git access [init_workspace.js:ASSETS_DIR, init_workspace.js:initWorkspace].

## Side effects

- Creates directories and writes scaffold files under `workdir` [init_workspace.js:initWorkspace].

## Verification

Covered by `npm/copybara/test/copybara.test.js`: standalone workspace scaffolding, decoupled `target` configuration, fail-closed refusal when `.vanguard/` exists, and `vanguard check` validation on the scaffolded workspace.
