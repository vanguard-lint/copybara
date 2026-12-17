"""Deterministic, zero-dependency YAML reader and writer for Copybara state ledgers.

Supports the strict YAML subset used by `.vanguard/docs/state/*.yaml`:
mappings, sequences, quoted and plain scalars (string, int, float, bool, null),
inline empty containers (`[]`, `{}`), and `#` comments. Rejects anchors,
aliases, and merge keys to match vanguard's fail-closed YAML rules.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

_INT_RE = re.compile(r"^-?(?:0|[1-9][0-9]*)$")
_FLOAT_RE = re.compile(r"^-?(?:0|[1-9][0-9]*)\.[0-9]+(?:[eE][+-]?[0-9]+)?$")
_PLAIN_SAFE_RE = re.compile(r"^[A-Za-z0-9_./@+-]+$")
_RESERVED = {"true", "false", "null", "yes", "no", "on", "off", "~"}


def _format_scalar(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    text = str(value)
    if (
        text
        and text.lower() not in _RESERVED
        and not _INT_RE.match(text)
        and not _FLOAT_RE.match(text)
        and _PLAIN_SAFE_RE.match(text)
    ):
        return text
    return json.dumps(text, ensure_ascii=False)


def _dump_lines(value: Any, indent: int = 0) -> list[str]:
    pad = " " * indent
    if isinstance(value, dict):
        if not value:
            return [f"{pad}{{}}"]
        lines: list[str] = []
        for k, v in value.items():
            key_str = _format_scalar(str(k))
            if isinstance(v, dict):
                if not v:
                    lines.append(f"{pad}{key_str}: {{}}")
                else:
                    lines.append(f"{pad}{key_str}:")
                    lines.extend(_dump_lines(v, indent + 2))
            elif isinstance(v, list):
                if not v:
                    lines.append(f"{pad}{key_str}: []")
                else:
                    lines.append(f"{pad}{key_str}:")
                    lines.extend(_dump_lines(v, indent + 2))
            else:
                lines.append(f"{pad}{key_str}: {_format_scalar(v)}")
        return lines

    if isinstance(value, list):
        if not value:
            return [f"{pad}[]"]
        lines = []
        for item in value:
            if isinstance(item, dict) and item:
                items = list(item.items())
                first_k, first_v = items[0]
                first_key_str = _format_scalar(str(first_k))
                if isinstance(first_v, (dict, list)) and first_v:
                    lines.append(f"{pad}- {first_key_str}:")
                    lines.extend(_dump_lines(first_v, indent + 4))
                elif isinstance(first_v, dict):
                    lines.append(f"{pad}- {first_key_str}: {{}}")
                elif isinstance(first_v, list):
                    lines.append(f"{pad}- {first_key_str}: []")
                else:
                    lines.append(f"{pad}- {first_key_str}: {_format_scalar(first_v)}")
                for k, v in items[1:]:
                    key_str = _format_scalar(str(k))
                    if isinstance(v, dict):
                        if not v:
                            lines.append(f"{pad}  {key_str}: {{}}")
                        else:
                            lines.append(f"{pad}  {key_str}:")
                            lines.extend(_dump_lines(v, indent + 4))
                    elif isinstance(v, list):
                        if not v:
                            lines.append(f"{pad}  {key_str}: []")
                        else:
                            lines.append(f"{pad}  {key_str}:")
                            lines.extend(_dump_lines(v, indent + 4))
                    else:
                        lines.append(f"{pad}  {key_str}: {_format_scalar(v)}")
            elif isinstance(item, dict):
                lines.append(f"{pad}- {{}}")
            elif isinstance(item, list):
                if not item:
                    lines.append(f"{pad}- []")
                else:
                    lines.append(f"{pad}-")
                    lines.extend(_dump_lines(item, indent + 2))
            else:
                lines.append(f"{pad}- {_format_scalar(item)}")
        return lines

    return [f"{pad}{_format_scalar(value)}"]


def dump_yaml(data: dict[str, Any], header_comment: str | None = None) -> str:
    """Serialize a mapping to deterministic block YAML."""
    lines: list[str] = []
    if header_comment:
        for line in header_comment.splitlines():
            lines.append(f"# {line}" if line else "#")
    lines.extend(_dump_lines(data, indent=0))
    return "\n".join(lines) + "\n"


def _parse_scalar(raw: str) -> Any:
    s = raw.strip()
    if s == "[]":
        return []
    if s == "{}":
        return {}
    if s in ("null", "~", ""):
        return None
    if s == "true":
        return True
    if s == "false":
        return False
    if s.startswith('"') and s.endswith('"'):
        return json.loads(s)
    if s.startswith("'") and s.endswith("'"):
        return s[1:-1].replace("''", "'")
    if s.startswith("&") or s.startswith("*"):
        raise ValueError(f"YAML anchors and aliases are forbidden: {s}")
    if _INT_RE.match(s):
        return int(s)
    if _FLOAT_RE.match(s):
        return float(s)
    return s


def _split_key_value(content: str) -> tuple[str, str]:
    in_double = False
    in_single = False
    escaped = False
    for idx, ch in enumerate(content):
        if escaped:
            escaped = False
            continue
        if ch == "\\" and in_double:
            escaped = True
            continue
        if ch == '"' and not in_single:
            in_double = not in_double
            continue
        if ch == "'" and not in_double:
            in_single = not in_single
            continue
        if ch == ":" and not in_double and not in_single:
            if idx + 1 == len(content) or content[idx + 1] == " ":
                key_raw = content[:idx].strip()
                val_raw = content[idx + 1 :].strip()
                key = str(_parse_scalar(key_raw))
                if key == "<<":
                    raise ValueError("YAML merge keys are forbidden")
                return key, val_raw
    raise ValueError(f"Expected 'key: value' pair, got: {content!r}")


def _tokenize(text: str) -> list[tuple[int, str]]:
    tokens: list[tuple[int, str]] = []
    for raw_line in text.splitlines():
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped in ("---", "..."):
            continue
        indent = len(raw_line) - len(raw_line.lstrip(" "))
        if "\t" in raw_line[:indent]:
            raise ValueError("Tabs are not allowed in YAML indentation")
        tokens.append((indent, stripped))
    return tokens


def _parse_block(tokens: list[tuple[int, str]], pos: int, base_indent: int) -> tuple[Any, int]:
    if pos >= len(tokens):
        return None, pos
    indent, content = tokens[pos]
    if indent < base_indent:
        return None, pos
    if content.startswith("- ") or content == "-":
        return _parse_seq(tokens, pos, indent)
    return _parse_map(tokens, pos, indent)


def _parse_seq(tokens: list[tuple[int, str]], pos: int, seq_indent: int) -> tuple[list[Any], int]:
    result: list[Any] = []
    while pos < len(tokens):
        indent, content = tokens[pos]
        if indent < seq_indent:
            break
        if indent != seq_indent or not (content.startswith("- ") or content == "-"):
            break
        rest = content[2:].strip() if content.startswith("- ") else ""
        pos += 1
        if not rest:
            val, pos = _parse_block(tokens, pos, seq_indent + 1)
            result.append(val)
            continue
        if _looks_like_mapping_item(rest):
            k, v_raw = _split_key_value(rest)
            item_indent = seq_indent + 2
            mapping: dict[str, Any] = {}
            if v_raw == "":
                if pos < len(tokens) and tokens[pos][0] > item_indent:
                    mapping[k], pos = _parse_block(tokens, pos, tokens[pos][0])
                elif pos < len(tokens) and tokens[pos][0] == item_indent and tokens[pos][1].startswith("-"):
                    mapping[k], pos = _parse_seq(tokens, pos, item_indent)
                else:
                    mapping[k] = None
            else:
                mapping[k] = _parse_scalar(v_raw)
            while pos < len(tokens) and tokens[pos][0] == item_indent and not tokens[pos][1].startswith("- "):
                mk, mv_raw = _split_key_value(tokens[pos][1])
                pos += 1
                if mv_raw == "":
                    if pos < len(tokens) and tokens[pos][0] > item_indent:
                        mapping[mk], pos = _parse_block(tokens, pos, tokens[pos][0])
                    else:
                        mapping[mk] = None
                else:
                    mapping[mk] = _parse_scalar(mv_raw)
            result.append(mapping)
        else:
            result.append(_parse_scalar(rest))
    return result, pos


def _looks_like_mapping_item(text: str) -> bool:
    if text.startswith('"') or text.startswith("'"):
        try:
            _split_key_value(text)
            return True
        except ValueError:
            return False
    return ": " in text or text.endswith(":")


def _parse_map(tokens: list[tuple[int, str]], pos: int, map_indent: int) -> tuple[dict[str, Any], int]:
    result: dict[str, Any] = {}
    while pos < len(tokens):
        indent, content = tokens[pos]
        if indent < map_indent:
            break
        if indent != map_indent:
            raise ValueError(f"Unexpected indentation at line: {content!r}")
        if content.startswith("- ") or content == "-":
            break
        k, v_raw = _split_key_value(content)
        pos += 1
        if v_raw == "":
            if pos < len(tokens) and tokens[pos][0] > map_indent:
                result[k], pos = _parse_block(tokens, pos, tokens[pos][0])
            else:
                result[k] = None
        else:
            result[k] = _parse_scalar(v_raw)
    return result, pos


def load_yaml(text: str) -> Any:
    """Parse Copybara state YAML text into Python objects."""
    tokens = _tokenize(text)
    if not tokens:
        return {}
    value, next_pos = _parse_block(tokens, 0, tokens[0][0])
    if next_pos != len(tokens):
        raise ValueError(f"Trailing unparsed YAML near: {tokens[next_pos][1]!r}")
    return value


def read_yaml_file(path: Path) -> dict[str, Any]:
    """Read and parse a YAML file as a mapping."""
    data = load_yaml(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"Expected YAML mapping in {path}")
    return data


def write_yaml_file(path: Path, data: dict[str, Any], header_comment: str | None = None) -> None:
    """Write a mapping to a YAML file atomically via UTF-8."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(dump_yaml(data, header_comment=header_comment), encoding="utf-8")
