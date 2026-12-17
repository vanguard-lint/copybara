"""Vanguard-coupled orchestration gate and two-way moving-target merge check."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from typing import Any

from .triage import (
    ACTIVE_STATUSES,
    DEFAULT_BUILD_LEDGER,
    DEFAULT_FP_LEDGER,
    load_builds,
    load_fingerprints,
)


def run_vanguard_check(
    *,
    workdir: Path = Path("."),
    strict: bool = False,
    vanguard_bin: str = "vanguard",
) -> dict[str, Any]:
    """Invoke `vanguard check --format json` read-only and parse its envelope."""
    resolved = shutil.which(vanguard_bin) or vanguard_bin
    argv = [resolved, "check", "--format", "json"]
    if strict:
        argv.append("--strict")
    try:
        proc = subprocess.run(
            argv,
            cwd=str(workdir),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            check=False,
        )
    except FileNotFoundError as exc:
        raise RuntimeError(f"vanguard CLI not found: {vanguard_bin}") from exc

    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError(
            f"vanguard check did not return valid JSON (rc={proc.returncode}): {proc.stderr.strip()}"
        ) from exc

    return {
        "returncode": proc.returncode,
        "exit_bits": int(payload.get("exit_bits", proc.returncode)),
        "documents": payload.get("documents", []),
        "raw": payload,
    }


def evaluate_gate(
    *,
    workdir: Path = Path("."),
    fp_ledger_path: Path = DEFAULT_FP_LEDGER,
    build_ledger_path: Path = DEFAULT_BUILD_LEDGER,
    min_rate: float = 0.99,
    require_vanguard: bool = True,
    strict_vanguard: bool = False,
    allow_unobserved: bool = False,
    vanguard_bin: str = "vanguard",
) -> dict[str, Any]:
    """Evaluate full migration cutover readiness against vanguard and state ledgers."""
    blockers: list[str] = []
    vanguard_result: dict[str, Any] | None = None

    if require_vanguard:
        vanguard_result = run_vanguard_check(
            workdir=workdir,
            strict=strict_vanguard,
            vanguard_bin=vanguard_bin,
        )
        bits = vanguard_result["exit_bits"]
        if bits & 1:
            blockers.append("vanguard reported fatal structure or config error (bit 1)")
        if bits & 2:
            blockers.append("vanguard reported stale watched document(s) (bit 2)")
        if bits & 4:
            blockers.append("vanguard reported dirty worktree (bit 4)")
        if (bits & 8) and not allow_unobserved:
            blockers.append("vanguard reported unwatched or unobserved document(s) (bit 8)")
        if bits & 16:
            blockers.append("vanguard reported failing binding command (bit 16)")
        if bits & 32:
            blockers.append("vanguard reported change inside observed range (bit 32)")

    fp_ledger = load_fingerprints(fp_ledger_path)
    open_fps = [
        item["fp"]
        for item in fp_ledger["fingerprints"]
        if item["status"] in ACTIVE_STATUSES
    ]
    if open_fps:
        blockers.append(
            f"{len(open_fps)} active fingerprint(s) unresolved: {', '.join(open_fps)}"
        )

    build_ledger = load_builds(build_ledger_path)
    builds = build_ledger["builds"]
    latest_rate: float | None = None
    if not builds:
        blockers.append("no build parity measurement recorded in builds.yaml")
    else:
        latest_rate = float(builds[-1]["match_rate"])
        if latest_rate < min_rate:
            blockers.append(
                f"latest build match_rate {latest_rate:.4f} is below required min_rate {min_rate:.4f}"
            )

    return {
        "passed": len(blockers) == 0,
        "min_rate": min_rate,
        "latest_match_rate": latest_rate,
        "active_fingerprints": open_fps,
        "vanguard_exit_bits": vanguard_result["exit_bits"] if vanguard_result else None,
        "blockers": blockers,
    }


def check_two_way_merge(
    *,
    source_prefix: str,
    target_prefix: str,
    base_ref: str = "HEAD~1",
    head_ref: str = "HEAD",
    exemption_token: str = "[copybara-exempt:",
    workdir: Path = Path("."),
) -> dict[str, Any]:
    """Verify that changes under source_prefix are mirrored under target_prefix or exempted."""
    diff_proc = subprocess.run(
        ["git", "diff", "--name-only", f"{base_ref}..{head_ref}"],
        cwd=str(workdir),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    if diff_proc.returncode != 0:
        raise RuntimeError(f"git diff failed: {diff_proc.stderr.strip()}")

    changed = [line.strip() for line in diff_proc.stdout.splitlines() if line.strip()]
    src_norm = source_prefix.rstrip("/") + "/"
    tgt_norm = target_prefix.rstrip("/") + "/"
    src_changed = [p for p in changed if p.startswith(src_norm) or p == source_prefix]
    tgt_changed = [p for p in changed if p.startswith(tgt_norm) or p == target_prefix]

    if not src_changed:
        return {
            "passed": True,
            "source_changed": [],
            "target_changed": tgt_changed,
            "exempted": False,
            "reason": "no source files changed",
        }
    if tgt_changed:
        return {
            "passed": True,
            "source_changed": src_changed,
            "target_changed": tgt_changed,
            "exempted": False,
            "reason": "source changes mirrored in target",
        }

    log_proc = subprocess.run(
        ["git", "log", "--format=%B", f"{base_ref}..{head_ref}"],
        cwd=str(workdir),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    if log_proc.returncode == 0 and exemption_token in log_proc.stdout:
        return {
            "passed": True,
            "source_changed": src_changed,
            "target_changed": [],
            "exempted": True,
            "reason": f"exemption token {exemption_token!r} present in commit range",
        }

    return {
        "passed": False,
        "source_changed": src_changed,
        "target_changed": [],
        "exempted": False,
        "reason": (
            f"source files changed under {source_prefix!r} without matching changes under "
            f"{target_prefix!r} or exemption token {exemption_token!r}"
        ),
    }
