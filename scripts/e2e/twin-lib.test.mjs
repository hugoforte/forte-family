import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AUTHKIT_NOT_TESTED } from "./sign-in-outcomes.mjs";
import { authKitRuns, failedTests, IN_A_ROW, redText, SIGN_IN, takeBack, tell } from "./twin-lib.mjs";

/** @param {string} path */
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** @param {string} title @param {boolean} ok */
const spec = (title, ok, projectName = "parent") => ({ title, ok, tests: [{ projectName }], errors: ["made-up text of a page"] });

it("names the tests that failed, those in a group too, and says nothing of what they saw", () => {
  const report = {
    suites: [
      { title: "parent.spec.ts", specs: [spec("adds a Visit", false), spec("sees a trend", true)], suites: [{ title: "the Calendar", specs: [spec("goes through the weeks", false)] }] },
      { title: "phones.spec.ts", specs: [spec("opens every page", false, "phone-small")] },
    ],
  };
  expect(failedTests(report)).toEqual(["[parent] › parent.spec.ts › adds a Visit", "[parent] › parent.spec.ts › the Calendar › goes through the weeks", "[phone-small] › phones.spec.ts › opens every page"]);
});

describe("redText", () => {
  const run = { result: "failure", failed: [], stoppedWhile: "", commit: "82e5785aaaa", repoUrl: "https://github.com/o/r", runUrl: "https://github.com/o/r/actions/runs/1" };

  it("has the commit, the run and the names, which mention nobody and stay names", () => {
    const text = redText({ ...run, failed: ["a › @preview `x`\nb"], stoppedWhile: "running the tests" });
    expect(text).toContain("[82e5785](https://github.com/o/r/commit/82e5785aaaa): [the run](https://github.com/o/r/actions/runs/1)");
    expect(text).toContain("These tests failed:\n\n- `a › @preview x b`\n\n");
    expect(redText({ ...run, failed: Array.from({ length: 35 }, (_, i) => `test ${i}`) })).toMatch(/`test 29`\n- and 5 more\n/);
  });

  it("says how far a run came in which no test failed", () => {
    expect(redText({ ...run, stoppedWhile: "building the app and deploying the code onto the kept data" })).toContain("No test failed: the run stopped while `building the app and deploying the code onto the kept data`.");
    expect(redText({ ...run, result: "cancelled" })).toContain("The run was canceled, or it ran out of time.");
    expect(redText(run)).toContain("The run failed before or after the tests.");
  });

  it("links to a part of the guide that is there", () => {
    expect(redText(run)).toContain("ci-and-deploy.md#after-a-merge-the-twin");
    expect(read("docs/guides/ci-and-deploy.md")).toContain("\n## After a merge: the twin\n");
  });
});

/** GitHub with these open issues; keeps what it is asked to write. @param {any[]} issues */
function withIssues(issues) {
  /** @type {any[]} */
  const written = [];
  return {
    written,
    /** @type {import("./twin-lib.mjs").GitHub} */
    github: async (method, path, body) => {
      if (method === "GET") return path.startsWith("/issues?state=open&creator=github-actions%5Bbot%5D") ? issues : Promise.reject(new Error(path));
      written.push([method, path, body]);
      return {};
    },
  };
}
const bot = { login: "github-actions[bot]" };

describe("the issue", () => {
  it("is opened once, and added to while it is open", async () => {
    const none = withIssues([{ number: 4, title: "Red", user: { login: "someone" } }, { number: 5, title: "Red", user: bot, pull_request: {} }, { number: 6, title: "Other", user: bot }]);
    await tell(none.github, "Red", "why");
    expect(none.written).toEqual([["POST", "/issues", { title: "Red", body: "why" }]]);

    const one = withIssues([{ number: 7, title: "Red", user: bot }]);
    await tell(one.github, "Red", "again");
    expect(one.written).toEqual([["POST", "/issues/7/comments", { body: "again" }]]);
    await tell(one.github, "Red", "and again", { addsToOpen: false });
    expect(one.written).toHaveLength(1);
  });

  it("is closed with a word why, and only when there is one of the workflow's own", async () => {
    const one = withIssues([{ number: 7, title: "Red", user: bot }]);
    await takeBack(one.github, "Red", "green");
    expect(one.written).toEqual([
      ["POST", "/issues/7/comments", { body: "green" }],
      ["PATCH", "/issues/7", { state: "closed", state_reason: "completed" }],
    ]);
    const other = withIssues([{ number: 4, title: "Red", user: { login: "someone" } }]);
    await takeBack(other.github, "Red", "green");
    expect(other.written).toEqual([]);
  });
});

describe("authKitRuns", () => {
  /** GitHub with one run for each word, the newest first. @param {("in" | "warned" | "failed" | "not run" | "no job")[]} runs */
  const withRuns = (runs) => {
    const asked = { count: 0 };
    /** @type {import("./twin-lib.mjs").GitHub} */
    const github = async (_, path) => {
      asked.count++;
      if (path.startsWith("/actions/workflows/preview-playwright.yml/runs?event=pull_request&status=completed")) return { workflow_runs: runs.map((__, id) => ({ id })) };
      const [, kind, id] = /** @type {RegExpMatchArray} */ (path.match(/^\/(actions\/runs|check-runs)\/(\d+)\//));
      const how = runs[Number(id)];
      if (kind === "check-runs") return [{ title: "", message: "Node.js 20 is deprecated" }, ...(how === "warned" ? [{ title: AUTHKIT_NOT_TESTED }] : [])];
      const conclusion = { in: "success", warned: "success", failed: "failure", "not run": "skipped", "no job": "" }[how];
      return { jobs: how === "no job" ? [] : [{ id, name: "e2e-guest", steps: [{ name: SIGN_IN.step, conclusion }] }] };
    };
    return { github, asked };
  };

  it.each(
    /** @type {[any[], object][]} */ ([
      [["in", "warned", "warned", "warned"], { warned: 0, isIn: true }],
      [["warned", "warned", "in", "warned"], { warned: 2, isIn: false }],
      [["warned", "not run", "warned", "no job", "warned", "in"], { warned: IN_A_ROW, isIn: false }],
      [["warned", "failed", "warned", "warned"], { warned: 1, isIn: false }],
      [["failed", "in"], { warned: 0, isIn: false }],
      [["not run"], { warned: 0, isIn: false }],
      [[], { warned: 0, isIn: false }],
    ]),
  )("of %j the newest in a row count", async (runs, expected) => {
    expect(await authKitRuns(withRuns(runs).github)).toEqual(expected);
  });

  it("asks for no more than it needs", async () => {
    const { github, asked } = withRuns(["warned", "warned", "warned", "warned", "warned"]);
    await authKitRuns(github);
    expect(asked.count).toBe(1 + 2 * IN_A_ROW);
  });

  it("looks for a job, a step and a warning that are there", () => {
    const workflow = read(`.github/workflows/${SIGN_IN.workflow}`);
    expect(workflow).toContain(`\n  ${SIGN_IN.job}:\n`);
    expect(workflow).toContain(`- name: ${SIGN_IN.step}\n`);
    expect(read("scripts/e2e/sign-in-page.mjs")).toContain("::warning title=${AUTHKIT_NOT_TESTED}::");
  });
});

describe("the workflow", () => {
  const workflow = read(".github/workflows/twin.yml");

  it("runs for a push to main and for nothing else", () => {
    expect(workflow.match(/\non:\n([\s\S]*?)\n\S/)?.[1].match(/^ {2}\S.*$/gm)).toEqual(["  push:"]);
    expect(workflow).toContain("\n    branches: [main]\n");
  });

  it("keeps the export alone, by a name of the run, and only of a green one", () => {
    const steps = workflow.split(/\n {6}- /).filter((step) => step.includes("actions/cache"));
    expect(steps.map((step) => step.match(/uses: (\S+)/)?.[1])).toEqual(["actions/cache/restore@v4", "actions/cache/save@v4"]);
    for (const step of steps) expect(step).toMatch(/\n {10}path: \.twin\/family\.zip\n {10}key: twin-family-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
    expect(steps[1]).toContain("if: ${{ success() && steps.run.outcome == 'success' }}");
    expect(workflow).toContain("run: node scripts/e2e/local.mjs --data=.twin/family.zip --grep-invert=@fresh-seed\n");
  });
});
