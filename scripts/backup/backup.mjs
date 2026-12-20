#!/usr/bin/env node
// @ts-check
// Takes one encrypted backup of a Convex deployment and keeps it as a GitHub
// release: export (data and stored files), encrypt with age to every key in
// a recipients.txt, upload the encrypted file and its manifest, check the
// upload, then delete the oldest backup releases beyond KEEP.
// See docs/guides/backup-and-restore.md.
//
// Which deployment: CONVEX_DEPLOY_KEY (CI), or --deployment <name> with the
// machine's Convex login (a local run). Only a deployment without
// ALLOW_DEMO_SEED=true (production) is uploaded; dev and previews need
// --no-upload.
// Environment:
//   RECIPIENTS_FILE  path to recipients.txt (required)
//   BACKUP_REPO      owner/name of the private repository that keeps the
//                    releases (required unless --no-upload); gh must be able
//                    to write releases there (GH_TOKEN in CI)
//   KEEP             how many backup releases to keep (default 30)
//   REQUIRE_PRODUCTION_KEY  "true" refuses a CONVEX_DEPLOY_KEY that is not a
//                    production key (the nightly workflow sets it)
//   APP_REPOSITORY, APP_COMMIT  recorded in the manifest
// Options:
//   --no-upload      leave the encrypted file and manifest in --out-dir
//   --out-dir <dir>  where --no-upload leaves them (default: the current folder)
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  backupFileNames,
  buildManifest,
  deploymentOfKey,
  isAgeFile,
  isZip,
  MAX_ASSET_BYTES,
  parseRecipients,
  refuseDemoDeployment,
  releasesToDelete,
  releaseTag,
} from "./lib.mjs";
import { cleanUpOnInterrupt, headOf, publishBackup, run } from "./steps.mjs";

const { values: args } = parseArgs({
  options: {
    deployment: { type: "string" },
    "no-upload": { type: "boolean", default: false },
    "out-dir": { type: "string", default: "." },
  },
});

const recipientsFile = process.env.RECIPIENTS_FILE;
if (!recipientsFile) throw new Error("Missing RECIPIENTS_FILE: the path to recipients.txt");
const recipients = parseRecipients(readFileSync(recipientsFile, "utf8"));
// age is the final judge of the file: try it before anything is exported.
run("age", ["--encrypt", "--recipients-file", resolve(recipientsFile), "--output", join(tmpdir(), `forte-family-recipients-check-${process.pid}.age`)]);
rmSync(join(tmpdir(), `forte-family-recipients-check-${process.pid}.age`), { force: true });

const upload = !args["no-upload"];
const repo = process.env.BACKUP_REPO;
if (upload && !repo) throw new Error("Missing BACKUP_REPO (owner/name), or pass --no-upload");
const keep = Number(process.env.KEEP || "30");
releasesToDelete([], keep); // validates KEEP before any work

const key = process.env.CONVEX_DEPLOY_KEY ?? "";
if (Boolean(key) === Boolean(args.deployment)) {
  throw new Error("Give exactly one of CONVEX_DEPLOY_KEY (empty or missing here) or --deployment <name>");
}
const deployment = key ? deploymentOfKey(key) : /** @type {string} */ (args.deployment);
if (key && process.env.REQUIRE_PRODUCTION_KEY === "true" && !deployment.startsWith("prod:")) {
  throw new Error(`CONVEX_DEPLOY_KEY belongs to ${deployment}, not to a production deployment (prod:…)`);
}
const deploymentArgs = args.deployment ? ["--deployment", args.deployment] : [];
if (upload) {
  const allowDemoSeed = run("npx", ["convex", "env", "get", "ALLOW_DEMO_SEED", ...deploymentArgs]).trim();
  refuseDemoDeployment(deployment, allowDemoSeed);
}

cleanUpOnInterrupt();
const createdAt = new Date();
const tag = releaseTag(createdAt);
const { fileName, manifestName } = backupFileNames(tag);

// Plaintext lives only in this folder, which is removed however the run ends.
const work = mkdtempSync(join(tmpdir(), "forte-family-backup-"));
try {
  const exportPath = join(work, "export.zip");
  run("npx", ["convex", "export", "--include-file-storage", "--path", exportPath, ...deploymentArgs]);
  if (!isZip(headOf(exportPath))) throw new Error("convex export did not produce a ZIP file");
  console.log(`Exported ${deployment}'s data and files`);

  const encryptedPath = join(work, fileName);
  run("age", ["--encrypt", "--recipients-file", resolve(recipientsFile), "--output", encryptedPath, exportPath]);
  rmSync(exportPath);
  const encryptedSize = statSync(encryptedPath).size;
  if (encryptedSize >= MAX_ASSET_BYTES) throw new Error(`The encrypted export is ${encryptedSize} bytes, past GitHub's 2 GiB release asset limit`);
  const encrypted = readFileSync(encryptedPath);
  if (!isAgeFile(encrypted)) throw new Error("age did not produce an age-encrypted file");
  console.log(`Encrypted to ${recipients.length} recipients: ${encryptedSize} bytes`);

  const manifest = buildManifest({
    createdAt,
    deployment,
    appRepository: process.env.APP_REPOSITORY || "unknown",
    appCommit: process.env.APP_COMMIT || "unknown",
    fileName,
    encrypted,
    recipients: recipients.length,
  });
  const manifestPath = join(work, manifestName);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  if (!upload) {
    const outDir = resolve(args["out-dir"] ?? ".");
    copyFileSync(encryptedPath, join(outDir, fileName));
    copyFileSync(manifestPath, join(outDir, manifestName));
    console.log(`Left ${fileName} and ${manifestName} in ${outDir}; nothing uploaded`);
  } else {
    publishBackup({
      runner: run,
      repo: /** @type {string} */ (repo),
      tag,
      title: `Backup ${createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC`,
      notes: `Encrypted export of ${deployment}, from ${manifest.app.repository}@${manifest.app.commit}. Restore: docs/guides/backup-and-restore.md in ${manifest.app.repository}.`,
      encryptedPath,
      encryptedSize,
      manifestPath,
      manifestSize: statSync(manifestPath).size,
      keep,
      // The deployment keeps the time, so Parents are warned if this stops.
      // Before pruning, so a pruning problem cannot leave a whole Backup
      // unrecorded.
      afterUpload: () => {
        run("npx", ["convex", "run", "backups:record", ...deploymentArgs]);
        console.log(`Recorded the Backup on ${deployment}`);
      },
    });
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
