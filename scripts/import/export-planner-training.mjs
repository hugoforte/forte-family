// Exports the old planner's Training history to a file for the Training
// import page. Run on the machine that holds the planner's data, with Node
// 22.13 or later (node:sqlite), in a plain (not Administrator) terminal:
//
//   node scripts/import/export-planner-training.mjs --planner <out.json>
//   node scripts/import/export-planner-training.mjs <training.db> <out.json>
//
// --planner copies the running planner's database into the temp folder first
// (planner-copy.mjs: Windows asks once to allow it), exports from the copy,
// and deletes the copy. Either way the database is read, never changed, and the command
// prints what the file holds. The file holds the Workouts it lists: keep it
// to yourself, and delete it once it is brought in.
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { exportPlanner } from "./planner.mjs";
import { COPY_PREFIX, copyScript, currentUserSid, privateFolder, readPlannerDataDir, runCopy, staleCopies } from "./planner-copy.mjs";

const usage = "Usage: node scripts/import/export-planner-training.mjs --planner <out.json>, or <training.db> <out.json>";
const args = process.argv.slice(2);
const fromPlanner = args[0] === "--planner";
const [dbPath, outPath] = fromPlanner ? [undefined, args[1]] : args;
if (!outPath || (!fromPlanner && !dbPath) || args.length !== 2) {
  console.error(usage);
  process.exit(2);
}
// The file holds a Family's training data, which never goes in this
// repository: compared as real paths, so a link into it counts as inside.
const repoRoot = realpathSync(resolve(import.meta.dirname, "../.."));
const fromRepo = relative(repoRoot, join(realpathSync(dirname(resolve(outPath))), basename(outPath)));
if (fromRepo !== ".." && !fromRepo.startsWith(`..${sep}`) && !isAbsolute(fromRepo)) {
  console.error(`Write the file outside this repository, such as in your Downloads folder: ${outPath} is inside it`);
  process.exit(2);
}
if (existsSync(outPath)) {
  console.error(`${outPath} is there already: delete it or name another file`);
  process.exit(2);
}

/** @param {string} path */
function exportFrom(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const check = /** @type {{ quick_check: string }} */ (db.prepare("PRAGMA quick_check").get());
    if (check.quick_check !== "ok") throw new Error(`${path} is damaged, so nothing was exported: ${check.quick_check}`);
    return exportPlanner(db);
  } finally {
    db.close();
  }
}

/** @param {string} path */
function removeCopy(path) {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) {
    console.error(`Delete ${path} yourself: it holds a copy of the planner's database (${/** @type {Error} */ (e).message})`);
    process.exitCode = 1;
  }
}

let exported;
if (fromPlanner) {
  if (process.platform !== "win32") {
    console.error("--planner copies the planner's database on the Windows machine it runs on; elsewhere, give the database's path");
    process.exit(2);
  }
  // In the user's own temp folder: local and never synced. A run stopped with
  // Ctrl+C cannot delete its copy, so a later run does.
  const now = Date.now();
  for (const old of staleCopies(readdirSync(tmpdir()), now)) removeCopy(join(tmpdir(), old));
  const source = readPlannerDataDir();
  const copy = join(tmpdir(), `${COPY_PREFIX}${now}`);
  mkdirSync(copy);
  try {
    privateFolder(copy, currentUserSid());
    console.log(`Copying the planner's training.db from ${source}; allow the Windows prompt.`);
    runCopy(copyScript(source, copy), copy);
    exported = exportFrom(join(copy, "training.db"));
  } finally {
    removeCopy(copy);
  }
} else {
  exported = exportFrom(/** @type {string} */ (dbPath));
}
writeFileSync(outPath, JSON.stringify(exported), { flag: "wx" });
for (const p of exported.people) {
  const program = p.program ? `; StrongLifts on ${p.program.plannedOn}` : "";
  const same = p.alsoOnTonal ? ` (and ${p.alsoOnTonal} page sessions that are the same as one of them)` : "";
  console.log(`Person ${p.userId}: ${p.workouts.length} Workouts, ${p.tonalSessions} Tonal sessions left for the Tonal Connector${same}${program}`);
}
console.log(`Written to ${outPath}. Bring it in at /training/import, then delete it.`);
