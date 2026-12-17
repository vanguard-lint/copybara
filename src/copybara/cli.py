"""Command-line interface for Copybara."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import __version__
from .compare import compare_corpus
from .dispatch import (
    DEFAULT_LOG_DIR,
    DEFAULT_PLAN,
    DEFAULT_RULES,
    DEFAULT_TEMPLATE,
    dispatch_fingerprints,
)
from .gate import check_two_way_merge, evaluate_gate
from .init_workspace import VALID_MODES, init_workspace
from .memory import (
    DEFAULT_MEMORY_LEDGER,
    add_entry,
    format_rules,
    load_memory,
    search_entries,
)
from .triage import (
    DEFAULT_BUILD_LEDGER,
    DEFAULT_FP_LEDGER,
    VALID_STATUSES,
    ingest_records,
    load_builds,
    mark_fingerprint,
    report_fingerprint,
    summarize_status,
)


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="copybara",
        description="Verification-first migration harness orchestrated by vanguard-spec.",
    )
    parser.add_argument(
        "-v", "--version", action="version", version=f"copybara {__version__}"
    )
    sub = parser.add_subparsers(dest="command", required=True)

    # init
    p_init = sub.add_parser(
        "init",
        help="Scaffold a decoupled Copybara + vanguard migration workspace.",
    )
    p_init.add_argument(
        "--dir", type=Path, default=Path("."), help="Workspace directory to initialize."
    )
    p_init.add_argument(
        "--target",
        default=None,
        help="Path to the external target repository (keeps real project clean).",
    )
    p_init.add_argument(
        "--source",
        default=None,
        help="Optional path to the external oracle/source repository.",
    )
    p_init.add_argument(
        "--mode",
        choices=list(VALID_MODES),
        default="A",
        help="Migration mode: A (rewrite), B (extract), C (port).",
    )
    p_init.add_argument(
        "--force", action="store_true", help="Overwrite existing scaffold files."
    )

    # compare
    p_cmp = sub.add_parser(
        "compare",
        help="Run old and new checkpoint adapters over a corpus and emit shape-only diffs.",
    )
    p_cmp.add_argument("--old-cmd", required=True, help="Command for oracle adapter.")
    p_cmp.add_argument("--new-cmd", required=True, help="Command for target adapter.")
    p_cmp.add_argument("--corpus", required=True, type=Path, help="Corpus directory.")
    p_cmp.add_argument(
        "--out",
        default=Path(".copybara/records.jsonl"),
        type=Path,
        help="Output JSONL path for shape-only diff records.",
    )
    p_cmp.add_argument("--build", required=True, help="Build label (e.g. build-001).")
    p_cmp.add_argument(
        "--timeout", type=float, default=30.0, help="Per-adapter timeout in seconds."
    )

    # triage
    p_tri = sub.add_parser(
        "triage", help="Ingest diffs, inspect fingerprint status, and track match rate."
    )
    tri_sub = p_tri.add_subparsers(dest="triage_cmd", required=True)

    p_ing = tri_sub.add_parser("ingest", help="Ingest shape-only diff JSONL into ledgers.")
    p_ing.add_argument("records", type=Path, help="Path to records.jsonl.")
    p_ing.add_argument("--summary", type=Path, default=None, help="Summary JSON path.")
    p_ing.add_argument(
        "--fp-ledger", type=Path, default=DEFAULT_FP_LEDGER, help="Fingerprints YAML."
    )
    p_ing.add_argument(
        "--build-ledger", type=Path, default=DEFAULT_BUILD_LEDGER, help="Builds YAML."
    )
    p_ing.add_argument("--scope-note", default="", help="Optional scope change note.")

    p_st = tri_sub.add_parser("status", help="Show fingerprint counts and active items.")
    p_st.add_argument(
        "--fp-ledger", type=Path, default=DEFAULT_FP_LEDGER, help="Fingerprints YAML."
    )
    p_st.add_argument("--format", choices=["text", "json"], default="text")

    p_mk = tri_sub.add_parser("mark", help="Transition a fingerprint status.")
    p_mk.add_argument("--fp", required=True, help="Fingerprint hex id.")
    p_mk.add_argument(
        "--status", required=True, choices=sorted(VALID_STATUSES), help="New status."
    )
    p_mk.add_argument("--note", default="", help="Decision rationale note.")
    p_mk.add_argument(
        "--fp-ledger", type=Path, default=DEFAULT_FP_LEDGER, help="Fingerprints YAML."
    )

    p_rep = tri_sub.add_parser("report", help="Show per-build counts for one fingerprint.")
    p_rep.add_argument("--fp", required=True, help="Fingerprint hex id.")
    p_rep.add_argument(
        "--fp-ledger", type=Path, default=DEFAULT_FP_LEDGER, help="Fingerprints YAML."
    )

    p_rate = tri_sub.add_parser("rate", help="Display match-rate trend across builds.")
    p_rate.add_argument(
        "--build-ledger", type=Path, default=DEFAULT_BUILD_LEDGER, help="Builds YAML."
    )

    # dispatch
    p_disp = sub.add_parser(
        "dispatch", help="Dispatch active fingerprints to an agent runner."
    )
    p_disp.add_argument(
        "--fp-ledger", type=Path, default=DEFAULT_FP_LEDGER, help="Fingerprints YAML."
    )
    p_disp.add_argument(
        "--memory-ledger", type=Path, default=DEFAULT_MEMORY_LEDGER, help="Memory YAML."
    )
    p_disp.add_argument(
        "--template", type=Path, default=DEFAULT_TEMPLATE, help="Worker prompt template."
    )
    p_disp.add_argument(
        "--plan", type=Path, default=DEFAULT_PLAN, help="Migration plan path."
    )
    p_disp.add_argument(
        "--rules", type=Path, default=DEFAULT_RULES, help="Agent rules path."
    )
    p_disp.add_argument("--workdir", type=Path, default=Path("."), help="Working dir.")
    p_disp.add_argument(
        "--log-dir", type=Path, default=DEFAULT_LOG_DIR, help="Agent log directory."
    )
    p_disp.add_argument("--runner", default="claude -p", help="Stdin agent runner cmd.")
    p_disp.add_argument("--inner-check", default="", help="Fast inner-check command.")
    p_disp.add_argument("--fp", action="append", default=None, help="Specific fp(s).")
    p_disp.add_argument("--limit", type=int, default=5, help="Max fingerprints.")
    p_disp.add_argument("--parallel", type=int, default=1, help="Worker concurrency.")
    p_disp.add_argument("--timeout", type=float, default=600.0, help="Timeout seconds.")
    p_disp.add_argument(
        "--execute",
        action="store_true",
        help="Actually invoke --runner (default is dry-run).",
    )

    # memory
    p_mem = sub.add_parser(
        "memory", help="Record and query human review decisions in memory.yaml."
    )
    mem_sub = p_mem.add_subparsers(dest="memory_cmd", required=True)

    p_madd = mem_sub.add_parser("add", help="Append a review decision.")
    p_madd.add_argument("--title", required=True)
    p_madd.add_argument("--decision", required=True)
    p_madd.add_argument("--reason", required=True)
    p_madd.add_argument("--correct", required=True)
    p_madd.add_argument("--fp", action="append", default=[])
    p_madd.add_argument("--tag", action="append", default=[])
    p_madd.add_argument("--promoted-to", default="")
    p_madd.add_argument(
        "--store", type=Path, default=DEFAULT_MEMORY_LEDGER, help="Memory YAML path."
    )

    p_msearch = mem_sub.add_parser("search", help="Search memory entries.")
    p_msearch.add_argument("--query", default="")
    p_msearch.add_argument("--fp", default="")
    p_msearch.add_argument(
        "--store", type=Path, default=DEFAULT_MEMORY_LEDGER, help="Memory YAML path."
    )

    p_mlist = mem_sub.add_parser("list", help="List all memory entries.")
    p_mlist.add_argument(
        "--store", type=Path, default=DEFAULT_MEMORY_LEDGER, help="Memory YAML path."
    )

    p_mrules = mem_sub.add_parser("rules", help="Render memory entries as AGENTS.md rules.")
    p_mrules.add_argument(
        "--store", type=Path, default=DEFAULT_MEMORY_LEDGER, help="Memory YAML path."
    )

    # gate
    p_gate = sub.add_parser(
        "gate", help="Evaluate vanguard freshness and cutover readiness."
    )
    p_gate.add_argument("--workdir", type=Path, default=Path("."))
    p_gate.add_argument("--fp-ledger", type=Path, default=DEFAULT_FP_LEDGER)
    p_gate.add_argument("--build-ledger", type=Path, default=DEFAULT_BUILD_LEDGER)
    p_gate.add_argument("--min-rate", type=float, default=0.99)
    p_gate.add_argument("--strict-vanguard", action="store_true")
    p_gate.add_argument("--allow-unobserved", action="store_true")
    p_gate.add_argument("--skip-vanguard", action="store_true")
    p_gate.add_argument("--vanguard-bin", default="vanguard")
    p_gate.add_argument("--format", choices=["text", "json"], default="text")

    # merge-check
    p_mc = sub.add_parser(
        "merge-check",
        help="Verify source changes are mirrored in target or explicitly exempted.",
    )
    p_mc.add_argument("--source", required=True, help="Source directory prefix.")
    p_mc.add_argument("--target", required=True, help="Target directory prefix.")
    p_mc.add_argument("--base", default="HEAD~1", help="Base git ref.")
    p_mc.add_argument("--head", default="HEAD", help="Head git ref.")
    p_mc.add_argument("--exemption-token", default="[copybara-exempt:")
    p_mc.add_argument("--workdir", type=Path, default=Path("."))

    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI entry point returning deterministic exit codes."""
    parser = _build_parser()
    args = parser.parse_args(argv)

    try:
        if args.command == "init":
            result = init_workspace(
                workdir=args.dir,
                target=args.target,
                source=args.source,
                mode=args.mode,
                force=args.force,
            )
            print(json.dumps(result, indent=2, sort_keys=True))
            return 0

        if args.command == "compare":
            summary = compare_corpus(
                old_cmd=args.old_cmd,
                new_cmd=args.new_cmd,
                corpus_dir=args.corpus,
                out_records=args.out,
                build=args.build,
                timeout_sec=args.timeout,
            )
            print(json.dumps(summary, indent=2, sort_keys=True))
            return 0 if summary["diff_records"] == 0 else 2

        if args.command == "triage":
            if args.triage_cmd == "ingest":
                res = ingest_records(
                    args.records,
                    fp_ledger_path=args.fp_ledger,
                    build_ledger_path=args.build_ledger,
                    summary_path=args.summary,
                    scope_note=args.scope_note,
                )
                print(json.dumps(res, indent=2, sort_keys=True))
                return 2 if (res["new_fingerprints"] or res["reopened_fingerprints"]) else 0

            if args.triage_cmd == "status":
                st = summarize_status(args.fp_ledger)
                if args.format == "json":
                    print(json.dumps(st, indent=2, sort_keys=True))
                else:
                    print(f"Total fingerprints: {st['total']}")
                    for k, v in st["counts"].items():
                        if v:
                            print(f"  {k}: {v}")
                    for item in st["active"]:
                        print(
                            f"  [{item['status']}] {item['fp']} "
                            f"step={item['step']} piece={item['piece']} "
                            f"kind={item['kind']} count={item['total_count']}"
                        )
                return 0

            if args.triage_cmd == "mark":
                item = mark_fingerprint(
                    args.fp, args.status, note=args.note, fp_ledger_path=args.fp_ledger
                )
                print(json.dumps(item, indent=2, sort_keys=True))
                return 0

            if args.triage_cmd == "report":
                item = report_fingerprint(args.fp, fp_ledger_path=args.fp_ledger)
                print(json.dumps(item, indent=2, sort_keys=True))
                return 0

            if args.triage_cmd == "rate":
                builds = load_builds(args.build_ledger)["builds"]
                if not builds:
                    print("No builds recorded.")
                    return 0
                for b in builds:
                    note = f" ({b['scope_note']})" if b.get("scope_note") else ""
                    print(
                        f"{b['build']}: {b['matched_inputs']}/{b['total_inputs']} "
                        f"({b['match_rate'] * 100:.2f}%) new={b['new_fingerprints']} "
                        f"reopened={b['reopened_fingerprints']}{note}"
                    )
                return 0

        if args.command == "dispatch":
            results = dispatch_fingerprints(
                fp_ledger_path=args.fp_ledger,
                memory_path=args.memory_ledger,
                template_path=args.template,
                plan_path=args.plan,
                rules_path=args.rules,
                workdir=args.workdir,
                log_dir=args.log_dir,
                runner=args.runner,
                inner_check=args.inner_check,
                only_fps=args.fp,
                limit=args.limit,
                parallel=args.parallel,
                timeout_sec=args.timeout,
                dry_run=not args.execute,
            )
            print(json.dumps(results, indent=2, sort_keys=True))
            return 2 if any(r["returncode"] != 0 for r in results) else 0

        if args.command == "memory":
            if args.memory_cmd == "add":
                entry = add_entry(
                    title=args.title,
                    decision=args.decision,
                    reason=args.reason,
                    correct_pattern=args.correct,
                    fingerprints=args.fp,
                    tags=args.tag,
                    promoted_to=args.promoted_to,
                    memory_path=args.store,
                )
                print(json.dumps(entry, indent=2, sort_keys=True))
                return 0
            if args.memory_cmd == "search":
                matches = search_entries(
                    query=args.query, fp=args.fp, memory_path=args.store
                )
                print(json.dumps(matches, indent=2, sort_keys=True))
                return 0
            if args.memory_cmd == "list":
                entries = load_memory(args.store)["entries"]
                print(json.dumps(entries, indent=2, sort_keys=True))
                return 0
            if args.memory_cmd == "rules":
                sys.stdout.write(format_rules(args.store))
                return 0

        if args.command == "gate":
            result = evaluate_gate(
                workdir=args.workdir,
                fp_ledger_path=args.fp_ledger,
                build_ledger_path=args.build_ledger,
                min_rate=args.min_rate,
                require_vanguard=not args.skip_vanguard,
                strict_vanguard=args.strict_vanguard,
                allow_unobserved=args.allow_unobserved,
                vanguard_bin=args.vanguard_bin,
            )
            if args.format == "json":
                print(json.dumps(result, indent=2, sort_keys=True))
            else:
                verdict = "PASS" if result["passed"] else "BLOCKED"
                print(f"Copybara gate: {verdict}")
                for b in result["blockers"]:
                    print(f"  - {b}")
            return 0 if result["passed"] else 2

        if args.command == "merge-check":
            res = check_two_way_merge(
                source_prefix=args.source,
                target_prefix=args.target,
                base_ref=args.base,
                head_ref=args.head,
                exemption_token=args.exemption_token,
                workdir=args.workdir,
            )
            print(json.dumps(res, indent=2, sort_keys=True))
            return 0 if res["passed"] else 2

    except (FileNotFoundError, FileExistsError, ValueError, KeyError, RuntimeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    return 1
