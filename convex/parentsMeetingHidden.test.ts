// What a Child learns of a Parents' Meeting (ADR-0023): every public function of the whole
// app is called as a Child in two Families that are alike, but that one of them has a
// Parents' Meeting, and all that comes of it. The whole answers are the same.
//
// The arguments are made from what each function says that it takes, so a new function is in
// here by itself. One that takes what Convex does not check says so, and needs a line in
// SENDS, or the first test fails. All Members and all that is said here is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { TableNames } from "./_generated/dataModel";
import type { AccessLevel } from "./lib/accessRules";
import { END } from "./lib/familyMeetingRules";
import { NO_SUCH_MEETING } from "./lib/familyMeeting";
import { everybody, NOW, put, putProject, refusal, TODAY, type As, type Family } from "./test.tasks";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

type World = Family & {
  // Of the Parents, by what a Child could have them from: a phone that they held.
  hidden: { meeting: string; past: string; item: string; line: string; task: string; pastTask: string; inProject: string; project: string; proposal: string; said: string };
  // What Sam sees.
  own: { task: string; project: string; ask: string; meeting: string };
};

const child = async (f: Family, level: AccessLevel) => {
  for (const area of ["meetings", "tasks"] as const) await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids.sam }, area, level });
};

// A Family in which there is something to see everywhere near a Meeting. `isThere` says
// whether the Parents' part stays: its rows are made in both, so that all IDs are the same.
async function world(isThere: boolean, level: AccessLevel = "act"): Promise<World> {
  const f = await everybody();
  const [sam, pat, robin] = [{ addedBy: f.ids.sam }, { addedBy: f.ids.pat }, { addedBy: f.ids.robin }];
  const item = async (key: string, row: object) => await f.t.run(async (ctx) => await ctx.db.insert("agendaItems", { key, text: `${key}-word`, shownTo: "everyone", status: "open", version: 1, ...row }));
  await item("a-sam-all", sam);
  await item("b-robin-all", robin);
  await item("c-sam-first", { ...sam, shownTo: "parents" });
  await item("d-sam-apart", { ...sam, shownTo: "parents", status: "apart" });
  const own = { project: (await putProject(f, "all", { ownerId: f.ids.pat, shownTo: "everyone" })) as string, task: (await put(f, "all", { ownerId: f.ids.pat, shownTo: "everyone", assigneeId: f.ids.sam, dueDay: TODAY })) as string };
  const meeting = await f.t.run(async (ctx) => {
    const id = await ctx.db.insert("meetings", { kind: "family", startedAt: NOW - 7 * DAY, lastChangeAt: NOW - 7 * DAY, endedAt: NOW - 7 * DAY + MINUTE, current: END, step: 2 });
    await ctx.db.insert("meetingLines", { meetingId: id, place: "=improve", kind: "decision", text: "family-word", ...sam, key: "line-family", version: 1 });
    await ctx.db.insert("meetingTasks", { meetingId: id, line: "line-family", place: "=improve", taskId: ctx.db.normalizeId("tasks", own.task)! });
    return id as string;
  });
  // A question to a Parent about what Sam wrote for them.
  await child(f, "suggest");
  await f.as.sam.mutation(api.meetings.change, { key: "c-sam-first", version: 1, text: "c-sam-other-word", shownTo: "parents" });
  const ask = (await f.as.sam.query(api.meetings.agenda, {})).asks[0].proposalId as string;
  await child(f, level);

  // The Parents' part. The Child's own words are in none of it.
  const project = await putProject(f, "secret", { ownerId: f.ids.pat, shownTo: "parents" });
  const secret = { ownerId: f.ids.pat, shownTo: "parents", assigneeId: f.ids.alex, dueDay: TODAY };
  const tasks = [
    await put(f, "secret-now", secret, "week"),
    await put(f, "secret-past", { ...secret, assigneeId: undefined, status: "done", doneAt: NOW - DAY, doneById: f.ids.pat }),
    await put(f, "secret-in-project", { ...secret, shownTo: undefined, projectId: project }),
  ];
  const rows = await f.t.run(async (ctx) => {
    const past = await ctx.db.insert("meetings", { kind: "parents", startedAt: NOW - 2 * DAY, lastChangeAt: NOW - 2 * DAY, endedAt: NOW - 2 * DAY + MINUTE, current: END, step: 9 });
    const on = await ctx.db.insert("meetings", { kind: "parents", startedAt: NOW - MINUTE, lastChangeAt: NOW, leaderId: f.ids.pat, current: "c-sam-first", step: 3 });
    const said = await ctx.db.insert("activity", { action: "task.changed", actorId: f.ids.pat, area: "tasks", summary: "gave Alex the Task secret-now" });
    const others = [
      ...(await Promise.all(tasks.map(async (taskId) => await ctx.db.insert("tasksOfParents", { taskId })))),
      await ctx.db.insert("agendaItems", { key: "g-pat-secret", text: "secret-word", shownTo: "parents", status: "open", ...pat, version: 1 }),
      await ctx.db.insert("meetingItems", { meetingId: past, key: "c-sam-first", text: "", version: 1 }),
      await ctx.db.insert("meetingItems", { meetingId: on, key: "h-pat-moved", text: "secret-moved-word", ...pat, version: 1 }),
      await ctx.db.insert("meetingItems", { meetingId: on, key: "c-sam-first", text: "", version: 1 }),
      await ctx.db.insert("meetingLines", { meetingId: past, place: "c-sam-first", kind: "decision", text: "secret-line-word", ...pat, key: "line-secret-1", version: 1 }),
      await ctx.db.insert("meetingLines", { meetingId: on, place: "c-sam-first", kind: "minute", text: "secret-line-word", ...pat, key: "line-secret-2", version: 1 }),
      await ctx.db.insert("meetingTasks", { meetingId: on, line: "line-secret-2", place: "c-sam-first", taskId: tasks[0] }),
      await ctx.db.insert("meetingTasks", { meetingId: past, line: "line-secret-1", place: "c-sam-first", taskId: tasks[1] }),
    ];
    return { past, on, said, all: [past, on, said, ...others] };
  });
  if (!isThere) {
    await f.t.run(async (ctx) => {
      const tables = Object.keys((await import("./schema")).default.tables) as TableNames[];
      const drop = async (id: string) => {
        for (const table of tables) {
          const own = ctx.db.normalizeId(table, id);
          if (own) await ctx.db.delete(table, own);
        }
      };
      const about = [...(await ctx.db.query("taskDetails").collect()), ...(await ctx.db.query("taskRepeats").collect())].filter(({ taskId }) => tasks.includes(taskId));
      for (const id of [...rows.all, ...about.map(({ _id }) => _id), ...tasks, project]) await drop(id);
    });
  }
  const hidden = { meeting: rows.on, past: rows.past, item: "g-pat-secret", line: "line-secret-2", task: tasks[0], pastTask: tasks[1], inProject: tasks[2], project, proposal: ask, said: rows.said };
  return { ...f, hidden, own: { ...own, ask, meeting } };
}

// --- What to call each function with. ------------------------------------------------------

type Args = Record<string, unknown>;
const TASK = { title: "x", subtasks: [] };
const HEALTH = ({ ids, hidden }: World): Args[] => [{ memberId: ids.sam, id: hidden.task, version: 1 }, { proposalId: hidden.proposal, memberId: ids.pat }];
const FOOD = ({ hidden }: World): Args[] => [{ name: "Pie", title: "Pie", text: "Pie", mealId: hidden.task, itemId: hidden.task, recipeId: hidden.task, day: TODAY, slot: "dinner", version: 1 }];

// The part that both kinds of Meeting have, with what the phone of a Parent would send.
const MEETING: Record<string, (w: World) => Args[]> = {
  lines: ({ hidden: { meeting, past } }) => [{ meeting, place: "c-sam-first" }, { meeting: past, place: "=improve" }],
  record: ({ hidden: { meeting, past } }) => [{ meeting }, { meeting: past }],
  tasks: ({ hidden: { meeting, past } }) => [{ meeting }, { meeting: past }],
  lead: ({ hidden: { meeting, past } }) => [{ meeting }, { meeting: past }],
  end: ({ hidden: { meeting, past } }) => [{ meeting }, { meeting: past }],
  goOn: ({ hidden: { meeting } }) => [{ meeting, step: 3, isTalked: true }, { meeting, step: 3, isTalked: false, to: "g-pat-secret" }],
  addLine: ({ hidden: { meeting, past } }) => [{ meeting, place: "c-sam-first", key: "line-new-1", kind: "minute", text: "x" }, { meeting: past, place: "=improve", key: "line-new-2", kind: "decision", text: "x" }, { meeting }],
  changeLine: ({ hidden: { meeting, line } }) => [{ meeting, key: line, version: 1, kind: "minute", text: "x" }, { meeting }],
  deleteLine: ({ hidden: { meeting, line } }) => [{ meeting, key: line, version: 1 }],
  keepNoWords: ({ hidden: { meeting, task } }) => [{ meeting, item: "c-sam-first", tasks: [task] }, { meeting, item: "c-sam-first", tasks: [task], asks: [], keepsTasks: false }, { meeting, item: "g-pat-secret", tasks: [] }],
  bringBack: ({ hidden: { meeting, past } }) => [{ meeting, item: "h-pat-moved" }, { meeting: past, item: "c-sam-first" }],
  makeTask: ({ hidden: { meeting, past, line } }) => [{ meeting, line, title: "x" }, { meeting: past, line: "line-secret-1", title: "x" }],
  takeBackTask: ({ hidden: { meeting, task } }) => [{ meeting, task }],
  remove: ({ hidden: { meeting, past } }) => [{ meeting, keepsItems: true }, { meeting: past, keepsItems: false }],
};

// Each function that takes what Convex does not check.
const SENDS: Record<string, (w: World) => Args[]> = {
  ...Object.fromEntries(Object.entries(MEETING).flatMap(([name, args]) => [[`parentsMeeting.${name}`, args], [`familyMeeting.${name}`, (w: World) => [...args(w), ...args({ ...w, hidden: { ...w.hidden, meeting: w.own.meeting, past: w.own.meeting } })]]])),
  "meetings.add": () => [{ text: "new-word", shownTo: "parents" }, { text: "new-word", shownTo: "everyone" }],
  "meetings.change": () => [{ key: "c-sam-first", version: 1, text: "new-word", shownTo: "parents" }, { key: "c-sam-first", version: 1, text: "new-word", shownTo: "everyone" }, { key: "g-pat-secret", version: 1, text: "x", shownTo: "everyone" }, { key: "h-pat-moved", version: 1, text: "x", shownTo: "everyone" }],
  "meetings.takeOff": () => [{ key: "c-sam-first", version: 1 }, { key: "g-pat-secret", version: 1 }, { key: "h-pat-moved", version: 1 }],
  "meetings.move": () => [{ key: "c-sam-first", version: 1, deed: "settle" }, { key: "g-pat-secret", version: 1, deed: "settle" }, { key: "h-pat-moved", version: 1, deed: "talked" }],
  "meetings.clearAgents": () => [{ items: ["a-sam-all", "c-sam-first", "d-sam-apart", "g-pat-secret", "h-pat-moved"].map((key) => ({ key, version: 1 })) }],
  "meetings.setDay": () => [{ weekday: 0, minutes: 60, timeZone: "UTC", version: 0 }],
  "meetings.clearDay": () => [{ version: 1 }],
  "meetings.leaveOut": () => [{ day: TODAY, isLeftOut: true }],
  "tasks.add": ({ ids, hidden, own }) => [{ ...TASK, shownTo: "everyone" }, { ...TASK, shownTo: "parents", projectId: hidden.project }, { ...TASK, shownTo: "everyone", projectId: own.project, assigneeId: ids.sam }],
  "tasks.change": ({ hidden, own }) => [{ ...TASK, taskId: hidden.task, version: 1, shownTo: "everyone" }, { ...TASK, taskId: own.task, version: 1, projectId: hidden.project, shownTo: "parents" }, { ...TASK, taskId: own.task, version: 1 }],
  "tasks.makeChore": ({ hidden }) => [{ taskId: hidden.task, version: 1, shownTo: "parents", title: "x", points: 1, timeZone: "UTC" }],
  "projects.add": () => [{ name: "x", color: "teal", sections: [], shownTo: "everyone" }],
  "projects.change": ({ hidden, own }) => [{ projectId: hidden.project, version: 1, name: "x", color: "teal", sections: [], shownTo: "everyone", tasks: 1 }, { projectId: own.project, version: 1, name: "x", color: "teal", sections: [] }],
  "projects.moveTask": ({ hidden, own }) => [{ projectId: hidden.project, taskId: hidden.inProject, sectionId: "buy", timeZone: "UTC" }, { projectId: own.project, taskId: hidden.inProject, sectionId: "buy", timeZone: "UTC" }],
  "projectTemplates.save": ({ hidden, own }) => [{ projectId: hidden.project, name: "x", shownTo: "everyone", key: "key-new-1", withDone: true, timeZone: "UTC" }, { projectId: own.project, name: "x", shownTo: "everyone", key: "key-new-2", withDone: true, timeZone: "UTC" }],
  "projectTemplates.start": ({ hidden }) => [{ templateId: hidden.project, version: 1, key: "key-new-1", name: "x", color: "teal", shownTo: "everyone" }],
  "projectTemplates.change": ({ hidden }) => [{ templateId: hidden.project, version: 1, name: "x", tasks: [], sections: [] }],
  "taskImports.bringIn": ({ hidden, own }) => [{ titles: ["Title-of-secret-now"], shownTo: "everyone", key: "key-new-1" }, { titles: ["x"], projectId: hidden.project, shownTo: "parents", key: "key-new-2" }, { titles: ["x"], projectId: own.project, shownTo: "everyone", key: "key-new-3" }],
  ...Object.fromEntries(
    ["takeBackAsk", "addObservation", "editObservation", "removeObservation", "addVisit", "editVisit", "removeVisit", "addDocument", "editDocument", "removeDocument", "takeBackDocument", "saveValues", "addMedication", "editMedication", "stopMedication", "removeMedication", "markDose", "takeBackDose", "correctDose", "addShare", "stopShare", "leaveShare"].map((name) => [`health.${name}`, HEALTH]),
  ),
  ...Object.fromEntries(["meals.plan", "meals.change", "meals.move", "meals.wish", "recipes.add", "recipes.change", "shopping.add", "shopping.change", "shopping.bringIn"].map((name) => [name, FOOD])),
  "recipePages.read": () => [{ link: "" }],
  // What a Note gives away is in notes.test.ts.
  "notes.add": () => [{ title: "x", shownTo: "everyone", key: "key-new-1" }],
  "notes.change": ({ hidden }) => [{ noteId: hidden.task, version: 1, title: "x", shownTo: "everyone" }],
};

// The value of one argument, by what the function says that it takes: each of what the
// Parents have where any text goes.
type Type = { type: string; tableName?: string; value?: unknown };
type Field = { fieldType: Type; optional: boolean };
function valuesOf(name: string, { type, tableName, value }: Type, w: World): unknown[] {
  if (name === "paginationOpts") return [{ numItems: 50, cursor: null }];
  if (name === "memberId" || tableName === "members") return [w.ids.sam, w.ids.pat];
  if (name === "whose") return ["mine", "everyone"];
  if (name === "timeZone") return ["UTC"];
  if (name === "limit" || name === "doneLimit") return [100];
  if (name === "first" || name === "day" || name === "dueDay") return [TODAY];
  if (tableName === "proposals") return [w.own.ask];
  // Convex refuses the ID of another table before the function begins.
  if (tableName === "activity") return [w.hidden.said];
  if (type === "id" || type === "string") return [w.hidden.task, w.hidden.project, w.hidden.pastTask, w.hidden.inProject, w.hidden.meeting, w.own.ask, w.own.task, w.own.project];
  if (type === "number") return [1];
  if (type === "boolean") return [true, false];
  if (type === "literal") return [value];
  if (type === "union") return valuesOf(name, (value as Type[])[0], w);
  if (type === "array") return [valuesOf(name, value as Type, w).slice(0, 2)];
  if (type === "object") return setsOf(value as Record<string, Field>, w);
  if (type === "record") return [{}];
  return [null];
}
// So many sets of them that each value is in one.
function setsOf(fields: Record<string, Field>, w: World): Args[] {
  const values = Object.entries(fields).filter(([, { optional }]) => !optional).map(([name, { fieldType }]) => [name, valuesOf(name, fieldType, w)] as const);
  const most = Math.max(1, ...values.map(([, all]) => all.length));
  return Array.from({ length: most }, (_, i) => Object.fromEntries(values.map(([name, all]) => [name, all[i % all.length]])));
}

type Registered = { isPublic?: boolean; isQuery?: boolean; isMutation?: boolean; isAction?: boolean; exportArgs: () => string };
type Fn = { name: string; kind: "query" | "mutation" | "action"; takes: Type };
const modules = import.meta.glob<Record<string, unknown>>(["./*.ts", "!./*.test.ts", "!./test.*.ts", "!./schema.ts", "!./*.config.ts", "!./crons.ts", "!./http.ts"], { eager: true });
const functions: Fn[] = Object.entries(modules).flatMap(([path, exported]) =>
  Object.entries(exported)
    .map(([name, f]) => [`${path.slice(2, -3)}.${name}`, f as Registered] as const)
    .filter(([, f]) => f?.isPublic === true)
    .map(([name, f]) => ({ name, kind: f.isQuery ? ("query" as const) : f.isMutation ? ("mutation" as const) : ("action" as const), takes: JSON.parse(f.exportArgs()) as Type })),
);
const NEAR = /^(meetings|meetingParts|meetingReminders|familyMeeting|parentsMeeting|tasks|projects|projectTemplates|taskImports|proposals|members)\./;
// Where nothing of a Meeting is near, two of the Parents' IDs are enough.
const argsOf = ({ name, takes }: Fn, w: World): Args[] => (takes.type === "any" ? SENDS[name](w) : setsOf(takes.value as Record<string, Field>, w).slice(0, NEAR.test(name) ? undefined : 2));

// --- The two Families. ----------------------------------------------------------------------

const reference = (name: string) => name.split(".").reduce<Record<string, unknown>>((at, part) => at[part] as Record<string, unknown>, api as never) as never;
async function answerOf(as: As, { name, kind }: Fn, args: Args): Promise<unknown> {
  let seed = 1;
  // What the app makes by chance is made alike in both.
  const random = vi.spyOn(Math, "random").mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
  try {
    const call = as[kind] as (fn: never, args: never) => Promise<unknown>;
    return { answer: await call(reference(name), args as never) };
  } catch (err) {
    return { refused: await refusal(Promise.reject(err)) };
  } finally {
    random.mockRestore();
  }
}

const READS = functions.filter(({ kind }) => kind === "query");
// The lists that the two Children read near a Meeting, once something changed.
const LISTS = READS.filter(({ name, takes }) => NEAR.test(name) && takes.type === "object" && !Object.keys(takes.value as object).some((field) => /Id$/.test(field)));
const seen = async (w: World) => {
  const found: unknown[] = [];
  for (const who of ["sam", "robin"] as const) {
    for (const fn of LISTS) for (const args of argsOf(fn, w)) found.push([who, fn.name, await answerOf(w.as[who], fn, args)]);
  }
  return found;
};

const SECRET = /secret|h-pat-moved/i;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a Child, by any public function of the app", () => {
  it("each function is called with something", () => {
    expect(functions.length).toBeGreaterThan(198);
    expect(functions.map(({ name }) => name)).toEqual(expect.arrayContaining(["parentsMeeting.now", "familyMeeting.now", "tasks.list", "proposals.mine", "activity.recent", "health.latest", "members.linkCurrentMember"]));
    expect(functions.filter(({ takes }) => takes.type === "any").map(({ name }) => name).sort()).toEqual(Object.keys(SENDS).sort());
  });

  // Convex refuses an ID of another table before the function begins, and then both Families
  // are alike whatever it does.
  it("each function that takes an ID of what a Parents' Meeting makes is called with one of the Parents", async () => {
    const w = await world(true);
    const mine = new Set<string>(Object.values(w.hidden));
    const ids = functions.flatMap(({ name, takes }) =>
      (takes.type === "any" ? [] : Object.entries(takes.value as Record<string, Field>)).flatMap(([field, { fieldType }]) => (fieldType.type === "id" ? [{ name: `${name}.${field}`, of: fieldType.tableName as TableNames, values: valuesOf(field, fieldType, w) as string[] }] : [])),
    );
    const made = ids.filter(({ of }) => ["activity", "tasks", "projects", "meetings", "agendaItems"].includes(of));
    expect(made.map(({ name }) => name)).toContain("activity.putBack.activityId");
    await w.t.run(async (ctx) => {
      for (const { name, of, values } of made) expect([name, values.some((id) => mine.has(id) && ctx.db.normalizeId(of, id) !== null)]).toEqual([name, true]);
    });
  });

  it("the two Families differ, for a Parent", async () => {
    const [there, not] = [await world(true), await world(false)];
    expect({ ...there.hidden, ...there.own }).toEqual({ ...not.hidden, ...not.own });
    expect((await there.as.pat.query(api.parentsMeeting.now, {}))?.items.map(({ key }) => key)).toEqual(["c-sam-first", "d-sam-apart", "g-pat-secret", "h-pat-moved"]);
    expect(await not.as.pat.query(api.parentsMeeting.now, {})).toBeNull();
    const list = async (w: World) => JSON.stringify(await w.as.pat.query(api.tasks.list, { whose: "everyone", limit: 100 }));
    expect(await list(there)).toMatch(/secret-now/);
    expect(await list(not)).not.toMatch(/secret/);
  });

  // At Act a Child gets the most, and at Off the fewest answers.
  for (const level of ["act", "suggest", "see", "off"] as const) {
    it(`reads the same, whether or not there is a Parents' Meeting, at ${level}`, async () => {
      const [there, not] = [await world(true, level), await world(false, level)];
      for (const fn of READS) {
        for (const args of argsOf(fn, there)) {
          for (const who of ["sam", "robin"] as const) {
            const answer = await answerOf(there.as[who], fn, args);
            expect([fn.name, who, args, answer]).toEqual([fn.name, who, args, await answerOf(not.as[who], fn, args)]);
            expect([fn.name, SECRET.test(JSON.stringify(answer))]).toEqual([fn.name, false]);
          }
        }
      }
    });
  }

  for (const level of ["act", "suggest"] as const) {
    it(`changes the same, and hears the same of it, at ${level}`, async () => {
      for (const fn of functions.filter(({ kind }) => kind !== "query")) {
        const [there, not] = [await world(true, level), await world(false, level)];
        for (const args of argsOf(fn, there)) {
          const [one, other] = [await answerOf(there.as.sam, fn, args), await answerOf(not.as.sam, fn, args)];
          expect([fn.name, args, one]).toEqual([fn.name, args, other]);
          expect([fn.name, SECRET.test(JSON.stringify(one))]).toEqual([fn.name, false]);
        }
        if (NEAR.test(fn.name)) expect([fn.name, await seen(there)]).toEqual([fn.name, await seen(not)]);
        // And what the Parents have is as it was.
        const now = await there.as.pat.query(api.parentsMeeting.record, { meeting: there.hidden.meeting });
        expect([fn.name, now.items.length, now.lines.length]).toEqual([fn.name, 2, 1]);
      }
    }, 120_000);
  }

  it("gets one answer to all that the Parents' Meeting has, at each Access", async () => {
    const own = functions.filter(({ name }) => name.startsWith("parentsMeeting."));
    expect(own).toHaveLength(19);
    for (const level of ["act", "suggest", "see", "off"] as const) {
      for (const isThere of [true, false]) {
        const w = await world(isThere, level);
        for (const fn of own) for (const args of [...argsOf(fn, w), {}]) expect([fn.name, level, await answerOf(w.as.sam, fn, args)]).toEqual([fn.name, level, { refused: NO_SUCH_MEETING }]);
      }
    }
  });
});
