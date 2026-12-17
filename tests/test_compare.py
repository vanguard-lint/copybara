"""Unit tests for copybara.compare."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from copybara.compare import (
    INVALID_JSON_DELTA,
    compare_corpus,
    compare_payloads,
    compute_fingerprint,
    first_diff_byte_offset,
    parse_checkpoint_payload,
)


class CompareTests(unittest.TestCase):
    def test_fingerprint_is_deterministic_16_hex(self) -> None:
        fp1 = compute_fingerprint("parse", "items", "content_diff", 12, 4)
        fp2 = compute_fingerprint("parse", "items", "content_diff", 12, 4)
        fp3 = compute_fingerprint("parse", "items", "content_diff", 13, 4)
        self.assertEqual(fp1, fp2)
        self.assertNotEqual(fp1, fp3)
        self.assertEqual(len(fp1), 16)

    def test_first_diff_byte_offset(self) -> None:
        self.assertEqual(first_diff_byte_offset(b"abc", b"abc"), -1)
        self.assertEqual(first_diff_byte_offset(b"abc", b"axc"), 1)
        self.assertEqual(first_diff_byte_offset(b"abc", b"abcd"), 3)

    def test_compare_payloads_shape_only_and_halts_at_first_step(self) -> None:
        old = [
            ("parse", {"items": "SECRET_OLD"}),
            ("render", {"summary": "ALSO_DIFFERENT"}),
        ]
        new = [
            ("parse", {"items": "SECRET_NEW_LONGER"}),
            ("render", {"summary": "CHANGED"}),
        ]
        diff = compare_payloads(old, new, build="b1", input_id="in1")
        self.assertIsNotNone(diff)
        assert diff is not None
        self.assertEqual(diff.step, "parse")
        self.assertEqual(diff.piece, "items")
        self.assertEqual(diff.kind, "content_diff")
        self.assertEqual(diff.offset, 7)
        self.assertEqual(diff.len_delta, 7)
        serialized = json.dumps(diff.to_dict())
        self.assertNotIn("SECRET", serialized)

    def test_missing_and_extra_steps_and_pieces(self) -> None:
        diff_missing_step = compare_payloads(
            [("s1", {"a": "1"}), ("s2", {"b": "2"})],
            [("s1", {"a": "1"})],
            build="b1",
            input_id="i1",
        )
        assert diff_missing_step is not None
        self.assertEqual(diff_missing_step.kind, "missing_step")

        diff_extra_piece = compare_payloads(
            [("s1", {"a": "1"})],
            [("s1", {"a": "1", "b": "22"})],
            build="b1",
            input_id="i1",
        )
        assert diff_extra_piece is not None
        self.assertEqual(diff_extra_piece.kind, "extra_piece")
        self.assertEqual(diff_extra_piece.len_delta, 2)

    def test_parse_checkpoint_payload_rejects_bad_shape(self) -> None:
        with self.assertRaises(ValueError):
            parse_checkpoint_payload("{}")
        with self.assertRaises(ValueError):
            parse_checkpoint_payload('{"steps": [{"name": "s1", "pieces": 42}]}')

    def test_empty_corpus_raises(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            corpus = root / "corpus"
            corpus.mkdir()
            with self.assertRaises(ValueError):
                compare_corpus(
                    old_cmd=f"{sys.executable} -c pass",
                    new_cmd=f"{sys.executable} -c pass",
                    corpus_dir=corpus,
                    out_records=root / "out.jsonl",
                    build="b0",
                )

    def test_invalid_json_adapter_produces_adapter_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            corpus = root / "corpus"
            corpus.mkdir()
            (corpus / "a.txt").write_text("hello", encoding="utf-8")
            good = root / "good.py"
            bad = root / "bad.py"
            good.write_text('print(\'{"steps":[{"name":"s","pieces":{"p":"1"}}]}\')\n', encoding="utf-8")
            bad.write_text('print("not-json")\n', encoding="utf-8")
            out = root / "rec.jsonl"
            summary = compare_corpus(
                old_cmd=f'"{sys.executable}" "{good}"',
                new_cmd=f'"{sys.executable}" "{bad}"',
                corpus_dir=corpus,
                out_records=out,
                build="b1",
            )
            self.assertEqual(summary["diff_records"], 1)
            rec = json.loads(out.read_text(encoding="utf-8").strip())
            self.assertEqual(rec["kind"], "adapter_error")
            self.assertEqual(rec["len_delta"], INVALID_JSON_DELTA)


if __name__ == "__main__":
    unittest.main()
