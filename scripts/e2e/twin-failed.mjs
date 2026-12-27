#!/usr/bin/env node
// @ts-check
// Gives the names of the tests that failed, as JSON, to the job that tells of them:
// from Playwright's JSON report at PLAYWRIGHT_JSON_OUTPUT_FILE to the output "failed"
// of this step. Without a report no test ran to its end, and there are no names.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { failedTests } from "./twin-lib.mjs";

const { PLAYWRIGHT_JSON_OUTPUT_FILE: report, GITHUB_OUTPUT } = process.env;
if (!report || !GITHUB_OUTPUT) throw new Error("Missing PLAYWRIGHT_JSON_OUTPUT_FILE or GITHUB_OUTPUT");
const failed = existsSync(report) ? failedTests(JSON.parse(readFileSync(report, "utf8"))) : [];
console.log(`${failed.length} tests failed`);
appendFileSync(GITHUB_OUTPUT, `failed=${JSON.stringify(failed)}\n`);
