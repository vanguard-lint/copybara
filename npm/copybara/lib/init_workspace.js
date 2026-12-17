"use strict";

/**
 * Scaffold a standalone, decoupled Copybara migration workspace.
 */

const fs = require("fs");
const path = require("path");
const { saveMemory } = require("./memory");
const { saveBuilds, saveFingerprints } = require("./triage");

const ASSETS_DIR = path.resolve(__dirname, "..", "assets");
const VALID_MODES = ["A", "B", "C"];

function renderVanguardYaml(target, source) {
  const lines = [
    "# vanguard store — copybara decoupled migration workspace",
    "version: 1",
    "discovery:",
    "  include:",
    '    - "**/*.md"',
    '    - "**/*.yaml"',
  ];
  if (target && source) {
    lines.push(
      "targets:",
      `  source: ${JSON.stringify(source)}`,
      `  target: ${JSON.stringify(target)}`
    );
  } else if (target) {
    lines.push("target:", `  path: ${JSON.stringify(target)}`);
  }
  return lines.join("\n") + "\n";
}

function renderMigrationPlan({ mode, target, source }) {
  const modeLabels = {
    A: "Mode A (language or framework rewrite)",
    B: "Mode B (module extraction to independent repo or package)",
    C: "Mode C (port logic from reference repository)",
  };
  const srcVal = source || "<path-or-commit-of-oracle>";
  const tgtVal = target || "<path-to-target-repo>";
  return `---
id: migration-plan
schema: migration-plan
watches:
  paths:
    - "adapters/**/*"
  review_after: 30d
---

# Migration Plan

## Scope

- **Mode**: ${modeLabels[mode]}.
- **Source (oracle)**: \`${srcVal}\`.
- **Target**: \`${tgtVal}\`.
- **Live traffic**: Describe whether shadow traffic or offline corpus is used.
- **Moving target**: State whether the oracle still receives feature commits.
- **Side effects**: List external writes or billing calls mocked by adapters.
- **Nondeterminism**: List clocks, seeds, or external calls captured once and replayed.
- **Sensitive data**: Confirm shape-only diffing is sufficient and raw payloads stay excluded.

## Oracle and Correctness

1. **Machine-checked schemas**: \`.vanguard/schemas/*.schema.json\` enforced by \`vanguard check\`.
2. **Boundary tests**: language-independent tests exercising both old and new paths.
3. **Behavioral oracle**: \`${srcVal}\`, including legacy quirks unless listed under Intentional Divergences.

## Pipeline Checkpoints

List ordered stages emitted by both \`adapters/old_adapter\` and \`adapters/new_adapter\`:

1. \`parse\`: normalized input structure.
2. \`compute\`: core business result.
3. \`serialize\`: final external output format.

## Success Criteria

- Corpus match rate reaches the agreed threshold (default \`>= 0.99\`) across representative inputs.
- Zero fingerprints in status \`open\`, \`in_progress\`, or \`reopened\`.
- \`vanguard check\` exits \`0\` with human attestation in \`.vanguard/vanguard.lock\`.

## Intentional Divergences

None approved. Record every human-approved behavioral change here before marking its fingerprint \`intentional\`.

## Cutover and Rollback

1. Verify \`copybara gate --min-rate 0.99\` exits \`0\`.
2. Roll out traffic in stages behind a feature flag inside \`${tgtVal}\`.
3. Rollback by reverting the feature flag; retain the oracle for one full release cycle.
`;
}

function renderWorkspaceAgents() {
  return `# AGENTS.md

This is a decoupled Copybara migration workspace. Real application code lives outside this directory (see \`.vanguard/vanguard.yaml\`).

## Commands

- Compare corpus: \`copybara compare --old-cmd "<old>" --new-cmd "<new>" --corpus corpus --out .copybara/records.jsonl --build <label>\`
- Ingest diffs: \`copybara triage ingest .copybara/records.jsonl\`
- Inspect status: \`copybara triage status\`
- Dry-run dispatch: \`copybara dispatch --inner-check "<fast-cmd>"\`
- Record review decision: \`copybara memory add --title "<t>" --decision "<d>" --reason "<r>" --correct "<c>"\`
- Run cutover gate: \`copybara gate --min-rate 0.99\`
- Check spec freshness: \`vanguard check --format json\`

## Invariants

- Never edit \`.vanguard/vanguard.lock\` or run \`vanguard observe\`; attestation is human-only.
- Never write raw corpus payloads into diff records or prompts.
- Never weaken test assertions or hardcode corpus outputs to make a verifier pass.
- Never decide autonomously whether a diff is intentional; escalate to a human reviewer.
`;
}

function renderAdaptersReadme(target, source) {
  return `# Checkpoint Adapters

Place your oracle and target adapter scripts here (any language).

- Oracle source: \`${source || "<set --source or edit migration-plan.md>"}\`
- Target project: \`${target || "<set --target or edit vanguard.yaml>"}\`

## Wire Contract

Each adapter accepts one input file path as \`argv[1]\` and prints a single UTF-8 JSON object to stdout:

\`\`\`json
{
  "steps": [
    {
      "name": "parse",
      "pieces": {
        "normalized": "..."
      }
    }
  ]
}
\`\`\`

Rules:

- Execute nondeterministic calls once and replay the result to the target adapter.
- Mock or isolate side effects (DB writes, billing, emails).
- Return exit code \`0\` on valid checkpoint output; non-zero exits are recorded as \`adapter_error\`.
`;
}

function initWorkspace({
  workdir = ".",
  target = null,
  source = null,
  mode = "A",
  force = false,
} = {}) {
  const modeUpper = String(mode).toUpperCase();
  if (!VALID_MODES.includes(modeUpper)) {
    throw new Error(`Invalid mode ${JSON.stringify(mode)}; expected one of ${VALID_MODES.join(", ")}`);
  }

  const root = path.resolve(workdir);
  const vanguardDir = path.join(root, ".vanguard");
  if (fs.existsSync(vanguardDir) && !force) {
    throw new Error(
      `${vanguardDir} already exists (pass --force to overwrite scaffold files)`
    );
  }

  const created = [];
  const relPosix = (p) => path.relative(root, p).split(path.sep).join("/");

  const schemasDst = path.join(vanguardDir, "schemas");
  const docsDir = path.join(vanguardDir, "docs");
  const designDir = path.join(docsDir, "design");
  const playbooksDir = path.join(docsDir, "playbooks");
  const stateDir = path.join(docsDir, "state");
  const templatesDir = path.join(root, "templates");
  const adaptersDir = path.join(root, "adapters");
  const corpusDir = path.join(root, "corpus");

  for (const d of [
    schemasDst,
    designDir,
    playbooksDir,
    stateDir,
    templatesDir,
    adaptersDir,
    corpusDir,
  ]) {
    fs.mkdirSync(d, { recursive: true });
  }

  const schemasSrc = path.join(ASSETS_DIR, "schemas");
  for (const name of fs.readdirSync(schemasSrc).sort()) {
    if (!name.endsWith(".schema.json")) continue;
    const dst = path.join(schemasDst, name);
    fs.copyFileSync(path.join(schemasSrc, name), dst);
    created.push(relPosix(dst));
  }

  const playbooksSrc = path.join(ASSETS_DIR, "playbooks");
  for (const name of fs.readdirSync(playbooksSrc).sort()) {
    if (!name.endsWith(".md")) continue;
    const dst = path.join(playbooksDir, name);
    fs.copyFileSync(path.join(playbooksSrc, name), dst);
    created.push(relPosix(dst));
  }

  const tplDst = path.join(templatesDir, "worker-prompt.md");
  fs.copyFileSync(path.join(ASSETS_DIR, "templates", "worker-prompt.md"), tplDst);
  created.push(relPosix(tplDst));

  fs.writeFileSync(
    path.join(vanguardDir, "vanguard.yaml"),
    renderVanguardYaml(target, source),
    "utf8"
  );
  created.push(".vanguard/vanguard.yaml");

  const vlock = path.join(vanguardDir, "vanguard.lock");
  if (!fs.existsSync(vlock) || force) {
    fs.writeFileSync(vlock, '{\n  "version": 1,\n  "docs": {}\n}\n', "utf8");
    created.push(".vanguard/vanguard.lock");
  }

  fs.writeFileSync(
    path.join(designDir, "migration-plan.md"),
    renderMigrationPlan({ mode: modeUpper, target, source }),
    "utf8"
  );
  created.push(".vanguard/docs/design/migration-plan.md");

  saveFingerprints(
    {
      id: "fingerprints",
      schema: "fingerprint-ledger",
      schema_version: 1,
      fingerprints: [],
    },
    path.join(stateDir, "fingerprints.yaml")
  );
  saveBuilds(
    {
      id: "builds",
      schema: "build-metrics",
      schema_version: 1,
      builds: [],
    },
    path.join(stateDir, "builds.yaml")
  );
  saveMemory(
    {
      id: "memory",
      schema: "memory-ledger",
      schema_version: 1,
      entries: [],
    },
    path.join(stateDir, "memory.yaml")
  );
  created.push(
    ".vanguard/docs/state/fingerprints.yaml",
    ".vanguard/docs/state/builds.yaml",
    ".vanguard/docs/state/memory.yaml"
  );

  const agentsDst = path.join(root, "AGENTS.md");
  if (!fs.existsSync(agentsDst) || force) {
    fs.writeFileSync(agentsDst, renderWorkspaceAgents(), "utf8");
    created.push("AGENTS.md");
  }

  fs.writeFileSync(
    path.join(adaptersDir, "README.md"),
    renderAdaptersReadme(target, source),
    "utf8"
  );
  created.push("adapters/README.md");

  fs.writeFileSync(path.join(corpusDir, ".gitkeep"), "", "utf8");
  created.push("corpus/.gitkeep");

  const gitignore = path.join(root, ".gitignore");
  if (!fs.existsSync(gitignore) || force) {
    fs.writeFileSync(gitignore, ".copybara/\nnode_modules/\n", "utf8");
    created.push(".gitignore");
  }

  return {
    created_files: created.sort(),
    mode: modeUpper,
    source: source || null,
    target: target || null,
    workdir: root,
  };
}

module.exports = {
  ASSETS_DIR,
  VALID_MODES,
  initWorkspace,
};
