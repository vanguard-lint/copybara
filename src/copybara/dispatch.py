"""Inner-loop agent dispatcher assembling context from vanguard-tracked documents."""

from __future__ import annotations

import concurrent.futures
import shlex
import subprocess
from pathlib import Path
from typing import Any

from .memory import DEFAULT_MEMORY_LEDGER, search_entries
from .triage import ACTIVE_STATUSES, DEFAULT_FP_LEDGER, load_fingerprints

DEFAULT_TEMPLATE = Path("templates/worker-prompt.md")
DEFAULT_PLAN = Path(".vanguard/docs/design/migration-plan.md")
DEFAULT_RULES = Path("AGENTS.md")
DEFAULT_LOG_DIR = Path(".copybara/agent-logs")


def _split_cmd(cmd: str) -> list[str]:
    parts = shlex.split(cmd, posix=False)
    return [p[1:-1] if len(p) >= 2 and p[0] == p[-1] and p[0] in ("'", '"') else p for p in parts]


def build_worker_prompt(
    fp_entry: dict[str, Any],
    *,
    template_path: Path = DEFAULT_TEMPLATE,
    plan_path: Path = DEFAULT_PLAN,
    rules_path: Path = DEFAULT_RULES,
    memory_path: Path = DEFAULT_MEMORY_LEDGER,
    inner_check: str = "",
) -> str:
    """Render one self-contained worker prompt for a single fingerprint."""
    if not template_path.is_file():
        raise FileNotFoundError(f"Worker prompt template not found: {template_path}")
    template = template_path.read_text(encoding="utf-8")

    plan_text = plan_path.read_text(encoding="utf-8") if plan_path.is_file() else "(no migration-plan.md found)"
    rules_text = rules_path.read_text(encoding="utf-8") if rules_path.is_file() else "(no AGENTS.md found)"
    mem_entries = search_entries(fp=fp_entry["fp"], memory_path=memory_path)
    if mem_entries:
        mem_lines = [
            f"- {m['entry_id']} [{m['title']}]: {m['correct_pattern']} (Decision: {m['decision']}; Reason: {m['reason']})"
            for m in mem_entries
        ]
        memory_text = "\n".join(mem_lines)
    else:
        memory_text = "(no prior memory entries for this fingerprint)"

    replacements = {
        "{{FINGERPRINT}}": str(fp_entry["fp"]),
        "{{STEP}}": str(fp_entry["step"]),
        "{{PIECE}}": str(fp_entry.get("piece", "")),
        "{{KIND}}": str(fp_entry["kind"]),
        "{{OFFSET}}": str(fp_entry.get("offset", -1)),
        "{{LEN_DELTA}}": str(fp_entry.get("len_delta", 0)),
        "{{STATUS}}": str(fp_entry["status"]),
        "{{TOTAL_COUNT}}": str(fp_entry["total_count"]),
        "{{INNER_CHECK}}": inner_check or "(configure --inner-check before running)",
        "{{MEMORY_NOTES}}": memory_text,
        "{{MIGRATION_PLAN}}": plan_text.strip(),
        "{{AGENT_RULES}}": rules_text.strip(),
    }
    rendered = template
    for key, value in replacements.items():
        rendered = rendered.replace(key, value)
    return rendered


def _run_one_job(
    fp: str,
    prompt: str,
    *,
    runner: str,
    workdir: Path,
    log_dir: Path,
    timeout_sec: float,
    dry_run: bool,
) -> dict[str, Any]:
    log_dir.mkdir(parents=True, exist_ok=True)
    prompt_file = log_dir / f"{fp}.prompt.md"
    prompt_file.write_text(prompt, encoding="utf-8")
    if dry_run:
        return {
            "fp": fp,
            "mode": "dry-run",
            "returncode": 0,
            "prompt_file": str(prompt_file),
        }

    argv = _split_cmd(runner)
    try:
        proc = subprocess.run(
            argv,
            input=prompt,
            cwd=str(workdir),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_sec,
            check=False,
        )
        rc = proc.returncode
        stdout = proc.stdout
        stderr = proc.stderr
    except subprocess.TimeoutExpired:
        rc = 124
        stdout = ""
        stderr = f"Runner timed out after {timeout_sec}s"

    out_file = log_dir / f"{fp}.output.log"
    out_file.write_text(
        f"--- STDOUT ---\n{stdout}\n--- STDERR ---\n{stderr}\n",
        encoding="utf-8",
    )
    return {
        "fp": fp,
        "mode": "exec",
        "returncode": rc,
        "prompt_file": str(prompt_file),
        "output_file": str(out_file),
    }


def dispatch_fingerprints(
    *,
    fp_ledger_path: Path = DEFAULT_FP_LEDGER,
    memory_path: Path = DEFAULT_MEMORY_LEDGER,
    template_path: Path = DEFAULT_TEMPLATE,
    plan_path: Path = DEFAULT_PLAN,
    rules_path: Path = DEFAULT_RULES,
    workdir: Path = Path("."),
    log_dir: Path = DEFAULT_LOG_DIR,
    runner: str = "claude -p",
    inner_check: str = "",
    only_fps: list[str] | None = None,
    limit: int = 5,
    parallel: int = 1,
    timeout_sec: float = 600.0,
    dry_run: bool = True,
) -> list[dict[str, Any]]:
    """Select active fingerprints, assemble prompts, and execute or dry-run jobs."""
    ledger = load_fingerprints(fp_ledger_path)
    selected: list[dict[str, Any]] = []
    filter_set = set(only_fps) if only_fps else None
    for entry in ledger["fingerprints"]:
        if filter_set is not None:
            if entry["fp"] in filter_set:
                selected.append(entry)
        elif entry["status"] in ACTIVE_STATUSES:
            selected.append(entry)

    selected = selected[: max(0, limit)]
    if not selected:
        return []

    prompts = [
        (
            entry["fp"],
            build_worker_prompt(
                entry,
                template_path=template_path,
                plan_path=plan_path,
                rules_path=rules_path,
                memory_path=memory_path,
                inner_check=inner_check,
            ),
        )
        for entry in selected
    ]

    workers = max(1, parallel)
    if workers == 1:
        return [
            _run_one_job(
                fp,
                prompt,
                runner=runner,
                workdir=workdir,
                log_dir=log_dir,
                timeout_sec=timeout_sec,
                dry_run=dry_run,
            )
            for fp, prompt in prompts
        ]

    results: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futs = [
            pool.submit(
                _run_one_job,
                fp,
                prompt,
                runner=runner,
                workdir=workdir,
                log_dir=log_dir,
                timeout_sec=timeout_sec,
                dry_run=dry_run,
            )
            for fp, prompt in prompts
        ]
        for fut in concurrent.futures.as_completed(futs):
            results.append(fut.result())
    results.sort(key=lambda r: r["fp"])
    return results
