"use strict";

/**
 * Safe autonomous orchestration loop with policy enforcement, holdout verification,
 * circuit breakers, and append-only audit logging.
 */

const fs = require("fs");
const path = require("path");
const { compareCorpus } = require("./compare");
const {
  DEFAULT_LOG_DIR,
  DEFAULT_PLAN,
  DEFAULT_RULES,
  DEFAULT_TEMPLATE,
  dispatchFingerprints,
} = require("./dispatch");
const { DEFAULT_MEMORY_LEDGER } = require("./memory");
const {
  ACTIVE_STATUSES,
  DEFAULT_BUILD_LEDGER,
  DEFAULT_FP_LEDGER,
  ingestRecords,
  loadFingerprints,
  markFingerprint,
} = require("./triage");
const { DEFAULT_POLICY_PATH, loadPolicy, verifyDiff } = require("./verify_diff");
const { readYamlFile, writeYamlFile } = require("./yaml_io");

const DEFAULT_AUTOPILOT_LOG = path.join(
  ".vanguard",
  "docs",
  "state",
  "autopilot-log.yaml"
);

function utcNow() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function loadAutopilotLog(logPath = DEFAULT_AUTOPILOT_LOG) {
  if (!fs.existsSync(logPath)) {
    return {
      id: "autopilot-log",
      schema: "autopilot-log",
      schema_version: 1,
      runs: [],
    };
  }
  const data = readYamlFile(logPath);
  if (!Array.isArray(data.runs)) {
    throw new Error(`Invalid runs list in ${logPath}`);
  }
  return data;
}

function appendAutopilotRun(entry, logPath = DEFAULT_AUTOPILOT_LOG) {
  const log = loadAutopilotLog(logPath);
  const nextNum = log.runs.length + 1;
  const fullEntry = {
    run_id: `RUN-${String(nextNum).padStart(4, "0")}`,
    recorded_at: utcNow(),
    ...entry,
  };
  log.runs.push(fullEntry);
  writeYamlFile(
    logPath,
    log,
    "Copybara autopilot audit log — append-only, managed by `copybara autopilot`."
  );
  return fullEntry;
}

function runAutopilot({
  oldCmd,
  newCmd,
  publicCorpus,
  holdoutCorpus = null,
  buildPrefix = "autopilot",
  workdir = ".",
  policyPath = DEFAULT_POLICY_PATH,
  fpLedgerPath = DEFAULT_FP_LEDGER,
  buildLedgerPath = DEFAULT_BUILD_LEDGER,
  memoryPath = DEFAULT_MEMORY_LEDGER,
  autopilotLogPath = DEFAULT_AUTOPILOT_LOG,
  templatePath = DEFAULT_TEMPLATE,
  planPath = DEFAULT_PLAN,
  rulesPath = DEFAULT_RULES,
  logDir = DEFAULT_LOG_DIR,
  outDir = path.join(".copybara", "autopilot"),
  runner = "claude -p",
  innerCheck = "",
  execute = false,
  allowAgentObserveFlag = false,
  skipDiffVerify = false,
  timeoutSec = 30.0,
} = {}) {
  const policy = loadPolicy(policyPath);
  const attemptsByFp = new Map();
  const reopenCounts = new Map();
  const history = [];

  for (let iter = 1; iter <= policy.max_iterations; iter++) {
    const buildLabel = `${buildPrefix}-${String(iter).padStart(3, "0")}`;
    const publicRecords = path.join(outDir, `${buildLabel}.public.jsonl`);
    const publicSummary = compareCorpus({
      oldCmd,
      newCmd,
      corpusDir: publicCorpus,
      outRecords: publicRecords,
      build: buildLabel,
      timeoutSec,
    });
    const triageRes = ingestRecords(publicRecords, {
      fpLedgerPath,
      buildLedgerPath,
    });

    // Oscillation circuit breaker
    for (const rfp of triageRes.reopened_fingerprints) {
      const count = (reopenCounts.get(rfp) || 0) + 1;
      reopenCounts.set(rfp, count);
      if (count >= policy.max_oscillations) {
        markFingerprint(rfp, "needs_human", {
          note: `oscillation circuit breaker triggered (${count} reopens)`,
          fpLedgerPath,
          actor: "agent",
        });
        const rec = appendAutopilotRun(
          {
            iteration: iter,
            fp: rfp,
            status: "BLOCKED_OSCILLATION",
            public_match_rate: publicSummary.match_rate,
            holdout_match_rate: -1,
            observe_eligible: false,
            detail: `fingerprint ${rfp} reopened ${count} times`,
          },
          autopilotLogPath
        );
        history.push(rec);
        return { status: "BLOCKED_OSCILLATION", iterations: iter, history };
      }
    }

    // Check if public corpus is 100% matched -> verify holdout corpus
    const ledger = loadFingerprints(fpLedgerPath);
    const dispatchable = ledger.fingerprints.filter(
      (f) => ACTIVE_STATUSES.has(f.status) && f.status !== "needs_human"
    );

    if (publicSummary.diff_records === 0 && dispatchable.length === 0) {
      let holdoutRate = -1;
      if (holdoutCorpus) {
        const holdoutRecords = path.join(outDir, `${buildLabel}.holdout.jsonl`);
        const holdoutSummary = compareCorpus({
          oldCmd,
          newCmd,
          corpusDir: holdoutCorpus,
          outRecords: holdoutRecords,
          build: `${buildLabel}-holdout`,
          timeoutSec,
        });
        holdoutRate = holdoutSummary.match_rate;
        if (holdoutRate < policy.min_holdout_rate) {
          const rec = appendAutopilotRun(
            {
              iteration: iter,
              status: "BLOCKED_HOLDOUT",
              public_match_rate: publicSummary.match_rate,
              holdout_match_rate: holdoutRate,
              observe_eligible: false,
              detail: `holdout match_rate ${holdoutRate} < min_holdout_rate ${policy.min_holdout_rate}`,
            },
            autopilotLogPath
          );
          history.push(rec);
          return { status: "BLOCKED_HOLDOUT", iterations: iter, history };
        }
      }

      const observeEligible =
        policy.allow_agent_observe &&
        allowAgentObserveFlag &&
        (holdoutRate === -1 || holdoutRate >= policy.min_holdout_rate);

      const rec = appendAutopilotRun(
        {
          iteration: iter,
          status: "CLEAN_PASS",
          public_match_rate: publicSummary.match_rate,
          holdout_match_rate: holdoutRate,
          observe_eligible: observeEligible,
          detail: observeEligible
            ? "eligible for vanguard observe --as-agent"
            : "all parity checks passed; awaiting human observe",
        },
        autopilotLogPath
      );
      history.push(rec);
      return {
        status: "CLEAN_PASS",
        iterations: iter,
        observe_eligible: observeEligible,
        history,
      };
    }

    if (dispatchable.length === 0) {
      const rec = appendAutopilotRun(
        {
          iteration: iter,
          status: "NEEDS_HUMAN",
          public_match_rate: publicSummary.match_rate,
          holdout_match_rate: -1,
          observe_eligible: false,
          detail: "remaining fingerprints require human decision",
        },
        autopilotLogPath
      );
      history.push(rec);
      return { status: "NEEDS_HUMAN", iterations: iter, history };
    }

    // Pick top active fingerprint & enforce max_attempts_per_fp circuit breaker
    const targetFp = dispatchable[0].fp;
    const prevAttempts = attemptsByFp.get(targetFp) || 0;
    if (prevAttempts >= policy.max_attempts_per_fp) {
      markFingerprint(targetFp, "needs_human", {
        note: `exceeded max_attempts_per_fp (${policy.max_attempts_per_fp})`,
        fpLedgerPath,
        actor: "agent",
      });
      const rec = appendAutopilotRun(
        {
          iteration: iter,
          fp: targetFp,
          status: "NEEDS_HUMAN",
          public_match_rate: publicSummary.match_rate,
          holdout_match_rate: -1,
          observe_eligible: false,
          detail: `fingerprint ${targetFp} failed after ${prevAttempts} attempts`,
        },
        autopilotLogPath
      );
      history.push(rec);
      return { status: "NEEDS_HUMAN", iterations: iter, history };
    }
    attemptsByFp.set(targetFp, prevAttempts + 1);

    dispatchFingerprints({
      fpLedgerPath,
      memoryPath,
      templatePath,
      planPath,
      rulesPath,
      workdir,
      logDir,
      runner,
      innerCheck,
      onlyFps: [targetFp],
      limit: 1,
      dryRun: !execute,
    });

    if (execute && !skipDiffVerify) {
      const diffCheck = verifyDiff({ workdir, policyPath });
      if (!diffCheck.passed) {
        const rec = appendAutopilotRun(
          {
            iteration: iter,
            fp: targetFp,
            status: "BLOCKED_VERIFY_DIFF",
            public_match_rate: publicSummary.match_rate,
            holdout_match_rate: -1,
            observe_eligible: false,
            detail: diffCheck.violations.join("; "),
          },
          autopilotLogPath
        );
        history.push(rec);
        return {
          status: "BLOCKED_VERIFY_DIFF",
          iterations: iter,
          violations: diffCheck.violations,
          history,
        };
      }
    }

    const rec = appendAutopilotRun(
      {
        iteration: iter,
        fp: targetFp,
        status: "DISPATCHED",
        public_match_rate: publicSummary.match_rate,
        holdout_match_rate: -1,
        observe_eligible: false,
        detail: execute ? "worker executed" : "dry-run prompt assembled",
      },
      autopilotLogPath
    );
    history.push(rec);

    if (!execute) {
      return { status: "DISPATCHED", iterations: iter, history };
    }
  }

  const rec = appendAutopilotRun(
    {
      iteration: policy.max_iterations,
      status: "STOPPED_MAX_ITERATIONS",
      public_match_rate: history.length > 0 ? history[history.length - 1].public_match_rate : 0,
      holdout_match_rate: -1,
      observe_eligible: false,
      detail: `reached max_iterations=${policy.max_iterations}`,
    },
    autopilotLogPath
  );
  history.push(rec);
  return { status: "STOPPED_MAX_ITERATIONS", iterations: policy.max_iterations, history };
}

module.exports = {
  DEFAULT_AUTOPILOT_LOG,
  loadAutopilotLog,
  appendAutopilotRun,
  runAutopilot,
};
