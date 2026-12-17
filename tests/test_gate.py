"""Unit tests for copybara.gate."""

from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from copybara.gate import check_two_way_merge, evaluate_gate
from copybara.triage import save_builds, save_fingerprints


class GateTests(unittest.TestCase):
    def test_gate_blocks_on_open_fp_and_low_rate_then_passes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fp_path = root / "fingerprints.yaml"
            b_path = root / "builds.yaml"

            save_fingerprints(
                {
                    "id": "fingerprints",
                    "schema": "fingerprint-ledger",
                    "schema_version": 1,
                    "fingerprints": [
                        {
                            "fp": "1234567890abcdef",
                            "step": "parse",
                            "piece": "items",
                            "kind": "content_diff",
                            "offset": 1,
                            "len_delta": 1,
                            "status": "open",
                            "first_seen_build": "b1",
                            "last_seen_build": "b1",
                            "total_count": 1,
                            "builds": {"b1": 1},
                        }
                    ],
                },
                fp_path,
            )
            save_builds(
                {
                    "id": "builds",
                    "schema": "build-metrics",
                    "schema_version": 1,
                    "builds": [
                        {
                            "build": "b1",
                            "recorded_at": "2026-12-17T00:00:00Z",
                            "total_inputs": 5,
                            "matched_inputs": 4,
                            "match_rate": 0.8,
                            "diff_records": 1,
                            "new_fingerprints": 1,
                            "reopened_fingerprints": 0,
                        }
                    ],
                },
                b_path,
            )

            blocked = evaluate_gate(
                workdir=root,
                fp_ledger_path=fp_path,
                build_ledger_path=b_path,
                min_rate=0.95,
                require_vanguard=False,
            )
            self.assertFalse(blocked["passed"])
            self.assertEqual(len(blocked["blockers"]), 2)

            # Resolve fp and raise match rate
            save_fingerprints(
                {
                    "id": "fingerprints",
                    "schema": "fingerprint-ledger",
                    "schema_version": 1,
                    "fingerprints": [
                        {
                            "fp": "1234567890abcdef",
                            "step": "parse",
                            "piece": "items",
                            "kind": "content_diff",
                            "offset": 1,
                            "len_delta": 1,
                            "status": "resolved",
                            "first_seen_build": "b1",
                            "last_seen_build": "b1",
                            "total_count": 1,
                            "builds": {"b1": 1},
                        }
                    ],
                },
                fp_path,
            )
            save_builds(
                {
                    "id": "builds",
                    "schema": "build-metrics",
                    "schema_version": 1,
                    "builds": [
                        {
                            "build": "b2",
                            "recorded_at": "2026-12-17T00:01:00Z",
                            "total_inputs": 5,
                            "matched_inputs": 5,
                            "match_rate": 1.0,
                            "diff_records": 0,
                            "new_fingerprints": 0,
                            "reopened_fingerprints": 0,
                        }
                    ],
                },
                b_path,
            )
            ok = evaluate_gate(
                workdir=root,
                fp_ledger_path=fp_path,
                build_ledger_path=b_path,
                min_rate=0.95,
                require_vanguard=False,
            )
            self.assertTrue(ok["passed"])
            self.assertEqual(ok["blockers"], [])

    def test_two_way_merge_check(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            def git(*args: str) -> None:
                subprocess.run(
                    ["git", *args],
                    cwd=str(root),
                    check=True,
                    capture_output=True,
                    text=True,
                )

            git("init")
            git("config", "user.email", "test@example.com")
            git("config", "user.name", "Test")
            (root / "legacy").mkdir()
            (root / "next").mkdir()
            (root / "legacy" / "a.py").write_text("x = 1\n", encoding="utf-8")
            (root / "next" / "a.rs").write_text("let x = 1;\n", encoding="utf-8")
            git("add", ".")
            git("commit", "-m", "initial")

            # Change only legacy -> fails merge check
            (root / "legacy" / "a.py").write_text("x = 2\n", encoding="utf-8")
            git("add", ".")
            git("commit", "-m", "update legacy only")
            res_fail = check_two_way_merge(
                source_prefix="legacy", target_prefix="next", workdir=root
            )
            self.assertFalse(res_fail["passed"])

            # Change legacy with exemption token -> passes
            (root / "legacy" / "a.py").write_text("x = 3\n", encoding="utf-8")
            git("add", ".")
            git("commit", "-m", "comment tweak [copybara-exempt: comment only]")
            res_exempt = check_two_way_merge(
                source_prefix="legacy", target_prefix="next", workdir=root
            )
            self.assertTrue(res_exempt["passed"])
            self.assertTrue(res_exempt["exempted"])


if __name__ == "__main__":
    unittest.main()
