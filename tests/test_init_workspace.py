"""Tests for copybara init decoupled workspace scaffolding."""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from copybara.cli import main
from copybara.init_workspace import init_workspace


class InitWorkspaceTests(unittest.TestCase):
    def test_init_scaffolds_decoupled_workspace_and_passes_vanguard_check(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            real_target = root / "real-app"
            real_target.mkdir()
            workspace = root / "migration-harness"
            workspace.mkdir()

            rc = main(
                [
                    "init",
                    "--dir",
                    str(workspace),
                    "--target",
                    str(real_target),
                    "--mode",
                    "A",
                ]
            )
            self.assertEqual(rc, 0)

            # Real target directory remains completely untouched (0 files added)
            self.assertEqual(list(real_target.iterdir()), [])

            # Expected harness files exist in decoupled workspace
            self.assertTrue((workspace / ".vanguard" / "vanguard.yaml").is_file())
            self.assertTrue((workspace / ".vanguard" / "vanguard.lock").is_file())
            self.assertTrue(
                (workspace / ".vanguard" / "docs" / "design" / "migration-plan.md").is_file()
            )
            self.assertTrue(
                (workspace / ".vanguard" / "docs" / "state" / "fingerprints.yaml").is_file()
            )
            self.assertTrue((workspace / "templates" / "worker-prompt.md").is_file())
            self.assertTrue((workspace / "adapters" / "README.md").is_file())
            self.assertTrue((workspace / "AGENTS.md").is_file())

            # Fail closed on second init without --force
            rc_dup = main(["init", "--dir", str(workspace)])
            self.assertEqual(rc_dup, 1)

            # Verify vanguard check passes cleanly on the scaffolded workspace
            vanguard_bin = shutil.which("vanguard")
            if vanguard_bin:
                proc = subprocess.run(
                    [vanguard_bin, "check", "--format", "json"],
                    cwd=str(workspace),
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(
                    proc.returncode,
                    0,
                    f"vanguard check failed: {proc.stdout}\n{proc.stderr}",
                )

    def test_init_rejects_invalid_mode(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                init_workspace(workdir=Path(tmp), mode="Z")


if __name__ == "__main__":
    unittest.main()
