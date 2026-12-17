#!/usr/bin/env node

// SPDX-License-Identifier: Apache-2.0
// Thin Node launcher for @vanguard-lint/copybara.

"use strict";

const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

function launcherExitCode(result) {
  if (result.signal) {
    return 128 + (os.constants.signals[result.signal] ?? 1);
  }
  return result.status ?? (result.error ? 1 : 0);
}

function resolvePython() {
  const candidates =
    process.platform === "win32"
      ? ["python", "python3", "py"]
      : ["python3", "python"];

  for (const cmd of candidates) {
    const args = cmd === "py" ? ["-3", "--version"] : ["--version"];
    const probe = spawnSync(cmd, args, { encoding: "utf8" });
    if (probe.error || probe.status !== 0) {
      continue;
    }
    const out = `${probe.stdout || ""} ${probe.stderr || ""}`;
    const match = out.match(/Python\s+(\d+)\.(\d+)/i);
    if (match) {
      const major = parseInt(match[1], 10);
      const minor = parseInt(match[2], 10);
      if (major > 3 || (major === 3 && minor >= 10)) {
        return cmd === "py" ? { cmd: "py", prefix: ["-3"] } : { cmd, prefix: [] };
      }
    }
  }
  return null;
}

function resolvePythonPath() {
  const bundled = path.resolve(__dirname, "..", "python");
  if (fs.existsSync(path.join(bundled, "copybara", "__init__.py"))) {
    return bundled;
  }
  const repoSrc = path.resolve(__dirname, "..", "..", "..", "src");
  if (fs.existsSync(path.join(repoSrc, "copybara", "__init__.py"))) {
    return repoSrc;
  }
  return null;
}

function installSignalHandlers(child, platform, signalTarget) {
  const handlers = [];
  function add(signal, handler) {
    handlers.push([signal, handler]);
    signalTarget.on(signal, handler);
  }
  if (platform === "win32") {
    add("SIGINT", () => {});
  } else {
    for (const signal of ["SIGINT", "SIGTERM"]) {
      add(signal, () => child.kill(signal));
    }
  }
  return () => {
    for (const [signal, handler] of handlers) {
      signalTarget.removeListener(signal, handler);
    }
  };
}

module.exports = { launcherExitCode, resolvePython, resolvePythonPath };

if (require.main !== module) {
  return;
}

const py = resolvePython();
if (!py) {
  console.error(
    "[ERROR] Python >= 3.10 is required to run copybara. Install Python 3.10+ and retry."
  );
  process.exit(1);
}

const pyPath = resolvePythonPath();
if (!pyPath) {
  console.error(
    "[ERROR] copybara Python package not found. Reinstall: npm install -g @vanguard-lint/copybara"
  );
  process.exit(1);
}

const existingPyPath = process.env.PYTHONPATH || "";
const mergedPyPath = existingPyPath
  ? `${pyPath}${path.delimiter}${existingPyPath}`
  : pyPath;

const child = spawn(
  py.cmd,
  [...py.prefix, "-m", "copybara", ...process.argv.slice(2)],
  {
    stdio: "inherit",
    env: Object.assign({}, process.env, { PYTHONPATH: mergedPyPath }),
  }
);

const removeSignalHandlers = installSignalHandlers(
  child,
  process.platform,
  process
);

let settled = false;
function settle(result) {
  if (settled) return;
  settled = true;
  removeSignalHandlers();
  process.exitCode = launcherExitCode(result);
}

child.on("error", (err) => {
  console.error(`[ERROR] Failed to start copybara: ${err.message}`);
  settle({ error: err });
});

child.on("close", (code, signal) => {
  settle({ status: code, signal });
});
