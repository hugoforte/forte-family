// The two scripts of twin.yml as it runs them, with a made-up GitHub on this machine.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { PROJECTS } from "./local-projects.mjs";
import { AUTHKIT_NOT_TESTED } from "./sign-in-outcomes.mjs";
import { SIGN_IN } from "./twin-lib.mjs";

/** @param {string} name @param {Record<string, string>} env */
async function run(name, env) {
  const child = spawn(process.execPath, [fileURLToPath(new URL(name, import.meta.url))], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const out of [child.stdout, child.stderr]) out.setEncoding("utf8").on("data", (text) => (said += text));
  const [code] = await once(child, "close");
  return { code, said };
}

/** @type {{ title: string, state: string, comments: string[], closed_at: string | null, [name: string]: any }[]} */
let issues;
/** The newest pull request runs: when each began, and whether it could test AuthKit's pages. @type {{ began: string, warned: boolean, of?: string }[]} */
let pulls;
/** @type {import("node:http").Server} */
let server;

beforeEach(async () => {
  issues = [];
  pulls = [{ began: "2026-12-27T10:00:00Z", warned: false }];
  server = createServer(async (req, res) => {
    let text = "";
    for await (const part of req) text += part;
    const body = text && JSON.parse(text);
    const url = new URL(req.url ?? "", "http://localhost");
    const path = url.pathname.replace("/repos/o/r", "");
    /** @param {object} answer */
    const json = (answer) => res.end(JSON.stringify(answer));
    const issue = issues[Number(path.split("/")[2]) - 1];
    if (req.method === "GET" && path === "/issues") return json(issues.filter(({ state }) => state === url.searchParams.get("state")));
    if (req.method === "POST" && path === "/issues") return issues.push({ number: issues.length + 1, state: "open", user: { login: "github-actions[bot]" }, closed_at: null, ...body, comments: [] }), json({});
    if (req.method === "POST" && path.endsWith("/comments")) return issue.comments.push(body.body), json({});
    if (req.method === "PATCH") return Object.assign(issue, body, { closed_at: new Date().toISOString() }), json({});
    if (path.endsWith("/runs")) return json({ workflow_runs: pulls.map(({ began, of = "o/r" }, id) => ({ id, created_at: began, head_repository: { full_name: of } })) });
    if (path.endsWith("/jobs")) return json({ jobs: [{ id: path.split("/")[3], name: SIGN_IN.job, steps: [{ name: SIGN_IN.step, conclusion: "success" }] }] });
    if (path.endsWith("/annotations")) return json(pulls[Number(path.split("/")[2])].warned ? [{ title: AUTHKIT_NOT_TESTED }] : []);
    res.writeHead(404).end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
});
afterEach(() => void server.close());

/** One run of the job "tell". @param {Record<string, string>} env */
async function tell(env) {
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  const github = { GITHUB_TOKEN: "made-up", GITHUB_REPOSITORY: "o/r", GITHUB_SERVER_URL: "https://github.com", GITHUB_API_URL: `http://127.0.0.1:${port}`, GITHUB_RUN_ID: "77", GITHUB_SHA: "82e5785aaaa" };
  expect(await run("./twin-tell.mjs", { ...github, TESTED: "true", FAILED: "", STOPPED_WHILE: "", ...env })).toMatchObject({ code: 0 });
  return issues.map(({ title, state, comments }) => `${title}: ${state}, ${comments.length}`);
}

it("tells of red runs in one issue, which only a run that tested something closes", async () => {
  const RED = "The signed-in tests fail on main (the twin)";
  expect(await tell({ RESULT: "success" })).toEqual([]);
  expect(await tell({ RESULT: "failure", FAILED: '["[parent] › a test"]' })).toEqual([`${RED}: open, 0`]);
  expect(issues[0].body).toContain("- `[parent] › a test`");
  expect(await tell({ RESULT: "cancelled" })).toEqual([`${RED}: open, 1`]);
  // Without its secrets the job is green and has run no test.
  expect(await tell({ RESULT: "success", TESTED: "false" })).toEqual([`${RED}: open, 1`]);
  expect(await tell({ RESULT: "success" })).toEqual([`${RED}: closed, 2`]);
  expect(await tell({ RESULT: "failure", STOPPED_WHILE: "starting the app" })).toEqual([`${RED}: closed, 2`, `${RED}: open, 0`]);
});

it("tells once of AuthKit's pages, not of a fork's runs, and again only after new warnings", async () => {
  const AUTHKIT = "AuthKit's own pages are not being tested";
  const warned = (/** @type {string} */ of) => ["12", "11", "10"].map((hour) => ({ began: `2026-12-27T${hour}:00:00Z`, warned: true, of }));
  pulls = warned("someone/r");
  expect(await tell({ RESULT: "success" })).toEqual([]);
  pulls = warned("o/r").slice(1);
  expect(await tell({ RESULT: "success" })).toEqual([]);
  pulls = warned("o/r");
  expect(await tell({ RESULT: "success" })).toEqual([`${AUTHKIT}: open, 0`]);
  expect(await tell({ RESULT: "success" })).toEqual([`${AUTHKIT}: open, 0`]);
  // A person closes it.
  Object.assign(issues[0], { state: "closed", closed_at: "2026-12-27T13:00:00Z" });
  expect(await tell({ RESULT: "success" })).toEqual([`${AUTHKIT}: closed, 0`]);
  pulls = [...["16", "15", "14"].map((hour) => ({ began: `2026-12-27T${hour}:00:00Z`, warned: true })), ...pulls];
  expect(await tell({ RESULT: "success" })).toEqual([`${AUTHKIT}: closed, 0`, `${AUTHKIT}: open, 0`]);
  pulls = [{ began: "2026-12-27T17:00:00Z", warned: false }, ...pulls];
  expect(await tell({ RESULT: "success" })).toEqual([`${AUTHKIT}: closed, 0`, `${AUTHKIT}: closed, 1`]);
});

it.each([
  ["no test of a project passed", "success", PROJECTS.slice(1), 1, [`[${PROJECTS[0]}] › no test of it passed`]],
  ["each project had one that passed", "success", PROJECTS, 0, []],
  ["there is no report of a green run", "success", undefined, 1, PROJECTS.map((name) => `[${name}] › no test of it passed`)],
  ["the run stopped before the tests", "failure", undefined, 0, []],
])("when %s, names what failed and ends as it should", async (_, RAN, projects, code, failed) => {
  const folder = mkdtempSync(join(tmpdir(), "twin-failed-"));
  try {
    const [report, output] = [join(folder, "results.json"), join(folder, "output")];
    const specs = projects?.map((projectName) => ({ title: "a test", ok: true, tests: [{ projectName, status: "expected" }] }));
    if (specs) writeFileSync(report, JSON.stringify({ suites: [{ title: "a.spec.ts", specs }], stats: { expected: specs.length, skipped: 0, flaky: 0 } }));
    expect(await run("./twin-failed.mjs", { PLAYWRIGHT_JSON_OUTPUT_FILE: report, GITHUB_OUTPUT: output, RAN })).toMatchObject({ code });
    expect(readFileSync(output, "utf8")).toBe(`failed=${JSON.stringify(failed)}\n`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
