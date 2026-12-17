"use strict";

/**
 * Scaffold a standalone, decoupled Copybara migration workspace
 * from external template files under `assets/templates/` (overridable via `--templates-dir`).
 */

const fs = require("fs");
const path = require("path");
const { saveMemory } = require("./memory");
const { saveBuilds, saveFingerprints } = require("./triage");

const ASSETS_DIR = path.resolve(__dirname, "..", "assets");
const VALID_MODES = ["A", "B", "C"];
const MODE_LABELS = {
  A: "Mode A (language or framework rewrite)",
  B: "Mode B (module extraction to independent repo or package)",
  C: "Mode C (port logic from reference repository)",
};

function renderTemplateFile(templatePath, replacements) {
  if (!fs.existsSync(templatePath)) {
    throw new Error(`Template file not found: ${templatePath}`);
  }
  let content = fs.readFileSync(templatePath, "utf8");
  for (const [key, value] of Object.entries(replacements)) {
    content = content.split(key).join(value);
  }
  return content;
}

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

function resolveTemplate(templatesDir, filename) {
  if (templatesDir) {
    const custom = path.join(templatesDir, filename);
    if (fs.existsSync(custom)) return custom;
  }
  return path.join(ASSETS_DIR, "templates", filename);
}

function initWorkspace({
  workdir = ".",
  target = null,
  source = null,
  mode = "A",
  templatesDir = null,
  force = false,
} = {}) {
  const modeUpper = String(mode).toUpperCase();
  if (!VALID_MODES.includes(modeUpper)) {
    throw new Error(
      `Invalid mode ${JSON.stringify(mode)}; expected one of ${VALID_MODES.join(", ")}`
    );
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
  const templatesOut = path.join(root, "templates");
  const adaptersDir = path.join(root, "adapters");
  const corpusDir = path.join(root, "corpus");

  for (const d of [
    schemasDst,
    designDir,
    playbooksDir,
    stateDir,
    templatesOut,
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

  const tplDst = path.join(templatesOut, "worker-prompt.md");
  fs.copyFileSync(resolveTemplate(templatesDir, "worker-prompt.md"), tplDst);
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

  const replacements = {
    "{{MODE_LABEL}}": MODE_LABELS[modeUpper],
    "{{SOURCE}}": source || "<path-or-commit-of-oracle>",
    "{{TARGET}}": target || "<path-to-target-repo>",
  };

  fs.writeFileSync(
    path.join(designDir, "migration-plan.md"),
    renderTemplateFile(
      resolveTemplate(templatesDir, "migration-plan.md"),
      replacements
    ),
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
    fs.writeFileSync(
      agentsDst,
      renderTemplateFile(resolveTemplate(templatesDir, "AGENTS.md"), replacements),
      "utf8"
    );
    created.push("AGENTS.md");
  }

  fs.writeFileSync(
    path.join(adaptersDir, "README.md"),
    renderTemplateFile(
      resolveTemplate(templatesDir, "adapters-readme.md"),
      replacements
    ),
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
  renderTemplateFile,
  initWorkspace,
};
