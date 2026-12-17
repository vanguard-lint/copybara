"""Append-only review memory ledger backed by `.vanguard/docs/state/memory.yaml`."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .yaml_io import read_yaml_file, write_yaml_file

DEFAULT_MEMORY_LEDGER = Path(".vanguard/docs/state/memory.yaml")


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_memory(path: Path = DEFAULT_MEMORY_LEDGER) -> dict[str, Any]:
    """Load the review memory ledger."""
    if not path.exists():
        return {
            "id": "memory",
            "schema": "memory-ledger",
            "schema_version": 1,
            "entries": [],
        }
    data = read_yaml_file(path)
    if not isinstance(data.get("entries"), list):
        raise ValueError(f"Invalid entries list in {path}")
    return data


def save_memory(data: dict[str, Any], path: Path = DEFAULT_MEMORY_LEDGER) -> None:
    """Persist the review memory ledger in deterministic YAML."""
    write_yaml_file(
        path,
        data,
        header_comment="Copybara review memory ledger — managed by `copybara memory`.",
    )


def add_entry(
    *,
    title: str,
    decision: str,
    reason: str,
    correct_pattern: str,
    fingerprints: list[str] | None = None,
    tags: list[str] | None = None,
    promoted_to: str = "",
    memory_path: Path = DEFAULT_MEMORY_LEDGER,
) -> dict[str, Any]:
    """Append a new human review decision to the memory ledger."""
    ledger = load_memory(memory_path)
    next_num = len(ledger["entries"]) + 1
    entry: dict[str, Any] = {
        "entry_id": f"MEM-{next_num:04d}",
        "recorded_at": _utc_now(),
        "title": title,
        "decision": decision,
        "reason": reason,
        "correct_pattern": correct_pattern,
        "fingerprints": list(fingerprints or []),
        "tags": list(tags or []),
    }
    if promoted_to:
        entry["promoted_to"] = promoted_to
    ledger["entries"].append(entry)
    save_memory(ledger, memory_path)
    return entry


def search_entries(
    *,
    query: str = "",
    fp: str = "",
    memory_path: Path = DEFAULT_MEMORY_LEDGER,
) -> list[dict[str, Any]]:
    """Find memory entries matching a fingerprint or case-insensitive substring."""
    ledger = load_memory(memory_path)
    q = query.strip().lower()
    matches: list[dict[str, Any]] = []
    for entry in ledger["entries"]:
        if fp and fp not in entry.get("fingerprints", []):
            continue
        if q:
            haystack = " ".join(
                [
                    str(entry.get("title", "")),
                    str(entry.get("decision", "")),
                    str(entry.get("reason", "")),
                    str(entry.get("correct_pattern", "")),
                    " ".join(entry.get("tags", [])),
                ]
            ).lower()
            if q not in haystack:
                continue
        matches.append(entry)
    return matches


def format_rules(memory_path: Path = DEFAULT_MEMORY_LEDGER) -> str:
    """Render all memory entries as concise Markdown rules for AGENTS.md."""
    ledger = load_memory(memory_path)
    if not ledger["entries"]:
        return "No memory entries recorded.\n"
    lines: list[str] = []
    for entry in ledger["entries"]:
        lines.append(
            f"- **{entry['entry_id']} ({entry['title']})**: "
            f"{entry['correct_pattern']} (Reason: {entry['reason']})"
        )
    return "\n".join(lines) + "\n"
