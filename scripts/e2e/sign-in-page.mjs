#!/usr/bin/env node
// @ts-check
// Runs the test that signs in through AuthKit's own pages
// (e2e/sign-in-page.spec.ts), and says what came of it in words of its own
// (sign-in-outcomes.mjs).
//
// Playwright writes what a test types and where it goes into its errors, the
// names of its steps, its reports and the picture of the page beside them: here
// the password, and the address with AuthKit's code. The logs and artifacts of a
// public repository are open to anyone. So nothing that Playwright writes is
// shown, and its files are deleted. sign-in-page.check.mjs tests that.
//
// To see what went wrong, run the test on your own PC:
//   npm run test:e2e -- --project=sign-in-page
//
// It fails only when the app is at fault. When AuthKit is, it warns.
// E2E_SIGN_IN_TIMES (1 unless set) says how often to sign in, to learn how
// steady AuthKit's pages are.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { NOT_JUDGED, REACHED } from "./sign-in-outcomes.mjs";

const MOST_TIMES = 20;
// WorkOS takes 10 sign-ins a minute for one address, and the other jobs sign the
// same Parent in meanwhile.
const EVERY_MS = 15_000;

const times = Number(process.env.E2E_SIGN_IN_TIMES || 1);
if (!Number.isInteger(times) || times < 1 || times > MOST_TIMES) throw new Error(`E2E_SIGN_IN_TIMES has to be a whole number from 1 to ${MOST_TIMES}`);

/** @typedef {{ type: string, description?: string }} Note */
/** @typedef {{ status: string, annotations?: Note[] }} Result */

/**
 * The words for a note of the test, and none for anything else it may hold.
 * @param {Record<string, string>} words
 * @param {Result | undefined} result
 * @param {string} type
 */
function said(words, result, type) {
  const note = result?.annotations?.filter((one) => one.type === type).at(-1)?.description;
  return note !== undefined && Object.hasOwn(words, note) ? words[note] : undefined;
}

/** @returns {Promise<{ kind: "in" | "notJudged" | "failed", text: string }>} */
async function signInOnce() {
  const folder = mkdtempSync(join(tmpdir(), "sign-in-page-"));
  try {
    const report = join(folder, "report.json");
    const args = ["playwright", "test", "--project=sign-in-page", "--retries=1", "--reporter=json", `--output=${join(folder, "results")}`];
    const child = spawn("npx", args, {
      stdio: "ignore",
      // npx is a .cmd script on Windows, which only a shell can start.
      shell: process.platform === "win32",
      env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: report, DEBUG: "" },
    });
    await new Promise((resolve, reject) => child.on("error", reject).on("close", resolve));
    /** @type {Result[]} */
    let results = [];
    try {
      const { suites } = JSON.parse(readFileSync(report, "utf8"));
      results = suites[0].specs[0].tests[0].results;
    } catch {
      // Not why: the error may repeat what it could not read.
      return { kind: "failed", text: "Playwright ended without a result" };
    }
    // AuthKit's fault at the second try does not take back what the first one found.
    const last = results.filter(({ status }) => status !== "skipped").at(-1) ?? results.at(-1);
    if (last?.status === "passed") return { kind: "in", text: `signed in${results.length > 1 ? ", at the second try" : ""}` };
    if (last?.status === "skipped") return { kind: "notJudged", text: said(NOT_JUDGED, last, "notJudged") ?? "skipped" };
    return { kind: "failed", text: `the app did not take the Parent in. It came as far as: ${said(REACHED, last, "reached") ?? "nowhere"}` };
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

const counts = { in: 0, notJudged: 0, failed: 0 };
for (let time = 1; time <= times; time++) {
  const started = Date.now();
  const { kind, text } = await signInOnce();
  counts[kind]++;
  const took = Date.now() - started;
  console.log(`Sign-in ${time} of ${times}: ${text} (${(took / 1000).toFixed(1)} s)`);
  if (kind === "notJudged") console.log(`::warning title=AuthKit's pages were not tested::${text}`);
  if (kind === "failed") console.log(`::error title=Signing in through AuthKit failed::${text}. Run it on your own PC to see more: npm run test:e2e -- --project=sign-in-page`);
  if (time < times) await wait(Math.max(0, EVERY_MS - took));
}
if (times > 1) console.log(`Signed in ${counts.in} of ${times} times. AuthKit's fault: ${counts.notJudged}. The app's: ${counts.failed}.`);
process.exitCode = counts.failed > 0 ? 1 : 0;
