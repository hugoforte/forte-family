#!/usr/bin/env node
// @ts-check
// Takes one encrypted backup of a Convex deployment and keeps it as a GitHub
// release: export (data and stored files), encrypt with age to every key in
// a recipients.txt, upload the encrypted file and its manifest, check the
// upload, then delete the oldest backup releases beyond KEEP.
// See docs/guides/backup-and-restore.md.
//
// Which deployment: CONVEX_DEPLOY_KEY (CI), or --deployment <name> with the
// machine's Convex login (a local run).
// Environment:
//   RECIPIENTS_FILE  path to recipients.txt (required)
//   BACKUP_REPO      owner/name of the private repository that keeps the
//                    releases (required unless --no-upload); gh must be able
//                    to write releases there (GH_TOKEN in CI)
//   KEEP             how many backup releases to keep (default 30)
//   APP_REPOSITORY, APP_COMMIT  recorded in the manifest
// Options:
//   --no-upload      leave the encrypted file and manifest in --out-dir
//   --out-dir <dir>  where --no-upload leaves them (default: the current folder)
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildManifest, isAgeFile, isZip, MAX_ASSET_BYTES, parseRecipients, releaseTag, releasesToDelete } from "./lib.mjs";
import { backupFileNames, run } from "./steps.mjs";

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

const upload = !args["no-upload"];
const repo = process.env.BACKUP_REPO;
if (upload && !repo) throw new Error("Missing BACKUP_REPO (owner/name), or pass --no-upload");
const keep = Number(process.env.KEEP || "30");
releasesToDelete([], keep); // validates KEEP before any work

const hasKey = Boolean(process.env.CONVEX_DEPLOY_KEY);
if (hasKey === Boolean(args.deployment)) {
  throw new Error("Give exactly one of CONVEX_DEPLOY_KEY or --deployment <name>");
}

const createdAt = new Date();
const tag = releaseTag(createdAt);
const { fileName, manifestName } = backupFileNames(tag);

// Plaintext lives only in this folder, which is removed however the run ends.
const work = mkdtempSync(join(tmpdir(), "forte-family-backup-"));
try {
  const exportPath = join(work, "export.zip");
  const exportArgs = ["convex", "export", "--include-file-storage", "--path", exportPath];
  if (args.deployment) exportArgs.push("--deployment", args.deployment);
  run("npx", exportArgs);
  if (!isZip(readFileSync(exportPath))) throw new Error("convex export did not produce a ZIP file");
  console.log("Exported the deployment's data and files");

  const encryptedPath = join(work, fileName);
  run("age", ["--encrypt", "--recipients-file", resolve(recipientsFile), "--output", encryptedPath, exportPath]);
  rmSync(exportPath);
  const encrypted = readFileSync(encryptedPath);
  if (!isAgeFile(encrypted)) throw new Error("age did not produce an age-encrypted file");
  if (encrypted.length >= MAX_ASSET_BYTES) throw new Error(`The encrypted export is ${encrypted.length} bytes, past GitHub's 2 GiB release asset limit`);
  console.log(`Encrypted to ${recipients.length} recipients: ${encrypted.length} bytes`);

  const manifest = buildManifest({
    createdAt,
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
    const r = /** @type {string} */ (repo);
    try {
      run("gh", [
        "release", "create", tag, encryptedPath, manifestPath,
        "--repo", r,
        "--title", `Backup ${createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC`,
        "--notes", `Encrypted export of the Convex deployment, from ${manifest.app.repository}@${manifest.app.commit}. Restore: docs/guides/backup-and-restore.md in ${manifest.app.repository}.`,
      ]);

      // Prune only once GitHub shows both files whole, so a failed upload
      // never costs an older backup.
      const assets = /** @type {{ name: string, size: number }[]} */ (
        JSON.parse(run("gh", ["release", "view", tag, "--repo", r, "--json", "assets", "--jq", ".assets"]))
      );
      const uploaded = assets.find((a) => a.name === fileName);
      const uploadedManifest = assets.find((a) => a.name === manifestName);
      if (uploaded?.size !== encrypted.length || !uploadedManifest || uploadedManifest.size !== readFileSync(manifestPath).length) {
        throw new Error(`Release ${tag} does not hold both files at their full size: ${JSON.stringify(assets)}`);
      }
    } catch (error) {
      // A half-made release must not count as a backup, nor be kept in place
      // of a good one by the pruning.
      try {
        run("gh", ["release", "delete", tag, "--repo", r, "--cleanup-tag", "--yes"]);
        console.error(`Deleted the incomplete release ${tag}`);
      } catch (cleanupError) {
        console.error(`Could not delete the incomplete release ${tag}: ${/** @type {Error} */ (cleanupError).message}`);
      }
      throw error;
    }
    console.log(`Uploaded release ${tag} to ${r}`);

    const tags = run("gh", ["release", "list", "--repo", r, "--limit", "1000", "--json", "tagName", "--jq", ".[].tagName"])
      .split(/\r?\n/)
      .filter(Boolean);
    if (!tags.includes(tag)) throw new Error(`Release list does not show ${tag}; not pruning`);
    for (const old of releasesToDelete(tags, keep)) {
      run("gh", ["release", "delete", old, "--repo", r, "--cleanup-tag", "--yes"]);
      console.log(`Deleted old backup ${old}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
