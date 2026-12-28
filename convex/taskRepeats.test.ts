// What a tick, a skip, a change and a delete do to a Task that repeats. On which
// day the next one is due is in lib/taskRepeats.test.ts, and who may do any of it
// in tasks.test.ts. All Members and Tasks are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { KEPT_DONE, type TaskRepeats } from "./lib/taskRepeats";
import { MAX_IN_PROJECT, MAX_OPEN_IN_PROJECT, MAX_OPEN_TASKS, sortAtOf } from "./lib/taskRules";
import { PROJECT_AS_TASKS, releaseTasksOf, TASKS_AT_ONCE, type AddTask } from "./lib/tasks";
import {
  add,
  all,
  approve,
  change,
  everybody,
  everything,
  form,
  lines,
  newest,
  NOW,
  put,
  putProject,
  read,
  refusal,
  rules,
  setAccess,
  TODAY,
  toldOf,
  waiting,
  type Family,
  type Person,
} from "./test.tasks";

const DAY = 24 * 60 * 60_000;
const WEEKLY: TaskRepeats = { every: "week", from: "due", timeZone: "UTC" };
const DAILY: TaskRepeats = { ...WEEKLY, every: "day" };

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

const repeating = async (f: Family, as: Person, over: Partial<AddTask> = {}) => await add(f, as, { dueDay: TODAY, repeats: WEEKLY, ...over });
const tick = async (f: Family, as: Person, taskId: string, done = true) => await f.as[as].mutation(api.tasks.tick, { taskId, done });
// The answer to a tick that finished the Task, and all of it where no next one comes.
const ticked = { status: "applied", doneAt: expect.any(Number) as number };
const skip = async (f: Family, as: Person, taskId: string) => await f.as[as].mutation(api.tasks.skip, { taskId, version: (await read(f, taskId, as)).version });
const open = async (f: Family) => (await all(f.t)).filter((task) => task.status === "open");
// Each Task by its state and by how many days from today it is due.
const days = async (f: Family) => (await all(f.t)).map((task) => [task.status, task.dueDay === undefined ? undefined : task.dueDay - TODAY]);
// How often the Task's page says that it repeats, and which one came of its tick.
const says = async (f: Family, taskId: string, as: Person = "pat") => {
  const { repeats, next } = await read(f, taskId, as);
  return [repeats?.every, next?._id];
};
const details = async (f: Family) => await f.t.run(async (ctx) => await ctx.db.query("taskDetails").collect());

describe("a tick of a Task that repeats", () => {
  it("makes the next one, with its rule, and tells when it is due", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat", { dueMinutes: 17 * 60, timeZone: "America/New_York" });
    const said = await tick(f, "sam", taskId);
    const next = await newest(f.t);
    expect(said).toEqual({ ...ticked, next: { _id: next._id, dueDay: TODAY + 7, dueMinutes: 17 * 60, timeZone: "America/New_York" } });
    expect(await days(f)).toEqual([["done", 0], ["open", 7]]);
    expect(next.sortAt).toBe(sortAtOf(next));
    expect(await read(f, next._id)).toMatchObject({ repeats: { every: "week", from: "due", firstDay: TODAY, timeZone: "America/New_York" } });
    // The done one repeats no more, and leads to the next one.
    expect([await says(f, next._id), await says(f, taskId)]).toEqual([["week", undefined], [undefined, next._id]]);
    // One line for nothing: nobody did more than tick.
    expect(await lines(f)).toEqual([]);
  });

  it("of one without a repeat makes none, and says of none", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { dueDay: TODAY });
    expect(await tick(f, "pat", taskId)).toEqual(ticked);
    expect(await tick(f, "pat", taskId, false)).toEqual({ status: "applied" });
    expect(await days(f)).toEqual([["open", 0]]);
  });

  it("makes one only: ticked twice, by all at once, and again after a lost answer", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    await Promise.all((["pat", "alex", "sam", "robin"] as const).map(async (person) => await tick(f, person, taskId)));
    const after = await everything(f.t);
    vi.setSystemTime(NOW + DAY);
    // It says the same again, for whoever did not hear it.
    expect(await tick(f, "pat", taskId)).toMatchObject({ status: "applied", next: { dueDay: TODAY + 7 } });
    expect(await everything(f.t)).toBe(after);
    expect(await days(f)).toEqual([["done", 0], ["open", 7]]);
  });

  it("makes one when a Parent says yes, and none more when it was ticked meanwhile", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    await setAccess(f, "sam", "suggest");
    expect(await tick(f, "sam", taskId)).toEqual({ status: "proposed" });
    expect(await days(f)).toEqual([["open", 0]]);
    await approve(f);
    expect(await days(f)).toEqual([["done", 0], ["open", 7]]);
    const nextId = (await newest(f.t))._id;
    await tick(f, "sam", nextId);
    await tick(f, "alex", nextId);
    await approve(f);
    expect(await days(f)).toEqual([["done", 0], ["done", 7], ["open", 14]]);
  });

  it("of a subtask makes none", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat", { subtasks: [{ title: "One" }] });
    const [one] = (await read(f, taskId)).subtasks;
    expect(await f.as.pat.mutation(api.tasks.tick, { taskId, subtaskId: one.id, done: true })).toEqual({ status: "applied" });
    expect(await days(f)).toEqual([["open", 0]]);
  });

  // A phone without a connection sends it later.
  it("from a page that was opened before somebody skipped it is not one of the next one", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    const late = async () => await f.as.sam.mutation(api.tasks.tick, { taskId, done: true, dueDay: TODAY });
    await skip(f, "alex", taskId);
    const before = await everything(f.t);
    expect(await refusal(late())).toBe("This Task changed since; look at it again");
    expect(await everything(f.t)).toBe(before);
    expect(await f.as.sam.mutation(api.tasks.tick, { taskId, done: true, dueDay: TODAY + 7 })).toMatchObject({ next: { dueDay: TODAY + 14 } });
    // Of a done one it says the same again, whatever day it names.
    expect(await late()).toMatchObject({ next: { dueDay: TODAY + 14 } });
  });

  it("from such a page is none of a subtask of the next one either, nor of one that did not repeat yet when the page was opened", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { dueDay: TODAY, subtasks: [{ title: "Glass" }] });
    const [{ id: subtaskId }] = (await read(f, taskId)).subtasks;
    await change(f, "alex", taskId, { repeats: WEEKLY });
    await skip(f, "alex", taskId);
    for (const late of [{}, { subtaskId }]) {
      expect(await refusal(f.as.sam.mutation(api.tasks.tick, { taskId, done: true, dueDay: TODAY, ...late }))).toBe("This Task changed since; look at it again");
    }
    expect(await read(f, taskId)).toMatchObject({ isDone: false, subtasksDone: 0 });
    // To open one again asks for no day.
    await f.as.sam.mutation(api.tasks.tick, { taskId, subtaskId, done: true });
    expect(await f.as.sam.mutation(api.tasks.tick, { taskId, subtaskId, done: false, dueDay: TODAY })).toMatchObject({ status: "applied" });
  });

  it("from a page with another day finishes one that does not repeat: it is the same one still", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { dueDay: TODAY });
    await change(f, "alex", taskId, { dueDay: TODAY + 3 });
    expect(await f.as.sam.mutation(api.tasks.tick, { taskId, done: true, dueDay: TODAY })).toEqual(ticked);
    expect(await days(f)).toEqual([["done", 3]]);
  });

  it("goes on when the next day is further away than a Task can be due: it is the last one", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat", { dueDay: 100_000, repeats: { ...WEEKLY, every: "year" } });
    expect(await tick(f, "pat", taskId)).toEqual(ticked);
    expect(await all(f.t)).toHaveLength(1);
    // Its tick can still be taken back.
    await tick(f, "pat", taskId, false);
    expect(await read(f, taskId)).toMatchObject({ isDone: false, repeats: { every: "year" } });
  });
});

describe("a tick taken back", () => {
  it("takes the next one along, and gives the rule back, however often", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat", { notes: "Both bins", subtasks: [{ title: "Glass" }] });
    const before = await everything(f.t);
    for (let i = 0; i < 3; i++) {
      await tick(f, "sam", taskId);
      expect(await days(f)).toEqual([["done", 0], ["open", 7]]);
      expect(await tick(f, "robin", taskId, false)).toEqual({ status: "applied" });
      expect(await everything(f.t)).toBe(before);
    }
  });

  it("goes back one at a time, and not over one that is done again since", async () => {
    const f = await everybody();
    const first = await repeating(f, "pat");
    await tick(f, "pat", first);
    const second = (await newest(f.t))._id;
    await tick(f, "pat", second);
    // The first one: the one after it is done, so it is opened alone.
    await tick(f, "pat", first, false);
    expect(await days(f)).toEqual([["open", 0], ["done", 7], ["open", 14]]);
    expect(await says(f, first)).toEqual([undefined, undefined]);
    await tick(f, "pat", first);
    expect(await days(f)).toEqual([["done", 0], ["done", 7], ["open", 14]]);
    await tick(f, "pat", second, false);
    expect(await days(f)).toEqual([["done", 0], ["open", 7]]);
    // Somebody did the second one and opened it again, so it stays.
    expect((await tick(f, "pat", first, false)).next?._id).toBe(second);
    expect(await days(f)).toEqual([["open", 0], ["open", 7]]);
  });

  it("leaves the next one that somebody touched and set back as it was", async () => {
    const setBack: Record<string, (f: Family, first: string, next: string) => Promise<unknown>> = {
      "a subtask ticked": async (f, _, next) => {
        const [{ id: subtaskId }] = (await read(f, next)).subtasks;
        for (const done of [true, false]) await f.as.sam.mutation(api.tasks.tick, { taskId: next, subtaskId, done });
      },
      "done and opened again": async (f, _, next) => {
        await tick(f, "sam", next);
        await tick(f, "sam", next, false);
      },
      // It stayed because a Child asked for it, so the page said that it does.
      "asked to be changed when this one was opened, and this one done again": async (f, first, next) => {
        await change(f, "sam", next, { title: "Both bins" });
        await tick(f, "pat", first, false);
        await approve(f, false);
        await tick(f, "pat", first);
      },
      "there when this one was opened without its day, got one and was done again": async (f, first) => {
        await change(f, "pat", first, { dueDay: undefined });
        await tick(f, "pat", first, false);
        await change(f, "pat", first, { dueDay: TODAY });
        await tick(f, "pat", first);
      },
    };
    for (const [how, touch] of Object.entries(setBack)) {
      const f = await everybody();
      const taskId = await repeating(f, "pat", { subtasks: [{ title: "Glass" }] });
      const nextId = (await tick(f, "pat", taskId)).next!._id;
      await touch(f, taskId, nextId);
      expect([how, (await tick(f, "pat", taskId, false)).next?._id]).toEqual([how, nextId]);
      expect([how, await days(f), await says(f, taskId), await says(f, nextId)]).toEqual([how, [["open", 0], ["open", 7]], [undefined, nextId], ["week", undefined]]);
      // The one after it is a new one, that nobody touched.
      const after = (await tick(f, "pat", nextId)).next!._id;
      await tick(f, "pat", nextId, false);
      expect([how, (await all(f.t)).some(({ _id }) => _id === after)]).toEqual([how, false]);
    }
  });

  it("leaves the last one of all, that somebody did, also when they opened it again", async () => {
    for (const [isOpen, isKnown] of [[false, true], [true, true], [true, false]]) {
      const f = await everybody();
      const taskId = await repeating(f, "pat", { dueDay: 99_999, repeats: DAILY });
      const last = (await tick(f, "pat", taskId)).next!._id;
      // Or it is the last one because this code does not know the rule.
      if (!isKnown) await f.t.run(async (ctx) => await ctx.db.patch("taskRepeats", (await ctx.db.query("taskRepeats").first())!._id, { every: "full moon" }));
      expect(await tick(f, "sam", last)).toEqual(ticked);
      if (isOpen) await tick(f, "sam", last, false);
      expect((await tick(f, "pat", taskId, false)).next?._id).toBe(last);
      expect((await all(f.t)).map(({ status }) => status)).toEqual(["open", isOpen ? "open" : "done"]);
    }
  });

  // A version from before Tasks repeat changes the Task, and nothing of its repeat.
  it("leaves the next one that such a version ticked, or a subtask of it", async () => {
    for (const fields of [{ status: "done" as const, doneAt: NOW }, { subtasksDone: 1 }]) {
      const f = await everybody();
      const taskId = await repeating(f, "pat", { subtasks: [{ title: "Glass" }] });
      const next = (await tick(f, "pat", taskId)).next!._id;
      await f.t.run(async (ctx) => await ctx.db.patch("tasks", next, fields));
      expect((await tick(f, "pat", taskId, false)).next?._id).toBe(next);
    }
  });

  it("leaves the next one that somebody touched, says so, and a second tick makes no third", async () => {
    const touched: Record<string, (f: Family, next: string) => Promise<unknown>> = {
      changed: async (f, next) => await change(f, "alex", next, { title: "Both bins" }),
      "a subtask ticked": async (f, next) => await f.as.sam.mutation(api.tasks.tick, { taskId: next, subtaskId: (await read(f, next)).subtasks[0].id, done: true }),
      skipped: async (f, next) => await skip(f, "alex", next),
      done: async (f, next) => await tick(f, "sam", next),
      "asked to be changed": async (f, next) => await change(f, "sam", next, { title: "Both bins" }),
      "its repeat ended": async (f, next) => await change(f, "alex", next, { repeats: null }),
    };
    for (const [how, touch] of Object.entries(touched)) {
      const f = await everybody();
      const taskId = await repeating(f, "pat", { subtasks: [{ title: "Glass" }] });
      const nextId = (await tick(f, "pat", taskId)).next!._id;
      await touch(f, nextId);
      // Which Task has which rule.
      const given = async () => (await rules(f.t)).map(({ isTouched: _, ...rule }) => rule);
      const [count, repeats] = [(await all(f.t)).length, await given()];
      const said = await tick(f, "pat", taskId, false);
      // Where the rule is gone, or on a later one, nothing ties the two together.
      expect([how, said.next?._id]).toEqual([how, how === "done" || how === "its repeat ended" ? undefined : nextId]);
      const { isDone, repeats: rule } = await read(f, taskId);
      expect([how, isDone, rule]).toEqual([how, false, undefined]);
      await tick(f, "pat", taskId);
      expect([how, (await all(f.t)).length, await given()]).toEqual([how, count, repeats]);
    }
  });

  it("leaves the next one when this one went elsewhere meanwhile, or lost its day", async () => {
    for (const over of ["into a project", "to another project", "narrower", "no day"] as const) {
      const f = await everybody();
      const [projectId, other] = [await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "parents" }), await putProject(f, "garden", { ownerId: f.ids.pat, shownTo: "parents" })];
      const taskId = await repeating(f, "pat", over === "to another project" ? { projectId: other, shownTo: "parents" } : {});
      await tick(f, "pat", taskId);
      await change(f, "pat", taskId, over.endsWith("project") ? { projectId, sectionId: "buy", shownTo: "parents" } : over === "narrower" ? { shownTo: "owner" } : { dueDay: undefined });
      await tick(f, "pat", taskId, false);
      expect([over, (await open(f)).map((task) => task.title)]).toEqual([over, ["Buy milk", "Buy milk"]]);
    }
  });

  it("gives such a one a rule of its own when somebody lets it repeat, and the other goes on", async () => {
    const f = await everybody();
    const first = await repeating(f, "pat");
    const second = (await tick(f, "pat", first)).next!._id;
    await change(f, "pat", second, { title: "Other" });
    await tick(f, "pat", first, false);
    await change(f, "pat", first, { repeats: DAILY });
    // It is none of the done ones of the other any more, which go one day.
    expect((await rules(f.t)).map(({ taskId, done }) => [taskId, done])).toEqual([[second, []], [first, []]]);
    await tick(f, "pat", first);
    await tick(f, "pat", second);
    expect((await open(f)).map((task) => [task.title, task.dueDay! - TODAY])).toEqual([["Buy milk", 1], ["Other", 14]]);
    await tick(f, "pat", first, false);
    await tick(f, "pat", second, false);
    expect((await open(f)).map((task) => [task.title, task.dueDay! - TODAY])).toEqual([["Buy milk", 0], ["Other", 7]]);
  });

  // Two done, then the first one opened again: the ways on from there.
  const reopened = async (f: Family) => {
    const first = await repeating(f, "pat");
    const second = (await tick(f, "pat", first)).next!._id;
    await tick(f, "pat", second);
    await tick(f, "pat", first, false);
    return { first, second };
  };

  it("deletes none that is open again since: neither of the two is the next one of the other any more", async () => {
    const f = await everybody();
    const { first, second } = await reopened(f);
    await tick(f, "pat", second, false);
    expect(await days(f)).toEqual([["open", 0], ["open", 7]]);
    await tick(f, "pat", first);
    await tick(f, "pat", first, false);
    expect(await days(f)).toEqual([["open", 0], ["open", 7]]);
    expect((await rules(f.t)).map(({ taskId }) => taskId)).toEqual([second]);
  });

  it("deletes none that is open again since, also when the first one was done again before that", async () => {
    const f = await everybody();
    const { first, second } = await reopened(f);
    vi.setSystemTime(NOW + 60_000);
    await tick(f, "pat", first);
    await tick(f, "pat", second, false);
    await tick(f, "pat", first, false);
    expect(await days(f)).toEqual([["open", 0], ["open", 7]]);
    expect([await says(f, first), await says(f, second)]).toEqual([[undefined, undefined], ["week", undefined]]);
  });

  it("goes back in one series alone when the one before has a rule of its own by now", async () => {
    for (const isTicked of [false, true]) {
      const f = await everybody();
      const { first, second } = await reopened(f);
      await change(f, "pat", first, { repeats: DAILY });
      if (isTicked) await tick(f, "pat", first);
      await tick(f, "pat", second, false);
      if (!isTicked) await tick(f, "pat", first);
      // Its page opens, and its own tick can be taken back.
      expect((await read(f, first)).next).toMatchObject({ dueDay: TODAY + 1 });
      await tick(f, "pat", first, false);
      expect((await open(f)).map(({ _id }) => _id)).toEqual([first, second]);
      expect([await says(f, first), await says(f, second)]).toEqual([["day", undefined], ["week", undefined]]);
    }
  });

  it("says of no next one that the caller may not see", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    const nextId = (await tick(f, "sam", taskId)).next!._id;
    await change(f, "pat", nextId, { shownTo: "owner" });
    expect(await says(f, taskId, "sam")).toEqual([undefined, undefined]);
    expect(await tick(f, "sam", taskId, false)).toEqual({ status: "applied" });
    expect(await says(f, taskId, "pat")).toEqual([undefined, nextId]);
  });
});

describe("the next one", () => {
  it("takes along the title, notes, subtasks unticked, who it is for, who sees it, its Owner, its Project and section", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "parents" });
    const taskId = await repeating(f, "alex", { title: "Water the plants", notes: "Not the cactus", assigneeId: f.ids.pat, projectId, sectionId: "do", shownTo: "parents", subtasks: [{ title: "Hall" }, { title: "Kitchen" }] });
    const [hall] = (await read(f, taskId)).subtasks;
    await f.as.pat.mutation(api.tasks.tick, { taskId, subtaskId: hall.id, done: true });
    await tick(f, "pat", taskId);
    const [done, next] = await all(f.t);
    const { _id, _creationTime, dueDay, sortAt, subtasksDone, status, doneAt, doneById, ...same } = done;
    expect(next).toMatchObject({ ...same, status: "open", subtasksDone: 0, dueDay: dueDay! + 7 });
    expect([subtasksDone, status, doneById, next.doneAt, next.doneById]).toEqual([1, "done", f.ids.pat, undefined, undefined]);
    const [before, after] = await details(f);
    expect(after).toMatchObject({ taskId: next._id, notes: "Not the cactus", subtasks: [{ title: "Hall", done: false }, { title: "Kitchen", done: false }] });
    expect(before.subtasks.map((s) => s.done)).toEqual([true, false]);
    expect(after.subtasks.map((s) => s.id)).not.toEqual(before.subtasks.map((s) => s.id));
    expect(await f.t.run(async (ctx) => await ctx.db.get("projects", projectId))).toMatchObject({ openCount: 1, doneCount: 1 });
  });

  it("is Private when this one is, and in a word that this code does not know, too", async () => {
    const f = await everybody();
    for (const shownTo of ["owner", "neighbors"]) {
      const taskId = await put(f, shownTo, { ownerId: f.ids.pat, dueDay: TODAY, shownTo }, "week");
      await tick(f, "pat", taskId);
      const next = await newest(f.t);
      expect(next.shownTo).toBe(shownTo);
      for (const person of ["alex", "sam", "robin"] as const) expect(await refusal(read(f, next._id, person))).toBe("There is no such Task, or you may not open it");
    }
  });

  it("goes by what happened to this one: its Project was made narrower, and whoever it was given to sees it no more", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone" });
    const taskId = await repeating(f, "pat", { projectId, assigneeId: f.ids.sam });
    await f.as.pat.mutation(api.projects.change, { projectId, version: 1, name: "Home", color: "teal", sections: [], shownTo: "owner", ...(await toldOf(f, projectId)) });
    await tick(f, "pat", taskId);
    const next = await newest(f.t);
    expect([next.status, next.ownerId, next.assigneeId, next.projectId, next.shownTo]).toEqual(["open", f.ids.pat, undefined, projectId, undefined]);
    expect((await f.as.alex.query(api.tasks.list, { whose: "everyone", limit: 50 })).tasks).toEqual([]);
  });

  it("is there in a finished Project, on no list, and comes back when that is opened again", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone" });
    const taskId = await repeating(f, "pat", { projectId });
    await f.as.pat.mutation(api.projects.finish, { projectId, finished: true });
    const listed = async () => (await f.as.sam.query(api.tasks.list, { whose: "everyone", limit: 50 })).tasks.length;
    await tick(f, "pat", taskId);
    expect([(await open(f)).length, await listed()]).toEqual([1, 0]);
    await f.as.pat.mutation(api.projects.finish, { projectId, finished: false });
    expect(await listed()).toBe(1);
  });

  it("goes with its Project when that is deleted, and with a Member who leaves when it is Private: no rule stays", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone" });
    await tick(f, "pat", await repeating(f, "pat", { projectId }));
    await tick(f, "sam", await repeating(f, "sam", { shownTo: "owner" }));
    await f.as.pat.mutation(api.projects.remove, { projectId, version: 1, ...(await toldOf(f, projectId)) });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect([await all(f.t), await rules(f.t), await details(f)]).toEqual([[], [], []]);
  });

  it("is no more open Tasks than before, so no limit refuses a tick", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone", openCount: MAX_OPEN_IN_PROJECT - 1 });
    const inIt = await repeating(f, "pat", { projectId });
    await f.t.run(async (ctx) => {
      const row = { title: "Other", ownerId: f.ids.pat, shownTo: "everyone", status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: 1, version: 1 };
      for (let i = 1; i < MAX_OPEN_TASKS; i++) await ctx.db.insert("tasks", row);
    });
    const outside = await put(f, "outside", { ownerId: f.ids.pat, shownTo: "everyone", dueDay: TODAY }, "week");
    expect(await tick(f, "pat", inIt)).toMatchObject({ next: { dueDay: TODAY + 7 } });
    expect(await tick(f, "pat", outside)).toMatchObject({ next: { dueDay: TODAY + 7 } });
  });
});

describe("the rule goes where its Task goes", () => {
  // Pat's Project with one that repeats in it, done once.
  const inHome = async (f: Family, author: Person, over: Partial<AddTask> = {}) => {
    const projectId = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone" });
    const done = await repeating(f, author, { projectId, subtasks: [{ title: "Paper" }], ...over });
    await tick(f, author, done);
    return { projectId, done, open: (await newest(f.t))._id };
  };
  const showTo = async (f: Family, projectId: Id<"projects">, shownTo: "owner" | "parents" | "everyone", tasks: number) =>
    await f.as.pat.mutation(api.projects.change, { projectId, version: 1, name: "Home", color: "teal", sections: [], shownTo, ...(await toldOf(f, projectId)), tasks });
  const whoSee = async (f: Family, taskId: string) => {
    const each = await Promise.all((["pat", "alex", "sam", "robin"] as const).map(async (person) => ((await refusal(read(f, taskId, person))) === "no refusal" ? [person] : [])));
    return each.flat();
  };
  const ruleOn = async (f: Family) => (await rules(f.t)).map(({ taskId, every }) => [taskId, every]);
  const settle = async (f: Family) => await f.t.finishAllScheduledFunctions(vi.runAllTimers);

  it.each([
    { author: "alex", shownTo: "parents", see: ["pat", "alex"] },
    { author: "sam", shownTo: "owner", see: ["pat", "alex", "sam"] },
  ] as const)("out of a Project that $author no longer sees, and the next one is seen by the same people", async ({ author, shownTo, see }) => {
    const f = await everybody();
    const { projectId, open: left } = await inHome(f, author);
    expect(await skip(f, "robin", left)).toMatchObject({ status: "proposed" });
    await showTo(f, projectId, "owner", 2);
    expect(await waiting(f)).toEqual([]);
    expect(await ruleOn(f)).toEqual([[left, "week"]]);
    expect(await whoSee(f, left)).toEqual(see);
    expect(await tick(f, author, left)).toMatchObject({ next: { dueDay: TODAY + 14 } });
    const next = await newest(f.t);
    expect([next.ownerId, next.projectId, next.sectionId, next.shownTo]).toEqual([f.ids[author], undefined, undefined, shownTo]);
    expect(await whoSee(f, next._id)).toEqual(see);
    expect(await ruleOn(f)).toEqual([[next._id, "week"]]);
    expect(await f.t.run(async (ctx) => await ctx.db.get("projects", projectId))).toMatchObject({ openCount: 0, doneCount: 0 });
  });

  it("and a tick from before it left, taken back, leaves both", async () => {
    const f = await everybody();
    const { projectId, done, open: left } = await inHome(f, "alex");
    await showTo(f, projectId, "owner", 2);
    expect(await tick(f, "alex", done, false)).toMatchObject({ next: { _id: left } });
    expect(await days(f)).toEqual([["open", 0], ["open", 7]]);
    expect(await ruleOn(f)).toEqual([[left, "week"]]);
  });

  it("and stays in a Project whose author still sees it", async () => {
    const f = await everybody();
    const { projectId, open: stays } = await inHome(f, "alex");
    await showTo(f, projectId, "parents", 2);
    await tick(f, "alex", stays);
    const next = await newest(f.t);
    expect([next.projectId, await whoSee(f, next._id)]).toEqual([projectId, ["pat", "alex"]]);
  });

  it("and a tick meanwhile is one Task more than the caller was told: who sees the Project stays, and so does the Project", async () => {
    const f = await everybody();
    const { projectId, open: ticked } = await inHome(f, "alex");
    await tick(f, "sam", ticked);
    const before = await everything(f.t);
    const changed = "This Project changed since; look at it again";
    expect(await refusal(showTo(f, projectId, "owner", 2))).toBe(changed);
    expect(await refusal(f.as.pat.mutation(api.projects.remove, { projectId, version: 1, tasks: 2 }))).toBe(changed);
    expect(await everything(f.t)).toBe(before);
    expect(await showTo(f, projectId, "owner", 3)).toEqual({ status: "applied" });
  });

  it("and away with a Project that is deleted: nobody can tick it before the rest is", async () => {
    const f = await everybody();
    const { projectId, open: gone } = await inHome(f, "alex");
    await f.as.pat.mutation(api.projects.remove, { projectId, version: 1, ...(await toldOf(f, projectId)) });
    expect(await refusal(tick(f, "alex", gone))).toBe("There is no such Task, or you may not open it");
    await settle(f);
    expect([await all(f.t), await rules(f.t)]).toEqual([[], []]);
  });

  it("and out of the Private Project of a Child who leaves, when a Parent added it; the Child's own go, with their rules", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "secret", { ownerId: f.ids.sam, shownTo: "owner" });
    const alexs = await repeating(f, "alex", { projectId, shownTo: "owner", assigneeId: f.ids.sam });
    await repeating(f, "sam", { projectId, shownTo: "owner" });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    await settle(f);
    expect(await ruleOn(f)).toEqual([[alexs, "week"]]);
    await tick(f, "alex", alexs);
    const next = await newest(f.t);
    expect([next.ownerId, next.projectId, next.shownTo, next.assigneeId]).toEqual([f.ids.alex, undefined, "parents", undefined]);
    expect(await whoSee(f, next._id)).toEqual(["pat", "alex"]);
    expect(await all(f.t)).toHaveLength(2);
  });

  it("and away with the Private ones of a Member who has more than one run deletes", async () => {
    const f = await everybody();
    for (let i = 0; i < TASKS_AT_ONCE; i++) await put(f, `done${i}`, { ownerId: f.ids.sam, shownTo: "owner", status: "done", doneAt: NOW });
    const last = await repeating(f, "sam", { shownTo: "owner" });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    // The first run is over, and this one waits for the next: for nobody.
    expect((await all(f.t)).map((task) => task._id)).toEqual([last]);
    expect(await refusal(tick(f, "pat", last))).toBe("There is no such Task, or you may not open it");
    await settle(f);
    expect([await all(f.t), await rules(f.t)]).toEqual([[], []]);
  });

  // A Member who leaves much behind: one Task changes in each run here, and the
  // Family goes on meanwhile.
  const leaving = async (f: Family, inProject = false) => {
    const run = async () =>
      await f.t.run(async (ctx) => {
        const pat = (await ctx.db.get("members", f.ids.pat))!;
        return await releaseTasksOf(ctx, { _id: f.ids.sam, role: "child" }, pat, inProject ? PROJECT_AS_TASKS + 1 : 1);
      });
    await f.t.run(async (ctx) => await ctx.db.delete("members", f.ids.sam));
    const rest = async () => {
      for (let runs = 0; (await run()) <= 0; runs++) if (runs > 20) throw new Error("It never ends");
    };
    return { run, rest };
  };
  const ofPatForAnyone = async (f: Family) => expect((await all(f.t)).every((task) => task.ownerId === f.ids.pat && task.assigneeId === undefined)).toBe(true);

  it.each([{ inProject: false }, { inProject: true }])("and to the Parent when its Owner leaves in many runs, also when it is ticked between two (in a Project: $inProject)", async ({ inProject }) => {
    const f = await everybody();
    const projectId = inProject ? await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone" }) : undefined;
    const first = await repeating(f, "sam", { projectId, assigneeId: f.ids.sam });
    await tick(f, "sam", first);
    const second = (await newest(f.t))._id;
    const { run, rest } = await leaving(f, inProject);
    await run();
    // The done one is Pat's by now, and the open one is nobody's.
    expect((await all(f.t)).map((task) => task.ownerId)).toEqual([f.ids.pat, f.ids.sam]);
    expect(await tick(f, "alex", second)).toMatchObject({ next: { dueDay: TODAY + 14 } });
    const third = (await newest(f.t))._id;
    await rest();
    await ofPatForAnyone(f);
    expect(await ruleOn(f)).toEqual([[third, "week"]]);
    expect(await days(f)).toEqual([["done", 0], ["done", 7], ["open", 14]]);
    expect(await whoSee(f, third)).toEqual(["pat", "alex", "robin"]);
  });

  it("and back to the done one when its tick is taken back between two runs", async () => {
    const f = await everybody();
    const first = await repeating(f, "sam", { assigneeId: f.ids.sam });
    await tick(f, "sam", first);
    const { run, rest } = await leaving(f);
    await run();
    await tick(f, "alex", first, false);
    await rest();
    await ofPatForAnyone(f);
    expect([await days(f), await ruleOn(f)]).toEqual([[["open", 0]], [[first, "week"]]]);
  });

  it("and to another Project only by whoever says who sees the Task: else neither moves", async () => {
    const f = await everybody();
    const hidden = await putProject(f, "hidden", { ownerId: f.ids.pat, shownTo: "parents" });
    const wide = await putProject(f, "wide", { ownerId: f.ids.pat, shownTo: "everyone" });
    const taskId = await repeating(f, "pat", { projectId: hidden, shownTo: "parents" });
    const before = await everything(f.t);
    const move = { projectId: wide, shownTo: "everyone" as const, repeats: DAILY };
    expect(await refusal(change(f, "alex", taskId, move))).toBe("Only the Owner says who sees this Task");
    expect(await everything(f.t)).toBe(before);
    await change(f, "pat", taskId, move);
    expect(await ruleOn(f)).toEqual([[taskId, "day"]]);
    await tick(f, "pat", taskId);
    expect(await newest(f.t)).toMatchObject({ projectId: wide, dueDay: TODAY + 1 });
  });
});

describe("the done ones of a rule", () => {
  // Ticks the open one, one day after the other.
  const live = async (f: Family, times: number) => {
    for (let i = 0; i < times; i++) {
      await tick(f, "pat", (await open(f)).at(-1)!._id);
      vi.setSystemTime(Date.now() + DAY);
    }
  };

  it(`are the last ${KEPT_DONE}: an older one goes, with its notes, and nothing else does`, async () => {
    const f = await everybody();
    const other = await add(f, "pat", { title: "Other" });
    await tick(f, "pat", other);
    await repeating(f, "pat", { repeats: DAILY, notes: "Both bins" });
    await live(f, KEPT_DONE);
    expect(await all(f.t)).toHaveLength(KEPT_DONE + 2);
    await live(f, 5);
    const kept = (await all(f.t)).filter((task) => task._id !== other);
    expect(kept.map((task) => task.dueDay! - TODAY)).toEqual(Array.from({ length: KEPT_DONE + 1 }, (_, i) => i + 5));
    expect(await details(f)).toHaveLength(KEPT_DONE + 1);
    expect((await rules(f.t))[0].done).toHaveLength(KEPT_DONE);
    expect((await all(f.t)).some((task) => task._id === other)).toBe(true);
  });

  it("leave alone one that somebody opened again, and miss none that somebody deleted", async () => {
    const f = await everybody();
    const first = await repeating(f, "pat", { repeats: DAILY });
    await live(f, 3);
    const second = (await all(f.t))[1]._id;
    await tick(f, "pat", first, false);
    await f.as.pat.mutation(api.tasks.remove, { taskId: second, version: 1 });
    expect(await rules(f.t)).toHaveLength(1);
    await live(f, KEPT_DONE + 1);
    expect((await open(f)).map((task) => task.dueDay! - TODAY)).toEqual([0, KEPT_DONE + 4]);
  });

  it("leave alone one that was opened again and is done by a rule of its own", async () => {
    const f = await everybody();
    const first = await repeating(f, "pat", { repeats: DAILY });
    await live(f, 3);
    await tick(f, "pat", first, false);
    await change(f, "pat", first, { repeats: { ...WEEKLY, every: "year" } });
    await tick(f, "pat", first);
    for (let i = 0; i < KEPT_DONE; i++) await tick(f, "pat", (await rules(f.t))[0].taskId);
    // Those of the first and the second day after it are gone.
    expect((await days(f)).map(([, day]) => day).slice(0, 4)).toEqual([0, 3, 365, 4]);
    expect((await read(f, first)).next).toMatchObject({ dueDay: TODAY + 365 });
  });

  it("leave alone one that was opened and done again, whatever became of the one after it", async () => {
    for (const [after, left] of [["done", [0, 3]], ["open again", [0, 1, 3]], ["done again too", [0, 1, 3]], ["deleted", [0, 3]]] as const) {
      vi.setSystemTime(NOW);
      const f = await everybody();
      const first = await repeating(f, "pat", { repeats: DAILY });
      await live(f, 3);
      const second = (await all(f.t))[1]._id;
      await tick(f, "pat", first, false);
      await tick(f, "pat", first);
      vi.setSystemTime(Date.now() + 60_000);
      if (after === "open again" || after === "done again too") await tick(f, "pat", second, false);
      if (after === "done again too") await tick(f, "pat", second);
      if (after === "deleted") await f.as.pat.mutation(api.tasks.remove, { taskId: second, version: 1 });
      for (let i = 0; i < KEPT_DONE; i++) await tick(f, "pat", (await rules(f.t))[0].taskId);
      expect([after, (await days(f)).map(([, day]) => day).slice(0, left.length)]).toEqual([after, left]);
    }
  });

  it("leave alone one that was opened and done again before the next one was done, with what was written in it", async () => {
    const f = await everybody();
    const first = await repeating(f, "pat", { repeats: DAILY });
    const second = (await tick(f, "pat", first)).next!._id;
    await change(f, "pat", second, { title: "Both bins" });
    vi.setSystemTime(NOW + 60_000);
    await tick(f, "pat", first, false);
    await change(f, "pat", first, { notes: "The lid is broken" });
    await tick(f, "pat", first);
    vi.setSystemTime(NOW + DAY);
    await live(f, KEPT_DONE + 2);
    expect(await read(f, first)).toMatchObject({ isDone: true, notes: "The lid is broken" });
    expect(await refusal(read(f, second))).toBe("There is no such Task, or you may not open it");
  });

  it("leave alone one that is Private by now, or in another Project: whoever ticks may not see it", async () => {
    for (const place of ["owner alone", "into a Project", "from one Project to another"]) {
      const f = await everybody();
      const [projectId, home] = [await putProject(f, "secret", { ownerId: f.ids.pat, shownTo: "owner" }), await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone" })];
      const first = await repeating(f, "pat", { repeats: DAILY, ...(place === "from one Project to another" && { projectId: home }) });
      await live(f, 1);
      await change(f, "pat", first, { shownTo: "owner", ...(place !== "owner alone" && { projectId }) });
      await live(f, KEPT_DONE - 1);
      await tick(f, "sam", (await open(f))[0]._id);
      expect([place, (await read(f, first)).isDone, (await rules(f.t))[0].done.length]).toEqual([place, true, KEPT_DONE]);
    }
  });

  it("stay in a finished Project when the repeat goes on elsewhere", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone" });
    await repeating(f, "pat", { projectId, repeats: DAILY });
    await live(f, 5);
    await change(f, "pat", (await open(f))[0]._id, { projectId: null, shownTo: "everyone" });
    await f.as.pat.mutation(api.projects.finish, { projectId, finished: true });
    await live(f, KEPT_DONE + 5);
    expect(await f.t.run(async (ctx) => await ctx.db.get("projects", projectId))).toMatchObject({ openCount: 0, doneCount: 5 });
    expect(await all(f.t)).toHaveLength(5 + KEPT_DONE + 1);
  });

  // Whoever shows a Project to others says for how many Tasks, and for which.
  describe("and the Tasks of their Project", () => {
    const show = async (f: Family, projectId: Id<"projects">, told: { tasks: number; which: string }) =>
      await f.as.pat.mutation(api.projects.change, { projectId, version: 1, name: "Home", color: "teal", sections: [], shownTo: "everyone", ...told });

    it("are as many after a tick from the 30th on, one of the same series and author in the place of another: the question is asked again", async () => {
      const f = await everybody();
      const projectId = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "parents" });
      await repeating(f, "alex", { projectId, shownTo: "parents", repeats: DAILY, notes: "Both bins" });
      const other = await add(f, "alex", { title: "Other", projectId, shownTo: "parents" });
      await tick(f, "alex", other);
      const what = async () => (await all(f.t)).map(({ title, ownerId, assigneeId, hasNotes }) => [title, ownerId, assigneeId, hasNotes].join()).sort();
      for (let i = 0; i < KEPT_DONE; i++) await tick(f, "alex", (await open(f))[0]._id);
      const [before, agreed] = [await what(), await toldOf(f, projectId)];
      await tick(f, "alex", (await open(f))[0]._id);
      expect(await what()).toEqual(before);
      const now = await toldOf(f, projectId);
      expect(now.tasks).toBe(agreed.tasks);
      expect(await refusal(show(f, projectId, agreed))).toBe("This Project changed since; look at it again");
      expect(await show(f, projectId, now)).toEqual({ status: "applied" });
    });

    it("are no fewer after a tick elsewhere", async () => {
      const f = await everybody();
      const projectId = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "owner" });
      const first = await repeating(f, "pat", { repeats: DAILY });
      await live(f, 1);
      await change(f, "pat", first, { projectId, shownTo: "owner" });
      await live(f, KEPT_DONE - 1);
      const agreed = await toldOf(f, projectId);
      expect(agreed.tasks).toBe(1);
      await tick(f, "sam", (await open(f))[0]._id);
      expect(await show(f, projectId, agreed)).toEqual({ status: "applied" });
    });
  });

  it("decline what waits on one that goes", async () => {
    const f = await everybody();
    const first = await repeating(f, "pat", { repeats: DAILY });
    await live(f, 1);
    await change(f, "sam", first, { title: "Better" });
    await live(f, KEPT_DONE - 1);
    expect(await waiting(f)).toHaveLength(1);
    await live(f, 1);
    expect(await waiting(f)).toEqual([]);
  });

  it("make room in a Project that is full, so that it does not grow", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone", doneCount: MAX_IN_PROJECT - 3 });
    await repeating(f, "pat", { projectId, repeats: DAILY });
    await live(f, 6);
    const project = await f.t.run(async (ctx) => (await ctx.db.get("projects", projectId))!);
    expect([project.openCount, project.doneCount]).toEqual([1, MAX_IN_PROJECT - 1]);
    expect((await days(f)).map(([status]) => status)).toEqual(["done", "done", "open"]);
  });

  it("are never the one that was ticked that moment, also in a full Project", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone", doneCount: MAX_IN_PROJECT - 1 });
    const taskId = await repeating(f, "pat", { projectId: undefined });
    await f.t.run(async (ctx) => await ctx.db.patch("tasks", taskId, { projectId, shownTo: undefined }));
    await f.t.run(async (ctx) => await ctx.db.patch("projects", projectId, { openCount: 1 }));
    await live(f, 1);
    expect(await days(f)).toEqual([["done", 0], ["open", 7]]);
  });
});

describe("skipping one", () => {
  it("moves it to the next day with its subtasks unticked, and nothing counts as done", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat", { subtasks: [{ title: "Glass" }, { title: "Paper" }] });
    const [glass] = (await read(f, taskId)).subtasks;
    await f.as.pat.mutation(api.tasks.tick, { taskId, subtaskId: glass.id, done: true });
    expect(await skip(f, "alex", taskId)).toEqual({ status: "applied" });
    const [task] = await all(f.t);
    expect([task.dueDay, task.version, task.sortAt]).toEqual([TODAY + 7, 2, sortAtOf({ dueDay: TODAY + 7 })]);
    expect(await read(f, taskId)).toMatchObject({ isDone: false, subtasksDone: 0, subtasks: [{ title: "Glass", done: false }, { title: "Paper", done: false }], repeats: { every: "week" } });
    expect(await days(f)).toEqual([["open", 7]]);
  });

  it("twice at once skips one time", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    const once = async () => await f.as.pat.mutation(api.tasks.skip, { taskId, version: 1 });
    expect([await once(), await refusal(once())]).toEqual([{ status: "applied" }, "This Task changed since; look at it again"]);
    expect(await days(f)).toEqual([["open", 7]]);
  });

  it("is a Child's own to do for what they added, and asks a Parent for what somebody gave them", async () => {
    const f = await everybody();
    const own = await repeating(f, "sam");
    expect(await skip(f, "sam", own)).toEqual({ status: "applied" });
    const given = await repeating(f, "pat", { title: "Trash", assigneeId: f.ids.sam });
    expect(await skip(f, "sam", given)).toMatchObject({ status: "proposed" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Skip the Task Trash this time (due Mon, Jan 4, 2027)"]);
    await approve(f);
    expect((await read(f, given)).dueDay).toBe(TODAY + 7);
    // One line for it: the yes is not taken for one of those that it declines.
    expect((await lines(f)).filter((line) => /approved|declined/.test(line))).toEqual(["Pat approved what Sam proposed in Tasks: Skip the Task Trash this time (due Mon, Jan 4, 2027)"]);
    // They can still do it.
    expect(await tick(f, "sam", given)).toMatchObject({ status: "applied" });
  });

  it("counts from its due day when that is still to come, though the rule counts from the day it is done", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat", { dueDay: TODAY + 3, repeats: { ...WEEKLY, from: "done" } });
    await skip(f, "pat", taskId);
    expect(await days(f)).toEqual([["open", 10]]);
  });

  it("is refused when there is no later day", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat", { dueDay: 100_000 });
    expect(await refusal(skip(f, "pat", taskId))).toBe("There is no later day for this Task");
  });

  it("declines a tick that waits, because a yes would finish the next one", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    await setAccess(f, "sam", "suggest");
    await tick(f, "sam", taskId);
    await skip(f, "alex", taskId);
    expect(await waiting(f)).toEqual([]);
    expect(await days(f)).toEqual([["open", 7]]);
  });

  it("is refused for one that does not repeat, or is done", async () => {
    const f = await everybody();
    const plain = await add(f, "pat", { dueDay: TODAY });
    const done = await repeating(f, "pat");
    await tick(f, "pat", done);
    for (const taskId of [plain, done]) expect(await refusal(skip(f, "pat", taskId))).toBe("This Task does not repeat, or it is done already");
  });
});

describe("saying how one repeats", () => {
  it("needs a due day, and a rule that this code knows", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { dueDay: TODAY });
    const before = await everything(f.t);
    const asked = async (over: object) => await refusal(form(f, taskId).then((args) => f.as.pat.mutation(api.tasks.change, { ...args, ...over })));
    expect(await asked({ repeats: WEEKLY, dueDay: undefined })).toBe("A Task that repeats needs a due day");
    expect(await asked({ repeats: { ...WEEKLY, every: "hour" } })).toBe("That is not how often a Task repeats");
    expect(await refusal(f.as.pat.mutation(api.tasks.add, { title: "Trash", shownTo: "everyone", subtasks: [], repeats: WEEKLY }))).toBe("A Task that repeats needs a due day");
    expect(await everything(f.t)).toBe(before);
  });

  it("starts, changes and ends it, counts one version each, and leaves it alone when nothing is said", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { dueDay: TODAY });
    await change(f, "pat", taskId, { repeats: WEEKLY });
    expect(await read(f, taskId)).toMatchObject({ version: 2, repeats: { every: "week", firstDay: TODAY } });
    await change(f, "pat", taskId, { title: "Trash" });
    expect(await read(f, taskId)).toMatchObject({ version: 3, repeats: { every: "week" } });
    await change(f, "pat", taskId, { repeats: { ...DAILY, from: "done" } });
    expect(await rules(f.t)).toMatchObject([{ taskId, every: "day", from: "done" }]);
    await change(f, "pat", taskId, { repeats: null });
    expect([await rules(f.t), (await read(f, taskId)).repeats]).toEqual([[], undefined]);
    await tick(f, "pat", taskId);
    expect(await days(f)).toEqual([["done", 0]]);
    expect(await refusal(change(f, "pat", taskId, { repeats: WEEKLY }))).toBe("This Task is done. Open it again to let it repeat");
  });

  it("does not say that it ended when somebody finished this one meanwhile: the next one has the rule", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    const ends = await form(f, taskId, { repeats: null });
    await tick(f, "sam", taskId);
    const before = await everything(f.t);
    expect(await refusal(f.as.pat.mutation(api.tasks.change, ends))).toBe("This Task is done. To end the repeat, change the next one");
    expect(await everything(f.t)).toBe(before);
  });

  it("cannot take the day away and leave the rule", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    expect(await refusal(change(f, "pat", taskId, { dueDay: undefined }))).toBe("A Task that repeats needs a due day");
    await change(f, "pat", taskId, { dueDay: undefined, repeats: null });
    expect([await days(f), await rules(f.t)]).toEqual([[["open", undefined]], []]);
  });

  it("counts from the first 31st, until somebody gives it another day or rule", async () => {
    const f = await everybody();
    const day = (month: number, date: number) => Date.UTC(2027, month - 1, date) / DAY;
    const taskId = await repeating(f, "pat", { dueDay: day(1, 31), repeats: { ...WEEKLY, every: "month" } });
    await tick(f, "pat", taskId);
    const february = await newest(f.t);
    expect(february.dueDay).toBe(day(2, 28));
    // Another title is no other day.
    await change(f, "pat", february._id, { title: "Pay the rent", repeats: { ...WEEKLY, every: "month" } });
    await tick(f, "pat", february._id);
    expect((await newest(f.t)).dueDay).toBe(day(3, 31));
    const march = (await newest(f.t))._id;
    await change(f, "pat", march, { dueDay: day(3, 30) });
    await tick(f, "pat", march);
    expect((await newest(f.t)).dueDay).toBe(day(4, 30));
    expect((await rules(f.t))[0].firstDay).toBe(day(3, 30));
  });

  it("takes the zone of the time when there is one", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat", { repeats: { ...DAILY, timeZone: "Asia/Tokyo" } });
    expect((await rules(f.t))[0].timeZone).toBe("Asia/Tokyo");
    await change(f, "pat", taskId, { dueMinutes: 8 * 60, timeZone: "America/Chicago" });
    expect((await rules(f.t))[0].timeZone).toBe("America/Chicago");
  });

  it("by a Child for a Task that is not theirs waits, in words, and is done as asked", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { dueDay: TODAY, assigneeId: f.ids.sam });
    expect(await change(f, "sam", taskId, { repeats: { ...WEEKLY, from: "done" } })).toMatchObject({ status: "proposed" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Task Buy milk: repeats every week, counted from the day it is done"]);
    await approve(f);
    expect(await read(f, taskId)).toMatchObject({ repeats: { every: "week", from: "done" } });
    await change(f, "sam", taskId, { repeats: null });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Task Buy milk: does not repeat"]);
    await approve(f);
    expect(await rules(f.t)).toEqual([]);
  });

  it("is in the words of a new Task that waits", async () => {
    const f = await everybody();
    await setAccess(f, "sam", "suggest");
    await f.as.sam.mutation(api.tasks.add, { title: "Trash", shownTo: "everyone", subtasks: [], dueDay: TODAY, repeats: { ...WEEKLY, every: "weekday" } });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Add the Task Trash (for Anyone, due Mon, Jan 4, 2027, repeats every weekday (Monday to Friday))"]);
    await approve(f);
    expect(await rules(f.t)).toMatchObject([{ every: "weekday", firstDay: TODAY }]);
  });
});

describe("deleting one that repeats", () => {
  it("is refused until the caller knows that none comes after it", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    const before = await everything(f.t);
    expect(await refusal(f.as.pat.mutation(api.tasks.remove, { taskId, version: 1 }))).toBe("This Task repeats. Load the page again, then say whether all to come go too");
    expect(await everything(f.t)).toBe(before);
    await f.as.pat.mutation(api.tasks.remove, { taskId, version: 1, andAllToCome: true });
    expect([await all(f.t), await rules(f.t)]).toEqual([[], []]);
    expect((await lines(f))[0]).toBe("Pat deleted the Task Buy milk and all to come");
  });

  it("asked by a Child for one that somebody gave them waits, and says so", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat", { assigneeId: f.ids.sam });
    await f.as.sam.mutation(api.tasks.remove, { taskId, version: 1, andAllToCome: true });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Delete the Task Buy milk and all to come"]);
    await approve(f);
    expect([await all(f.t), await rules(f.t)]).toEqual([[], []]);
  });

  it("is refused, and deletes nothing, when somebody finished it meanwhile: all to come would stay", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat", { assigneeId: f.ids.sam });
    const allToCome = async (as: Person) => await f.as[as].mutation(api.tasks.remove, { taskId, version: 1, andAllToCome: true });
    // A Child asked for it, and then did it once more.
    await allToCome("sam");
    await tick(f, "sam", taskId);
    const before = await everything(f.t);
    for (const asked of [approve(f), allToCome("pat")]) expect(await refusal(asked)).toBe("This Task changed since; look at it again");
    expect(await everything(f.t)).toBe(before);
  });

  it("leaves the next one, and its rule, when a done one is deleted", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    const nextId = (await tick(f, "pat", taskId)).next!._id;
    await f.as.pat.mutation(api.tasks.remove, { taskId, version: 1 });
    expect((await lines(f))[0]).toBe("Pat deleted the Task Buy milk");
    await tick(f, "pat", nextId);
    expect(await days(f)).toEqual([["done", 7], ["open", 14]]);
  });
});

describe("a version from before repeats, and back again", () => {
  // What the older code does: it knows no rule, so it changes the Task alone.
  const older = async (f: Family, taskId: Id<"tasks">, fields: object) => await f.t.run(async (ctx) => await ctx.db.patch("tasks", taskId, fields));

  it("finds each rule where it was, on a Task that is as it was", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    await older(f, taskId, { status: "done", doneAt: NOW, sortAt: NOW });
    expect(await says(f, taskId)).toEqual([undefined, undefined]);
    await tick(f, "pat", taskId, false);
    expect(await read(f, taskId)).toMatchObject({ isDone: false, repeats: { every: "week" } });
    expect(await tick(f, "pat", taskId)).toMatchObject({ next: { dueDay: TODAY + 7 } });
  });

  it("treats one that was done meanwhile as done: not skipped, and deleted with no word of others", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    await older(f, taskId, { status: "done", doneAt: NOW, sortAt: NOW });
    expect(await refusal(skip(f, "pat", taskId))).toBe("This Task does not repeat, or it is done already");
    await f.as.pat.mutation(api.tasks.remove, { taskId, version: 1 });
    expect([await all(f.t), await rules(f.t), (await lines(f))[0]]).toEqual([[], [], "Pat deleted the Task Buy milk"]);
  });

  it("shows none for a Task without a day, and changes and deletes it like any other", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    await older(f, taskId, { dueDay: undefined });
    expect(await says(f, taskId)).toEqual([undefined, undefined]);
    await tick(f, "pat", taskId);
    expect(await days(f)).toEqual([["done", undefined]]);
    expect(await rules(f.t)).toHaveLength(1);
    await f.as.pat.mutation(api.tasks.remove, { taskId, version: 1 });
    expect([await all(f.t), await rules(f.t)]).toEqual([[], []]);
  });

  it("does not let one repeat again that lost its day and gets another, since its form says never", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    await older(f, taskId, { dueDay: undefined });
    await change(f, "pat", taskId, { dueDay: TODAY + 1 });
    expect([await says(f, taskId), await rules(f.t)]).toEqual([[undefined, undefined], []]);
  });

  it("does not repeat by a rule that this code does not know, and keeps that", async () => {
    const f = await everybody();
    const taskId = await put(f, "later", { ownerId: f.ids.pat, dueDay: TODAY, shownTo: "everyone" }, "full moon");
    expect(await says(f, taskId)).toEqual([undefined, undefined]);
    await change(f, "pat", taskId, { title: "Howl" });
    await tick(f, "pat", taskId);
    expect([await days(f), (await rules(f.t)).map((rule) => rule.every)]).toEqual([[["done", 0]], ["full moon"]]);
  });
});

describe("after a restore", () => {
  it("a tick goes on from what the Backup holds: the rows are all there is", async () => {
    const f = await everybody();
    const taskId = await repeating(f, "pat");
    await tick(f, "pat", taskId);
    // Nothing is planned for later, so there is nothing that a Backup lacks.
    expect(await f.t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).toEqual([]);
    vi.setSystemTime(NOW + 30 * DAY);
    expect(await tick(f, "pat", (await newest(f.t))._id)).toMatchObject({ next: { dueDay: TODAY + 35 } });
  });
});
