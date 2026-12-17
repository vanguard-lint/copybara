---
id: dispatch
schema: module-contract
watches:
  paths:
    - "src/copybara/dispatch.py"
  review_after: 60d
---

# dispatch — Inner-Loop Agent Dispatcher

Assembles self-contained prompts from vanguard-tracked specs and memory ledgers, then dispatches one active fingerprint per worker job.

## Interface

- `build_worker_prompt(fp_entry, *, template_path, plan_path, rules_path, memory_path, inner_check="") -> str` — renders the prompt template with fingerprint shape metadata, matching memory entries, migration plan, and agent rules [dispatch.py:build_worker_prompt].
- `dispatch_fingerprints(*, fp_ledger_path, memory_path, template_path, plan_path, rules_path, workdir, log_dir, runner, inner_check, only_fps, limit, parallel, timeout_sec, dry_run) -> list[dict]` — selects up to `limit` active fingerprints and runs or dry-runs each worker [dispatch.py:dispatch_fingerprints].

## Invariants

- Dry-run is the default mode (`dry_run=True`); no runner process executes unless the caller explicitly enables execution [dispatch.py:dispatch_fingerprints].
- Every job writes its rendered prompt to `<log_dir>/<fp>.prompt.md` before any runner invocation [dispatch.py:_run_one_job].
- Runner processes receive the prompt on stdin via argv without invoking a shell [dispatch.py:_run_one_job].
- Parallel dispatch returns results sorted deterministically by `fp` [dispatch.py:dispatch_fingerprints].

## Side effects

- Writes prompt and output logs under `.copybara/agent-logs/` [dispatch.py:_run_one_job].
- When `dry_run=False`, spawns `--runner` child processes in `workdir` [dispatch.py:_run_one_job].

## Verification

Covered by `tests/test_memory_and_dispatch.py`: prompt substitution, memory injection, dry-run log creation, and execution against a deterministic stub runner.
