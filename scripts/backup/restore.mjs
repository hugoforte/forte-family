#!/usr/bin/env node
// @ts-check
// Fetches one backup release, checks it against its manifest and decrypts it
// to a ZIP file that `npx convex import` takes. It never imports: replacing a
// deployment's data is a separate, deliberate step.
// See docs/guides/backup-and-restore.md.
//
// Usage: node scripts/backup/restore.mjs --repo <owner/name> --identity <key file> --out <file.zip> [--tag <backup tag>]
//   --identity  an age identity or an SSH private key whose public half is in
//               the backup's recipients.txt (for example ~/.ssh/id_ed25519)
//   --tag       the release to restore; default the newest backup
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { cleanUpOnInterrupt, fetchBackup } from "./steps.mjs";

const { values: args } = parseArgs({
  options: {
    repo: { type: "string" },
    identity: { type: "string" },
    out: { type: "string" },
    tag: { type: "string" },
  },
});
if (!args.repo || !args.identity || !args.out) {
  throw new Error("Usage: restore.mjs --repo <owner/name> --identity <key file> --out <file.zip> [--tag <backup tag>]");
}
const out = resolve(args.out);
if (existsSync(out)) throw new Error(`${out} already exists; choose another --out`);

cleanUpOnInterrupt();
fetchBackup({ repo: args.repo, tag: args.tag, identity: args.identity, out });
console.log(`Decrypted to ${out}. It holds the Family's data unencrypted: import it, then delete it.`);
console.log(`Import, replacing all data: npx convex import --replace-all --deployment <name> "${out}"`);
