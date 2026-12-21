// The old planner's Training history brought in from the command line
// (bring-in-planner-training.mjs), with the deployment's admin login: the
// same import as the /training/import page, through convex/imports.ts's cli*
// functions. Each person in the file is given their Member by name; every
// check that can refuse runs before anything is written, and a Member whose
// planner Workouts came in already is refused, so it runs once.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { FORMAT, VERSION } from "./planner.mjs";

// convex/lib/trainingRules.ts IMPORT_BATCH, which the tests hold this to.
export const IMPORT_BATCH = 50;
// The longest arguments one `convex run` is given: Windows takes a command
// line of 32,767 characters at most, and `convex run` reads its arguments
// from the command line alone.
export const MAX_ARGS_CHARS = 24_000;

/**
 * @typedef {{ userId: number, workouts: { externalId: string, at: number }[], tonalSessions: number, program?: { id: string, plannedOn: string, warmUps: boolean, lastKey?: string, nextKey?: string, weights: { exercise: string, equipment: string, weightLb: number, failures: number }[] } }} Person
 * @typedef {{ memberId: string, name: string, role: string, plannerWorkouts: number, follows: string | null }} Member
 * @typedef {(fn: string, args: object) => any} Call
 */

/** The people in an export file. @param {string} text @returns {Person[]} */
export function readExportFile(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("That file is not JSON: give the file export-planner-training.mjs wrote");
  }
  if (file?.format !== FORMAT) throw new Error("That file is not a training history export: give the file export-planner-training.mjs wrote");
  if (file.version !== VERSION) throw new Error(`That export is version ${String(file.version)}; this reads version ${VERSION}: export it again with this ForteFamily's command`);
  if (!Array.isArray(file.people)) throw new Error("That export lists no people");
  file.people.forEach((/** @type {any} */ p, /** @type {number} */ i) => {
    if (typeof p !== "object" || p === null || !Number.isInteger(p.userId) || !Array.isArray(p.workouts)) {
      throw new Error(`Person ${i + 1} in that export is not as the export command writes one: export it again`);
    }
  });
  return file.people;
}

const day = (/** @type {number} */ at) => new Date(at).toISOString().slice(0, 10);

/**
 * One line per person: how many Workouts, from when to when, and where
 * StrongLifts stands, for whoever names each person's Member.
 * @param {Person[]} people
 */
export function summarizePeople(people) {
  return people.map((p) => {
    const times = p.workouts.map((w) => w.at);
    const parts = [
      `Person ${p.userId}: ${p.workouts.length} Workout${p.workouts.length === 1 ? "" : "s"}${times.length ? `, ${day(Math.min(...times))} to ${day(Math.max(...times))}` : ""}`,
    ];
    if (p.tonalSessions) parts.push(`${p.tonalSessions} Tonal sessions (the Tonal Connector brings those)`);
    if (p.program) parts.push(`StrongLifts on the ${p.program.plannedOn}`);
    return parts.join("; ");
  });
}

const normal = (/** @type {string} */ name) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase();

/** Each `--person <old user id>=<Member name>`. @param {string[]} values */
export function parsePeople(values) {
  /** @type {Map<number, string>} */
  const people = new Map();
  for (const value of values) {
    const m = /^\s*(\d+)\s*=(.*)$/.exec(value);
    const name = m?.[2].trim().replace(/\s+/g, " ");
    if (!m || !name) throw new Error(`"${value}" is not <old user id>=<Member name>`);
    const userId = Number(m[1]);
    if (people.has(userId)) throw new Error(`Person ${userId} is named twice`);
    people.set(userId, name);
  }
  return people;
}

/**
 * Splits Workouts into batches the backend and the command line take.
 * @param {Person["workouts"]} workouts @param {number} userId
 */
function batchesOf(workouts, userId) {
  const room = MAX_ARGS_CHARS - JSON.stringify({ memberId: "x".repeat(40), workouts: [], first: false }).length;
  /** @type {Person["workouts"][]} */
  const batches = [];
  /** @type {Person["workouts"]} */
  let batch = [];
  let size = 0;
  workouts.forEach((w, i) => {
    const length = JSON.stringify(w).length + 1;
    if (length > room) throw new Error(`Workout ${i + 1} of person ${userId} is too large to send from the command line (${length} characters; at most ${room})`);
    if (batch.length === IMPORT_BATCH || size + length > room) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(w);
    size += length;
  });
  if (batch.length) batches.push(batch);
  return batches;
}

/**
 * Who each person is, their batches and what carries over; throws, before
 * anything is written, on the first thing that would stop the import.
 * @param {Person[]} people @param {Map<number, string>} names @param {Member[]} members
 */
export function planImport(people, names, members) {
  for (const userId of names.keys()) {
    if (!people.some((p) => p.userId === userId)) throw new Error(`Person ${userId} is not in the file; its people are ${people.map((p) => p.userId).join(", ")}`);
  }
  /** @type {Map<string, number>} */
  const taken = new Map();
  return people.map((person) => {
    const name = names.get(person.userId);
    if (name === undefined) throw new Error(`Person ${person.userId} in the file is given no Member: add --person ${person.userId}=<Member name>`);
    const matches = members.filter((m) => normal(m.name) === normal(name));
    if (matches.length === 0) throw new Error(`No Member is named "${name}"; the Members are ${members.map((m) => m.name).join(", ")}`);
    if (matches.length > 1) throw new Error(`${matches.length} Members are named "${name}", so which one is not clear`);
    const member = matches[0];
    const other = taken.get(member.memberId);
    if (other !== undefined) throw new Error(`Persons ${other} and ${person.userId} are both given ${member.name}`);
    taken.set(member.memberId, person.userId);
    if (member.plannerWorkouts > 0) {
      throw new Error(
        `${member.name} has ${member.plannerWorkouts} Workout${member.plannerWorkouts === 1 ? "" : "s"} from the old planner already, so it was brought in before; refusing to run again`,
      );
    }
    // Only barbell weights carry over (convex/imports.ts), so with none there
    // is nothing to carry on from: as the page's "Carry on StrongLifts".
    const carries = person.program?.weights.some((w) => w.equipment === "barbell") ?? false;
    if (carries && member.follows) throw new Error(`${member.name} follows ${member.follows} already, so StrongLifts cannot carry on from the planner: stop it first`);
    let program;
    if (carries && person.program) {
      const { plannedOn: _, ...rest } = person.program;
      program = rest;
    }
    return {
      person,
      member,
      batches: batchesOf(person.workouts, person.userId),
      ...(program ? { program } : {}),
    };
  });
}

/**
 * Brings each person in: their Workouts, the first batch marked (refused if
 * any came in before), always sent so the mark is checked, then StrongLifts.
 * @param {ReturnType<typeof planImport>} plan @param {Call} call @param {(line: string) => void} [log]
 */
export function runImport(plan, call, log = () => {}) {
  return plan.map(({ person, member, batches, program }) => {
    let added = 0;
    /** @type {string[]} */
    const refused = [];
    const sends = batches.length ? batches : [[]];
    sends.forEach((workouts, i) => {
      const result = call("imports:cliWorkouts", {
        memberId: member.memberId,
        workouts,
        first: i === 0,
      });
      added += result.added;
      refused.push(...result.refused);
      log(`${member.name}: ${added + refused.length} of ${person.workouts.length} sent`);
    });
    /** @type {string[]} */
    let leftOut = [];
    if (program)
      leftOut = call("imports:cliProgram", {
        memberId: member.memberId,
        program,
      }).leftOut;
    return {
      member,
      inFile: person.workouts.length,
      added,
      refused,
      leftOut,
      carried: Boolean(program),
    };
  });
}

/**
 * Each Member's planner Workouts in the app against the file, less what the
 * backend refused.
 * @param {ReturnType<typeof runImport>} results @param {Member[]} members
 */
export function verifyImport(results, members) {
  let ok = true;
  const lines = results.map((r) => {
    const now = members.find((m) => m.memberId === r.member.memberId)?.plannerWorkouts ?? 0;
    const expected = r.inFile - r.refused.length;
    const parts = [`${r.member.name}: ${r.inFile} Workouts in the file, ${now} from the old planner in the app`];
    if (r.carried) parts.push(`StrongLifts carried on${r.leftOut.length ? ` (left out: ${r.leftOut.join("; ")})` : ""}`);
    if (r.refused.length) parts.push(`refused: ${r.refused.join("; ")}`);
    if (now !== expected) {
      ok = false;
      parts.push(`MISMATCH: expected ${expected} (${r.inFile} in the file less ${r.refused.length} refused)`);
    }
    return parts.join("; ");
  });
  return { ok, lines };
}

/** @param {string} fn @param {object} args @param {string} deployment */
export function convexArgs(fn, args, deployment) {
  return ["run", fn, JSON.stringify(args), "--deployment", deployment];
}

/**
 * Runs a function on the deployment with the machine's Convex login, through
 * the Convex package's own entry with Node, so no shell reads the arguments.
 * @param {string} repoRoot @param {string} deployment @returns {Call}
 */
export function convexCall(repoRoot, deployment) {
  const main = join(repoRoot, "node_modules", "convex", "bin", "main.js");
  return (fn, args) => {
    const r = spawnSync(process.execPath, [main, ...convexArgs(fn, args, deployment)], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });
    if (r.error) throw new Error(`convex run ${fn} could not start: ${r.error.message}`);
    if (r.status !== 0) throw new Error(`convex run ${fn} failed (exit ${r.status}): ${(r.stderr || r.stdout || "").trim().slice(-1500)}`);
    try {
      return JSON.parse(r.stdout);
    } catch {
      throw new Error(`convex run ${fn} answered what is not JSON: ${r.stdout.trim().slice(0, 300)}`);
    }
  };
}
