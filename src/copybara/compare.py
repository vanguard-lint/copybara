"""Stage-by-stage checkpoint comparator producing shape-only diff records.

Never writes raw corpus inputs or adapter output payloads into diff records.
Every diff record carries only step name, piece name, diff kind, first
differing byte offset, length delta, and deterministic 16-hex SHA-256
fingerprint.
"""

from __future__ import annotations

import hashlib
import json
import shlex
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

TIMEOUT_DELTA = -999
INVALID_JSON_DELTA = -998


@dataclass(frozen=True)
class DiffRecord:
    """Shape-only diff record for one corpus input."""

    build: str
    input_id: str
    fp: str
    step: str
    piece: str
    kind: str
    offset: int
    len_delta: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "build": self.build,
            "input_id": self.input_id,
            "fp": self.fp,
            "step": self.step,
            "piece": self.piece,
            "kind": self.kind,
            "offset": self.offset,
            "len_delta": self.len_delta,
        }


def compute_fingerprint(
    step: str, piece: str, kind: str, offset: int, len_delta: int
) -> str:
    """Compute deterministic 16-hex SHA-256 fingerprint from diff shape."""
    raw = f"{step}|{piece}|{kind}|{offset}|{len_delta}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:16]


def first_diff_byte_offset(old_bytes: bytes, new_bytes: bytes) -> int:
    """Return the index of the first differing byte, or -1 if identical."""
    limit = min(len(old_bytes), len(new_bytes))
    for idx in range(limit):
        if old_bytes[idx] != new_bytes[idx]:
            return idx
    if len(old_bytes) != len(new_bytes):
        return limit
    return -1


def parse_checkpoint_payload(raw_stdout: str) -> list[tuple[str, dict[str, str]]]:
    """Validate and normalize adapter JSON output into ordered (step, pieces) pairs."""
    parsed = json.loads(raw_stdout)
    if not isinstance(parsed, dict) or not isinstance(parsed.get("steps"), list):
        raise ValueError("Adapter JSON must be an object with a 'steps' list")
    normalized: list[tuple[str, dict[str, str]]] = []
    for entry in parsed["steps"]:
        if not isinstance(entry, dict) or not isinstance(entry.get("name"), str):
            raise ValueError("Each step must be an object with string 'name'")
        pieces_raw = entry.get("pieces")
        if isinstance(pieces_raw, dict):
            pieces = {str(k): str(v) for k, v in pieces_raw.items()}
        elif isinstance(pieces_raw, list):
            pieces = {f"piece_{i}": str(v) for i, v in enumerate(pieces_raw)}
        else:
            raise ValueError("Step 'pieces' must be a mapping or list")
        normalized.append((entry["name"], pieces))
    return normalized


def compare_payloads(
    old_steps: list[tuple[str, dict[str, str]]],
    new_steps: list[tuple[str, dict[str, str]]],
    *,
    build: str,
    input_id: str,
) -> DiffRecord | None:
    """Compare two normalized checkpoint sequences and return the first shape diff."""
    max_len = max(len(old_steps), len(new_steps))
    for idx in range(max_len):
        if idx >= len(new_steps):
            step_name, old_pieces = old_steps[idx]
            delta = -len(old_pieces)
            return DiffRecord(
                build=build,
                input_id=input_id,
                fp=compute_fingerprint(step_name, "", "missing_step", -1, delta),
                step=step_name,
                piece="",
                kind="missing_step",
                offset=-1,
                len_delta=delta,
            )
        if idx >= len(old_steps):
            step_name, new_pieces = new_steps[idx]
            delta = len(new_pieces)
            return DiffRecord(
                build=build,
                input_id=input_id,
                fp=compute_fingerprint(step_name, "", "extra_step", -1, delta),
                step=step_name,
                piece="",
                kind="extra_step",
                offset=-1,
                len_delta=delta,
            )

        old_name, old_pieces = old_steps[idx]
        new_name, new_pieces = new_steps[idx]
        if old_name != new_name:
            delta = -len(old_pieces)
            return DiffRecord(
                build=build,
                input_id=input_id,
                fp=compute_fingerprint(old_name, "", "missing_step", -1, delta),
                step=old_name,
                piece="",
                kind="missing_step",
                offset=-1,
                len_delta=delta,
            )

        all_pieces = sorted(set(old_pieces.keys()) | set(new_pieces.keys()))
        for piece_name in all_pieces:
            if piece_name not in new_pieces:
                delta = -len(old_pieces[piece_name].encode("utf-8"))
                return DiffRecord(
                    build=build,
                    input_id=input_id,
                    fp=compute_fingerprint(
                        old_name, piece_name, "missing_piece", -1, delta
                    ),
                    step=old_name,
                    piece=piece_name,
                    kind="missing_piece",
                    offset=-1,
                    len_delta=delta,
                )
            if piece_name not in old_pieces:
                delta = len(new_pieces[piece_name].encode("utf-8"))
                return DiffRecord(
                    build=build,
                    input_id=input_id,
                    fp=compute_fingerprint(
                        old_name, piece_name, "extra_piece", -1, delta
                    ),
                    step=old_name,
                    piece=piece_name,
                    kind="extra_piece",
                    offset=-1,
                    len_delta=delta,
                )

            old_b = old_pieces[piece_name].encode("utf-8")
            new_b = new_pieces[piece_name].encode("utf-8")
            offset = first_diff_byte_offset(old_b, new_b)
            if offset != -1:
                delta = len(new_b) - len(old_b)
                return DiffRecord(
                    build=build,
                    input_id=input_id,
                    fp=compute_fingerprint(
                        old_name, piece_name, "content_diff", offset, delta
                    ),
                    step=old_name,
                    piece=piece_name,
                    kind="content_diff",
                    offset=offset,
                    len_delta=delta,
                )
    return None


def _split_cmd(cmd: str) -> list[str]:
    parts = shlex.split(cmd, posix=False)
    return [p[1:-1] if len(p) >= 2 and p[0] == p[-1] and p[0] in ("'", '"') else p for p in parts]


def run_adapter(
    cmd: str, input_path: Path, *, timeout_sec: float = 30.0
) -> tuple[list[tuple[str, dict[str, str]]] | None, int]:
    """Execute one checkpoint adapter via argv (no shell) and parse its JSON output."""
    argv = _split_cmd(cmd) + [str(input_path)]
    try:
        proc = subprocess.run(
            argv,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_sec,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return None, TIMEOUT_DELTA
    if proc.returncode != 0:
        return None, proc.returncode
    try:
        return parse_checkpoint_payload(proc.stdout), 0
    except (json.JSONDecodeError, ValueError):
        return None, INVALID_JSON_DELTA


def _hash_input_id(path: Path, corpus_root: Path) -> str:
    rel = path.relative_to(corpus_root).as_posix()
    return hashlib.sha256(rel.encode("utf-8")).hexdigest()[:12]


def compare_corpus(
    *,
    old_cmd: str,
    new_cmd: str,
    corpus_dir: Path,
    out_records: Path,
    build: str,
    timeout_sec: float = 30.0,
) -> dict[str, Any]:
    """Run old and new adapters across every file in corpus_dir and write shape-only records."""
    if not corpus_dir.is_dir():
        raise FileNotFoundError(f"Corpus directory not found: {corpus_dir}")
    files = sorted(p for p in corpus_dir.rglob("*") if p.is_file())
    if not files:
        raise ValueError(f"Corpus directory contains no files: {corpus_dir}")

    records: list[DiffRecord] = []
    matched = 0
    for input_path in files:
        input_id = _hash_input_id(input_path, corpus_dir)
        old_steps, old_err = run_adapter(old_cmd, input_path, timeout_sec=timeout_sec)
        if old_steps is None:
            records.append(
                DiffRecord(
                    build=build,
                    input_id=input_id,
                    fp=compute_fingerprint(
                        "__adapter__", "old", "adapter_error", -1, old_err
                    ),
                    step="__adapter__",
                    piece="old",
                    kind="adapter_error",
                    offset=-1,
                    len_delta=old_err,
                )
            )
            continue

        new_steps, new_err = run_adapter(new_cmd, input_path, timeout_sec=timeout_sec)
        if new_steps is None:
            records.append(
                DiffRecord(
                    build=build,
                    input_id=input_id,
                    fp=compute_fingerprint(
                        "__adapter__", "new", "adapter_error", -1, new_err
                    ),
                    step="__adapter__",
                    piece="new",
                    kind="adapter_error",
                    offset=-1,
                    len_delta=new_err,
                )
            )
            continue

        diff = compare_payloads(old_steps, new_steps, build=build, input_id=input_id)
        if diff is None:
            matched += 1
        else:
            records.append(diff)

    out_records.parent.mkdir(parents=True, exist_ok=True)
    with out_records.open("w", encoding="utf-8") as fh:
        for rec in records:
            fh.write(json.dumps(rec.to_dict(), sort_keys=True) + "\n")

    total = len(files)
    match_rate = round(matched / total, 6)
    summary = {
        "build": build,
        "total_inputs": total,
        "matched_inputs": matched,
        "diff_records": len(records),
        "match_rate": match_rate,
    }
    summary_path = Path(f"{out_records}.summary.json")
    summary_path.write_text(json.dumps(summary, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return summary
