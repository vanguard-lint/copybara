"""End-to-end integration test running Copybara CLI on examples/invoice-parser."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from copybara.cli import main

REPO_ROOT = Path(__file__).resolve().parent.parent
EXAMPLE_DIR = REPO_ROOT / "examples" / "invoice-parser"


class EndToEndExampleTests(unittest.TestCase):
    def test_full_loop_on_invoice_parser_example(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            records = work / "records.jsonl"
            fp_ledger = work / "fingerprints.yaml"
            build_ledger = work / "builds.yaml"
            mem_ledger = work / "memory.yaml"
            log_dir = work / "agent-logs"

            old_cmd = f'"{sys.executable}" "{EXAMPLE_DIR / "adapters" / "old_adapter.py"}"'
            new_cmd = f'"{sys.executable}" "{EXAMPLE_DIR / "adapters" / "new_adapter.py"}"'

            # 1. Compare -> 3/5 matched, 2 distinct diffs -> exit 2
            rc_cmp = main(
                [
                    "compare",
                    "--old-cmd",
                    old_cmd,
                    "--new-cmd",
                    new_cmd,
                    "--corpus",
                    str(EXAMPLE_DIR / "corpus"),
                    "--out",
                    str(records),
                    "--build",
                    "example-b1",
                ]
            )
            self.assertEqual(rc_cmp, 2)
            summary = json.loads(Path(f"{records}.summary.json").read_text(encoding="utf-8"))
            self.assertEqual(summary["total_inputs"], 5)
            self.assertEqual(summary["matched_inputs"], 3)
            self.assertEqual(summary["diff_records"], 2)

            # 2. Triage ingest -> 2 new fingerprints -> exit 2
            rc_ing = main(
                [
                    "triage",
                    "ingest",
                    str(records),
                    "--fp-ledger",
                    str(fp_ledger),
                    "--build-ledger",
                    str(build_ledger),
                ]
            )
            self.assertEqual(rc_ing, 2)

            # 3. Dispatch dry-run -> 2 prompts written -> exit 0
            rc_disp = main(
                [
                    "dispatch",
                    "--fp-ledger",
                    str(fp_ledger),
                    "--memory-ledger",
                    str(mem_ledger),
                    "--template",
                    str(REPO_ROOT / "templates" / "worker-prompt.md"),
                    "--plan",
                    str(REPO_ROOT / ".vanguard" / "docs" / "design" / "migration-plan.md"),
                    "--rules",
                    str(REPO_ROOT / "AGENTS.md"),
                    "--log-dir",
                    str(log_dir),
                    "--inner-check",
                    "echo inner-check",
                ]
            )
            self.assertEqual(rc_disp, 0)
            self.assertEqual(len(list(log_dir.glob("*.prompt.md"))), 2)

            # 4. Gate -> blocked (exit 2)
            rc_gate = main(
                [
                    "gate",
                    "--fp-ledger",
                    str(fp_ledger),
                    "--build-ledger",
                    str(build_ledger),
                    "--min-rate",
                    "1.0",
                    "--skip-vanguard",
                ]
            )
            self.assertEqual(rc_gate, 2)


if __name__ == "__main__":
    unittest.main()
