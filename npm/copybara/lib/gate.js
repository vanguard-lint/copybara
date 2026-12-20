"use strict";

/**
 * Vanguard-coupled orchestration gate and two-way moving-target merge check.
 */

const { spawnSync } = require("child_process");
const {
  ACTIVE_STATUSES,
  DEFAULT_BUILD_LEDGER,
  DEFAULT_FP_LEDGER,
  loadBuilds,
  loadFingerprints,
} = require("./triage");

function runVanguardCheck({
  workdir = ".",
  strict = false,
  vanguardBin = "vanguard",
} = {}) {
  const args = ["check", "--format", "json"];
  if (strict) args.push("--strict");

  const proc = spawnSync(vanguardBin, args, {
    cwd: String(workdir),
    encoding: "utf8",
    timeout: 120000,
    shell: process.platform === "win32",
    windowsHide: true,
  });

  if (proc.error && proc.error.code === "ENOENT") {
    throw new Error(`vanguard CLI not found: ${vanguardBin}`);
  }
  if (proc.error) {
    throw new Error(`vanguard check failed to execute: ${proc.error.message}`);
  }

  let payload;
  try {
    payload = JSON.parse(proc.stdout);
  } catch (_) {
    throw new Error(
      `vanguard check did not return valid JSON (rc=${proc.status}): ${(proc.stderr || "").trim()}`
    );
  }

  return {
    returncode: proc.status ?? 0,
    exit_bits: Number(payload.exit_bits ?? proc.status ?? 0),
    documents: payload.documents || [],
    raw: payload,
  };
}

function evaluateGate({
  workdir = ".",
  fpLedgerPath = DEFAULT_FP_LEDGER,
  buildLedgerPath = DEFAULT_BUILD_LEDGER,
  minRate = 0.99,
  requireVanguard = true,
  strictVanguard = false,
  allowUnobserved = false,
  vanguardBin = "vanguard",
} = {}) {
  const blockers = [];
  let vanguardResult = null;

  if (requireVanguard) {
    vanguardResult = runVanguardCheck({
      workdir,
      strict: strictVanguard,
      vanguardBin,
    });
    const bits = vanguardResult.exit_bits;
    if (bits & 1) {
      blockers.push("vanguard reported fatal structure or config error (bit 1)");
    }
    if (bits & 2) {
      blockers.push("vanguard reported stale watched document(s) (bit 2)");
    }
    if (bits & 4) {
      blockers.push("vanguard reported dirty worktree (bit 4)");
    }
    if (bits & 8 && !allowUnobserved) {
      blockers.push("vanguard reported unwatched or unobserved document(s) (bit 8)");
    }
    if (bits & 16) {
      blockers.push("vanguard reported failing binding command (bit 16)");
    }
    if (bits & 32) {
      blockers.push("vanguard reported change inside observed range (bit 32)");
    }
  }

  const fpLedger = loadFingerprints(fpLedgerPath);
  const openFps = fpLedger.fingerprints
    .filter((item) => ACTIVE_STATUSES.has(item.status))
    .map((item) => item.fp);
  if (openFps.length > 0) {
    blockers.push(
      `${openFps.length} active fingerprint(s) unresolved: ${openFps.join(", ")}`
    );
  }

  const buildLedger = loadBuilds(buildLedgerPath);
  const builds = buildLedger.builds;
  let latestRate = null;
  if (builds.length === 0) {
    blockers.push("no build parity measurement recorded in builds.yaml");
  } else {
    const latestBuild = builds[builds.length - 1];
    latestRate = Number(latestBuild.match_rate);
    if (latestBuild.total_inputs !== undefined && Number(latestBuild.total_inputs) <= 0) {
      blockers.push("latest build evaluated 0 corpus inputs (fail-closed)");
    }
    if (latestRate < minRate) {
      blockers.push(
        `latest build match_rate ${latestRate.toFixed(4)} is below required min_rate ${minRate.toFixed(4)}`
      );
    }
  }

  return {
    active_fingerprints: openFps,
    blockers,
    latest_match_rate: latestRate,
    min_rate: minRate,
    passed: blockers.length === 0,
    vanguard_exit_bits: vanguardResult ? vanguardResult.exit_bits : null,
  };
}

function checkTwoWayMerge({
  sourcePrefix,
  targetPrefix,
  baseRef = "HEAD~1",
  headRef = "HEAD",
  exemptionToken = "[copybara-exempt:",
  workdir = ".",
}) {
  const diffProc = spawnSync(
    "git",
    ["diff", "--name-only", `${baseRef}..${headRef}`],
    { cwd: String(workdir), encoding: "utf8", windowsHide: true }
  );
  if (diffProc.status !== 0) {
    throw new Error(`git diff failed: ${(diffProc.stderr || "").trim()}`);
  }

  const changed = (diffProc.stdout || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const srcNorm = sourcePrefix.replace(/\/+$/, "") + "/";
  const tgtNorm = targetPrefix.replace(/\/+$/, "") + "/";
  const srcChanged = changed.filter(
    (p) => p.startsWith(srcNorm) || p === sourcePrefix
  );
  const tgtChanged = changed.filter(
    (p) => p.startsWith(tgtNorm) || p === targetPrefix
  );

  if (srcChanged.length === 0) {
    return {
      exempted: false,
      passed: true,
      reason: "no source files changed",
      source_changed: [],
      target_changed: tgtChanged,
    };
  }
  if (tgtChanged.length > 0) {
    return {
      exempted: false,
      passed: true,
      reason: "source changes mirrored in target",
      source_changed: srcChanged,
      target_changed: tgtChanged,
    };
  }

  const logProc = spawnSync(
    "git",
    ["log", "--format=%B", `${baseRef}..${headRef}`],
    { cwd: String(workdir), encoding: "utf8", windowsHide: true }
  );
  if (logProc.status === 0 && (logProc.stdout || "").includes(exemptionToken)) {
    return {
      exempted: true,
      passed: true,
      reason: `exemption token ${JSON.stringify(exemptionToken)} present in commit range`,
      source_changed: srcChanged,
      target_changed: [],
    };
  }

  return {
    exempted: false,
    passed: false,
    reason: `source files changed under ${JSON.stringify(sourcePrefix)} without matching changes under ${JSON.stringify(targetPrefix)} or exemption token ${JSON.stringify(exemptionToken)}`,
    source_changed: srcChanged,
    target_changed: [],
  };
}

module.exports = {
  runVanguardCheck,
  evaluateGate,
  checkTwoWayMerge,
};
