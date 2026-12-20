"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const DEFAULT_INDEX_URL =
  "https://raw.githubusercontent.com/vanguard-lint/copybara/main/.well-known/agent-skills/index.json";
const BUNDLED_DIR = path.join(__dirname, "..", "bundled");
const CHECK_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MIGRATION_HOPS = 3;

function sha256Hex(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function normalizeDigest(d) {
  if (typeof d !== "string") return "";
  return d.startsWith("sha256:") ? d.slice(7).toLowerCase() : d.toLowerCase();
}

function resolveInstallDirs({ globalScope = false, agents = "auto", cwd = process.cwd(), homeDir = os.homedir() }) {
  const base = globalScope ? homeDir : cwd;
  const dirs = [];
  const add = (p) => {
    const r = path.resolve(p);
    if (!dirs.includes(r)) dirs.push(r);
  };
  const mode = String(agents || "auto").toLowerCase();
  if (mode === "all") {
    add(path.join(base, ".agents", "skills", "copybara"));
    add(path.join(base, ".claude", "skills", "copybara"));
    add(path.join(base, ".gemini", "skills", "copybara"));
  } else if (mode === "agents") {
    add(path.join(base, ".agents", "skills", "copybara"));
  } else if (mode === "claude") {
    add(path.join(base, ".claude", "skills", "copybara"));
  } else if (mode === "gemini") {
    add(path.join(base, ".gemini", "skills", "copybara"));
  } else if (mode === "auto") {
    add(path.join(base, ".agents", "skills", "copybara"));
    if (fs.existsSync(path.join(base, ".claude"))) {
      add(path.join(base, ".claude", "skills", "copybara"));
    }
  } else {
    throw new Error(`Invalid --agents value "${agents}" (expected: auto, all, agents, claude, gemini)`);
  }
  return dirs;
}

function getBundledSkill() {
  const p = path.join(BUNDLED_DIR, "SKILL.md");
  if (!fs.existsSync(p)) {
    throw new Error("Bundled SKILL.md not found in package");
  }
  const content = fs.readFileSync(p, "utf8");
  return { skill_md: content, skill_digest: `sha256:${sha256Hex(content)}` };
}

function printSkill({ cwd = process.cwd(), homeDir = os.homedir() } = {}) {
  const candidates = [
    path.join(cwd, ".agents", "skills", "copybara", "SKILL.md"),
    path.join(homeDir, ".agents", "skills", "copybara", "SKILL.md"),
    path.join(BUNDLED_DIR, "SKILL.md"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return { source: p, content: fs.readFileSync(p, "utf8") };
  }
  throw new Error("Copybara SKILL.md not found");
}

function readLocalMeta(dir) {
  const p = path.join(dir, ".skill-meta.json");
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

async function fetchResponse(url, { etag, timeoutMs = 10000, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") throw new Error("fetch not available in this Node runtime");
  const headers = { Accept: "application/json, text/plain, */*" };
  if (etag) headers["If-None-Match"] = etag;
  const opts = { headers };
  if (timeoutMs && typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    opts.signal = AbortSignal.timeout(timeoutMs);
  }
  const res = await fetchImpl(url, opts);
  if (res.status === 304) {
    return { notModified: true, etag: (res.headers && res.headers.get && res.headers.get("etag")) || etag || null, text: "" };
  }
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  const newEtag = res.headers && typeof res.headers.get === "function" ? res.headers.get("etag") : null;
  return { notModified: false, etag: newEtag || null, text: await res.text() };
}

async function fetchRemoteIndex(startUrl, { etag, timeoutMs = 10000, fetchImpl = globalThis.fetch } = {}) {
  let currentUrl = startUrl;
  const visited = new Set();
  for (let hop = 0; hop <= MAX_MIGRATION_HOPS; hop++) {
    if (visited.has(currentUrl)) throw new Error(`Migration cycle detected at ${currentUrl}`);
    visited.add(currentUrl);
    const res = await fetchResponse(currentUrl, { etag: hop === 0 ? etag : null, timeoutMs, fetchImpl });
    if (res.notModified) {
      return { indexUrl: currentUrl, migrated: false, notModified: true, etag: res.etag, index: null };
    }
    const parsed = JSON.parse(res.text);
    if (typeof parsed.migratedTo === "string" && parsed.migratedTo.trim().length > 0) {
      currentUrl = parsed.migratedTo.trim();
      continue;
    }
    return { indexUrl: currentUrl, migrated: currentUrl !== startUrl, notModified: false, etag: res.etag, index: parsed };
  }
  throw new Error(`Exceeded max migratedTo hops (${MAX_MIGRATION_HOPS})`);
}

function writeSkillDir(dir, payload, sourceIndex) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), payload.skill_md, "utf8");
  const now = new Date().toISOString();
  const meta = {
    name: "copybara",
    source_index: sourceIndex,
    digest: payload.skill_digest,
    etag: payload.etag || null,
    checked_at: now,
    updated_at: now,
  };
  fs.writeFileSync(path.join(dir, ".skill-meta.json"), JSON.stringify(meta, null, 2) + "\n", "utf8");
  return meta;
}

async function installSkill({ globalScope = false, agents = "auto", cwd = process.cwd(), homeDir = os.homedir() } = {}) {
  const dirs = resolveInstallDirs({ globalScope, agents, cwd, homeDir });
  const payload = getBundledSkill();
  for (const dir of dirs) writeSkillDir(dir, payload, DEFAULT_INDEX_URL);
  return { ok: true, source: "bundled", index_url: DEFAULT_INDEX_URL, digest: payload.skill_digest, installed_dirs: dirs };
}

async function updateSkill({ globalScope = false, agents = "auto", indexUrl, cwd = process.cwd(), homeDir = os.homedir(), fetchImpl = globalThis.fetch } = {}) {
  const dirs = resolveInstallDirs({ globalScope, agents, cwd, homeDir });
  const currentMeta = readLocalMeta(dirs[0]);
  const startUrl = indexUrl || currentMeta?.source_index || DEFAULT_INDEX_URL;
  const idxRes = await fetchRemoteIndex(startUrl, { fetchImpl });
  const entry = (idxRes.index?.skills || []).find((s) => s && s.name === "copybara");
  if (!entry || !entry.url || !entry.digest) {
    throw new Error(`Skill "copybara" with url and digest not found in ${idxRes.indexUrl}`);
  }
  const skillRes = await fetchResponse(entry.url, { fetchImpl });
  const actualHex = sha256Hex(skillRes.text);
  const expectedHex = normalizeDigest(entry.digest);
  if (!expectedHex || actualHex !== expectedHex) {
    throw new Error(`Digest mismatch for SKILL.md (expected sha256:${expectedHex}, got sha256:${actualHex})`);
  }
  const digest = `sha256:${actualHex}`;
  if (currentMeta && currentMeta.digest === digest && !idxRes.migrated) {
    return { ok: true, updated: false, reason: "up_to_date", index_url: idxRes.indexUrl, migrated: false, digest, installed_dirs: dirs };
  }
  for (const dir of dirs) {
    writeSkillDir(dir, { skill_md: skillRes.text, skill_digest: digest, etag: idxRes.etag }, idxRes.indexUrl);
  }
  return { ok: true, updated: true, reason: idxRes.migrated ? "migrated_and_updated" : "updated", index_url: idxRes.indexUrl, migrated: idxRes.migrated, digest, installed_dirs: dirs };
}

module.exports = {
  DEFAULT_INDEX_URL,
  CHECK_TTL_MS,
  sha256Hex,
  printSkill,
  installSkill,
  updateSkill,
};
