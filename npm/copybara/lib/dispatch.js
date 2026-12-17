"use strict";

/**
 * Inner-loop agent dispatcher assembling context from vanguard-tracked documents.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { splitCmd } = require("./compare");
const { DEFAULT_MEMORY_LEDGER, searchEntries } = require("./memory");
const { ACTIVE_STATUSES, DEFAULT_FP_LEDGER, loadFingerprints } = require("./triage");

const DEFAULT_TEMPLATE = path.join("templates", "worker-prompt.md");
const DEFAULT_PLAN = path.join(".vanguard", "docs", "design", "migration-plan.md");
const DEFAULT_RULES = "AGENTS.md";
const DEFAULT_LOG_DIR = path.join(".copybara", "agent-logs");

function buildWorkerPrompt(
  fpEntry,
  {
    templatePath = DEFAULT_TEMPLATE,
    planPath = DEFAULT_PLAN,
    rulesPath = DEFAULT_RULES,
    memoryPath = DEFAULT_MEMORY_LEDGER,
    innerCheck = "",
  } = {}
) {
  if (!fs.existsSync(templatePath) || !fs.statSync(templatePath).isFile()) {
    throw new Error(`Worker prompt template not found: ${templatePath}`);
  }
  const template = fs.readFileSync(templatePath, "utf8");
  const planText = fs.existsSync(planPath)
    ? fs.readFileSync(planPath, "utf8").trim()
    : "(no migration-plan.md found)";
  const rulesText = fs.existsSync(rulesPath)
    ? fs.readFileSync(rulesPath, "utf8").trim()
    : "(no AGENTS.md found)";
  const memEntries = searchEntries({ fp: fpEntry.fp, memoryPath });
  const memoryText =
    memEntries.length > 0
      ? memEntries
          .map(
            (m) =>
              `- ${m.entry_id} [${m.title}]: ${m.correct_pattern} (Decision: ${m.decision}; Reason: ${m.reason})`
          )
          .join("\n")
      : "(no prior memory entries for this fingerprint)";

  const replacements = {
    "{{FINGERPRINT}}": String(fpEntry.fp),
    "{{STEP}}": String(fpEntry.step),
    "{{PIECE}}": String(fpEntry.piece || ""),
    "{{KIND}}": String(fpEntry.kind),
    "{{OFFSET}}": String(fpEntry.offset ?? -1),
    "{{LEN_DELTA}}": String(fpEntry.len_delta ?? 0),
    "{{STATUS}}": String(fpEntry.status),
    "{{TOTAL_COUNT}}": String(fpEntry.total_count),
    "{{INNER_CHECK}}": innerCheck || "(configure --inner-check before running)",
    "{{MEMORY_NOTES}}": memoryText,
    "{{MIGRATION_PLAN}}": planText,
    "{{AGENT_RULES}}": rulesText,
  };

  let rendered = template;
  for (const [key, value] of Object.entries(replacements)) {
    rendered = rendered.split(key).join(value);
  }
  return rendered;
}

function runOneJob(
  fp,
  prompt,
  { runner, workdir, logDir, timeoutSec, dryRun }
) {
  fs.mkdirSync(logDir, { recursive: true });
  const promptFile = path.join(logDir, `${fp}.prompt.md`);
  fs.writeFileSync(promptFile, prompt, "utf8");
  if (dryRun) {
    return {
      fp,
      mode: "dry-run",
      prompt_file: promptFile,
      returncode: 0,
    };
  }

  const argv = splitCmd(runner);
  const proc = spawnSync(argv[0], argv.slice(1), {
    input: prompt,
    cwd: String(workdir),
    encoding: "utf8",
    timeout: Math.round(timeoutSec * 1000),
    windowsHide: true,
  });

  let rc = proc.status ?? 1;
  let stdout = proc.stdout || "";
  let stderr = proc.stderr || "";
  if (proc.error && proc.error.code === "ETIMEDOUT") {
    rc = 124;
    stderr = `Runner timed out after ${timeoutSec}s`;
  } else if (proc.error) {
    rc = 1;
    stderr = proc.error.message;
  }

  const outFile = path.join(logDir, `${fp}.output.log`);
  fs.writeFileSync(
    outFile,
    `--- STDOUT ---\n${stdout}\n--- STDERR ---\n${stderr}\n`,
    "utf8"
  );
  return {
    fp,
    mode: "exec",
    output_file: outFile,
    prompt_file: promptFile,
    returncode: rc,
  };
}

function dispatchFingerprints({
  fpLedgerPath = DEFAULT_FP_LEDGER,
  memoryPath = DEFAULT_MEMORY_LEDGER,
  templatePath = DEFAULT_TEMPLATE,
  planPath = DEFAULT_PLAN,
  rulesPath = DEFAULT_RULES,
  workdir = ".",
  logDir = DEFAULT_LOG_DIR,
  runner = "claude -p",
  innerCheck = "",
  onlyFps = null,
  limit = 5,
  timeoutSec = 600.0,
  dryRun = true,
} = {}) {
  const ledger = loadFingerprints(fpLedgerPath);
  const filterSet = onlyFps && onlyFps.length > 0 ? new Set(onlyFps) : null;
  const selected = [];
  for (const entry of ledger.fingerprints) {
    if (filterSet) {
      if (filterSet.has(entry.fp)) selected.push(entry);
    } else if (ACTIVE_STATUSES.has(entry.status)) {
      selected.push(entry);
    }
  }

  const capped = selected.slice(0, Math.max(0, limit));
  const results = capped.map((entry) => {
    const prompt = buildWorkerPrompt(entry, {
      templatePath,
      planPath,
      rulesPath,
      memoryPath,
      innerCheck,
    });
    return runOneJob(entry.fp, prompt, {
      runner,
      workdir,
      logDir,
      timeoutSec,
      dryRun,
    });
  });

  results.sort((a, b) => (a.fp < b.fp ? -1 : a.fp > b.fp ? 1 : 0));
  return results;
}

module.exports = {
  DEFAULT_TEMPLATE,
  DEFAULT_PLAN,
  DEFAULT_RULES,
  DEFAULT_LOG_DIR,
  buildWorkerPrompt,
  dispatchFingerprints,
};
