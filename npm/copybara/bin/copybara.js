#!/usr/bin/env node

// SPDX-License-Identifier: Apache-2.0
// CLI entry point for @vanguard-lint/copybara (pure Node.js, zero dependencies).

"use strict";

const { main } = require("../lib/cli");

Promise.resolve(main(process.argv.slice(2)))
  .then((code) => {
    process.exitCode = typeof code === "number" ? code : 0;
  })
  .catch((err) => {
    process.stderr.write(`error: ${err.message}\n`);
    process.exitCode = 1;
  });
