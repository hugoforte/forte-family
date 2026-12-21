import { describe, expect, it } from "vitest";
import { IMPORT_BATCH as BACKEND_BATCH } from "../../convex/lib/trainingRules";
import { FORMAT, VERSION } from "./planner.mjs";
import { convexArgs, IMPORT_BATCH, MAX_ARGS_CHARS, parsePeople, planImport, readExportFile, runImport, summarizePeople, verifyImport } from "./planner-import.mjs";

/**
 * @typedef {import("./planner-import.mjs").Person} Person
 * @typedef {import("./planner-import.mjs").Member} Member
 */

const DAY = 24 * 60 * 60 * 1000;
/** @param {number} id @param {number} [at] @param {string} [note] */
const workout = (id, at = 1_700_000_000_000 + id * DAY, note = "") => ({
  externalId: String(id),
  at,
  title: "StrongLift A",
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

// A deployment in memory, answering the cli* functions as convex/imports.ts does.
/** @param {Member[]} members */
function fakeDeployment(members) {
  /** @type {{ fn: string, args: any }[]} */
  const calls = [];
  const state = new Map(members.map((m) => [m.memberId, { ...m }]));
  const stored = (/** @type {string} */ memberId) => {
    const m = state.get(memberId);
    if (!m) throw new Error("That Member is no longer in the Family");
    return m;
  };
  /** @type {(fn: string, args: any) => any} */
  const call = (fn, args) => {
    calls.push({ fn, args });
    if (fn === "imports:cliMembers") return [...state.values()].map((m) => ({ ...m }));
    if (fn === "imports:cliWorkouts") {
      const m = stored(args.memberId);
      if (args.first && m.plannerWorkouts > 0) throw new Error(`${m.name} has ${m.plannerWorkouts} Workouts from the old planner already`);
      m.plannerWorkouts += args.workouts.length;
      return { added: args.workouts.length, untagged: 0, refused: [] };
    }
    if (fn === "imports:cliProgram") {
      stored(args.memberId).follows = "stronglifts";
      return { leftOut: [] };
    }
    throw new Error(`unexpected ${fn}`);
  };
  return { call, calls, stored };
}

describe("the planner import's file and people", () => {
  it("keeps the backend's batch size", () => {
    expect(IMPORT_BATCH).toBe(BACKEND_BATCH);
  });

  it("reads the export file the export command writes, and refuses anything else", () => {
    expect(readExportFile(file([person(3, [workout(1)])]))).toEqual([person(3, [workout(1)])]);
    expect(() => readExportFile("{")).toThrow("not JSON");
    expect(() => readExportFile(JSON.stringify({ format: "other", version: VERSION, people: [] }))).toThrow("not a training history export");
    expect(() => readExportFile(JSON.stringify({ format: FORMAT, version: VERSION + 1, people: [] }))).toThrow(`version ${VERSION + 1}`);
    expect(() => readExportFile(file([{ userId: "3", workouts: [] }]))).toThrow("Person 1");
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

  it("refuses, before anything is written, a Member who has the planner's Workouts already", () => {
    const done = [member("m1", "Pat", { plannerWorkouts: 4 })];
    expect(() => planImport([person(3, [workout(1)])], new Map([[3, "Pat"]]), done)).toThrow(
      "Pat has 4 Workouts from the old planner already, so it was brought in before; refusing to run again",
    );
  });

  it("refuses, before anything is written, carrying StrongLifts on for a Member who follows a Program", () => {
    const following = [member("m1", "Pat", { follows: "stronglifts" })];
    expect(() => planImport([person(3, [], { program: program() })], new Map([[3, "Pat"]]), following)).toThrow(
      "Pat follows stronglifts already, so StrongLifts cannot carry on from the planner",
    );
    // With no barbell weights nothing carries on, so a Program followed does not matter.
    expect(planImport([person(3, [], { program: program("tonal") })], new Map([[3, "Pat"]]), following)[0].program).toBeUndefined();
  });

  it("splits Workouts into batches of at most the backend's size and of arguments the command line takes", () => {
    const many = Array.from({ length: 120 }, (_, i) => workout(i));
    const [plan] = planImport([person(3, many)], new Map([[3, "Pat"]]), members);
    expect(plan.batches.map((b) => b.length)).toEqual([50, 50, 20]);
    const big = Array.from({ length: 30 }, (_, i) => workout(i, undefined, "x".repeat(3000)));
    const [bigPlan] = planImport([person(3, big)], new Map([[3, "Pat"]]), members);
    expect(bigPlan.batches.flat()).toHaveLength(30);
    for (const b of bigPlan.batches) expect(JSON.stringify({ memberId: "m1", workouts: b, first: true }).length).toBeLessThanOrEqual(MAX_ARGS_CHARS);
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
      d.call("imports:cliMembers", {}),
    );
    const results = runImport(plan, d.call);
    expect(d.calls.slice(1).map((c) => [c.fn, c.args.memberId, c.args.workouts?.length, c.args.first])).toEqual([
      ["imports:cliWorkouts", "m1", 50, true],
      ["imports:cliWorkouts", "m1", 10, false],
      ["imports:cliProgram", "m1", undefined, undefined],
      ["imports:cliWorkouts", "m2", 0, true],
    ]);
    expect(d.calls[3].args.program).toEqual({
      id: "stronglifts",
      warmUps: false,
      lastKey: "A",
      weights: [{ exercise: "squat", equipment: "barbell", weightLb: 135, failures: 0 }],
    });
    const check = verifyImport(results, d.call("imports:cliMembers", {}));
    expect(check.ok).toBe(true);
    expect(check.lines).toEqual([
      "Pat: 60 Workouts in the file, 60 from the old planner in the app; StrongLifts carried on",
      "Sam: 0 Workouts in the file, 0 from the old planner in the app",
    ]);
  });

  it("stops at a refused first batch, as when the import ran before", () => {
    const d = fakeDeployment([member("m1", "Pat")]);
    const plan = planImport([person(3, [workout(1)])], new Map([[3, "Pat"]]), d.call("imports:cliMembers", {}));
    d.stored("m1").plannerWorkouts = 1;
    expect(() => runImport(plan, d.call)).toThrow("Pat has 1 Workouts from the old planner already");
  });

  it("names a count that does not match, and the Workouts the backend refused", () => {
    const results = [
      {
        member: member("m1", "Pat"),
        inFile: 3,
        added: 2,
        refused: ["Workout: odd"],
        leftOut: [],
        carried: false,
      },
    ];
    const check = verifyImport(results, [member("m1", "Pat", { plannerWorkouts: 1 })]);
    expect(check.ok).toBe(false);
    expect(check.lines).toEqual(["Pat: 3 Workouts in the file, 1 from the old planner in the app; refused: Workout: odd; MISMATCH: expected 2 (3 in the file less 1 refused)"]);
  });

  it("calls the Convex command line with the arguments as one JSON argument, on the deployment named", () => {
    expect(convexArgs("imports:cliMembers", {}, "team:project:prod")).toEqual(["run", "imports:cliMembers", "{}", "--deployment", "team:project:prod"]);
  });
});
