"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const {
  INVALID_JSON_DELTA,
  compareCorpus,
  comparePayloads,
  computeFingerprint,
  firstDiffByteOffset,
  parseCheckpointPayload,
} = require("../lib/compare");
const { dumpYaml, loadYaml } = require("../lib/yaml_io");
const {
  ingestRecords,
  loadBuilds,
  markFingerprint,
  reportFingerprint,
  saveBuilds,
  saveFingerprints,
  summarizeStatus,
} = require("../lib/triage");
const { addEntry, formatRules, searchEntries } = require("../lib/memory");
const { buildWorkerPrompt, dispatchFingerprints } = require("../lib/dispatch");
const { checkTwoWayMerge, evaluateGate } = require("../lib/gate");
const { initWorkspace } = require("../lib/init_workspace");
const { verifyDiff } = require("../lib/verify_diff");
const { loadAutopilotLog, runAutopilot } = require("../lib/autopilot");
const { main } = require("../lib/cli");

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const EXAMPLE_DIR = path.join(REPO_ROOT, "examples", "invoice-parser");

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "copybara-test-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

test("compare: deterministic 16-hex fingerprint and byte offset", () => {
  const fp1 = computeFingerprint("parse", "items", "content_diff", 12, 4);
  const fp2 = computeFingerprint("parse", "items", "content_diff", 12, 4);
  const fp3 = computeFingerprint("parse", "items", "content_diff", 13, 4);
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);
  assert.equal(fp1.length, 16);
  assert.equal(firstDiffByteOffset(Buffer.from("abc"), Buffer.from("abc")), -1);
  assert.equal(firstDiffByteOffset(Buffer.from("abc"), Buffer.from("axc")), 1);
  assert.equal(firstDiffByteOffset(Buffer.from("abc"), Buffer.from("abcd")), 3);
});

test("compare: shape-only diffing halts at first step and leaks no secrets", () => {
  const diff = comparePayloads(
    [
      ["parse", { items: "SECRET_OLD" }],
      ["render", { out: "A" }],
    ],
    [
      ["parse", { items: "SECRET_NEW_LONGER" }],
      ["render", { out: "B" }],
    ],
    { build: "b1", inputId: "in1" }
  );
  assert.ok(diff);
  assert.equal(diff.step, "parse");
  assert.equal(diff.piece, "items");
  assert.equal(diff.kind, "content_diff");
  assert.equal(diff.offset, 7);
  assert.equal(diff.len_delta, 7);
  assert.equal(JSON.stringify(diff).includes("SECRET"), false);
});

test("compare: rejects malformed JSON and empty corpus, handles bad adapter", () => {
  assert.throws(() => parseCheckpointPayload("{}"));
  withTempDir((tmp) => {
    const empty = path.join(tmp, "empty");
    fs.mkdirSync(empty);
    assert.throws(() =>
      compareCorpus({
        oldCmd: "node -e ''",
        newCmd: "node -e ''",
        corpusDir: empty,
        outRecords: path.join(tmp, "out.jsonl"),
        build: "b0",
      })
    );

    const corpus = path.join(tmp, "corpus");
    fs.mkdirSync(corpus);
    fs.writeFileSync(path.join(corpus, "a.txt"), "hi");
    const good = path.join(tmp, "good.js");
    const bad = path.join(tmp, "bad.js");
    fs.writeFileSync(good, 'console.log(JSON.stringify({steps:[{name:"s",pieces:{p:"1"}}]}));\n');
    fs.writeFileSync(bad, 'console.log("not-json");\n');
    const out = path.join(tmp, "rec.jsonl");
    const summary = compareCorpus({
      oldCmd: `"${process.execPath}" "${good}"`,
      newCmd: `"${process.execPath}" "${bad}"`,
      corpusDir: corpus,
      outRecords: out,
      build: "b1",
    });
    assert.equal(summary.diff_records, 1);
    const rec = JSON.parse(fs.readFileSync(out, "utf8").trim());
    assert.equal(rec.kind, "adapter_error");
    assert.equal(rec.len_delta, INVALID_JSON_DELTA);
  });
});

test("yaml_io: deterministic round-trip", () => {
  const sample = {
    id: "fingerprints",
    schema: "fingerprint-ledger",
    schema_version: 1,
    fingerprints: [
      {
        fp: "0123456789abcdef",
        step: "parse",
        piece: "items",
        kind: "content_diff",
        offset: 10,
        len_delta: -3,
        status: "open",
        note: 'colon: "quoted" ok',
        builds: { b1: 2, b2: 5 },
      },
    ],
  };
  const parsed = loadYaml(dumpYaml(sample, "test header"));
  assert.deepEqual(parsed, sample);
});

test("triage: ingest, mark resolved, and auto-reopen on recurrence", () => {
  withTempDir((tmp) => {
    const fpPath = path.join(tmp, "fingerprints.yaml");
    const bPath = path.join(tmp, "builds.yaml");
    const rec1 = path.join(tmp, "b1.jsonl");
    fs.writeFileSync(
      rec1,
      JSON.stringify({
        build: "b1",
        input_id: "i1",
        fp: "aaaaaaaaaaaaaaaa",
        step: "parse",
        piece: "items",
        kind: "content_diff",
        offset: 2,
        len_delta: 1,
      }) + "\n"
    );
    fs.writeFileSync(
      `${rec1}.summary.json`,
      JSON.stringify({
        build: "b1",
        total_inputs: 5,
        matched_inputs: 4,
        diff_records: 1,
        match_rate: 0.8,
      })
    );

    const r1 = ingestRecords(rec1, { fpLedgerPath: fpPath, buildLedgerPath: bPath });
    assert.deepEqual(r1.new_fingerprints, ["aaaaaaaaaaaaaaaa"]);
    assert.deepEqual(r1.reopened_fingerprints, []);

    markFingerprint("aaaaaaaaaaaaaaaa", "resolved", {
      note: "fixed",
      fpLedgerPath: fpPath,
    });
    assert.equal(summarizeStatus(fpPath).active.length, 0);

    const r2 = ingestRecords(rec1, {
      fpLedgerPath: fpPath,
      buildLedgerPath: bPath,
      scopeNote: "expanded corpus",
    });
    assert.deepEqual(r2.reopened_fingerprints, ["aaaaaaaaaaaaaaaa"]);
    assert.equal(reportFingerprint("aaaaaaaaaaaaaaaa", fpPath).status, "reopened");
    assert.equal(loadBuilds(bPath).builds[1].scope_note, "expanded corpus");
    assert.throws(() =>
      markFingerprint("aaaaaaaaaaaaaaaa", "bogus", { fpLedgerPath: fpPath })
    );
  });
});

test("memory and dispatch: append, search, dry-run, and stub runner exec", () => {
  withTempDir((tmp) => {
    const fpPath = path.join(tmp, "fp.yaml");
    const memPath = path.join(tmp, "mem.yaml");
    const tplPath = path.join(tmp, "worker.md");
    const planPath = path.join(tmp, "plan.md");
    const rulesPath = path.join(tmp, "AGENTS.md");
    const logDir = path.join(tmp, "logs");

    fs.writeFileSync(tplPath, "FP={{FINGERPRINT}} MEM={{MEMORY_NOTES}}");
    fs.writeFileSync(planPath, "# Plan");
    fs.writeFileSync(rulesPath, "# Rules");

    const fpEntry = {
      fp: "abcdef0123456789",
      step: "calculate",
      piece: "totals",
      kind: "content_diff",
      offset: 18,
      len_delta: 0,
      status: "open",
      first_seen_build: "b1",
      last_seen_build: "b1",
      total_count: 3,
      builds: { b1: 3 },
    };
    saveFingerprints(
      {
        id: "fingerprints",
        schema: "fingerprint-ledger",
        schema_version: 1,
        fingerprints: [fpEntry],
      },
      fpPath
    );

    const e1 = addEntry({
      title: "Rounding rule",
      decision: "Use half-up",
      reason: "Oracle match",
      correctPattern: "ROUND_HALF_UP",
      fingerprints: ["abcdef0123456789"],
      tags: ["tax"],
      memoryPath: memPath,
    });
    assert.equal(e1.entry_id, "MEM-0001");
    assert.equal(searchEntries({ fp: "abcdef0123456789", memoryPath: memPath }).length, 1);
    assert.ok(formatRules(memPath).includes("ROUND_HALF_UP"));

    const prompt = buildWorkerPrompt(fpEntry, {
      templatePath: tplPath,
      planPath,
      rulesPath,
      memoryPath: memPath,
    });
    assert.ok(prompt.includes("ROUND_HALF_UP"));

    const stub = path.join(tmp, "stub.js");
    fs.writeFileSync(
      stub,
      'const fs=require("fs"); const s=fs.readFileSync(0,"utf8"); console.log("OK:"+s.length);\n'
    );
    const execRes = dispatchFingerprints({
      fpLedgerPath: fpPath,
      memoryPath: memPath,
      templatePath: tplPath,
      planPath,
      rulesPath,
      workdir: tmp,
      logDir,
      runner: `"${process.execPath}" "${stub}"`,
      dryRun: false,
    });
    assert.equal(execRes[0].returncode, 0);
    assert.ok(fs.readFileSync(execRes[0].output_file, "utf8").includes("OK:"));
  });
});

test("gate and two-way merge-check", () => {
  withTempDir((tmp) => {
    const fpPath = path.join(tmp, "fp.yaml");
    const bPath = path.join(tmp, "b.yaml");
    saveFingerprints(
      {
        id: "fingerprints",
        schema: "fingerprint-ledger",
        schema_version: 1,
        fingerprints: [],
      },
      fpPath
    );
    saveBuilds(
      {
        id: "builds",
        schema: "build-metrics",
        schema_version: 1,
        builds: [
          {
            build: "b1",
            recorded_at: "2026-12-17T00:00:00Z",
            total_inputs: 5,
            matched_inputs: 5,
            match_rate: 1.0,
            diff_records: 0,
            new_fingerprints: 0,
            reopened_fingerprints: 0,
          },
        ],
      },
      bPath
    );
    const passRes = evaluateGate({
      workdir: tmp,
      fpLedgerPath: fpPath,
      buildLedgerPath: bPath,
      minRate: 0.99,
      requireVanguard: false,
    });
    assert.equal(passRes.passed, true);

    // Git merge-check test
    const git = (...args) => {
      const r = spawnSync("git", args, { cwd: tmp, encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
    };
    git("init");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    fs.mkdirSync(path.join(tmp, "legacy"));
    fs.mkdirSync(path.join(tmp, "next"));
    fs.writeFileSync(path.join(tmp, "legacy", "a.py"), "x=1\n");
    fs.writeFileSync(path.join(tmp, "next", "a.js"), "const x=1;\n");
    git("add", ".");
    git("commit", "-m", "init");

    fs.writeFileSync(path.join(tmp, "legacy", "a.py"), "x=2\n");
    git("add", ".");
    git("commit", "-m", "legacy only");
    assert.equal(
      checkTwoWayMerge({ sourcePrefix: "legacy", targetPrefix: "next", workdir: tmp })
        .passed,
      false
    );

    fs.writeFileSync(path.join(tmp, "legacy", "a.py"), "x=3\n");
    git("add", ".");
    git("commit", "-m", "comment [copybara-exempt: doc only]");
    const ex = checkTwoWayMerge({
      sourcePrefix: "legacy",
      targetPrefix: "next",
      workdir: tmp,
    });
    assert.equal(ex.passed, true);
    assert.equal(ex.exempted, true);
  });
});

test("init: scaffolds decoupled workspace without touching target and passes vanguard check", () => {
  withTempDir((tmp) => {
    const realTarget = path.join(tmp, "real-app");
    const workspace = path.join(tmp, "migration-harness");
    fs.mkdirSync(realTarget);
    fs.mkdirSync(workspace);

    const res = initWorkspace({ workdir: workspace, target: realTarget, mode: "A" });
    assert.equal(res.mode, "A");
    assert.equal(fs.readdirSync(realTarget).length, 0);
    assert.ok(fs.existsSync(path.join(workspace, ".vanguard", "vanguard.yaml")));
    assert.ok(fs.existsSync(path.join(workspace, "templates", "worker-prompt.md")));

    assert.throws(() => initWorkspace({ workdir: workspace }));

    const vg = spawnSync("vanguard", ["check", "--format", "json"], {
      cwd: workspace,
      encoding: "utf8",
      shell: process.platform === "win32",
      env: { ...process.env, VANGUARD_NO_UPDATE: "1" },
    });
    if (!vg.error) {
      assert.equal(vg.status, 0, `${vg.stdout}\n${vg.stderr}`);
    }
  });
});

test("end-to-end: CLI runs full loop on examples/invoice-parser", () => {
  withTempDir((tmp) => {
    const records = path.join(tmp, "records.jsonl");
    const fpPath = path.join(tmp, "fp.yaml");
    const bPath = path.join(tmp, "b.yaml");
    const memPath = path.join(tmp, "mem.yaml");
    const logDir = path.join(tmp, "logs");

    const oldCmd = `"${process.execPath}" "${path.join(EXAMPLE_DIR, "adapters", "old_adapter.js")}"`;
    const newCmd = `"${process.execPath}" "${path.join(EXAMPLE_DIR, "adapters", "new_adapter.js")}"`;

    assert.equal(
      main([
        "compare",
        "--old-cmd",
        oldCmd,
        "--new-cmd",
        newCmd,
        "--corpus",
        path.join(EXAMPLE_DIR, "corpus"),
        "--out",
        records,
        "--build",
        "ex-b1",
      ]),
      2
    );
    const summary = JSON.parse(fs.readFileSync(`${records}.summary.json`, "utf8"));
    assert.equal(summary.total_inputs, 5);
    assert.equal(summary.matched_inputs, 3);
    assert.equal(summary.diff_records, 2);

    assert.equal(
      main(["triage", "ingest", records, "--fp-ledger", fpPath, "--build-ledger", bPath]),
      2
    );
    assert.equal(
      main([
        "dispatch",
        "--fp-ledger",
        fpPath,
        "--memory-ledger",
        memPath,
        "--template",
        path.join(REPO_ROOT, "templates", "worker-prompt.md"),
        "--plan",
        path.join(REPO_ROOT, ".vanguard", "docs", "design", "migration-plan.md"),
        "--rules",
        path.join(REPO_ROOT, "AGENTS.md"),
        "--log-dir",
        logDir,
        "--inner-check",
        "echo inner",
      ]),
      0
    );
    assert.equal(fs.readdirSync(logDir).length, 2);

    assert.equal(
      main([
        "gate",
        "--fp-ledger",
        fpPath,
        "--build-ledger",
        bPath,
        "--min-rate",
        "1.0",
        "--skip-vanguard",
      ]),
      2
    );
  });
});

test("verify-diff: blocks forbidden paths, out-of-scope edits, and weakened assertions", () => {
  withTempDir((tmp) => {
    const git = (...args) => {
      const r = spawnSync("git", args, { cwd: tmp, encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
    };
    git("init");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");

    const policyPath = path.join(tmp, "autopilot-policy.yaml");
    fs.writeFileSync(
      policyPath,
      [
        "id: autopilot-policy",
        "schema: autopilot-policy",
        "schema_version: 1",
        "allow_agent_observe: false",
        "auto_merge: false",
        "min_holdout_rate: 1.0",
        "max_attempts_per_fp: 2",
        "max_iterations: 5",
        "max_oscillations: 2",
        "writable_paths:",
        '  - "target/"',
        '  - "tests/"',
        "forbidden_paths:",
        '  - "oracle/"',
        '  - ".vanguard/vanguard.lock"',
      ].join("\n") + "\n"
    );

    fs.mkdirSync(path.join(tmp, "target"));
    fs.mkdirSync(path.join(tmp, "oracle"));
    fs.mkdirSync(path.join(tmp, "tests"));
    fs.writeFileSync(path.join(tmp, "target", "a.js"), "module.exports = 1;\n");
    fs.writeFileSync(path.join(tmp, "oracle", "a.py"), "x = 1\n");
    fs.writeFileSync(
      path.join(tmp, "tests", "a.test.js"),
      "assert.equal(1, 1);\nassert.equal(2, 2);\n"
    );
    git("add", ".");
    git("commit", "-m", "initial");

    // 1. Clean edit inside writable target/ -> pass
    fs.writeFileSync(path.join(tmp, "target", "a.js"), "module.exports = 2;\n");
    assert.equal(verifyDiff({ workdir: tmp, policyPath }).passed, true);

    // 2. Weakened test assertion -> blocked
    fs.writeFileSync(path.join(tmp, "tests", "a.test.js"), "assert.equal(1, 1);\n");
    const weak = verifyDiff({ workdir: tmp, policyPath });
    assert.equal(weak.passed, false);
    assert.equal(weak.assertions.delta, -1);

    // 3. Forbidden oracle edit -> blocked
    fs.writeFileSync(path.join(tmp, "oracle", "a.py"), "x = 99\n");
    const forb = verifyDiff({ workdir: tmp, policyPath });
    assert.equal(forb.passed, false);
    assert.ok(forb.violations.some((v) => v.includes("forbidden path")));
  });
});

test("triage: actor=agent cannot mark intentional or wontfix", () => {
  withTempDir((tmp) => {
    const fpPath = path.join(tmp, "fp.yaml");
    saveFingerprints(
      {
        id: "fingerprints",
        schema: "fingerprint-ledger",
        schema_version: 1,
        fingerprints: [
          {
            fp: "aaaaaaaaaaaaaaaa",
            step: "parse",
            piece: "items",
            kind: "content_diff",
            offset: 1,
            len_delta: 0,
            status: "open",
            first_seen_build: "b1",
            last_seen_build: "b1",
            total_count: 1,
            builds: { b1: 1 },
          },
        ],
      },
      fpPath
    );
    assert.throws(() =>
      markFingerprint("aaaaaaaaaaaaaaaa", "intentional", {
        fpLedgerPath: fpPath,
        actor: "agent",
      })
    );
    const humanOk = markFingerprint("aaaaaaaaaaaaaaaa", "intentional", {
      fpLedgerPath: fpPath,
      actor: "human",
    });
    assert.equal(humanOk.status, "intentional");
  });
});

test("autopilot: blocks cheap parity on hidden holdout and trips max_attempts_per_fp", () => {
  withTempDir((tmp) => {
    const pubCorpus = path.join(tmp, "public");
    const holdCorpus = path.join(tmp, "holdout");
    fs.mkdirSync(pubCorpus);
    fs.mkdirSync(holdCorpus);
    fs.writeFileSync(path.join(pubCorpus, "p1.txt"), "PUBLIC_OK");
    fs.writeFileSync(path.join(holdCorpus, "h1.txt"), "HOLDOUT_SECRET");

    const oldA = path.join(tmp, "old.js");
    const cheapNewA = path.join(tmp, "cheap_new.js");
    fs.writeFileSync(
      oldA,
      'const fs=require("fs"); const s=fs.readFileSync(process.argv[2],"utf8"); console.log(JSON.stringify({steps:[{name:"s",pieces:{out:s}}]}));\n'
    );
    // Cheap-parity target: matches PUBLIC_OK, fails HOLDOUT_SECRET
    fs.writeFileSync(
      cheapNewA,
      'console.log(JSON.stringify({steps:[{name:"s",pieces:{out:"PUBLIC_OK"}}]}));\n'
    );

    const policyPath = path.join(tmp, "policy.yaml");
    fs.writeFileSync(
      policyPath,
      [
        "id: autopilot-policy",
        "schema: autopilot-policy",
        "schema_version: 1",
        "allow_agent_observe: true",
        "auto_merge: false",
        "min_holdout_rate: 1.0",
        "max_attempts_per_fp: 1",
        "max_iterations: 4",
        "max_oscillations: 2",
        "writable_paths: []",
        "forbidden_paths: []",
      ].join("\n") + "\n"
    );

    const logPath = path.join(tmp, "autopilot-log.yaml");
    const blocked = runAutopilot({
      oldCmd: `"${process.execPath}" "${oldA}"`,
      newCmd: `"${process.execPath}" "${cheapNewA}"`,
      publicCorpus: pubCorpus,
      holdoutCorpus: holdCorpus,
      policyPath,
      fpLedgerPath: path.join(tmp, "fp.yaml"),
      buildLedgerPath: path.join(tmp, "b.yaml"),
      memoryPath: path.join(tmp, "m.yaml"),
      autopilotLogPath: logPath,
      templatePath: path.join(REPO_ROOT, "templates", "worker-prompt.md"),
      planPath: path.join(REPO_ROOT, ".vanguard", "docs", "design", "migration-plan.md"),
      rulesPath: path.join(REPO_ROOT, "AGENTS.md"),
      logDir: path.join(tmp, "agent-logs"),
      outDir: path.join(tmp, "out"),
      allowAgentObserveFlag: true,
    });
    assert.equal(blocked.status, "BLOCKED_HOLDOUT");
    assert.equal(loadAutopilotLog(logPath).runs[0].observe_eligible, false);

    // True parity passes both public and holdout -> observe_eligible = true
    const clean = runAutopilot({
      oldCmd: `"${process.execPath}" "${oldA}"`,
      newCmd: `"${process.execPath}" "${oldA}"`,
      publicCorpus: pubCorpus,
      holdoutCorpus: holdCorpus,
      policyPath,
      fpLedgerPath: path.join(tmp, "fp2.yaml"),
      buildLedgerPath: path.join(tmp, "b2.yaml"),
      memoryPath: path.join(tmp, "m2.yaml"),
      autopilotLogPath: logPath,
      templatePath: path.join(REPO_ROOT, "templates", "worker-prompt.md"),
      planPath: path.join(REPO_ROOT, ".vanguard", "docs", "design", "migration-plan.md"),
      rulesPath: path.join(REPO_ROOT, "AGENTS.md"),
      logDir: path.join(tmp, "agent-logs"),
      outDir: path.join(tmp, "out2"),
      allowAgentObserveFlag: true,
    });
    assert.equal(clean.status, "CLEAN_PASS");
    assert.equal(clean.observe_eligible, true);
    assert.equal(loadAutopilotLog(logPath).runs.length, 2);
  });
});

test("fail-closed: placeholder-only corpus (.gitkeep/README.md) and 0-input build gate are rejected", () => {
  withTempDir((tmp) => {
    const corpus = path.join(tmp, "corpus");
    fs.mkdirSync(corpus);
    fs.writeFileSync(path.join(corpus, ".gitkeep"), "");
    fs.writeFileSync(path.join(corpus, "README.md"), "# corpus\n");

    assert.throws(
      () =>
        compareCorpus({
          oldCmd: "echo",
          newCmd: "echo",
          corpusDir: corpus,
          outRecords: path.join(tmp, "rec.jsonl"),
          build: "b0",
        }),
      /contains no files/i
    );

    const fpPath = path.join(tmp, "fp.yaml");
    const bPath = path.join(tmp, "builds.yaml");
    fs.writeFileSync(fpPath, "id: fp\nschema: fingerprint-ledger\nfingerprints: []\n");
    fs.writeFileSync(
      bPath,
      "id: builds\nschema: build-metrics\nbuilds:\n  - build: b0\n    match_rate: 1.0\n    total_inputs: 0\n"
    );
    const gate = evaluateGate({
      workdir: tmp,
      fpLedgerPath: fpPath,
      buildLedgerPath: bPath,
      minRate: 0.99,
      requireVanguard: false,
    });
    assert.equal(gate.passed, false);
    assert.ok(gate.blockers.some((b) => b.includes("0 corpus inputs")));
  });
});

test("hooks install sets core.hooksPath and skill command prints/installs/updates with SHA-256 check", async () => {
  const { installHooks } = require("../lib/hooks");
  const { printSkill, installSkill, updateSkill, sha256Hex } = require("../lib/skill");
  const { spawnSync } = require("child_process");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "copybara-hooks-skill-"));
  try {
    spawnSync("git", ["init"], { cwd: tmp, windowsHide: true });
    fs.mkdirSync(path.join(tmp, "scripts", "hooks"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "scripts", "hooks", "pre-push"), "#!/bin/sh\nexit 0\n");

    const hres = installHooks({ workdir: tmp, hooksPath: "scripts/hooks" });
    assert.equal(hres.ok, true);
    assert.deepEqual(hres.hooks, ["pre-push"]);
    const cfg = spawnSync("git", ["config", "--get", "core.hooksPath"], { cwd: tmp, encoding: "utf8", windowsHide: true });
    assert.equal(cfg.stdout.trim(), "scripts/hooks");

    const printed = printSkill({ cwd: tmp, homeDir: tmp });
    assert.ok(printed.content.includes("name: copybara"));

    const inst = await installSkill({ cwd: tmp, agents: "agents" });
    assert.equal(inst.ok, true);
    assert.equal(fs.existsSync(path.join(tmp, ".agents", "skills", "copybara", "SKILL.md")), true);

    const updatedMd = "---\nname: copybara\n---\n# Updated\n";
    const mockFetch = async (url) => {
      if (url.endsWith("bad.json")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          text: async () => JSON.stringify({ skills: [{ name: "copybara", url: "https://ex/s.md", digest: "sha256:0000" }] }),
        };
      }
      if (url.endsWith("index.json")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => '"e1"' },
          text: async () => JSON.stringify({ skills: [{ name: "copybara", type: "skill-md", url: "https://ex/s.md", digest: `sha256:${sha256Hex(updatedMd)}` }] }),
        };
      }
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => updatedMd };
    };

    await assert.rejects(
      () => updateSkill({ cwd: tmp, agents: "agents", indexUrl: "https://ex/bad.json", fetchImpl: mockFetch }),
      /Digest mismatch/i
    );
    const upd = await updateSkill({ cwd: tmp, agents: "agents", indexUrl: "https://ex/index.json", fetchImpl: mockFetch });
    assert.equal(upd.updated, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("compare: --golden compares live new-cmd against pre-captured golden payloads and fails closed on missing golden", () => {
  withTempDir((tmp) => {
    const corpus = path.join(tmp, "corpus");
    const golden = path.join(tmp, "golden");
    fs.mkdirSync(corpus);
    fs.mkdirSync(golden);
    fs.writeFileSync(path.join(corpus, "001.json"), JSON.stringify({ q: "ok" }));
    fs.writeFileSync(path.join(corpus, "002.json"), JSON.stringify({ q: "diff" }));

    fs.writeFileSync(
      path.join(golden, "001.json"),
      JSON.stringify({ steps: [{ name: "s", pieces: { out: "ok" } }] })
    );
    fs.writeFileSync(
      path.join(golden, "002.json"),
      JSON.stringify({ steps: [{ name: "s", pieces: { out: "expected" } }] })
    );

    const newAdapter = path.join(tmp, "new.js");
    fs.writeFileSync(
      newAdapter,
      'const fs=require("fs"); const j=JSON.parse(fs.readFileSync(process.argv[2],"utf8")); console.log(JSON.stringify({steps:[{name:"s",pieces:{out:j.q}}]}));\n'
    );

    const outRecords = path.join(tmp, "records.jsonl");
    const summary = compareCorpus({
      goldenDir: golden,
      newCmd: `"${process.execPath}" "${newAdapter}"`,
      corpusDir: corpus,
      outRecords,
      build: "g1",
    });
    assert.equal(summary.total_inputs, 2);
    assert.equal(summary.matched_inputs, 1);
    assert.equal(summary.diff_records, 1);

    // Reject providing both oldCmd and goldenDir
    assert.throws(
      () =>
        compareCorpus({
          oldCmd: `"${process.execPath}" "${newAdapter}"`,
          goldenDir: golden,
          newCmd: `"${process.execPath}" "${newAdapter}"`,
          corpusDir: corpus,
          outRecords,
          build: "g2",
        }),
      /Provide exactly one/i
    );
  });
});
