// A Task that a Parent makes a Chore: both changes or neither, once, and no Points by
// it. Every kind of caller is in tasks.test.ts, and the notices are in
// taskReminders.test.ts. All Members, Tasks and Chores are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ACCESS_LEVELS, type AccessLevel } from "./lib/accessRules";
import { MAX_OPEN_CHORES } from "./lib/chores";
import { NO_SUCH_TASK } from "./lib/taskAccess";
import type { MakeChore } from "./lib/taskRules";
import { describeActivity } from "../src/lib/activity";
import { change, everybody, everything, NOBODY, NOW, PEOPLE, put, putProject, read, refusal, TODAY, waiting, type Family, type Person, type Row } from "./test.tasks";

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

const CHANGED = "This Task changed since; look at it again";
const IS_CHORE = "This Task is a Chore already. You find it under Chores";
const IS_DONE = "This Task is done by now. Open it again to make it a Chore";
const NOT_YET = "This Task is a Chore now. To have the Task back, a Parent deletes the Chore first";
const HOUR = 60 * 60_000;

// A Task of Pat's that everyone sees, for Sam.
const sams = async (f: Family, over: Partial<Row> = {}, every?: string) => await put(f, "bins", { ownerId: f.ids.pat, assigneeId: f.ids.sam, shownTo: "everyone", ...over }, every);
const PRESS = { version: 1, shownTo: "everyone", title: "Take out the bins", points: 5, timeZone: "UTC" } satisfies Omit<MakeChore, "taskId">;
const make = async (f: Family, taskId: string, over: Partial<Record<keyof MakeChore, unknown>> = {}, as: Person = "pat") =>
  await f.as[as].mutation(api.tasks.makeChore, { taskId, ...PRESS, ...over } as MakeChore);
const tick = async (f: Family, taskId: string, done: boolean, as: Person = "pat") => await f.as[as].mutation(api.tasks.tick, { taskId, done });

const chores = async (f: Family) => await f.t.run(async (ctx) => await ctx.db.query("chores").collect());
const made = async (f: Family) => await f.t.run(async (ctx) => await ctx.db.query("taskChores").collect());
const task = async (f: Family, id: Id<"tasks">) => (await f.t.run(async (ctx) => await ctx.db.get("tasks", id)))!;
const points = async (f: Family) => Object.fromEntries((await f.as.pat.query(api.chores.list, {})).points.map(({ name, points }) => [name, points]));
const setChores = async (f: Family, level: AccessLevel) => await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids.sam }, area: "choresAndRewards", level });
const activity = async (f: Family) => (await f.as.alex.query(api.activity.recent, {})).map((e) => describeActivity(e));

// Refused in these words, with nothing changed.
async function expectRefusal(f: Family, run: () => Promise<unknown>, words: unknown) {
  const before = await everything(f.t);
  expect(await refusal(run())).toEqual(words);
  expect(await everything(f.t)).toBe(before);
}

describe("a Task that becomes a Chore", () => {
  it("is done, and the Chore is there for the same Child, with the Points and the time that the Parent gave", async () => {
    const f = await everybody();
    const taskId = await sams(f, { ownerId: f.ids.alex, dueDay: TODAY });
    expect(await make(f, taskId, { title: "  Take out the bins ", dueAt: NOW + HOUR })).toBeNull();
    expect(await chores(f)).toEqual([
      expect.objectContaining({ title: "Take out the bins", points: 5, assigneeId: f.ids.sam, dueAt: NOW + HOUR, dueMinutes: 13 * 60, timeZone: "UTC", repeats: "never", status: "open", version: 1 }),
    ]);
    expect(await task(f, taskId)).toMatchObject({ status: "done", doneAt: expect.any(Number), doneById: f.ids.pat, version: 2 });
    expect((await activity(f))[0]).toMatch(/Pat.*Take out the bins \(5 Points, for Sam, due Mon, Jan 4, 1:00 PM\)/);
  });

  it("keeps its notes and subtasks, and never repeats, whatever is sent", async () => {
    const f = await everybody();
    const taskId = await sams(f);
    const { notes, subtasks } = await read(f, taskId);
    await f.as.pat.mutation(api.tasks.makeChore, { taskId, ...PRESS, repeats: "daily", assigneeId: f.ids.robin, status: "confirmed" } as MakeChore);
    expect(await read(f, taskId)).toMatchObject({ notes, subtasks, isDone: true });
    expect(await chores(f)).toEqual([expect.objectContaining({ assigneeId: f.ids.sam, repeats: "never", status: "open" })]);
  });

  it("gives no Points: a Parent confirms it, once, like every other one", async () => {
    const f = await everybody();
    const taskId = await sams(f);
    await make(f, taskId);
    expect(await points(f)).toEqual({ Sam: 0, Robin: 0 });
    const [{ _id: choreId }] = await chores(f);
    await f.as.sam.mutation(api.chores.markDone, { choreId });
    expect(await points(f)).toEqual({ Sam: 0, Robin: 0 });
    await f.as.alex.mutation(api.chores.confirm, { choreId });
    expect(await points(f)).toEqual({ Sam: 5, Robin: 0 });
  });

  it("is counted as done in its Project", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "shed", { ownerId: f.ids.pat, shownTo: "parents" });
    const taskId = await sams(f, { projectId, shownTo: undefined });
    await make(f, taskId, { shownTo: "parents" });
    expect(await f.t.run(async (ctx) => await ctx.db.get("projects", projectId))).toMatchObject({ openCount: 0, doneCount: 1 });
  });
});

describe("a second press", () => {
  it("makes no second Chore, whoever's it is, at the same moment or later, and hears that there is one", async () => {
    const f = await everybody();
    const taskId = await sams(f);
    const said = await Promise.all([refusal(make(f, taskId)), refusal(make(f, taskId)), refusal(make(f, taskId, {}, "alex"))]);
    expect(said).toEqual(["no refusal", IS_CHORE, IS_CHORE]);
    await expectRefusal(f, () => make(f, taskId), IS_CHORE);
    expect(await chores(f)).toHaveLength(1);
    expect(await made(f)).toHaveLength(1);
  });
});

describe("neither changes", () => {
  it("when somebody did something to the Task meanwhile", async () => {
    const f = await everybody();
    const shed = await putProject(f, "shed", { ownerId: f.ids.pat, shownTo: "everyone" });
    const hidden = await putProject(f, "hidden", { ownerId: f.ids.sam, shownTo: "owner" });
    const MEANWHILE: Record<string, [(taskId: Id<"tasks">) => Promise<unknown>, unknown]> = {
      "the Child ticked it": [(taskId) => tick(f, taskId, true, "sam"), IS_DONE],
      "changed its title": [(taskId) => change(f, "alex", taskId, { title: "Bins" }), CHANGED],
      "gave it to another Child": [(taskId) => change(f, "alex", taskId, { assigneeId: f.ids.robin }), CHANGED],
      "gave it to a Parent": [(taskId) => change(f, "alex", taskId, { assigneeId: f.ids.alex }), expect.stringMatching(/^Only a Child does Chores/)],
      "gave it to Anyone": [(taskId) => change(f, "alex", taskId, { assigneeId: undefined }), expect.stringMatching(/^Only a Child does Chores/)],
      "moved it to a Project": [(taskId) => change(f, "alex", taskId, { projectId: shed, shownTo: "everyone" }), CHANGED],
      "moved it to a Private Project": [(taskId) => change(f, "pat", taskId, { projectId: hidden, shownTo: "owner" }), expect.stringMatching(/^This Task is in a Private Project/)],
      "made it Private": [(taskId) => change(f, "sam", taskId, { shownTo: "owner" }), expect.stringMatching(/^This Task is Private/)],
      "made it repeat": [(taskId) => change(f, "alex", taskId, { dueDay: TODAY, repeats: { every: "week", from: "due", timeZone: "UTC" } }), expect.stringMatching(/^This Task repeats/)],
      "deleted it": [(taskId) => f.as.alex.mutation(api.tasks.remove, { taskId, version: 1 }), NO_SUCH_TASK],
    };
    for (const [what, [happen, said]] of Object.entries(MEANWHILE)) {
      const taskId = await sams(f, { ownerId: f.ids.sam });
      await happen(taskId);
      const before = await everything(f.t);
      expect([what, await refusal(make(f, taskId))]).toEqual([what, said]);
      expect(await everything(f.t)).toBe(before);
    }
    expect(await chores(f)).toEqual([]);
  });

  it("when its Project is shown to others since", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "shed", { ownerId: f.ids.pat, shownTo: "everyone" });
    const taskId = await sams(f, { projectId, shownTo: undefined });
    await f.t.run(async (ctx) => await ctx.db.patch("projects", projectId, { shownTo: "parents" }));
    await expectRefusal(f, () => make(f, taskId), CHANGED);
    await make(f, taskId, { shownTo: "parents" });
    expect(await chores(f)).toHaveLength(1);
  });

  it("when what is sent is no Chore", async () => {
    const f = await everybody();
    const taskId = await sams(f);
    const TABLE: [Partial<Record<keyof MakeChore, unknown>>, string][] = [
      [{ title: " " }, "A Chore needs a title"],
      [{ title: "x".repeat(101) }, "A Chore's title is at most 100 characters"],
      ...[undefined, 0, -5, 1.5, 1001, "5", NaN].map((points): [object, string] => [{ points }, "A Chore earns from 1 to 1000 Points"]),
    ];
    for (const [over, said] of TABLE) await expectRefusal(f, () => make(f, taskId, over), said);
    for (const over of [{ dueAt: "today" }, { timeZone: "Mars/Olympus" }, { version: "1" }, { taskId: undefined }]) await expectRefusal(f, () => make(f, taskId, over), expect.not.stringMatching(/^no refusal$|Mars/));
    expect(await task(f, taskId)).toMatchObject({ status: "open" });
  });

  it("when the Family has as many Chores as it may", async () => {
    const f = await everybody();
    const taskId = await sams(f);
    const row = { points: 1, repeats: "never", timeZone: "UTC", status: "open", version: 1 } as const;
    await f.t.run(async (ctx) => {
      for (let i = 0; i < MAX_OPEN_CHORES; i++) await ctx.db.insert("chores", { title: `Chore ${i}`, ...row });
    });
    await expectRefusal(f, () => make(f, taskId), "A Family has at most 200 Chores to do at once");
  });
});

describe("which Task can become one", () => {
  it("is an open one of a Child's that others than its Owner see, and the page is told of each why not", async () => {
    const f = await everybody();
    const { pat, sam } = f.ids;
    const project = async (shownTo: string) => await putProject(f, shownTo, { ownerId: pat, shownTo });
    const TABLE: [string, Partial<Row>, string | undefined, string?][] = [
      ["everyone sees it", {}, undefined],
      ["the Parents see it", { shownTo: "parents" }, undefined],
      ["the Child's own", { ownerId: sam }, undefined],
      ["in a Project", { projectId: await project("everyone"), shownTo: undefined }, undefined],
      ["Private", { shownTo: "owner" }, "This Task is Private, and everyone sees a Chore. Show it to everyone first"],
      ["shown in a way that this version does not know", { shownTo: "neighbors" }, "This Task is Private, and everyone sees a Chore. Show it to everyone first"],
      ["in a Private Project", { projectId: await project("owner"), shownTo: undefined }, "This Task is in a Private Project, and everyone sees a Chore. Take it out of the Project and show it to everyone first"],
      ["repeats", { dueDay: TODAY }, "This Task repeats, so it cannot become a Chore. Add a new Chore, which can repeat every day or every week, then delete this Task", "week"],
      // An older version takes the day away and knows nothing of the repeat.
      ["has a repeat and no day, so it does not repeat", {}, undefined, "week"],
    ];
    for (const [what, over, whyNot, every] of TABLE) {
      const taskId = await sams(f, over, every);
      const { chore, shownTo } = await read(f, taskId);
      expect([what, chore]).toEqual([what, { whyNot }]);
      expect([what, await refusal(make(f, taskId, { shownTo }))]).toEqual([what, whyNot ?? "no refusal"]);
    }
  });

  it("is none of a Parent's or of Anyone's, and none that is done: the page has nothing to say of it", async () => {
    const f = await everybody();
    for (const [over, said] of [
      [{ assigneeId: f.ids.alex }, "Only a Child does Chores. Give the Task to one first"],
      [{ assigneeId: undefined }, "Only a Child does Chores. Give the Task to one first"],
      // Nor of a Child who is no Member any more.
      [{ assigneeId: f.ids.kim }, "Only a Child does Chores. Give the Task to one first"],
      [{ status: "done", doneAt: NOW }, IS_DONE],
    ] as [Partial<Row>, string][]) {
      const taskId = await sams(f, over);
      expect((await read(f, taskId)).chore).toBeUndefined();
      await expectRefusal(f, () => make(f, taskId), said);
    }
  });

  it("is of no Child whose Access to Chores is Off", async () => {
    for (const level of ACCESS_LEVELS) {
      const f = await everybody();
      const taskId = await sams(f);
      await setChores(f, level);
      const whyNot = level === "off" ? "The Child who has this Task does not use Chores: their Access is Off" : undefined;
      expect([level, (await read(f, taskId)).chore]).toEqual([level, { whyNot }]);
      if (whyNot) await expectRefusal(f, () => make(f, taskId), whyNot);
      else expect([level, await make(f, taskId)]).toEqual([level, null]);
    }
  });

  it("is a Parent's to choose, and the refusal of anybody else says nothing of the Task", async () => {
    const f = await everybody();
    const seen = await sams(f);
    const hidden = await sams(f, { ownerId: f.ids.alex, assigneeId: f.ids.robin, shownTo: "owner" });
    for (const who of ["sam", "robin"] as const) {
      expect((await read(f, seen, who)).chore).toBeUndefined();
      for (const taskId of [seen, hidden, "no such id"]) await expectRefusal(f, () => make(f, taskId, {}, who), "Only a Parent can do this");
    }
    for (const who of NOBODY) await expectRefusal(f, () => f.as[who].mutation(api.tasks.makeChore, { taskId: seen, ...PRESS }), "Not signed in, or not a Member of this Family");
    // A Parent's own is as good as gone for the other one.
    for (const taskId of [hidden, "no such id"]) await expectRefusal(f, () => make(f, taskId), NO_SUCH_TASK);
  });
});

describe("what waits for a Parent", () => {
  it("is declined with it: the Child asked to finish a Task that is a Chore now", async () => {
    const f = await everybody();
    const taskId = await sams(f);
    await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids.sam }, area: "tasks", level: "suggest" });
    expect(await tick(f, taskId, true, "sam")).toMatchObject({ status: "proposed" });
    await make(f, taskId);
    expect(await waiting(f)).toEqual([]);
    expect(await f.t.run(async (ctx) => (await ctx.db.query("proposals").collect()).map(({ status }) => status))).toEqual(["declined"]);
    // Asked after that, to have it back.
    await expectRefusal(f, () => tick(f, taskId, false, "sam"), NOT_YET);
  });

  it("cannot open the Task again when it asked before", async () => {
    const f = await everybody();
    const taskId = await sams(f, { status: "done", doneAt: NOW });
    await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids.sam }, area: "tasks", level: "suggest" });
    await tick(f, taskId, false, "sam");
    await tick(f, taskId, false);
    await make(f, taskId);
    // The ask was about the Task before, and went with it.
    expect(await waiting(f)).toEqual([]);
    expect(await task(f, taskId)).toMatchObject({ status: "done" });
  });
});

describe("the way back", () => {
  const start = async () => {
    const f = await everybody();
    const taskId = await sams(f);
    await make(f, taskId);
    const [{ _id: choreId }] = await chores(f);
    return { f, taskId, choreId };
  };

  it("is not an untick, which would leave both to do: whoever tries is told so", async () => {
    const { f, taskId, choreId } = await start();
    for (const who of PEOPLE) {
      expect((await read(f, taskId, who)).isChore).toBe(true);
      await expectRefusal(f, () => tick(f, taskId, false, who), expect.stringMatching(who === "robin" ? /./ : /^This Task is a Chore now/));
    }
    // The list of done ones says it too, and of no other one.
    const other = await sams(f, { status: "done", doneAt: NOW });
    const done = (await f.as.sam.query(api.tasks.list, { whose: "mine", limit: 50 })).done;
    expect(done.map(({ _id, isChore }) => [_id, isChore]).sort()).toEqual([[taskId, true], [other, false]].sort());
    // To tick it again, or a subtask of it, is no harm.
    expect(await tick(f, taskId, true)).toEqual({ status: "applied" });
    expect(await f.as.sam.mutation(api.tasks.tick, { taskId, subtaskId: "one", done: true })).toEqual({ status: "applied" });
    // Nor while it waits to be confirmed.
    await f.as.sam.mutation(api.chores.markDone, { choreId });
    await expectRefusal(f, () => tick(f, taskId, false), NOT_YET);
    await f.as.pat.mutation(api.chores.sendBack, { choreId });
    await expectRefusal(f, () => tick(f, taskId, false), NOT_YET);
  });

  it("is to delete the Chore, then to open the Task, which can become one again", async () => {
    const { f, taskId, choreId } = await start();
    await f.as.alex.mutation(api.chores.remove, { choreId, version: 1 });
    expect((await read(f, taskId)).isChore).toBe(false);
    expect(await tick(f, taskId, false, "sam")).toEqual({ status: "applied" });
    expect(await task(f, taskId)).toMatchObject({ status: "open" });
    expect(await made(f)).toEqual([]);
    await make(f, taskId, { version: 2 });
    const [again] = await chores(f);
    expect(await made(f)).toEqual([expect.objectContaining({ taskId, choreId: again._id })]);
  });

  it("is not for a press from before it: nothing comes of that, whatever became of the Chore", async () => {
    const ENDS: Record<string, (f: Family, choreId: Id<"chores">) => Promise<unknown>> = {
      deleted: async (f, choreId) => await f.as.pat.mutation(api.chores.remove, { choreId, version: 1 }),
      confirmed: async (f, choreId) => await f.as.pat.mutation(api.chores.confirm, { choreId }),
    };
    for (const [what, end] of Object.entries(ENDS)) {
      const { f, taskId, choreId } = await start();
      await end(f, choreId);
      // There is no Chore to do, so the answer is not that there is one.
      for (const who of ["pat", "alex"] as const) await expectRefusal(f, () => make(f, taskId, {}, who), IS_DONE);
      await tick(f, taskId, false);
      for (const who of ["pat", "alex"] as const) await expectRefusal(f, () => make(f, taskId, {}, who), CHANGED);
      expect([what, (await chores(f)).filter(({ status }) => status === "open")]).toEqual([what, []]);
    }
  });

  it("is open again once the Chore is confirmed", async () => {
    const { f, taskId, choreId } = await start();
    await f.as.pat.mutation(api.chores.confirm, { choreId });
    expect((await read(f, taskId)).isChore).toBe(false);
    expect(await tick(f, taskId, false)).toEqual({ status: "applied" });
    expect(await points(f)).toEqual({ Sam: 5, Robin: 0 });
  });

  it("stays shut while the Chore repeats, however often one is confirmed, and is open after its last one", async () => {
    const { f, taskId, choreId } = await start();
    const latest = async () => (await chores(f)).filter(({ status }) => status !== "confirmed");
    const setRepeats = async (chore: { _id: Id<"chores">; version: number }, repeats: "never" | "weekly") =>
      await f.as.pat.mutation(api.chores.edit, { choreId: chore._id, version: chore.version, title: PRESS.title, points: 5, dueAt: NOW + HOUR, repeats, timeZone: "UTC", assigneeId: f.ids.sam });
    await setRepeats({ _id: choreId, version: 1 }, "weekly");
    for (const times of [1, 2]) {
      const [chore] = await latest();
      await f.as.pat.mutation(api.chores.confirm, { choreId: chore._id });
      expect(await latest()).toHaveLength(1);
      expect([times, (await read(f, taskId)).isChore]).toEqual([times, true]);
      await expectRefusal(f, () => tick(f, taskId, false), NOT_YET);
    }
    expect(await made(f)).toEqual([expect.objectContaining({ taskId, choreId: (await latest())[0]._id })]);
    await setRepeats((await latest())[0], "never");
    await f.as.pat.mutation(api.chores.confirm, { choreId: (await latest())[0]._id });
    expect(await latest()).toEqual([]);
    expect(await tick(f, taskId, false)).toEqual({ status: "applied" });
  });

  it("is to delete the one that is to be done now, when the Chore repeats", async () => {
    const { f, taskId, choreId } = await start();
    // One that has nothing to do with a Task repeats beside it.
    await f.as.pat.mutation(api.chores.add, { title: "Water the plants", points: 2, dueAt: NOW + HOUR, repeats: "daily", timeZone: "UTC", assigneeId: f.ids.sam });
    await f.t.run(async (ctx) => await ctx.db.patch("chores", choreId, { repeats: "daily", dueAt: NOW + HOUR }));
    for (const chore of await chores(f)) await f.as.pat.mutation(api.chores.confirm, { choreId: chore._id });
    expect(await made(f)).toHaveLength(1);
    const next = (await chores(f)).find(({ title, status }) => title === PRESS.title && status === "open")!;
    await f.as.pat.mutation(api.chores.remove, { choreId: next._id, version: 1 });
    expect(await tick(f, taskId, false)).toEqual({ status: "applied" });
  });

  it("leaves the Chore alone when the Task is changed or deleted", async () => {
    const { f, taskId } = await start();
    await change(f, "pat", taskId, { title: "Bins", assigneeId: f.ids.robin });
    expect((await read(f, taskId)).isChore).toBe(true);
    const before = await chores(f);
    await f.as.pat.mutation(api.tasks.remove, { taskId, version: 3 });
    expect(await chores(f)).toEqual(before);
    expect(await made(f)).toEqual([]);
  });

  it("works for a Task that a version from before this opened again, which left its row", async () => {
    const { f, taskId, choreId } = await start();
    await f.t.run(async (ctx) => await ctx.db.patch("tasks", taskId, { status: "open", doneAt: undefined, doneById: undefined }));
    await make(f, taskId, { version: 2 });
    expect(await made(f)).toEqual([expect.objectContaining({ taskId, choreId: expect.not.stringContaining(choreId) })]);
    expect((await read(f, taskId)).isChore).toBe(true);
  });

  it("stays the same when the Child is removed: the Chore is any Child's then, as all of theirs", async () => {
    const { f, taskId } = await start();
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    const [chore] = await chores(f);
    expect([chore.status, chore.assigneeId]).toEqual(["open", undefined]);
    await expectRefusal(f, () => tick(f, taskId, false), NOT_YET);
  });
});
