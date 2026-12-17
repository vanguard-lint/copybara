---
id: copybara
schema: document
watches:
  paths:
    - "npm/copybara/lib/**/*.js"
    - "npm/copybara/bin/copybara.js"
    - ".vanguard/schemas/*.schema.json"
  review_after: 90d
bindings:
  - copybara-tests
---

# Copybara — Normative Design Specification

Copybara is a verification-first migration harness. Source code and repository files form the harness; `vanguard-spec` manages document schemas, staleness detection, and human attestation.

The design originates from Anthropic's *Migrating our Messages API to Rust* (November 2026): writing migrated code is no longer the bottleneck; proving behavioral parity against the existing system is.

## Glossary

- **Oracle**: the authoritative reference used to define expected behavior (existing production service, legacy module, or reference repository).
- **Checkpoint**: one named stage in a pipeline whose intermediate output is captured for comparison.
- **Piece**: one named string or byte payload emitted inside a checkpoint (for example, `normalized_json`, `stderr`, or `status_code`).
- **Shape-only diff record**: a diff entry storing only step name, piece name, diff kind, first differing byte offset, and length delta — never raw input or output bytes.
- **Fingerprint**: a 16-hex-character SHA-256 prefix computed deterministically from `(step, piece, kind, offset, len_delta)`.
- **Inner loop**: fast local sandbox loop (seconds) where an agent reproduces one fingerprint, edits the target implementation, and runs `inner-check`.
- **Outer loop**: slower verification loop (hours or days) over broad corpus or replayed production traffic, tracked per build in `.vanguard/docs/state/builds.yaml`.
- **Memory loop**: promotion of human review decisions from `.vanguard/docs/state/memory.yaml` into `AGENTS.md`, automated tests, and lint or CI checks.
- **Attestation**: a recorded `vanguard observe <doc-id>` committed to `.vanguard/vanguard.lock` by a human reviewer.

## Architecture and Role Split

Each actor owns a disjoint responsibility.

1. **Human reviewer** owns correctness definitions, oracle selection, intentional-divergence approval, PR review at the inner/outer seam, rule promotion, and `vanguard observe` attestation.
2. **Copybara CLI** (`npm/copybara/lib/`) owns deterministic execution: running checkpoint adapters, computing shape-only diffs and fingerprints, triaging new or reopened bug kinds, assembling agent prompts, recording review memory, and evaluating cutover gates.
3. **Vanguard engine** (`vanguard` CLI) owns store configuration (`.vanguard/vanguard.yaml`), schema validation (`.vanguard/schemas/`), staleness detection (`vanguard check`), and commit-anchored human attestation (`.vanguard/vanguard.lock`).
4. **Coding agent** (dispatched via stdin runner or invoked directly) owns hypothesis formation, synthetic reproducer authoring, target-code fixes, regression tests, and PR preparation.

## Six Invariants

1. **Verification before generation**: the operator must define the oracle, pipeline checkpoints, and corpus before bulk porting begins.
2. **Source code and files are the harness**: every migration state transition writes to version-controlled files under `.vanguard/docs/state/` or `.copybara/`; no external database or hidden daemon holds authoritative state.
3. **Shape-only diffing**: `copybara compare` never writes raw corpus payloads or adapter output values into diff records, preventing sensitive data leakage into agent prompts or logs.
4. **Single-run replay for nondeterminism**: adapters execute nondeterministic calls (LLMs, clocks, random seeds, external APIs) once and replay the captured response to the target implementation; comparing two independent nondeterministic runs is forbidden.
5. **Fail-closed orchestration**: `copybara gate` invokes `vanguard check --format json` and fails closed on structure errors, stale watched specs, unresolved open or reopened fingerprints, or sub-threshold match rates.
6. **Human-only attestation**: no Copybara command or agent may run `vanguard observe` or hand-edit `.vanguard/vanguard.lock`.

## Checkpoint Adapter Wire Contract

Each adapter is an executable command invoked as `<adapter-cmd> <input-path>` with a configurable timeout (default `30s`).

- **Exit 0**: stdout must be a single UTF-8 JSON object matching:

```json
{
  "steps": [
    {
      "name": "parse",
      "pieces": {
        "normalized": "{\"total\":100}",
        "error": ""
      }
    }
  ]
}
```

- **Non-zero exit, timeout, or invalid JSON**: `copybara compare` records a shape-only `adapter_error` diff record for step `__adapter__`, piece `old` or `new`, with `offset = -1` and `len_delta = exit_code` (or `-999` on timeout, `-998` on invalid JSON). The run continues to remaining corpus files and returns exit code `2` when any diff or adapter error occurs.
- **Empty corpus**: if the corpus directory contains zero files, `copybara compare` exits `1` with an explicit error; an empty run never counts as a pass.

## Fingerprint Algorithm

Given the first differing `(step, piece)` pair between old and new outputs:

1. Missing step in new yields `kind = missing_step`, `offset = -1`, `len_delta = -len(old_pieces)`.
2. Extra step in new yields `kind = extra_step`, `offset = -1`, `len_delta = len(new_pieces)`.
3. Missing piece in new yields `kind = missing_piece`, `offset = -1`, `len_delta = -len(old_bytes)`.
4. Extra piece in new yields `kind = extra_piece`, `offset = -1`, `len_delta = len(new_bytes)`.
5. Differing UTF-8 byte sequences yield `kind = content_diff`, `offset = index of first differing byte`, `len_delta = len(new_bytes) - len(old_bytes)`.
6. Fingerprint equals `sha256(f"{step}|{piece}|{kind}|{offset}|{len_delta}".encode("utf-8")).hexdigest()[:16]`.

Comparison stops at the first differing step per input so downstream cascading differences do not inflate fingerprint counts.

## Vanguard-Managed State Documents

All durable migration state lives as vanguard-tracked YAML documents under `.vanguard/docs/state/`:

- `fingerprints.yaml` (schema `fingerprint-ledger`): all seen fingerprints, their lifecycle status (`open`, `in_progress`, `resolved`, `intentional`, `wontfix`, `reopened`), first/last build labels, and per-build occurrence counts.
- `builds.yaml` (schema `build-metrics`): ordered list of build parity measurements (`total_inputs`, `matched_inputs`, `match_rate`, `new_fingerprints`, `reopened_fingerprints`, optional `scope_note`).
- `memory.yaml` (schema `memory-ledger`): append-only human review decisions (`MEM-0001`, ...), linked fingerprints, tags, and promoted rule locations.

Transient artifacts (raw `records.jsonl`, summary JSON, agent dispatch prompts and stdout logs) live under `.copybara/` and are excluded from git via `.gitignore`.

## Exit Code Contract

| Command | Exit 0 | Exit 1 | Exit 2 |
|---|---|---|---|
| `compare` | 100% corpus match | Config, I/O, or empty corpus error | One or more diffs or adapter errors |
| `triage ingest` | No new or reopened fingerprints | Invalid input or state error | New or reopened fingerprints found |
| `dispatch` | All selected jobs succeeded or dry-run complete | Invalid arguments or missing template | One or more runner processes failed |
| `memory` | Operation succeeded | Invalid arguments or corrupt ledger | Not used |
| `gate` | All checks green and cutover criteria met | Execution error or missing vanguard CLI | Gate blocked (stale spec, open fp, or rate below threshold) |
| `merge-check` | No unmirrored source changes | Git or argument error | Source changed without target mirror or exemption |
| `verify-diff` | Diff satisfies policy paths and assertions | Git or policy error | Forbidden path, out-of-scope edit, or weakened assertions |
| `autopilot` | Clean pass or dry-run dispatched | Config or I/O error | Holdout fail, diff violation, oscillation, or max iterations |

See `.vanguard/docs/design/permissions.md` for the complete hand-edited vs CLI-only write matrix across `.vanguard/`.

## Guardrails Against Cheap Parity

Verifiers reward matching output, not sound implementations. The following rules are mandatory for every agent and human reviewer:

1. Never weaken, delete, or skip an existing test assertion to make a migration pass.
2. Never hardcode corpus outputs, lookup tables, or special-case branches for specific test inputs.
3. Never treat unit test pass rate as proof of behavioral parity; measure parity against the oracle corpus.
4. Never change language/runtime and system architecture in the same migration step; prove parity after each step separately.
5. Never delete the oracle implementation until the target has remained stable across at least one full release cycle with rollback verified.
