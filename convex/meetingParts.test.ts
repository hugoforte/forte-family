// The Standing Items of the Family Meeting: every public function of theirs, called by every
// kind of caller, with a look at the whole answer. A Parent's phone lies on the table too, so
// the answer to a Parent is the one that each Child gets. All that is said here is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS, type AccessLevel, type Area } from "./lib/accessRules";
import { END, IMPROVE, LOOK_BACK, PARTS, WEEK, type Part } from "./lib/familyMeetingRules";
import { MOST_COUNTED, NO_SUCH_PART, ONLY_A_PARENT_CHOOSES, readChores, readComing, readLate, readMeals, readParts, readShopping, setPart } from "./lib/meetingParts";
import { NO_AGENT, NO_SUCH_AGENDA_ITEM } from "./lib/meetings";
import { DAYS_AHEAD, MOST_COMING, MOST_LATE } from "./lib/taskAccess";
import { add, all, change, everybody, newest, NOBODY, NOW, PEOPLE, put, putProject, read, refusal, TODAY, type As, type Family, type Person } from "./test.tasks";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const HERE = { day: TODAY, timeZone: "UTC" };

const setLevel = async (f: Family, who: "sam" | "robin", area: Area, level: AccessLevel) => await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids[who] }, area, level });
const chore = async (f: Family, who: "sam" | "robin", status: "open" | "done" | "confirmed") =>
  await f.t.run(async (ctx) => await ctx.db.insert("chores", { title: "Chore-word", points: 77, assigneeId: f.ids[who], doneById: f.ids[who], repeats: "never", timeZone: "UTC", status, version: 1 }));
const purchase = async (f: Family, who: "sam" | "robin", status: "waiting" | "given" | "refunded") =>
  await f.t.run(async (ctx) => {
    const rewardId = await ctx.db.insert("rewards", { title: "Reward-word", points: 88, version: 1 });
    return await ctx.db.insert("purchases", { memberId: f.ids[who], rewardId, title: "Reward-word", points: 88, status });
  });
const item = async (f: Family, name: string, status: "open" | "got" | "away" = "open") =>
  await f.t.run(async (ctx) => await ctx.db.insert("shoppingItems", { name, words: name.toLowerCase(), status, listedAt: NOW, timesBought: 0, addedBy: f.ids.sam, version: 1 }));

const everyones = (f: Family) => ({ ownerId: f.ids.pat, shownTo: "everyone" });

// Something in each part, and beside it all that not everyone may see.
async function family(): Promise<Family> {
  const f = await everybody();
  await put(f, "late", { ...everyones(f), assigneeId: f.ids.robin, dueDay: TODAY - 3 });
  await put(f, "coming", { ...everyones(f), assigneeId: f.ids.sam, dueDay: TODAY + 2 });
  const shown = await putProject(f, "shown", { ownerId: f.ids.sam, shownTo: "everyone" });
  await put(f, "late-in-project", { ownerId: f.ids.pat, projectId: shown, dueDay: TODAY - 1 });
  await put(f, "coming-in-project", { ownerId: f.ids.pat, projectId: shown, dueDay: TODAY });
  for (const [when, dueDay] of [["late", TODAY - 2], ["coming", TODAY + 1]] as const) {
    for (const who of ["pat", "sam", "robin"] as const) for (const to of ["owner", "parents", "later-word"]) await put(f, `hidden-${when}-${who}-${to}`, { ownerId: f.ids[who], shownTo: to, assigneeId: f.ids[who], dueDay });
    // Also in a Child's own Project, which that Child sees and a sibling does not.
    for (const whose of ["pat", "sam", "robin"] as const)
      for (const to of ["owner", "parents"]) await put(f, `hidden-${when}-in-${whose}-${to}`, { ownerId: f.ids.pat, projectId: await putProject(f, `hidden-${whose}-${to}`, { ownerId: f.ids[whose], shownTo: to }), dueDay });
    // One that is given to somebody who left, one that is done, and one in a finished Project.
    await put(f, `hidden-${when}-of-kim`, { ...everyones(f), assigneeId: f.ids.kim, dueDay });
    await put(f, `hidden-${when}-done`, { ...everyones(f), status: "done", doneAt: NOW, dueDay });
    await put(f, `hidden-${when}-finished`, { ownerId: f.ids.pat, projectId: await putProject(f, "hidden-finished", { ownerId: f.ids.pat, shownTo: "everyone", status: "finished", finishedAt: NOW }), dueDay });
  }
  await put(f, "hidden-no-day", everyones(f));
  await chore(f, "sam", "done");
  await chore(f, "robin", "open");
  await purchase(f, "robin", "waiting");
  await item(f, "Item-word");
  await item(f, "Got-word", "got");
  // What a Meal says of people is on the page of the Meal Plan, and not here.
  const people = { eaters: [f.ids.robin], servings: 77, wishedBy: [f.ids.sam], plannedBy: f.ids.pat, byAgent: true };
  await meal(f, { day: TODAY, words: "Stew", ...people });
  await meal(f, { day: TODAY + 2, slot: "lunch", kind: "recipe", words: undefined, recipeId: await recipe(f, "Tacos"), ...people });
  await meal(f, { day: TODAY - 1, words: "hidden-over" });
  await meal(f, { day: TODAY + 8, words: "hidden-later" });
  await wish(f, "sam", "Pizza");
  await wish(f, "robin", "pizza");
  await wish(f, "robin", "Leek pie");
  return f;
}
const meal = async (f: Family, over: Partial<Doc<"meals">>) => await f.t.run(async (ctx) => await ctx.db.insert("meals", { day: TODAY, slot: "dinner", kind: "words", words: "Rice", version: 1, ...over }));
const wish = async (f: Family, who: Person, words: string) => await f.t.run(async (ctx) => await ctx.db.insert("mealWishes", { memberId: f.ids[who], kind: "words", words }));
const recipe = async (f: Family, name: string) => await f.t.run(async (ctx) => await ctx.db.insert("recipes", { name, words: name.toLowerCase(), finds: "", version: 1 }));

const everything = async (f: Family) =>
  JSON.stringify(await f.t.run(async (ctx) => [await ctx.db.query("meetingParts").collect(), await ctx.db.query("tasks").collect(), await ctx.db.query("chores").collect(), await ctx.db.query("purchases").collect(), await ctx.db.query("shoppingItems").collect(), await ctx.db.query("activity").collect()]));

type Shown = { tasks: { title: string }[]; more: boolean } | null;
const titles = (answer: Shown) => answer && { titles: answer.tasks.map(({ title }) => title.replace("Title-of-", "")), more: answer.more };
const late = async (f: Family, who: Person = "robin", at = HERE) => titles(await f.as[who].query(api.meetingParts.late, at));
const coming = async (f: Family, who: Person = "robin", at = HERE) => titles(await f.as[who].query(api.meetingParts.coming, at));
const turn = async (f: Family, part: Part, isOn: boolean, who: Person = "pat") => await f.as[who].mutation(api.meetingParts.change, { part, isOn });

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

// --- Every function, for every caller. ------------------------------------------------------

type Call = { call: (as: As) => Promise<unknown>; core: (ctx: MutationCtx, caller: Caller) => Promise<unknown>; area?: Area; isForParents?: true };
const CALLS: Record<string, Call> = {
  coming: { call: (as) => as.query(api.meetingParts.coming, HERE), core: (ctx, caller) => readComing(ctx, caller, HERE), area: "tasks" },
  late: { call: (as) => as.query(api.meetingParts.late, HERE), core: (ctx, caller) => readLate(ctx, caller, HERE), area: "tasks" },
  chores: { call: (as) => as.query(api.meetingParts.chores, {}), core: readChores, area: "choresAndRewards" },
  meals: { call: (as) => as.query(api.meetingParts.meals, { day: TODAY }), core: (ctx, caller) => readMeals(ctx, caller, HERE), area: "food" },
  shopping: { call: (as) => as.query(api.meetingParts.shopping, {}), core: readShopping, area: "food" },
  settings: { call: (as) => as.query(api.meetingParts.settings, {}), core: readParts, isForParents: true },
  change: { call: (as) => as.mutation(api.meetingParts.change, { part: "late", isOn: false }), core: (ctx, caller) => setPart(ctx, caller, { part: "late", isOn: false }), isForParents: true },
};
const EXPECTED: Record<string, unknown> = {
  coming: {
    tasks: [
      { id: expect.any(String), title: "Title-of-coming-in-project", dueDay: TODAY },
      { id: expect.any(String), title: "Title-of-coming", dueDay: TODAY + 2 },
    ],
    more: false,
  },
  late: {
    tasks: [
      { id: expect.any(String), title: "Title-of-late-in-project", dueDay: TODAY - 1 },
      { id: expect.any(String), title: "Title-of-late", dueDay: TODAY - 3 },
    ],
    more: false,
  },
  chores: { toConfirm: true, toGive: true },
  meals: {
    meals: [
      { _id: expect.any(String), version: 1, day: TODAY, slot: "dinner", name: "Stew", hasRecipe: false },
      { _id: expect.any(String), version: 1, day: TODAY + 2, slot: "lunch", name: "Tacos", hasRecipe: true },
    ],
    wishes: ["Leek pie", "Pizza"],
    moreWishes: false,
    last: TODAY + 7,
  },
  shopping: { count: 1, more: false },
  settings: { off: [] },
  change: { status: "applied" },
};
// With what one alone may do with a Meal: that is their Access to Food, and nothing of the
// Family's.
const expected = (name: string, who: Person, food: AccessLevel = "act") => {
  const isParent = who === "pat" || who === "alex";
  if (name !== "meals") return EXPECTED[name];
  return { ...(EXPECTED.meals as object), plan: food === "see" ? "refuse" : isParent ? "allow" : "propose", mayList: food === "act" };
};

describe("every function of the Standing Items", () => {
  const modules = import.meta.glob<Record<string, unknown>>("./meetingParts.ts", { eager: true });
  type Registered = { isPublic?: boolean; isInternal?: boolean };
  const functions = Object.entries(modules["./meetingParts.ts"]).filter(([, f]) => (f as Registered).isPublic || (f as Registered).isInternal) as [string, Registered][];

  it("is in the table above, and is public", () => {
    expect(functions.map(([name]) => name).sort()).toEqual(Object.keys(CALLS).sort());
    expect(functions.filter(([, f]) => !f.isPublic)).toEqual([]);
    expect(Object.keys(CALLS)).toEqual(expect.arrayContaining([...PARTS]));
  });

  for (const [name, { call, core, area, isForParents }] of Object.entries(CALLS)) {
    it(`${name}: is the same for a Parent and for each Child, with no name in it and nothing hidden`, async () => {
      for (const who of PEOPLE) {
        const f = await family();
        const isChild = who === "sam" || who === "robin";
        if (isForParents && isChild) {
          const before = await everything(f);
          expect([who, await refusal(call(f.as[who]))]).toEqual([who, ONLY_A_PARENT_CHOOSES]);
          expect(await everything(f)).toBe(before);
          continue;
        }
        const answer = await call(f.as[who]);
        expect([who, answer]).toEqual([who, expected(name, who)]);
        const all = JSON.stringify(answer);
        expect(all).not.toMatch(/Pat|Alex|Sam|Robin|-word|hidden|_creationTime|owner|assignee|77|88/);
        for (const [person, id] of Object.entries(f.ids)) expect([person, all.includes(id)]).toEqual([person, false]);
      }
    });

    it(`${name}: is for a Child what their Access is, to Meetings and to the Area of it`, async () => {
      for (const level of ACCESS_LEVELS) {
        const f = await family();
        await setLevel(f, "sam", "meetings", level);
        const before = await everything(f);
        if (level === "off") expect(await refusal(call(f.as.sam))).toBe("No Access to Meetings");
        else if (isForParents) expect(await refusal(call(f.as.sam))).toBe(ONLY_A_PARENT_CHOOSES);
        else expect([level, await call(f.as.sam)]).toEqual([level, expected(name, "sam")]);
        expect(await everything(f)).toBe(before);
      }
      for (const level of area ? ACCESS_LEVELS : []) {
        const f = await family();
        await setLevel(f, "sam", area!, level);
        expect([level, await call(f.as.sam)]).toEqual([level, level === "off" ? null : expected(name, "sam", level)]);
        expect(await call(f.as.robin)).toEqual(expected(name, "robin"));
      }
    });

    it(`${name}: is nothing for a removed Member, a stranger, someone signed out, or an Agent at any Access`, async () => {
      const f = await family();
      for (const who of NOBODY) expect([who, await refusal(call(f.as[who]))]).toEqual([who, "Not signed in, or not a Member of this Family"]);
      for (const kind of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
        const memberId = kind === "parentsAgent" ? f.ids.pat : f.ids.sam;
        for (const level of ACCESS_LEVELS) {
          for (const of of ["meetings", ...(area ? [area] : [])] as Area[]) await f.as.pat.mutation(api.access.set, { subject: kind === "familyAgent" ? { kind } : { kind: "agent", memberId }, area: of, level });
          const run = f.t.run(async (ctx) => await core(ctx, kind === "familyAgent" ? { kind } : { kind: "agent", member: (await ctx.db.get("members", memberId))! }));
          expect([kind, level, await refusal(run)]).toEqual([kind, level, NO_AGENT]);
        }
      }
      expect(await f.t.run(async (ctx) => await ctx.db.query("meetingParts").collect())).toEqual([]);
    });
  }
});

// --- What each part shows. --------------------------------------------------------------------

describe("Tasks from before that are still open", () => {
  it("are the newest first, and none of today", async () => {
    const f = await everybody();
    for (const days of [40, 1, 9, 2, 0]) await put(f, `${days}-days`, { ...everyones(f), dueDay: TODAY - days });
    expect(await late(f)).toEqual({ titles: ["1-days", "2-days", "9-days", "40-days"], more: false });
  });

  it("are not there when their words name a Member, however it is written, and nothing says so", async () => {
    const f = await everybody();
    for (const title of ["Sam: clean the room", "Clean robin's room", "Pats list", "Ask ALEX"]) await put(f, title, { ...everyones(f), title, dueDay: TODAY - 1 });
    for (const who of PEOPLE) expect(await late(f, who)).toBeNull();
    await put(f, "Clean the room", { ...everyones(f), title: "Clean the room", dueDay: TODAY - 1 });
    expect(await late(f)).toEqual({ titles: ["Clean the room"], more: false });
    // Beside a day that is still to come a name blames nobody.
    await put(f, "Sam's party", { ...everyones(f), title: "Sam's party", dueDay: TODAY });
    expect(await coming(f)).toEqual({ titles: ["Sam's party"], more: false });
  });

  it("are not named among those of today either, when their time may be over by now", async () => {
    const f = await everybody();
    const at = (dueDay: number, title: string) => put(f, title, { ...everyones(f), title, dueDay, dueMinutes: 8 * 60, timeZone: "UTC" });
    await at(TODAY, "Sam hands in the form");
    for (const who of PEOPLE) expect(await coming(f, who)).toBeNull();
    await at(TODAY, "Hand in the form");
    await at(TODAY + 1, "Sam packs the bag");
    expect(await coming(f)).toEqual({ titles: ["Hand in the form", "Sam packs the bag"], more: false });
    // Tomorrow by its own clock is today by that of the phone.
    await put(f, "Robin calls", { ...everyones(f), title: "Robin calls", dueDay: TODAY + 1, dueMinutes: 60, timeZone: "Asia/Tokyo" });
    expect((await coming(f))?.titles).not.toContain("Robin calls");
  });

  it(`are at most ${MOST_LATE}, and the answer says that there are more, not how many`, async () => {
    const f = await everybody();
    for (let i = 0; i < MOST_LATE; i++) await put(f, `${i}`, { ...everyones(f), dueDay: TODAY - 1 - i });
    expect(await late(f)).toEqual({ titles: Array.from({ length: MOST_LATE }, (_, i) => `${i}`), more: false });
    await put(f, "older", { ...everyones(f), dueDay: TODAY - 99 });
    expect(await late(f)).toEqual({ titles: Array.from({ length: MOST_LATE }, (_, i) => `${i}`), more: true });
  });

  it("change as somebody helps with them", async () => {
    const f = await everybody();
    const id = await put(f, "one", { ...everyones(f), dueDay: TODAY - 1 });
    await f.t.run(async (ctx) => await ctx.db.patch("tasks", id, { dueDay: TODAY + 1, sortAt: (TODAY + 1) * 1440 + 1439 }));
    expect([await late(f), await coming(f)]).toEqual([null, { titles: ["one"], more: false }]);
  });
});

// Each part, for all four: who sees more of a Task elsewhere sees no more of it here.
describe("what a Task is carried by", () => {
  const WEEKLY = { every: "week", from: "due", timeZone: "UTC" } as const;
  const table = async (f: Family) => {
    const answers = await Promise.all(PEOPLE.map(async (who) => JSON.stringify([await late(f, who), await coming(f, who)])));
    expect(new Set(answers).size).toBe(1);
    return (JSON.parse(answers[0]) as ({ titles: string[] } | null)[]).map((part) => part?.titles ?? []);
  };
  const project = async (f: Family, who: Person, shownTo: string) => await putProject(f, `of-${who}-${shownTo}`, { ownerId: f.ids[who], shownTo });
  const move = async (f: Family, task: string, who: Person, shownTo: "owner" | "parents" | "everyone") => await change(f, "pat", task, { projectId: await project(f, who, shownTo), shownTo, isTold: true });

  it("a Project: one that is not for everyone takes it from the table, also a Child's own", async () => {
    for (const who of ["pat", "sam"] as const)
      for (const shownTo of ["owner", "parents"] as const) {
        const f = await everybody();
        const task = await add(f, "pat", { title: "Buy milk", dueDay: TODAY - 1 });
        expect(await table(f)).toEqual([["Buy milk"], []]);
        await move(f, task, who, shownTo);
        expect([who, shownTo, await table(f)]).toEqual([who, shownTo, [[], []]]);
        await move(f, task, who, "everyone");
        expect(await table(f)).toEqual([["Buy milk"], []]);
      }
  });

  it("a Parents' Meeting: neither the Task nor the next one of it comes to the table, also from a Child's own Project", async () => {
    const f = await everybody();
    await f.as.pat.mutation(api.parentsMeeting.start, {});
    const { id: meeting } = (await f.as.pat.query(api.parentsMeeting.now, {}))!;
    await f.as.pat.mutation(api.parentsMeeting.addLine, { meeting, place: IMPROVE, key: "line-key-1", kind: "decision", text: "x" });
    const { task } = (await f.as.pat.mutation(api.parentsMeeting.makeTask, { meeting, line: "line-key-1", title: "Ask the teacher", dueDay: TODAY })) as { task: string };
    await change(f, "pat", task, { repeats: WEEKLY });
    expect(await table(f)).toEqual([[], []]);
    await move(f, task, "sam", "owner");
    expect((await read(f, task, "sam")).title).toBe("Ask the teacher");
    expect(await table(f)).toEqual([[], []]);
    await f.as.pat.mutation(api.tasks.tick, { taskId: task, done: true });
    expect((await all(f.t)).map(({ status, dueDay }) => [status, dueDay])).toEqual([["done", TODAY], ["open", TODAY + 7]]);
    expect(await table(f)).toEqual([[], []]);
    // It comes once a Parent who was told where it came from shows it to everyone.
    await move(f, (await newest(f.t))._id, "sam", "everyone");
    expect(await table(f)).toEqual([[], ["Ask the teacher"]]);
  });

  it("a repeat: the next one is there as the one before it was", async () => {
    const f = await everybody();
    for (const [title, shownTo] of [["Water the plants", "everyone"], ["Pay the bill", "parents"]] as const) {
      const task = await add(f, "pat", { title, shownTo, dueDay: TODAY - 1, repeats: WEEKLY });
      await f.as.pat.mutation(api.tasks.tick, { taskId: task, done: true });
    }
    expect((await all(f.t)).filter(({ status }) => status === "open")).toHaveLength(2);
    expect(await table(f)).toEqual([[], ["Water the plants"]]);
  });

  it("a Project Template: what it keeps is no Task, and a Project from it is shown as that Project is", async () => {
    const f = await everybody();
    const from = await project(f, "pat", "everyone");
    await put(f, "one", { ownerId: f.ids.pat, projectId: from, dueDay: TODAY });
    const before = await table(f);
    expect(before).toEqual([[], ["one"]]);
    expect(await f.as.pat.mutation(api.projectTemplates.save, { projectId: from, key: "key-save-1", name: "Trip", shownTo: "everyone", withDone: false, timeZone: "UTC" })).toEqual({ status: "applied" });
    expect(await table(f)).toEqual(before);
    const [template] = await f.t.run(async (ctx) => await ctx.db.query("projectTemplates").collect());
    expect(await f.as.pat.mutation(api.projectTemplates.start, { templateId: template._id, version: 1, key: "key-start-1", name: "Trip", color: "teal", shownTo: "parents" })).toEqual({ status: "applied" });
    const copy = await newest(f.t);
    await f.t.run(async (ctx) => await ctx.db.patch("tasks", copy._id, { dueDay: TODAY, sortAt: TODAY * 1440 + 1439 }));
    expect(copy.projectId).not.toBe(from);
    expect(await table(f)).toEqual(before);
  });

  it("a Chore: the Task that became one is done, and the Chore is not named", async () => {
    const f = await everybody();
    const task = await add(f, "pat", { title: "Take out the bins", assigneeId: f.ids.sam, dueDay: TODAY - 1 });
    await f.as.pat.mutation(api.tasks.makeChore, { taskId: task, version: 1, shownTo: "everyone", title: "Take out the bins", points: 5, timeZone: "UTC" });
    expect(await table(f)).toEqual([[], []]);
    const [made] = await f.t.run(async (ctx) => await ctx.db.query("chores").collect());
    await f.t.run(async (ctx) => await ctx.db.patch("chores", made._id, { status: "done" }));
    for (const who of PEOPLE) expect(await f.as[who].query(api.meetingParts.chores, {})).toEqual({ toConfirm: true, toGive: false });
  });
});

describe("Tasks of the next 7 days", () => {
  it("are those from today to the same day of next week, the soonest first", async () => {
    const f = await everybody();
    for (const days of [DAYS_AHEAD + 1, DAYS_AHEAD, 0, 3, -1]) await put(f, `${days}-days`, { ...everyones(f), dueDay: TODAY + days });
    expect(await coming(f)).toEqual({ titles: ["0-days", "3-days", "7-days"], more: false });
  });

  it(`are at most ${MOST_COMING}, those of every Project among them`, async () => {
    const f = await everybody();
    const projectId = await putProject(f, "shown", { ownerId: f.ids.pat, shownTo: "everyone" });
    for (let i = 0; i <= MOST_COMING; i++) await put(f, `${i}`, { ...(i % 2 ? { ownerId: f.ids.pat, projectId } : everyones(f)), dueDay: TODAY, dueMinutes: 60 * i, timeZone: "UTC" });
    expect(await coming(f)).toEqual({ titles: Array.from({ length: MOST_COMING }, (_, i) => `${i}`), more: true });
  });
});

// The phone says which day it is, and a time is a moment that its clock can show on another day.
describe("the day of a Task", () => {
  it("is that of the phone on the table", async () => {
    const f = await everybody();
    await put(f, "ny-23", { ...everyones(f), dueDay: TODAY - 1, dueMinutes: 23 * 60, timeZone: "America/New_York" });
    await put(f, "tokyo-1", { ...everyones(f), dueDay: TODAY, dueMinutes: 60, timeZone: "Asia/Tokyo" });
    await put(f, "day-alone", { ...everyones(f), dueDay: TODAY - 1 });
    const inStockholm = { day: TODAY, timeZone: "Europe/Stockholm" };
    expect(await late(f, "robin", inStockholm)).toEqual({ titles: ["tokyo-1", "day-alone"], more: false });
    expect(await coming(f, "robin", inStockholm)).toEqual({ titles: ["ny-23"], more: false });
    const inNewYork = { day: TODAY, timeZone: "America/New_York" };
    expect(await late(f, "robin", inNewYork)).toEqual({ titles: ["tokyo-1", "day-alone", "ny-23"], more: false });
    // At the far end of the week too.
    await put(f, "ny-last", { ...everyones(f), dueDay: TODAY + 7, dueMinutes: 23 * 60, timeZone: "America/New_York" });
    expect((await coming(f, "robin", inStockholm))?.titles).toEqual(["ny-23"]);
    expect((await coming(f, "robin", inNewYork))?.titles).toEqual(["ny-last"]);
  });

  it("is that which it says when nobody knows its time zone, and holds up no other", async () => {
    const f = await everybody();
    await put(f, "mars", { ...everyones(f), dueDay: TODAY, dueMinutes: 60, timeZone: "Mars/Olympus" });
    await put(f, "other", { ...everyones(f), dueDay: TODAY });
    expect(await coming(f)).toEqual({ titles: ["mars", "other"], more: false });
  });

  it("is asked with a day and a time zone, or not at all", async () => {
    const f = await everybody();
    expect(await refusal(f.as.sam.query(api.meetingParts.late, { day: 1.5, timeZone: "UTC" }))).toBe("day must be a whole number");
    expect(await refusal(f.as.sam.query(api.meetingParts.coming, { day: TODAY, timeZone: "Mars/Olympus" }))).toBe("That is not a time zone");
  });
});

describe("Chores and Rewards", () => {
  it("say that something waits for a Parent, the same for one as for three", async () => {
    const f = await everybody();
    const ask = async () => await f.as.robin.query(api.meetingParts.chores, {});
    await chore(f, "sam", "open");
    await chore(f, "sam", "confirmed");
    await purchase(f, "sam", "given");
    await purchase(f, "sam", "refunded");
    expect(await ask()).toBeNull();
    await chore(f, "sam", "done");
    const one = await ask();
    expect(one).toEqual({ toConfirm: true, toGive: false });
    for (const who of ["sam", "robin"] as const) await chore(f, who, "done");
    expect(await ask()).toEqual(one);
    await purchase(f, "robin", "waiting");
    expect(await ask()).toEqual({ toConfirm: true, toGive: true });
  });
});

describe("what we eat", () => {
  const ask = async (f: Family, who: Person = "robin", day = TODAY) => await f.as[who].query(api.meetingParts.meals, { day });
  const names = async (f: Family, day = TODAY) => (await ask(f, "robin", day))?.meals.map((one) => `${one.day - TODAY} ${one.slot} ${one.name}`);

  it("has the same days as the Tasks that are coming, by the number of the day alone", async () => {
    const f = await everybody();
    for (let day = -1; day <= DAYS_AHEAD + 1; day++) await meal(f, { day: TODAY + day, words: `Meal ${day}` });
    expect(await names(f)).toEqual(Array.from({ length: DAYS_AHEAD + 1 }, (_, day) => `${day} dinner Meal ${day}`));
    // A dinner on Friday is on Friday, wherever the phone is and over the new year.
    expect((await names(f, TODAY - 1))?.[0]).toBe("-1 dinner Meal -1");
    expect(await refusal(ask(f, "pat", 1.5))).toBe("A plan starts on a day, by its number");
  });

  it("is not there for a Family that does not use the Meal Plan, and is there to fill for one that does", async () => {
    const f = await everybody();
    for (const who of PEOPLE) expect(await ask(f, who)).toBeNull();
    // From before the last two weeks: the Family stopped using it.
    await meal(f, { day: TODAY - 15 });
    expect(await ask(f)).toBeNull();
    await meal(f, { day: TODAY - 14 });
    expect(await ask(f)).toMatchObject({ meals: [], wishes: [] });
    const wishing = await everybody();
    await wish(wishing, "sam", "Pizza");
    expect(await ask(wishing)).toMatchObject({ meals: [], wishes: ["Pizza"] });
  });

  it("has some of the Wishes of each, and says nothing of whose they are or how many wish for the same", async () => {
    const f = await everybody();
    // Sam wished first, and most.
    for (const words of ["Waffles", "Ice cream", "Noodles", "Crepes", "Donuts", "Nachos"]) await wish(f, "sam", words);
    await wish(f, "robin", "WAFFLES");
    await wish(f, "robin", "Beans");
    expect(await ask(f)).toMatchObject({ wishes: ["Beans", "Crepes", "Ice cream", "Noodles", "Waffles"], moreWishes: true });
    // Of whoever wished, no other answer than of one who did not.
    for (const who of PEOPLE) expect((await ask(f, who))!.wishes).toEqual((await ask(f))!.wishes);
  });

  it("has a Wish no more once it is on the plan, and again when that Meal goes", async () => {
    const f = await everybody();
    await wish(f, "sam", "Pizza");
    const { meal: planned } = (await f.as.pat.mutation(api.meals.plan, { day: TODAY + 1, slot: "dinner", food: { kind: "words", words: "pizza" } })) as { meal: { mealId: string; version: number } };
    expect(await ask(f)).toMatchObject({ meals: [{ name: "pizza" }], wishes: [] });
    await f.as.pat.mutation(api.meals.takeOff, planned);
    expect(await ask(f)).toMatchObject({ meals: [], wishes: ["pizza"] });
  });

  it("does not show what a Child asks for until a Parent says yes, on any phone", async () => {
    const f = await everybody();
    await meal(f, { day: TODAY });
    const before = JSON.stringify(await ask(f, "sam"));
    expect(await f.as.sam.mutation(api.meals.plan, { day: TODAY + 1, slot: "dinner", food: { kind: "words", words: "Pizza" } })).toEqual({ status: "proposed" });
    for (const who of ["sam", "robin"] as const) expect(JSON.stringify(await ask(f, who))).toBe(before);
    expect(await ask(f, "pat")).toMatchObject({ meals: [{ name: "Rice" }] });
    await f.as.alex.mutation(api.proposals.decide, { proposalId: (await f.as.alex.query(api.proposals.pending, {})).entries[0]._id, approve: true });
    expect(await names(f)).toEqual(["0 dinner Rice", "1 dinner Pizza"]);
  });
});

describe("the Shopping List", () => {
  it(`says how many things are on it, up to ${MOST_COUNTED}, and none of what`, async () => {
    const f = await everybody();
    const ask = async () => await f.as.robin.query(api.meetingParts.shopping, {});
    await item(f, "Milk", "got");
    await item(f, "Tea", "away");
    expect(await ask()).toBeNull();
    for (let i = 0; i < MOST_COUNTED; i++) await item(f, `Item ${i}`);
    expect(await ask()).toEqual({ count: MOST_COUNTED, more: false });
    for (let i = 0; i < 3; i++) await item(f, `More ${i}`);
    expect(await ask()).toEqual({ count: MOST_COUNTED, more: true });
  });
});

describe("a Parent", () => {
  const AREAS = Object.entries(CALLS).filter(([, { area }]) => area);

  it("turns each part off and on by itself, for everyone", async () => {
    for (const part of PARTS) {
      const f = await family();
      expect(await turn(f, part, false)).toEqual({ status: "applied" });
      expect(await f.as.alex.query(api.meetingParts.settings, {})).toEqual({ off: [part] });
      for (const who of PEOPLE) for (const [name, { call }] of AREAS) expect([who, name, await call(f.as[who])]).toEqual([who, name, name === part ? null : expected(name, who)]);
      await turn(f, part, true, "alex");
      expect(await f.as.pat.query(api.meetingParts.settings, {})).toEqual({ off: [] });
      expect(await CALLS[part].call(f.as.robin)).toEqual(expected(part, "robin"));
    }
  });

  it("changes nothing for whoever has no Access: that a part is off is no answer for them", async () => {
    const f = await family();
    await setLevel(f, "sam", "meetings", "off");
    for (const part of PARTS) {
      await turn(f, part, false);
      expect([part, await refusal(CALLS[part].call(f.as.sam))]).toEqual([part, "No Access to Meetings"]);
      const agent = f.t.run(async (ctx) => await CALLS[part].core(ctx, { kind: "familyAgent" }));
      expect([part, await refusal(agent)]).toEqual([part, NO_AGENT]);
    }
  });

  it("does not undo what the other Parent does in the same second, and twice is once", async () => {
    const f = await family();
    await Promise.all([turn(f, "late", false), turn(f, "shopping", false, "alex"), turn(f, "late", false, "alex")]);
    expect(await f.as.pat.query(api.meetingParts.settings, {})).toEqual({ off: ["late", "shopping"] });
    expect(await f.t.run(async (ctx) => (await ctx.db.query("meetingParts").collect()).map(({ off }) => [...off].sort()))).toEqual([["late", "shopping"]]);
  });

  it("cannot turn off what this version does not know, and keeps what a later one turned off", async () => {
    const f = await family();
    expect(await refusal(f.as.pat.mutation(api.meetingParts.change, { part: "photos", isOn: false }))).toBe(NO_SUCH_PART);
    await f.t.run(async (ctx) => void (await ctx.db.insert("meetingParts", { off: ["photos", "late"] })));
    expect(await f.as.pat.query(api.meetingParts.settings, {})).toEqual({ off: ["late"] });
    await turn(f, "late", true);
    expect(await f.t.run(async (ctx) => (await ctx.db.query("meetingParts").collect()).map(({ off }) => off))).toEqual([["photos"]]);
  });

  it("who leaves changes nothing of it", async () => {
    const f = await family();
    await turn(f, "late", false, "alex");
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.alex });
    expect(await f.as.pat.query(api.meetingParts.settings, {})).toEqual({ off: ["late"] });
  });
});

// --- In the Meeting. ------------------------------------------------------------------------------

describe("the week ahead", () => {
  const begin = async (f: Family, week: typeof HERE | null = HERE, who: Person = "pat") => {
    await f.as[who].mutation(api.familyMeeting.start, week ? { week } : {});
    return (await f.as[who].query(api.familyMeeting.now, {}))!;
  };
  const agendaItem = async (f: Family) => await f.t.run(async (ctx) => await ctx.db.insert("agendaItems", { key: "a", text: "x", shownTo: "everyone", status: "open", version: 1 }));

  it("is where a Meeting begins when nothing else is on the agenda", async () => {
    expect((await begin(await family())).at).toBe(WEEK);
    // Nothing is in it, or a page from before it starts the Meeting.
    expect((await begin(await everybody())).at).toBe(IMPROVE);
    expect((await begin(await family(), null)).at).toBe(IMPROVE);
    const brought = await family();
    await agendaItem(brought);
    expect((await begin(brought)).at).toBe("a");
  });

  it("is where it begins for one part alone, and not for what whoever starts it has no Access to", async () => {
    const alone: Record<Part, (f: Family) => Promise<unknown>> = {
      coming: (f) => put(f, "x", { ...everyones(f), dueDay: TODAY }),
      late: (f) => put(f, "x", { ...everyones(f), dueDay: TODAY - 1 }),
      chores: (f) => chore(f, "sam", "done"),
      meals: (f) => meal(f, { day: TODAY + 1 }),
      shopping: (f) => item(f, "Milk"),
    };
    for (const part of PARTS) {
      const [f, off, hidden] = [await everybody(), await everybody(), await everybody()];
      for (const one of [f, off, hidden]) await alone[part](one);
      expect([part, (await begin(f)).at]).toEqual([part, WEEK]);
      await turn(off, part, false);
      expect([part, (await begin(off)).at]).toEqual([part, IMPROVE]);
      await setLevel(hidden, "sam", CALLS[part].area!, "off");
      expect([part, (await begin(hidden, HERE, "sam")).at]).toEqual([part, IMPROVE]);
    }
  });

  it("holds up no Meeting when a part fails", async () => {
    const f = await family();
    expect((await begin(f, { day: TODAY, timeZone: "Mars/Olympus" })).at).toBe(IMPROVE);
  });

  it("comes after the look back, which begins the Meeting", async () => {
    const f = await family();
    const taskId = await put(f, "agreed", { ...everyones(f), dueDay: TODAY });
    await f.t.run(async (ctx) => {
      const meetingId = await ctx.db.insert("meetings", { kind: "family", startedAt: NOW - 7 * DAY, lastChangeAt: NOW - 7 * DAY, endedAt: NOW - 7 * DAY + MINUTE, current: END, step: 2 });
      await ctx.db.insert("meetingTasks", { meetingId, line: "line-1", place: IMPROVE, taskId });
    });
    expect((await begin(f)).at).toBe(LOOK_BACK);
  });

  it("is gone to by a page that says so, and passed by one from before it", async () => {
    const f = await family();
    await agendaItem(f);
    const { id, step } = await begin(f);
    await f.as.pat.mutation(api.familyMeeting.goOn, { meeting: id, step, isTalked: true });
    expect((await f.as.robin.query(api.familyMeeting.now, {}))?.at).toBe(IMPROVE);
    await f.as.pat.mutation(api.familyMeeting.goOn, { meeting: id, step: step + 1, isTalked: false, to: WEEK });
    expect((await f.as.robin.query(api.familyMeeting.now, {}))?.at).toBe(WEEK);
    await f.as.pat.mutation(api.familyMeeting.goOn, { meeting: id, step: step + 2, isTalked: true });
    expect((await f.as.robin.query(api.familyMeeting.now, {}))?.at).toBe(IMPROVE);
  });

  it("comes next for a page that says there is something in it, but after what somebody just added", async () => {
    const f = await family();
    await agendaItem(f);
    const { id, step } = await begin(f);
    const next = async (steps: number) => {
      await f.as.pat.mutation(api.familyMeeting.goOn, { meeting: id, step: step + steps, isTalked: true, hasWeek: true });
      return (await f.as.robin.query(api.familyMeeting.now, {}))?.at;
    };
    await f.t.run(async (ctx) => await ctx.db.insert("agendaItems", { key: "b", text: "y", shownTo: "everyone", status: "open", version: 1 }));
    expect([await next(0), await next(1), await next(2)]).toEqual(["b", WEEK, IMPROVE]);
  });

  it("comes after an Agenda Item that somebody took off, also when an earlier one waits for the next Meeting", async () => {
    const f = await family();
    await agendaItem(f);
    const { id, step } = await begin(f);
    await f.t.run(async (ctx) => await ctx.db.patch("meetings", ctx.db.normalizeId("meetings", id)!, { current: "b" }));
    await f.as.pat.mutation(api.familyMeeting.goOn, { meeting: id, step, isTalked: true, hasWeek: true });
    expect((await f.as.robin.query(api.familyMeeting.now, {}))?.at).toBe(WEEK);
  });

  it("is written under like any other place, and nothing of what it showed is kept", async () => {
    const f = await family();
    const { id } = await begin(f);
    await f.as.sam.mutation(api.familyMeeting.addLine, { meeting: id, place: WEEK, key: "line-key-1", kind: "minute", text: "We ask Grandma" });
    await f.as.sam.mutation(api.familyMeeting.makeTask, { meeting: id, line: "line-key-1", title: "Ask Grandma" });
    await f.as.pat.mutation(api.familyMeeting.end, { meeting: id });
    const record = await f.as.robin.query(api.familyMeeting.record, { meeting: id });
    expect(record.items).toEqual([]);
    expect(record.lines).toEqual([{ key: "line-key-1", kind: "minute", text: "We ask Grandma", place: WEEK }]);
    const kept = await f.t.run(async (ctx) => JSON.stringify([await ctx.db.query("meetings").collect(), await ctx.db.query("meetingItems").collect(), await ctx.db.query("meetingLines").collect(), await ctx.db.query("activity").collect()]));
    expect(kept).not.toMatch(/Title-of|-word/);
  });

  it("leaves nothing behind when it was only looked at", async () => {
    const f = await family();
    const { id } = await begin(f);
    expect(await f.as.pat.mutation(api.familyMeeting.end, { meeting: id })).toEqual({ status: "nothing" });
  });

  it("is no place of a Parents' Meeting", async () => {
    const f = await family();
    await f.as.pat.mutation(api.parentsMeeting.start, { week: HERE });
    const { id, step, at } = (await f.as.pat.query(api.parentsMeeting.now, {}))!;
    expect(at).toBe(IMPROVE);
    expect(await refusal(f.as.pat.mutation(api.parentsMeeting.goOn, { meeting: id, step, isTalked: false, to: WEEK }))).toBe(NO_SUCH_AGENDA_ITEM);
    expect(await refusal(f.as.pat.mutation(api.parentsMeeting.addLine, { meeting: id, place: WEEK, key: "line-key-1", kind: "minute", text: "x" }))).toBe(NO_SUCH_AGENDA_ITEM);
    await f.as.pat.mutation(api.parentsMeeting.lead, { meeting: id });
    await f.t.run(async (ctx) => await ctx.db.patch("meetings", ctx.db.normalizeId("meetings", id)!, { current: LOOK_BACK }));
    await f.as.pat.mutation(api.parentsMeeting.goOn, { meeting: id, step, isTalked: false, hasWeek: true });
    expect((await f.as.pat.query(api.parentsMeeting.now, {}))?.at).toBe(IMPROVE);
    // However one came to stand there.
    await f.t.run(async (ctx) => await ctx.db.patch("meetings", ctx.db.normalizeId("meetings", id)!, { current: WEEK }));
    expect((await f.as.pat.query(api.parentsMeeting.now, {}))?.at).toBeUndefined();
  });
});

// --- What it costs. ----------------------------------------------------------------------------------

describe("a part", () => {
  const callsOf = async (f: Family, ask: (ctx: QueryCtx, caller: Caller) => Promise<unknown>) =>
    await f.t.run(async (ctx) => {
      const seen: string[] = [];
      const db = new Proxy(ctx.db, {
        get: (target, name) => {
          const its = Reflect.get(target, name) as unknown;
          if (typeof its !== "function") return its;
          return (...args: unknown[]) => {
            if (name === "get" || name === "query") seen.push(args[0] as string);
            return its.apply(target, args) as unknown;
          };
        },
      });
      await ask({ ...ctx, db } as unknown as QueryCtx, { kind: "member", member: (await ctx.db.get("members", f.ids.pat))! });
      return seen;
    });

  it("looks at its own Area alone, so that nothing else sends it to the phones again", async () => {
    const f = await family();
    const tables = async (ask: (ctx: QueryCtx, caller: Caller) => Promise<unknown>) => [...new Set(await callsOf(f, ask))].sort();
    expect(await tables((ctx, caller) => readComing(ctx, caller, HERE))).toEqual(["meetingParts", "members", "projects", "tasks"]);
    expect(await tables((ctx, caller) => readLate(ctx, caller, HERE))).toEqual(["meetingParts", "members", "projects", "tasks"]);
    expect(await tables(readChores)).toEqual(["chores", "meetingParts", "purchases"]);
    expect(await tables((ctx, caller) => readMeals(ctx, caller, HERE))).toEqual(["mealWishes", "meals", "meetingParts", "recipes"]);
    expect(await tables(readShopping)).toEqual(["meetingParts", "shoppingItems"]);
  });

  it("reads no more when there are many", async () => {
    const f = await everybody();
    await f.t.run(async (ctx) => {
      const row = { title: "x", ownerId: f.ids.pat, assigneeId: f.ids.alex, shownTo: "everyone", status: "open" as const, hasNotes: false, subtasksTotal: 0, subtasksDone: 0, version: 1 };
      for (let i = 0; i < 300; i++) await ctx.db.insert("tasks", { ...row, dueDay: TODAY - 1 - i, sortAt: (TODAY - i) * 1440 - 1 });
      for (let i = 0; i < 300; i++) await ctx.db.insert("tasks", { ...row, dueDay: TODAY, sortAt: TODAY * 1440 + 1439 });
    });
    expect((await callsOf(f, (ctx, caller) => readLate(ctx, caller, HERE))).length).toBeLessThan(60);
    expect((await callsOf(f, (ctx, caller) => readComing(ctx, caller, HERE))).length).toBeLessThan(60);
  });

  it("reads the Meals and the Recipes of its days alone, of a year of dinners", async () => {
    const f = await everybody();
    for (let day = -200; day < 60; day++) await meal(f, { day: TODAY + day, kind: "recipe", words: undefined, recipeId: await recipe(f, `Dish ${day}`) });
    const calls = await callsOf(f, (ctx, caller) => readMeals(ctx, caller, HERE));
    expect(calls.filter((table) => table === "recipes")).toHaveLength(DAYS_AHEAD + 1);
    expect(calls.length).toBeLessThan(15);
  });
});
