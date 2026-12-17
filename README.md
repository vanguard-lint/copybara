<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="resources/readme-header-dark.svg?v=4">
    <img src="resources/readme-header-light.svg?v=4" alt="copybara — verification-first migration harness" width="480">
  </picture>
</p>

<p align="center">Writing migrated code is no longer the bottleneck. Proving behavioral parity is.</p>

<p align="center">
  <a href="#quickstart"><strong>QUICKSTART</strong></a>
  ·
  <a href=".vanguard/docs/design/copybara.md">DESIGN</a>
  ·
  <a href=".vanguard/docs/playbooks/mode-a-rewrite.md">PLAYBOOKS</a>
  ·
  <a href="examples/invoice-parser/README.md"><strong>EXAMPLE</strong></a>
</p>

<br>

Copybara is a verification-first migration harness inspired by Anthropic's [Migrating our Messages API to Rust](https://www.anthropic.com/research/migrating-api-to-rust). Source code and repository files form the harness; [vanguard-spec](https://github.com/vanguard-lint/vanguard-spec) manages the migration plan, module contracts, state schemas, staleness detection, and human attestation lock.

Use it for three migration modes: rewriting a service or library across languages or frameworks (Mode A), extracting a module into an independent package or repository (Mode B), or porting logic from a reference repository (Mode C).

## Principles

- **Source code and files are the harness** — zero external databases; every state transition writes deterministic files under `.vanguard/docs/state/`.
- **Verification before generation** — define the oracle, pipeline checkpoints, and corpus before bulk porting begins.
- **Shape-only diffing** — diff records store only stage, piece, kind, first differing byte offset, length delta, and a 16-hex SHA-256 fingerprint; raw payloads never enter logs or agent prompts.
- **Three nested loops** — inner loop (seconds, local sandbox), outer loop (hours or days, broad corpus or replayed traffic), and memory loop (human review decisions promoted into `AGENTS.md` and CI).
- **Vanguard-managed truth** — schemas, staleness checks, and commit-anchored human attestations (`vanguard observe`) fail closed.
- **Human at the seam** — agents iterate inside the sandbox; humans review PRs, approve intentional divergences, and sign off cutover.

## Install

### npm (recommended)

```sh
npm install -g @vanguard-lint/copybara @vanguard-lint/vanguard-spec
```

Pure Node.js (`>= 18`), zero external dependencies — no Python or Go runtime required.

### From source

```sh
npm install -g ./npm/copybara
```

### Skill for coding agents

The repository includes an agent skill at [skills/copybara/SKILL.md](skills/copybara/SKILL.md) and operative repository rules in [AGENTS.md](AGENTS.md).

## Quickstart

Keep your production repository clean: run Copybara in a **decoupled migration workspace** pointing at your real codebase. Five commands drive the contract: `init` scaffolds, `compare` measures, `triage` groups, `dispatch` assigns, and `gate` decides.

**1. Initialize a decoupled migration workspace**

```sh
mkdir my-migration && cd my-migration
copybara init --target ../path-to-real-repo --mode A
```

`init` scaffolds `.vanguard/` (config pointing at `--target`, lock, all 7 schemas, playbooks, `migration-plan.md`, and empty state ledgers), `templates/worker-prompt.md`, `AGENTS.md`, `adapters/`, and `corpus/` with zero files added to the target repository.

**2. Compare oracle vs target per checkpoint**

```sh
copybara compare \
  --old-cmd "node examples/invoice-parser/adapters/old_adapter.js" \
  --new-cmd "node examples/invoice-parser/adapters/new_adapter.js" \
  --corpus examples/invoice-parser/corpus \
  --out .copybara/records.jsonl \
  --build build-001
```

Each adapter prints `{"steps":[{"name":"...","pieces":{...}}]}` to stdout. `compare` halts at the first differing stage per input and writes shape-only records to `.copybara/records.jsonl` plus a `.summary.json`.

**3. Triage into vanguard-tracked state ledgers**

```sh
copybara triage ingest .copybara/records.jsonl
copybara triage status
copybara triage rate
```

`ingest` updates `.vanguard/docs/state/fingerprints.yaml` and `.vanguard/docs/state/builds.yaml`, reporting only new or reopened fingerprints (exit `2` when new or reopened bug kinds appear; exit `0` otherwise).

**4. Dispatch inner-loop workers and record review memory**

```sh
copybara dispatch --inner-check "<fast-compare-cmd>"
copybara memory add \
  --title "Use ROUND_HALF_UP for tax" \
  --decision "Rejected banker's rounding" \
  --reason "Oracle uses Decimal ROUND_HALF_UP" \
  --correct "Quantize with ROUND_HALF_UP" \
  --fp <fingerprint>
```

`dispatch` runs in dry-run mode by default, writing assembled prompts to `.copybara/agent-logs/`. Pass `--execute --runner "claude -p"` (or any stdin-reading agent command) to run workers.

**5. Gate cutover with vanguard**

```sh
copybara gate --min-rate 1.0
vanguard check --format json
```

`gate` fails closed (exit `2`) if `vanguard check` reports fatal errors or stale specs, if any fingerprint remains `open`, `in_progress`, or `reopened`, or if the latest build match rate falls below `--min-rate`.

## Command reference

| Command | Role |
|---|---|
| `copybara init` | Scaffold a decoupled migration workspace (`.vanguard/`, schemas, playbooks, templates) pointing at `--target`. |
| `copybara compare` | Run oracle and target checkpoint adapters; emit shape-only JSONL diffs. |
| `copybara triage ingest` | Group diffs by fingerprint and append build metrics to `.vanguard/docs/state/`. |
| `copybara triage status` | List fingerprint counts by status and all active fingerprints. |
| `copybara triage mark` | Transition a fingerprint to `open`, `in_progress`, `resolved`, `intentional`, `wontfix`, or `reopened`. |
| `copybara triage report` | Show per-build occurrence counts for one fingerprint. |
| `copybara triage rate` | Print match-rate history and scope-change notes across builds. |
| `copybara dispatch` | Assemble prompts from vanguard docs and memory; dry-run or invoke `--runner`. |
| `copybara memory add` | Append a human review decision to `.vanguard/docs/state/memory.yaml`. |
| `copybara memory search` | Query review memory by fingerprint or keyword. |
| `copybara memory rules` | Render memory entries as Markdown bullets for `AGENTS.md`. |
| `copybara gate` | Enforce `vanguard check`, zero active fingerprints, and `--min-rate`. |
| `copybara merge-check` | Fail CI when moving-target source files change without a target mirror or exemption. |
| `copybara verify-diff` | Enforce `autopilot-policy.yaml` path boundaries and test assertion integrity. |
| `copybara autopilot` | Run policy-guarded autonomous loop with hidden holdout and circuit breakers. |

Exit codes are deterministic across all commands: `0` clean pass, `1` execution or configuration error, `2` parity diff, new/reopened fingerprint, or blocked gate.

## Learn more

- [Design specification](.vanguard/docs/design/copybara.md) — architecture, checkpoint wire format, fingerprint formula, state schemas, and exit codes.
- [Permissions matrix](.vanguard/docs/design/permissions.md) — hand-edited vs CLI-only write ownership across `.vanguard/`.
- [Migration plan contract](.vanguard/docs/design/migration-plan.md) — vanguard-validated plan structure (`migration-plan.schema.json`).
- [Playbooks](.vanguard/docs/playbooks/mode-a-rewrite.md) — Mode A rewrite, [Mode B extract](.vanguard/docs/playbooks/mode-b-extract.md), and [Mode C port](.vanguard/docs/playbooks/mode-c-port.md).
- [Module contracts](.vanguard/docs/modules/compare.md) — symbol-cited contracts for `compare`, `triage`, `dispatch`, `memory`, and `gate`.
- [Contributing](CONTRIBUTING.md) and [security policy](SECURITY.md).

## License

[Apache 2.0](LICENSE)
