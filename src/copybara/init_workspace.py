"""Scaffold a standalone, decoupled Copybara migration workspace."""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

from .memory import save_memory
from .triage import save_builds, save_fingerprints

ASSETS_DIR = Path(__file__).resolve().parent / "assets"
VALID_MODES = ("A", "B", "C")


def _render_vanguard_yaml(target: str | None, source: str | None) -> str:
    lines = [
        "# vanguard store — copybara decoupled migration workspace",
        "version: 1",
        "discovery:",
        "  include:",
        '    - "**/*.md"',
        '    - "**/*.yaml"',
    ]
    if target and source:
        lines.extend(
            [
                "targets:",
                f"  source: {json.dumps(source)}",
                f"  target: {json.dumps(target)}",
            ]
        )
    elif target:
        lines.extend(["target:", f"  path: {json.dumps(target)}"])
    return "\n".join(lines) + "\n"


def _render_migration_plan(
    *, mode: str, target: str | None, source: str | None
) -> str:
    mode_labels = {
        "A": "Mode A (language or framework rewrite)",
        "B": "Mode B (module extraction to independent repo or package)",
        "C": "Mode C (port logic from reference repository)",
    }
    src_val = source or "<path-or-commit-of-oracle>"
    tgt_val = target or "<path-to-target-repo>"
    return f"""---
id: migration-plan
schema: migration-plan
watches:
  paths:
    - "adapters/**/*"
  review_after: 30d
---

# Migration Plan

## Scope

- **Mode**: {mode_labels[mode]}.
- **Source (oracle)**: `{src_val}`.
- **Target**: `{tgt_val}`.
- **Live traffic**: Describe whether shadow traffic or offline corpus is used.
- **Moving target**: State whether the oracle still receives feature commits.
- **Side effects**: List external writes or billing calls mocked by adapters.
- **Nondeterminism**: List clocks, seeds, or external calls captured once and replayed.
- **Sensitive data**: Confirm shape-only diffing is sufficient and raw payloads stay excluded.

## Oracle and Correctness

1. **Machine-checked schemas**: `.vanguard/schemas/*.schema.json` enforced by `vanguard check`.
2. **Boundary tests**: language-independent tests exercising both old and new paths.
3. **Behavioral oracle**: `{src_val}`, including legacy quirks unless listed under Intentional Divergences.

## Pipeline Checkpoints

List ordered stages emitted by both `adapters/old_adapter` and `adapters/new_adapter`:

1. `parse`: normalized input structure.
2. `compute`: core business result.
3. `serialize`: final external output format.

## Success Criteria

- Corpus match rate reaches the agreed threshold (default `>= 0.99`) across representative inputs.
- Zero fingerprints in status `open`, `in_progress`, or `reopened`.
- `vanguard check` exits `0` with human attestation in `.vanguard/vanguard.lock`.

## Intentional Divergences

None approved. Record every human-approved behavioral change here before marking its fingerprint `intentional`.

## Cutover and Rollback

1. Verify `copybara gate --min-rate 0.99` exits `0`.
2. Roll out traffic in stages behind a feature flag inside `{tgt_val}`.
3. Rollback by reverting the feature flag; retain the oracle for one full release cycle.
"""


def _render_workspace_agents() -> str:
    return """# AGENTS.md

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

- Never edit `.vanguard/vanguard.lock` or run `vanguard observe`; attestation is human-only.
- Never write raw corpus payloads into diff records or prompts.
- Never weaken test assertions or hardcode corpus outputs to make a verifier pass.
- Never decide autonomously whether a diff is intentional; escalate to a human reviewer.
"""


def _render_adapters_readme(target: str | None, source: str | None) -> str:
    return f"""# Checkpoint Adapters

Place your oracle and target adapter scripts here (any language).

- Oracle source: `{source or "<set --source or edit migration-plan.md>"}`
- Target project: `{target or "<set --target or edit vanguard.yaml>"}`

## Wire Contract

Each adapter accepts one input file path as `argv[1]` and prints a single UTF-8 JSON object to stdout:

```json
{{
  "steps": [
    {{
      "name": "parse",
      "pieces": {{
        "normalized": "..."
      }}
    }}
  ]
}}
```

Rules:

- Execute nondeterministic calls once and replay the result to the target adapter.
- Mock or isolate side effects (DB writes, billing, emails).
- Return exit code `0` on valid checkpoint output; non-zero exits are recorded as `adapter_error`.
"""


def init_workspace(
    *,
    workdir: Path = Path("."),
    target: str | None = None,
    source: str | None = None,
    mode: str = "A",
    force: bool = False,
) -> dict[str, Any]:
    """Scaffold a decoupled Copybara + vanguard workspace without requiring git clone."""
    mode_upper = mode.upper()
    if mode_upper not in VALID_MODES:
        raise ValueError(f"Invalid mode {mode!r}; expected one of {VALID_MODES}")

    vanguard_dir = workdir / ".vanguard"
    if vanguard_dir.exists() and not force:
        raise FileExistsError(
            f"{vanguard_dir} already exists (pass --force to overwrite scaffold files)"
        )

    created: list[str] = []

    schemas_dst = vanguard_dir / "schemas"
    docs_dir = vanguard_dir / "docs"
    design_dir = docs_dir / "design"
    playbooks_dir = docs_dir / "playbooks"
    state_dir = docs_dir / "state"
    templates_dir = workdir / "templates"
    adapters_dir = workdir / "adapters"
    corpus_dir = workdir / "corpus"

    for d in (
        schemas_dst,
        design_dir,
        playbooks_dir,
        state_dir,
        templates_dir,
        adapters_dir,
        corpus_dir,
    ):
        d.mkdir(parents=True, exist_ok=True)

    # Copy bundled schemas
    for schema_src in sorted((ASSETS_DIR / "schemas").glob("*.schema.json")):
        dst = schemas_dst / schema_src.name
        shutil.copy2(schema_src, dst)
        created.append(str(dst.relative_to(workdir).as_posix()))

    # Copy bundled playbooks (rewriting watches to workspace-local adapters)
    for pb_src in sorted((ASSETS_DIR / "playbooks").glob("*.md")):
        dst = playbooks_dir / pb_src.name
        shutil.copy2(pb_src, dst)
        created.append(str(dst.relative_to(workdir).as_posix()))

    # Copy worker prompt template
    tpl_dst = templates_dir / "worker-prompt.md"
    shutil.copy2(ASSETS_DIR / "templates" / "worker-prompt.md", tpl_dst)
    created.append(str(tpl_dst.relative_to(workdir).as_posix()))

    # Write vanguard.yaml and initial empty vanguard.lock
    vyaml = vanguard_dir / "vanguard.yaml"
    vyaml.write_text(_render_vanguard_yaml(target, source), encoding="utf-8")
    created.append(".vanguard/vanguard.yaml")

    vlock = vanguard_dir / "vanguard.lock"
    if not vlock.exists() or force:
        vlock.write_text('{\n  "version": 1,\n  "docs": {}\n}\n', encoding="utf-8")
        created.append(".vanguard/vanguard.lock")

    # Write migration-plan.md
    plan_dst = design_dir / "migration-plan.md"
    plan_dst.write_text(
        _render_migration_plan(mode=mode_upper, target=target, source=source),
        encoding="utf-8",
    )
    created.append(".vanguard/docs/design/migration-plan.md")

    # Initialize empty vanguard-tracked state ledgers
    fp_path = state_dir / "fingerprints.yaml"
    b_path = state_dir / "builds.yaml"
    m_path = state_dir / "memory.yaml"
    save_fingerprints(
        {
            "id": "fingerprints",
            "schema": "fingerprint-ledger",
            "schema_version": 1,
            "fingerprints": [],
        },
        fp_path,
    )
    save_builds(
        {
            "id": "builds",
            "schema": "build-metrics",
            "schema_version": 1,
            "builds": [],
        },
        b_path,
    )
    save_memory(
        {
            "id": "memory",
            "schema": "memory-ledger",
            "schema_version": 1,
            "entries": [],
        },
        m_path,
    )
    created.extend(
        [
            ".vanguard/docs/state/fingerprints.yaml",
            ".vanguard/docs/state/builds.yaml",
            ".vanguard/docs/state/memory.yaml",
        ]
    )

    # Write AGENTS.md, adapters/README.md, corpus/.gitkeep, .gitignore
    agents_dst = workdir / "AGENTS.md"
    if not agents_dst.exists() or force:
        agents_dst.write_text(_render_workspace_agents(), encoding="utf-8")
        created.append("AGENTS.md")

    adapters_readme = adapters_dir / "README.md"
    adapters_readme.write_text(
        _render_adapters_readme(target, source), encoding="utf-8"
    )
    created.append("adapters/README.md")

    gitkeep = corpus_dir / ".gitkeep"
    gitkeep.write_text("", encoding="utf-8")
    created.append("corpus/.gitkeep")

    gitignore = workdir / ".gitignore"
    if not gitignore.exists() or force:
        gitignore.write_text(".copybara/\n__pycache__/\n*.pyc\n", encoding="utf-8")
        created.append(".gitignore")

    return {
        "workdir": str(workdir.resolve()),
        "mode": mode_upper,
        "target": target,
        "source": source,
        "created_files": sorted(created),
    }
