# Checkpoint Adapters

Place your oracle and target adapter scripts here (any language).

- Oracle source: `{{SOURCE}}`
- Target project: `{{TARGET}}`

## Wire Contract

Each adapter accepts one input file path as `argv[1]` and prints a single UTF-8 JSON object to stdout:

```json
{
  "steps": [
    {
      "name": "parse",
      "pieces": {
        "normalized": "..."
      }
    }
  ]
}
```

Rules:

- Execute nondeterministic calls once and replay the result to the target adapter.
- Mock or isolate side effects (DB writes, billing, emails).
- Return exit code `0` on valid checkpoint output; non-zero exits are recorded as `adapter_error`.
