# Contributing to Copybara

## Workflow

1. Update the normative specification (`.vanguard/docs/design/copybara.md`) or module contract (`.vanguard/docs/modules/<name>.md`) before editing code.
2. Check which documents watch the path you intend to edit:
   ```sh
   vanguard check --path npm/copybara --format json
   ```
3. Implement your change using Node.js 18+ built-in modules only (zero external dependencies).
4. Run tests and vanguard checks before opening a pull request:
   ```sh
   node --test npm/copybara/test/copybara.test.js
   vanguard check --format json --run-bindings
   ```
5. After reviewing updated watched documents and committing them, attest with `vanguard observe <doc-id>` and commit `.vanguard/vanguard.lock`.

## Git hooks

Enable the repository pre-commit hook after initializing git:

```sh
git config core.hooksPath .githooks
```
