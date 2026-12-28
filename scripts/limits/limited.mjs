// Runs a command under a memory limit and a time limit, for all its processes
// together, and stops them all at a limit. A test that runs away, or a local
// Convex backend that it feeds, then ends by itself and not with the PC.
//
//   npm run limited -- [--memory=<MB>] [--minutes=<n>] <command> [arguments]
//
// The limits are 4096 MB and 10 minutes unless it is told others. The unit
// tests take about 2,000 MB and 2 minutes on a PC with 12 threads.
//
// It ends as the command does, or with OVER_LIMIT, and leaves no process of the
// run behind: also none that the command started apart from itself, as Convex's
// node executor is.
//
//   Windows: a job object holds the run (job.ps1), and counts the memory that
//     its processes have committed. Memory that processes share through a
//     mapping is not in that count, and what a service starts for the run
//     (Docker, WSL) is not in the job.
//   Linux: /proc tells which processes carry the run's mark in their
//     environment, or are children of one that does. Counts resident memory,
//     and a page that two processes share twice. A process with neither, whose
//     parent is gone, is not seen, and one of another user is not stopped. When
//     this script is killed with SIGKILL, the run goes on without limits.
//   Elsewhere (macOS): the time limit only, and only for the processes that
//     stay in the command's group.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/** The exit code of a run that was stopped at a limit, as of `timeout`. */
export const OVER_LIMIT = 124;
const MB = 1024 * 1024;
const PAGE = 4096;
const POLL_MS = 500;
/** Node's timers hold no more milliseconds than this. */
const MOST_MINUTES = Math.floor((2 ** 31 - 1) / 60_000);

const windows = process.platform === "win32";
const MARK = `LIMITED_RUN_${randomUUID().replaceAll("-", "")}`;

/** @param {string[]} args */
function parse(args) {
  const limits = { memory: 4096, minutes: 10 };
  // PowerShell drops a bare -- before npm.ps1 sees it, and npm then takes the
  // options after it for its own.
  if (process.env.npm_config_memory || process.env.npm_config_minutes) throw new Error("npm kept the limits for itself. In PowerShell, quote the two dashes: npm run limited '--' --minutes=20 <command>.");
  let at = 0;
  for (; args[at]?.startsWith("--"); at++) {
    const [, name, value] = /^--(memory|minutes)=(.+)$/.exec(args[at]) ?? [];
    if (!(Number(value) > 0)) throw new Error(`${args[at]} is not a limit: use --memory=<MB> or --minutes=<n>, before the command.`);
    if (name === "minutes" && Number(value) > MOST_MINUTES) throw new Error(`${args[at]} is too long: ${MOST_MINUTES} minutes at most.`);
    limits[/** @type {"memory" | "minutes"} */ (name)] = Number(value);
  }
  if (at === args.length) throw new Error("No command to run.");
  return { ...limits, command: args.slice(at) };
}

/** The processes of the run on Linux, and the memory they hold. */
function runOnLinux() {
  /** @type {Map<number, { parent: number, bytes: number, marked: boolean }>} */
  const all = new Map();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry) || Number(entry) === process.pid) continue;
    try {
      const [state, parent] = readFileSync(`/proc/${entry}/stat`, "utf8").replace(/^.*\) /s, "").split(" ");
      if (state === "Z") continue;
      const bytes = Number(readFileSync(`/proc/${entry}/statm`, "utf8").split(" ")[1]) * PAGE;
      let marked = false;
      try {
        marked = readFileSync(`/proc/${entry}/environ`, "latin1").includes(MARK);
      } catch {
        // Another user's process, or one that hides its environment.
      }
      all.set(Number(entry), { parent: Number(parent), bytes, marked });
    } catch {
      // It ended while this read it.
    }
  }
  /** @param {number} pid @returns {boolean} */
  const inRun = (pid) => {
    const found = all.get(pid);
    return !!found && (found.marked || inRun(found.parent));
  };
  const pids = [...all.keys()].filter(inRun);
  return { pids, bytes: pids.reduce((sum, pid) => sum + (all.get(pid)?.bytes ?? 0), 0) };
}

/** @param {number} pid */
function kill(pid) {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // It has ended.
  }
}

/**
 * Holds this process, and what it starts from then on, in a job. Gives the lines
 * that job.ps1 writes, each the most memory so far.
 * @param {number} memory @param {(bytes: number) => void} onPeak @param {(why: string) => void} onLost
 */
async function holdInJob(memory, onPeak, onLost) {
  const script = fileURLToPath(new URL("job.ps1", import.meta.url));
  // Windows refuses memory only past the limit, so that the run is stopped
  // with a message and not by a failure somewhere in it.
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, String(process.pid), String(Math.round(memory * 1.25 * MB))];
  // Under PowerShell 7 this names modules that Windows PowerShell cannot load.
  // Without it, Windows PowerShell finds its own.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));
  const job = spawn("powershell.exe", args, { stdio: ["ignore", "pipe", "inherit"], windowsHide: true, env });
  job.once("error", (error) => onLost(`The job that limits the run did not start: ${error.message}`));
  job.once("exit", (code) => onLost(`The job that limits the run ended with code ${code}.`));
  const lines = createInterface({ input: job.stdout }).on("line", (line) => onPeak(Number(line)));
  await once(lines, "line");
  return lines;
}

/** The file that Windows runs for a command, or undefined for one of the shell's own. @param {string} command */
function fileOnWindows(command) {
  const folders = /[\\/]/.test(command) ? [""] : ["", ...(process.env.PATH ?? "").split(delimiter)];
  const endings = /\.(exe|cmd|bat)$/i.test(command) ? [""] : [".exe", ".bat", ".cmd"];
  return folders.flatMap((folder) => endings.map((ending) => join(folder, command + ending))).find((file) => existsSync(file));
}

/**
 * An argument for cmd.exe, which reads it `times` times before the program does.
 * @param {string} arg @param {number} times
 */
function forShell(arg, times) {
  let text = `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
  for (let i = 0; i < times; i++) text = text.replace(/[()\][%!^"`<>&|;, *?]/g, "^$&");
  return text;
}

/** @param {string[]} command */
function startOnWindows([name, ...args]) {
  const file = fileOnWindows(name);
  if (file && /\.exe$/i.test(file)) return spawn(file, args, { stdio: "inherit" });
  // npm's commands are .cmd files, which only a shell runs. It reads their
  // arguments once more when the file passes them on.
  const line = file ? [`"${file}"`, ...args.map((arg) => forShell(arg, 2))] : [name, ...args.map((arg) => forShell(arg, 1))];
  return spawn(line.join(" "), { stdio: "inherit", shell: true });
}

/** @param {string[]} args */
async function main(args) {
  const { memory, minutes, command } = parse(args);
  const name = command.join(" ").slice(0, 80);
  let peak = 0;
  /** @type {import("node:child_process").ChildProcess | undefined} */
  let child;

  /** Ends the run and this process. On Windows the job ends with this process. @param {number} code */
  const end = (code) => {
    if (process.platform === "linux") {
      for (let { pids } = runOnLinux(); pids.length; { pids } = runOnLinux()) pids.forEach(kill);
    } else if (!windows && child?.pid) {
      kill(-child.pid);
    }
    process.exit(code);
  };
  /** @param {string} why */
  const stop = (why) => {
    console.error(`\nStopped: "${name}" ${why}. See scripts/limits/limited.mjs.`);
    end(OVER_LIMIT);
  };
  /** @param {number} bytes */
  const onMemory = (bytes) => {
    peak = Math.max(peak, bytes);
    if (peak > memory * MB) stop(`took ${Math.round(peak / MB)} MB of memory, over its limit of ${memory} MB`);
  };

  const start = Date.now();
  setTimeout(() => stop(`ran for ${minutes} minutes, its limit`), minutes * 60_000);
  if (process.platform === "linux") setInterval(() => onMemory(runOnLinux().bytes), POLL_MS);
  for (const signal of /** @type {const} */ (["SIGINT", "SIGTERM", "SIGHUP"])) process.on(signal, () => end(1));

  const peaks = windows
    ? await holdInJob(memory, onMemory, (why) => {
        console.error(why);
        end(child ? 1 : 2);
      })
    : undefined;

  child = windows
    ? startOnWindows(command)
    : spawn(command[0], command.slice(1), { stdio: "inherit", detached: process.platform === "darwin", env: { ...process.env, [MARK]: "1" } });
  child.once("error", (error) => {
    console.error(`Could not run "${name}": ${error.message}`);
    end(1);
  });
  child.once("exit", async (code) => {
    // A command that Windows refused memory often ends by that before the next
    // line. The second line from now is sure to be from after its end.
    if (peaks) for (let i = 0; i < 2; i++) await once(peaks, "line");
    const memoryUsed = peak ? `, at most ${Math.round(peak / MB)} of ${memory} MB of memory` : "";
    console.error(`Limits: ${Math.round((Date.now() - start) / 1000)} s of ${minutes} minutes${memoryUsed}.`);
    end(code ?? 1);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
