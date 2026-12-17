"use strict";

/**
 * Deterministic, zero-dependency YAML reader and writer for Copybara state ledgers.
 * Rejects anchors, aliases, and merge keys to match vanguard's fail-closed YAML rules.
 */

const fs = require("fs");
const path = require("path");

const INT_RE = /^-?(?:0|[1-9][0-9]*)$/;
const FLOAT_RE = /^-?(?:0|[1-9][0-9]*)\.[0-9]+(?:[eE][+-]?[0-9]+)?$/;
const PLAIN_SAFE_RE = /^[A-Za-z0-9_./@+-]+$/;
const RESERVED = new Set(["true", "false", "null", "yes", "no", "on", "off", "~"]);

function formatScalar(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  const text = String(value);
  if (
    text &&
    !RESERVED.has(text.toLowerCase()) &&
    !INT_RE.test(text) &&
    !FLOAT_RE.test(text) &&
    PLAIN_SAFE_RE.test(text)
  ) {
    return text;
  }
  return JSON.stringify(text);
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function dumpLines(value, indent = 0) {
  const pad = " ".repeat(indent);
  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return [`${pad}{}`];
    const lines = [];
    for (const [k, v] of entries) {
      const keyStr = formatScalar(String(k));
      if (isPlainObject(v)) {
        if (Object.keys(v).length === 0) {
          lines.push(`${pad}${keyStr}: {}`);
        } else {
          lines.push(`${pad}${keyStr}:`);
          lines.push(...dumpLines(v, indent + 2));
        }
      } else if (Array.isArray(v)) {
        if (v.length === 0) {
          lines.push(`${pad}${keyStr}: []`);
        } else {
          lines.push(`${pad}${keyStr}:`);
          lines.push(...dumpLines(v, indent + 2));
        }
      } else {
        lines.push(`${pad}${keyStr}: ${formatScalar(v)}`);
      }
    }
    return lines;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return [`${pad}[]`];
    const lines = [];
    for (const item of value) {
      if (isPlainObject(item) && Object.keys(item).length > 0) {
        const entries = Object.entries(item);
        const [firstK, firstV] = entries[0];
        const firstKeyStr = formatScalar(String(firstK));
        if (isPlainObject(firstV) && Object.keys(firstV).length > 0) {
          lines.push(`${pad}- ${firstKeyStr}:`);
          lines.push(...dumpLines(firstV, indent + 4));
        } else if (Array.isArray(firstV) && firstV.length > 0) {
          lines.push(`${pad}- ${firstKeyStr}:`);
          lines.push(...dumpLines(firstV, indent + 4));
        } else if (isPlainObject(firstV)) {
          lines.push(`${pad}- ${firstKeyStr}: {}`);
        } else if (Array.isArray(firstV)) {
          lines.push(`${pad}- ${firstKeyStr}: []`);
        } else {
          lines.push(`${pad}- ${firstKeyStr}: ${formatScalar(firstV)}`);
        }
        for (const [k, v] of entries.slice(1)) {
          const keyStr = formatScalar(String(k));
          if (isPlainObject(v)) {
            if (Object.keys(v).length === 0) {
              lines.push(`${pad}  ${keyStr}: {}`);
            } else {
              lines.push(`${pad}  ${keyStr}:`);
              lines.push(...dumpLines(v, indent + 4));
            }
          } else if (Array.isArray(v)) {
            if (v.length === 0) {
              lines.push(`${pad}  ${keyStr}: []`);
            } else {
              lines.push(`${pad}  ${keyStr}:`);
              lines.push(...dumpLines(v, indent + 4));
            }
          } else {
            lines.push(`${pad}  ${keyStr}: ${formatScalar(v)}`);
          }
        }
      } else if (isPlainObject(item)) {
        lines.push(`${pad}- {}`);
      } else if (Array.isArray(item)) {
        if (item.length === 0) {
          lines.push(`${pad}- []`);
        } else {
          lines.push(`${pad}-`);
          lines.push(...dumpLines(item, indent + 2));
        }
      } else {
        lines.push(`${pad}- ${formatScalar(item)}`);
      }
    }
    return lines;
  }

  return [`${pad}${formatScalar(value)}`];
}

function dumpYaml(data, headerComment = null) {
  const lines = [];
  if (headerComment) {
    for (const line of headerComment.split(/\r?\n/)) {
      lines.push(line ? `# ${line}` : "#");
    }
  }
  lines.push(...dumpLines(data, 0));
  return lines.join("\n") + "\n";
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === "[]") return [];
  if (s === "{}") return {};
  if (s === "null" || s === "~" || s === "") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (s.startsWith('"') && s.endsWith('"')) return JSON.parse(s);
  if (s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith("&") || s.startsWith("*")) {
    throw new Error(`YAML anchors and aliases are forbidden: ${s}`);
  }
  if (INT_RE.test(s)) return parseInt(s, 10);
  if (FLOAT_RE.test(s)) return parseFloat(s);
  return s;
}

function splitKeyValue(content) {
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inDouble) {
      escaped = true;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === ":" && !inDouble && !inSingle) {
      if (i + 1 === content.length || content[i + 1] === " ") {
        const keyRaw = content.slice(0, i).trim();
        const valRaw = content.slice(i + 1).trim();
        const key = String(parseScalar(keyRaw));
        if (key === "<<") throw new Error("YAML merge keys are forbidden");
        return [key, valRaw];
      }
    }
  }
  throw new Error(`Expected 'key: value' pair, got: ${JSON.stringify(content)}`);
}

function looksLikeMappingItem(text) {
  if (text.startsWith('"') || text.startsWith("'")) {
    try {
      splitKeyValue(text);
      return true;
    } catch (_) {
      return false;
    }
  }
  return text.includes(": ") || text.endsWith(":");
}

function tokenize(text) {
  const tokens = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const stripped = rawLine.trim();
    if (!stripped || stripped.startsWith("#")) continue;
    if (stripped === "---" || stripped === "...") continue;
    const indent = rawLine.length - rawLine.replace(/^ +/, "").length;
    if (rawLine.slice(0, indent).includes("\t")) {
      throw new Error("Tabs are not allowed in YAML indentation");
    }
    tokens.push([indent, stripped]);
  }
  return tokens;
}

function parseBlock(tokens, pos, baseIndent) {
  if (pos >= tokens.length) return [null, pos];
  const [indent, content] = tokens[pos];
  if (indent < baseIndent) return [null, pos];
  if (content.startsWith("- ") || content === "-") {
    return parseSeq(tokens, pos, indent);
  }
  return parseMap(tokens, pos, indent);
}

function parseSeq(tokens, pos, seqIndent) {
  const result = [];
  while (pos < tokens.length) {
    const [indent, content] = tokens[pos];
    if (indent < seqIndent) break;
    if (indent !== seqIndent || !(content.startsWith("- ") || content === "-")) {
      break;
    }
    const rest = content.startsWith("- ") ? content.slice(2).trim() : "";
    pos += 1;
    if (!rest) {
      const [val, nextPos] = parseBlock(tokens, pos, seqIndent + 1);
      pos = nextPos;
      result.push(val);
      continue;
    }
    if (looksLikeMappingItem(rest)) {
      const [k, vRaw] = splitKeyValue(rest);
      const itemIndent = seqIndent + 2;
      const mapping = {};
      if (vRaw === "") {
        if (pos < tokens.length && tokens[pos][0] > itemIndent) {
          const [val, nextPos] = parseBlock(tokens, pos, tokens[pos][0]);
          mapping[k] = val;
          pos = nextPos;
        } else if (
          pos < tokens.length &&
          tokens[pos][0] === itemIndent &&
          tokens[pos][1].startsWith("-")
        ) {
          const [val, nextPos] = parseSeq(tokens, pos, itemIndent);
          mapping[k] = val;
          pos = nextPos;
        } else {
          mapping[k] = null;
        }
      } else {
        mapping[k] = parseScalar(vRaw);
      }
      while (
        pos < tokens.length &&
        tokens[pos][0] === itemIndent &&
        !tokens[pos][1].startsWith("- ")
      ) {
        const [mk, mvRaw] = splitKeyValue(tokens[pos][1]);
        pos += 1;
        if (mvRaw === "") {
          if (pos < tokens.length && tokens[pos][0] > itemIndent) {
            const [val, nextPos] = parseBlock(tokens, pos, tokens[pos][0]);
            mapping[mk] = val;
            pos = nextPos;
          } else {
            mapping[mk] = null;
          }
        } else {
          mapping[mk] = parseScalar(mvRaw);
        }
      }
      result.push(mapping);
    } else {
      result.push(parseScalar(rest));
    }
  }
  return [result, pos];
}

function parseMap(tokens, pos, mapIndent) {
  const result = {};
  while (pos < tokens.length) {
    const [indent, content] = tokens[pos];
    if (indent < mapIndent) break;
    if (indent !== mapIndent) {
      throw new Error(`Unexpected indentation at line: ${JSON.stringify(content)}`);
    }
    if (content.startsWith("- ") || content === "-") break;
    const [k, vRaw] = splitKeyValue(content);
    pos += 1;
    if (vRaw === "") {
      if (pos < tokens.length && tokens[pos][0] > mapIndent) {
        const [val, nextPos] = parseBlock(tokens, pos, tokens[pos][0]);
        result[k] = val;
        pos = nextPos;
      } else {
        result[k] = null;
      }
    } else {
      result[k] = parseScalar(vRaw);
    }
  }
  return [result, pos];
}

function loadYaml(text) {
  const tokens = tokenize(text);
  if (tokens.length === 0) return {};
  const [value, nextPos] = parseBlock(tokens, 0, tokens[0][0]);
  if (nextPos !== tokens.length) {
    throw new Error(
      `Trailing unparsed YAML near: ${JSON.stringify(tokens[nextPos][1])}`
    );
  }
  return value;
}

function readYamlFile(filePath) {
  const data = loadYaml(fs.readFileSync(filePath, "utf8"));
  if (!isPlainObject(data)) {
    throw new Error(`Expected YAML mapping in ${filePath}`);
  }
  return data;
}

function writeYamlFile(filePath, data, headerComment = null) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, dumpYaml(data, headerComment), "utf8");
}

module.exports = { dumpYaml, loadYaml, readYamlFile, writeYamlFile };
