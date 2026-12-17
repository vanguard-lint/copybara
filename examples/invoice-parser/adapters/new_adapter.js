"use strict";

const fs = require("fs");
const { runCheckpoints } = require("../new_impl");

const data = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
process.stdout.write(JSON.stringify(runCheckpoints(data)) + "\n");
