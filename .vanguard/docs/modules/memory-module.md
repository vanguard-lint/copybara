---
id: memory-module
schema: module-contract
watches:
  paths:
    - "npm/copybara/lib/memory.js"
  review_after: 60d
---

# memory — Append-Only Review Memory Ledger

Stores human review decisions and rejected-fix lessons in `.vanguard/docs/state/memory.yaml` and formats them for promotion into `AGENTS.md`.

## Interface

- `addEntry(options)` — appends a sequential `MEM-XXXX` entry to the memory ledger [memory.js:addEntry].
- `searchEntries(options)` — filters entries by exact fingerprint membership and case-insensitive substring match [memory.js:searchEntries].
- `formatRules(memoryPath)` — renders all memory entries as single-line Markdown bullets suitable for `AGENTS.md` [memory.js:formatRules].

## Invariants

- Existing memory entries are never overwritten or renumbered; `addEntry` strictly appends with sequential `MEM-0001`-style IDs [memory.js:addEntry].
- Empty or missing memory ledgers initialize with valid `memory-ledger` header fields (`id: memory`, `schema: memory-ledger`, `schema_version: 1`) [memory.js:loadMemory].

## Side effects

- Reads and writes `.vanguard/docs/state/memory.yaml` [memory.js:loadMemory, memory.js:saveMemory].

## Verification

Covered by `npm/copybara/test/copybara.test.js`: sequential ID generation, fingerprint and keyword search, and Markdown rule rendering.
