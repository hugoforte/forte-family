#!/usr/bin/env node
// @ts-check
// The restore drill: proves a backup restores by doing it. It fetches,
// checks and decrypts one backup, saves the target deployment's own data,
// imports the backup with --replace-all, exports the deployment again and
// compares every table's documents and every stored file with the backup,
// then imports the saved data back and checks that too.
// See docs/guides/backup-and-restore.md.
//
// Usage: node scripts/backup/drill.mjs --repo <owner/name> --identity <key file> --deployment <name> [--tag <backup tag>]
//   --deployment  the dev deployment, while it runs a commit of main: a
//                 branch's code could read the Family's real data. The drill
//                 cannot tell which code runs; it refuses only a deployment
//                 whose ALLOW_DEMO_SEED is not "true", as production's never is
// Uses the machine's Convex login; CONVEX_DEPLOY_KEY must not be set.
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { compareSnapshots, readZip, refuseConnectorsOn, refuseUnlessDemoDeployment, snapshotContents } from "./lib.mjs";
import { cleanUpOnInterrupt, fetchBackup, run } from "./steps.mjs";

const { values: args } = parseArgs({
  options: {
    repo: { type: "string" },
    identity: { type: "string" },
    deployment: { type: "string" },
    tag: { type: "string" },
  },
});
if (!args.repo || !args.identity || !args.deployment) {
  throw new Error("Usage: drill.mjs --repo <owner/name> --identity <key file> --deployment <name> [--tag <backup tag>]");
}
if (process.env.CONVEX_DEPLOY_KEY) throw new Error("Unset CONVEX_DEPLOY_KEY: the drill uses the machine's Convex login and --deployment");
const deployment = args.deployment;
refuseUnlessDemoDeployment(deployment, "true"); // the name check, before any request
refuseUnlessDemoDeployment(deployment, run("npx", ["convex", "env", "get", "ALLOW_DEMO_SEED", "--deployment", deployment]).trim());
refuseConnectorsOn(deployment, run("npx", ["convex", "env", "get", "CONNECTORS", "--deployment", deployment]));
cleanUpOnInterrupt();

/** @param {string} path */
function contentsOf(path) {
  const snapshot = snapshotContents(readZip(readFileSync(path)));
  if (snapshot.unrecognized.length > 0) {
    throw new Error(`The export holds entries the drill does not recognize, so it cannot vouch for them: ${snapshot.unrecognized.slice(0, 10).join(", ")}`);
  }
  return snapshot;
}

/** @param {string} path */
function exportTo(path) {
  run("npx", ["convex", "export", "--include-file-storage", "--deployment", deployment, "--path", path]);
}

/** @param {string} path @param {boolean} [cleanup] still runs after Ctrl+C */
function importFrom(path, cleanup = false) {
  run("npx", ["convex", "import", "--replace-all", "--yes", "--deployment", deployment, path], { cleanup });
}

/**
 * @param {string} what
 * @param {string[]} differences
 */
function report(what, differences) {
  if (differences.length === 0) {
    console.log(`PASS ${what}`);
    return true;
  }
  console.error(`FAIL ${what}: ${differences.length} differences`);
  for (const d of differences.slice(0, 50)) console.error(`  ${d}`);
  return false;
}

// Plaintext (the backup and the deployment's own data) lives only here, and
// is removed however the drill ends.
const work = mkdtempSync(join(tmpdir(), "forte-family-drill-"));
const backupZip = join(work, "backup.zip");
const savedZip = join(work, "saved.zip");
let imported = false;
let ok = true;
try {
  const { tag } = fetchBackup({ repo: args.repo, tag: args.tag, identity: args.identity, out: backupZip });
  const backup = contentsOf(backupZip);
  console.log(`${tag}: ${backup.tables.size} tables, ${backup.documents} documents, ${backup.files.size} stored files`);
  if (backup.documents === 0) throw new Error(`${tag} holds no documents: there is nothing to prove a restore with`);

  exportTo(savedZip);
  const saved = contentsOf(savedZip);
  console.log(`Saved ${deployment}'s own data`);
  if (compareSnapshots(backup, saved).length === 0) {
    console.warn(`WARN ${deployment} already holds exactly the backup's data, so this run cannot show that the import restored anything`);
  }

  imported = true;
  importFrom(backupZip);
  exportTo(join(work, "restored.zip"));
  ok = report(`${tag} restored into ${deployment} matches the backup`, compareSnapshots(backup, contentsOf(join(work, "restored.zip"))));

  importFrom(savedZip);
  imported = false;
  exportTo(join(work, "put-back.zip"));
  ok = report(`${deployment}'s own data is back`, compareSnapshots(saved, contentsOf(join(work, "put-back.zip")))) && ok;
} catch (error) {
  ok = false;
  console.error(`FAIL ${/** @type {Error} */ (error).message}`);
  if (imported) {
    try {
      importFrom(savedZip, true);
      console.error(`Put ${deployment}'s own data back`);
    } catch (putBackError) {
      // Keep the deployment's own data, so it can be put back by hand. The
      // backup's plaintext is still removed below.
      const kept = join(tmpdir(), `forte-family-drill-saved-${Date.now()}.zip`);
      copyFileSync(savedZip, kept);
      console.error(`Could not put ${deployment}'s own data back: ${/** @type {Error} */ (putBackError).message}`);
      console.error(`${deployment} still holds the backup's data. Its own data is in ${kept}: npx convex import --replace-all --deployment ${deployment} "${kept}"`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exitCode = ok ? 0 : 1;
