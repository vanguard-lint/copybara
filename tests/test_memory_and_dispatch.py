"""Unit tests for copybara.memory and copybara.dispatch."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from copybara.dispatch import build_worker_prompt, dispatch_fingerprints
from copybara.memory import add_entry, format_rules, search_entries
from copybara.triage import save_fingerprints


class MemoryAndDispatchTests(unittest.TestCase):
    def test_memory_append_search_and_rules(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            mem_path = Path(tmp) / "memory.yaml"
            e1 = add_entry(
                title="Use ROUND_HALF_UP for tax",
                decision="Rejected banker's rounding",
                reason="Oracle uses Decimal ROUND_HALF_UP",
                correct_pattern="Use Decimal.quantize(Decimal('1'), rounding=ROUND_HALF_UP)",
                fingerprints=["1111111111111111"],
                tags=["rounding", "tax"],
                promoted_to="AGENTS.md",
                memory_path=mem_path,
            )
            e2 = add_entry(
                title="Skip blank line items",
                decision="Rejected keeping empty desc",
                reason="Oracle skips whitespace-only descriptions",
                correct_pattern="Strip desc and skip empty strings in parse_items",
                fingerprints=["2222222222222222"],
                tags=["parse"],
                memory_path=mem_path,
            )
            self.assertEqual(e1["entry_id"], "MEM-0001")
            self.assertEqual(e2["entry_id"], "MEM-0002")

            by_fp = search_entries(fp="1111111111111111", memory_path=mem_path)
            self.assertEqual(len(by_fp), 1)
            self.assertEqual(by_fp[0]["entry_id"], "MEM-0001")

            by_q = search_entries(query="blank", memory_path=mem_path)
            self.assertEqual(len(by_q), 1)
            self.assertEqual(by_q[0]["entry_id"], "MEM-0002")

            rules = format_rules(mem_path)
            self.assertIn("MEM-0001", rules)
            self.assertIn("ROUND_HALF_UP", rules)

    def test_dispatch_dry_run_and_stub_exec(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fp_path = root / "fingerprints.yaml"
            mem_path = root / "memory.yaml"
            tpl_path = root / "worker.md"
            plan_path = root / "plan.md"
            rules_path = root / "AGENTS.md"
            log_dir = root / "logs"

            tpl_path.write_text(
                "FP={{FINGERPRINT}} STEP={{STEP}} MEM={{MEMORY_NOTES}} CHECK={{INNER_CHECK}}",
                encoding="utf-8",
            )
            plan_path.write_text("# Plan", encoding="utf-8")
            rules_path.write_text("# Rules", encoding="utf-8")

            fp_entry = {
                "fp": "abcdef0123456789",
                "step": "calculate",
                "piece": "totals",
                "kind": "content_diff",
                "offset": 18,
                "len_delta": 0,
                "status": "open",
                "first_seen_build": "b1",
                "last_seen_build": "b1",
                "total_count": 3,
                "builds": {"b1": 3},
            }
            save_fingerprints(
                {
                    "id": "fingerprints",
                    "schema": "fingerprint-ledger",
                    "schema_version": 1,
                    "fingerprints": [fp_entry],
                },
                fp_path,
            )
            add_entry(
                title="Rounding rule",
                decision="Use half-up",
                reason="Oracle match",
                correct_pattern="ROUND_HALF_UP",
                fingerprints=["abcdef0123456789"],
                memory_path=mem_path,
            )

            prompt = build_worker_prompt(
                fp_entry,
                template_path=tpl_path,
                plan_path=plan_path,
                rules_path=rules_path,
                memory_path=mem_path,
                inner_check="echo ok",
            )
            self.assertIn("abcdef0123456789", prompt)
            self.assertIn("ROUND_HALF_UP", prompt)

            dry = dispatch_fingerprints(
                fp_ledger_path=fp_path,
                memory_path=mem_path,
                template_path=tpl_path,
                plan_path=plan_path,
                rules_path=rules_path,
                workdir=root,
                log_dir=log_dir,
                inner_check="echo ok",
                dry_run=True,
            )
            self.assertEqual(len(dry), 1)
            self.assertEqual(dry[0]["mode"], "dry-run")
            self.assertTrue(Path(dry[0]["prompt_file"]).is_file())

            stub = root / "stub_runner.py"
            stub.write_text(
                "import sys; data = sys.stdin.read(); print('RECEIVED:' + str(len(data)))\n",
                encoding="utf-8",
            )
            executed = dispatch_fingerprints(
                fp_ledger_path=fp_path,
                memory_path=mem_path,
                template_path=tpl_path,
                plan_path=plan_path,
                rules_path=rules_path,
                workdir=root,
                log_dir=log_dir,
                runner=f'"{sys.executable}" "{stub}"',
                inner_check="echo ok",
                dry_run=False,
            )
            self.assertEqual(executed[0]["returncode"], 0)
            out_text = Path(executed[0]["output_file"]).read_text(encoding="utf-8")
            self.assertIn("RECEIVED:", out_text)


if __name__ == "__main__":
    unittest.main()
