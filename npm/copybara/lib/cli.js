"use strict";

/**
 * Command-line interface for Copybara (pure Node.js, zero external dependencies).
 */

const path = require("path");
const { version } = require("../package.json");
const { DEFAULT_AUTOPILOT_LOG, runAutopilot } = require("./autopilot");
const { compareCorpus } = require("./compare");
const {
  DEFAULT_LOG_DIR,
  DEFAULT_PLAN,
  DEFAULT_RULES,
  DEFAULT_TEMPLATE,
  dispatchFingerprints,
} = require("./dispatch");
const { checkTwoWayMerge, evaluateGate } = require("./gate");
const { installHooks } = require("./hooks");
const { initWorkspace } = require("./init_workspace");
const { printSkill, installSkill, updateSkill } = require("./skill");
const {
  DEFAULT_MEMORY_LEDGER,
  addEntry,
  formatRules,
  loadMemory,
  searchEntries,
} = require("./memory");
const {
  DEFAULT_BUILD_LEDGER,
  DEFAULT_FP_LEDGER,
  ingestRecords,
  loadBuilds,
  markFingerprint,
  reportFingerprint,
  summarizeStatus,
} = require("./triage");
const { DEFAULT_POLICY_PATH, verifyDiff } = require("./verify_diff");

const HELP_TEXT = `usage: copybara [-v | --version] [-h | --help] <command> [options]

Verification-first migration harness orchestrated by vanguard-spec.

Commands:
  init          Scaffold a decoupled Copybara + vanguard migration workspace
  compare       Run oracle and target checkpoint adapters; emit shape-only diffs
  triage        Ingest diffs, inspect fingerprint status, and track match rate
  dispatch      Dispatch active fingerprints to an agent runner
  memory        Record and query human review decisions in memory.yaml
  gate          Evaluate vanguard freshness and cutover readiness
  merge-check   Verify source changes are mirrored in target or exempted
  verify-diff   Enforce autopilot policy paths and test assertion integrity
  autopilot     Run policy-guarded autonomous loop with holdout and circuit breakers
  hooks         Install versioned repository hooks via git config core.hooksPath
  skill         Print, install, or update the bundled/remote copybara agent skill

For AI agents:
  copybara skill           Print full SKILL.md workflow and guardrails
  copybara skill install   Install into .agents/skills/ (--global for user scope)
`;

function parseFlags(args, { multi = [], booleans = [] } = {}) {
  const multiSet = new Set(multi);
  const boolSet = new Set(booleans);
  const opts = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const tok = args[i];
    if (tok === "-h" || tok === "--help") {
      opts.help = true;
      continue;
    }
    if (tok.startsWith("--")) {
      const eqIdx = tok.indexOf("=");
      let key;
      let val;
      if (eqIdx !== -1) {
        key = tok.slice(2, eqIdx);
        val = tok.slice(eqIdx + 1);
      } else {
        key = tok.slice(2);
        if (boolSet.has(key)) {
          val = true;
        } else {
          if (i + 1 >= args.length) {
            throw new Error(`Missing value for --${key}`);
          }
          val = args[++i];
        }
      }
      if (multiSet.has(key)) {
        if (!opts[key]) opts[key] = [];
        opts[key].push(val);
      } else {
        opts[key] = val;
      }
    } else {
      positional.push(tok);
    }
  }
  return { opts, positional };
}

function requireOpt(opts, key) {
  if (opts[key] === undefined || opts[key] === "") {
    throw new Error(`Missing required option --${key}`);
  }
  return opts[key];
}

function main(argv = process.argv.slice(2)) {
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  if (argv[0] === "-v" || argv[0] === "--version") {
    process.stdout.write(`copybara ${version}\n`);
    return 0;
  }

  const command = argv[0];
  const rest = argv.slice(1);

  try {
    if (command === "init") {
      const { opts } = parseFlags(rest, { booleans: ["force"] });
      if (opts.help) {
        process.stdout.write(
          "usage: copybara init [--dir DIR] [--target PATH] [--source PATH] [--mode A|B|C] [--templates-dir DIR] [--force]\n"
        );
        return 0;
      }
      const res = initWorkspace({
        workdir: opts.dir || ".",
        target: opts.target || null,
        source: opts.source || null,
        mode: opts.mode || "A",
        templatesDir: opts["templates-dir"] || null,
        force: Boolean(opts.force),
      });
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      return 0;
    }

    if (command === "compare") {
      const { opts } = parseFlags(rest);
      if (opts.help) {
        process.stdout.write(
          "usage: copybara compare (--old-cmd CMD | --golden DIR) --new-cmd CMD --corpus DIR --build LABEL [--out FILE] [--timeout SEC]\n"
        );
        return 0;
      }
      const oldCmd = opts["old-cmd"] || null;
      const goldenDir = opts.golden || null;
      if (Boolean(oldCmd) === Boolean(goldenDir)) {
        throw new Error("Provide exactly one of --old-cmd or --golden");
      }
      const summary = compareCorpus({
        oldCmd,
        goldenDir,
        newCmd: requireOpt(opts, "new-cmd"),
        corpusDir: requireOpt(opts, "corpus"),
        outRecords: opts.out || path.join(".copybara", "records.jsonl"),
        build: requireOpt(opts, "build"),
        timeoutSec: opts.timeout ? Number(opts.timeout) : 30.0,
      });
      process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
      return summary.diff_records === 0 ? 0 : 2;
    }

    if (command === "triage") {
      const sub = rest[0];
      const subRest = rest.slice(1);
      if (!sub || sub === "-h" || sub === "--help") {
        process.stdout.write(
          "usage: copybara triage <ingest|status|mark|report|rate> [options]\n"
        );
        return 0;
      }
      if (sub === "ingest") {
        const { opts, positional } = parseFlags(subRest);
        const records = positional[0];
        if (!records) throw new Error("Missing records JSONL path");
        const res = ingestRecords(records, {
          fpLedgerPath: opts["fp-ledger"] || DEFAULT_FP_LEDGER,
          buildLedgerPath: opts["build-ledger"] || DEFAULT_BUILD_LEDGER,
          summaryPath: opts.summary || null,
          scopeNote: opts["scope-note"] || "",
        });
        process.stdout.write(JSON.stringify(res, null, 2) + "\n");
        return res.new_fingerprints.length > 0 || res.reopened_fingerprints.length > 0
          ? 2
          : 0;
      }
      if (sub === "status") {
        const { opts } = parseFlags(subRest);
        const st = summarizeStatus(opts["fp-ledger"] || DEFAULT_FP_LEDGER);
        if (opts.format === "json") {
          process.stdout.write(JSON.stringify(st, null, 2) + "\n");
        } else {
          process.stdout.write(`Total fingerprints: ${st.total}\n`);
          for (const [k, v] of Object.entries(st.counts)) {
            if (v) process.stdout.write(`  ${k}: ${v}\n`);
          }
          for (const item of st.active) {
            process.stdout.write(
              `  [${item.status}] ${item.fp} step=${item.step} piece=${item.piece} kind=${item.kind} count=${item.total_count}\n`
            );
          }
        }
        return 0;
      }
      if (sub === "mark") {
        const { opts } = parseFlags(subRest);
        const item = markFingerprint(
          requireOpt(opts, "fp"),
          requireOpt(opts, "status"),
          {
            note: opts.note || "",
            fpLedgerPath: opts["fp-ledger"] || DEFAULT_FP_LEDGER,
            actor: opts.actor || "human",
          }
        );
        process.stdout.write(JSON.stringify(item, null, 2) + "\n");
        return 0;
      }
      if (sub === "report") {
        const { opts } = parseFlags(subRest);
        const item = reportFingerprint(
          requireOpt(opts, "fp"),
          opts["fp-ledger"] || DEFAULT_FP_LEDGER
        );
        process.stdout.write(JSON.stringify(item, null, 2) + "\n");
        return 0;
      }
      if (sub === "rate") {
        const { opts } = parseFlags(subRest);
        const builds = loadBuilds(opts["build-ledger"] || DEFAULT_BUILD_LEDGER).builds;
        if (builds.length === 0) {
          process.stdout.write("No builds recorded.\n");
          return 0;
        }
        for (const b of builds) {
          const note = b.scope_note ? ` (${b.scope_note})` : "";
          process.stdout.write(
            `${b.build}: ${b.matched_inputs}/${b.total_inputs} (${(
              b.match_rate * 100
            ).toFixed(2)}%) new=${b.new_fingerprints} reopened=${
              b.reopened_fingerprints
            }${note}\n`
          );
        }
        return 0;
      }
      throw new Error(`Unknown triage subcommand: ${sub}`);
    }

    if (command === "dispatch") {
      const { opts } = parseFlags(rest, {
        multi: ["fp"],
        booleans: ["execute"],
      });
      if (opts.help) {
        process.stdout.write(
          "usage: copybara dispatch [--inner-check CMD] [--runner CMD] [--execute] [--limit N] [--fp FP]\n"
        );
        return 0;
      }
      const results = dispatchFingerprints({
        fpLedgerPath: opts["fp-ledger"] || DEFAULT_FP_LEDGER,
        memoryPath: opts["memory-ledger"] || DEFAULT_MEMORY_LEDGER,
        templatePath: opts.template || DEFAULT_TEMPLATE,
        planPath: opts.plan || DEFAULT_PLAN,
        rulesPath: opts.rules || DEFAULT_RULES,
        workdir: opts.workdir || ".",
        logDir: opts["log-dir"] || DEFAULT_LOG_DIR,
        runner: opts.runner || "claude -p",
        innerCheck: opts["inner-check"] || "",
        onlyFps: opts.fp || null,
        limit: opts.limit ? Number(opts.limit) : 5,
        timeoutSec: opts.timeout ? Number(opts.timeout) : 600.0,
        dryRun: !opts.execute,
      });
      process.stdout.write(JSON.stringify(results, null, 2) + "\n");
      return results.some((r) => r.returncode !== 0) ? 2 : 0;
    }

    if (command === "memory") {
      const sub = rest[0];
      const subRest = rest.slice(1);
      if (!sub || sub === "-h" || sub === "--help") {
        process.stdout.write(
          "usage: copybara memory <add|search|list|rules> [options]\n"
        );
        return 0;
      }
      if (sub === "add") {
        const { opts } = parseFlags(subRest, { multi: ["fp", "tag"] });
        const entry = addEntry({
          title: requireOpt(opts, "title"),
          decision: requireOpt(opts, "decision"),
          reason: requireOpt(opts, "reason"),
          correctPattern: requireOpt(opts, "correct"),
          fingerprints: opts.fp || [],
          tags: opts.tag || [],
          promotedTo: opts["promoted-to"] || "",
          memoryPath: opts.store || DEFAULT_MEMORY_LEDGER,
        });
        process.stdout.write(JSON.stringify(entry, null, 2) + "\n");
        return 0;
      }
      if (sub === "search") {
        const { opts } = parseFlags(subRest);
        const matches = searchEntries({
          query: opts.query || "",
          fp: opts.fp || "",
          memoryPath: opts.store || DEFAULT_MEMORY_LEDGER,
        });
        process.stdout.write(JSON.stringify(matches, null, 2) + "\n");
        return 0;
      }
      if (sub === "list") {
        const { opts } = parseFlags(subRest);
        const entries = loadMemory(opts.store || DEFAULT_MEMORY_LEDGER).entries;
        process.stdout.write(JSON.stringify(entries, null, 2) + "\n");
        return 0;
      }
      if (sub === "rules") {
        const { opts } = parseFlags(subRest);
        process.stdout.write(formatRules(opts.store || DEFAULT_MEMORY_LEDGER));
        return 0;
      }
      throw new Error(`Unknown memory subcommand: ${sub}`);
    }

    if (command === "gate") {
      const { opts } = parseFlags(rest, {
        booleans: ["strict-vanguard", "allow-unobserved", "skip-vanguard"],
      });
      if (opts.help) {
        process.stdout.write(
          "usage: copybara gate [--min-rate FLOAT] [--strict-vanguard] [--allow-unobserved] [--skip-vanguard] [--format text|json]\n"
        );
        return 0;
      }
      const result = evaluateGate({
        workdir: opts.workdir || ".",
        fpLedgerPath: opts["fp-ledger"] || DEFAULT_FP_LEDGER,
        buildLedgerPath: opts["build-ledger"] || DEFAULT_BUILD_LEDGER,
        minRate: opts["min-rate"] !== undefined ? Number(opts["min-rate"]) : 0.99,
        requireVanguard: !opts["skip-vanguard"],
        strictVanguard: Boolean(opts["strict-vanguard"]),
        allowUnobserved: Boolean(opts["allow-unobserved"]),
        vanguardBin: opts["vanguard-bin"] || "vanguard",
      });
      if (opts.format === "json") {
        process.stdout.write(JSON.stringify(result, null, 2) + "\n");
      } else {
        const verdict = result.passed ? "PASS" : "BLOCKED";
        process.stdout.write(`Copybara gate: ${verdict}\n`);
        for (const b of result.blockers) {
          process.stdout.write(`  - ${b}\n`);
        }
      }
      return result.passed ? 0 : 2;
    }

    if (command === "merge-check") {
      const { opts } = parseFlags(rest);
      if (opts.help) {
        process.stdout.write(
          "usage: copybara merge-check --source PREFIX --target PREFIX [--base REF] [--head REF] [--exemption-token STR]\n"
        );
        return 0;
      }
      const res = checkTwoWayMerge({
        sourcePrefix: requireOpt(opts, "source"),
        targetPrefix: requireOpt(opts, "target"),
        baseRef: opts.base || "HEAD~1",
        headRef: opts.head || "HEAD",
        exemptionToken: opts["exemption-token"] || "[copybara-exempt:",
        workdir: opts.workdir || ".",
      });
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      return res.passed ? 0 : 2;
    }

    if (command === "verify-diff") {
      const { opts } = parseFlags(rest);
      if (opts.help) {
        process.stdout.write(
          "usage: copybara verify-diff [--policy FILE] [--base REF] [--head REF] [--workdir DIR]\n"
        );
        return 0;
      }
      const res = verifyDiff({
        workdir: opts.workdir || ".",
        policyPath: opts.policy || DEFAULT_POLICY_PATH,
        baseRef: opts.base || "HEAD",
        headRef: opts.head || null,
      });
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      return res.passed ? 0 : 2;
    }

    if (command === "autopilot") {
      const { opts } = parseFlags(rest, {
        booleans: ["execute", "allow-agent-observe", "skip-diff-verify"],
      });
      if (opts.help) {
        process.stdout.write(
          "usage: copybara autopilot --old-cmd CMD --new-cmd CMD --corpus DIR [--holdout-corpus DIR] [--policy FILE] [--runner CMD] [--execute] [--allow-agent-observe]\n"
        );
        return 0;
      }
      const res = runAutopilot({
        oldCmd: requireOpt(opts, "old-cmd"),
        newCmd: requireOpt(opts, "new-cmd"),
        publicCorpus: requireOpt(opts, "corpus"),
        holdoutCorpus: opts["holdout-corpus"] || null,
        buildPrefix: opts["build-prefix"] || "autopilot",
        workdir: opts.workdir || ".",
        policyPath: opts.policy || DEFAULT_POLICY_PATH,
        fpLedgerPath: opts["fp-ledger"] || DEFAULT_FP_LEDGER,
        buildLedgerPath: opts["build-ledger"] || DEFAULT_BUILD_LEDGER,
        memoryPath: opts["memory-ledger"] || DEFAULT_MEMORY_LEDGER,
        autopilotLogPath: opts["autopilot-log"] || DEFAULT_AUTOPILOT_LOG,
        templatePath: opts.template || DEFAULT_TEMPLATE,
        planPath: opts.plan || DEFAULT_PLAN,
        rulesPath: opts.rules || DEFAULT_RULES,
        logDir: opts["log-dir"] || DEFAULT_LOG_DIR,
        runner: opts.runner || "claude -p",
        innerCheck: opts["inner-check"] || "",
        execute: Boolean(opts.execute),
        allowAgentObserveFlag: Boolean(opts["allow-agent-observe"]),
        skipDiffVerify: Boolean(opts["skip-diff-verify"]),
        timeoutSec: opts.timeout ? Number(opts.timeout) : 30.0,
      });
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      return res.status === "CLEAN_PASS" || res.status === "DISPATCHED" ? 0 : 2;
    }

    if (command === "hooks") {
      const sub = rest[0];
      if (!sub || sub === "-h" || sub === "--help") {
        process.stdout.write("usage: copybara hooks install [--dir DIR] [--path .githooks]\n");
        return 0;
      }
      if (sub !== "install") {
        throw new Error(`Unknown hooks subcommand: ${sub} (expected: install)`);
      }
      const { opts } = parseFlags(rest.slice(1));
      const res = installHooks({
        workdir: opts.dir || ".",
        hooksPath: opts.path || ".githooks",
      });
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      return 0;
    }

    if (command === "skill") {
      const sub = rest[0];
      if (sub === "-h" || sub === "--help" || sub === "help") {
        process.stdout.write(
          "usage: copybara skill [show | install [--global] [--agents auto|all|agents|claude|gemini] | update [--global] [--index URL]]\n"
        );
        return 0;
      }
      if (!sub || sub === "show" || sub.startsWith("-")) {
        const res = printSkill();
        process.stdout.write(res.content);
        return 0;
      }
      if (sub === "install") {
        const { opts } = parseFlags(rest.slice(1), { booleans: ["global"] });
        return installSkill({
          globalScope: Boolean(opts.global),
          agents: opts.agents || "auto",
        }).then((res) => {
          process.stdout.write(JSON.stringify(res, null, 2) + "\n");
          return 0;
        });
      }
      if (sub === "update") {
        const { opts } = parseFlags(rest.slice(1), { booleans: ["global"] });
        return updateSkill({
          globalScope: Boolean(opts.global),
          agents: opts.agents || "auto",
          indexUrl: opts.index,
        }).then((res) => {
          process.stdout.write(JSON.stringify(res, null, 2) + "\n");
          return 0;
        });
      }
      throw new Error(`Unknown skill subcommand: ${sub} (expected: show, install, update)`);
    }

    throw new Error(`Unknown command: ${command}`);
  } catch (err) {
    process.stderr.write(`error: ${err.message}\n`);
    return 1;
  }
}

module.exports = { main };
