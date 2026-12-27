// @ts-check
// What the twin's run (.github/workflows/twin.yml) tells of itself in an issue, and
// of AuthKit's pages. The issues are public: they hold names of tests, the commit
// and words from here, and nothing that a log or a page said.
import { AUTHKIT_NOT_TESTED } from "./sign-in-outcomes.mjs";

/** @typedef {(method: "GET" | "POST" | "PATCH", path: string, body?: object) => Promise<any>} GitHub  a request under the repository */
/** @typedef {{ title: string, specs?: { title: string, ok: boolean, tests: { projectName: string, status?: string }[] }[], suites?: Suite[] }} Suite */

const MOST_NAMES = 30;

/**
 * The names of the tests that failed at each try, from Playwright's JSON report.
 * @param {{ suites: Suite[] }} report
 * @returns {string[]}
 */
export function failedTests(report) {
  /** @param {Suite} suite @param {string[]} above @returns {string[]} */
  const inSuite = (suite, above) => {
    const path = [...above, suite.title];
    return [
      ...(suite.specs ?? []).filter(({ ok }) => !ok).map(({ title, tests }) => [`[${tests[0]?.projectName}]`, ...path, title].join(" › ")),
      ...(suite.suites ?? []).flatMap((inner) => inSuite(inner, path)),
    ];
  };
  return report.suites.flatMap((suite) => inSuite(suite, []));
}

/**
 * The projects of which no test passed, in words like the names of tests: Playwright
 * ends with 0 also when each test was skipped or left out by a tag.
 * @param {{ suites: Suite[] }} report @param {string[]} projects @returns {string[]}
 */
export function untested(report, projects) {
  /** @param {Suite} suite @returns {string[]} */
  const passedIn = ({ specs = [], suites = [] }) => [
    ...specs.flatMap(({ tests }) => tests.filter(({ status }) => status === "expected" || status === "flaky").map(({ projectName }) => projectName)),
    ...suites.flatMap(passedIn),
  ];
  const passed = new Set(report.suites.flatMap(passedIn));
  return projects.filter((name) => !passed.has(name)).map((name) => `[${name}] › no test of it passed`);
}

/** Text that stays code in Markdown: no name in it is a mention or a link. @param {string} text */
const code = (text) => `\`${text.replace(/[`\s]+/g, " ").trim().slice(0, 200)}\``;

/**
 * The issue about a run that was not green.
 * @param {{ result: string, failed: string[], stoppedWhile: string, commit: string, repoUrl: string, runUrl: string }} run
 */
export function redText({ result, failed, stoppedWhile, commit, repoUrl, runUrl }) {
  const names = failed.slice(0, MOST_NAMES).map((name) => `- ${code(name)}`);
  if (failed.length > MOST_NAMES) names.push(`- and ${failed.length - MOST_NAMES} more`);
  const what =
    failed.length > 0
      ? `These tests failed:\n\n${names.join("\n")}`
      : stoppedWhile
        ? `No test failed: the run stopped while ${code(stoppedWhile)}.`
        : result === "cancelled"
          ? "The run was canceled, or it ran out of time."
          : "The run failed before or after the tests.";
  return [
    `The signed-in tests on the twin did not pass for [${commit.slice(0, 7)}](${repoUrl}/commit/${commit}): [the run](${runUrl}).`,
    what,
    `The twin holds no release back, so look at the live app too. The next run starts from the data of the last green one. What to do is in ["After a merge: the twin"](${repoUrl}/blob/main/docs/guides/ci-and-deploy.md#after-a-merge-the-twin). The next green run closes this issue.`,
  ].join("\n\n");
}

/**
 * The issues that a workflow made with this title. Anyone may open an issue in a
 * public repository, so one with the same title by a person is not among them.
 * @param {GitHub} github @param {string} title @param {"open" | "closed"} state @returns {Promise<any[]>}
 */
async function issuesOf(github, title, state) {
  const issues = await github("GET", `/issues?state=${state}&creator=${encodeURIComponent("github-actions[bot]")}&sort=updated&direction=desc&per_page=100`);
  return issues.filter((/** @type {any} */ issue) => issue.title === title && issue.user.login === "github-actions[bot]" && !issue.pull_request);
}

/** @param {GitHub} github @param {string} title @returns {Promise<number | undefined>} */
const openIssue = async (github, title) => (await issuesOf(github, title, "open"))[0]?.number;

/** When such an issue was last closed, by this or by a person; "" when none was. @param {GitHub} github @param {string} title @returns {Promise<string>} */
export const closedAt = async (github, title) => (await issuesOf(github, title, "closed")).map((issue) => issue.closed_at).sort().at(-1) ?? "";

/**
 * Opens the issue with this title, or adds to the one that is open.
 * @param {GitHub} github @param {string} title @param {string} body @param {{ addsToOpen?: boolean }} [options]
 */
export async function tell(github, title, body, { addsToOpen = true } = {}) {
  const open = await openIssue(github, title);
  if (open === undefined) return void (await github("POST", "/issues", { title, body }));
  if (addsToOpen) await github("POST", `/issues/${open}/comments`, { body });
}

/** Closes the issue with this title, when there is one. @param {GitHub} github @param {string} title @param {string} body */
export async function takeBack(github, title, body) {
  const open = await openIssue(github, title);
  if (open === undefined) return;
  await github("POST", `/issues/${open}/comments`, { body });
  await github("PATCH", `/issues/${open}`, { state: "closed", state_reason: "completed" });
}

/** Where each pull request signs in through AuthKit's pages (preview-playwright.yml). */
export const SIGN_IN = { workflow: "preview-playwright.yml", job: "e2e-guest", step: "Sign in through AuthKit's own pages" };

/**
 * After how many runs in a row that could not test AuthKit's pages there is an
 * issue. Each run tries twice. In the first 20 sign-ins of CI not one failed, so
 * even if as many as 1 run in 7 did, which those 20 would just allow, three in a
 * row would come by chance once in about 350. Two could be one short fault of
 * WorkOS's, met by two pushes; more than three would leave the way in untested for
 * days, since there are few pull requests.
 */
export const IN_A_ROW = 3;

/**
 * How many of the newest runs, one after the other, could not test AuthKit's pages
 * (at most IN_A_ROW), and whether the newest one signed in. A run that did not get
 * to that step says nothing. Nor does one of another repository's pull request, which
 * brings a workflow file of its own and could print the warning itself.
 * @param {GitHub} github
 * @param {string} repository this one, as owner/name
 * @param {string} [since] only runs that began later count: when the issue was last closed, so that one a person closed stays closed until there is news
 */
export async function authKitRuns(github, repository, since = "") {
  const { workflow_runs: runs } = await github("GET", `/actions/workflows/${SIGN_IN.workflow}/runs?event=pull_request&status=completed&per_page=30`);
  let warned = 0;
  for (const run of runs) {
    if (run.head_repository?.full_name !== repository || run.created_at <= since) continue;
    const { jobs } = await github("GET", `/actions/runs/${run.id}/jobs?per_page=100`);
    const job = jobs.find((/** @type {any} */ one) => one.name === SIGN_IN.job);
    const ended = job?.steps.find((/** @type {any} */ step) => step.name === SIGN_IN.step)?.conclusion;
    // Red is the app's fault: AuthKit did its part, or the pull request has to be mended first.
    if (ended === "failure") return { warned, isIn: false };
    if (ended !== "success") continue;
    const notes = await github("GET", `/check-runs/${job.id}/annotations?per_page=100`);
    if (!notes.some((/** @type {any} */ note) => note.title === AUTHKIT_NOT_TESTED)) return { warned, isIn: warned === 0 };
    if (++warned === IN_A_ROW) break;
  }
  return { warned, isIn: false };
}
