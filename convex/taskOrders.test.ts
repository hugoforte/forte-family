// The place of a Task in its section, which the list and the board of a Project
// share: who gives it, and what becomes of it when anything else happens. Who may
// call what is in projects.test.ts too. All Members, Projects and Tasks are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { PLACED_DONE } from "./lib/taskAccess";
import { MAX_IN_PROJECT, MAX_OPEN_IN_PROJECT, type Lines, type MoveTask } from "./lib/taskRules";
import type { ChangeProject } from "./lib/projects";
import { afterMove, sectionsOf } from "../src/lib/tasks";
import { add, change, everybody, everything, lines, NOW, PEOPLE, put, putProject, read, refusal, setAccess, TODAY, toldOf, waiting, type Family, type Person, type Row } from "./test.tasks";

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

const CHANGED = "The Task beside it was moved or finished meanwhile; look at them again";

type Shed = Family & { projectId: Id<"projects">; ids: Family["ids"]; of: Record<string, Id<"tasks">> };

// A Project of Pat's that everyone sees, with these Tasks to buy, each due a day
// after the one before it.
async function shed(titles = ["paint", "nails", "brush", "wood"], over: Partial<Row> = {}): Promise<Shed> {
  const f = await everybody();
  const projectId = await putProject(f, "shed", { ownerId: f.ids.pat, shownTo: "everyone" });
  const of: Record<string, Id<"tasks">> = {};
  for (const [i, title] of titles.entries()) of[title] = await put(f, title, { title, ownerId: f.ids.pat, projectId, sectionId: "buy", dueDay: TODAY + i, ...over });
  return { ...f, projectId, of };
}

const move = async (f: Shed, title: string, over: Partial<MoveTask>, as: Person = "pat") =>
  await f.as[as].mutation(api.projects.moveTask, { projectId: f.projectId, taskId: f.of[title] ?? title, timeZone: "UTC", ...over });
const beside = async (f: Shed, title: string, side: "before" | "after", other: string, over: Partial<MoveTask> = {}, as: Person = "pat") =>
  await move(f, title, { beside: { taskId: f.of[other] ?? other, side }, ...over }, as);

const project = async (f: Shed, as: Person = "pat") => await f.as[as].query(api.projects.project, { projectId: f.projectId, doneLimit: 20 });
// The titles of a section as the page shows them.
const standing = async (f: Shed, section = "buy", zone = "UTC") => {
  const { tasks, sections, orders } = await project(f);
  return sectionsOf([...tasks].sort((a, b) => a.createdAt - b.createdAt), sections, zone, orders).find(({ id }) => id === section)?.tasks.map(({ title }) => title) ?? [];
};
const orders = async (f: Family) => await f.t.run(async (ctx) => await ctx.db.query("taskOrders").collect());
const task = async (f: Family, id: Id<"tasks">) => (await f.t.run(async (ctx) => await ctx.db.get("tasks", id)))!;
const tick = async (f: Shed, title: string, done = true) => await f.as.pat.mutation(api.tasks.tick, { taskId: f.of[title], done });
const alter = async (f: Shed, over: Partial<ChangeProject>) => {
  const { name, sections, version } = await project(f);
  await f.as.pat.mutation(api.projects.change, { projectId: f.projectId, version, name, color: "teal", sections, ...over });
};

describe("a place beside another Task", () => {
  it("is right above or right below it, and no other Task moves", async () => {
    const f = await shed();
    expect(await standing(f)).toEqual(["paint", "nails", "brush", "wood"]);
    await beside(f, "brush", "before", "nails");
    expect(await standing(f)).toEqual(["paint", "brush", "nails", "wood"]);
    await beside(f, "paint", "after", "wood");
    expect(await standing(f)).toEqual(["brush", "nails", "wood", "paint"]);
  });

  it("writes one row, whatever is in the section, and no Task", async () => {
    const f = await shed();
    const before = await Promise.all(Object.values(f.of).map((id) => task(f, id)));
    await beside(f, "wood", "before", "paint");
    await beside(f, "nails", "before", "wood");
    expect(await orders(f)).toHaveLength(1);
    expect(await Promise.all(Object.values(f.of).map((id) => task(f, id)))).toEqual(before);
  });

  it("starts from the order on the page of whoever moves first, by the clock of their device", async () => {
    const f = await shed(["market"], { dueDay: TODAY, dueMinutes: 23 * 60, timeZone: "UTC" });
    f.of.today = await put(f, "today", { title: "today", ownerId: f.ids.pat, projectId: f.projectId, sectionId: "buy", dueDay: TODAY });
    f.of.last = await put(f, "last", { title: "last", ownerId: f.ids.pat, projectId: f.projectId, sectionId: "buy" });
    f.of.never = await put(f, "never", { title: "never", ownerId: f.ids.pat, projectId: f.projectId, sectionId: "buy" });
    // 23:00 in London is tomorrow in Tokyo.
    expect(await standing(f, "buy", "Asia/Tokyo")).toEqual(["today", "market", "last", "never"]);
    await beside(f, "never", "before", "last", { timeZone: "Asia/Tokyo" });
    for (const zone of ["Asia/Tokyo", "UTC"]) expect(await standing(f, "buy", zone)).toEqual(["today", "market", "never", "last"]);
  });

  it("holds when somebody changes the due day, and a Task that comes later stands behind those that have one", async () => {
    const f = await shed();
    await beside(f, "wood", "before", "paint");
    await change(f, "pat", f.of.nails, { dueDay: TODAY - 9 });
    for (const [title, dueDay] of [["glue", undefined], ["saw", TODAY - 3]] as const) await add(f, "pat", { title, dueDay, projectId: f.projectId, sectionId: "buy" });
    expect(await standing(f)).toEqual(["wood", "paint", "nails", "brush", "saw", "glue"]);
  });

  it("is there for a list that somebody brings in behind the others, in its own order", async () => {
    const f = await shed();
    const bring = async (key: string, titles: string[]) => await f.as.pat.mutation(api.taskImports.bringIn, { key, from: 0, total: titles.length, titles, again: false, shownTo: "everyone", projectId: f.projectId, sectionId: "buy" } satisfies Lines);
    await beside(f, "wood", "before", "paint");
    await bring("one", ["zinc", "ax"]);
    expect(await standing(f)).toEqual(["wood", "paint", "nails", "brush", "zinc", "ax"]);
  });

  it("is on the page before it is saved as it is after", async () => {
    const f = await shed(["paint", "nails", "brush", "wood", "glue"]);
    await tick(f, "glue");
    type Move = [title: string, over: { sectionId?: string | null; beside?: [side: "before" | "after", other: string] }];
    const moves: Move[] = [
      ["wood", { beside: ["before", "paint"] }],
      ["nails", { sectionId: "do" }],
      ["brush", { sectionId: "do", beside: ["before", "nails"] }],
      ["paint", { sectionId: "do" }],
      ["paint", { beside: ["after", "brush"] }],
      ["nails", { sectionId: null }],
      ["brush", { sectionId: "buy", beside: ["after", "glue"] }],
      ["brush", {}],
    ];
    const seen = ({ tasks, orders }: Awaited<ReturnType<typeof project>>) => ({
      sections: Object.fromEntries(tasks.map(({ title, sectionId }) => [title, sectionId])),
      orders: Object.fromEntries(orders.map(({ sectionId, taskIds }) => [sectionId, taskIds])),
    });
    for (const [title, { beside, ...over }] of moves) {
      const args = { ...over, ...(beside && { beside: { side: beside[0], taskId: f.of[beside[1]] } }), taskId: f.of[title], timeZone: "UTC" };
      const ahead = seen(afterMove(await project(f), args));
      await move(f, title, args);
      expect([title, seen(await project(f))]).toEqual([title, ahead]);
    }
  });

  it("is refused beside a Task that is not there any more, and nothing changes", async () => {
    const f = await shed();
    await beside(f, "wood", "before", "paint");
    await move(f, "nails", { sectionId: "do" });
    const gone = await add(f, "pat", { projectId: f.projectId, sectionId: "buy" });
    await f.as.pat.mutation(api.tasks.remove, { taskId: gone, version: 1 });
    const before = await everything(f.t);
    for (const other of ["nails", "brush", gone, "no such id", f.projectId]) {
      expect([other, await refusal(beside(f, "brush", "before", other))]).toEqual([other, CHANGED]);
    }
    // Also with another section, which is not left then either.
    expect(await refusal(beside(f, "brush", "before", "paint", { sectionId: "do" }))).toBe(CHANGED);
    expect(await everything(f.t)).toBe(before);
  });

  it("changes nothing when the Task has it already", async () => {
    const f = await shed();
    const same = async () => {
      const before = await everything(f.t);
      await beside(f, "nails", "after", "paint");
      await move(f, "nails", {});
      await move(f, "nails", { sectionId: "buy" });
      expect(await everything(f.t)).toBe(before);
    };
    await same();
    await beside(f, "wood", "before", "brush");
    await same();
  });

  it("is its own at the end of the others too, before what comes later", async () => {
    const f = await shed();
    await beside(f, "wood", "before", "paint");
    f.of.glue = await add(f, "pat", { title: "glue", projectId: f.projectId, sectionId: "buy" });
    await beside(f, "glue", "after", "brush");
    await add(f, "pat", { title: "tape", dueDay: TODAY - 9, projectId: f.projectId, sectionId: "buy" });
    expect(await standing(f)).toEqual(["wood", "paint", "nails", "brush", "glue", "tape"]);
  });
});

describe("two people who move at once", () => {
  it("both get what they asked for, whoever comes first", async () => {
    for (const turn of [0, 1]) {
      const f = await shed();
      const both = [() => beside(f, "wood", "before", "paint", {}, "pat"), () => beside(f, "nails", "after", "brush", {}, "alex")];
      await both[turn]();
      await both[1 - turn]();
      expect(await standing(f)).toEqual(["wood", "paint", "brush", "nails"]);
    }
  });

  it("do not take a Task back out of the section that the other one moved it to", async () => {
    const f = await shed();
    await move(f, "nails", { sectionId: "do" }, "alex");
    // Pat still saw it to buy, and pressed "Up".
    expect(await refusal(beside(f, "nails", "before", "paint"))).toBe(CHANGED);
    expect(await standing(f, "do")).toEqual(["nails"]);
  });
});

describe("a move to another section", () => {
  it("puts the Task among the others there by its due day, or behind those that have a place", async () => {
    const f = await shed();
    for (const title of ["wood", "paint", "brush"]) await move(f, title, { sectionId: "do" });
    expect([await standing(f), await standing(f, "do")]).toEqual([["nails"], ["paint", "brush", "wood"]]);
    await beside(f, "wood", "before", "paint");
    await move(f, "nails", { sectionId: "do" });
    expect([await standing(f), await standing(f, "do")]).toEqual([[], ["wood", "paint", "brush", "nails"]]);
  });

  it("puts it right beside another one there in the same move", async () => {
    const f = await shed();
    for (const title of ["wood", "paint"]) await move(f, title, { sectionId: "do" });
    await beside(f, "brush", "before", "paint", { sectionId: "do" });
    expect(await standing(f, "do")).toEqual(["brush", "paint", "wood"]);
  });

  it("is a move out of every section too, and back", async () => {
    const f = await shed();
    await move(f, "nails", { sectionId: null });
    expect(await standing(f, "")).toEqual(["nails"]);
    expect((await task(f, f.of.nails)).sectionId).toBeUndefined();
    await move(f, "paint", { sectionId: null });
    await beside(f, "nails", "before", "paint");
    expect(await standing(f, "")).toEqual(["nails", "paint"]);
  });

  it("takes its old place from it, so that it comes back as any other does", async () => {
    const f = await shed();
    await beside(f, "wood", "before", "paint");
    await move(f, "wood", { sectionId: "do" });
    await move(f, "wood", { sectionId: "buy" });
    expect(await standing(f)).toEqual(["paint", "nails", "brush", "wood"]);
    // With the form of the Task it is the same.
    await beside(f, "wood", "before", "paint");
    await change(f, "pat", f.of.wood, { projectId: f.projectId, sectionId: "do" });
    await change(f, "pat", f.of.wood, { projectId: f.projectId, sectionId: "buy" });
    expect(await standing(f)).toEqual(["paint", "nails", "brush", "wood"]);
  });

  it("tells a form that is open on the Task, and a new place does not", async () => {
    const f = await shed();
    await beside(f, "wood", "before", "paint");
    expect(await read(f, f.of.wood)).toMatchObject({ version: 1 });
    await move(f, "wood", { sectionId: "do" });
    expect(await read(f, f.of.wood)).toMatchObject({ version: 2, sectionId: "do" });
  });

  it("goes to no section that is gone, and to one that was renamed", async () => {
    const f = await shed();
    await alter(f, { sections: [{ id: "buy", name: "Shop" }] });
    const before = await everything(f.t);
    expect(await refusal(move(f, "wood", { sectionId: "do" }))).toBe("That section is gone; pick another");
    expect(await everything(f.t)).toBe(before);
    await move(f, "wood", { sectionId: null });
    await move(f, "wood", { sectionId: "buy" });
    expect(await standing(f)).toEqual(["paint", "nails", "brush", "wood"]);
  });
});

describe("the order of a section", () => {
  it("outlives a new name and another place of the section, and goes with it", async () => {
    const f = await shed();
    await beside(f, "wood", "before", "paint");
    await alter(f, { sections: [{ id: "do", name: "Do" }, { id: "buy", name: "Shop" }] });
    expect(await standing(f)).toEqual(["wood", "paint", "nails", "brush"]);
    await alter(f, { sections: [{ id: "do", name: "Do" }] });
    expect(await standing(f, "")).toEqual(["paint", "nails", "brush", "wood"]);
    expect(await orders(f)).toEqual([]);
  });

  it("of those in no section stays when another section goes, whose Tasks stand behind them", async () => {
    const f = await shed();
    for (const title of ["brush", "wood"]) await move(f, title, { sectionId: null });
    await beside(f, "wood", "before", "brush");
    await alter(f, { sections: [] });
    expect(await standing(f, "")).toEqual(["wood", "brush", "paint", "nails"]);
  });

  it("stays when the Project is shown to other people", async () => {
    const f = await shed();
    await beside(f, "wood", "before", "paint");
    await alter(f, { shownTo: "parents", ...(await toldOf(f, f.projectId)) });
    expect(await standing(f)).toEqual(["wood", "paint", "nails", "brush"]);
  });

  it("goes from a Task that leaves the Project with its author, and from no other", async () => {
    const f = await shed();
    f.of.theirs = await put(f, "theirs", { title: "theirs", ownerId: f.ids.sam, projectId: f.projectId, sectionId: "buy", dueDay: TODAY + 9 });
    await beside(f, "theirs", "before", "paint");
    await beside(f, "wood", "before", "nails");
    await alter(f, { shownTo: "parents", ...(await toldOf(f, f.projectId)) });
    expect((await task(f, f.of.theirs)).projectId).toBeUndefined();
    await alter(f, { shownTo: "everyone", ...(await toldOf(f, f.projectId)) });
    await change(f, "sam", f.of.theirs, { projectId: f.projectId, sectionId: "buy", shownTo: "everyone" });
    expect(await standing(f)).toEqual(["paint", "wood", "nails", "brush", "theirs"]);
  });

  it("is gone with its Project", async () => {
    const f = await shed();
    await beside(f, "wood", "before", "paint");
    await f.as.pat.mutation(api.projects.remove, { projectId: f.projectId, version: 1, ...(await toldOf(f, f.projectId)) });
    expect(await orders(f)).toEqual([]);
  });

  it("is by due day again when somebody says so, for this section alone", async () => {
    const f = await shed();
    for (const title of ["brush", "wood"]) await move(f, title, { sectionId: "do" });
    await beside(f, "wood", "before", "brush");
    await beside(f, "nails", "before", "paint");
    await f.as.alex.mutation(api.projects.sortByDay, { projectId: f.projectId, sectionId: "buy" });
    expect([await standing(f), await standing(f, "do")]).toEqual([["paint", "nails"], ["wood", "brush"]]);
    await f.as.alex.mutation(api.projects.sortByDay, { projectId: f.projectId });
    expect(await standing(f, "do")).toEqual(["wood", "brush"]);
  });

  it("goes to the page with no id of a Task that is not there", async () => {
    const f = await shed();
    await beside(f, "wood", "before", "paint");
    await change(f, "pat", f.of.nails, { projectId: null, shownTo: "owner" });
    await f.as.pat.mutation(api.tasks.remove, { taskId: f.of.brush, version: 1 });
    expect((await project(f, "sam")).orders).toEqual([{ sectionId: "buy", taskIds: [f.of.wood, f.of.paint] }]);
    for (const title of ["wood", "paint"]) await move(f, title, { sectionId: "do" });
    expect((await project(f)).orders).toEqual([]);
  });
});

describe("a tick", () => {
  it("that is taken back puts the Task where it stood, whatever moved meanwhile", async () => {
    const f = await shed();
    await beside(f, "wood", "before", "paint");
    await tick(f, "paint");
    expect(await standing(f)).toEqual(["wood", "nails", "brush"]);
    await beside(f, "brush", "before", "nails");
    await tick(f, "paint", false);
    expect(await standing(f)).toEqual(["wood", "paint", "brush", "nails"]);
  });

  it("leaves the Task a place from the first move on, which came after it", async () => {
    const f = await shed();
    await tick(f, "nails");
    // On the page where it was just ticked it still stands there.
    await beside(f, "wood", "before", "nails");
    await tick(f, "nails", false);
    expect(await standing(f)).toEqual(["paint", "wood", "nails", "brush"]);
  });

  it("leaves it its place among those that are due alike too, in the order in which they were added", async () => {
    const f = await shed(["paint", "nails", "brush"], { dueDay: undefined });
    await tick(f, "paint");
    await beside(f, "brush", "before", "nails");
    await tick(f, "paint", false);
    expect(await standing(f)).toEqual(["paint", "brush", "nails"]);
  });

  it("ends every move of the Task until it is open again", async () => {
    const f = await shed();
    await tick(f, "nails");
    const before = await everything(f.t);
    for (const over of [{ sectionId: "do" }, { beside: { taskId: f.of.paint, side: "before" as const } }]) {
      expect(await refusal(move(f, "nails", over))).toBe("This Task is done by now. Open it again to move it");
    }
    expect(await everything(f.t)).toBe(before);
  });
});

describe("a Task that repeats", () => {
  const weekly = async () => {
    const f = await shed(["paint", "wood"]);
    f.of.bins = await put(f, "bins", { title: "bins", ownerId: f.ids.pat, projectId: f.projectId, sectionId: "buy", dueDay: TODAY }, "week");
    return f;
  };
  // The open one of the only Task here that repeats.
  const next = async (f: Shed) => (await f.t.run(async (ctx) => await ctx.db.query("taskRepeats").collect()))[0].taskId;

  it("hands its place on to the next one, and has it back when the tick is taken back", async () => {
    const f = await weekly();
    await beside(f, "bins", "before", "paint");
    await tick(f, "bins");
    expect(await standing(f)).toEqual(["bins", "paint", "wood"]);
    // The done one is above it, for when both stay.
    expect((await orders(f))[0].taskIds.slice(0, 2)).toEqual([f.of.bins, await next(f)]);
    await tick(f, "bins", false);
    expect(await standing(f)).toEqual(["bins", "paint", "wood"]);
    expect((await orders(f))[0].taskIds).toHaveLength(3);
  });

  it("has a next one that stands by its day where nobody gave a place", async () => {
    const f = await weekly();
    await tick(f, "bins");
    expect(await standing(f)).toEqual(["paint", "wood", "bins"]);
    expect(await orders(f)).toEqual([]);
  });

  it("does not make the row longer with each tick", async () => {
    const f = await weekly();
    await beside(f, "bins", "before", "paint");
    for (let i = 0; i < 6; i++) {
      await tick(f, "bins");
      f.of.bins = await next(f);
    }
    expect(await standing(f)).toEqual(["bins", "paint", "wood"]);
    // The two others, the open one and the last done one.
    expect((await orders(f))[0].taskIds).toHaveLength(4);
  });

  it("keeps a next one that somebody gave a place, when the tick is taken back", async () => {
    const f = await weekly();
    await tick(f, "bins");
    const taskId = await next(f);
    await beside(f, taskId, "before", "paint");
    await tick(f, "bins", false);
    expect((await project(f)).orders[0].taskIds).toEqual([taskId, f.of.paint, f.of.bins, f.of.wood]);
    expect(await standing(f)).toEqual(["bins", "paint", "bins", "wood"]);
  });
});

describe("a list that was brought in", () => {
  it("leaves a Task that somebody gave another place, when it is taken back, and no other", async () => {
    const f = await shed(["paint"]);
    const titles = ["ax", "glue", "saw", "tape"];
    await f.as.pat.mutation(api.taskImports.bringIn, { key: "one", from: 0, total: 4, titles, again: false, shownTo: "everyone", projectId: f.projectId, sectionId: "buy" });
    for (const one of (await project(f)).tasks) f.of[one.title] = one._id as Id<"tasks">;
    await beside(f, "saw", "before", "glue", {}, "sam");
    await move(f, "tape", { sectionId: "do" }, "alex");
    // Where it is already.
    await beside(f, "ax", "after", "paint");
    const [{ _id: importId }] = await f.as.pat.query(api.taskImports.list, {});
    const { which, goes, stays } = await f.as.pat.query(api.taskImports.whatGoes, { importId });
    expect([goes, stays]).toEqual([2, 2]);
    await f.as.pat.mutation(api.taskImports.takeBack, { importId, which, stays });
    expect([await standing(f), await standing(f, "do")]).toEqual([["paint", "saw"], ["tape"]]);
  });
});

describe("whatever the Family does, in any order", () => {
  // The same acts in each run, picked by a number and not by chance.
  const dice = (seed: number) => (sides: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >> 8) % sides;
  };

  it("every open Task stands once, none jumps but the one that somebody did something with, and that one is where they put it", async () => {
    for (const seed of [1, 2, 3, 4]) {
      const roll = dice(seed);
      const f = await shed(["a", "b", "c", "d", "e", "f"]);
      await put(f, "weekly", { title: "weekly", ownerId: f.ids.pat, projectId: f.projectId, sectionId: "do", dueDay: TODAY }, "week");
      const pageNow = async () => {
        const { tasks, sections, orders, done } = await project(f);
        const parts = sectionsOf([...tasks].sort((x, y) => x.createdAt - y.createdAt), sections, "UTC", orders);
        return { sections, tasks, done, parts: Object.fromEntries(parts.map(({ id, tasks }) => [id, tasks.map(({ _id }) => _id as string)])) };
      };
      let before = await pageNow();
      for (let step = 0; step < 45; step++) {
        const as = PEOPLE[roll(2)];
        const one = before.tasks[roll(before.tasks.length)];
        const other = before.tasks[roll(before.tasks.length)];
        const act = roll(9);
        const args = { projectId: f.projectId, taskId: one._id, timeZone: "UTC" };
        const side = roll(2) ? "before" : "after";
        const isPlaced = act < 3 && one !== other;
        if (isPlaced) await f.as[as].mutation(api.projects.moveTask, { ...args, sectionId: other.sectionId ?? null, beside: { taskId: other._id, side } });
        else if (act < 4) await f.as[as].mutation(api.projects.moveTask, { ...args, sectionId: [null, ...before.sections.map(({ id }) => id)][roll(before.sections.length + 1)] });
        else if (act === 4) await f.as[as].mutation(api.tasks.tick, { taskId: one._id, done: true });
        else if (act === 5 && before.done.length > 0) await f.as[as].mutation(api.tasks.tick, { taskId: before.done[roll(before.done.length)]._id, done: false });
        else if (act === 6) await change(f, as, one._id, { dueDay: TODAY + roll(20) });
        else if (act === 7) await add(f, as, { title: `new ${step}`, dueDay: TODAY + roll(9), projectId: f.projectId, sectionId: before.sections[0]?.id });
        else if (act === 8 && roll(4) === 0) await alter(f, { sections: [...before.sections.slice(1), { name: `Part ${step}` }] });

        const now = await pageNow();
        const at = [seed, step, act];
        expect([...at, Object.values(now.parts).flat().sort()]).toEqual([...at, now.tasks.map(({ _id }) => _id as string).sort()]);
        // Those that were together before and still are stand as they stood.
        for (const [id, ids] of Object.entries(now.parts)) {
          const was = (before.parts[id] ?? []).filter((taskId) => taskId !== one._id && ids.includes(taskId));
          expect([...at, ids.filter((taskId) => was.includes(taskId))]).toEqual([...at, was]);
        }
        if (isPlaced) {
          const ids = now.parts[other.sectionId ?? ""];
          expect([...at, ids.indexOf(one._id) - ids.indexOf(other._id)]).toEqual([...at, side === "before" ? -1 : 1]);
        }
        const rows = await orders(f);
        expect(new Set(rows.map(({ sectionId }) => sectionId)).size).toBe(rows.length);
        for (const { sectionId, taskIds } of rows) {
          expect(["", ...now.sections.map(({ id }) => id)]).toContain(sectionId);
          expect(new Set(taskIds).size).toBe(taskIds.length);
        }
        before = now;
      }
    }
  }, 30_000);
});

describe("who moves what", () => {
  it("is whoever may tick it or added it, and in a Project of their own a Child too, and nobody has to say yes", async () => {
    // What a Child may do without a yes, by whom a Task is of and for.
    const cases: [ownerId: Person, assigneeId: Person | undefined, may: boolean][] = [
      ["pat", undefined, true],
      ["pat", "sam", true],
      ["sam", "sam", true],
      ["sam", "robin", true],
      ["pat", "alex", false],
      ["robin", "robin", false],
    ];
    const f = await shed();
    const theirs = await putProject(f, "theirs", { ownerId: f.ids.sam, shownTo: "everyone" });
    for (const [owner, assignee, may] of cases) {
      const over = { ownerId: f.ids[owner], assigneeId: assignee && f.ids[assignee], sectionId: "buy" };
      const name = `${owner} for ${assignee}`;
      f.of[name] = await put(f, name, { ...over, title: name, projectId: f.projectId });
      const inTheirs = await put(f, `${name} in Sam's`, { ...over, projectId: theirs });
      expect([name, (await project(f, "sam")).tasks.find(({ _id }) => _id === f.of[name])?.mayMove]).toEqual([name, may]);
      const before = await everything(f.t);
      for (const what of [{ sectionId: "do" }, { beside: { taskId: f.of.paint, side: "before" as const } }]) {
        expect([name, await refusal(move(f, name, what, "sam"))]).toEqual([name, may ? (what.sectionId ? "no refusal" : CHANGED) : "This Task is not yours to move"]);
      }
      if (!may) expect(await everything(f.t)).toBe(before);
      await f.as.sam.mutation(api.projects.moveTask, { projectId: theirs, taskId: inTheirs, sectionId: "do", timeZone: "UTC" });
      // A Parent moves each.
      await move(f, name, { sectionId: null }, "alex");
    }
    expect(await waiting(f)).toEqual([]);
  });

  it("is nobody at See or Suggest, and no question goes to a Parent", async () => {
    const f = await shed();
    for (const [level, said] of [["see", "Access to Tasks is See: no changes"], ["suggest", "This Task is not yours to move"]] as const) {
      await setAccess(f, "sam", level);
      const before = await everything(f.t);
      expect(await refusal(move(f, "wood", { sectionId: "do" }, "sam"))).toBe(said);
      expect((await project(f, "sam")).tasks.some(({ mayMove }) => mayMove)).toBe(false);
      expect(await everything(f.t)).toBe(before);
    }
  });

  it("puts back the order by due day only as who may change the Project", async () => {
    const f = await shed();
    await beside(f, "wood", "before", "paint", {}, "sam");
    const before = await everything(f.t);
    expect(await refusal(f.as.sam.mutation(api.projects.sortByDay, { projectId: f.projectId, sectionId: "buy" }))).toBe("Only a Parent, or whoever added this Project, does this");
    expect(await everything(f.t)).toBe(before);
    await setAccess(f, "sam", "see");
    expect(await refusal(f.as.sam.mutation(api.projects.sortByDay, { projectId: f.projectId, sectionId: "buy" }))).toBe("Access to Tasks is See: no changes");
    expect(await orders(f)).toHaveLength(1);
  });

  it("moves no Task of another Project, or of none, and says of each the same", async () => {
    const f = await shed();
    const own = await putProject(f, "present", { ownerId: f.ids.alex, shownTo: "owner" });
    const others = [
      await put(f, "hidden", { ownerId: f.ids.alex, projectId: own }),
      await put(f, "elsewhere", { ownerId: f.ids.pat, projectId: await putProject(f, "attic", { ownerId: f.ids.pat, shownTo: "everyone" }) }),
      await put(f, "loose", { ownerId: f.ids.pat, shownTo: "everyone" }),
      "no such id",
      f.projectId,
    ];
    const before = await everything(f.t);
    for (const taskId of others) expect(await refusal(move(f, taskId, { sectionId: "do" }))).toBe("This Task is not in this Project any more");
    expect(await everything(f.t)).toBe(before);
  });

  it("tells nobody: no line in the Activity, no Proposal, no notice", async () => {
    const f = await shed(["paint", "wood"], { assigneeId: undefined });
    await change(f, "pat", f.of.wood, { assigneeId: f.ids.sam });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    const before = [await lines(f), await waiting(f)];
    await beside(f, "wood", "before", "paint");
    await move(f, "wood", { sectionId: "do" });
    await move(f, "paint", { sectionId: "do" }, "sam");
    const scheduled = await f.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter(({ state }) => state.kind === "pending"));
    expect(scheduled).toEqual([]);
    expect([await lines(f), await waiting(f)]).toEqual(before);
  });

  it("is refused when it is not what the page sends, with no word of it", async () => {
    const f = await shed();
    const before = await everything(f.t);
    const cases: [object, string][] = [
      [{ timeZone: "Mars/Olympus" }, "That is not a time zone"],
      [{ timeZone: undefined }, "That is not a time zone"],
      [{ taskId: 7 }, "taskId must be an id"],
      [{ projectId: "" }, "projectId must be an id"],
      [{ sectionId: 7 }, "sectionId must be an id"],
      [{ beside: "wood" }, "Expected an object"],
      [{ beside: { taskId: f.of.wood, side: "under" } }, "A Task goes before or after another one"],
      [{ beside: { side: "after" } }, "beside must be an id"],
    ];
    for (const [over, said] of cases) expect([said, await refusal(move(f, "paint", over as Partial<MoveTask>))]).toEqual([said, said]);
    expect(await everything(f.t)).toBe(before);
  });

  it("is each Member of the Family who sees the Project and may act", async () => {
    for (const person of PEOPLE) {
      const f = await shed();
      await beside(f, "wood", "before", "paint", {}, person);
      expect(await standing(f)).toEqual(["wood", "paint", "nails", "brush"]);
    }
  });
});

describe("within what Convex lets one run read and write", () => {
  // Each write to the database, and each time it is asked.
  it("a move in a Project as full as it can be writes one row, and reads no more done ones than can stand on a page", async () => {
    const f = await shed(["paint"]);
    await f.t.run(async (ctx) => {
      const [paint] = await ctx.db.query("tasks").collect();
      const { _id, _creationTime, ...row } = paint;
      for (let i = 1; i < MAX_OPEN_IN_PROJECT; i++) await ctx.db.insert("tasks", { ...row, title: `open ${i}` });
      for (let i = MAX_OPEN_IN_PROJECT; i < MAX_IN_PROJECT; i++) await ctx.db.insert("tasks", { ...row, title: `done ${i}`, status: "done", doneAt: NOW + i, sortAt: NOW + i });
    });
    const last = (await project(f)).tasks.at(-1)!;
    await beside(f, last._id, "before", "paint");
    const [row] = await orders(f);
    expect(row.taskIds).toHaveLength(MAX_OPEN_IN_PROJECT + PLACED_DONE);
    expect((await standing(f)).slice(0, 3)).toEqual([last.title, "paint", "open 1"]);
    expect(JSON.stringify(row).length).toBeLessThan(20_000);
  });
});
