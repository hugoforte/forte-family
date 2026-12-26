import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { getHeapStatistics } from "node:v8";
import { describe, expect, it } from "vitest";
import { OVER_LIMIT } from "./limited.mjs";

const SCRIPT = fileURLToPath(new URL("limited.mjs", import.meta.url));
/** @param {string} script */
const node = (script) => [process.execPath, "-e", script];
const LASTS = "setTimeout(() => {}, 60_000);";
// Memory outside the JavaScript heap, which no Node option limits. It ends by
// itself at 600 MB, so a limit that does not work takes no more than that.
const TAKES_MEMORY = `const kept = []; const timer = setInterval(() => { kept.push(Buffer.alloc(10 * 1024 * 1024, 1)); if (kept.length === 60) clearInterval(timer); }, 40); ${LASTS}`;
/** Starts a process apart from itself, through a parent that is gone at once. @param {string} script */
const startsApart = (script) => {
  const launcher = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(script)}], { detached: true, stdio: "inherit" }).unref();`;
  return `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(launcher)}], { detached: true, stdio: "inherit" }).unref();`;
};
const TELLS_PID = 'require("node:fs").writeSync(1, `pid ${process.pid}\\n`);';

/** @param {string[]} options @param {string[]} command */
function start(options, command) {
  const child = spawn(process.execPath, [SCRIPT, ...options, ...command], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => (output += text));
  const ended = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
  return { child, ended, output: () => output, pids: () => [...output.matchAll(/^pid (\d+)/gm)].map((match) => Number(match[1])) };
}

/** @param {number} pid */
const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
/** @param {number[]} pids */
const gone = (pids) => expect.poll(() => pids.filter(alive), { timeout: 10_000 }).toEqual([]);

describe.skipIf(process.platform === "darwin")("a run under limits", { timeout: 40_000 }, () => {
  it("is the command itself while it stays under them", async () => {
    const run = start([], node('console.log(process.argv.slice(1).join("|")); process.exitCode = 3').concat("two words", 'a "quote"'));
    expect(await run.ended).toBe(3);
    expect(run.output()).toContain('two words|a "quote"');
  });

  it("stops at the memory limit, for memory outside the heap", async () => {
    const run = start(["--memory=250"], node(TELLS_PID + TAKES_MEMORY));
    expect(await run.ended).toBe(OVER_LIMIT);
    expect(run.output()).toMatch(/Stopped: .* took \d+ MB of memory, over its limit of 250 MB/);
    expect(run.pids()).toHaveLength(1);
    await gone(run.pids());
  });

  it("counts and stops what the command started apart from itself", async () => {
    const run = start(["--memory=250"], node(startsApart(TELLS_PID + TAKES_MEMORY) + TELLS_PID + LASTS));
    expect(await run.ended).toBe(OVER_LIMIT);
    expect(run.output()).toContain("over its limit of 250 MB");
    expect(run.pids()).toHaveLength(2);
    await gone(run.pids());
  });

  it("stops at the time limit, also a command that never lets go of its thread", async () => {
    const run = start(["--minutes=0.1"], node(`${TELLS_PID} for (;;);`));
    expect(await run.ended).toBe(OVER_LIMIT);
    expect(run.output()).toMatch(/Stopped: .* ran for 0\.1 minutes, its limit/);
    expect(run.pids()).toHaveLength(1);
    await gone(run.pids());
  });

  it("leaves nothing behind when the command ends", async () => {
    const run = start([], node(`${startsApart(TELLS_PID + LASTS)} setTimeout(() => {}, 3000);`));
    await expect.poll(run.pids, { timeout: 20_000 }).toHaveLength(1);
    expect(run.pids().filter(alive)).toHaveLength(1);
    expect(await run.ended).toBe(0);
    await gone(run.pids());
  });

  it("leaves nothing behind when it is stopped itself", async () => {
    const run = start([], node(startsApart(TELLS_PID + LASTS) + TELLS_PID + LASTS));
    await expect.poll(run.pids, { timeout: 20_000 }).toHaveLength(2);
    run.child.kill();
    await run.ended;
    await gone(run.pids());
  });

  it("refuses a limit that is not a number, and no command", async () => {
    const runs = [start(["--memory=lots"], node("0")), start(["--minutes=0"], node("0")), start(["--minutes=1"], [])];
    expect(await Promise.all(runs.map((run) => run.ended))).toEqual([2, 2, 2]);
  });
});

it("a test worker's heap has a limit", () => {
  expect(process.execArgv).toContain("--max-old-space-size=1536");
  expect(getHeapStatistics().heap_size_limit).toBeLessThan(2 * 1024 ** 3);
});
