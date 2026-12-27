#!/usr/bin/env node
// @ts-check
// Run after the twin's tests (.github/workflows/twin.yml), in a job of its own that
// holds no test secret: opens an issue when they were not green, or adds to the open
// one, and closes it when they were. The same for AuthKit's own pages, when several
// pull requests in a row could not test them (twin-lib.mjs).
//
// Needs GITHUB_TOKEN (issues: write, actions: read, checks: read) and, from the
// tests' job, RESULT, TESTED ("true" once there was something to test with), FAILED
// (names, as JSON) and STOPPED_WHILE.
import { authKitRuns, closedAt, IN_A_ROW, redText, takeBack, tell } from "./twin-lib.mjs";

const RED = "The signed-in tests fail on main (the twin)";
const AUTHKIT = "AuthKit's own pages are not being tested";

const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_API_URL, GITHUB_RUN_ID, GITHUB_SHA: commit = "", RESULT = "", TESTED, FAILED, STOPPED_WHILE = "" } = process.env;
if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !commit || !RESULT) throw new Error("Missing GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA or RESULT");
const repoUrl = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}`;
const runUrl = `${repoUrl}/actions/runs/${GITHUB_RUN_ID}`;

/** @type {import("./twin-lib.mjs").GitHub} */
async function github(method, path, body) {
  const res = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}${path}`, {
    method,
    headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: "application/vnd.github+json" },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`GitHub ${method} ${path} answered ${res.status}: ${await res.text()}`);
  return res.json();
}

if (RESULT !== "success") {
  await tell(github, RED, redText({ result: RESULT, failed: JSON.parse(FAILED || "[]"), stoppedWhile: STOPPED_WHILE, commit, repoUrl, runUrl }));
} else if (TESTED === "true") {
  await takeBack(github, RED, `The signed-in tests passed for [${commit.slice(0, 7)}](${repoUrl}/commit/${commit}): [the run](${runUrl}).`);
}

const { warned, isIn } = await authKitRuns(github, GITHUB_REPOSITORY, await closedAt(github, AUTHKIT));
console.log(isIn ? "The newest pull request signed in through AuthKit's pages." : `Newest pull requests in a row that could not test AuthKit's pages: ${warned}.`);
if (warned === IN_A_ROW) {
  const body = `The last ${IN_A_ROW} pull request runs in a row could not sign in through AuthKit's own pages, for a reason that is not the app's, so nothing tests that way in. Each run's page has the warning with the reason. Sign in on a preview by hand. If that works, AuthKit's page has other words now, or asks for a human: see "How the tests sign in" in docs/guides/ci-and-deploy.md. After a pull request that signs in again, the next merge closes this issue.`;
  await tell(github, AUTHKIT, body, { addsToOpen: false });
} else if (isIn) {
  await takeBack(github, AUTHKIT, "The newest pull request signed in through AuthKit's own pages again.");
}
