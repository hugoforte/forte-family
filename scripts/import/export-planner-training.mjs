// Exports the old planner's Training history to a file for the Training
// import page. Run on the machine that holds the planner's data, with Node
// 22.13 or later (node:sqlite):
//
//   node scripts/import/export-planner-training.mjs <training.db> <out.json>
//
// It opens the database read-only, writes the file, and prints what is in it.
// The file holds the Workouts it lists: keep it to yourself, and delete it
// once it is brought in.
import { realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { exportPlanner } from "./planner.mjs";

const [dbPath, outPath] = process.argv.slice(2);
if (!dbPath || !outPath) {
  console.error("Usage: node scripts/import/export-planner-training.mjs <training.db> <out.json>");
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

const db = new DatabaseSync(dbPath, { readOnly: true });
const exported = exportPlanner(db);
db.close();
writeFileSync(outPath, JSON.stringify(exported), { flag: "wx" });
for (const p of exported.people) {
  const program = p.program ? `; StrongLifts on ${p.program.plannedOn}` : "";
  const same = p.alsoOnTonal ? ` (and ${p.alsoOnTonal} page sessions that are the same as one of them)` : "";
  console.log(`Person ${p.userId}: ${p.workouts.length} Workouts, ${p.tonalSessions} Tonal sessions left for the Tonal Connector${same}${program}`);
}
console.log(`Written to ${outPath}. Bring it in at /training/import, then delete it.`);
