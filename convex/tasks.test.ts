// Every public function of Tasks, called by every kind of caller about a Task
// shown in every way there is. A new function is added to FUNCTIONS, or the first
// test here fails. All Members and Tasks are made up.
import type { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS } from "./lib/accessRules";
import { applyOrPropose } from "./lib/proposals";
import { hasTasks, listTasks, NO_SUCH_TASK, readTask, RECENTLY_DONE, tasksThatGo, type Whose } from "./lib/taskAccess";
import { bringIn, listImports, takeBack, whatGoes, whereItGoes } from "./lib/taskImports";
import { changeReminders, readReminders } from "./lib/taskReminders";
import { MAX_OPEN_TASKS, sortAtOf, type Lines } from "./lib/taskRules";
import { makeChore, releaseTasksOf, TASKS_AT_ONCE, type AddTask } from "./lib/tasks";
import { describeActivity } from "../src/lib/activity";
import {
  add,
  all,
  approve,
  change,
  everybody,
  everything,
  form,
  lines,
  MILK,
  newest,
  NOBODY,
  NOW,
  PEOPLE,
  put,
  putProject,
  read,
  refusal,
  setAccess,
  TODAY,
  waiting,
  words,
  type As,
  type Family,
  type Person,
  type Row,
  type T,
} from "./test.tasks";

// A Task of each Owner shown in each way, and who may see it. "samsInPatsOwn" is
// Sam's Task in the Project patsOwn, which says who sees it.
const SEEN_BY = {
  patsForEveryone: ["pat", "alex", "sam", "robin"],
  patsForParents: ["pat", "alex"],
  patsOwn: ["pat"],
  patsUnknown: ["pat"],
  patsOfAProject: ["pat"],
  patsGivenToSam: ["pat", "alex", "sam", "robin"],
  patsGivenToAlex: ["pat", "alex"],
  samsForEveryone: ["pat", "alex", "sam", "robin"],
  samsForParents: ["pat", "alex", "sam"],
  samsOwn: ["pat", "alex", "sam"],
  samsGivenToPat: ["pat", "alex", "sam"],
  samsUnknown: ["sam"],
  samsInPatsForEveryone: ["pat", "alex", "sam", "robin"],
  patsInPatsForParents: ["pat", "alex"],
  patsInPatsOwn: ["pat"],
  patsInPatsOwnForPat: ["pat"],
  patsInPatsUnknown: ["pat"],
  patsInSamsOwn: ["pat", "alex", "sam"],
  samsInSamsOwnForPat: ["pat", "alex", "sam"],
  samsInSamsUnknown: ["sam"],
  // Of a Project that was deleted, before the last of it is gone.
  patsInOneThatIsGone: [],
} satisfies Record<string, Person[]>;
type Key = keyof typeof SEEN_BY;
const KEYS = Object.keys(SEEN_BY) as Key[];
const maySee = (person: Person, key: Key) => (SEEN_BY[key] as Person[]).includes(person);

async function family() {
  const f = await everybody();
  const { pat, alex, sam } = f.ids;
  const projects = {
    patsForEveryone: await putProject(f, "patsForEveryone", { ownerId: pat, shownTo: "everyone" }),
    patsForParents: await putProject(f, "patsForParents", { ownerId: pat, shownTo: "parents" }),
    patsOwn: await putProject(f, "patsOwn", { ownerId: pat, shownTo: "owner" }),
    patsUnknown: await putProject(f, "patsUnknown", { ownerId: pat, shownTo: "neighbors" }),
    samsOwn: await putProject(f, "samsOwn", { ownerId: sam, shownTo: "owner" }),
    samsUnknown: await putProject(f, "samsUnknown", { ownerId: sam, shownTo: "neighbors" }),
    gone: await putProject(f, "gone", { ownerId: pat, shownTo: "everyone" }),
  };
  await f.t.run(async (ctx) => await ctx.db.delete("projects", projects.gone));
  const rows: Record<Key, Partial<Row> & Pick<Row, "ownerId">> = {
    patsForEveryone: { ownerId: pat, shownTo: "everyone" },
    patsForParents: { ownerId: pat, shownTo: "parents" },
    patsOwn: { ownerId: pat, shownTo: "owner", assigneeId: pat },
    patsUnknown: { ownerId: pat, shownTo: "neighbors" },
    patsOfAProject: { ownerId: pat },
    patsGivenToSam: { ownerId: pat, shownTo: "everyone", assigneeId: sam },
    patsGivenToAlex: { ownerId: pat, shownTo: "parents", assigneeId: alex },
    samsForEveryone: { ownerId: sam, shownTo: "everyone" },
    samsForParents: { ownerId: sam, shownTo: "parents" },
    samsOwn: { ownerId: sam, shownTo: "owner", assigneeId: sam },
    samsGivenToPat: { ownerId: sam, shownTo: "owner", assigneeId: pat },
    samsUnknown: { ownerId: sam, shownTo: "neighbors" },
    samsInPatsForEveryone: { ownerId: sam, projectId: projects.patsForEveryone, sectionId: "buy", assigneeId: sam },
    patsInPatsForParents: { ownerId: pat, projectId: projects.patsForParents },
    patsInPatsOwn: { ownerId: pat, projectId: projects.patsOwn },
    patsInPatsOwnForPat: { ownerId: pat, projectId: projects.patsOwn, assigneeId: pat },
    patsInPatsUnknown: { ownerId: pat, projectId: projects.patsUnknown },
    patsInSamsOwn: { ownerId: pat, projectId: projects.samsOwn, assigneeId: sam },
    samsInSamsOwnForPat: { ownerId: sam, projectId: projects.samsOwn, assigneeId: pat },
    samsInSamsUnknown: { ownerId: sam, projectId: projects.samsUnknown },
    patsInOneThatIsGone: { ownerId: pat, projectId: projects.gone },
  };
  const made = {} as Record<Key, Id<"tasks">>;
  // Each repeats, so that no answer tells of the next one either.
  for (const key of KEYS) made[key] = await put(f, key, { dueDay: TODAY, ...rows[key] }, "week");
  return { ...f, made, projects };
}

type TaskFunction = {
  // As the app calls it, and what it does for any caller, an Agent too.
  call: (as: As, taskId: string, ids: Family["ids"]) => Promise<unknown>;
  core: (ctx: MutationCtx, caller: Caller, taskId: string, ids: Family["ids"]) => Promise<unknown>;
  // One that opens one Task refuses the rest; one that lists leaves them out;
  // one says yes or no; and one is about no Task that is there.
  opens: "one" | "all" | "yes" | "none";
  changes?: true;
};

const list = (whose: Whose): TaskFunction => ({
  call: (as) => as.query(api.tasks.list, { whose, limit: 50 }),
  core: (ctx, caller) => listTasks(ctx, caller, { whose, limit: 50 }),
  opens: "all",
});
const LIST: Lines = { key: "one", from: 0, total: 1, titles: ["New-title"], again: false, shownTo: "everyone" };
const CHANGED = { version: 1, title: "New-title", notes: "New-notes", subtasks: [], dueDay: TODAY };
const CHORE = { version: 1, shownTo: "everyone", title: "New-title", points: 5, timeZone: "UTC" };

const FUNCTIONS: Record<string, TaskFunction> = {
  "tasks:isShown": {
    call: (as) => as.query(api.tasks.isShown, {}),
    core: (ctx, caller) => hasTasks(ctx, caller),
    opens: "yes",
  },
  "tasks:list": list("mine"),
  "tasks:list everyone": list("everyone"),
  "tasks:task": {
    call: (as, taskId) => as.query(api.tasks.task, { taskId }),
    core: (ctx, caller, taskId) => readTask(ctx, caller, taskId),
    opens: "one",
  },
  "tasks:thatGo": {
    call: (as, _, ids) => as.query(api.tasks.thatGo, { memberId: ids.sam }),
    core: (ctx, caller, _, ids) => tasksThatGo(ctx, caller, ids.sam),
    opens: "none",
  },
  "tasks:add": {
    call: (as) => as.mutation(api.tasks.add, { title: "New-title", shownTo: "everyone", subtasks: [] }),
    core: (ctx, caller) => applyOrPropose(ctx, caller, "task.add", { title: "New-title", shownTo: "everyone" }),
    opens: "none",
    changes: true,
  },
  "tasks:change": {
    call: (as, taskId) => as.mutation(api.tasks.change, { taskId, ...CHANGED }),
    core: (ctx, caller, taskId) => applyOrPropose(ctx, caller, "task.change", { taskId, ...CHANGED }),
    opens: "one",
    changes: true,
  },
  "tasks:tick": {
    call: (as, taskId) => as.mutation(api.tasks.tick, { taskId, done: true }),
    core: (ctx, caller, taskId) => applyOrPropose(ctx, caller, "task.tick", { taskId, done: true }),
    opens: "one",
    changes: true,
  },
  "tasks:tick subtask": {
    call: (as, taskId) => as.mutation(api.tasks.tick, { taskId, subtaskId: "one", done: true }),
    core: (ctx, caller, taskId) => applyOrPropose(ctx, caller, "task.tick", { taskId, subtaskId: "one", done: true }),
    opens: "one",
    changes: true,
  },
  "tasks:skip": {
    call: (as, taskId) => as.mutation(api.tasks.skip, { taskId, version: 1 }),
    core: (ctx, caller, taskId) => applyOrPropose(ctx, caller, "task.skip", { taskId, version: 1 }),
    opens: "one",
    changes: true,
  },
  "tasks:remove": {
    call: (as, taskId) => as.mutation(api.tasks.remove, { taskId, version: 1, andAllToCome: true }),
    core: (ctx, caller, taskId) => applyOrPropose(ctx, caller, "task.delete", { taskId, version: 1, andAllToCome: true }),
    opens: "one",
    changes: true,
  },
  // A Parent's, of one Task: which, is in taskChores.test.ts.
  "tasks:makeChore": {
    call: (as, taskId) => as.mutation(api.tasks.makeChore, { taskId, ...CHORE }),
    core: (ctx, caller, taskId) => makeChore(ctx, caller, { taskId, ...CHORE }),
    opens: "none",
  },
  // Their own Reminders, and no change to a Task: whoever may see Tasks has them.
  "taskReminders:settings": {
    call: (as) => as.query(api.taskReminders.settings, {}),
    core: (ctx, caller) => readReminders(ctx, caller),
    opens: "none",
  },
  "taskReminders:change": {
    call: (as) => as.mutation(api.taskReminders.change, { atTime: true }),
    core: (ctx, caller) => changeReminders(ctx, caller, { atTime: true }),
    opens: "none",
  },
  // A Parent's own lists, and what is there already where the next one goes
  // (taskImports.test.ts).
  "taskImports:place": {
    call: (as) => as.query(api.taskImports.place, {}),
    core: (ctx, caller) => whereItGoes(ctx, caller, undefined),
    opens: "none",
  },
  "taskImports:bringIn": {
    call: (as) => as.mutation(api.taskImports.bringIn, LIST),
    core: (ctx, caller) => bringIn(ctx, caller, LIST),
    opens: "none",
  },
  "taskImports:list": {
    call: (as) => as.query(api.taskImports.list, {}),
    core: (ctx, caller) => listImports(ctx, caller),
    opens: "none",
  },
  "taskImports:whatGoes": {
    call: (as) => as.query(api.taskImports.whatGoes, { importId: "one" }),
    core: (ctx, caller) => whatGoes(ctx, caller, "one"),
    opens: "none",
  },
  "taskImports:takeBack": {
    call: (as) => as.mutation(api.taskImports.takeBack, { importId: "one", which: "", stays: 0 }),
    core: (ctx, caller) => takeBack(ctx, caller, { importId: "one", which: "", stays: 0 }),
    opens: "none",
  },
};
const FOR_PARENTS = (name: string) => name === "tasks:thatGo" || name === "tasks:makeChore" || name.startsWith("taskImports:");
// What runs by itself, and what pushNode.send asks (taskReminders.test.ts).
const NOBODYS = ["taskReminders:due", "taskReminders:forgetTaken", "taskReminders:given", "taskReminders:look", "taskReminders:toSend"];

const modules = import.meta.glob<Record<string, unknown>>(["./**/task*.ts", "!./**/*.test.ts"], { eager: true });
type Registered = { isPublic?: boolean; isInternal?: boolean; exportArgs: () => string; exportReturns: () => string };
const functions = Object.entries(modules).flatMap(([path, exports]) =>
  Object.entries(exports)
    .filter(([, f]) => (f as Registered).isPublic === true || (f as Registered).isInternal === true)
    .map(([name, f]) => ({ name: `${path.slice(2, -3)}:${name}`, f: f as Registered })),
);

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  // Whatever a test did: no log holds a word of a Task.
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/Title|Notes|Subtask-of|milk/i);
  vi.useRealTimers();
});

describe("every function of Tasks", () => {
  it("is in the table above", () => {
    const named = (which: typeof functions) => which.map((p) => p.name).sort();
    expect(named(functions.filter(({ f }) => f.isPublic))).toEqual([...new Set(Object.keys(FUNCTIONS).map((name) => name.split(" ")[0]))].sort());
    expect(named(functions.filter(({ f }) => f.isInternal))).toEqual(NOBODYS);
  });

  // Convex puts the whole value in the log when a validator refuses it.
  it("gives Convex no title or note to check, going in or out", () => {
    for (const { name, f } of functions) {
      expect([name, f.exportReturns()]).toEqual([name, "null"]);
      const args = JSON.parse(f.exportArgs()) as { type: string; value?: object };
      if (args.type === "any") continue;
      const plain = ["whose", "limit", "taskId", "subtaskId", "done", "dueDay", "doneAt", "version", "andAllToCome", "memberId", "morningMinutes", "timeZone", "atTime", "onGiven", "showTitles", "projectId", "importId", "which", "stays", "takenId"];
      // Which Tasks a notice is about, by their ids and times.
      expect([name, Object.keys(args.value!).filter((arg) => !plain.includes(arg))]).toEqual([name, name === "taskReminders:toSend" ? ["tasks"] : []]);
    }
  });

  for (const [name, fn] of Object.entries(FUNCTIONS)) {
    describe(name, () => {
      for (const person of PEOPLE) {
        const seen = KEYS.filter((key) => maySee(person, key));
        if (fn.opens === "one") {
          it(`opens for ${person} ${seen.join(", ")}, and says the same of all others`, async () => {
            for (const key of KEYS) {
              const f = await family();
              const before = await everything(f.t);
              const result = await fn.call(f.as[person], f.made[key], f.ids).catch((err: ConvexError<string>) => ({ refused: err.data }));
              if (!maySee(person, key)) {
                expect([key, result]).toEqual([key, { refused: NO_SUCH_TASK }]);
                expect(await everything(f.t)).toBe(before);
              } else if (fn.changes) expect([key, result]).toEqual([key, expect.objectContaining({ status: expect.stringMatching(/^(applied|proposed)$/) })]);
              else for (const word of Object.values(words(key))) expect(JSON.stringify(result)).toContain(word);
            }
          });
        }
        if (fn.opens === "all") {
          it(`shows ${person} nothing but ${seen.join(", ")}`, async () => {
            const f = await family();
            const shown = JSON.stringify(await fn.call(f.as[person], "", f.ids));
            for (const key of KEYS) {
              const { title, notes, subtask } = words(key);
              expect([key, shown.includes(notes), shown.includes(subtask)]).toEqual([key, false, false]);
              if (!maySee(person, key)) expect([key, shown.includes(title), shown.includes(f.made[key])]).toEqual([key, false, false]);
            }
          });
        }
      }

      it("does nothing for a removed Member, a stranger or someone signed out", async () => {
        const f = await family();
        const before = await everything(f.t);
        for (const who of NOBODY) {
          for (const key of KEYS) expect([who, key, await refusal(fn.call(f.as[who], f.made[key], f.ids))]).toEqual([who, key, "Not signed in, or not a Member of this Family"]);
        }
        expect(await everything(f.t)).toBe(before);
      });

      it("does nothing for any Agent, whatever its Access, and says so alike for every Task", async () => {
        const f = await family();
        for (const level of ACCESS_LEVELS) {
          for (const kind of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
            const memberId = kind === "parentsAgent" ? f.ids.pat : f.ids.sam;
            await f.as.pat.mutation(api.access.set, { subject: kind === "familyAgent" ? { kind } : { kind: "agent", memberId }, area: "tasks", level });
            const before = await everything(f.t);
            for (const taskId of [...KEYS.map((key) => f.made[key]), "no such id"]) {
              const asked = f.t.run(async (ctx) => fn.core(ctx, kind === "familyAgent" ? { kind } : { kind: "agent", member: (await ctx.db.get("members", memberId))! }, taskId, f.ids));
              expect([kind, level, await refusal(asked)]).toEqual([kind, level, "No Agent has Access to Tasks yet"]);
            }
            expect(await everything(f.t)).toBe(before);
          }
        }
      });

      it("gives a Child what their Access is, and one refusal at Off", async () => {
        for (const level of ACCESS_LEVELS) {
          for (const key of ["patsForEveryone", "samsOwn", "patsOwn"] as const) {
            const f = await family();
            await setAccess(f, "sam", level);
            const said = await fn.call(f.as.sam, f.made[key], f.ids).catch((err: ConvexError<string>) => err.data);
            const expected =
              level === "off"
                ? fn.opens === "yes" ? false : "No Access to Tasks"
                : FOR_PARENTS(name)
                  ? "Only a Parent can do this"
                  : fn.opens === "one" && key === "patsOwn"
                    ? NO_SUCH_TASK
                    : !fn.changes
                      ? expect.anything()
                      : level === "see"
                        ? "Access to Tasks is See: no changes"
                        : expect.objectContaining({ status: level === "suggest" ? "proposed" : expect.any(String) });
            expect([level, key, said]).toEqual([level, key, expected]);
          }
        }
      });
    });
  }
});

describe("the two lists", () => {
  const titles = async (as: As, whose: Whose) => (await as.query(api.tasks.list, { whose, limit: 50 })).tasks.map((task) => task.title.replace("Title-of-", "")).sort();

  it("hold together each Task that a Member may see", async () => {
    const f = await family();
    const lists: Record<Person, Record<Whose, Key[]>> = {
      pat: {
        mine: ["patsForEveryone", "patsForParents", "patsOwn", "patsUnknown", "patsOfAProject", "samsGivenToPat", "patsInPatsOwnForPat", "samsInSamsOwnForPat"],
        // One for Anyone in a Private Project is on no list of theirs but this.
        everyone: [
          ...["patsForEveryone", "patsForParents", "patsGivenToSam", "patsGivenToAlex", "samsForEveryone", "samsForParents", "samsOwn", "samsGivenToPat"],
          ...["samsInPatsForEveryone", "patsInPatsForParents", "patsInPatsOwn", "patsInPatsUnknown", "patsInSamsOwn", "samsInSamsOwnForPat"],
        ] as Key[],
      },
      alex: {
        mine: ["patsGivenToAlex"],
        everyone: [
          ...["patsForEveryone", "patsForParents", "patsGivenToSam", "patsGivenToAlex", "samsForEveryone", "samsForParents", "samsOwn", "samsGivenToPat"],
          ...["samsInPatsForEveryone", "patsInPatsForParents", "patsInSamsOwn", "samsInSamsOwnForPat"],
        ] as Key[],
      },
      sam: {
        mine: ["patsGivenToSam", "samsForEveryone", "samsForParents", "samsOwn", "samsUnknown", "samsInPatsForEveryone", "patsInSamsOwn"],
        everyone: ["patsForEveryone", "patsGivenToSam", "samsForEveryone", "samsGivenToPat", "samsInPatsForEveryone", "samsInSamsOwnForPat", "samsInSamsUnknown"],
      },
      robin: { mine: [], everyone: ["patsForEveryone", "patsGivenToSam", "samsForEveryone", "samsInPatsForEveryone"] },
    };
    for (const person of PEOPLE) {
      const { mine, everyone } = lists[person];
      expect([person, await titles(f.as[person], "mine")]).toEqual([person, [...mine].sort()]);
      expect([person, await titles(f.as[person], "everyone")]).toEqual([person, [...everyone].sort()]);
      expect([...new Set([...mine, ...everyone])].sort()).toEqual(KEYS.filter((key) => maySee(person, key)).sort());
    }
  });

  it("are the same whatever is hidden: in length, order, more, the done ones and each function's answer", async () => {
    const f = await everybody();
    const { pat, sam } = f.ids;
    await put(f, "shared", { ownerId: pat, shownTo: "everyone", dueDay: TODAY });
    await put(f, "done", { ownerId: pat, shownTo: "everyone", status: "done", doneAt: NOW, doneById: pat });
    const all = async (as: As) =>
      await Promise.all((["mine", "everyone"] as const).flatMap((whose) => [1, 2, 50].map(async (limit) => await as.query(api.tasks.list, { whose, limit }))));
    const before = { alex: await all(f.as.alex), robin: await all(f.as.robin) };
    // Earlier and later than what is shown, more than a list gives, open and done.
    for (let i = 0; i < 60; i++) {
      await put(f, `hidden-${i}`, { ownerId: pat, shownTo: "owner", dueDay: TODAY - 30 + i });
      await put(f, `hidden-done-${i}`, { ownerId: pat, shownTo: "owner", status: "done", doneAt: NOW + i, doneById: pat });
    }
    expect({ alex: await all(f.as.alex), robin: await all(f.as.robin) }).toEqual(before);
    for (let i = 0; i < 60; i++) await put(f, `childs-${i}`, { ownerId: sam, shownTo: "owner", dueDay: TODAY - 30 + i });
    expect(await all(f.as.robin)).toEqual(before.robin);
    expect((await f.as.alex.query(api.tasks.list, { whose: "everyone", limit: 50 })).more).toBe(true);
  });

  it("give the soonest first, those without a day last, as many as asked for, and say when there are more", async () => {
    const f = await everybody();
    const { pat, sam } = f.ids;
    const due: [string, Partial<Row>][] = [
      ["none", {}],
      ["later", { dueDay: TODAY + 40, assigneeId: sam }],
      ["today", { dueDay: TODAY }],
      ["today-at-9", { dueDay: TODAY, dueMinutes: 540, timeZone: "UTC", shownTo: "parents" }],
      ["late", { dueDay: TODAY - 3 }],
    ];
    for (const [key, fields] of due) await put(f, key, { ownerId: pat, shownTo: "everyone", ...fields });
    await put(f, "childs", { ownerId: sam, shownTo: "owner", dueDay: TODAY + 1 });
    const read = async (limit: number) => {
      const { tasks, more } = await f.as.alex.query(api.tasks.list, { whose: "everyone", limit });
      return [tasks.map((task) => task.title.replace("Title-of-", "")), more];
    };
    const order = ["late", "today-at-9", "today", "childs", "later", "none"];
    for (let limit = 1; limit <= order.length + 1; limit++) expect(await read(limit)).toEqual([order.slice(0, limit), limit < order.length]);
  });

  it("end with the newest done ones, and no more of them than that", async () => {
    const f = await everybody();
    // Of each way to be shown more than are given.
    const last = 2 * RECENTLY_DONE + 5;
    for (let i = 0; i <= last; i++) await put(f, `d${i}`, { ownerId: f.ids.pat, shownTo: i % 2 ? "everyone" : "parents", status: "done", doneAt: NOW + i, doneById: f.ids.alex, dueDay: TODAY - i });
    const { tasks, done } = await f.as.pat.query(api.tasks.list, { whose: "everyone", limit: 50 });
    expect(tasks).toEqual([]);
    expect(done.map((task) => task.title)).toEqual(Array.from({ length: RECENTLY_DONE }, (_, i) => `Title-of-d${last - i}`));
    expect(done[0]).toMatchObject({ isDone: true, doneBy: "Alex", doneAt: NOW + last });
  });

  // What a query read decides when Convex runs it again.
  it("read no Task that they may not show, nor any that is not in them", async () => {
    const f = await family();
    // Passes each call on, and keeps the title of each row that comes back.
    const watched = <V,>(value: V, read: Set<string>): V => {
      if (typeof value === "function") return ((...args: unknown[]) => watched((value as (...args: unknown[]) => unknown)(...args), read)) as V;
      if (typeof value !== "object" || value === null) return value;
      if (value instanceof Promise) return value.then((v: unknown) => watched(v, read)) as V;
      if ("title" in value) read.add((value.title as string).replace("Title-of-", ""));
      if (Array.isArray(value)) return value.map((v: unknown) => watched(v, read)) as V;
      if ("_id" in value) return value;
      return new Proxy(value, {
        get: (target, key) => {
          const it = (target as Record<string | symbol, unknown>)[key];
          return typeof it === "function" ? watched((it as (...args: unknown[]) => unknown).bind(target), read) : key === "value" ? watched(it, read) : it;
        },
      });
    };
    for (const person of PEOPLE) {
      for (const whose of ["mine", "everyone"] as const) {
        const read = new Set<string>();
        await f.t.run(async (ctx) => {
          const member = (await ctx.db.get("members", f.ids[person]))!;
          await listTasks({ ...ctx, db: watched(ctx.db, read) } as MutationCtx, { kind: "member", member }, { whose, limit: 50 });
        });
        expect([person, whose, [...read].filter((key) => !maySee(person, key as Key))]).toEqual([person, whose, []]);
        if (person !== "robin" || whose === "everyone") expect([person, whose, read.size > 0]).toEqual([person, whose, true]);
      }
    }
  });

  it("hold what a Child gave to a Parent once, whoever sees it", async () => {
    const f = await everybody();
    for (const shownTo of ["everyone", "owner", "parents"]) await put(f, shownTo, { ownerId: f.ids.sam, assigneeId: f.ids.alex, shownTo });
    expect([await titles(f.as.sam, "everyone"), await titles(f.as.sam, "mine")]).toEqual([["everyone", "owner", "parents"], []]);
    for (const whose of ["everyone", "mine"] as const) expect(await titles(f.as.alex, whose)).toEqual(["everyone", "owner", "parents"]);
    expect(await titles(f.as.robin, "everyone")).toEqual(["everyone"]);
  });

  // As rows are whose version was taken back: the word for who sees them is one
  // that this code does not know, or is not there.
  it("hold for its Owner alone a Task whose shownTo is absent or unknown, whoever it was given to", async () => {
    const f = await everybody();
    const { ids } = f;
    const givenBy: Record<Person, string[]> = { pat: [], alex: [], sam: [], robin: [] };
    for (const owner of PEOPLE) {
      for (const assignee of PEOPLE.filter((person) => person !== owner)) {
        for (const shownTo of [undefined, "a-word", "neighbors", "zebras"]) {
          for (const status of ["open", "done"]) {
            const name = `${owner}-${assignee}-${shownTo}-${status}`;
            await put(f, name, { ownerId: ids[owner], assigneeId: ids[assignee], shownTo, status, doneAt: status === "done" ? NOW : undefined });
            givenBy[owner].push(name);
          }
        }
      }
    }
    for (const person of PEOPLE) {
      const { tasks, done } = await f.as[person].query(api.tasks.list, { whose: "everyone", limit: 50 });
      expect([person, [...tasks, ...done].map((task) => task.title.replace("Title-of-", "")).sort()]).toEqual([person, givenBy[person].sort()]);
      const mine = await f.as[person].query(api.tasks.list, { whose: "mine", limit: 50 });
      expect([...mine.tasks, ...mine.done]).toEqual([]);
    }
  });

  it("hold for its Owner alone what is in a Project whose shownTo is unknown, whoever it was given to", async () => {
    const f = await everybody();
    for (const owner of ["pat", "sam"] as const) {
      const projectId = await putProject(f, owner, { ownerId: f.ids[owner], shownTo: "neighbors" });
      for (const other of PEOPLE) await put(f, `${owner}-${other}`, { ownerId: f.ids[other], assigneeId: f.ids[other], projectId });
      await put(f, `${owner}-anyone`, { ownerId: f.ids.alex, projectId });
    }
    const lists = async (person: Person) => (await Promise.all((["everyone", "mine"] as const).map(async (whose) => await titles(f.as[person], whose)))).map((list) => list.sort());
    expect(await lists("pat")).toEqual([["pat-alex", "pat-anyone", "pat-robin", "pat-sam"], ["pat-pat"]]);
    expect(await lists("sam")).toEqual([["sam-alex", "sam-anyone", "sam-pat", "sam-robin"], ["sam-sam"]]);
    for (const person of ["alex", "robin"] as const) expect(await lists(person)).toEqual([[], []]);
  });

  it("leave out one that was given to someone who may not see it, were there one", async () => {
    const f = await everybody();
    await put(f, "wrong", { ownerId: f.ids.pat, shownTo: "parents", assigneeId: f.ids.sam });
    expect([await titles(f.as.sam, "mine"), await titles(f.as.sam, "everyone"), await titles(f.as.alex, "everyone")]).toEqual([[], [], ["wrong"]]);
  });

  it("go by the Project, were there a Task in one that says something else", async () => {
    const f = await everybody();
    const own = await putProject(f, "patsOwn", { ownerId: f.ids.pat, shownTo: "owner" });
    const taskId = await put(f, "wrong", { ownerId: f.ids.sam, projectId: own, shownTo: "everyone", assigneeId: f.ids.sam });
    for (const person of ["alex", "sam", "robin"] as const) {
      expect([person, await titles(f.as[person], "mine"), await titles(f.as[person], "everyone"), await refusal(read(f, taskId, person))]).toEqual([person, [], [], NO_SUCH_TASK]);
    }
    expect(await titles(f.as.pat, "everyone")).toEqual([]);
    expect(await read(f, taskId)).toMatchObject({ shownTo: "owner", project: { name: "Name-of-patsOwn" } });
  });

  // Each tick makes the lists on every open page read again, and a done Task
  // stays for good. So what is read may not grow with the ones that are there.
  it("read no more of the done and open ones than they show, however many there are", async () => {
    const f = await family();
    const { pat, alex, sam } = f.ids;
    const { patsForEveryone, patsOwn, samsOwn } = f.projects;
    const cost = async (person: Person, whose: Whose) =>
      await f.t.run(async (ctx) => {
        const member = (await ctx.db.get("members", f.ids[person]))!;
        const before = (await ctx.meta.getTransactionMetrics()).documentsRead.used;
        await listTasks(ctx, { kind: "member", member }, { whose, limit: 5 });
        return (await ctx.meta.getTransactionMetrics()).documentsRead.used - before;
      });
    const before = await Promise.all(PEOPLE.flatMap((person) => (["mine", "everyone"] as const).map(async (whose) => await cost(person, whose))));
    await f.t.run(async (ctx) => {
      const places = [
        ...([[pat, pat, "everyone"], [pat, sam, "everyone"], [pat, undefined, "everyone"], [pat, pat, "owner"], [sam, sam, "everyone"], [sam, sam, "owner"], [sam, pat, "everyone"], [sam, alex, "everyone"], [sam, pat, undefined], [sam, pat, "neighbors"], [sam, sam, "neighbors"], [pat, sam, undefined], [pat, pat, "neighbors"]] as const).map(([ownerId, assigneeId, shownTo]) => ({ ownerId, assigneeId, shownTo })),
        ...([[patsForEveryone, pat, sam], [patsForEveryone, pat, undefined], [patsForEveryone, sam, pat], [patsOwn, pat, pat], [patsOwn, pat, undefined], [samsOwn, sam, sam], [samsOwn, sam, pat]] as const).map(([projectId, ownerId, assigneeId]) => ({ projectId, ownerId, assigneeId })),
      ];
      for (const place of places) {
        for (let i = 0; i < 100; i++) {
          const doneAt = i % 2 ? NOW + i : undefined;
          await ctx.db.insert("tasks", { title: "x", ...place, status: doneAt ? "done" : "open", doneAt, hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: sortAtOf({ doneAt }), version: 1 });
        }
      }
    });
    // Of 2,000 more: the 6 open and 20 done ones of a list, and one of each part
    // that has now something, twice.
    const now = await Promise.all(PEOPLE.flatMap((person) => (["mine", "everyone"] as const).map(async (whose) => await cost(person, whose))));
    expect(now.map((n, i) => n - before[i])).toEqual(now.map(() => expect.toSatisfy((more: number) => more <= 6 + RECENTLY_DONE + 2 * 11)));
  });

  it("say what a row needs, and whether its tick is the caller's to set", async () => {
    const f = await family();
    const row = async (person: Person, key: Key, whose: Whose = "everyone") => (await f.as[person].query(api.tasks.list, { whose, limit: 50 })).tasks.find((task) => task._id === f.made[key]);
    expect(await row("sam", "patsGivenToSam")).toEqual({
      _id: f.made.patsGivenToSam,
      createdAt: expect.any(Number),
      title: "Title-of-patsGivenToSam",
      owner: { _id: f.ids.pat, name: "Pat" },
      assignee: { _id: f.ids.sam, name: "Sam" },
      shownTo: "everyone",
      dueDay: TODAY,
      repeats: { every: "week", from: "due", firstDay: TODAY, timeZone: "UTC" },
      hasNotes: true,
      subtasksTotal: 1,
      subtasksDone: 0,
      isDone: false,
      isChore: false,
      tick: "allow",
      // It is in no Project, so there is no board to move it on.
      mayMove: false,
    });
    expect((await row("sam", "patsForEveryone"))?.tick).toBe("allow");
    expect((await row("robin", "patsGivenToSam"))?.tick).toBe("propose");
    expect((await row("alex", "patsGivenToSam"))?.tick).toBe("allow");
    await setAccess(f, "sam", "see");
    expect((await row("sam", "patsForEveryone"))?.tick).toBe("refuse");
  });

  it.each([
    ["act", "allow"],
    ["suggest", "propose"],
    ["see", "refuse"],
  ] as const)("say to a Child at %s that to add one is: %s", async (level, add) => {
    const f = await everybody();
    await setAccess(f, "sam", level);
    for (const whose of ["mine", "everyone"] as const) expect((await f.as.sam.query(api.tasks.list, { whose, limit: 50 })).add).toBe(add);
  });

  it("are refused by another name or length, without repeating it", async () => {
    const f = await everybody();
    expect(await refusal(f.as.pat.query(api.tasks.list, { whose: "secret", limit: 50 }))).toBe("A list of Tasks is mine or everyone's");
    for (const limit of [0, -1, 1.5, Number.NaN, 2001]) expect(await refusal(f.as.pat.query(api.tasks.list, { whose: "mine", limit }))).toBe("A list gives from 1 to 2000 Tasks");
  });
});

it("one answer for no: a Task that is not theirs, is gone, never was, or is no Task", async () => {
  const f = await family();
  const gone = await put(f, "gone", { ownerId: f.ids.pat, shownTo: "everyone" });
  await f.as.pat.mutation(api.tasks.remove, { taskId: gone, version: 1 });
  for (const taskId of [f.made.patsOwn, gone, f.ids.sam, "no such id", "x".repeat(60)]) {
    for (const [name, fn] of Object.entries(FUNCTIONS)) if (fn.opens === "one") expect([name, taskId, await refusal(fn.call(f.as.sam, taskId, f.ids))]).toEqual([name, taskId, NO_SUCH_TASK]);
  }
  // Also to someone whose words or version are wrong: nothing else is said first.
  for (const over of [{ version: 7 }, { shownTo: "owner" as const }, { assigneeId: f.ids.robin }, { assigneeId: "nobody" }]) {
    expect(await refusal(f.as.sam.mutation(api.tasks.change, { taskId: f.made.patsOwn, ...CHANGED, ...over }))).toBe(NO_SUCH_TASK);
  }
  expect(await refusal(f.as.sam.mutation(api.tasks.tick, { taskId: f.made.patsOwn, subtaskId: "none", done: true }))).toBe(NO_SUCH_TASK);
  expect(await refusal(f.as.alex.mutation(api.tasks.remove, { taskId: f.made.patsOwn, version: 9 }))).toBe(NO_SUCH_TASK);
});

// --- Changing them. ------------------------------------------------------------

describe("adding one", () => {
  it("keeps all that was typed, and no row of details for a title alone", async () => {
    const f = await everybody();
    await add(f, "pat");
    expect(await f.t.run(async (ctx) => await ctx.db.query("taskDetails").collect())).toEqual([]);
    const taskId = await add(f, "pat", { title: " Paint ", assigneeId: f.ids.sam, dueDay: TODAY, dueMinutes: 540, timeZone: "America/Chicago", notes: "Two coats", subtasks: [{ title: "Tape" }, { title: "Roll" }] });
    expect(await read(f, taskId)).toMatchObject({
      title: "Paint",
      owner: { name: "Pat" },
      assignee: { name: "Sam" },
      dueDay: TODAY,
      dueMinutes: 540,
      timeZone: "America/Chicago",
      shownTo: "everyone",
      notes: "Two coats",
      hasNotes: true,
      subtasksTotal: 2,
      subtasksDone: 0,
      subtasks: [{ title: "Tape", done: false }, { title: "Roll", done: false }],
      version: 1,
      isDone: false,
    });
    const [tape, roll] = (await read(f, taskId)).subtasks;
    expect(tape.id).not.toBe(roll.id);
  });

  it("refuses to give it to someone who could not see it, and says what to change without its title", async () => {
    const f = await everybody();
    const { pat, alex, sam, robin, max } = f.ids;
    const TABLE: [Person, AddTask["shownTo"], Id<"members">, string | null][] = [
      ["pat", "owner", pat, null],
      ["pat", "owner", alex, "Alex"],
      ["pat", "owner", sam, "Sam"],
      ["pat", "parents", alex, null],
      ["pat", "parents", sam, "Sam"],
      ["pat", "everyone", sam, null],
      ["sam", "owner", sam, null],
      ["sam", "owner", pat, null],
      ["sam", "owner", robin, "Robin"],
      ["sam", "parents", robin, "Robin"],
    ];
    for (const [who, shownTo, assigneeId, name] of TABLE) {
      const said = await refusal(f.as[who].mutation(api.tasks.add, { ...MILK, shownTo, assigneeId }));
      expect([who, shownTo, assigneeId, said]).toEqual([who, shownTo, assigneeId, name ? `${name} could not see this Task. Show it to more people, or give it to someone else` : "no refusal"]);
    }
    expect(await refusal(f.as.pat.mutation(api.tasks.add, { ...MILK, assigneeId: max }))).toBe("That Member is no longer in the Family");
    await setAccess(f, "sam", "off");
    expect(await refusal(f.as.pat.mutation(api.tasks.add, { ...MILK, assigneeId: sam }))).toBe("Sam does not use Tasks: their Access is Off. Give it to someone else");
  });

  it("stops at a limit of the Owner's own, so nobody learns how many others keep", async () => {
    const f = await everybody();
    await f.t.run(async (ctx) => {
      const row: Row = { title: "x", ownerId: f.ids.pat, shownTo: "owner", status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: 1, version: 1 };
      for (let i = 0; i < MAX_OPEN_TASKS; i++) await ctx.db.insert("tasks", row);
    });
    expect(await refusal(f.as.pat.mutation(api.tasks.add, MILK))).toBe(`Pat has ${MAX_OPEN_TASKS} open Tasks, which is the most. Finish or delete some first`);
    await add(f, "alex");
    await add(f, "sam");
    // One off the list makes room.
    const first = (await all(f.t))[0];
    await f.as.pat.mutation(api.tasks.tick, { taskId: first._id, done: true });
    await add(f, "pat");
    // And an undo is never refused.
    expect(await f.as.pat.mutation(api.tasks.tick, { taskId: first._id, done: false })).toEqual({ status: "applied" });
  });

  it("holds a Child to that limit when they ask, and when a Parent says yes", async () => {
    const f = await everybody();
    const row: Row = { title: "x", ownerId: f.ids.sam, shownTo: "owner", status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: 1, version: 1 };
    await f.t.run(async (ctx) => {
      for (let i = 1; i < MAX_OPEN_TASKS; i++) await ctx.db.insert("tasks", row);
    });
    const asked = { ...MILK, assigneeId: f.ids.robin };
    expect(await f.as.sam.mutation(api.tasks.add, asked)).toMatchObject({ status: "proposed" });
    await f.t.run(async (ctx) => void (await ctx.db.insert("tasks", row)));
    const full = `Sam has ${MAX_OPEN_TASKS} open Tasks, which is the most. Finish or delete some first`;
    expect(await refusal(f.as.sam.mutation(api.tasks.add, asked))).toBe(full);
    expect(await refusal(approve(f))).toBe(full);
    expect(await waiting(f)).toHaveLength(1);
  });

  it("has a line in the Activity when it is given to someone else, and only then", async () => {
    const f = await everybody();
    await add(f, "pat");
    await add(f, "pat", { assigneeId: f.ids.pat });
    expect(await lines(f)).toEqual([]);
    const taskId = await add(f, "pat", { assigneeId: f.ids.alex, shownTo: "parents" });
    expect(await lines(f)).toEqual(["Pat gave Alex the Task Buy milk"]);
    // Not again when something else about it changes, nor when it is taken back.
    await change(f, "pat", taskId, { title: "Buy bread" });
    await change(f, "pat", taskId, { assigneeId: undefined });
    expect(await lines(f)).toHaveLength(1);
  });

  it("lets a Child add for themselves or Anyone, and asks a Parent to give it to someone else", async () => {
    const f = await everybody();
    await add(f, "sam");
    await add(f, "sam", { assigneeId: f.ids.sam, shownTo: "owner" });
    expect(await waiting(f)).toEqual([]);
    const asked = { ...MILK, assigneeId: f.ids.robin, dueDay: TODAY, dueMinutes: 1050, timeZone: "America/Chicago", notes: "Two liters", subtasks: [{ title: "Take a bag" }] };
    expect(await f.as.sam.mutation(api.tasks.add, asked)).toMatchObject({ status: "proposed" });
    expect((await waiting(f)).map(({ proposer, summary }) => [proposer, summary])).toEqual([
      ["Sam", "Add the Task Buy milk (for Robin, due Mon, Jan 4, 2027, 5:30 PM (America/Chicago), notes “Two liters”, subtasks “Take a bag”)"],
    ]);
    await approve(f);
    expect(await newest(f.t)).toMatchObject({ title: "Buy milk", ownerId: f.ids.sam, assigneeId: f.ids.robin, dueMinutes: 1050 });
    expect((await lines(f))[1]).toBe("Sam gave Robin the Task Buy milk");
    // Asked for a Parent, of a Private one: the summary says who sees it.
    await f.as.sam.mutation(api.tasks.add, { ...MILK, assigneeId: f.ids.pat, shownTo: "owner" });
    expect((await waiting(f))[0].summary).toBe("Add the Task Buy milk (for Pat, shown to the Parents only)");
  });
});

describe("changing one", () => {
  it("replaces what the form holds, keeps the rest, and counts one version", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { dueDay: TODAY, dueMinutes: 60, timeZone: "UTC", notes: "Old", subtasks: [{ title: "One" }, { title: "Two" }] });
    const [one, two] = (await read(f, taskId)).subtasks;
    await f.as.sam.mutation(api.tasks.tick, { taskId, subtaskId: two.id, done: true });
    // Alex's form was open before Sam's tick, which stays.
    expect(await change(f, "alex", taskId, { title: "Buy bread", dueDay: undefined, dueMinutes: undefined, timeZone: undefined, notes: undefined, subtasks: [{ title: "Three" }, { id: two.id, title: "Two, again" }, { id: "never", title: "Four" }] })).toEqual({ status: "applied" });
    const now = await read(f, taskId);
    expect(now).toMatchObject({ title: "Buy bread", version: 2, shownTo: "everyone", owner: { name: "Pat" }, hasNotes: false, subtasksTotal: 3, subtasksDone: 1 });
    expect([now.dueDay, now.dueMinutes, now.timeZone, now.notes]).toEqual([undefined, undefined, undefined, undefined]);
    expect(now.subtasks.map(({ title, done }) => [title, done])).toEqual([["Three", false], ["Two, again", true], ["Four", false]]);
    expect(now.subtasks.map(({ id }) => id)).not.toContain(one.id);
    // It is where its new day puts it.
    expect((await all(f.t))[0].sortAt).toBe(sortAtOf({}));
    // One sent twice is two, so that a tick is of one.
    await change(f, "pat", taskId, { subtasks: [{ id: two.id, title: "Two" }, { id: two.id, title: "Two" }] });
    expect(new Set((await read(f, taskId)).subtasks.map(({ id }) => id)).size).toBe(2);
    await change(f, "pat", taskId, { subtasks: [] });
    expect(await f.t.run(async (ctx) => await ctx.db.query("taskDetails").collect())).toEqual([]);
  });

  it("is refused when somebody else changed it first, but not by a tick", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat");
    const [pats, alexs] = [await form(f, taskId, { title: "Pat's" }), await form(f, taskId, { title: "Alex's" })];
    await f.as.sam.mutation(api.tasks.tick, { taskId, done: true });
    await f.as.pat.mutation(api.tasks.change, pats);
    expect(await refusal(f.as.alex.mutation(api.tasks.change, alexs))).toBe("This Task changed since; look at it again");
    expect(await refusal(f.as.alex.mutation(api.tasks.remove, { taskId, version: 1 }))).toBe("This Task changed since; look at it again");
    // A done one stays among the done ones, by when it was done.
    const done = await newest(f.t);
    expect(done).toMatchObject({ title: "Pat's", status: "done", sortAt: done.doneAt });
  });

  it("lets the Owner say who sees it, and a Parent for a Child's", async () => {
    const f = await everybody();
    const pats = await add(f, "pat");
    expect((await read(f, pats, "alex")).mayChooseWhoSees).toBe(false);
    expect(await refusal(change(f, "alex", pats, { shownTo: "parents" }))).toBe("Only the Owner says who sees this Task");
    // What it is already is no choice.
    expect(await change(f, "alex", pats, { shownTo: "everyone" })).toEqual({ status: "applied" });
    expect(await change(f, "pat", pats, { shownTo: "parents" })).toEqual({ status: "applied" });
    expect(await refusal(read(f, pats, "sam"))).toBe(NO_SUCH_TASK);
    const sams = await add(f, "sam");
    expect((await read(f, sams, "robin")).mayChooseWhoSees).toBe(false);
    expect(await refusal(change(f, "robin", sams, { shownTo: "owner" }))).toBe("Only the Owner says who sees this Task");
    expect(await change(f, "alex", sams, { shownTo: "owner" })).toEqual({ status: "applied" });
    expect(await refusal(read(f, sams, "robin"))).toBe(NO_SUCH_TASK);
    expect(await change(f, "sam", sams, { shownTo: "everyone" })).toEqual({ status: "applied" });
  });

  it("does not take it from the sight of whom it is given to", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { assigneeId: f.ids.sam });
    for (const shownTo of ["parents", "owner"] as const) {
      expect(await refusal(change(f, "pat", taskId, { shownTo }))).toBe("Sam could not see this Task. Show it to more people, or give it to someone else");
    }
    expect(await change(f, "pat", taskId, { shownTo: "owner", assigneeId: undefined })).toEqual({ status: "applied" });
    // One whose Access went Off since keeps what they were given.
    const robins = await add(f, "pat", { assigneeId: f.ids.robin });
    await setAccess(f, "robin", "off");
    expect(await change(f, "pat", robins, { title: "Buy bread" })).toEqual({ status: "applied" });
  });

  it("waits for a Parent when a Child asks it of a Task that is not theirs, and says each thing that changes", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { notes: "Old", subtasks: [{ title: "One" }] });
    const asked = { title: "Buy bread", assigneeId: f.ids.robin, dueDay: TODAY + 1, notes: "n".repeat(400), subtasks: [] };
    expect(await change(f, "sam", taskId, asked)).toMatchObject({ status: "proposed" });
    expect((await waiting(f))[0].summary).toBe(`Change the Task Buy milk: title Buy bread, for Robin, due Tue, Jan 5, 2027, notes “${"n".repeat(300)}…”, no subtasks`);
    expect(await read(f, taskId)).toMatchObject({ title: "Buy milk", version: 1 });
    await approve(f);
    expect(await read(f, taskId)).toMatchObject({ title: "Buy bread", notes: "n".repeat(400), assignee: { name: "Robin" }, version: 2, owner: { name: "Pat" } });
    expect((await lines(f))[1]).toBe("Sam gave Robin the Task Buy bread");
    // One that was changed since cannot be said yes to.
    await change(f, "sam", taskId, { title: "Third" });
    await change(f, "pat", taskId, { title: "Second" });
    expect(await refusal(approve(f))).toBe("This Task changed since; look at it again");
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Task Buy bread: title Third"]);
    expect((await read(f, taskId)).title).toBe("Second");
  });

  // Convex takes no text with half a sign in it, and would refuse the Proposal.
  it("cuts long notes and subtasks in the summary between two signs, never through one", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat");
    await change(f, "sam", taskId, { notes: `${"n".repeat(299)}😀😀`, subtasks: [{ title: "s".repeat(249) }, { title: `${"s".repeat(48)}😀😀` }] });
    const [{ summary }] = await waiting(f);
    // Which throws at half a sign.
    expect(() => encodeURIComponent(summary)).not.toThrow();
    expect(summary).toContain(`notes “${"n".repeat(299)}…”`);
  });

  it("says a new time, no day and nothing new too", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { dueDay: TODAY, dueMinutes: 1439, timeZone: "UTC" });
    for (const over of [{ dueMinutes: undefined, timeZone: undefined }, { timeZone: "America/Chicago" }, { dueDay: undefined, dueMinutes: undefined }, {}]) await change(f, "sam", taskId, over);
    expect((await waiting(f)).map((p) => p.summary.replace("Change the Task Buy milk: ", ""))).toEqual(["due Mon, Jan 4, 2027", "due Mon, Jan 4, 2027, 11:59 PM (America/Chicago)", "no due day", "nothing new"]);
  });

  it("lets a Child change one they added, until a Parent said yes to give it to someone else", async () => {
    const f = await everybody();
    const taskId = await add(f, "sam", { assigneeId: f.ids.sam });
    expect(await change(f, "sam", taskId, { title: "Mine", assigneeId: undefined })).toEqual({ status: "applied" });
    expect(await change(f, "sam", taskId, { assigneeId: f.ids.robin })).toMatchObject({ status: "proposed" });
    await approve(f);
    expect((await read(f, taskId, "sam")).change).toBe("propose");
    expect(await change(f, "sam", taskId, { title: "Do my homework" })).toMatchObject({ status: "proposed" });
    expect(await f.as.sam.mutation(api.tasks.remove, { taskId, version: 3 })).toMatchObject({ status: "proposed" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Task Mine: title Do my homework", "Delete the Task Mine"]);
  });
});

describe("a tick", () => {
  it("finishes a Task once, whoever ticks second or twice, and opens it again", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { dueDay: TODAY });
    expect(await f.as.sam.mutation(api.tasks.tick, { taskId, done: true })).toMatchObject({ status: "applied" });
    const done = await everything(f.t);
    vi.setSystemTime(NOW + 1000);
    for (const person of ["sam", "alex", "robin"] as const) expect(await f.as[person].mutation(api.tasks.tick, { taskId, done: true })).toEqual({ status: "applied" });
    expect(await everything(f.t)).toBe(done);
    const { doneAt, ...rest } = await read(f, taskId);
    expect(rest).toMatchObject({ isDone: true, doneBy: "Sam", version: 1 });
    expect(doneAt! - NOW).toBeLessThan(1000);
    for (const person of ["sam", "alex"] as const) await f.as[person].mutation(api.tasks.tick, { taskId, done: false });
    const open = await newest(f.t);
    expect([open.status, open.doneAt, open.doneById, open.sortAt]).toEqual(["open", undefined, undefined, sortAtOf({ dueDay: TODAY })]);
    // No line in the Activity for any of it.
    expect(await lines(f)).toEqual([]);
  });

  it("two at the same moment leave one done Task", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat");
    await Promise.all((["pat", "alex", "sam", "robin"] as const).map(async (person) => await f.as[person].mutation(api.tasks.tick, { taskId, done: true })));
    expect((await all(f.t)).map(({ status, version }) => [status, version])).toEqual([["done", 1]]);
  });

  it("is named only to whoever set it, and what names it takes back no tick of somebody else", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat");
    const tick = async (person: "sam" | "alex", args: { done: boolean; doneAt?: number }) => await f.as[person].mutation(api.tasks.tick, { taskId, ...args });
    const sams = await tick("sam", { done: true });
    expect(sams).toEqual({ status: "applied", doneAt: (await read(f, taskId)).doneAt });
    expect(await tick("alex", { done: true })).toEqual({ status: "applied" });
    // Alex opens it and does it again: Sam's own tick is no more.
    vi.setSystemTime(NOW + 1000);
    expect(await tick("alex", { done: false })).toEqual({ status: "applied" });
    const alexs = await tick("alex", { done: true });
    const done = await everything(f.t);
    expect(await refusal(tick("sam", { done: false, doneAt: sams.doneAt }))).toBe("This Task changed since; look at it again");
    expect(await everything(f.t)).toBe(done);
    expect(await tick("alex", { done: false, doneAt: alexs.doneAt })).toEqual({ status: "applied" });
    // It is open already.
    expect(await tick("sam", { done: false, doneAt: sams.doneAt })).toEqual({ status: "applied" });
    expect(await read(f, taskId)).toMatchObject({ isDone: false });
  });

  it("of a subtask is counted, and leaves the Task open", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { subtasks: [{ title: "One" }, { title: "Two" }] });
    const [one] = (await read(f, taskId)).subtasks;
    for (const done of [true, true]) await f.as.sam.mutation(api.tasks.tick, { taskId, subtaskId: one.id, done });
    expect(await read(f, taskId)).toMatchObject({ isDone: false, subtasksDone: 1, subtasks: [{ done: true }, { done: false }], version: 1 });
    await f.as.sam.mutation(api.tasks.tick, { taskId, subtaskId: one.id, done: false });
    expect(await read(f, taskId)).toMatchObject({ subtasksDone: 0 });
    expect(await refusal(f.as.sam.mutation(api.tasks.tick, { taskId, subtaskId: "gone", done: true }))).toBe("That subtask is gone");
  });

  it("waits for a Parent from a Child at Suggest, or on a Task given to someone else", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { assigneeId: f.ids.robin, subtasks: [{ title: "One" }] });
    const [one] = (await read(f, taskId)).subtasks;
    await setAccess(f, "robin", "suggest");
    await f.as.sam.mutation(api.tasks.tick, { taskId, subtaskId: one.id, done: true });
    await f.as.sam.mutation(api.tasks.tick, { taskId, subtaskId: one.id, done: false });
    await f.as.robin.mutation(api.tasks.tick, { taskId, done: false });
    await f.as.robin.mutation(api.tasks.tick, { taskId, done: true });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Tick “One” in the Task Buy milk", "Untick “One” in the Task Buy milk", "Open the Task Buy milk again", "Finish the Task Buy milk"]);
    for (let i = 0; i < 4; i++) await approve(f);
    expect(await read(f, taskId)).toMatchObject({ isDone: true, doneBy: "Robin" });
  });
});

describe("deleting one", () => {
  it("takes all of it, declines what waits on it, and leaves a line", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat", { notes: "Old" });
    const other = await add(f, "pat", { title: "Other" });
    await change(f, "sam", taskId, { title: "Buy bread" });
    await change(f, "robin", other, { title: "Another" });
    expect(await f.as.alex.mutation(api.tasks.remove, { taskId, version: 1 })).toEqual({ status: "applied" });
    expect((await all(f.t)).map((task) => task.title)).toEqual(["Other"]);
    expect(await f.t.run(async (ctx) => await ctx.db.query("taskDetails").collect())).toEqual([]);
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Task Other: title Another"]);
    expect((await lines(f)).slice(0, 2)).toEqual(["Alex deleted the Task Buy milk", "Alex declined what Sam proposed in Tasks: Change the Task Buy milk: title Buy bread"]);
  });

  it("asked by a Child is one Proposal, answered once", async () => {
    const f = await everybody();
    const taskId = await add(f, "pat");
    await f.as.sam.mutation(api.tasks.remove, { taskId, version: 1 });
    await f.as.robin.mutation(api.tasks.remove, { taskId, version: 1 });
    await approve(f);
    expect(await all(f.t)).toEqual([]);
    const proposals = await f.t.run(async (ctx) => await ctx.db.query("proposals").collect());
    expect(proposals.map((p) => [p.proposerName, p.status])).toEqual([["Sam", "approved"], ["Robin", "declined"]]);
    expect((await lines(f)).filter((line) => /approved|declined/.test(line))).toHaveLength(2);
  });
});

describe("a Task that becomes Private", () => {
  it("declines the Proposals of those who no longer see it, and of nobody else", async () => {
    const f = await everybody();
    const pats = await add(f, "pat");
    const sams = await add(f, "sam");
    await change(f, "sam", pats, { title: "Sam's idea" });
    await change(f, "robin", sams, { title: "Robin's idea" });
    // Still seen by the Parents, and by whom it is of.
    await setAccess(f, "sam", "suggest");
    await change(f, "sam", sams, { title: "Better" });
    await change(f, "alex", sams, { shownTo: "owner" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Task Buy milk: title Sam's idea", "Change the Task Buy milk: title Better"]);
    await change(f, "pat", pats, { shownTo: "owner" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Task Buy milk: title Better"]);
  });

  it("leaves nothing for the other Parent from then on: no line, whatever is done to it", async () => {
    const f = await everybody();
    const { as, ids } = f;
    const before = [await as.alex.query(api.activity.recent, {}), await as.alex.query(api.proposals.pending, {})];
    const taskId = await add(f, "pat", { shownTo: "owner", assigneeId: ids.pat, notes: "Secret", subtasks: [{ title: "One" }] });
    const [one] = (await read(f, taskId)).subtasks;
    await change(f, "pat", taskId, { title: "A present", assigneeId: undefined });
    await as.pat.mutation(api.tasks.tick, { taskId, subtaskId: one.id, done: true });
    await as.pat.mutation(api.tasks.tick, { taskId, done: true });
    await as.pat.mutation(api.tasks.tick, { taskId, done: false });
    await as.pat.mutation(api.tasks.remove, { taskId, version: 2 });
    expect([await as.alex.query(api.activity.recent, {}), await as.alex.query(api.proposals.pending, {})]).toEqual(before);
  });
});

describe("a Member who leaves", () => {
  it("takes their Private Tasks along, leaves the rest to the Parent who removes them, and what they were given to Anyone", async () => {
    const f = await family();
    const { as, ids, made, projects } = f;
    const doneOne = await put(f, "samsDone", { ownerId: ids.sam, shownTo: "owner", status: "done", doneAt: NOW });
    const robins = await put(f, "robinsForSam", { ownerId: ids.robin, shownTo: "everyone", assigneeId: ids.sam, status: "done", doneAt: NOW, doneById: ids.sam });
    // Those in a Private Project are among them, the done ones too. Pat's there,
    // and those in a Project that others see, are not.
    const doneInOwn = await put(f, "samsDoneInOwn", { ownerId: ids.sam, projectId: projects.samsOwn, status: "done", doneAt: NOW });
    const shared = await putProject(f, "samsForEveryone", { ownerId: ids.sam, shownTo: "everyone" });
    const doneInShared = await put(f, "samsDoneInShared", { ownerId: ids.sam, projectId: shared, status: "done", doneAt: NOW });
    expect(await as.alex.query(api.tasks.thatGo, { memberId: ids.sam })).toEqual({ privateTasks: 7, privateProjects: 2, privateTemplates: 0 });
    await as.alex.mutation(api.members.remove, { memberId: ids.sam });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    const rows = await all(f.t);
    const left = (id: Id<"tasks">) => rows.find((task) => task._id === id);
    for (const id of [made.samsOwn, made.samsGivenToPat, made.samsUnknown, made.samsInSamsOwnForPat, made.samsInSamsUnknown, doneOne, doneInOwn]) expect(left(id)).toBeUndefined();
    expect(left(made.patsInSamsOwn)).toMatchObject({ ownerId: ids.pat, shownTo: "parents", version: 2 });
    expect(left(doneInShared)).toMatchObject({ ownerId: ids.alex, projectId: shared });
    for (const id of [made.samsForEveryone, made.samsForParents]) expect(left(id)).toMatchObject({ ownerId: ids.alex, version: 2 });
    expect(left(made.samsInPatsForEveryone)).toMatchObject({ ownerId: ids.alex, projectId: projects.patsForEveryone, sectionId: "buy" });
    expect(left(made.samsInPatsForEveryone)?.assigneeId).toBeUndefined();
    for (const id of [made.patsGivenToSam, robins]) {
      expect(left(id)).toMatchObject({ version: 2 });
      expect(left(id)?.assigneeId).toBeUndefined();
    }
    expect(left(made.patsOwn)).toMatchObject({ version: 1 });
    // Nothing is left of what went, and what stayed still opens.
    expect(await f.t.run(async (ctx) => (await ctx.db.query("taskDetails").collect()).length)).toBe(rows.length);
    expect((await read(f, robins, "robin")).doneBy).toBeUndefined();
    expect((await as.pat.query(api.tasks.list, { whose: "everyone", limit: 50 })).tasks).toHaveLength(11);
  });

  it("who is a Parent has no number told of them, nor whether there is any", async () => {
    const f = await family();
    const { as, ids, made } = f;
    for (const memberId of [ids.pat, ids.alex, ids.max, "no such id", made.patsOwn]) expect(await as.alex.query(api.tasks.thatGo, { memberId })).toEqual({ privateTasks: null, privateProjects: null, privateTemplates: null });
    const line = async () => (await as.alex.query(api.activity.recent, {})).map((e) => describeActivity(e));
    const before = await line();
    await as.alex.mutation(api.members.remove, { memberId: ids.pat });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await line()).filter((said) => !before.includes(said))).toEqual(["Alex removed Pat"]);
    const rows = await all(f.t);
    for (const key of ["patsOwn", "patsUnknown", "patsOfAProject", "patsInPatsOwn", "patsInPatsOwnForPat", "patsInPatsUnknown"] as const) expect(rows.some((task) => task._id === made[key])).toBe(false);
    for (const key of ["patsForEveryone", "patsForParents", "patsGivenToSam", "patsGivenToAlex", "patsInPatsForParents", "patsInSamsOwn"] as const) {
      expect(await read(f, made[key], "alex")).toMatchObject({ owner: { name: "Alex" } });
    }
    const projects = await f.t.run(async (ctx) => await ctx.db.query("projects").collect());
    expect(projects.map((project) => [project.name, project.ownerId === ids.alex, project.version])).toEqual([
      ["Name-of-patsForEveryone", true, 2],
      ["Name-of-patsForParents", true, 2],
      ["Name-of-samsOwn", false, 1],
      ["Name-of-samsUnknown", false, 1],
    ]);
    expect(rows.filter((task) => task.assigneeId === ids.pat || task.ownerId === ids.pat)).toEqual([]);
  });

  // Convex stops a change at 4,096 reads, and a Member who cannot be removed
  // would stay. A done Task stays for good, and most have a title alone.
  it("is removed with three reads more, for a rule, for a Chore it became and for a Parents' Meeting it came of, for each Private Task that has a title alone", async () => {
    const readsToRemove = async (count: number) => {
      const f = await everybody();
      return await f.t.run(async (ctx) => {
        for (let i = 0; i < count; i++) {
          await ctx.db.insert("tasks", { title: "x", ownerId: f.ids.sam, shownTo: "owner", status: "done", doneAt: NOW + i, hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: NOW + i, version: 1 });
        }
        const [sam, pat] = [(await ctx.db.get("members", f.ids.sam))!, (await ctx.db.get("members", f.ids.pat))!];
        const before = (await ctx.meta.getTransactionMetrics()).databaseQueries.used;
        await releaseTasksOf(ctx, sam, pat);
        expect(await ctx.db.query("tasks").collect()).toEqual([]);
        return (await ctx.meta.getTransactionMetrics()).databaseQueries.used - before;
      });
    };
    expect(await readsToRemove(30)).toBe((await readsToRemove(0)) + 90);
  });

  it("is removed at once however many Private Tasks have notes: nobody sees one from then on, and the rows go some at a time", async () => {
    const f = await family();
    const { as, ids, made } = f;
    const putMany = async (count: number) => {
      const taskIds: Id<"tasks">[] = [];
      for (let i = 0; i < count; i++) taskIds.push(await put(f, "samsOwn", { ownerId: ids.sam, shownTo: "owner", assigneeId: ids.pat, status: "done", doneAt: NOW + i }));
      return taskIds;
    };
    const readsToRemove = async () => {
      let used = 0;
      await expect(
        f.t.run(async (ctx) => {
          await releaseTasksOf(ctx, (await ctx.db.get("members", ids.sam))!, (await ctx.db.get("members", ids.pat))!);
          used = (await ctx.meta.getTransactionMetrics()).databaseQueries.used;
          throw new Error("take it back");
        }),
      ).rejects.toThrow("take it back");
      return used;
    };
    const many = await putMany(TASKS_AT_ONCE);
    const reads = await readsToRemove();
    many.push(...(await putMany(TASKS_AT_ONCE)));
    expect(await readsToRemove()).toBe(reads);

    await as.pat.mutation(api.members.remove, { memberId: ids.sam });
    const left = (await all(f.t)).filter((task) => task.ownerId === ids.sam).map((task) => task._id);
    expect(left.length).toBeGreaterThan(TASKS_AT_ONCE / 2);
    for (const person of ["pat", "alex", "robin"] as const) {
      expect(await refusal(read(f, left[left.length - 1], person))).toBe(NO_SUCH_TASK);
      for (const whose of ["mine", "everyone"] as const) {
        const { tasks, done } = await as[person].query(api.tasks.list, { whose, limit: 50 });
        expect([...tasks, ...done].filter((task) => left.includes(task._id))).toEqual([]);
      }
    }

    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    const rows = await all(f.t);
    expect(rows.filter((task) => many.includes(task._id) || task.ownerId === ids.sam)).toEqual([]);
    const gone = ["samsOwn", "samsGivenToPat", "samsUnknown", "samsInSamsOwnForPat", "samsInSamsUnknown"];
    expect(rows.map((task) => task._id).sort()).toEqual(KEYS.filter((key) => !gone.includes(key)).map((key) => made[key]).sort());
    expect(await f.t.run(async (ctx) => (await ctx.db.query("taskDetails").collect()).length)).toBe(rows.length);
  });

  it("is the only one whose Tasks go: those of a Member who is there stay", async () => {
    const f = await family();
    await f.t.mutation(internal.members.forgetTasks, { memberId: f.ids.sam });
    expect(await all(f.t)).toHaveLength(KEYS.length);
  });

  it("cannot be given a Task by a Proposal that waited", async () => {
    const f = await everybody();
    await f.as.sam.mutation(api.tasks.add, { ...MILK, assigneeId: f.ids.robin });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.robin });
    expect(await refusal(approve(f))).toBe("That Member is no longer in the Family");
    await approve(f, false);
    expect(await all(f.t)).toEqual([]);
  });
});

describe("after a restore", () => {
  // An import keeps each id and when it was added, which convex-test cannot: the
  // rows come back as new ones with the same fields, and the details and the rule
  // follow their Task.
  async function restore(t: T) {
    await t.run(async (ctx) => {
      const [tasks, details] = [await ctx.db.query("tasks").collect(), await ctx.db.query("taskDetails").collect()];
      const projects = new Map<Id<"projects">, Id<"projects">>();
      for (const { _id, _creationTime, ...row } of await ctx.db.query("projects").collect()) {
        await ctx.db.delete("projects", _id);
        projects.set(_id, await ctx.db.insert("projects", row));
      }
      for (const { _id, _creationTime, ...row } of tasks) {
        await ctx.db.delete("tasks", _id);
        const back = await ctx.db.insert("tasks", { ...row, ...(row.projectId && { projectId: projects.get(row.projectId) ?? row.projectId }) });
        for (const { _id: detailsId, _creationTime: __, ...rest } of details.filter((d) => d.taskId === _id)) {
          await ctx.db.delete("taskDetails", detailsId);
          await ctx.db.insert("taskDetails", { ...rest, taskId: back });
        }
        for (const repeat of await ctx.db.query("taskRepeats").collect()) if (repeat.taskId === _id) await ctx.db.patch("taskRepeats", repeat._id, { taskId: back });
      }
    });
  }

  it("each Member finds what they had, and nothing more: the rows are all there is", async () => {
    const f = await family();
    await put(f, "done", { ownerId: f.ids.pat, shownTo: "owner", status: "done", doneAt: NOW, doneById: f.ids.pat });
    const shown = async () => {
      const lists = await Promise.all(PEOPLE.flatMap((person) => (["mine", "everyone"] as const).map(async (whose) => await f.as[person].query(api.tasks.list, { whose, limit: 50 }))));
      const projects = await Promise.all(PEOPLE.map(async (person) => (await f.as[person].query(api.projects.list, {})).projects));
      // Each Project opens with its Tasks in their sections.
      const pages = await Promise.all(PEOPLE.flatMap((person, i) => projects[i].map(async ({ _id }) => await f.as[person].query(api.projects.project, { projectId: _id, doneLimit: 5 }))));
      expect(pages.map((page) => page.tasks.length)).toEqual(pages.map((page) => page.openCount));
      // `words` is made of the ids (markOfWords), which are new here.
      return JSON.parse(JSON.stringify([lists, projects, pages], (key, value: unknown) => (["_id", "createdAt", "words"].includes(key) ? undefined : value))) as unknown;
    };
    const before = await shown();
    await restore(f.t);
    expect(await shown()).toEqual(before);
    const own = (await all(f.t)).find((task) => task.title === "Title-of-patsOwn")!;
    expect(await read(f, own._id)).toMatchObject({ notes: words("patsOwn").notes, subtasks: [{ title: words("patsOwn").subtask }] });
    expect(await refusal(read(f, own._id, "alex"))).toBe(NO_SUCH_TASK);
  });
});
