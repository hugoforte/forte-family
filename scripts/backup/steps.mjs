// @ts-check
// The side-effecting steps the backup, the restore and the drill share:
// running a command, and fetching, checking and decrypting one backup.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isZip, newestBackupTag, TAG_PATTERN, verifyAgainstManifest } from "./lib.mjs";

/**
 * Runs a command and returns its stdout; throws with the end of its stderr on
 * failure. On Windows `npx` is a .cmd file, which Node runs only through a
 * shell, so its arguments are quoted there.
 * @param {string} cmd
 * @param {string[]} args
 * @param {{ env?: NodeJS.ProcessEnv, interactive?: boolean }} [options]
 *   interactive: stdin stays the terminal, so age can ask for an SSH key's
 *   passphrase
 */
export function run(cmd, args, options = {}) {
  const shell = process.platform === "win32" && cmd === "npx";
  if (shell && args.some((a) => /["%!]/.test(a))) throw new Error(`An npx argument holds a character cmd.exe would expand: ${args.join(" ")}`);
  const r = spawnSync(cmd, shell ? args.map((a) => (/[\s&|<>^()]/.test(a) ? `"${a}"` : a)) : args, {
    encoding: "utf8",
    env: options.env ?? process.env,
    shell,
    stdio: [options.interactive ? "inherit" : "ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw new Error(`${cmd} could not start: ${r.error.message}`);
  if (r.status !== 0) {
    const what = cmd === "npx" ? `${args[0]} ${args[1]}` : `${cmd} ${args[0]}`;
    throw new Error(`${what} failed (exit ${r.status}): ${(r.stderr || r.stdout || "").trim().slice(-1500)}`);
  }
  return r.stdout;
}

/** The names of a backup's two release files. @param {string} tag */
export function backupFileNames(tag) {
  return { fileName: `forte-family-${tag}.zip.age`, manifestName: `forte-family-${tag}.manifest.json` };
}

/**
 * Downloads one backup release (the newest when `tag` is not given), refuses
 * it unless it matches its manifest, and decrypts it to `out`, a ZIP file
 * `npx convex import` takes. Returns the tag and the manifest.
 * @param {{ repo: string, tag?: string, identity: string, out: string }} options
 */
export function fetchBackup({ repo, tag, identity, out }) {
  if (!tag) {
    const tags = run("gh", ["release", "list", "--repo", repo, "--limit", "1000", "--json", "tagName", "--jq", ".[].tagName"]).split(/\r?\n/);
    tag = newestBackupTag(tags);
    if (!tag) throw new Error(`${repo} has no backup releases`);
  }
  if (!TAG_PATTERN.test(tag)) throw new Error(`${tag} is not a backup tag (backup-YYYY-MM-DD-HHMMSS)`);

  const { fileName, manifestName } = backupFileNames(tag);
  const work = mkdtempSync(join(tmpdir(), "forte-family-fetch-"));
  try {
    run("gh", ["release", "download", tag, "--repo", repo, "--dir", work, "--pattern", fileName, "--pattern", manifestName]);
    const encrypted = readFileSync(join(work, fileName));
    const manifest = JSON.parse(readFileSync(join(work, manifestName), "utf8"));
    verifyAgainstManifest(manifest, fileName, encrypted);
    console.log(`${tag}: taken ${manifest.createdAt} by ${manifest.app.repository}@${manifest.app.commit}; matches its manifest`);

    run("age", ["--decrypt", "--identity", resolve(identity), "--output", out, join(work, fileName)], { interactive: true });
    if (!isZip(readFileSync(out))) {
      rmSync(out, { force: true });
      throw new Error("The decrypted file is not a ZIP file");
    }
    return { tag, manifest };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
