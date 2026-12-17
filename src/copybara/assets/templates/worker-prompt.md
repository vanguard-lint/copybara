# Copybara Inner-Loop Worker Assignment

You own exactly one diff fingerprint in the target implementation. Do not fix unrelated code or touch the oracle implementation.

## Assigned Fingerprint

- **Fingerprint**: `{{FINGERPRINT}}`
- **Stage (`step`)**: `{{STEP}}`
- **Piece (`piece`)**: `{{PIECE}}`
- **Diff kind**: `{{KIND}}`
- **First differing byte offset**: `{{OFFSET}}`
- **Length delta (new - old)**: `{{LEN_DELTA}}`
- **Current status**: `{{STATUS}}`
- **Observed occurrences**: `{{TOTAL_COUNT}}`

## Inner-Check Command

```sh
{{INNER_CHECK}}
```

## Prior Review Memory for This Fingerprint

{{MEMORY_NOTES}}

## Required Sequence

1. Read both the oracle and target implementations for stage `{{STEP}}` and piece `{{PIECE}}`.
2. Form a root-cause hypothesis explaining why the first difference occurs at byte offset `{{OFFSET}}` with length delta `{{LEN_DELTA}}`.
3. Author a minimal synthetic input file (never read production customer data) and run the inner-check command against it.
   - If the synthetic input matches, your hypothesis is wrong; revise and repeat.
   - If the synthetic input reproduces fingerprint `{{FINGERPRINT}}`, your hypothesis is confirmed.
4. Implement the root-cause fix in the target implementation. Do not hardcode outputs or weaken any existing test assertion.
5. Add a unit or boundary regression test that fails before your fix and passes after your fix.
6. Re-run the inner-check command and the full test suite, then summarize the root cause, fix, and test evidence for human PR review.

## Non-Negotiable Constraints

- Do not edit the oracle implementation.
- Do not edit `.vanguard/vanguard.lock` or run `vanguard observe`.
- Do not decide whether a difference is intentional; if the oracle appears buggy, stop and report the question to the human reviewer.

## Migration Plan Context

{{MIGRATION_PLAN}}

## Repository Agent Rules

{{AGENT_RULES}}
