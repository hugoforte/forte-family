import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { fetchSource } from "./vercel-ignore-build.mjs";

const script = join(dirname(fileURLToPath(import.meta.url)), "vercel-ignore-build.mjs");
const gitEnv = {
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.org",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.org",
};

let dirs = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

/** A repository with an `origin` whose main holds one app file and one prototype file. */
function repo() {
  const root = mkdtempSync(join(tmpdir(), "vercel-ignore-"));
  dirs.push(root);
  const origin = join(root, "origin.git");
  const work = join(root, "work");
  const git = (...args) => execFileSync("git", args, { cwd: work, env: { ...process.env, ...gitEnv }, encoding: "utf8" }).trim();
  execFileSync("git", ["init", "--bare", "-q", "-b", "main", origin]);
  mkdirSync(join(work, "src"), { recursive: true });
  mkdirSync(join(work, "prototype"));
  git("init", "-q", "-b", "main");
  git("config", "core.autocrlf", "false");
  git("remote", "add", "origin", origin);
  const write = (file, text) => writeFileSync(join(work, file), text);
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  write("src/app.ts", "export {};\n");
  write("prototype/index.html", "<p>one</p>\n");
  const first = commit("first");
  git("push", "-q", "origin", "main");
  const run = (env) =>
    spawnSync(process.execPath, [script], { cwd: work, env: { ...process.env, ...env }, encoding: "utf8" }).status;
  return { work, git, write, commit, first, run };
}

describe("fetchSource", () => {
  const vercel = { VERCEL_GIT_PROVIDER: "github", VERCEL_GIT_REPO_OWNER: "someone", VERCEL_GIT_REPO_SLUG: "family" };

  it("fetches from the GitHub repository Vercel names, since Vercel's clone has no remote", () => {
    expect(fetchSource(vercel, false)).toBe("https://github.com/someone/family.git");
  });

  it("uses origin where there is one", () => {
    expect(fetchSource(vercel, true)).toBe("origin");
  });

  it("gives up, so the build goes ahead, with neither", () => {
    expect(() => fetchSource({}, false)).toThrow(/No origin remote/);
    expect(() => fetchSource({ ...vercel, VERCEL_GIT_PROVIDER: "gitlab" }, false)).toThrow(/gitlab/);
  });
});

// Each test runs git and the script as child processes, which outlast the
// default 5 s timeout when the whole suite runs at once.
describe("vercel-ignore-build", { timeout: 30_000 }, () => {
  it("skips a production build when only the prototype changed since the last deployment", () => {
    const r = repo();
    r.write("prototype/index.html", "<p>two</p>\n");
    r.commit("prototype only");
    expect(r.run({ VERCEL_ENV: "production", VERCEL_GIT_PREVIOUS_SHA: r.first })).toBe(0);
  });

  it("builds production when the app changed in any commit since the last deployment, not only the newest", () => {
    const r = repo();
    r.write("src/app.ts", "export const x = 1;\n");
    r.commit("app");
    r.write("prototype/index.html", "<p>two</p>\n");
    r.commit("prototype");
    expect(r.run({ VERCEL_ENV: "production", VERCEL_GIT_PREVIOUS_SHA: r.first })).toBe(1);
  });

  it("builds production when Vercel names no previous deployment", () => {
    const r = repo();
    r.write("prototype/index.html", "<p>two</p>\n");
    r.commit("prototype only");
    expect(r.run({ VERCEL_ENV: "production", VERCEL_GIT_PREVIOUS_SHA: "" })).toBe(1);
  });

  it("builds when an app file moved into prototype/", () => {
    const r = repo();
    renameSync(join(r.work, "src/app.ts"), join(r.work, "prototype/app.ts"));
    r.commit("move");
    expect(r.run({ VERCEL_ENV: "production", VERCEL_GIT_PREVIOUS_SHA: r.first })).toBe(1);
  });

  it("judges a preview by the whole branch against main, so a prototype-only commit after an app change still builds", () => {
    const r = repo();
    r.git("checkout", "-q", "-b", "feature");
    r.write("src/app.ts", "export const x = 1;\n");
    r.commit("app");
    r.git("push", "-q", "origin", "feature");
    expect(r.run({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "feature" })).toBe(1);
    r.write("prototype/index.html", "<p>two</p>\n");
    r.commit("prototype");
    r.git("push", "-q", "origin", "feature");
    expect(r.run({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "feature" })).toBe(1);
  });

  it("skips a preview whose branch changes only the prototype", () => {
    const r = repo();
    r.git("checkout", "-q", "-b", "feature");
    r.write("prototype/index.html", "<p>two</p>\n");
    r.commit("prototype");
    r.git("push", "-q", "origin", "feature");
    expect(r.run({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "feature" })).toBe(0);
  });
});
