// @ts-check
// The side-effecting steps the backup, the restore and the drill share:
// running a command, publishing a backup, and fetching, checking and
// decrypting one.
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, readSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { backupFileNames, isZip, newestCompleteBackup, releasesToDelete, TAG_PATTERN, verifyAgainstManifest } from "./lib.mjs";

/** @typedef {(cmd: string, args: string[], options?: { env?: NodeJS.ProcessEnv, interactive?: boolean, cleanup?: boolean }) => string} Runner */

let interrupted = "";

/**
 * Turns Ctrl+C and SIGTERM into an error thrown after the running command, so
 * the caller's own cleanup runs (put a deployment's data back, delete
 * plaintext) instead of Node exiting on the spot.
 */
export function cleanUpOnInterrupt() {
  for (const signal of /** @type {const} */ (["SIGINT", "SIGTERM"])) {
    process.on(signal, () => {
      if (interrupted) process.exit(130);
      interrupted = signal;
      console.error(`${signal}: stopping after the current step and cleaning up; send it again to quit at once`);
    });
  }
}

/**
 * Runs a command and returns its stdout; throws with the end of its stderr on
 * failure. On Windows `npx` is a .cmd file, which Node runs only through a
 * shell, so its arguments are quoted there.
 * @type {Runner}
 *   interactive: stdin stays the terminal, so age can ask for an SSH key's
 *   passphrase
 *   cleanup: a cleanup step, which still runs after an interrupt
 */
export function run(cmd, args, options = {}) {
  if (interrupted && !options.cleanup) throw new Error(`Interrupted (${interrupted})`);
  const shell = process.platform === "win32" && cmd === "npx";
  if (shell && args.some((a) => /["%!]/.test(a))) throw new Error(`An npx argument holds a character cmd.exe would expand: ${args.join(" ")}`);
  const r = spawnSync(cmd, shell ? args.map((a) => (/[\s&|<>^()]/.test(a) ? `"${a}"` : a)) : args, {
    encoding: "utf8",
    env: options.env ?? process.env,
    shell,
    stdio: [options.interactive ? "inherit" : "ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (interrupted && !options.cleanup) throw new Error(`Interrupted (${interrupted})`);
  if (r.error) throw new Error(`${cmd} could not start: ${r.error.message}`);
  if (r.status !== 0) {
    const what = cmd === "npx" ? `${args[0]} ${args[1]}` : `${cmd} ${args[0]}`;
    throw new Error(`${what} failed (exit ${r.status}): ${(r.stderr || r.stdout || "").trim().slice(-1500)}`);
  }
  return r.stdout;
}

/**
 * A file's first bytes, enough to tell a ZIP or an age file, without reading
 * a large file whole.
 * @param {string} path
 */
export function headOf(path) {
  const fd = openSync(path, "r");
  try {
    const head = Buffer.alloc(32);
    return head.subarray(0, readSync(fd, head, 0, head.length, 0));
  } finally {
    closeSync(fd);
  }
}

/**
 * Every release in `repo` with its asset names, newest or not.
 * @param {Runner} runner
 * @param {string} repo
 * @returns {import("./lib.mjs").Release[]}
 */
export function listReleases(runner, repo) {
  return runner("gh", ["api", "--paginate", `repos/${repo}/releases`, "--jq", ".[] | {tag: .tag_name, assets: [.assets[].name]}"])
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/**
 * Waits `ms` milliseconds in a child process. Blocking in this process would
 * hold back Ctrl+C until after the next step; a child is stopped by it, and
 * `run` then throws before anything else happens.
 * @param {Runner} runner
 * @param {number} ms
 */
function pauseFor(runner, ms) {
  runner(process.execPath, ["-e", `setTimeout(() => {}, ${ms})`]);
}

/**
 * Uploads a backup as a release, checks GitHub holds both files at their
 * full size, runs `afterUpload`, then deletes the backups beyond `keep`. A
 * release that did not upload whole is deleted again. Nothing is pruned when
 * `afterUpload` fails, which leaves the whole release in place, or unless the
 * release list shows the new release as the newest complete backup.
 * GitHub's release list can lag a release that was just created, and reading
 * it can fail, so it is read again every `listPauseMs` for up to
 * `listAttempts` reads. A newer complete backup in the list (another run)
 * stops it at once, since waiting cannot change that.
 * @param {{ runner: Runner, repo: string, tag: string, title: string, notes: string,
 *   encryptedPath: string, encryptedSize: number, manifestPath: string, manifestSize: number, keep: number,
 *   afterUpload?: () => void, listAttempts?: number, listPauseMs?: number }} options
 */
export function publishBackup({
  runner,
  repo,
  tag,
  title,
  notes,
  encryptedPath,
  encryptedSize,
  manifestPath,
  manifestSize,
  keep,
  afterUpload,
  listAttempts = 6,
  listPauseMs = 5000,
}) {
  const { fileName, manifestName } = backupFileNames(tag);
  try {
    runner("gh", ["release", "create", tag, encryptedPath, manifestPath, "--repo", repo, "--title", title, "--notes", notes]);
    const assets = /** @type {{ name: string, size: number }[]} */ (
      JSON.parse(runner("gh", ["release", "view", tag, "--repo", repo, "--json", "assets", "--jq", ".assets"]))
    );
    const encrypted = assets.find((a) => a.name === fileName);
    const manifest = assets.find((a) => a.name === manifestName);
    if (encrypted?.size !== encryptedSize || manifest?.size !== manifestSize) {
      throw new Error(`Release ${tag} does not hold both files at their full size: ${JSON.stringify(assets)}`);
    }
  } catch (error) {
    try {
      runner("gh", ["release", "delete", tag, "--repo", repo, "--cleanup-tag", "--yes"], { cleanup: true });
      console.error(`Deleted the incomplete release ${tag}`);
    } catch (cleanupError) {
      console.error(`Could not delete the incomplete release ${tag}; it is no backup, and the next run deletes it: ${/** @type {Error} */ (cleanupError).message}`);
    }
    throw error;
  }
  console.log(`Uploaded release ${tag} to ${repo}`);
  if (afterUpload) {
    try {
      afterUpload();
    } catch (error) {
      throw new Error(`Release ${tag} is uploaded and whole, but the step after the upload failed, so nothing was pruned: ${/** @type {Error} */ (error).message}`, { cause: error });
    }
  }

  const state = afterUpload ? "uploaded, whole and recorded" : "uploaded and whole";
  /** @type {ReturnType<typeof listReleases> | undefined} */
  let releases;
  /** @type {Error | undefined} */
  let readError;
  for (let read = 1; read <= listAttempts && !releases; read++) {
    if (read > 1) {
      console.log(`Reading the release list again in ${listPauseMs / 1000} s`);
      pauseFor(runner, listPauseMs);
    }
    /** @type {ReturnType<typeof listReleases>} */
    let listed;
    try {
      listed = listReleases(runner, repo);
      readError = undefined;
    } catch (error) {
      readError = /** @type {Error} */ (error);
      // An interrupt is the user stopping the run, not a failed read.
      if (readError.message.startsWith("Interrupted")) throw readError;
      console.log(`Reading the release list failed: ${readError.message}`);
      continue;
    }
    const newest = newestCompleteBackup(listed);
    if (newest === tag) releases = listed;
    else if (newest !== undefined && newest > tag) {
      throw new Error(`Release ${tag} is ${state}, but the release list shows a newer complete backup, ${newest}, from another run; not pruning`);
    } else console.log(`The release list does not show ${tag} as complete yet`);
  }
  if (!releases) {
    const why = readError ? `: ${readError.message}` : "";
    throw new Error(`Release ${tag} is ${state}, but after ${listAttempts} reads the release list does not show it as the newest complete backup, so nothing was pruned${why}`, { cause: readError });
  }
  for (const old of releasesToDelete(releases, keep)) {
    runner("gh", ["release", "delete", old, "--repo", repo, "--cleanup-tag", "--yes"]);
    console.log(`Deleted old backup ${old}`);
  }
}

/**
 * Downloads one backup release (the newest complete one when `tag` is not
 * given), refuses it unless it matches its manifest, and decrypts it to
 * `out`, a ZIP file `npx convex import` takes. Returns the tag and manifest.
 * @param {{ repo: string, tag?: string, identity: string, out: string }} options
 */
export function fetchBackup({ repo, tag, identity, out }) {
  if (!tag) {
    tag = newestCompleteBackup(listReleases(run, repo));
    if (!tag) throw new Error(`${repo} has no complete backup releases`);
  }
  if (!TAG_PATTERN.test(tag)) throw new Error(`${tag} is not a backup tag (backup-YYYY-MM-DD-HHMMSS)`);

  const { fileName, manifestName } = backupFileNames(tag);
  const work = mkdtempSync(join(tmpdir(), "forte-family-fetch-"));
  try {
    run("gh", ["release", "download", tag, "--repo", repo, "--dir", work, "--pattern", fileName, "--pattern", manifestName]);
    const encrypted = readFileSync(join(work, fileName));
    const manifest = JSON.parse(readFileSync(join(work, manifestName), "utf8"));
    verifyAgainstManifest(manifest, fileName, encrypted);
    console.log(`${tag}: taken ${manifest.createdAt} from ${manifest.deployment ?? "an unrecorded deployment"} by ${manifest.app.repository}@${manifest.app.commit}; matches its manifest`);

    run("age", ["--decrypt", "--identity", resolve(identity), "--output", out, join(work, fileName)], { interactive: true });
    if (!isZip(headOf(out))) {
      rmSync(out, { force: true });
      throw new Error("The decrypted file is not a ZIP file");
    }
    return { tag, manifest };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
