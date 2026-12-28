#!/usr/bin/env node
// @ts-check
// Looks at Playwright's JSON report (PLAYWRIGHT_JSON_OUTPUT_FILE) after the twin's
// tests. Gives the names of those that failed, as JSON, to the job that tells of
// them: the output "failed" of this step. When the tests ended green (RAN is
// "success") and yet a project has no test that passed, that is the failure: it names
// the project and ends with 1. Without a report no test ran to its end.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { PROJECTS } from "./local-projects.mjs";
import { failedTests, untested } from "./twin-lib.mjs";

const { PLAYWRIGHT_JSON_OUTPUT_FILE: path, GITHUB_OUTPUT, RAN } = process.env;
if (!path || !GITHUB_OUTPUT || !RAN) throw new Error("Missing PLAYWRIGHT_JSON_OUTPUT_FILE, GITHUB_OUTPUT or RAN");
const report = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : { suites: [] };
const failed = [...failedTests(report), ...(RAN === "success" ? untested(report, PROJECTS) : [])];
const { expected = 0, flaky = 0, skipped = 0 } = report.stats ?? {};
console.log(`${expected + flaky} tests passed, ${skipped} were skipped, ${failed.length} failed`);
appendFileSync(GITHUB_OUTPUT, `failed=${JSON.stringify(failed)}\n`);
if (RAN === "success" && failed.length > 0) {
  console.log(`::error title=The twin did not test everything::${failed.join("; ")}`);
  process.exitCode = 1;
}
