# @vanguard-lint/copybara

Verification-first migration harness orchestrated by [vanguard-spec](https://github.com/vanguard-lint/vanguard-spec).

## Install

```sh
npm install -g @vanguard-lint/copybara @vanguard-lint/vanguard-spec
```

Requires Node `>= 14` and Python `>= 3.10` (zero third-party Python dependencies).

## Quickstart (decoupled harness)

Keep your real repository clean by initializing Copybara in a standalone migration workspace:

```sh
mkdir my-migration && cd my-migration
copybara init --target ../path-to-real-repo --mode A
```

See the full documentation at https://github.com/vanguard-lint/copybara.
