---
id: init-workspace
schema: module-contract
watches:
  paths:
    - "src/copybara/init_workspace.py"
  review_after: 60d
---

# init-workspace — Decoupled Migration Workspace Scaffolder

Scaffolds a standalone `.vanguard/` store, state ledgers, templates, and adapter layout from bundled package assets so users initialize migrations with `copybara init` without cloning the repository.

## Interface

- `init_workspace(*, workdir, target=None, source=None, mode="A", force=False) -> dict` — creates `.vanguard/` (config, lock, schemas, playbooks, migration plan, empty state ledgers), `templates/worker-prompt.md`, `AGENTS.md`, `adapters/README.md`, `corpus/.gitkeep`, and `.gitignore` [init_workspace.py:init_workspace].

## Invariants

- Fail closed: refuses to overwrite an existing `.vanguard/` directory unless `force=True` [init_workspace.py:init_workspace].
- Rejects any migration mode outside `("A", "B", "C")` [init_workspace.py:init_workspace].
- Generates valid strict YAML for `.vanguard/vanguard.yaml` supporting single `target:` or named `targets:` (`source` and `target`) [init_workspace.py:_render_vanguard_yaml].
- Copies all schemas, playbooks, and prompt templates from bundled package assets (`ASSETS_DIR`) with zero network or git access [init_workspace.py:ASSETS_DIR, init_workspace.py:init_workspace].

## Side effects

- Creates directories and writes scaffold files under `workdir` [init_workspace.py:init_workspace].

## Verification

Covered by `tests/test_init_workspace.py`: standalone workspace scaffolding, decoupled `target`/`source` configuration, fail-closed refusal when `.vanguard/` exists, `--force` overwrite, and `vanguard check` validation on the scaffolded workspace.
