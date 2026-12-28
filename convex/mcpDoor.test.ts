// The one budget that all tools of an Agent share. What it counts, and how calls take turns,
// is in mcpFood.test.ts, for the tools that first had it. All of it is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import type { ActionCtx } from "./_generated/server";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { AREA_NAMES, AREAS, type AccessLevel } from "./lib/accessRules";
import { CALL_BYTES, LOST_BYTES, MAX_BYTES_A_DAY, MAX_CALLS, refusalOf } from "./lib/agentUse";
import { hasUnknown } from "./lib/mcpArgs";
import { callTool, TOOLS } from "./mcpDoor";
import { endpointOf, useTool } from "./test.setup";
import { everybody, NOW, refusal, TODAY, type Family } from "./test.tasks";

const [PARENT, CHILD] = ["user_parent", "user_child"];
const SQUAT = "lib:Barbell_Squat";
const NAMES = TOOLS.map(({ name }) => name);
const NOT_TODAY = /^The Agents of the Family looked up as much as they may on one day \(UTC\)\. Nothing was done\. This works again after midnight UTC/;

const sources = Object.fromEntries(
  Object.entries(import.meta.glob<string>(["./**/*.ts", "!./**/*.test.ts", "!./_generated/**", "!./test.*.ts"], { query: "?raw", import: "default", eager: true })).map(([path, text]) => [path.replace("./", ""), text]),
);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

// Sam and Pat have an Agent that acts in every Area, and there is one of each thing.
async function family(level: AccessLevel = "act") {
  const f = await everybody();
  for (const memberId of [f.ids.pat, f.ids.sam]) for (const area of AREAS) await f.as.pat.mutation(api.access.set, { subject: { kind: "agent", memberId }, area, level });
  await f.as.alex.mutation(api.shopping.add, { name: "Plums" });
  await f.as.sam.mutation(api.programs.start, { memberId: f.ids.sam, programId: "stronglifts", unit: "kg", weights: [{ exercise: "squat", weight: 60 }] });
  return f;
}

const use = async (f: Family, who: string, name: string, args: Record<string, unknown> = {}) => (await useTool(endpointOf(f.t), who, name, args)) as Record<string, unknown>;
const uses = async (f: Family) => await f.t.run(async (ctx) => await ctx.db.query("agentUse").collect());
const bytes = async (f: Family) => (await uses(f)).reduce((sum, row) => sum + row.bytes, 0);
const used = async (f: Family, who: keyof Family["ids"], over: Partial<Doc<"agentUse">>) =>
  await f.t.run(async (ctx) => await ctx.db.insert("agentUse", { memberId: f.ids[who], minute: 0, callsInMinute: 0, day: TODAY, calls: 0, itemsPut: 0, mealsPlanned: 0, recipesAdded: 0, bytes: 0, turn: 0, ...over }));
const reps = (weightKg: number) => Array.from({ length: 8 }, () => ({ reps: 5, weightKg }));
// Workouts of the Program that Sam trains by, as many as a year brings before the app
// carries the older ones forward.
const trained = async (f: Family, count: number) =>
  await f.t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      const exercises = [SQUAT, "lib:Barbell_Bench_Press_-_Medium_Grip", "lib:Bent_Over_Barbell_Row"].map((exerciseId) => ({ exerciseId, name: "Lift", equipment: "barbell", sets: reps(60).map((set) => ({ ...set, kind: "normal" as const, done: true })) }));
      await ctx.db.insert("workouts", { memberId: f.ids.sam, at: NOW + i, title: "Workout", exercises, program: { id: "stronglifts", workoutKey: "AB"[i % 2] }, version: 1 } as never);
    }
  });

describe("every tool of an Agent", () => {
  it("runs through one door only", () => {
    expect(new Set(NAMES).size).toBe(NAMES.length);
    expect(NAMES).toHaveLength(26);
    const files = (what: RegExp) => Object.keys(sources).filter((path) => what.test(sources[path])).sort();
    // What does a tool is named by the list of tools and by nothing else.
    const own = ["mcpChores.ts", "mcpFood.ts", "mcpMeetings.ts", "mcpTraining.ts"];
    expect(files(/\binternal\s*\.\s*(mcpChores|mcpTraining|mcpFood|mcpMeetings)\b/)).toEqual(own);
    for (const path of own) expect([path, sources[path].match(/^(?!    (reads|changes): internal\.\w+\.\w+,$).*\binternal\s*\..*$/gm)]).toEqual([path, null]);
    // The endpoint asks who that is, and else only the door.
    expect([...new Set(sources["mcp.ts"].match(/\binternal\.\w+\.\w+/g))]).toEqual(["internal.mcpDoor.look", "internal.mcp.isMember"]);
    expect(sources["mcp.ts"].match(/\bctx\.run(Query|Mutation|Action)\b/g)).toHaveLength(2);
    expect(files(/\bbeginCall\(/)).toEqual(["lib/agentUse.ts", "mcpDoor.ts"]);
  });

  // list_chores is done by listChores or chores, in the file of its Area.
  it.each(TOOLS.map((tool) => [tool.name, tool] as const))("%s is done by the function of its name, in its own Area", (name, tool) => {
    const [file, does] = getFunctionName("reads" in tool ? tool.reads : tool.changes).split(":");
    const named = (words: string) => words.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());
    expect([named(name), named(name.replace(/^[a-z]+_/, ""))]).toContain(does);
    expect(tool.area).toBe({ "mcp": undefined, "mcpChores": "choresAndRewards", "mcpFood": "food", "mcpMeetings": "meetings", "mcpTraining": "training" }[file]);
  });

  it.each(NAMES)("%s counts in the one budget, and does nothing once that is used up", async (name) => {
    const f = await family();
    await refusal(use(f, CHILD, name));
    expect(await uses(f)).toMatchObject([{ memberId: f.ids.sam, calls: 1, callsInMinute: 1, turn: 0 }]);
    expect(await bytes(f)).toBeGreaterThanOrEqual(CALL_BYTES);

    await used(f, "pat", { bytes: MAX_BYTES_A_DAY });
    const before = await uses(f);
    const asked: string[] = [];
    const telling = <F extends (...call: never[]) => unknown>(kind: string, run: F) => new Proxy(run, { apply: (fn, self, call) => (asked.push(kind), Reflect.apply(fn, self, call) as unknown) });
    const ctx = { runQuery: telling("query", f.t.query), runMutation: telling("mutation", f.t.mutation) } as unknown as ActionCtx;
    expect(await refusal(useTool(ctx, CHILD, name))).toMatch(NOT_TODAY);
    expect([asked, await uses(f)]).toEqual([["query"], before]);
  });

  it("takes nothing from the others for an Agent with Off in every Area, and says whose Agent it is", async () => {
    const f = await family("off");
    // Another Agent has its turn, and nobody waits for it here.
    await used(f, "pat", { bytes: MAX_BYTES_A_DAY, turn: NOW + 20_000 });
    const before = await uses(f);
    const asked: string[] = [];
    const ctx = { runQuery: (...call: unknown[]) => (asked.push("query"), Reflect.apply(f.t.query, f.t, call) as unknown), runMutation: () => Promise.reject(new Error("No turn for this Agent")) } as unknown as ActionCtx;
    for (const { name, area } of TOOLS) {
      if (name === "who_am_i") expect(await useTool(ctx, CHILD, name)).toEqual(await f.t.query(internal.mcp.whoAmI, { workosUserId: CHILD }));
      else expect([name, await refusal(useTool(ctx, CHILD, name))]).toEqual([name, area ? `No Access to ${AREA_NAMES[area]}` : "A Parent has not given you Access to any Area yet"]);
    }
    expect(asked).toHaveLength(NAMES.length);
    expect(await uses(f)).toEqual(before);
  });

  it("counts for nothing where an Agent may not see the Area, and counts what is about itself once it sees any", async () => {
    const f = await family("off");
    // The last one of all, so that each of them is looked at.
    await f.as.pat.mutation(api.access.set, { subject: { kind: "agent", memberId: f.ids.sam }, area: AREAS[AREAS.length - 1], level: "see" });
    for (const { name } of TOOLS.filter(({ area }) => area)) expect(await refusal(use(f, CHILD, name))).toMatch(/^No Access to (Food|Training|Chores and Rewards|Meetings)$/);
    expect(await uses(f)).toEqual([]);
    for (const { name } of TOOLS.filter(({ area }) => !area)) await use(f, CHILD, name);
    expect(await uses(f)).toMatchObject([{ calls: 3 }]);
  });

  it("does nothing for an Agent that a Parent sets to Off while it waits for its turn", async () => {
    const f = await family("off");
    const health = async (level: AccessLevel) => await f.as.pat.mutation(api.access.set, { subject: { kind: "agent", memberId: f.ids.sam }, area: "health", level });
    await health("see");
    await used(f, "pat", { turn: NOW + 20_000 });
    const first = await f.t.query(internal.mcpDoor.look, { workosUserId: CHILD });
    await health("off");
    const waiting = refusal(callTool(endpointOf(f.t), CHILD, first, TOOLS.find(({ name }) => name === "list_members")!, {}));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await waiting).toBe("A Parent has not given you Access to any Area yet");
    expect(await uses(f)).toMatchObject([{ memberId: f.ids.pat, calls: 0 }]);
  });

  it("shares the calls of a day too, whatever the Area", async () => {
    const f = await family();
    await used(f, "sam", { calls: MAX_CALLS - 1 });
    await use(f, CHILD, "get_program");
    for (const name of ["list_chores", "get_shopping_list", "who_am_i"]) expect(await refusal(use(f, CHILD, name))).toMatch(/^An Agent uses these tools at most 400 times on one day \(UTC\)\. Nothing was done\. .* Call no tool of this server before then: each answers the same$/);
    // The Agent of another Member goes on, and so do the pages.
    expect(await use(f, PARENT, "get_shopping_list")).toMatchObject({ toBuy: ["Plums"] });
    await f.as.sam.mutation(api.shopping.add, { name: "Milk" });
    vi.setSystemTime(NOW + 24 * 60 * 60_000);
    expect(await use(f, CHILD, "get_program")).toMatchObject({ following: true });
  });
});

describe("what the tools answer", () => {
  const legDay = { at: "2027-01-03T07:30:00+01:00", title: "Leg day", exercises: [{ exerciseId: SQUAT, sets: [{ reps: 5, weightKg: 60 }] }] };

  it("is the same as from the function that does it", async () => {
    const f = await family();
    const all = { workosUserId: CHILD };
    const having = (args: object) => ({ ...all, arguments: JSON.stringify(args) });
    for (let i = 0; i < 32; i++) await f.t.mutation(internal.mcpTraining.logWorkout, having({ ...legDay, at: new Date(Date.parse(legDay.at) + i * 60_000).toISOString(), title: `Day ${i}` }));
    expect(await use(f, CHILD, "who_am_i")).toEqual(await f.t.query(internal.mcp.whoAmI, all));
    expect(await use(f, CHILD, "list_members")).toEqual(await f.t.query(internal.mcp.members, all));
    expect(await use(f, CHILD, "points", { child: "Sam" })).toEqual(await f.t.query(internal.mcpChores.points, having({ child: "Sam" })));
    expect(await use(f, CHILD, "get_program", { member: "Sam" })).toEqual(await f.t.query(internal.mcpTraining.getProgram, having({ member: "Sam" })));
    expect(await use(f, CHILD, "find_exercises", { query: "squat" })).toEqual(await f.t.query(internal.mcpTraining.findExercises, having({ query: "squat" })));
    const first = await use(f, CHILD, "list_workouts");
    expect(first.workouts).toHaveLength(30);
    const rest = await use(f, CHILD, "list_workouts", { cursor: first.cursor });
    expect((rest.workouts as { title: string }[]).map(({ title }) => title)).toEqual(["Day 1", "Day 0"]);
  });

  it("is done and refused as before, and an argument that an older tool does not know is no matter", async () => {
    const f = await family();
    expect(await use(f, PARENT, "add_chore", { title: "Trash", points: 1, color: "red" })).toEqual({ status: "done" });
    const { chores } = (await use(f, CHILD, "list_chores")) as { chores: { choreId: string }[] };
    expect(await use(f, CHILD, "mark_chore_done", { choreId: chores[0].choreId })).toEqual({ status: "done" });
    expect(await use(f, CHILD, "log_workout", { ...legDay, mood: "fine" })).toEqual({ status: "done" });
    expect(await refusal(use(f, CHILD, "log_workout", { ...legDay, member: "Robin the Bold" }))).toBe("No Member is called Robin the Bold");
    expect(await use(f, CHILD, "add_reward", { title: "Movie night", points: 40 })).toMatchObject({ status: "proposed" });
    expect(await use(f, CHILD, "my_proposals")).toMatchObject({ proposals: [{ status: "Waiting for a Parent" }] });
  });

  it("counts a call that breaks with what it read, and lets the fault be seen", async () => {
    const f = await family();
    await f.t.run(async (ctx) => {
      const [enrollment] = await ctx.db.query("enrollments").collect();
      await ctx.db.patch("enrollments", enrollment._id, { lastKey: "no such key" });
    });
    const fault = await use(f, CHILD, "get_program").catch((err: unknown) => err);
    expect(String(fault)).toMatch(/^Error: The tool get_program broke: /);
    // A refusal is what an Agent reads, and this is none.
    expect(fault).not.toBeInstanceOf(ConvexError);
    expect(await uses(f)).toMatchObject([{ calls: 1, turn: 0 }]);
    expect(await bytes(f)).toBeLessThan(50_000);
  });
});

describe("an argument that no tool can use", () => {
  // The deepest one is more than JSON.stringify can take.
  it.each(NAMES)("counts for little at %s, however deep it is", async (name) => {
    const f = await family();
    const fields = Object.keys((TOOLS.find((one) => one.name === name)!.inputSchema?.properties ?? {}) as object);
    for (const depth of [100, 3_000, 30_000]) {
      const deep = JSON.parse(`${"[".repeat(depth)}${"]".repeat(depth)}`) as unknown;
      await use(f, CHILD, name, Object.fromEntries(fields.map((field) => [field, deep]))).catch(() => null);
    }
    expect((await uses(f)).map(({ turn }) => turn)).toEqual([0]);
    expect(await bytes(f)).toBeLessThan(3 * 20_000);
  });

  it("is looked into no deeper than the input schema goes", () => {
    const deep = JSON.parse(`{"steps":${"[".repeat(100_000)}${"]".repeat(100_000)}}`) as unknown;
    const { inputSchema } = TOOLS.find(({ name }) => name === "add_recipe")!;
    expect(hasUnknown(inputSchema, deep)).toBe(false);
    expect(hasUnknown(inputSchema, { ...(deep as object), link: "x" })).toBe(true);
  });
});

describe("the budget of a day", () => {
  it("is used up by one Area for all, and nobody at a page is held up", async () => {
    const f = await family();
    await trained(f, 100);
    let refused: unknown = "no refusal";
    for (let i = 0; refused === "no refusal" && i < 200; i++) {
      if (i % 20 === 0) vi.setSystemTime(NOW + i * 60_000);
      refused = await refusal(use(f, CHILD, "get_program"));
    }
    expect(refused).toMatch(NOT_TODAY);
    expect(await refusal(use(f, PARENT, "add_to_shopping_list", { items: [{ name: "Milk" }] }))).toMatch(NOT_TODAY);
    expect(await bytes(f)).toBeLessThan(MAX_BYTES_A_DAY + 300_000);
    expect(await f.as.sam.query(api.programs.get, { memberId: f.ids.sam })).toBeTruthy();
    await f.as.sam.mutation(api.shopping.add, { name: "Milk" });
  });

  it("leaves more than half for others on a day of somebody who trains with an Agent", async () => {
    const f = await family();
    await trained(f, 100);
    const program = { id: "stronglifts", workoutKey: "A" };
    const day: [string, Record<string, unknown>?][] = [
      ["who_am_i"], ["list_members"], ["get_program"], ["list_workouts"], ["find_exercises", { query: "squat" }], ["find_exercises", { query: "bench press" }],
      ["get_program"], ["log_workout", { at: "2027-01-04T11:00:00Z", title: "Workout A", exercises: [{ exerciseId: SQUAT, sets: reps(60) }], program }], ["get_program"], ["list_workouts", { member: "Sam" }],
      ["get_program"], ["list_chores"], ["list_rewards"], ["points", { child: "Sam" }], ["my_proposals"],
      ["get_program"], ["log_workout", { at: "2027-01-04T11:30:00Z", title: "Run", exercises: [{ exerciseId: SQUAT, sets: reps(20) }] }], ["list_workouts"], ["get_shopping_list"], ["add_to_shopping_list", { items: [{ name: "Milk" }] }],
      ["get_meal_plan", { from: "2027-01-04" }], ["find_recipes", { words: "rice" }], ["find_exercises", { query: "row" }], ["my_proposals"], ["list_chores"], ["points"], ["list_workouts"], ["who_am_i"], ["get_shopping_list"], ["list_members"],
    ];
    expect(day).toHaveLength(30);
    for (const [i, [name, args]] of day.entries()) {
      vi.setSystemTime(NOW + i * 120_000);
      await use(f, CHILD, name, args);
    }
    expect(await bytes(f)).toBeLessThan(MAX_BYTES_A_DAY / 2);
  });
});

describe("a Workout that somebody has logged Set by Set", () => {
  const program = { id: "stronglifts", workoutKey: "A" };
  it("fits into the day twice, however long the Program is followed", async () => {
    const f = await family();
    await trained(f, 100);
    await use(f, CHILD, "log_workout", { at: new Date(NOW + 60_000).toISOString(), title: "Today", exercises: [{ exerciseId: SQUAT, sets: reps(60).slice(0, 1) }], program });
    for (let sets = 2; sets <= 25; sets++) {
      vi.setSystemTime(NOW + sets * 120_000);
      const { workouts } = (await use(f, CHILD, "list_workouts", { member: "Sam" })) as { workouts: { workoutId: string; version: number; title: string }[] };
      const { workoutId, version } = workouts.find(({ title }) => title === "Today")!;
      expect(await use(f, CHILD, "change_workout", { workoutId, version, exercises: [{ exerciseId: SQUAT, sets: Array.from({ length: sets }, () => ({ reps: 5, weightKg: 60 })) }] })).toEqual({ status: "done" });
    }
    expect(await bytes(f)).toBeLessThan(MAX_BYTES_A_DAY / 2);
  });
});

describe("a Parent on the Access page", () => {
  it("sees whose Agent met a limit of a day, and on which day", async () => {
    const f = await family();
    const met = async () => await f.as.pat.query(api.access.limitsMet, {});
    expect(await met()).toEqual([]);
    await used(f, "sam", { calls: MAX_CALLS });
    await used(f, "pat", { bytes: MAX_BYTES_A_DAY / 2 });
    expect(await met()).toEqual([{ memberId: f.ids.sam, day: TODAY, from: 0 }]);
    // What all share is met by each that did something on that day.
    await used(f, "robin", { bytes: MAX_BYTES_A_DAY / 2 });
    await used(f, "alex", { bytes: MAX_BYTES_A_DAY / 2, day: TODAY - 1 });
    expect((await met()).map(({ memberId }) => memberId)).toEqual([f.ids.sam, f.ids.pat, f.ids.robin]);
    for (const who of ["sam", "stranger", "signedOut"] as const) expect(await refusal(f.as[who].query(api.access.limitsMet, {}))).not.toBe("no refusal");
  });

  it("sees it from the same moment on that an Agent is refused, also when a call broke off", async () => {
    const f = await family();
    const turns = [NOW + 10_000, NOW + 20_000];
    // Two calls broke off, and only with both of them is the day used up.
    await used(f, "sam", { bytes: MAX_BYTES_A_DAY - 2 * LOST_BYTES, turn: turns[1] });
    await used(f, "pat", { turn: turns[0] });
    // One of the day before counts for nothing.
    await used(f, "alex", { bytes: MAX_BYTES_A_DAY, day: TODAY - 1, turn: turns[0] });
    const met = await f.as.pat.query(api.access.limitsMet, {});
    expect(met.filter(({ day }) => day === TODAY)).toEqual([{ memberId: f.ids.sam, day: TODAY, from: turns[1] }, { memberId: f.ids.pat, day: TODAY, from: turns[1] }]);
    const rows = await uses(f);
    for (const now of [NOW, turns[0], turns[1] - 1]) expect([now, refusalOf(rows, f.ids.robin, now)]).toEqual([now, null]);
    expect(refusalOf(rows, f.ids.robin, turns[1])).toMatch(NOT_TODAY);
    vi.setSystemTime(turns[1]);
    expect(await refusal(use(f, CHILD, "list_chores"))).toMatch(NOT_TODAY);
    // That refusal wrote nothing, so the page still has it from the turn alone.
    expect(await uses(f)).toEqual(rows);
  });

  it("sees nothing while a call runs that ends well", async () => {
    const f = await family();
    await used(f, "sam", { bytes: MAX_BYTES_A_DAY - LOST_BYTES - 1, turn: NOW + 10_000 });
    expect(await f.as.pat.query(api.access.limitsMet, {})).toEqual([]);
  });
});
