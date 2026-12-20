"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

function installHooks({ workdir = ".", hooksPath = ".githooks" } = {}) {
  const absDir = path.resolve(String(workdir), hooksPath);
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw new Error(`Hooks directory not found: ${hooksPath} (expected versioned hooks dir inside repo)`);
  }
  const hooks = fs
    .readdirSync(absDir, { withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();
  if (hooks.length === 0) {
    throw new Error(`Hooks directory contains no hook scripts: ${hooksPath}`);
  }

  const proc = spawnSync("git", ["config", "core.hooksPath", hooksPath], {
    cwd: String(workdir),
    encoding: "utf8",
    windowsHide: true,
  });
  if (proc.status !== 0) {
    throw new Error(`git config core.hooksPath failed: ${(proc.stderr || "").trim()}`);
  }

  return {
    ok: true,
    hooks_path: hooksPath,
    hooks,
  };
}

module.exports = { installHooks };
