"""Fingerprint triage and build match-rate management backed by vanguard YAML ledgers."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .yaml_io import read_yaml_file, write_yaml_file

VALID_STATUSES = frozenset(
    {"open", "in_progress", "resolved", "intentional", "wontfix", "reopened"}
)
ACTIVE_STATUSES = frozenset({"open", "in_progress", "reopened"})

DEFAULT_FP_LEDGER = Path(".vanguard/docs/state/fingerprints.yaml")
DEFAULT_BUILD_LEDGER = Path(".vanguard/docs/state/builds.yaml")


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_fingerprints(path: Path = DEFAULT_FP_LEDGER) -> dict[str, Any]:
    """Load the vanguard-managed fingerprints ledger."""
    if not path.exists():
        return {
            "id": "fingerprints",
            "schema": "fingerprint-ledger",
            "schema_version": 1,
            "fingerprints": [],
        }
    data = read_yaml_file(path)
    if not isinstance(data.get("fingerprints"), list):
        raise ValueError(f"Invalid fingerprints list in {path}")
    return data


def save_fingerprints(data: dict[str, Any], path: Path = DEFAULT_FP_LEDGER) -> None:
    """Persist the fingerprints ledger in deterministic YAML."""
    write_yaml_file(
        path,
        data,
        header_comment="Copybara fingerprint ledger — managed by `copybara triage`.",
    )


def load_builds(path: Path = DEFAULT_BUILD_LEDGER) -> dict[str, Any]:
    """Load the vanguard-managed build metrics ledger."""
    if not path.exists():
        return {
            "id": "builds",
            "schema": "build-metrics",
            "schema_version": 1,
            "builds": [],
        }
    data = read_yaml_file(path)
    if not isinstance(data.get("builds"), list):
        raise ValueError(f"Invalid builds list in {path}")
    return data


def save_builds(data: dict[str, Any], path: Path = DEFAULT_BUILD_LEDGER) -> None:
    """Persist the build metrics ledger in deterministic YAML."""
    write_yaml_file(
        path,
        data,
        header_comment="Copybara build match-rate ledger — managed by `copybara triage`.",
    )


def ingest_records(
    records_path: Path,
    *,
    fp_ledger_path: Path = DEFAULT_FP_LEDGER,
    build_ledger_path: Path = DEFAULT_BUILD_LEDGER,
    summary_path: Path | None = None,
    scope_note: str = "",
) -> dict[str, Any]:
    """Ingest shape-only diff records, update fingerprints and build match-rate ledgers."""
    if not records_path.is_file():
        raise FileNotFoundError(f"Diff records file not found: {records_path}")

    raw_records: list[dict[str, Any]] = []
    for line in records_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        raw_records.append(json.loads(line))

    summary_data: dict[str, Any] = {}
    resolved_summary = summary_path or Path(f"{records_path}.summary.json")
    if resolved_summary.is_file():
        summary_data = json.loads(resolved_summary.read_text(encoding="utf-8"))

    ledger = load_fingerprints(fp_ledger_path)
    by_fp: dict[str, dict[str, Any]] = {
        item["fp"]: item for item in ledger["fingerprints"]
    }

    build_label = str(
        summary_data.get("build")
        or (raw_records[0]["build"] if raw_records else "unknown")
    )

    new_fps: list[str] = []
    reopened_fps: list[str] = []
    seen_in_build: dict[str, int] = {}

    for rec in raw_records:
        fp = str(rec["fp"])
        rec_build = str(rec.get("build") or build_label)
        seen_in_build[fp] = seen_in_build.get(fp, 0) + 1
        if fp not in by_fp:
            entry: dict[str, Any] = {
                "fp": fp,
                "step": str(rec["step"]),
                "piece": str(rec.get("piece", "")),
                "kind": str(rec["kind"]),
                "offset": int(rec.get("offset", -1)),
                "len_delta": int(rec.get("len_delta", 0)),
                "status": "open",
                "first_seen_build": rec_build,
                "last_seen_build": rec_build,
                "total_count": 1,
                "builds": {rec_build: 1},
            }
            by_fp[fp] = entry
            ledger["fingerprints"].append(entry)
            new_fps.append(fp)
        else:
            entry = by_fp[fp]
            entry["last_seen_build"] = rec_build
            entry["total_count"] = int(entry["total_count"]) + 1
            builds_map = entry.setdefault("builds", {})
            builds_map[rec_build] = int(builds_map.get(rec_build, 0)) + 1
            if entry["status"] == "resolved":
                entry["status"] = "reopened"
                if fp not in reopened_fps:
                    reopened_fps.append(fp)

    # Sort deterministically by descending total_count, then fp
    ledger["fingerprints"].sort(key=lambda e: (-int(e["total_count"]), e["fp"]))
    save_fingerprints(ledger, fp_ledger_path)

    build_ledger = load_builds(build_ledger_path)
    total_inputs = int(summary_data.get("total_inputs", len(raw_records)))
    matched_inputs = int(summary_data.get("matched_inputs", 0))
    match_rate = float(
        summary_data.get(
            "match_rate",
            round(matched_inputs / total_inputs, 6) if total_inputs else 1.0,
        )
    )
    build_entry: dict[str, Any] = {
        "build": build_label,
        "recorded_at": _utc_now(),
        "total_inputs": total_inputs,
        "matched_inputs": matched_inputs,
        "match_rate": match_rate,
        "diff_records": len(raw_records),
        "new_fingerprints": len(new_fps),
        "reopened_fingerprints": len(reopened_fps),
    }
    if scope_note:
        build_entry["scope_note"] = scope_note
    build_ledger["builds"].append(build_entry)
    save_builds(build_ledger, build_ledger_path)

    return {
        "build": build_label,
        "ingested_records": len(raw_records),
        "new_fingerprints": new_fps,
        "reopened_fingerprints": reopened_fps,
        "match_rate": match_rate,
    }


def mark_fingerprint(
    fp: str,
    status: str,
    *,
    note: str = "",
    fp_ledger_path: Path = DEFAULT_FP_LEDGER,
) -> dict[str, Any]:
    """Transition a fingerprint to a valid lifecycle status."""
    if status not in VALID_STATUSES:
        raise ValueError(
            f"Invalid status {status!r}; expected one of {sorted(VALID_STATUSES)}"
        )
    ledger = load_fingerprints(fp_ledger_path)
    for item in ledger["fingerprints"]:
        if item["fp"] == fp:
            item["status"] = status
            if note:
                item["note"] = note
            save_fingerprints(ledger, fp_ledger_path)
            return item
    raise KeyError(f"Fingerprint not found: {fp}")


def summarize_status(fp_ledger_path: Path = DEFAULT_FP_LEDGER) -> dict[str, Any]:
    """Return counts by status and active fingerprint rows."""
    ledger = load_fingerprints(fp_ledger_path)
    counts: dict[str, int] = {s: 0 for s in sorted(VALID_STATUSES)}
    active: list[dict[str, Any]] = []
    for item in ledger["fingerprints"]:
        st = str(item["status"])
        counts[st] = counts.get(st, 0) + 1
        if st in ACTIVE_STATUSES:
            active.append(item)
    return {
        "total": len(ledger["fingerprints"]),
        "counts": counts,
        "active": active,
    }


def report_fingerprint(fp: str, fp_ledger_path: Path = DEFAULT_FP_LEDGER) -> dict[str, Any]:
    """Return per-build occurrence breakdown for one fingerprint."""
    ledger = load_fingerprints(fp_ledger_path)
    for item in ledger["fingerprints"]:
        if item["fp"] == fp:
            return item
    raise KeyError(f"Fingerprint not found: {fp}")
