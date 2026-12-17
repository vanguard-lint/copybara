"use strict";

/**
 * Fingerprint triage and build match-rate management backed by vanguard YAML ledgers.
 */

const fs = require("fs");
const path = require("path");
const { readYamlFile, writeYamlFile } = require("./yaml_io");

const VALID_STATUSES = new Set([
  "open",
  "in_progress",
  "resolved",
  "intentional",
  "wontfix",
  "reopened",
  "needs_human",
]);
const ACTIVE_STATUSES = new Set(["open", "in_progress", "reopened", "needs_human"]);
const HUMAN_ONLY_STATUSES = new Set(["intentional", "wontfix"]);

const DEFAULT_FP_LEDGER = path.join(".vanguard", "docs", "state", "fingerprints.yaml");
const DEFAULT_BUILD_LEDGER = path.join(".vanguard", "docs", "state", "builds.yaml");

function utcNow() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function loadFingerprints(filePath = DEFAULT_FP_LEDGER) {
  if (!fs.existsSync(filePath)) {
    return {
      id: "fingerprints",
      schema: "fingerprint-ledger",
      schema_version: 1,
      fingerprints: [],
    };
  }
  const data = readYamlFile(filePath);
  if (!Array.isArray(data.fingerprints)) {
    throw new Error(`Invalid fingerprints list in ${filePath}`);
  }
  return data;
}

function saveFingerprints(data, filePath = DEFAULT_FP_LEDGER) {
  writeYamlFile(
    filePath,
    data,
    "Copybara fingerprint ledger — managed by `copybara triage`."
  );
}

function loadBuilds(filePath = DEFAULT_BUILD_LEDGER) {
  if (!fs.existsSync(filePath)) {
    return {
      id: "builds",
      schema: "build-metrics",
      schema_version: 1,
      builds: [],
    };
  }
  const data = readYamlFile(filePath);
  if (!Array.isArray(data.builds)) {
    throw new Error(`Invalid builds list in ${filePath}`);
  }
  return data;
}

function saveBuilds(data, filePath = DEFAULT_BUILD_LEDGER) {
  writeYamlFile(
    filePath,
    data,
    "Copybara build match-rate ledger — managed by `copybara triage`."
  );
}

function ingestRecords(
  recordsPath,
  {
    fpLedgerPath = DEFAULT_FP_LEDGER,
    buildLedgerPath = DEFAULT_BUILD_LEDGER,
    summaryPath = null,
    scopeNote = "",
  } = {}
) {
  if (!fs.existsSync(recordsPath) || !fs.statSync(recordsPath).isFile()) {
    throw new Error(`Diff records file not found: ${recordsPath}`);
  }

  const rawRecords = [];
  for (const line of fs.readFileSync(recordsPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    rawRecords.push(JSON.parse(trimmed));
  }

  let summaryData = {};
  const resolvedSummary = summaryPath || `${recordsPath}.summary.json`;
  if (fs.existsSync(resolvedSummary) && fs.statSync(resolvedSummary).isFile()) {
    summaryData = JSON.parse(fs.readFileSync(resolvedSummary, "utf8"));
  }

  const ledger = loadFingerprints(fpLedgerPath);
  const byFp = new Map();
  for (const item of ledger.fingerprints) {
    byFp.set(item.fp, item);
  }

  const buildLabel = String(
    summaryData.build || (rawRecords.length > 0 ? rawRecords[0].build : "unknown")
  );

  const newFps = [];
  const reopenedFps = [];

  for (const rec of rawRecords) {
    const fp = String(rec.fp);
    const recBuild = String(rec.build || buildLabel);
    if (!byFp.has(fp)) {
      const entry = {
        fp,
        step: String(rec.step),
        piece: String(rec.piece || ""),
        kind: String(rec.kind),
        offset: Number.isInteger(rec.offset) ? rec.offset : -1,
        len_delta: Number.isInteger(rec.len_delta) ? rec.len_delta : 0,
        status: "open",
        first_seen_build: recBuild,
        last_seen_build: recBuild,
        total_count: 1,
        builds: { [recBuild]: 1 },
      };
      byFp.set(fp, entry);
      ledger.fingerprints.push(entry);
      newFps.push(fp);
    } else {
      const entry = byFp.get(fp);
      entry.last_seen_build = recBuild;
      entry.total_count = Number(entry.total_count) + 1;
      if (!entry.builds || typeof entry.builds !== "object") entry.builds = {};
      entry.builds[recBuild] = Number(entry.builds[recBuild] || 0) + 1;
      if (entry.status === "resolved") {
        entry.status = "reopened";
        if (!reopenedFps.includes(fp)) reopenedFps.push(fp);
      }
    }
  }

  ledger.fingerprints.sort((a, b) => {
    const diff = Number(b.total_count) - Number(a.total_count);
    if (diff !== 0) return diff;
    return a.fp < b.fp ? -1 : a.fp > b.fp ? 1 : 0;
  });
  saveFingerprints(ledger, fpLedgerPath);

  const buildLedger = loadBuilds(buildLedgerPath);
  const totalInputs =
    summaryData.total_inputs !== undefined
      ? Number(summaryData.total_inputs)
      : rawRecords.length;
  const matchedInputs =
    summaryData.matched_inputs !== undefined ? Number(summaryData.matched_inputs) : 0;
  const matchRate =
    summaryData.match_rate !== undefined
      ? Number(summaryData.match_rate)
      : totalInputs > 0
      ? Math.round((matchedInputs / totalInputs) * 1e6) / 1e6
      : 1.0;

  const buildEntry = {
    build: buildLabel,
    recorded_at: utcNow(),
    total_inputs: totalInputs,
    matched_inputs: matchedInputs,
    match_rate: matchRate,
    diff_records: rawRecords.length,
    new_fingerprints: newFps.length,
    reopened_fingerprints: reopenedFps.length,
  };
  if (scopeNote) buildEntry.scope_note = scopeNote;
  buildLedger.builds.push(buildEntry);
  saveBuilds(buildLedger, buildLedgerPath);

  return {
    build: buildLabel,
    ingested_records: rawRecords.length,
    match_rate: matchRate,
    new_fingerprints: newFps,
    reopened_fingerprints: reopenedFps,
  };
}

function markFingerprint(
  fp,
  status,
  { note = "", fpLedgerPath = DEFAULT_FP_LEDGER, actor = "human" } = {}
) {
  if (!VALID_STATUSES.has(status)) {
    throw new Error(
      `Invalid status ${JSON.stringify(status)}; expected one of ${Array.from(
        VALID_STATUSES
      )
        .sort()
        .join(", ")}`
    );
  }
  if (actor !== "human" && HUMAN_ONLY_STATUSES.has(status)) {
    throw new Error(
      `Status ${JSON.stringify(status)} requires actor "human" (received ${JSON.stringify(actor)})`
    );
  }
  const ledger = loadFingerprints(fpLedgerPath);
  for (const item of ledger.fingerprints) {
    if (item.fp === fp) {
      item.status = status;
      if (note) item.note = note;
      saveFingerprints(ledger, fpLedgerPath);
      return item;
    }
  }
  throw new Error(`Fingerprint not found: ${fp}`);
}

function summarizeStatus(fpLedgerPath = DEFAULT_FP_LEDGER) {
  const ledger = loadFingerprints(fpLedgerPath);
  const counts = {};
  for (const s of Array.from(VALID_STATUSES).sort()) counts[s] = 0;
  const active = [];
  for (const item of ledger.fingerprints) {
    const st = String(item.status);
    counts[st] = (counts[st] || 0) + 1;
    if (ACTIVE_STATUSES.has(st)) active.push(item);
  }
  return {
    total: ledger.fingerprints.length,
    counts,
    active,
  };
}

function reportFingerprint(fp, fpLedgerPath = DEFAULT_FP_LEDGER) {
  const ledger = loadFingerprints(fpLedgerPath);
  for (const item of ledger.fingerprints) {
    if (item.fp === fp) return item;
  }
  throw new Error(`Fingerprint not found: ${fp}`);
}

module.exports = {
  VALID_STATUSES,
  ACTIVE_STATUSES,
  DEFAULT_FP_LEDGER,
  DEFAULT_BUILD_LEDGER,
  loadFingerprints,
  saveFingerprints,
  loadBuilds,
  saveBuilds,
  ingestRecords,
  markFingerprint,
  summarizeStatus,
  reportFingerprint,
};
