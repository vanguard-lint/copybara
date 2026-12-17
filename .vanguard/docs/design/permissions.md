---
id: permissions
schema: document
watches:
  paths:
    - "npm/copybara/lib/verify_diff.js"
    - "npm/copybara/lib/triage.js"
    - "npm/copybara/lib/autopilot.js"
    - ".vanguard/docs/state/autopilot-policy.yaml"
  review_after: 90d
---

# File Ownership and Write Permissions

Defines which files under `.vanguard/` and the repository are hand-edited and which files are written exclusively through CLI commands.

## Write Rules

- **CLI-only files**: neither humans nor agents may edit these files by hand; all mutations go through the designated command.
- **Human-only policy**: only a human reviewer may edit `.vanguard/docs/state/autopilot-policy.yaml`; autonomous workers are blocked by `copybara verify-diff`.
- **Human-only status transitions**: only `actor=human` may run `copybara triage mark` with status `intentional` or `wontfix`; `actor=agent` is rejected by the CLI.
- **Explicit per-run attestation approval**: never hand-edit `.vanguard/vanguard.lock` and never run `vanguard observe` autonomously. An agent may invoke `vanguard observe <doc-id>` only with explicit human approval for that exact run; it must ask again before every subsequent invocation and never assume prior approval carries over.

## Store File Matrix

| Path | Write method | Authorized writer |
|---|---|---|
| `.vanguard/vanguard.yaml` | Hand-edited | Human |
| `.vanguard/schemas/*.schema.json` | Hand-edited | Human |
| `.vanguard/docs/design/*.md` | Hand-edited | Human or PR-reviewed agent |
| `.vanguard/docs/modules/*.md` | Hand-edited | Human or PR-reviewed agent |
| `.vanguard/docs/playbooks/*.md` | Hand-edited | Human or PR-reviewed agent |
| `.vanguard/docs/community/*.md` | Hand-edited | Human |
| `.vanguard/docs/state/autopilot-policy.yaml` | Hand-edited | Human only |
| `.vanguard/vanguard.lock` | CLI only (`vanguard init`, `vanguard observe`) | Human, or agent with per-run human approval |
| `.vanguard/docs/state/fingerprints.yaml` | CLI only (`copybara triage`) | CLI |
| `.vanguard/docs/state/builds.yaml` | CLI only (`copybara triage ingest`) | CLI |
| `.vanguard/docs/state/memory.yaml` | CLI only (`copybara memory add`) | CLI (human-approved lessons) |
| `.vanguard/docs/state/autopilot-log.yaml` | CLI only (`copybara autopilot`) | CLI |

## Mechanical Enforcement

1. `copybara verify-diff` inspects `git diff` against `.vanguard/docs/state/autopilot-policy.yaml` and exits `2` on any edit matching `forbidden_paths`, any edit outside `writable_paths`, or any net reduction in test assertions.
2. `copybara triage mark --actor agent` fails closed (exit `1`) on `intentional` or `wontfix`.
3. `vanguard check` fails closed (exit bit `1`) on schema, citation, or YAML syntax violations across all `.vanguard/docs/` files.
