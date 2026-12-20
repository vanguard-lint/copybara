"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const SKILL_SRC = path.join(REPO_ROOT, "skills", "copybara", "SKILL.md");
const BUNDLED_DIR = path.join(REPO_ROOT, "npm", "copybara", "bundled");
const INDEX_PATH = path.join(REPO_ROOT, ".well-known", "agent-skills", "index.json");
const RAW_BASE = "https://raw.githubusercontent.com/vanguard-lint/copybara/main";

const text = fs.readFileSync(SKILL_SRC, "utf8").replace(/\r\n/g, "\n");
fs.writeFileSync(SKILL_SRC, text, "utf8");

fs.mkdirSync(BUNDLED_DIR, { recursive: true });
fs.writeFileSync(path.join(BUNDLED_DIR, "SKILL.md"), text, "utf8");

const digest = `sha256:${crypto.createHash("sha256").update(text, "utf8").digest("hex")}`;
const index = {
  $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
  repository: "https://github.com/vanguard-lint/copybara",
  migratedTo: null,
  skills: [
    {
      name: "copybara",
      type: "skill-md",
      description:
        "Verification-first migration harness orchestrated by vanguard-spec (compare, triage, dispatch, memory, gate, autopilot).",
      url: `${RAW_BASE}/skills/copybara/SKILL.md`,
      digest,
    },
  ],
};

fs.mkdirSync(path.dirname(INDEX_PATH), { recursive: true });
fs.writeFileSync(INDEX_PATH, JSON.stringify(index, null, 2) + "\n", "utf8");
process.stdout.write(JSON.stringify({ ok: true, digest, index: INDEX_PATH }) + "\n");
