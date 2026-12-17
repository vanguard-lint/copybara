# Invoice Parser Example

A self-contained migration example exercising all three Copybara loops.

- `old_impl.py` is the oracle implementation.
- `new_impl.py` contains two seeded parity bugs: keeping blank-description items in `parse` (`inv-004.json`) and using banker's rounding instead of `ROUND_HALF_UP` in `calculate` (`inv-003.json`).

## Run the loop from the repository root

```sh
# 1. Compare oracle vs target across the 5-file corpus (expect exit 2, 3/5 matched)
copybara compare \
  --old-cmd "python examples/invoice-parser/adapters/old_adapter.py" \
  --new-cmd "python examples/invoice-parser/adapters/new_adapter.py" \
  --corpus examples/invoice-parser/corpus \
  --out .copybara/records.jsonl \
  --build build-001

# 2. Ingest shape-only diffs into .vanguard/docs/state/ (expect exit 2, 2 new fps)
copybara triage ingest .copybara/records.jsonl

# 3. Inspect active fingerprints and match-rate history
copybara triage status
copybara triage rate

# 4. Dry-run inner-loop dispatch (writes prompts to .copybara/agent-logs/)
copybara dispatch --inner-check "copybara compare --old-cmd \"python examples/invoice-parser/adapters/old_adapter.py\" --new-cmd \"python examples/invoice-parser/adapters/new_adapter.py\" --corpus examples/invoice-parser/corpus --out .copybara/repro.jsonl --build repro"

# 5. Evaluate cutover gate (expect exit 2: open fingerprints + match rate 0.60 < 1.0)
copybara gate --min-rate 1.0
```
