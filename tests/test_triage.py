"""Unit tests for copybara.triage and copybara.yaml_io."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from copybara.triage import (
    ingest_records,
    load_builds,
    load_fingerprints,
    mark_fingerprint,
    report_fingerprint,
    summarize_status,
)
from copybara.yaml_io import dump_yaml, load_yaml


class TriageTests(unittest.TestCase):
    def test_yaml_round_trip(self) -> None:
        sample = {
            "id": "fingerprints",
            "schema": "fingerprint-ledger",
            "schema_version": 1,
            "fingerprints": [
                {
                    "fp": "0123456789abcdef",
                    "step": "parse",
                    "piece": "items",
                    "kind": "content_diff",
                    "offset": 10,
                    "len_delta": -3,
                    "status": "open",
                    "first_seen_build": "b1",
                    "last_seen_build": "b2",
                    "total_count": 4,
                    "note": "edge case: colon & quotes \"ok\"",
                    "builds": {"b1": 2, "b2": 2},
                }
            ],
        }
        rendered = dump_yaml(sample, header_comment="test header")
        parsed = load_yaml(rendered)
        self.assertEqual(parsed, sample)

    def test_ingest_mark_and_reopen_lifecycle(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fp_path = root / "fingerprints.yaml"
            b_path = root / "builds.yaml"

            rec1 = root / "b1.jsonl"
            rec1.write_text(
                json.dumps(
                    {
                        "build": "b1",
                        "input_id": "in1",
                        "fp": "aaaaaaaaaaaaaaaa",
                        "step": "parse",
                        "piece": "items",
                        "kind": "content_diff",
                        "offset": 2,
                        "len_delta": 1,
                    }
                )
                + "\n",
                encoding="utf-8",
            )
            Path(f"{rec1}.summary.json").write_text(
                json.dumps(
                    {
                        "build": "b1",
                        "total_inputs": 5,
                        "matched_inputs": 4,
                        "diff_records": 1,
                        "match_rate": 0.8,
                    }
                ),
                encoding="utf-8",
            )

            res1 = ingest_records(
                rec1, fp_ledger_path=fp_path, build_ledger_path=b_path
            )
            self.assertEqual(res1["new_fingerprints"], ["aaaaaaaaaaaaaaaa"])
            self.assertEqual(res1["reopened_fingerprints"], [])

            mark_fingerprint(
                "aaaaaaaaaaaaaaaa",
                "resolved",
                note="fixed in PR #1",
                fp_ledger_path=fp_path,
            )
            st = summarize_status(fp_path)
            self.assertEqual(st["counts"]["resolved"], 1)
            self.assertEqual(len(st["active"]), 0)

            # Re-appear in b2 -> auto-reopened
            rec2 = root / "b2.jsonl"
            rec2.write_text(
                json.dumps(
                    {
                        "build": "b2",
                        "input_id": "in9",
                        "fp": "aaaaaaaaaaaaaaaa",
                        "step": "parse",
                        "piece": "items",
                        "kind": "content_diff",
                        "offset": 2,
                        "len_delta": 1,
                    }
                )
                + "\n",
                encoding="utf-8",
            )
            Path(f"{rec2}.summary.json").write_text(
                json.dumps(
                    {
                        "build": "b2",
                        "total_inputs": 10,
                        "matched_inputs": 9,
                        "diff_records": 1,
                        "match_rate": 0.9,
                    }
                ),
                encoding="utf-8",
            )
            res2 = ingest_records(
                rec2,
                fp_ledger_path=fp_path,
                build_ledger_path=b_path,
                scope_note="expanded corpus to 10",
            )
            self.assertEqual(res2["new_fingerprints"], [])
            self.assertEqual(res2["reopened_fingerprints"], ["aaaaaaaaaaaaaaaa"])

            rep = report_fingerprint("aaaaaaaaaaaaaaaa", fp_path)
            self.assertEqual(rep["status"], "reopened")
            self.assertEqual(rep["builds"], {"b1": 1, "b2": 1})

            builds = load_builds(b_path)["builds"]
            self.assertEqual(len(builds), 2)
            self.assertEqual(builds[1]["scope_note"], "expanded corpus to 10")
            self.assertEqual(len(load_fingerprints(fp_path)["fingerprints"]), 1)

    def test_invalid_status_raises(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            fp_path = Path(tmp) / "fingerprints.yaml"
            with self.assertRaises(ValueError):
                mark_fingerprint("aaaaaaaaaaaaaaaa", "bogus", fp_ledger_path=fp_path)


if __name__ == "__main__":
    unittest.main()
