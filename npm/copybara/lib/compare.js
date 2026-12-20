"use strict";

/**
 * Stage-by-stage checkpoint comparator producing shape-only diff records.
 * Never writes raw corpus inputs or adapter output payloads into diff records.
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const TIMEOUT_DELTA = -999;
const INVALID_JSON_DELTA = -998;

function computeFingerprint(step, piece, kind, offset, lenDelta) {
  const raw = Buffer.from(`${step}|${piece}|${kind}|${offset}|${lenDelta}`, "utf8");
  return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

function firstDiffByteOffset(oldBuf, newBuf) {
  const limit = Math.min(oldBuf.length, newBuf.length);
  for (let i = 0; i < limit; i++) {
    if (oldBuf[i] !== newBuf[i]) return i;
  }
  if (oldBuf.length !== newBuf.length) return limit;
  return -1;
}

function parseCheckpointPayload(rawStdout) {
  const parsed = JSON.parse(rawStdout);
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.steps)) {
    throw new Error("Adapter JSON must be an object with a 'steps' list");
  }
  const normalized = [];
  for (const entry of parsed.steps) {
    if (!entry || typeof entry !== "object" || typeof entry.name !== "string") {
      throw new Error("Each step must be an object with string 'name'");
    }
    const piecesRaw = entry.pieces;
    const pieces = {};
    if (piecesRaw && typeof piecesRaw === "object" && !Array.isArray(piecesRaw)) {
      for (const [k, v] of Object.entries(piecesRaw)) {
        pieces[String(k)] = String(v);
      }
    } else if (Array.isArray(piecesRaw)) {
      piecesRaw.forEach((v, idx) => {
        pieces[`piece_${idx}`] = String(v);
      });
    } else {
      throw new Error("Step 'pieces' must be a mapping or list");
    }
    normalized.push([entry.name, pieces]);
  }
  return normalized;
}

function comparePayloads(oldSteps, newSteps, { build, inputId }) {
  const maxLen = Math.max(oldSteps.length, newSteps.length);
  for (let idx = 0; idx < maxLen; idx++) {
    if (idx >= newSteps.length) {
      const [stepName, oldPieces] = oldSteps[idx];
      const delta = -Object.keys(oldPieces).length;
      return {
        build,
        input_id: inputId,
        fp: computeFingerprint(stepName, "", "missing_step", -1, delta),
        step: stepName,
        piece: "",
        kind: "missing_step",
        offset: -1,
        len_delta: delta,
      };
    }
    if (idx >= oldSteps.length) {
      const [stepName, newPieces] = newSteps[idx];
      const delta = Object.keys(newPieces).length;
      return {
        build,
        input_id: inputId,
        fp: computeFingerprint(stepName, "", "extra_step", -1, delta),
        step: stepName,
        piece: "",
        kind: "extra_step",
        offset: -1,
        len_delta: delta,
      };
    }

    const [oldName, oldPieces] = oldSteps[idx];
    const [newName, newPieces] = newSteps[idx];
    if (oldName !== newName) {
      const delta = -Object.keys(oldPieces).length;
      return {
        build,
        input_id: inputId,
        fp: computeFingerprint(oldName, "", "missing_step", -1, delta),
        step: oldName,
        piece: "",
        kind: "missing_step",
        offset: -1,
        len_delta: delta,
      };
    }

    const allPieces = Array.from(
      new Set([...Object.keys(oldPieces), ...Object.keys(newPieces)])
    ).sort();

    for (const pieceName of allPieces) {
      if (!(pieceName in newPieces)) {
        const delta = -Buffer.byteLength(oldPieces[pieceName], "utf8");
        return {
          build,
          input_id: inputId,
          fp: computeFingerprint(oldName, pieceName, "missing_piece", -1, delta),
          step: oldName,
          piece: pieceName,
          kind: "missing_piece",
          offset: -1,
          len_delta: delta,
        };
      }
      if (!(pieceName in oldPieces)) {
        const delta = Buffer.byteLength(newPieces[pieceName], "utf8");
        return {
          build,
          input_id: inputId,
          fp: computeFingerprint(oldName, pieceName, "extra_piece", -1, delta),
          step: oldName,
          piece: pieceName,
          kind: "extra_piece",
          offset: -1,
          len_delta: delta,
        };
      }

      const oldBuf = Buffer.from(oldPieces[pieceName], "utf8");
      const newBuf = Buffer.from(newPieces[pieceName], "utf8");
      const offset = firstDiffByteOffset(oldBuf, newBuf);
      if (offset !== -1) {
        const delta = newBuf.length - oldBuf.length;
        return {
          build,
          input_id: inputId,
          fp: computeFingerprint(oldName, pieceName, "content_diff", offset, delta),
          step: oldName,
          piece: pieceName,
          kind: "content_diff",
          offset,
          len_delta: delta,
        };
      }
    }
  }
  return null;
}

function splitCmd(cmd) {
  const args = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        args.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) args.push(current);
  return args;
}

function runAdapter(cmd, inputPath, timeoutSec = 30.0) {
  const argv = splitCmd(cmd);
  if (argv.length === 0) return [null, 1];
  const proc = spawnSync(argv[0], [...argv.slice(1), String(inputPath)], {
    encoding: "utf8",
    timeout: Math.round(timeoutSec * 1000),
    windowsHide: true,
  });
  if (proc.error && proc.error.code === "ETIMEDOUT") {
    return [null, TIMEOUT_DELTA];
  }
  if (proc.error) {
    return [null, 1];
  }
  if (proc.status !== 0) {
    return [null, proc.status ?? 1];
  }
  try {
    return [parseCheckpointPayload(proc.stdout), 0];
  } catch (_) {
    return [null, INVALID_JSON_DELTA];
  }
}

function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      if (entry.name.toLowerCase() === "readme.md") continue;
      results.push(full);
    }
  }
  return results.sort();
}

function hashInputId(filePath, corpusRoot) {
  const rel = path.relative(corpusRoot, filePath).split(path.sep).join("/");
  return crypto.createHash("sha256").update(Buffer.from(rel, "utf8")).digest("hex").slice(0, 12);
}

function sortKeys(obj) {
  const sorted = {};
  for (const k of Object.keys(obj).sort()) {
    sorted[k] = obj[k];
  }
  return sorted;
}

function loadGolden(goldenDir, corpusRoot, inputPath) {
  const rel = path.relative(corpusRoot, inputPath);
  let goldenPath = path.join(goldenDir, rel);
  if (!fs.existsSync(goldenPath) && fs.existsSync(`${goldenPath}.json`)) {
    goldenPath = `${goldenPath}.json`;
  }
  if (!fs.existsSync(goldenPath) || !fs.statSync(goldenPath).isFile()) {
    return [null, 1];
  }
  try {
    const raw = fs.readFileSync(goldenPath, "utf8");
    return [parseCheckpointPayload(raw), 0];
  } catch (_) {
    return [null, INVALID_JSON_DELTA];
  }
}

function compareCorpus({
  oldCmd = null,
  goldenDir = null,
  newCmd,
  corpusDir,
  outRecords,
  build,
  timeoutSec = 30.0,
}) {
  if (Boolean(oldCmd) === Boolean(goldenDir)) {
    throw new Error("Provide exactly one of --old-cmd or --golden");
  }
  if (goldenDir && (!fs.existsSync(goldenDir) || !fs.statSync(goldenDir).isDirectory())) {
    throw new Error(`Golden directory not found: ${goldenDir}`);
  }
  if (!fs.existsSync(corpusDir) || !fs.statSync(corpusDir).isDirectory()) {
    throw new Error(`Corpus directory not found: ${corpusDir}`);
  }
  const files = walkFiles(corpusDir);
  if (files.length === 0) {
    throw new Error(`Corpus directory contains no files: ${corpusDir}`);
  }

  const records = [];
  let matched = 0;

  for (const inputPath of files) {
    const inputId = hashInputId(inputPath, corpusDir);
    const [oldSteps, oldErr] = goldenDir
      ? loadGolden(goldenDir, corpusDir, inputPath)
      : runAdapter(oldCmd, inputPath, timeoutSec);
    if (oldSteps === null) {
      records.push({
        build,
        input_id: inputId,
        fp: computeFingerprint("__adapter__", "old", "adapter_error", -1, oldErr),
        step: "__adapter__",
        piece: "old",
        kind: "adapter_error",
        offset: -1,
        len_delta: oldErr,
      });
      continue;
    }

    const [newSteps, newErr] = runAdapter(newCmd, inputPath, timeoutSec);
    if (newSteps === null) {
      records.push({
        build,
        input_id: inputId,
        fp: computeFingerprint("__adapter__", "new", "adapter_error", -1, newErr),
        step: "__adapter__",
        piece: "new",
        kind: "adapter_error",
        offset: -1,
        len_delta: newErr,
      });
      continue;
    }

    const diff = comparePayloads(oldSteps, newSteps, { build, inputId });
    if (diff === null) {
      matched += 1;
    } else {
      records.push(diff);
    }
  }

  fs.mkdirSync(path.dirname(outRecords), { recursive: true });
  const lines = records.map((r) => JSON.stringify(sortKeys(r))).join("\n");
  fs.writeFileSync(outRecords, records.length > 0 ? lines + "\n" : "", "utf8");

  const total = files.length;
  const matchRate = Math.round((matched / total) * 1e6) / 1e6;
  const summary = {
    build,
    diff_records: records.length,
    match_rate: matchRate,
    matched_inputs: matched,
    total_inputs: total,
  };
  fs.writeFileSync(
    `${outRecords}.summary.json`,
    JSON.stringify(summary, null, 2) + "\n",
    "utf8"
  );
  return summary;
}

module.exports = {
  TIMEOUT_DELTA,
  INVALID_JSON_DELTA,
  computeFingerprint,
  firstDiffByteOffset,
  parseCheckpointPayload,
  comparePayloads,
  splitCmd,
  runAdapter,
  compareCorpus,
};
