#!/usr/bin/env node
// @ts-check
// Brings the old planner's Training history in from the command line, with
// the machine's Convex login (an admin of the deployment): the same import as
// the /training/import page, for an agent or a Parent at a terminal
// (docs/guides/training-import.md). Run from this repository, after
// `npm ci`, with the file export-planner-training.mjs wrote:
//
//   node scripts/import/bring-in-planner-training.mjs <export.json> --people
//       who is in the file: per person, how many Workouts, from when to
//       when, and whether they follow StrongLifts; reads no deployment
//   node scripts/import/bring-in-planner-training.mjs <export.json> \
//       --deployment <name> --person <old user id>=<Member name> [--person ...]
//       [--skip-program <old user id> ...] [--resume] [--dry-run]
//       brings each person in as the Member of that name, StrongLifts
//       carried on where the planner has barbell weights, then checks each
//       Member's count of the planner's Workouts against the file
//
// Every person in the file must be given a Member, and a name must be
// exactly one Member's. Everything that can refuse is checked against the
// deployment before anything is written, and a Member whose planner Workouts
// came in already is refused, so it runs once. A run that stopped partway is
// finished with --resume and the same file: Workouts already in are skipped.
// --skip-program leaves a person's StrongLifts out, for a Member who follows a
// Program already. --dry-run checks and says what it would send.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { convexCall, parsePeople, parseSkips, planImport, precheck, readExportFile, runImport, summarizePeople, verifyImport } from "./planner-import.mjs";

const usage =
  "Usage: node scripts/import/bring-in-planner-training.mjs <export.json> --people, or <export.json> --deployment <name> --person <old user id>=<Member name> [--person ...] [--skip-program <old user id> ...] [--resume] [--dry-run]";
const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    people: { type: "boolean", default: false },
    deployment: { type: "string" },
    person: { type: "string", multiple: true, default: [] },
    "skip-program": { type: "string", multiple: true, default: [] },
    resume: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
  },
});
const importOnly = args.deployment || args.person.length || args["skip-program"].length || args.resume || args["dry-run"];
if (positionals.length !== 1 || (!args.people && !args.deployment) || (args.people && importOnly)) {
  console.error(usage);
  process.exit(2);
}

const people = readExportFile(readFileSync(positionals[0], "utf8"));
if (args.people) {
  for (const line of summarizePeople(people)) console.log(line);
  process.exit(0);
}

const call = convexCall(resolve(import.meta.dirname, "../.."), /** @type {string} */ (args.deployment));
const plan = planImport(people, parsePeople(args.person), call("imports:cliMembers", {}), { resume: args.resume, skipProgram: parseSkips(args["skip-program"]) });
for (const p of plan) {
  const carries = p.program ? "; StrongLifts carries on" : "";
  const finishing = p.resuming ? " (finishing a run that stopped)" : "";
  console.log(
    `Person ${p.person.userId} -> ${p.member.name}: ${p.person.workouts.length} Workouts in ${p.batches.length} batch${p.batches.length === 1 ? "" : "es"}${carries}${finishing}`,
  );
}
if (args["dry-run"]) {
  precheck(plan, call);
  console.log("Dry run: the deployment would take it; nothing was written.");
  process.exit(0);
}
const results = runImport(plan, call, (line) => console.log(line));
const check = verifyImport(results, call("imports:cliMembers", {}));
for (const line of check.lines) console.log(line);
if (!check.ok) {
  console.error("A count does not match the file: see MISMATCH above.");
  process.exit(1);
}
console.log("Brought in. Delete the export file now: it holds the Workouts it lists.");
