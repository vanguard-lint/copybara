---
id: memory-module
schema: module-contract
watches:
  paths:
    - "src/copybara/memory.py"
  review_after: 60d
---

# memory — Append-Only Review Memory Ledger

Stores human review decisions and rejected-fix lessons in `.vanguard/docs/state/memory.yaml` and formats them for promotion into `AGENTS.md`.

## Interface

- `add_entry(*, title, decision, reason, correct_pattern, fingerprints=None, tags=None, promoted_to="", memory_path) -> dict` — appends a sequential `MEM-XXXX` entry to the memory ledger [memory.py:add_entry].
- `search_entries(*, query="", fp="", memory_path) -> list[dict]` — filters entries by exact fingerprint membership and case-insensitive substring match [memory.py:search_entries].
- `format_rules(memory_path) -> str` — renders all memory entries as single-line Markdown bullets suitable for `AGENTS.md` [memory.py:format_rules].

## Invariants

- Existing memory entries are never overwritten or renumbered; `add_entry` strictly appends with sequential `MEM-0001`-style IDs [memory.py:add_entry].
- Empty or missing memory ledgers initialize with valid `memory-ledger` header fields (`id: memory`, `schema: memory-ledger`, `schema_version: 1`) [memory.py:load_memory].

## Side effects

- Reads and writes `.vanguard/docs/state/memory.yaml` [memory.py:load_memory, memory.py:save_memory].

## Verification

Covered by `tests/test_memory_and_dispatch.py`: sequential ID generation, fingerprint and keyword search, and Markdown rule rendering.
