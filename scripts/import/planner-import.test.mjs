import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { IMPORT_BATCH as BACKEND_BATCH } from "../../convex/lib/trainingRules";
import { FORMAT, VERSION } from "./planner.mjs";
import {
  convexArgs,
  convexCall,
  IMPORT_BATCH,
  MAX_ARGS_CHARS,
  parsePeople,
  parseSkips,
  planImport,
  precheck,
  readExportFile,
  runImport,
  summarizePeople,
  verifyImport,
} from "./planner-import.mjs";

/**
 * @typedef {import("./planner-import.mjs").Person} Person
 * @typedef {import("./planner-import.mjs").Member} Member
 */

const DAY = 24 * 60 * 60 * 1000;
/** @param {number} id @param {number} [at] @param {string} [note] @param {string} [title] */
const workout = (id, at = 1_700_000_000_000 + id * DAY, note = "", title = "StrongLift A") => ({
  externalId: String(id),
  at,
  title,
  program: { id: "stronglifts", workoutKey: "A" },
  exercises: [
    {
      exercise: { id: "lib:Barbell_Squat", name: "Barbell Squat", type: "weightReps" },
      ...(note ? { notes: note } : {}),
      sets: [{ kind: "normal", done: true, reps: 5, weightKg: 100 }],
    },
  ],
});
const program = (equipment = "barbell") => ({
  id: "stronglifts",
  plannedOn: equipment,
  warmUps: false,
  lastKey: "A",
  weights: [{ exercise: "squat", equipment, weightLb: 135, failures: 0 }],
});
/** @param {number} userId @param {Person["workouts"]} workouts @param {Partial<Person>} [extra] @returns {Person} */
const person = (userId, workouts, extra = {}) => ({ userId, workouts, tonalSessions: 0, ...extra });
/** @param {unknown[]} people */
const file = (people) => JSON.stringify({ format: FORMAT, version: VERSION, exportedAt: "2026-12-21T12:00:00.000Z", people });
/** @param {string} memberId @param {string} name @param {Partial<Member>} [extra] @returns {Member} */
const member = (memberId, name, extra = {}) => ({ memberId, name, role: "parent", plannerWorkouts: 0, follows: null, ...extra });

// A deployment in memory, answering the cli* functions as convex/imports.ts
// does: a Workout it has is skipped, one titled "odd" is refused, and a
// Program refused when `refuseProgram` says so or the Member follows one.
/** @param {Member[]} members @param {{ refuseProgram?: string }} [options] */
function fakeDeployment(members, { refuseProgram } = {}) {
  /** @type {{ fn: string, args: any }[]} */
  const calls = [];
  const state = new Map(members.map((m) => [m.memberId, { ...m, ids: /** @type {Set<string>} */ (new Set()) }]));
  const stored = (/** @type {string} */ memberId) => {
    const m = state.get(memberId);
    if (!m) throw new Error("That Member is no longer in the Family");
    return m;
  };
  const checkProgram = (/** @type {any} */ args) => {
    const m = stored(args.memberId);
    if (m.follows) throw new Error(`${m.name} already follows StrongLifts 5×5; stop it first`);
    if (refuseProgram) throw new Error(refuseProgram);
    return { leftOut: [] };
  };
  /** @type {(fn: string, args: any) => any} */
  const call = (fn, args) => {
    calls.push({ fn, args });
    if (fn === "imports:cliMembers") return [...state.values()].map(({ ids, ...m }) => ({ ...m, plannerWorkouts: ids.size }));
    if (fn === "imports:cliPlannerIds") return [...stored(args.memberId).ids];
    if (fn === "imports:cliCheckProgram") return checkProgram(args);
    if (fn === "imports:cliWorkouts") {
      const m = stored(args.memberId);
      if (args.first && m.ids.size > 0) throw new Error(`${m.name} has Workouts from the old planner already, so it was brought in before; refusing to run again`);
      let added = 0;
      /** @type {string[]} */
      const refused = [];
      for (const w of args.workouts) {
        if (m.ids.has(w.externalId)) continue;
        if (w.title === "odd") {
          refused.push(`${w.title}: refused`);
          continue;
        }
        m.ids.add(w.externalId);
        added += 1;
      }
      return { added, untagged: 0, refused };
    }
    if (fn === "imports:cliProgram") {
      const answer = checkProgram(args);
      stored(args.memberId).follows = "stronglifts";
      return answer;
    }
    throw new Error(`unexpected ${fn}`);
  };
  return { call, calls, stored, members: () => call("imports:cliMembers", {}) };
}

describe("the planner import's file and people", () => {
  it("keeps the backend's batch size", () => {
    expect(IMPORT_BATCH).toBe(BACKEND_BATCH);
  });

  it("reads the export file the export command writes, and refuses anything else, as the import page does", () => {
    expect(readExportFile(file([person(3, [workout(1)])]))).toEqual([person(3, [workout(1)])]);
    expect(() => readExportFile("{")).toThrow("not JSON");
    expect(() => readExportFile(JSON.stringify({ format: "other", version: VERSION, people: [] }))).toThrow("not a training history export");
    expect(() => readExportFile(JSON.stringify({ format: FORMAT, version: VERSION + 1, people: [] }))).toThrow(`version ${VERSION + 1}`);
    expect(() => readExportFile(file([{ userId: "3", workouts: [], tonalSessions: 0 }]))).toThrow("Person 1");
    expect(() => readExportFile(file([person(3, [{ ...workout(1), at: /** @type {any} */ (null) }])]))).toThrow("Person 1");
    expect(() => readExportFile(file([person(3, [], { program: /** @type {any} */ ({ id: "stronglifts", plannedOn: "barbell" }) })]))).toThrow("Person 1");
    expect(() => readExportFile(file([{ userId: 3, workouts: [] }]))).toThrow("Person 1");
  });

  it("takes each person as <old user id>=<Member name>, and refuses a malformed or repeated one", () => {
    expect(parsePeople(["3=Pat", "7= Sam Smith "])).toEqual(
      new Map([
        [3, "Pat"],
        [7, "Sam Smith"],
      ]),
    );
    expect(() => parsePeople(["Pat"])).toThrow('"Pat" is not <old user id>=<Member name>');
    expect(() => parsePeople(["x=Pat"])).toThrow('"x=Pat" is not <old user id>=<Member name>');
    expect(() => parsePeople(["3="])).toThrow('"3=" is not <old user id>=<Member name>');
    expect(() => parsePeople(["3=Pat", "3=Sam"])).toThrow("Person 3 is named twice");
    expect(parseSkips(["3", " 7 "])).toEqual(new Set([3, 7]));
    expect(() => parseSkips(["Pat"])).toThrow('"Pat" is not an old user id');
  });
});

describe("summing up the people in the file", () => {
  it("says, per person, how many Workouts, from when to when, and where StrongLifts stands, and nothing else", () => {
    const at = (/** @type {string} */ iso) => Date.parse(iso);
    const people = [person(3, [workout(1, at("2025-03-02T10:00:00Z")), workout(2, at("2026-11-30T18:00:00Z"))], { tonalSessions: 40, program: program() }), person(7, [])];
    expect(summarizePeople(people)).toEqual([
      "Person 3: 2 Workouts, 2025-03-02 to 2026-11-30; 40 Tonal sessions (the Tonal Connector brings those); StrongLifts on the barbell",
      "Person 7: 0 Workouts",
    ]);
  });
});

describe("planning the planner import", () => {
  const members = [member("m1", "Pat"), member("m2", "Sam", { role: "child" }), member("m3", "Alex"), member("m4", "alex")];

  it("matches each person to the one Member of that name, any case and spacing", () => {
    const plan = planImport(
      [person(3, [workout(1)]), person(7, [])],
      new Map([
        [3, "pat"],
        [7, "  SAM"],
      ]),
      members,
    );
    expect(plan.map((p) => [p.person.userId, p.member.memberId])).toEqual([
      [3, "m1"],
      [7, "m2"],
    ]);
  });

  it("refuses a person given no Member, a Member given for no one in the file, and a name that is not exactly one Member", () => {
    expect(() => planImport([person(3, []), person(7, [])], new Map([[3, "Pat"]]), members)).toThrow("Person 7 in the file is given no Member: add --person 7=<Member name>");
    expect(() =>
      planImport(
        [person(3, [])],
        new Map([
          [3, "Pat"],
          [9, "Sam"],
        ]),
        members,
      ),
    ).toThrow("Person 9 is not in the file");
    expect(() => planImport([person(3, [])], new Map([[3, "Pat"]]), members, { skipProgram: new Set([9]) })).toThrow("Person 9 is not in the file");
    expect(() => planImport([person(3, [])], new Map([[3, "Robin"]]), members)).toThrow('No Member is named "Robin"; the Members are Pat, Sam, Alex, alex');
    expect(() => planImport([person(3, [])], new Map([[3, "Alex"]]), members)).toThrow('2 Members are named "Alex"');
    expect(() =>
      planImport(
        [person(3, []), person(7, [])],
        new Map([
          [3, "Pat"],
          [7, "pat"],
        ]),
        members,
      ),
    ).toThrow("Persons 3 and 7 are both given Pat");
  });

  it("refuses, before anything is written, a Member who has the planner's Workouts already, unless it finishes a run", () => {
    const done = [member("m1", "Pat", { plannerWorkouts: 4 })];
    expect(() => planImport([person(3, [workout(1)])], new Map([[3, "Pat"]]), done)).toThrow(
      "Pat has 4 Workouts from the old planner already, so it was brought in before; refusing to run again (a run that stopped partway is finished with --resume)",
    );
    expect(planImport([person(3, [workout(1)])], new Map([[3, "Pat"]]), done, { resume: true })[0].resuming).toBe(true);
  });

  it("refuses, before anything is written, carrying StrongLifts on for a Member who follows a Program, unless it is skipped", () => {
    const following = [member("m1", "Pat", { follows: "stronglifts" })];
    expect(() => planImport([person(3, [], { program: program() })], new Map([[3, "Pat"]]), following)).toThrow(
      "Pat follows stronglifts already, so StrongLifts cannot carry on from the planner: stop it first, or add --skip-program 3",
    );
    expect(planImport([person(3, [], { program: program() })], new Map([[3, "Pat"]]), following, { skipProgram: new Set([3]) })[0].program).toBeUndefined();
    // With no barbell weights nothing carries on, so a Program followed does not matter.
    expect(planImport([person(3, [], { program: program("tonal") })], new Map([[3, "Pat"]]), following)[0].program).toBeUndefined();
  });

  it("splits Workouts into batches of at most the backend's size and of arguments the command line takes, quoted", () => {
    const many = Array.from({ length: 120 }, (_, i) => workout(i));
    const [plan] = planImport([person(3, many)], new Map([[3, "Pat"]]), members);
    expect(plan.batches.map((b) => b.length)).toEqual([50, 50, 20]);
    // Notes of quotes and backslashes double on the command line.
    const quoted = Array.from({ length: 30 }, (_, i) => workout(i, undefined, '"\\'.repeat(1500)));
    const [quotedPlan] = planImport([person(3, quoted)], new Map([[3, "Pat"]]), members);
    expect(quotedPlan.batches.flat()).toHaveLength(30);
    for (const b of quotedPlan.batches) {
      const arg = JSON.stringify({ memberId: "m".repeat(32), workouts: b, first: true });
      expect(arg.length + (arg.match(/["\\]/g)?.length ?? 0) + 2).toBeLessThanOrEqual(MAX_ARGS_CHARS);
    }
    const huge = [workout(1, undefined, "x".repeat(MAX_ARGS_CHARS))];
    expect(() => planImport([person(3, huge)], new Map([[3, "Pat"]]), members)).toThrow("Workout 1 of person 3 is too large");
  });
});

describe("running the planner import", () => {
  it("sends each person's Workouts, the first batch marked, then StrongLifts, and checks the counts after", () => {
    const d = fakeDeployment([member("m1", "Pat"), member("m2", "Sam")]);
    const people = [
      person(
        3,
        Array.from({ length: 60 }, (_, i) => workout(i)),
        { program: program() },
      ),
      person(7, []),
    ];
    const plan = planImport(
      people,
      new Map([
        [3, "Pat"],
        [7, "Sam"],
      ]),
      d.members(),
    );
    const results = runImport(plan, d.call);
    expect(d.calls.slice(1).map((c) => [c.fn, c.args.memberId, c.args.workouts?.length, c.args.first])).toEqual([
      ["imports:cliCheckProgram", "m1", undefined, undefined],
      ["imports:cliWorkouts", "m1", 50, true],
      ["imports:cliWorkouts", "m1", 10, false],
      ["imports:cliProgram", "m1", undefined, undefined],
      ["imports:cliWorkouts", "m2", 0, true],
    ]);
    expect(d.calls[4].args.program).toEqual({
      id: "stronglifts",
      warmUps: false,
      lastKey: "A",
      weights: [{ exercise: "squat", equipment: "barbell", weightLb: 135, failures: 0 }],
    });
    const check = verifyImport(results, d.members());
    expect(check.ok).toBe(true);
    expect(check.lines).toEqual([
      "Pat: 60 Workouts in the file, 60 from the old planner in the app; StrongLifts carried on",
      "Sam: 0 Workouts in the file, 0 from the old planner in the app",
    ]);
  });

  it("counts the Workouts the backend refused out of what it expects, and names them", () => {
    const d = fakeDeployment([member("m1", "Pat")]);
    const plan = planImport([person(3, [workout(1), workout(2, undefined, "", "odd"), workout(3)])], new Map([[3, "Pat"]]), d.members());
    const check = verifyImport(runImport(plan, d.call), d.members());
    expect(check).toEqual({ ok: true, lines: ["Pat: 3 Workouts in the file, 2 from the old planner in the app; refused: odd: refused"] });
  });

  it("refuses StrongLifts the deployment would refuse before it writes a Workout", () => {
    const d = fakeDeployment([member("m1", "Pat")], { refuseProgram: "Misses in a row are a whole number from 0 to 2" });
    const plan = planImport([person(3, [workout(1)], { program: program() })], new Map([[3, "Pat"]]), d.members());
    expect(() => precheck(plan, d.call)).toThrow("Misses in a row are a whole number from 0 to 2");
    expect(() => runImport(plan, d.call)).toThrow("Misses in a row are a whole number from 0 to 2");
    expect(d.calls.filter((c) => c.fn === "imports:cliWorkouts")).toHaveLength(0);
  });

  it("names who finished when a run stops partway, and finishes it with --resume and the same file", () => {
    const d = fakeDeployment([member("m1", "Pat"), member("m2", "Sam")]);
    const people = [person(3, [workout(1), workout(2)], { program: program() }), person(7, [workout(5)])];
    const names = new Map([
      [3, "Pat"],
      [7, "Sam"],
    ]);
    const plan = planImport(people, names, d.members());
    let sent = 0;
    /** @type {(fn: string, args: any) => any} */
    const failing = (fn, args) => {
      if (fn === "imports:cliWorkouts" && args.memberId === "m2" && sent++ === 0) throw new Error("fetch failed");
      return d.call(fn, args);
    };
    expect(() => runImport(plan, failing)).toThrow("Stopped at Sam: fetch failed. Pat finished; after fixing the cause, run it again with --resume to finish");
    expect(() => planImport(people, names, d.members())).toThrow("refusing to run again");
    const resumed = planImport(people, names, d.members(), { resume: true });
    expect(resumed.map((p) => [p.member.name, p.resuming, p.carriedBefore, Boolean(p.program)])).toEqual([
      ["Pat", true, true, false],
      ["Sam", false, false, false],
    ]);
    const check = verifyImport(runImport(resumed, d.call), d.members());
    expect(check.ok).toBe(true);
    expect(check.lines).toEqual([
      "Pat: 2 Workouts in the file, 2 from the old planner in the app; StrongLifts carried on in the run that stopped",
      "Sam: 1 Workouts in the file, 1 from the old planner in the app",
    ]);
  });

  it("refuses to finish a run for a Member whose planner Workouts are not all in this file", () => {
    const d = fakeDeployment([member("m1", "Pat")]);
    runImport(planImport([person(3, [workout(1), workout(9)])], new Map([[3, "Pat"]]), d.members()), d.call);
    const other = planImport([person(3, [workout(1)])], new Map([[3, "Pat"]]), d.members(), { resume: true });
    expect(() => runImport(other, d.call)).toThrow("Pat has 1 Workout from the old planner that this file does not hold for person 3, so they came from another run; refusing");
  });
});

describe("the Convex command line", () => {
  it("is given the arguments as one JSON argument, on the deployment named", () => {
    expect(convexArgs("imports:cliMembers", {}, "team:project:prod")).toEqual(["run", "imports:cliMembers", "{}", "--deployment", "team:project:prod"]);
  });

  it("answers JSON, and a failure or an answer that is not JSON as an error naming the function", () => {
    const dir = mkdtempSync(join(tmpdir(), "forte-family-convex-stub-"));
    try {
      const stub = join(dir, "main.js");
      writeFileSync(
        stub,
        [
          "const [, , , fn, args] = process.argv;",
          'if (fn === "fail") { process.stderr.write("boom"); process.exit(1); }',
          'if (fn === "text") { process.stdout.write("not json"); process.exit(0); }',
          "process.stdout.write(JSON.stringify({ fn, args: JSON.parse(args), deployment: process.argv[6] }));",
        ].join("\n"),
      );
      const call = convexCall(dir, "team:project:prod", stub);
      expect(call("imports:cliMembers", { a: '"q"' })).toEqual({ fn: "imports:cliMembers", args: { a: '"q"' }, deployment: "team:project:prod" });
      expect(() => call("fail", {})).toThrow("convex run fail failed (exit 1): boom");
      expect(() => call("text", {})).toThrow("convex run text answered what is not JSON: not json");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
