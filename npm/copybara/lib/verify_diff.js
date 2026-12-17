"use strict";

/**
 * Mechanical diff verifier guarding against worker boundary violations:
 * - Blocks any edit matching `forbidden_paths` (oracle, adapters, corpus, lockfile, policy)
 * - Blocks any edit outside `writable_paths` when `writable_paths` is non-empty
 * - Blocks net reduction in test assertions inside test files
 */

const { spawnSync } = require("child_process");
const path = require("path");
const { readYamlFile } = require("./yaml_io");

const DEFAULT_POLICY_PATH = path.join(
  ".vanguard",
  "docs",
  "state",
  "autopilot-policy.yaml"
);

const ASSERTION_RE =
  /\b(?:assert(?:\.[A-Za-z_]+|\s*\()|expect\s*\(|self\.assert[A-Za-z_]*\s*\(|t\.(?:Error|Errorf|Fatal|Fatalf)\s*\(|assert_eq!|assert_ne!|assert!)/;
const TEST_FILE_RE = /(?:^|\/)(?:tests?|specs?|__tests__)\/|(?:_test\.|\.test\.|\.spec\.)/i;

function normalizePath(p) {
  return String(p).replace(/\\/g, "/").replace(/^\.\//, "");
}

function matchesPrefix(filePath, prefix) {
  const f = normalizePath(filePath);
  const p = normalizePath(prefix);
  if (p.endsWith("/")) return f.startsWith(p);
  return f === p || f.startsWith(p + "/");
}

function loadPolicy(policyPath = DEFAULT_POLICY_PATH) {
  const data = readYamlFile(policyPath);
  if (data.schema !== "autopilot-policy") {
    throw new Error(`Invalid autopilot-policy schema in ${policyPath}`);
  }
  return {
    allow_agent_observe: Boolean(data.allow_agent_observe),
    auto_merge: Boolean(data.auto_merge),
    min_holdout_rate: Number(data.min_holdout_rate ?? 1.0),
    max_attempts_per_fp: Number(data.max_attempts_per_fp ?? 3),
    max_iterations: Number(data.max_iterations ?? 10),
    max_oscillations: Number(data.max_oscillations ?? 2),
    writable_paths: Array.isArray(data.writable_paths) ? data.writable_paths : [],
    forbidden_paths: Array.isArray(data.forbidden_paths) ? data.forbidden_paths : [],
  };
}

function countAssertionDelta(diffText) {
  let currentFile = "";
  let added = 0;
  let removed = 0;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith("+++ b/")) {
      currentFile = normalizePath(line.slice(6));
      continue;
    }
    if (!currentFile || !TEST_FILE_RE.test(currentFile)) continue;
    if (line.startsWith("+") && !line.startsWith("+++")) {
      if (ASSERTION_RE.test(line.slice(1))) added += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      if (ASSERTION_RE.test(line.slice(1))) removed += 1;
    }
  }
  return { added, removed, delta: added - removed };
}

function verifyDiff({
  workdir = ".",
  policyPath = DEFAULT_POLICY_PATH,
  baseRef = "HEAD",
  headRef = null,
} = {}) {
  const policy = loadPolicy(policyPath);
  const rangeArgs = headRef ? [`${baseRef}..${headRef}`] : [baseRef];

  const nameProc = spawnSync("git", ["diff", "--name-only", ...rangeArgs], {
    cwd: String(workdir),
    encoding: "utf8",
    windowsHide: true,
  });
  if (nameProc.status !== 0) {
    throw new Error(`git diff --name-only failed: ${(nameProc.stderr || "").trim()}`);
  }

  const changedFiles = (nameProc.stdout || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map(normalizePath);

  const violations = [];
  for (const file of changedFiles) {
    for (const forbidden of policy.forbidden_paths) {
      if (matchesPrefix(file, forbidden)) {
        violations.push(`forbidden path modified: ${file} (matched ${forbidden})`);
      }
    }
    if (policy.writable_paths.length > 0) {
      const allowed = policy.writable_paths.some((w) => matchesPrefix(file, w));
      if (!allowed) {
        violations.push(`path outside writable_paths: ${file}`);
      }
    }
  }

  const patchProc = spawnSync("git", ["diff", "-U0", ...rangeArgs], {
    cwd: String(workdir),
    encoding: "utf8",
    windowsHide: true,
  });
  if (patchProc.status !== 0) {
    throw new Error(`git diff -U0 failed: ${(patchProc.stderr || "").trim()}`);
  }

  const assertions = countAssertionDelta(patchProc.stdout || "");
  if (assertions.delta < 0) {
    violations.push(
      `test assertions weakened: removed=${assertions.removed}, added=${assertions.added} (delta=${assertions.delta})`
    );
  }

  return {
    assertions,
    changed_files: changedFiles,
    passed: violations.length === 0,
    violations,
  };
}

module.exports = {
  DEFAULT_POLICY_PATH,
  loadPolicy,
  countAssertionDelta,
  verifyDiff,
};
