"use strict";

/**
 * Append-only review memory ledger backed by `.vanguard/docs/state/memory.yaml`.
 */

const fs = require("fs");
const path = require("path");
const { readYamlFile, writeYamlFile } = require("./yaml_io");

const DEFAULT_MEMORY_LEDGER = path.join(".vanguard", "docs", "state", "memory.yaml");

function utcNow() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function loadMemory(filePath = DEFAULT_MEMORY_LEDGER) {
  if (!fs.existsSync(filePath)) {
    return {
      id: "memory",
      schema: "memory-ledger",
      schema_version: 1,
      entries: [],
    };
  }
  const data = readYamlFile(filePath);
  if (!Array.isArray(data.entries)) {
    throw new Error(`Invalid entries list in ${filePath}`);
  }
  return data;
}

function saveMemory(data, filePath = DEFAULT_MEMORY_LEDGER) {
  writeYamlFile(
    filePath,
    data,
    "Copybara review memory ledger — managed by `copybara memory`."
  );
}

function addEntry({
  title,
  decision,
  reason,
  correctPattern,
  fingerprints = [],
  tags = [],
  promotedTo = "",
  memoryPath = DEFAULT_MEMORY_LEDGER,
}) {
  const ledger = loadMemory(memoryPath);
  const nextNum = ledger.entries.length + 1;
  const entry = {
    entry_id: `MEM-${String(nextNum).padStart(4, "0")}`,
    recorded_at: utcNow(),
    title,
    decision,
    reason,
    correct_pattern: correctPattern,
    fingerprints: [...fingerprints],
    tags: [...tags],
  };
  if (promotedTo) entry.promoted_to = promotedTo;
  ledger.entries.push(entry);
  saveMemory(ledger, memoryPath);
  return entry;
}

function searchEntries({ query = "", fp = "", memoryPath = DEFAULT_MEMORY_LEDGER } = {}) {
  const ledger = loadMemory(memoryPath);
  const q = query.trim().toLowerCase();
  const matches = [];
  for (const entry of ledger.entries) {
    if (fp && !(entry.fingerprints || []).includes(fp)) continue;
    if (q) {
      const haystack = [
        entry.title || "",
        entry.decision || "",
        entry.reason || "",
        entry.correct_pattern || "",
        (entry.tags || []).join(" "),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) continue;
    }
    matches.push(entry);
  }
  return matches;
}

function formatRules(memoryPath = DEFAULT_MEMORY_LEDGER) {
  const ledger = loadMemory(memoryPath);
  if (ledger.entries.length === 0) return "No memory entries recorded.\n";
  return (
    ledger.entries
      .map(
        (e) =>
          `- **${e.entry_id} (${e.title})**: ${e.correct_pattern} (Reason: ${e.reason})`
      )
      .join("\n") + "\n"
  );
}

module.exports = {
  DEFAULT_MEMORY_LEDGER,
  loadMemory,
  saveMemory,
  addEntry,
  searchEntries,
  formatRules,
};
