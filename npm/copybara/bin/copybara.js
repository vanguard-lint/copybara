#!/usr/bin/env node

// SPDX-License-Identifier: Apache-2.0
// CLI entry point for @vanguard-lint/copybara (pure Node.js, zero dependencies).

"use strict";

const { main } = require("../lib/cli");

process.exitCode = main(process.argv.slice(2));
