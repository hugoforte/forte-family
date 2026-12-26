import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

/** @param {string[]} options @param {string[]} command @param {Record<string, string>} [changes] to the environment */
function start(options, command, changes = {}) {
  // Windows tells names apart without their case, and Node takes only one of two.
  const kept = Object.entries(process.env).filter(([name]) => !Object.keys(changes).some((changed) => changed.toLowerCase() === name.toLowerCase()));
  const env = { ...Object.fromEntries(kept), ...changes };
  const child = spawn(process.execPath, [SCRIPT, ...options, ...command], { stdio: ["ignore", "pipe", "pipe"], env });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => (output += text));
  const ended = new Promise((resolve) => child.once("close", (code) => resolve(code)));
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

  it("refuses a limit that is not a number, one that no timer can hold, and no command", async () => {
    const runs = [start(["--memory=lots"], node("0")), start(["--minutes=0"], node("0")), start(["--minutes=40000"], node("0")), start(["--minutes=1"], [])];
    expect(await Promise.all(runs.map((run) => run.ended))).toEqual([2, 2, 2, 2]);
  });

  it("refuses to run without the limits that npm kept for itself", async () => {
    const run = start([], node("0"), { npm_config_minutes: "20" });
    expect(await run.ended).toBe(2);
    expect(run.output()).toContain("'--'");
  });
});

describe.runIf(process.platform === "win32")("a run under limits on Windows", { timeout: 40_000 }, () => {
  it("says that it was over the limit, also when Windows' refusal ends the command first", async () => {
    const run = start(["--memory=150"], node("const kept = []; for (let i = 0; i < 60; i++) kept.push(Buffer.alloc(10 * 1024 * 1024, 1));"));
    expect(await run.ended).toBe(OVER_LIMIT);
    expect(run.output()).toContain("over its limit of 150 MB");
  });

  it("fails, and leaves nothing behind, when the process that watches it is stopped", async () => {
    const run = start([], node(startsApart(TELLS_PID + LASTS) + TELLS_PID + LASTS));
    await expect.poll(run.pids, { timeout: 20_000 }).toHaveLength(2);
    const watcher = `Get-CimInstance Win32_Process -Filter "ParentProcessId = ${run.child.pid} AND Name = 'powershell.exe'" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", watcher], { windowsHide: true });
    expect(await run.ended).toBe(1);
    expect(run.output()).toContain("The job that limits the run ended");
    await gone(run.pids());
  });

  it("passes every argument on as it is to a .cmd file, as npm's commands are", async () => {
    const folder = mkdtempSync(join(tmpdir(), "limited & run "));
    try {
      writeFileSync(join(folder, "tell.cjs"), "console.log(JSON.stringify(process.argv.slice(2)));");
      writeFileSync(join(folder, "tell.cmd"), `@"${process.execPath}" "%~dp0tell.cjs" %*\r\n`);
      const args = ['a "b" & c', 'x"y|z', "%PATHEXT%", "50%", "a^b", "ends in \\", "(a) !b!", ""];
      const run = start([], ["tell", ...args], { PATH: `${folder};${process.env.PATH}` });
      expect(await run.ended).toBe(0);
      expect(run.output()).toContain(JSON.stringify(args));
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  it("runs from PowerShell 7, whose modules Windows PowerShell cannot load", async () => {
    const folder = mkdtempSync(join(tmpdir(), "limited-modules-"));
    try {
      for (const name of ["Microsoft.PowerShell.Management", "Microsoft.PowerShell.Utility"]) {
        mkdirSync(join(folder, name));
        writeFileSync(join(folder, name, `${name}.psd1`), "@{ ModuleVersion = '7.0.0.0'; CompatiblePSEditions = @('Core'); CmdletsToExport = @('Add-Type', 'Get-Process') }");
      }
      const run = start([], node("0"), { PSModulePath: `${folder};${process.env.PSModulePath}` });
      expect(await run.ended).toBe(0);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});

it("a test worker's heap has a limit", () => {
  expect(process.execArgv).toContain("--max-old-space-size=1536");
  expect(getHeapStatistics().heap_size_limit).toBeLessThan(2 * 1024 ** 3);
});
