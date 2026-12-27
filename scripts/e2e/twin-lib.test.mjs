import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROJECTS } from "./local-projects.mjs";
import { AUTHKIT_NOT_TESTED } from "./sign-in-outcomes.mjs";
import { authKitRuns, closedAt, failedTests, IN_A_ROW, redText, SIGN_IN, takeBack, tell, untested } from "./twin-lib.mjs";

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

describe("untested", () => {
  /** @param {string[]} statuses of the tests, by project */
  const reportOf = (...statuses) => ({
    suites: [{ title: "a.spec.ts", suites: [{ title: "a group", specs: statuses.map((one) => ({ title: "a test", ok: true, tests: [{ projectName: one.split(" ")[0], status: one.split(" ")[1] }] })) }] }],
  });

  it("names the projects of which no test passed, so that a run without tests is not green", () => {
    expect(untested(reportOf("parent expected", "parent skipped", "child flaky"), ["parent", "child"])).toEqual([]);
    expect(untested(reportOf("parent expected", "child skipped"), ["parent", "child", "family"])).toEqual(["[child] › no test of it passed", "[family] › no test of it passed"]);
    expect(untested({ suites: [] }, ["parent"])).toEqual(["[parent] › no test of it passed"]);
  });

  it("knows the projects that a run without a --project has, and Playwright knows them", () => {
    const config = read("playwright.config.ts");
    for (const name of PROJECTS) expect(config).toContain(`{ name: "${name}", `);
    expect(read("scripts/e2e/local.mjs")).toContain("PROJECTS.map((name) => `--project=${name}`)");
  });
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

describe("closedAt", () => {
  it("is when the workflow's newest issue with that title was closed, by whomever", async () => {
    const closed = [
      { title: "Other", user: bot, closed_at: "2026-12-30T00:00:00Z" },
      { title: "Red", user: { login: "someone" }, closed_at: "2026-12-29T00:00:00Z" },
      { title: "Red", user: bot, closed_at: "2026-12-20T00:00:00Z" },
      { title: "Red", user: bot, closed_at: "2026-12-28T00:00:00Z" },
    ];
    /** @type {string[]} */
    const asked = [];
    /** @type {import("./twin-lib.mjs").GitHub} */
    const github = async (_, path) => (asked.push(path), closed);
    expect(await closedAt(github, "Red")).toBe("2026-12-28T00:00:00Z");
    expect(await closedAt(github, "None")).toBe("");
    expect(asked[0]).toMatch(/^\/issues\?state=closed&creator=github-actions%5Bbot%5D&sort=updated&direction=desc&/);
  });
});

describe("authKitRuns", () => {
  const OURS = "o/r";
  /** The time of a run: the newest, 0, began last. @param {number} id */
  const began = (id) => `2026-12-27T12:${59 - id}:00Z`;
  /** GitHub with one run for each word, the newest first. @param {("in" | "warned" | "failed" | "not run" | "no job")[]} runs @param {(string | null)[]} [from] whose branch each is of, ours unless said */
  const withRuns = (runs, from = []) => {
    const asked = { count: 0 };
    /** @type {import("./twin-lib.mjs").GitHub} */
    const github = async (_, path) => {
      asked.count++;
      if (path.startsWith("/actions/workflows/preview-playwright.yml/runs?event=pull_request&status=completed")) return { workflow_runs: runs.map((__, id) => ({ id, created_at: began(id), head_repository: from[id] === null ? null : { full_name: from[id] ?? OURS } })) };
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
    expect(await authKitRuns(withRuns(runs).github, OURS)).toEqual(expected);
  });

  it("asks for no more than it needs", async () => {
    const { github, asked } = withRuns(["warned", "warned", "warned", "warned", "warned"]);
    await authKitRuns(github, OURS);
    expect(asked.count).toBe(1 + 2 * IN_A_ROW);
  });

  // A pull request from a fork brings its own workflow file, which can print any
  // warning and call any step by this name.
  it("does not hear a pull request of another repository, nor one whose repository is gone", async () => {
    expect(await authKitRuns(withRuns(["warned", "warned", "warned"], ["someone/r", "someone/r", null]).github, OURS)).toEqual({ warned: 0, isIn: false });
    expect(await authKitRuns(withRuns(["in", "warned", "failed", "warned", "warned"], ["someone/r", OURS, "someone/r"]).github, OURS)).toEqual({ warned: IN_A_ROW, isIn: false });
  });

  // Else each merge would open the issue again that a person has just closed.
  it("counts only what came after the issue was last closed", async () => {
    const { github } = withRuns(["warned", "warned", "warned", "warned"]);
    expect(await authKitRuns(github, OURS, began(0))).toEqual({ warned: 0, isIn: false });
    expect(await authKitRuns(github, OURS, began(2))).toEqual({ warned: 2, isIn: false });
    expect(await authKitRuns(github, OURS, began(3))).toEqual({ warned: IN_A_ROW, isIn: false });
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

  it("runs for a push to main, or for who may write here and asks for it on main, and for nothing else", () => {
    expect(workflow.match(/\non:\n([\s\S]*?)\n\S/)?.[1].match(/^ {2}[^\s#].*$/gm)).toEqual(["  push:", "  workflow_dispatch:"]);
    expect(workflow).toContain("\n    branches: [main]\n");
    const jobs = workflow.slice(workflow.indexOf("\njobs:\n")).split(/\n(?= {2}\w+:\n)/).slice(1);
    expect(jobs.map((job) => job.match(/^ {4}if: (.*)$/m)?.[1])).toEqual(["github.ref == 'refs/heads/main'", "always() && github.ref == 'refs/heads/main'"]);
  });

  it("gives no job both the tests' secrets and the right to write", () => {
    const jobs = workflow.slice(workflow.indexOf("\njobs:\n")).split(/\n(?= {2}\w+:\n)/).slice(1);
    expect(workflow).toContain("\npermissions: {}\n");
    expect(jobs.map((job) => [/secrets\./.test(job), /: write$/m.test(job)])).toEqual([[true, false], [false, true]]);
  });

  it("starts from the kept data after a push, and anew when a person asks for the run", () => {
    expect(workflow).toContain("- name: Get the data of the last green run\n        if: env.HAS_E2E == 'true' && github.event_name == 'push'\n");
  });

  it("looks at what was tested before it keeps the data", () => {
    const [look, keep] = ["run: node scripts/e2e/twin-failed.mjs\n", "uses: actions/cache/save@v4\n"].map((step) => workflow.indexOf(step));
    expect(look).toBeGreaterThan(0);
    expect(keep).toBeGreaterThan(look);
    expect(workflow).toContain("if: ${{ !cancelled() && (steps.run.outcome == 'success' || steps.run.outcome == 'failure') }}\n");
  });

  it("keeps the export alone, by a name of the run, and only of a green one", () => {
    const steps = workflow.split(/\n {6}- /).filter((step) => step.includes("actions/cache"));
    expect(steps.map((step) => step.match(/uses: (\S+)/)?.[1])).toEqual(["actions/cache/restore@v4", "actions/cache/save@v4"]);
    for (const step of steps) expect(step).toMatch(/\n {10}path: \.twin\/family\.zip\n {10}key: twin-family-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
    expect(steps[1]).toContain("if: ${{ success() && steps.run.outcome == 'success' }}");
    expect(workflow).toContain("run: node scripts/e2e/local.mjs --data=.twin/family.zip --grep-invert=@fresh-seed\n");
  });
});
