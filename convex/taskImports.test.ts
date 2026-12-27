// A list that a Parent brings in, a part at a time, and takes back. Who may call
// what is in tasks.test.ts, and what a line becomes in src/lib/pastedLines.test.ts.
// All Members and Tasks are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NO_SUCH_PROJECT, untouchedOf } from "./lib/taskAccess";
import { deleteUntouched } from "./lib/tasks";
import { KEPT_IMPORTS, MAX_IN_PROJECT, MAX_LINES_AT_ONCE, MAX_OPEN_IN_PROJECT, MAX_OPEN_TASKS, MAX_TASK_TITLE, type Lines } from "./lib/taskRules";
import { add, all, change, everybody, everything, lines, NOW, put, putProject, read, refusal, TODAY, toldOf, waiting, type Family, type Person } from "./test.tasks";

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

const list = (titles: string[], over: Partial<Lines> = {}): Lines => ({ key: "list", from: 0, total: titles.length, titles, again: false, shownTo: "owner", ...over });
const bring = async (f: Family, titles: string[], over: Partial<Lines> = {}, as: Person = "pat") => await f.as[as].mutation(api.taskImports.bringIn, list(titles, over));
const titles = async (f: Family) => (await all(f.t)).map(({ title }) => title);
const imports = async (f: Family, as: Person = "pat") => await f.as[as].query(api.taskImports.list, {});
const whatGoes = async (f: Family, as: Person = "pat", nth = 0) => await f.as[as].query(api.taskImports.whatGoes, { importId: (await imports(f, as))[nth]._id });
const takeBack = async (f: Family, as: Person = "pat", nth = 0) => {
  const [{ _id: importId }, { which, stays }] = [(await imports(f, as))[nth], await whatGoes(f, as, nth)];
  return await f.as[as].mutation(api.taskImports.takeBack, { importId, which, stays });
};
const rows = async (f: Family) => await f.t.run(async (ctx) => await ctx.db.query("taskImports").collect());
const idOf = async (f: Family, title: string) => (await all(f.t)).find((task) => task.title === title)!._id;
const FRUIT = ["Apples", "Pears", "Plums", "Figs"];
// Lines that differ, and are read in their order.
const many = (count: number, of = "Line") => Array.from({ length: count }, (_, i) => `${of} ${i}`);

describe("a list that is brought in", () => {
  it("is a Task for each line, in their order: the caller's, for Anyone, without a day, and Private when they say so", async () => {
    const f = await everybody();
    expect(await bring(f, FRUIT)).toEqual({ read: 4, came: 4, isFull: false });
    expect(await titles(f)).toEqual(FRUIT);
    for (const task of await all(f.t)) {
      const { _id, _creationTime, title, sortAt, ...rest } = task;
      expect(rest).toEqual({ ownerId: f.ids.pat, shownTo: "owner", status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, version: 1 });
    }
    // In the order of the list on their page too.
    expect((await f.as.pat.query(api.tasks.list, { whose: "mine", limit: 50 })).tasks.map(({ title }) => title)).toEqual(FRUIT);
    expect((await f.as.alex.query(api.tasks.list, { whose: "everyone", limit: 50 })).tasks).toEqual([]);
  });

  it("goes into a Project and its section, and is counted there", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "garden", { ownerId: f.ids.pat, shownTo: "everyone" });
    await bring(f, FRUIT, { projectId, sectionId: "buy", shownTo: "everyone" });
    for (const task of await all(f.t)) {
      expect(task).toMatchObject({ projectId, sectionId: "buy", ownerId: f.ids.pat });
      expect(task.shownTo).toBeUndefined();
    }
    expect(await f.as.sam.query(api.projects.project, { projectId, doneLimit: 1 })).toMatchObject({ openCount: 4, doneCount: 0 });
  });

  it("goes nowhere that the caller was not told of", async () => {
    const f = await everybody();
    const garden = await putProject(f, "garden", { ownerId: f.ids.pat, shownTo: "everyone" });
    const alexOwn = await putProject(f, "present", { ownerId: f.ids.alex, shownTo: "owner" });
    const finished = await putProject(f, "deck", { ownerId: f.ids.pat, shownTo: "everyone", status: "finished", finishedAt: NOW });
    const before = await everything(f.t);
    expect(await refusal(bring(f, FRUIT, { projectId: garden, shownTo: "owner" }))).toBe("Who sees that Project changed since; look at it again");
    expect(await refusal(bring(f, FRUIT, { projectId: garden, shownTo: "everyone", sectionId: "gone" }))).toBe("That section is gone; pick another");
    expect(await refusal(bring(f, FRUIT, { projectId: finished, shownTo: "everyone" }))).toBe("This Project is finished. Open it again first");
    for (const projectId of [alexOwn, "no such id"]) {
      expect(await refusal(bring(f, FRUIT, { projectId }))).toBe(NO_SUCH_PROJECT);
      expect(await refusal(f.as.pat.query(api.taskImports.place, { projectId }))).toBe(NO_SUCH_PROJECT);
    }
    expect(await everything(f.t)).toBe(before);
  });

  it("is refused when it is not what the page sends, with no word of it", async () => {
    const f = await everybody();
    const before = await everything(f.t);
    const tooLong = "a".repeat(MAX_TASK_TITLE + 1);
    const cases: [object, string][] = [
      [{ titles: "Milk" }, "Lines are a list"],
      [{ titles: [] }, "Lines are a list"],
      [{ titles: many(MAX_LINES_AT_ONCE + 1), total: 500 }, `Send at most ${MAX_LINES_AT_ONCE} lines at a time`],
      [{ titles: [tooLong] }, `A Task's title is at most ${MAX_TASK_TITLE} characters`],
      [{ titles: ["Milk", " "], total: 2 }, "A Task needs a title"],
      [{ titles: [7] }, "A Task needs a title"],
      [{ from: -1 }, `A list has at most ${MAX_OPEN_TASKS} lines`],
      [{ from: 0.5 }, `A list has at most ${MAX_OPEN_TASKS} lines`],
      [{ from: 1 }, `A list has at most ${MAX_OPEN_TASKS} lines`],
      [{ total: MAX_OPEN_TASKS + 1 }, `A list has at most ${MAX_OPEN_TASKS} lines`],
      [{ total: undefined }, `A list has at most ${MAX_OPEN_TASKS} lines`],
      [{ key: "" }, "key must be an id"],
      [{ shownTo: "neighbors" }, "A Task is shown to its Owner, the Parents or everyone"],
    ];
    for (const [over, said] of cases) expect([over, await refusal(f.as.pat.mutation(api.taskImports.bringIn, { ...list(["Milk"]), ...over } as Lines))]).toEqual([over, said]);
    expect(await everything(f.t)).toBe(before);
  });

  it("tells nobody anything, and gives nobody anything", async () => {
    const f = await everybody();
    for (const who of ["pat", "alex", "sam"] as const) await f.as[who].mutation(api.taskReminders.change, { onGiven: true });
    const before = await f.t.run(async (ctx) => await ctx.db.query("taskReminders").collect());
    await bring(f, FRUIT, { shownTo: "everyone" });
    expect(await f.t.run(async (ctx) => await ctx.db.query("taskReminders").collect())).toEqual(before);
    expect(await f.t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).toEqual([]);
  });
});

describe("each line comes in once", () => {
  it("in parts, as a part that is sent again adds nothing", async () => {
    const f = await everybody();
    const part = async (from: number, over: Partial<Lines> = {}) => await bring(f, FRUIT.slice(from, from + 2), { from, total: 4, ...over });
    expect(await part(0)).toEqual({ read: 2, came: 2, isFull: false });
    // Its answer got lost, or it was tapped twice.
    expect(await part(0)).toEqual({ read: 2, came: 2, isFull: false });
    expect(await part(2)).toEqual({ read: 4, came: 4, isFull: false });
    expect(await part(2)).toEqual({ read: 4, came: 4, isFull: false });
    expect(await part(0)).toEqual({ read: 4, came: 4, isFull: false });
    expect(await titles(f)).toEqual(FRUIT);
    expect(await imports(f)).toMatchObject([{ total: 4, read: 4, came: 4 }]);
  });

  it("also when they are wanted again, or were finished meanwhile", async () => {
    const f = await everybody();
    await add(f, "pat", { title: "Apples", shownTo: "owner" });
    await bring(f, FRUIT, { again: true });
    await bring(f, FRUIT, { again: true });
    expect(await titles(f)).toEqual(["Apples", ...FRUIT]);
    await f.as.pat.mutation(api.tasks.tick, { taskId: await idOf(f, "Pears"), done: true });
    await bring(f, FRUIT);
    expect(await all(f.t)).toHaveLength(5);
  });

  it("also a part of which nothing came, because all of it was there", async () => {
    const f = await everybody();
    for (const title of FRUIT.slice(0, 2)) await add(f, "pat", { title, shownTo: "owner" });
    const part = async (from: number) => await bring(f, FRUIT.slice(from, from + 2), { from, total: 4 });
    expect(await part(0)).toEqual({ read: 2, came: 0, isFull: false });
    // Its answer got lost, and somebody finished one of those meanwhile.
    await f.as.pat.mutation(api.tasks.tick, { taskId: await idOf(f, "Apples"), done: true });
    expect(await part(0)).toEqual({ read: 2, came: 0, isFull: false });
    // There is nothing to take back until a Task comes of it.
    expect(await imports(f)).toEqual([]);
    expect(await part(2)).toEqual({ read: 4, came: 2, isFull: false });
    expect(await imports(f)).toMatchObject([{ total: 4, read: 4, came: 2 }]);
    expect(await takeBack(f)).toEqual({ gone: 2, stays: 0 });
    expect(await titles(f)).toEqual(FRUIT.slice(0, 2));
  });

  it("and no later part comes in without what is written down of those before it", async () => {
    const f = await everybody();
    await bring(f, FRUIT.slice(0, 2), { total: 4 });
    for (let i = 0; i < KEPT_IMPORTS; i++) await bring(f, [`List ${i}`], { key: `list ${i}` });
    const before = await everything(f.t);
    const said = "What came in of this list so far is not known any more. Stop here and bring in the rest anew";
    expect(await refusal(bring(f, FRUIT.slice(2), { from: 2, total: 4 }))).toBe(said);
    // Nor one that leaves out lines.
    expect(await refusal(bring(f, ["Last"], { key: "list 7", from: 2, total: 3 }))).toBe(said);
    expect(await everything(f.t)).toBe(before);
    expect(await bring(f, FRUIT, { key: "anew" })).toEqual({ read: 4, came: 2, isFull: false });
  });

  it("also when it is sent again after so many newer lists that it is not kept any more", async () => {
    const f = await everybody();
    await bring(f, ["Milk"], { key: "came" });
    await bring(f, ["Milk"], { key: "nothing" });
    for (let i = 0; i < KEPT_IMPORTS; i++) await bring(f, [`List ${i}`], { key: `list ${i}` });
    for (let i = 0; i < KEPT_IMPORTS; i++) await bring(f, ["List 0"], { key: `none ${i}` });
    expect((await rows(f)).map(({ key }) => key)).not.toEqual(expect.arrayContaining(["came", "nothing"]));
    // Done by now, so that its words are not there any more.
    await f.as.pat.mutation(api.tasks.tick, { taskId: await idOf(f, "Milk"), done: true });
    const before = await everything(f.t);
    for (const key of ["came", "nothing"]) {
      for (const again of [false, true]) {
        expect(await refusal(bring(f, ["Milk"], { key, again }))).toBe("What came in of this list so far is not known any more. Stop here and bring in the rest anew");
      }
    }
    expect(await everything(f.t)).toBe(before);
    // Whoever wants it brings it in as a new one. The key is each Member's own.
    expect(await bring(f, ["Milk"], { key: "anew" })).toMatchObject({ came: 1 });
    expect(await bring(f, ["Milk"], { key: "came" }, "alex")).toMatchObject({ came: 1 });
  });

  it("from where the last part ended, when parts are cut in another way", async () => {
    const f = await everybody();
    await bring(f, FRUIT.slice(0, 2), { total: 4, again: true });
    expect(await bring(f, FRUIT, { again: true })).toEqual({ read: 4, came: 4, isFull: false });
    expect(await titles(f)).toEqual(FRUIT);
  });

  it("and the same list from another tab, or after a reload, adds only what is missing", async () => {
    const f = await everybody();
    await bring(f, FRUIT.slice(0, 2), { total: 4 });
    expect(await bring(f, FRUIT, { key: "after a reload" })).toEqual({ read: 4, came: 2, isFull: false });
    expect(await bring(f, FRUIT, { key: "another tab" })).toEqual({ read: 4, came: 0, isFull: false });
    expect(await titles(f)).toEqual(FRUIT);
    // A list of which nothing came is none to take back.
    expect((await imports(f)).map(({ came, total }) => [came, total])).toEqual([[2, 4], [2, 4]]);
  });

  it("of two that say the same, in the list or there already, one", async () => {
    const f = await everybody();
    await add(f, "pat", { title: "Cafe\u0301 visit", shownTo: "everyone" });
    expect(await bring(f, ["apples", "Apples", "CAF\u00C9 VISIT", "Pears"])).toEqual({ read: 4, came: 2, isFull: false });
    expect(await titles(f)).toEqual(["Cafe\u0301 visit", "apples", "Pears"]);
    // The page gives a line one space where somebody typed two into a Task.
    await add(f, "pat", { title: "Call  Kim", shownTo: "owner" });
    expect(await bring(f, ["Call Kim"], { key: "spaces" })).toMatchObject({ came: 0 });
    // Only a plain yes wants them again.
    expect(await bring(f, ["Pears"], { key: "two", again: "no" as never })).toMatchObject({ came: 0 });
  });

  it("and again once the first one is done", async () => {
    const f = await everybody();
    await bring(f, ["Milk"]);
    await f.as.pat.mutation(api.tasks.tick, { taskId: await idOf(f, "Milk"), done: true });
    expect(await bring(f, ["Milk"], { key: "next week" })).toMatchObject({ came: 1 });
  });

  it("looks only where the list goes: not at another place, or at what somebody else has there", async () => {
    const f = await everybody();
    const garden = await putProject(f, "garden", { ownerId: f.ids.pat, shownTo: "everyone" });
    await add(f, "alex", { title: "Apples", shownTo: "everyone" });
    await add(f, "alex", { title: "Pears", projectId: garden, shownTo: "everyone" });
    expect(await f.as.pat.query(api.taskImports.place, {})).toEqual({ titles: [], room: MAX_OPEN_TASKS });
    expect(await f.as.pat.query(api.taskImports.place, { projectId: garden })).toEqual({ titles: ["Pears"], room: MAX_OPEN_IN_PROJECT - 1 });
    expect(await bring(f, ["Apples", "Pears"])).toMatchObject({ came: 2 });
    expect(await bring(f, ["Apples", "Pears"], { key: "garden", projectId: garden, shownTo: "everyone" })).toMatchObject({ came: 1 });
  });

  it("two Parents who bring in the same list each have it", async () => {
    const f = await everybody();
    await bring(f, FRUIT, { shownTo: "everyone" });
    // With the same key too: it is the caller's own.
    expect(await bring(f, FRUIT, { shownTo: "everyone" }, "alex")).toMatchObject({ came: 4 });
    expect(await all(f.t)).toHaveLength(8);
  });
});

describe("the limits", () => {
  const fill = async (f: Family, count: number, row: { ownerId: Id<"members">; projectId?: Id<"projects">; status?: string }) =>
    await f.t.run(async (ctx) => {
      for (let i = 0; i < count; i++) {
        await ctx.db.insert("tasks", { title: `There ${i}`, status: "open", ...(!row.projectId && { shownTo: "owner" }), hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: i, version: 1, ...row });
      }
    });

  it("of open Tasks holds: the first ones come in, and it says that the rest do not fit", async () => {
    const f = await everybody();
    await fill(f, MAX_OPEN_TASKS - 2, { ownerId: f.ids.pat });
    expect(await f.as.pat.query(api.taskImports.place, {})).toMatchObject({ room: 2 });
    // One that is there already takes no room.
    expect(await bring(f, ["There 7", ...FRUIT])).toEqual({ read: 3, came: 2, isFull: true });
    expect(await bring(f, ["There 7", ...FRUIT])).toEqual({ read: 3, came: 2, isFull: true });
    expect(await all(f.t)).toHaveLength(MAX_OPEN_TASKS);
    // Once there is room again, the list goes on where it stopped.
    await f.as.pat.mutation(api.tasks.remove, { taskId: await idOf(f, "There 0"), version: 1 });
    expect(await bring(f, ["There 7", ...FRUIT])).toEqual({ read: 4, came: 3, isFull: true });
    expect((await titles(f)).slice(-3)).toEqual(FRUIT.slice(0, 3));
  });

  it("of open Tasks in a Project and of all in it hold", async () => {
    const f = await everybody();
    const open = await putProject(f, "open", { ownerId: f.ids.pat, shownTo: "owner", openCount: MAX_OPEN_IN_PROJECT - 1 });
    const done = await putProject(f, "done", { ownerId: f.ids.pat, shownTo: "owner", openCount: 1, doneCount: MAX_IN_PROJECT - 2 });
    for (const projectId of [open, done]) {
      expect(await f.as.pat.query(api.taskImports.place, { projectId })).toMatchObject({ room: 1 });
      expect(await bring(f, ["Apples", "Pears"], { key: projectId, projectId })).toEqual({ read: 1, came: 1, isFull: true });
      expect(await f.as.pat.query(api.taskImports.place, { projectId })).toMatchObject({ room: 0 });
    }
    // One with more than that, whose Tasks were opened again, has no room and not less.
    const over = await putProject(f, "over", { ownerId: f.ids.pat, shownTo: "owner", openCount: MAX_OPEN_IN_PROJECT + 5 });
    expect(await f.as.pat.query(api.taskImports.place, { projectId: over })).toMatchObject({ room: 0 });
  });

  it("of what one call may read and write are far away, with as much there as there can be", async () => {
    const f = await everybody();
    // Five hundred that came in, in ten parts, into a full list of done ones.
    await fill(f, 300, { ownerId: f.ids.pat, status: "done" });
    const long = many(MAX_OPEN_TASKS, "x".repeat(MAX_TASK_TITLE - 10));
    for (let from = 0; from < long.length; from += MAX_LINES_AT_ONCE) await bring(f, long.slice(from, from + MAX_LINES_AT_ONCE), { from, total: long.length });
    expect(await imports(f)).toMatchObject([{ came: MAX_OPEN_TASKS }]);
    const [row] = await rows(f);
    const used = await f.t.run(async (ctx) => {
      const before = await ctx.meta.getTransactionMetrics();
      await deleteUntouched(ctx, (await untouchedOf(ctx, row)).untouched);
      const after = await ctx.meta.getTransactionMetrics();
      return { queries: after.databaseQueries.used - before.databaseQueries.used, writes: after.documentsWritten.used - before.documentsWritten.used };
    });
    // Convex allows 4,096 and 16,000.
    expect(used.queries).toBeLessThan(2048);
    expect(used.writes).toBeLessThan(8000);
    expect((await all(f.t)).filter(({ status }) => status === "open")).toEqual([]);
  });

  it(`of ${KEPT_IMPORTS} lists that are kept: the oldest goes, and its Tasks stay`, async () => {
    const f = await everybody();
    await bring(f, ["Of Alex"], {}, "alex");
    for (let i = 0; i <= KEPT_IMPORTS; i++) await bring(f, [`List ${i}`], { key: `list ${i}` });
    expect(await imports(f)).toHaveLength(KEPT_IMPORTS);
    expect(await f.t.run(async (ctx) => (await ctx.db.query("taskImports").collect()).length)).toBe(KEPT_IMPORTS + 1);
    expect(await all(f.t)).toHaveLength(KEPT_IMPORTS + 2);
    // The newest is first, and the first one is gone.
    await takeBack(f);
    expect(await titles(f)).not.toContain(`List ${KEPT_IMPORTS}`);
    await takeBack(f, "pat", KEPT_IMPORTS - 1);
    expect(await titles(f)).toEqual(expect.arrayContaining(["List 0", "List 2"]));
    expect(await titles(f)).not.toContain("List 1");
  });

  it("of lists that are kept counts those of which nothing came apart: they push out no other", async () => {
    const f = await everybody();
    await bring(f, ["Milk"]);
    for (let i = 0; i <= KEPT_IMPORTS; i++) await bring(f, ["Milk"], { key: `nothing ${i}` });
    expect(await imports(f)).toMatchObject([{ key: "list" }]);
    expect(await rows(f)).toHaveLength(KEPT_IMPORTS + 1);
    // Its first part adds nothing. The next one does, once there are as many others as
    // are kept: the oldest of those goes.
    await bring(f, ["Milk"], { key: "late", total: 2 });
    for (let i = 1; i < KEPT_IMPORTS; i++) await bring(f, [`List ${i}`], { key: `list ${i}` });
    expect(await imports(f)).toHaveLength(KEPT_IMPORTS);
    expect(await bring(f, ["Eggs"], { key: "late", from: 1, total: 2 })).toMatchObject({ came: 1 });
    const kept = (await imports(f)).map(({ key }) => key);
    expect(kept).toHaveLength(KEPT_IMPORTS);
    expect(kept).toContain("late");
    expect(kept).not.toContain("list");
  });
});

describe("the Activity", () => {
  it("has one line for a list, which counts on with each part", async () => {
    const f = await everybody();
    await bring(f, ["Apples"], { total: 4, shownTo: "parents" });
    expect(await lines(f)).toEqual(["Pat brought in 1 Task"]);
    await bring(f, FRUIT.slice(1), { from: 1, total: 4, shownTo: "parents" });
    await bring(f, FRUIT.slice(1), { from: 1, total: 4, shownTo: "parents" });
    expect(await lines(f)).toEqual(["Pat brought in 4 Tasks"]);
    // One of which nothing came has none.
    await bring(f, FRUIT, { key: "again", shownTo: "parents" });
    expect(await lines(f)).toEqual(["Pat brought in 4 Tasks"]);
  });

  it("has none of a list that its Owner alone sees, and none when that is taken back", async () => {
    const f = await everybody();
    const present = await putProject(f, "present", { ownerId: f.ids.pat, shownTo: "owner" });
    const before = await f.as.alex.query(api.activity.recent, {});
    await bring(f, FRUIT);
    await bring(f, FRUIT, { key: "present", projectId: present });
    await takeBack(f);
    await takeBack(f, "pat", 1);
    expect(await all(f.t)).toEqual([]);
    expect(await f.as.alex.query(api.activity.recent, {})).toEqual(before);
  });

  it("has a line for what was taken back, as far as others saw it", async () => {
    const f = await everybody();
    const garden = await putProject(f, "garden", { ownerId: f.ids.pat, shownTo: "everyone" });
    await bring(f, FRUIT, { projectId: garden, shownTo: "everyone" });
    await takeBack(f);
    expect(await lines(f)).toEqual(["Pat took back 4 Tasks from a list", "Pat brought in 4 Tasks"]);
    // Of a Project that nobody else sees by now there is no other word.
    await bring(f, FRUIT, { key: "two", projectId: garden, shownTo: "everyone" });
    await f.as.pat.mutation(api.projects.change, { projectId: garden, version: 1, name: "Garden", color: "teal", sections: [], shownTo: "owner", ...(await toldOf(f, garden)) });
    await takeBack(f);
    expect((await lines(f))[0]).toBe("Pat brought in 4 Tasks");
    // One of a Child's that the Parents see.
    const sams = await putProject(f, "sams", { ownerId: f.ids.sam, shownTo: "owner" });
    await bring(f, ["Milk"], { key: "three", projectId: sams, shownTo: "owner" });
    await takeBack(f);
    expect((await lines(f)).slice(0, 2)).toEqual(["Pat took back 1 Task from a list", "Pat brought in 1 Task"]);
  });
});

describe("a list that is taken back", () => {
  it("takes its Tasks along and no other one, and can come in again", async () => {
    const f = await everybody();
    await add(f, "pat", { title: "Mine", shownTo: "owner" });
    await bring(f, ["Bread"], { key: "other" });
    await bring(f, FRUIT);
    expect(await whatGoes(f)).toMatchObject({ goes: 4, stays: 0 });
    expect(await takeBack(f)).toEqual({ gone: 4, stays: 0 });
    expect(await titles(f)).toEqual(["Mine", "Bread"]);
    expect((await imports(f)).map(({ came, takenBack }) => [came, takenBack])).toEqual([[4, 4], [1, undefined]]);
    expect(await bring(f, FRUIT, { key: "again" })).toMatchObject({ came: 4 });
  });

  it("takes them from the counts of the Project", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "garden", { ownerId: f.ids.alex, shownTo: "parents" });
    await put(f, "alexs", { ownerId: f.ids.alex, projectId });
    await bring(f, FRUIT, { projectId, shownTo: "parents" });
    await f.as.pat.mutation(api.tasks.tick, { taskId: await idOf(f, "Figs"), done: true });
    await takeBack(f);
    expect(await f.as.pat.query(api.projects.project, { projectId, doneLimit: 1 })).toMatchObject({ openCount: 1, doneCount: 1 });
  });

  // What can happen to a Task that came in, and whether it stays then.
  const DONE_TO_IT: Record<string, { stays: boolean; act: (f: Family, taskId: Id<"tasks">, projectId: Id<"projects">) => Promise<unknown> }> = {
    "is ticked": { stays: true, act: (f, taskId) => f.as.sam.mutation(api.tasks.tick, { taskId, done: true }) },
    // As with the next one of a repeat: whoever sets it back may well want it.
    "is ticked and opened again": {
      stays: true,
      act: async (f, taskId) => {
        await f.as.sam.mutation(api.tasks.tick, { taskId, done: true });
        await f.as.sam.mutation(api.tasks.tick, { taskId, done: false });
      },
    },
    "gets another title": { stays: true, act: (f, taskId) => change(f, "alex", taskId, { title: "Two apples" }) },
    "gets notes": { stays: true, act: (f, taskId) => change(f, "alex", taskId, { notes: "Red ones" }) },
    "gets a subtask": { stays: true, act: (f, taskId) => change(f, "alex", taskId, { subtasks: [{ title: "Wash" }] }) },
    "gets a day": { stays: true, act: (f, taskId) => change(f, "alex", taskId, { dueDay: TODAY }) },
    "is given to someone": { stays: true, act: (f, taskId) => change(f, "alex", taskId, { assigneeId: f.ids.sam }) },
    "goes into a Project": { stays: true, act: (f, taskId, projectId) => change(f, "alex", taskId, { projectId, shownTo: "everyone" }) },
    "is shown to fewer": { stays: true, act: (f, taskId) => change(f, "pat", taskId, { shownTo: "owner" }) },
    "repeats": { stays: true, act: (f, taskId) => change(f, "alex", taskId, { dueDay: TODAY, repeats: { every: "week", from: "due", timeZone: "UTC" } }) },
    // The next one is as good as changed too: it is not from the list.
    "repeats and was ticked": {
      stays: true,
      act: async (f, taskId) => {
        await change(f, "alex", taskId, { dueDay: TODAY, repeats: { every: "week", from: "due", timeZone: "UTC" } });
        await f.as.sam.mutation(api.tasks.tick, { taskId, done: true });
      },
    },
    "gets another title, and its old one back": {
      stays: true,
      act: async (f, taskId) => {
        await change(f, "alex", taskId, { title: "Two apples" });
        await change(f, "alex", taskId, { title: "Apples" });
      },
    },
    "is asked about": { stays: true, act: (f, taskId) => change(f, "sam", taskId, { title: "Pears instead" }) },
    "was asked about, and a Parent said no": {
      stays: false,
      act: async (f, taskId) => {
        await change(f, "sam", taskId, { title: "Pears instead" });
        await f.as.pat.mutation(api.proposals.decide, { proposalId: (await waiting(f))[0]._id, approve: false });
      },
    },
  };
  for (const [what, { stays, act }] of Object.entries(DONE_TO_IT)) {
    it(`${stays ? "leaves" : "takes"} one that ${what}`, async () => {
      const f = await everybody();
      const garden = await putProject(f, "garden", { ownerId: f.ids.pat, shownTo: "everyone" });
      await bring(f, FRUIT, { shownTo: "everyone" });
      const taskId = await idOf(f, "Apples");
      await act(f, taskId, garden);
      const kept = (await all(f.t)).filter(({ title }) => !FRUIT.slice(1).includes(title));
      expect(await whatGoes(f)).toMatchObject({ goes: stays ? 3 : 4, stays: stays ? 1 : 0 });
      expect(await takeBack(f)).toEqual({ gone: stays ? 3 : 4, stays: stays ? 1 : 0 });
      expect(await all(f.t)).toEqual(stays ? kept : []);
      if (stays) expect(kept[0]._id).toBe(taskId);
    });
  }

  it("leaves those that left a Project with their author, when it is shown to fewer", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "garden", { ownerId: f.ids.pat, shownTo: "everyone" });
    await bring(f, ["Milk"], { projectId, shownTo: "everyone" });
    await bring(f, FRUIT, { projectId, shownTo: "everyone" }, "alex");
    await f.as.pat.mutation(api.projects.change, { projectId, version: 1, name: "Garden", color: "teal", sections: [], shownTo: "owner", ...(await toldOf(f, projectId)) });
    // They are in another place now, and Alex sees them there.
    expect(await whatGoes(f, "alex")).toMatchObject({ goes: 0, stays: 4 });
    // Pat's own is where it was, though its section is gone and fewer see it.
    expect(await whatGoes(f)).toMatchObject({ goes: 1, stays: 0 });
  });

  it("counts none that is gone, one by one or with its Project", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "garden", { ownerId: f.ids.pat, shownTo: "everyone" });
    await bring(f, FRUIT, { shownTo: "everyone" });
    await f.as.alex.mutation(api.tasks.remove, { taskId: await idOf(f, "Pears"), version: 1 });
    await change(f, "alex", await idOf(f, "Plums"), { projectId, shownTo: "everyone" });
    expect(await whatGoes(f)).toMatchObject({ goes: 2, stays: 1 });
    await bring(f, ["Rake", "Hose"], { key: "garden", projectId, shownTo: "everyone" });
    await f.as.pat.mutation(api.projects.remove, { projectId, version: 1, ...(await toldOf(f, projectId)) });
    // Before the last of it is gone, and after.
    expect(await whatGoes(f)).toMatchObject({ goes: 0, stays: 0 });
    expect(await whatGoes(f, "pat", 1)).toMatchObject({ goes: 2, stays: 0 });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await whatGoes(f)).toMatchObject({ goes: 0, stays: 0 });
    expect(await takeBack(f, "pat", 1)).toEqual({ gone: 2, stays: 0 });
    expect(await all(f.t)).toEqual([]);
  });

  it("is refused when others would go than those that the caller was told of", async () => {
    const f = await everybody();
    await bring(f, FRUIT, { shownTo: "everyone" });
    const importId = (await imports(f))[0]._id;
    const { which, stays } = await whatGoes(f);
    const taskId = await idOf(f, "Figs");
    await f.as.sam.mutation(api.tasks.tick, { taskId, done: true });
    const before = await everything(f.t);
    // Each of the two that the question said is enough to refuse.
    for (const told of [{ which, stays }, { which, stays: 1 }]) {
      expect(await refusal(f.as.pat.mutation(api.taskImports.takeBack, { importId, ...told }))).toBe("Some of these Tasks changed since; look at them again");
    }
    expect(await everything(f.t)).toBe(before);
    expect(await takeBack(f)).toEqual({ gone: 3, stays: 1 });
  });

  it("is refused when another number stays than the caller was told of", async () => {
    const f = await everybody();
    await bring(f, FRUIT, { shownTo: "everyone" });
    const importId = (await imports(f))[0]._id;
    const taskId = await idOf(f, "Figs");
    await change(f, "alex", taskId, { title: "Dates" });
    const { which, stays } = await whatGoes(f);
    await f.as.alex.mutation(api.tasks.remove, { taskId, version: 2 });
    const before = await everything(f.t);
    expect(await refusal(f.as.pat.mutation(api.taskImports.takeBack, { importId, which, stays }))).toBe("Some of these Tasks changed since; look at them again");
    expect(await everything(f.t)).toBe(before);
    expect(await takeBack(f)).toEqual({ gone: 3, stays: 0 });
  });

  it("knows for good which ones were opened again, in each of its lists and each time", async () => {
    const f = await everybody();
    await bring(f, ["Bread", "Eggs"], { key: "other", shownTo: "everyone" });
    await bring(f, FRUIT, { shownTo: "everyone" });
    for (const title of ["Figs", "Eggs", "Pears", "Figs"]) {
      const taskId = await idOf(f, title);
      await f.as.sam.mutation(api.tasks.tick, { taskId, done: true });
      await f.as.sam.mutation(api.tasks.tick, { taskId, done: false });
    }
    expect((await rows(f)).map(({ openedAgain }) => openedAgain)).toEqual([[await idOf(f, "Eggs")], [await idOf(f, "Figs"), await idOf(f, "Pears")]]);
    expect(await takeBack(f)).toEqual({ gone: 2, stays: 2 });
    expect(await takeBack(f)).toEqual({ gone: 0, stays: 2 });
  });

  it("can be taken back once more, for one that a Parent said no about by then", async () => {
    const f = await everybody();
    await bring(f, FRUIT, { shownTo: "everyone" });
    await change(f, "sam", await idOf(f, "Figs"), { title: "Dates instead" });
    expect(await takeBack(f)).toEqual({ gone: 3, stays: 1 });
    await f.as.pat.mutation(api.proposals.decide, { proposalId: (await waiting(f))[0]._id, approve: false });
    expect(await takeBack(f)).toEqual({ gone: 1, stays: 0 });
    expect(await imports(f)).toMatchObject([{ came: 4, takenBack: 4 }]);
  });

  it("brings in no more, when a page still sends the rest", async () => {
    const f = await everybody();
    await bring(f, FRUIT.slice(0, 2), { total: 4 });
    await takeBack(f);
    expect(await refusal(bring(f, FRUIT.slice(2), { from: 2, total: 4 }))).toBe("You took this list back meanwhile, so no more of it comes in");
    expect(await all(f.t)).toEqual([]);
  });

  it("is the caller's own: nobody else hears of it, or takes it back", async () => {
    const f = await everybody();
    await bring(f, FRUIT, { shownTo: "everyone" });
    const importId = (await imports(f))[0]._id;
    const taskId = await idOf(f, "Figs");
    const { which, stays } = await whatGoes(f);
    expect(await imports(f, "alex")).toEqual([]);
    for (const id of [importId, taskId, "no such id"]) {
      expect(await refusal(f.as.alex.query(api.taskImports.whatGoes, { importId: id }))).toBe("There is no such list, or it is not yours");
      expect(await refusal(f.as.alex.mutation(api.taskImports.takeBack, { importId: id, which, stays }))).toBe("There is no such list, or it is not yours");
    }
    expect(await all(f.t)).toHaveLength(4);
  });
});

describe("later on", () => {
  it("a Parent who leaves takes their lists along, and what they shared stays", async () => {
    const f = await everybody();
    await bring(f, FRUIT, { shownTo: "everyone" }, "alex");
    await bring(f, ["A present"], { key: "own" }, "alex");
    for (let i = 1; i <= KEPT_IMPORTS; i++) await bring(f, [`List ${i}`], { key: `list ${i}` }, "alex");
    await bring(f, ["Milk"]);
    const past = async () => (await f.t.run(async (ctx) => await ctx.db.query("taskImportKeys").collect())).map(({ ownerId }) => ownerId);
    expect(await past()).toEqual([f.ids.alex, f.ids.alex]);
    await f.t.run(async (ctx) => await ctx.db.insert("taskImportKeys", { ownerId: f.ids.pat, key: "past" }));
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.alex });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await past()).toEqual([f.ids.pat]);
    expect(await titles(f)).toEqual([...FRUIT, "Milk"]);
    expect(await f.t.run(async (ctx) => (await ctx.db.query("taskImports").collect()).map(({ ownerId }) => ownerId))).toEqual([f.ids.pat]);
    // Pat's own list takes back Pat's own alone.
    expect(await takeBack(f)).toEqual({ gone: 1, stays: 0 });
    expect(await read(f, await idOf(f, "Figs"))).toMatchObject({ owner: { name: "Pat" } });
  });

  it("a list from a restored Backup is taken back as before, and one that came after it is not known", async () => {
    const f = await everybody();
    await bring(f, FRUIT.slice(0, 2), { total: 4 });
    const [backup] = await f.t.run(async (ctx) => await ctx.db.query("taskImports").collect());
    await bring(f, FRUIT.slice(2), { from: 2, total: 4 });
    await bring(f, ["Milk"], { key: "later" });
    // With the ids of that night, and nothing that came since.
    await f.t.run(async (ctx) => {
      for (const task of await ctx.db.query("tasks").collect()) if (!backup.taskIds.includes(task._id)) await ctx.db.delete("tasks", task._id);
      for (const { _id } of await ctx.db.query("taskImports").collect()) if (_id !== backup._id) await ctx.db.delete("taskImports", _id);
      const { _id, _creationTime, ...row } = backup;
      await ctx.db.replace("taskImports", _id, row);
    });
    expect(await imports(f)).toMatchObject([{ came: 2, total: 4 }]);
    // The whole list once more adds what the Backup did not have.
    expect(await bring(f, FRUIT, { key: "once more" })).toMatchObject({ came: 2 });
    expect(await takeBack(f, "pat", 1)).toEqual({ gone: 2, stays: 0 });
    expect(await titles(f)).toEqual(["Plums", "Figs"]);
  });
});
