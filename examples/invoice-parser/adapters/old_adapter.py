"""Checkpoint adapter for the legacy oracle implementation."""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import old_impl


def main() -> int:
    data = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    print(json.dumps(old_impl.run_checkpoints(data), sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
