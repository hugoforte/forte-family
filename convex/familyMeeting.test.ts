// Every public function of the Family Meeting itself, called by every kind of caller, with a
// look at the whole answer. A new function is added to CALLS, or the first test here fails.
// All Members and all that is said here is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS, type AccessLevel } from "./lib/accessRules";
import {
  addLine,
  bringBack,
  CAME_SINCE,
  changeLine,
  deleteLine,
  deleteMeeting,
  END_IT_FIRST,
  endMeeting,
  goOn,
  IT_IS_OVER,
  keepNoWords,
  leadMeeting,
  LEADER_OR_PARENT,
  LINE_CHANGED,
  MAX_PAST,
  NO_ROOM_ON_AGENDA,
  NO_SUCH_LINE,
  NO_SUCH_MEETING,
  NO_WORDS_KEPT,
  NOT_LEADING,
  NOT_YOUR_LINE,
  ONLY_A_PARENT_AFTER,
  ONLY_A_PARENT_FORGETS,
  ONLY_AT_ACT,
  makeTask,
  readLast,
  readLines,
  readLookBack,
  readNow,
  readPast,
  readRecord,
  readTasks,
  SOMETHING_IS_WRITTEN,
  startMeeting,
  takeBackTask,
} from "./lib/familyMeeting";
import { END, GO_ON_MS, IMPROVE, LATE_LINE_MS, MAX_ITEMS, MAX_LINES, SILENT_MS, type LineKind } from "./lib/familyMeetingRules";
import { MAX_OPEN_OF_ONE } from "./lib/meetingRules";
import { AFTER_THE_MEETING_MS, NO_AGENT, NO_SUCH_AGENDA_ITEM } from "./lib/meetings";
import { describeActivity } from "../src/lib/activity";
import { NO_SUCH_TASK } from "./lib/taskAccess";
import { ASK_FIRST } from "./lib/tasks";
import { everybody, NOBODY, NOW, PEOPLE, put, refusal, TODAY, type As, type Family, type Person } from "./test.tasks";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
type AtTable = Family & { on: string; past: string; task: string };

const putItem = async ({ t }: Pick<Family, "t">, key: string, row: Partial<Doc<"agendaItems">> = {}) =>
  await t.run(async (ctx) => await ctx.db.insert("agendaItems", { key, text: `${key}-word`, shownTo: "everyone", status: "open", version: 1, ...row }));

const setLevel = async (f: Family, who: "sam" | "robin", level: AccessLevel) =>
  await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids[who] }, area: "meetings", level });

// Sam leads a Meeting that has dealt with one Item of Robin's and is at one of Sam's own.
// Three more are hidden, one waits, and there was a Meeting last week.
async function family(): Promise<AtTable> {
  const f = await everybody();
  const [sam, pat, robin] = [{ addedBy: f.ids.sam }, { addedBy: f.ids.pat }, { addedBy: f.ids.robin }];
  await putItem(f, "a-sam-all", sam);
  await putItem(f, "c-sam-hidden", { ...sam, shownTo: "parents" });
  await putItem(f, "d-sam-hidden", { ...sam, shownTo: "parents", status: "apart" });
  await putItem(f, "f-pat-all", pat);
  await putItem(f, "g-pat-hidden", { ...pat, shownTo: "parents" });
  const ids = await f.t.run(async (ctx) => {
    const past = await ctx.db.insert("meetings", { kind: "family", startedAt: NOW - 7 * DAY, lastChangeAt: NOW - 7 * DAY, endedAt: NOW - 7 * DAY + HOUR, current: END, step: 5 });
    await ctx.db.insert("meetingItems", { meetingId: past, key: "p-sam-past", text: "p-sam-past-word", ...sam, version: 1 });
    await ctx.db.insert("meetingItems", { meetingId: past, key: "q-pat-past", text: "q-pat-past-word", ...pat, version: 1 });
    await ctx.db.insert("meetingLines", { meetingId: past, place: "q-pat-past", kind: "decision", text: "past-line-word", ...sam, key: "line-past", version: 1 });
    const on = await ctx.db.insert("meetings", { kind: "family", startedAt: NOW - 20 * MINUTE, lastChangeAt: NOW - MINUTE, leaderId: f.ids.sam, current: "a-sam-all", step: 3 });
    await ctx.db.insert("meetingItems", { meetingId: on, key: "m-robin-now", text: "m-robin-now-word", ...robin, version: 1 });
    await ctx.db.insert("meetingLines", { meetingId: on, place: "m-robin-now", kind: "minute", text: "sam-line-word", ...sam, key: "line-of-sam", version: 1 });
    await ctx.db.insert("meetingLines", { meetingId: on, place: "m-robin-now", kind: "decision", text: "robin-line-word", ...robin, key: "line-of-robin", version: 1 });
    return { on, past };
  });
  // One Task came of a line of each Meeting, and one of the last Meeting is Private now.
  const everyones = { shownTo: "everyone", ownerId: f.ids.sam, assigneeId: f.ids.robin };
  const task = await put(f, "now", { ...everyones, title: "now-task-word" });
  const pastTask = await put(f, "past", { ...everyones, ownerId: f.ids.pat, title: "past-task-word", dueDay: TODAY - 1 });
  const isPrivate = await put(f, "private", { ownerId: f.ids.sam, shownTo: "owner", title: "hidden-task-word" });
  await f.t.run(async (ctx) => {
    await ctx.db.insert("meetingTasks", { meetingId: ids.on, line: "line-of-sam", place: "m-robin-now", taskId: task });
    await ctx.db.insert("meetingTasks", { meetingId: ids.past, line: "line-past", place: "q-pat-past", taskId: isPrivate });
    await ctx.db.insert("meetingTasks", { meetingId: ids.past, line: "line-gone", place: "q-pat-past", taskId: pastTask });
  });
  return { ...f, on: ids.on, past: ids.past, task };
}

const now = async (f: Family, who: Person) => await f.as[who].query(api.familyMeeting.now, {});
const theMeeting = async (f: Family, who: Person = "pat") => (await now(f, who))!;
const start = async (f: Family, who: Person = "pat") => await f.as[who].mutation(api.familyMeeting.start, {});
const next = async (f: Family, who: Person, over: { to?: string; isTalked?: boolean; step?: number } = {}) => {
  const { id, step } = await theMeeting(f, who);
  return await f.as[who].mutation(api.familyMeeting.goOn, { meeting: id, step, isTalked: true, ...over });
};
const end = async (f: Family, who: Person = "pat") => await f.as[who].mutation(api.familyMeeting.end, { meeting: (await theMeeting(f)).id });
let lineNumber = 0;
const write = async (f: Family, who: Person, meeting: string, place: string, text: string, kind: LineKind = "minute", key = `line-key-${++lineNumber}`) => ({
  key,
  ...(await f.as[who].mutation(api.familyMeeting.addLine, { meeting, place, key, kind, text })),
});
const linesAt = async (f: Family, who: Person, meeting: string, place: string) => await f.as[who].query(api.familyMeeting.lines, { meeting, place });
const record = async (f: Family, who: Person, meeting: string) => await f.as[who].query(api.familyMeeting.record, { meeting });
const agreed = async (f: Family, who: Person, meeting: string) => await f.as[who].query(api.familyMeeting.tasks, { meeting });
const lookBack = async (f: Family, who: Person = "robin") => await f.as[who].query(api.familyMeeting.lookBack, {});
const past = async (f: Family, who: Person = "robin") => (await f.as[who].query(api.familyMeeting.past, {})).meetings.map(({ id }) => id);
const onAgenda = async (f: Family, who: Person = "robin") => (await f.as[who].query(api.meetings.agenda, {})).open.map(({ text }) => text);
const activity = async (f: Family) => (await f.as.alex.query(api.activity.recent, {})).filter((e) => e.area === "meetings").map((e) => describeActivity(e));

const TABLES = ["agendaItems", "meetingSettings", "meetings", "meetingItems", "meetingLines", "meetingTasks", "tasks", "proposals", "activity"] as const;
const rowsOf = async <T extends (typeof TABLES)[number]>({ t }: Pick<Family, "t">, table: T): Promise<Doc<T>[]> => await t.run(async (ctx) => (await ctx.db.query(table).collect()) as Doc<T>[]);
const everything = async (f: Pick<Family, "t">) => JSON.stringify(await Promise.all(TABLES.map((table) => rowsOf(f, table))));

// --- Every function, for every caller. ------------------------------------------------

type Call = {
  // As the app calls it, and what it does for any caller, an Agent too.
  call: (as: As, f: AtTable) => Promise<unknown>;
  core: (ctx: MutationCtx, caller: Caller, f: AtTable) => Promise<unknown>;
  // What a Parent gets, Sam who leads, Robin, and Sam at Suggest and at See.
  parent: string;
  leader: string;
  sibling: string;
  suggest: string;
  see: string;
};
const no = (text: string) => `refused: ${text}`;
const READ = { parent: "read", leader: "read", sibling: "read", suggest: "read", see: "read" };
const CHANGE = { parent: "applied", leader: "applied", sibling: "applied", suggest: no(ONLY_AT_ACT), see: no("Access to Meetings is See: no changes") };
const ONLY_THE_LEADER = { ...CHANGE, parent: no(NOT_LEADING), sibling: no(NOT_LEADING) };
const AFTER = { ...CHANGE, leader: no(ONLY_A_PARENT_AFTER), sibling: no(ONLY_A_PARENT_AFTER) };
const FORGETS = { ...CHANGE, leader: no(ONLY_A_PARENT_FORGETS), sibling: no(ONLY_A_PARENT_FORGETS) };
const NOWHERE = { ...CHANGE, parent: no(NO_SUCH_AGENDA_ITEM), leader: no(NO_SUCH_AGENDA_ITEM), sibling: no(NO_SUCH_AGENDA_ITEM) };

const CORE = { addLine, changeLine, deleteLine, keepNoWords, bringBack, remove: deleteMeeting, goOn, end: endMeeting, lead: leadMeeting, makeTask, takeBackTask };
type Args = object | ((f: AtTable) => object);
const changing = (fn: keyof typeof CORE, args: Args, of: "on" | "past" = "on"): Pick<Call, "call" | "core"> => {
  const sent = (f: AtTable) => ({ meeting: f[of], ...(typeof args === "function" ? args(f) : args) });
  return {
    call: (as, f) => as.mutation(api.familyMeeting[fn], sent(f) as never),
    core: (ctx, caller, f) => CORE[fn](ctx, caller, sent(f)),
  };
};
const line = (place: string) => ({ place, key: "line-new-1", kind: "minute", text: "new-word" });
const words = { kind: "minute", text: "new-word", version: 1 };

const CALLS: Record<string, Call> = {
  "now": { call: (as) => as.query(api.familyMeeting.now, {}), core: (ctx, caller) => readNow(ctx, caller), ...READ },
  "last": { call: (as) => as.query(api.familyMeeting.last, {}), core: (ctx, caller) => readLast(ctx, caller), ...READ },
  "past": { call: (as) => as.query(api.familyMeeting.past, {}), core: (ctx, caller) => readPast(ctx, caller), ...READ },
  "lines": {
    call: (as, { on }) => as.query(api.familyMeeting.lines, { meeting: on, place: "m-robin-now" }),
    core: (ctx, caller, { on }) => readLines(ctx, caller, { meeting: on, place: "m-robin-now" }),
    ...READ,
  },
  "record, of the one under way": { call: (as, { on }) => as.query(api.familyMeeting.record, { meeting: on }), core: (ctx, caller, { on }) => readRecord(ctx, caller, { meeting: on }), ...READ },
  "record, of a past one": { call: (as, ids) => as.query(api.familyMeeting.record, { meeting: ids.past }), core: (ctx, caller, ids) => readRecord(ctx, caller, { meeting: ids.past }), ...READ },
  "start": { call: (as) => as.mutation(api.familyMeeting.start, {}), core: (ctx, caller) => startMeeting(ctx, caller), ...CHANGE, parent: "already", leader: "already", sibling: "already" },
  "lead": { ...changing("lead", {}), ...CHANGE, leader: "already" },
  "goOn": { ...changing("goOn", { step: 3, isTalked: true }), ...ONLY_THE_LEADER },
  "goOn, to a hidden one": { ...changing("goOn", { step: 3, isTalked: true, to: "c-sam-hidden" }), ...ONLY_THE_LEADER, leader: no(NO_SUCH_AGENDA_ITEM) },
  "end": { ...changing("end", {}), ...ONLY_THE_LEADER },
  "addLine": { ...changing("addLine", line("f-pat-all")), ...CHANGE },
  "addLine, under one's own that is hidden": { ...changing("addLine", line("c-sam-hidden")), ...NOWHERE },
  "addLine, under a Parent's that is hidden": { ...changing("addLine", line("g-pat-hidden")), ...NOWHERE },
  "addLine, to a past one": { ...changing("addLine", line("q-pat-past"), "past"), ...CHANGE, leader: no(IT_IS_OVER), sibling: no(IT_IS_OVER) },
  "changeLine, Sam's": { ...changing("changeLine", { key: "line-of-sam", ...words }), ...CHANGE, sibling: no(NOT_YOUR_LINE) },
  "changeLine, Robin's": { ...changing("changeLine", { key: "line-of-robin", ...words }), ...CHANGE, leader: no(NOT_YOUR_LINE) },
  "changeLine, a past one": { ...changing("changeLine", { key: "line-past", ...words }, "past"), ...AFTER },
  "deleteLine, Sam's": { ...changing("deleteLine", { key: "line-of-sam", version: 1 }), ...CHANGE, sibling: no(NOT_YOUR_LINE) },
  "deleteLine, Robin's": { ...changing("deleteLine", { key: "line-of-robin", version: 1 }), ...CHANGE, leader: no(NOT_YOUR_LINE) },
  "deleteLine, a past one": { ...changing("deleteLine", { key: "line-past", version: 1 }, "past"), ...AFTER },
  "keepNoWords": { ...changing("keepNoWords", ({ task }) => ({ item: "m-robin-now", tasks: [task] })), ...FORGETS },
  "keepNoWords, but keep its Task": { ...changing("keepNoWords", ({ task }) => ({ item: "m-robin-now", tasks: [task], keepsTasks: true })), ...FORGETS },
  "keepNoWords, with no word of its Task": { ...changing("keepNoWords", { item: "m-robin-now" }), ...FORGETS, parent: no(CAME_SINCE) },
  "keepNoWords, of one that waits": { ...changing("keepNoWords", { item: "f-pat-all" }), ...FORGETS },
  "keepNoWords, of one that is hidden": { ...changing("keepNoWords", { item: "c-sam-hidden" }), ...FORGETS, parent: no(NO_SUCH_AGENDA_ITEM) },
  "keepNoWords, of a past one": { ...changing("keepNoWords", { item: "p-sam-past" }, "past"), ...FORGETS },
  "bringBack": { ...changing("bringBack", { item: "p-sam-past" }, "past"), ...AFTER },
  "bringBack, of the one under way": { ...changing("bringBack", { item: "m-robin-now" }), ...CHANGE, parent: no(SOMETHING_IS_WRITTEN), leader: no(SOMETHING_IS_WRITTEN), sibling: no(LEADER_OR_PARENT) },
  "remove": { ...changing("remove", { keepsItems: true }, "past"), ...AFTER },
  "tasks": { call: (as, { on }) => as.query(api.familyMeeting.tasks, { meeting: on }), core: (ctx, caller, { on }) => readTasks(ctx, caller, { meeting: on }), ...READ },
  "tasks, of a past one": { call: (as, f) => as.query(api.familyMeeting.tasks, { meeting: f.past }), core: (ctx, caller, f) => readTasks(ctx, caller, { meeting: f.past }), ...READ },
  "lookBack": { call: (as) => as.query(api.familyMeeting.lookBack, {}), core: (ctx, caller) => readLookBack(ctx, caller), ...READ },
  "makeTask, for Anyone": { ...changing("makeTask", { line: "line-of-robin", title: "new-word" }), ...CHANGE },
  "makeTask, for a Parent": { ...changing("makeTask", ({ ids }) => ({ line: "line-of-robin", title: "new-word", assigneeId: ids.alex })), ...CHANGE, leader: "proposed", sibling: "proposed" },
  "makeTask, of a line that is one": { ...changing("makeTask", { line: "line-of-sam", title: "new-word" }), ...CHANGE, parent: "already", leader: "already", sibling: "already" },
  "makeTask, of a past line whose Task is Private now": { ...changing("makeTask", { line: "line-past", title: "new-word" }, "past"), ...AFTER },
  // The Task that Sam added is for Robin, so Sam alone does not delete it.
  "takeBackTask": { ...changing("takeBackTask", ({ task }) => ({ task })), ...CHANGE, parent: no(NO_SUCH_TASK), leader: no(ASK_FIRST), sibling: no(NO_SUCH_TASK) },
  "remove, the one under way": { ...changing("remove", { keepsItems: true }), ...AFTER, parent: no(END_IT_FIRST) },
};

const outcome = async (run: Promise<unknown>): Promise<{ said: string; answer?: unknown }> => {
  try {
    const answer = await run;
    return { said: (answer as { status?: string } | null)?.status ?? "read", answer };
  } catch (err) {
    return { said: no((await refusal(Promise.reject(err))) as string) };
  }
};

const modules = import.meta.glob<Record<string, unknown>>("./familyMeeting.ts", { eager: true });
type Registered = { isPublic?: boolean; isInternal?: boolean; exportArgs: () => string; exportReturns: () => string };
const functions = Object.entries(modules["./familyMeeting.ts"]).filter(([, f]) => (f as Registered).isPublic || (f as Registered).isInternal) as [string, Registered][];

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  // Whatever a test did: no log holds a word of the Meeting.
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/-word/i);
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

// What no answer to anybody may hold, a Parent too: whose something is, when it came, or a
// sign of what is hidden.
async function expectNoNames(f: Family, answer: unknown): Promise<void> {
  const all = JSON.stringify(answer ?? null);
  for (const [name, id] of Object.entries(f.ids)) expect([name, all.includes(id)]).toEqual([name, false]);
  // The name of who leads is shown, and that of whom a Task is for.
  expect(all.replace(/"(leader|who)":"\w+"/g, "")).not.toMatch(/"(Pat|Alex|Sam|Robin)"|_id|_creationTime|addedBy|leaderId|hidden/);
  for (const table of ["agendaItems", "meetingItems", "meetingLines", "meetingTasks"] as const) {
    for (const row of await rowsOf(f, table)) expect([all.includes(row._id), all.includes(String(row._creationTime))]).toEqual([false, false]);
  }
}

describe("every function of the Family Meeting itself", () => {
  it("is in the table above, and is public", () => {
    expect(functions.filter(([, f]) => f.isPublic).map(([name]) => name).sort()).toEqual([...new Set(Object.keys(CALLS).map((name) => name.split(",")[0]))].sort());
    expect(functions.filter(([, f]) => !f.isPublic)).toEqual([]);
  });

  // Convex puts the whole value in the log when a validator refuses it.
  it("gives Convex nothing of what was said to check, going in or out", () => {
    for (const [name, f] of functions) {
      expect([name, f.exportReturns()]).toEqual([name, "null"]);
      const args = JSON.parse(f.exportArgs()) as { type: string; value?: object };
      // Which day it is where the phone is, which nobody said.
      if (args.type !== "any") expect([name, Object.keys(args.value!)]).toEqual([name, name === "start" ? ["week"] : []]);
    }
  });

  for (const [name, fn] of Object.entries(CALLS)) {
    describe(name, () => {
      it("does its part for each Member at Act, and shows no name and nothing hidden to any of them", async () => {
        for (const [person, expected] of [["pat", fn.parent], ["alex", fn.parent], ["sam", fn.leader], ["robin", fn.sibling]] as const) {
          const f = await family();
          const before = await everything(f);
          const { said, answer } = await outcome(fn.call(f.as[person], f));
          expect([person, said]).toEqual([person, expected]);
          if (!/applied|proposed/.test(expected)) expect(await everything(f)).toBe(before);
          await expectNoNames(f, answer);
          // What it did shows no more than what was there.
          for (const who of PEOPLE) await expectNoNames(f, [await now(f, who), await record(f, who, f.on), await agreed(f, who, f.on), await lookBack(f, who)]);
        }
      });

      it("gives a Child what their Access is", async () => {
        for (const [level, expected] of [["off", no("No Access to Meetings")], ["see", fn.see], ["suggest", fn.suggest]] as const) {
          const f = await family();
          await setLevel(f, "sam", level);
          const before = await everything(f);
          const { said, answer } = await outcome(fn.call(f.as.sam, f));
          expect([level, said]).toEqual([level, expected]);
          expect(await everything(f)).toBe(before);
          await expectNoNames(f, answer);
          // Nobody who may not write gets what a change is sent with.
          expect(JSON.stringify(answer ?? null)).not.toMatch(/"version"/);
        }
      });

      it("does nothing for a removed Member, a stranger or someone signed out", async () => {
        const f = await family();
        const before = await everything(f);
        for (const who of NOBODY) expect([who, (await outcome(fn.call(f.as[who], f))).said]).toEqual([who, no("Not signed in, or not a Member of this Family")]);
        expect(await everything(f)).toBe(before);
      });

      it("does nothing for an Agent, whatever Access a Parent gave it", async () => {
        const f = await family();
        for (const kind of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
          const memberId: Id<"members"> = kind === "parentsAgent" ? f.ids.pat : f.ids.sam;
          for (const level of ACCESS_LEVELS) {
            await f.as.pat.mutation(api.access.set, { subject: kind === "familyAgent" ? { kind } : { kind: "agent", memberId }, area: "meetings", level });
            const before = await everything(f);
            const run = f.t.run(async (ctx) => await fn.core(ctx, kind === "familyAgent" ? { kind } : { kind: "agent", member: (await ctx.db.get("members", memberId))! }, f));
            expect([kind, level, (await outcome(run)).said]).toEqual([kind, level, no(NO_AGENT)]);
            expect(await everything(f)).toBe(before);
          }
        }
      });
    });
  }

  it("refuses alike an Item that is hidden, one that is no more and one that never was, also to whoever wrote it", async () => {
    const f = await family();
    for (const item of ["c-sam-hidden", "d-sam-hidden", "g-pat-hidden", "p-sam-past", "never-was", f.ids.sam]) {
      for (const who of ["sam", "pat"] as const) {
        expect(await refusal(write(f, who, f.on, item, "x"))).toBe(NO_SUCH_AGENDA_ITEM);
        for (const fn of ["keepNoWords", "bringBack"] as const) {
          const isForParents = fn === "keepNoWords" && who === "sam";
          expect(await refusal(f.as[who].mutation(api.familyMeeting[fn], { meeting: f.on, item }))).toBe(isForParents ? ONLY_A_PARENT_FORGETS : NO_SUCH_AGENDA_ITEM);
        }
        // To read under it says nothing either.
        expect(await linesAt(f, who, f.on, item)).toEqual([]);
      }
      expect(await refusal(next(f, "sam", { to: item }))).toBe(NO_SUCH_AGENDA_ITEM);
    }
  });

  it("refuses a Meeting that is none", async () => {
    const f = await family();
    const itsItem = (await rowsOf(f, "meetingItems"))[0]._id;
    for (const meeting of ["", "never", f.ids.sam, itsItem, 7, undefined]) {
      expect(await refusal(f.as.sam.query(api.familyMeeting.record, { meeting } as never))).toBe(NO_SUCH_MEETING);
      expect(await refusal(f.as.sam.mutation(api.familyMeeting.lead, { meeting } as never))).toBe(NO_SUCH_MEETING);
      expect(await f.as.sam.query(api.familyMeeting.tasks, { meeting } as never)).toBeNull();
    }
  });

  it("knows nothing of a Meeting of another kind, for a Parent too", async () => {
    const f = await family();
    const other = await f.t.run(async (ctx) => {
      const id = await ctx.db.insert("meetings", { kind: "another", startedAt: NOW - MINUTE, lastChangeAt: NOW, leaderId: f.ids.pat, current: "x-other", step: 1 });
      await ctx.db.insert("meetingItems", { meetingId: id, key: "x-other", text: "x-other-word", version: 1 });
      await ctx.db.insert("meetingLines", { meetingId: id, place: "x-other", kind: "minute", text: "other-line-word", key: "line-of-other", version: 1 });
      return id as string;
    });
    for (const who of PEOPLE) {
      expect((await now(f, who))?.id).toBe(f.on);
      expect(await past(f, who)).not.toContain(other);
      expect(await f.as[who].query(api.familyMeeting.tasks, { meeting: other })).toBeNull();
      expect(await refusal(f.as[who].mutation(api.familyMeeting.makeTask, { meeting: other, line: "line-of-other", title: "x" }))).toBe(NO_SUCH_MEETING);
      expect(await refusal(record(f, who, other))).toBe(NO_SUCH_MEETING);
      expect(await refusal(linesAt(f, who, other, "x-other"))).toBe(NO_SUCH_MEETING);
      expect(await refusal(f.as[who].mutation(api.familyMeeting.lead, { meeting: other }))).toBe(NO_SUCH_MEETING);
      expect(await refusal(f.as[who].mutation(api.familyMeeting.remove, { meeting: other, keepsItems: true }))).toBe(NO_SUCH_MEETING);
    }
  });

  it("never repeats what was sent, whatever is wrong with it", async () => {
    const f = await family();
    const [meeting, place, key] = [f.on, "f-pat-all", "line-new-1"];
    const wrong = [[], { meeting }, { meeting, place, key, kind: "minute", text: ["Pie"] }, { meeting, place, key, kind: "Pie", text: "Pie" }, { meeting, place, key: "Pie Pie Pie", kind: "minute", text: "Pie" }, { meeting: "Pie", place, key, kind: "minute", text: "Pie" }];
    for (const args of [...wrong, { meeting, place: "Pie", key, kind: "minute", text: "Pie" }, { meeting, place, key, kind: "minute", text: "Pie".repeat(500) }]) {
      expect(await refusal(f.as.sam.mutation(api.familyMeeting.addLine, args as never))).not.toMatch(/pie|no refusal/i);
      expect(await refusal(f.as.sam.mutation(api.familyMeeting.changeLine, { version: 1, ...args } as never))).not.toMatch(/pie|no refusal/i);
    }
    for (const args of [{ meeting }, { meeting, step: "Pie", isTalked: true }, { meeting, step: 3 }]) expect(await refusal(f.as.sam.mutation(api.familyMeeting.goOn, args as never))).not.toMatch(/pie|no refusal/i);
    expect(await refusal(f.as.pat.mutation(api.familyMeeting.remove, { meeting: f.past } as never))).toBe("Say whether its Agenda Items stay");
  });
});

// --- What the phones show. --------------------------------------------------------------

describe("the Meeting on the table", () => {
  it("is this, and nothing more, for a Parent as for a Child", async () => {
    const f = await family();
    const shown = {
      ...{ id: f.on, startedAt: NOW - 20 * MINUTE, lastChangeAt: NOW - MINUTE, step: 3, leader: "Sam", mayWrite: true, at: "a-sam-all" },
      items: [
        { key: "a-sam-all", text: "a-sam-all-word", isTalked: false },
        { key: "f-pat-all", text: "f-pat-all-word", isTalked: false },
        { key: "m-robin-now", text: "m-robin-now-word", isTalked: true },
      ],
    };
    for (const who of PEOPLE) expect([who, await now(f, who)]).toEqual([who, { ...shown, youLead: who === "sam" }]);
    const lines = [{ key: "line-of-sam", kind: "minute", text: "sam-line-word" }, { key: "line-of-robin", kind: "decision", text: "robin-line-word" }];
    const mayChange = { pat: [true, true], alex: [true, true], sam: [true, false], robin: [false, true] };
    for (const who of PEOPLE) {
      const theirs = lines.map((one, i) => ({ ...one, ...(mayChange[who][i] && { version: 1 }) }));
      expect([who, await linesAt(f, who, f.on, "m-robin-now")]).toEqual([who, theirs]);
      expect([who, await record(f, who, f.on)]).toEqual([
        who,
        {
          ...{ id: f.on, startedAt: NOW - 20 * MINUTE, isOn: true, mayChange: false },
          items: [{ key: "m-robin-now", text: "m-robin-now-word", isTalked: true }],
          lines: theirs.map((one) => ({ ...one, place: "m-robin-now" })),
        },
      ]);
    }
  });

  it("does not change for anybody, a Parent who leads too, whatever is done with what is hidden", async () => {
    const f = await family();
    await f.as.pat.mutation(api.familyMeeting.lead, { meeting: f.on });
    const seen = async () => JSON.stringify(await Promise.all(PEOPLE.map(async (who) => [await now(f, who), await record(f, who, f.on), await f.as[who].query(api.familyMeeting.last, {}), await f.as[who].query(api.familyMeeting.past, {})])));
    const before = await seen();
    await f.as.robin.mutation(api.meetings.add, { text: "hidden-word", shownTo: "parents" });
    expect(await seen()).toBe(before);
    await f.as.sam.mutation(api.meetings.change, { key: "c-sam-hidden", version: 1, text: "other-word", shownTo: "parents" });
    expect(await seen()).toBe(before);
    await f.as.alex.mutation(api.meetings.move, { key: "g-pat-hidden", version: 1, deed: "settle" });
    expect(await seen()).toBe(before);
    await f.as.sam.mutation(api.meetings.takeOff, { key: "c-sam-hidden", version: 2 });
    expect(await seen()).toBe(before);
  });

  // Convex runs a question again when a row that it read changes. A Parent's phone lies on
  // the table, so not even a Parent's question may look where hidden ones are.
  it("is read without a look at what is hidden, for a Parent too", async () => {
    const f = await family();
    const forEveryone = ["shownTo", "everyone", "status", "open"];
    const hidden = { meeting: f.on, place: "c-sam-hidden", item: "c-sam-hidden", key: "line-hidden", kind: "minute", text: "x" };
    // A change does not look there either: a phone may still have the key of one that its
    // author gave to the Parents since.
    const refused = async (change: Promise<unknown>) => expect(await refusal(change)).toBe(NO_SUCH_AGENDA_ITEM);
    const asks: [string, (ctx: MutationCtx, caller: Caller) => Promise<unknown>, unknown[]][] = [
      ["now", readNow, [forEveryone]],
      ["lines", (ctx, caller) => readLines(ctx, caller, hidden), []],
      ["record", (ctx, caller) => readRecord(ctx, caller, hidden), []],
      ["last", readLast, []],
      ["past", readPast, []],
      ["addLine", (ctx, caller) => refused(addLine(ctx, caller, hidden)), [forEveryone]],
      ["keepNoWords", (ctx, caller) => refused(keepNoWords(ctx, caller, hidden)), [forEveryone]],
      ["bringBack", (ctx, caller) => refused(bringBack(ctx, caller, hidden)), []],
    ];
    for (const [name, ask, expected] of asks) {
      const looked = await f.t.run(async (ctx) => {
        const seen: unknown[] = [];
        const db = new Proxy(ctx.db, {
          get: (target, name) => {
            const own = target[name as keyof typeof target] as (...args: unknown[]) => unknown;
            if (name !== "query") return typeof own === "function" ? own.bind(target) : own;
            return (table: string) => {
              const query = target.query(table as "agendaItems");
              if (table !== "agendaItems") return query;
              return {
                withIndex: (index: "by_key", range: (q: unknown) => unknown) => {
                  const fields: unknown[] = [];
                  const recorder = { eq: (field: string, value: unknown) => (fields.push(field, value), recorder) };
                  range(recorder);
                  seen.push(fields);
                  return query.withIndex(index, range as never);
                },
              };
            };
          },
        });
        await ask({ ...ctx, db } as unknown as MutationCtx, { kind: "member", member: (await ctx.db.get("members", f.ids.pat))! });
        return seen;
      });
      expect([name, looked]).toEqual([name, expected]);
    }
  });

  it("says nothing of whose a line is to whoever wrote it, but that they may change it", async () => {
    const f = await family();
    await setLevel(f, "robin", "act");
    const own = (await linesAt(f, "robin", f.on, "m-robin-now")).filter(({ version }) => version !== undefined);
    expect(own).toEqual([{ key: "line-of-robin", kind: "decision", text: "robin-line-word", version: 1 }]);
  });
});

// --- To hold a Meeting. ------------------------------------------------------------------

describe("a Meeting", () => {
  // Three that wait, by the order of their keys.
  async function withThree() {
    const f = await everybody();
    for (const [key, who] of [["a-one", "sam"], ["b-two", "pat"], ["c-three", "robin"]] as const) await putItem(f, key, { addedBy: f.ids[who] });
    return f;
  }

  it("goes from one thing to the next, and what was talked about leaves the agenda", async () => {
    const f = await withThree();
    expect(await now(f, "sam")).toBeNull();
    expect(await start(f, "sam")).toEqual({ status: "applied" });
    const places = [(await theMeeting(f)).at];
    for (let i = 0; i < 5; i++) {
      await next(f, "sam", { isTalked: i !== 1 });
      places.push((await theMeeting(f)).at);
    }
    expect(places).toEqual(["a-one", "b-two", "c-three", IMPROVE, END, END]);
    expect(await onAgenda(f)).toEqual(["b-two-word"]);
    expect((await theMeeting(f)).items.map(({ key, isTalked }) => [key, isTalked])).toEqual([["a-one", true], ["b-two", false], ["c-three", true]]);
    expect(await end(f, "sam")).toEqual({ status: "applied" });
    expect(await now(f, "robin")).toBeNull();
    const [id] = await past(f);
    expect((await record(f, "robin", id)).items.map(({ text }) => text)).toEqual(["a-one-word", "c-three-word"]);
    // Nothing of the Meeting is in the Activity: it says nothing of who led or wrote.
    expect(await activity(f)).toEqual([]);
  });

  it("is one when two start it in the same second, and whoever was first leads", async () => {
    const f = await withThree();
    const both = await Promise.all([start(f, "sam"), start(f, "pat")]);
    expect(both.map(({ status }) => status).sort()).toEqual(["already", "applied"]);
    expect(await rowsOf(f, "meetings")).toHaveLength(1);
    expect((await theMeeting(f)).leader).toBe("Sam");
  });

  it("goes on once when \"Next\" is pressed twice", async () => {
    const f = await withThree();
    await start(f);
    const { id, step } = await theMeeting(f);
    const press = async () => await f.as.pat.mutation(api.familyMeeting.goOn, { meeting: id, step, isTalked: true });
    expect([await press(), await press()]).toEqual([{ status: "applied" }, { status: "already" }]);
    expect((await theMeeting(f)).at).toBe("b-two");
    expect(await onAgenda(f)).toEqual(["b-two-word", "c-three-word"]);
  });

  it("goes anywhere that the leader wants, and back", async () => {
    const f = await withThree();
    await start(f);
    await next(f, "pat", { to: "c-three", isTalked: false });
    expect((await theMeeting(f)).at).toBe("c-three");
    await next(f, "pat", { to: END });
    await next(f, "pat", { to: "c-three" });
    expect((await theMeeting(f)).at).toBe("c-three");
    // What comes next is one that still waits, and is after it.
    await next(f, "pat");
    expect((await theMeeting(f)).at).toBe(IMPROVE);
    expect(await onAgenda(f)).toEqual(["a-one-word", "b-two-word"]);
  });

  it("takes in what somebody brings meanwhile", async () => {
    const f = await withThree();
    await start(f);
    await putItem(f, "bb-new", { addedBy: f.ids.robin });
    await next(f, "pat");
    await next(f, "pat");
    expect((await theMeeting(f)).at).toBe("bb-new");
  });

  it("does not lose its place when somebody takes off what it is at", async () => {
    const f = await withThree();
    await start(f);
    await f.as.sam.mutation(api.meetings.takeOff, { key: "a-one", version: 1 });
    expect((await theMeeting(f)).at).toBeUndefined();
    await next(f, "pat");
    expect((await theMeeting(f)).at).toBe("b-two");
    expect(await rowsOf(f, "meetingItems")).toEqual([]);
  });

  it("is led by one at a time, and by whoever takes it over", async () => {
    const f = await withThree();
    await start(f);
    const { id } = await theMeeting(f);
    expect(await f.as.robin.mutation(api.familyMeeting.lead, { meeting: id })).toEqual({ status: "applied" });
    expect((await theMeeting(f)).leader).toBe("Robin");
    expect(await refusal(next(f, "pat"))).toBe(NOT_LEADING);
    expect(await refusal(end(f, "pat"))).toBe(NOT_LEADING);
    await next(f, "robin");
    // A Child whose Access a Parent lowered leads no more, and somebody else takes over.
    await setLevel(f, "robin", "suggest");
    expect(await refusal(next(f, "robin"))).toBe(ONLY_AT_ACT);
    await f.as.sam.mutation(api.familyMeeting.lead, { meeting: id });
    await next(f, "sam");
    expect((await theMeeting(f)).at).toBe("c-three");
  });

  it("leaves nothing behind when nothing was in it", async () => {
    const f = await withThree();
    await start(f, "robin");
    expect(await end(f, "robin")).toEqual({ status: "nothing" });
    expect(await rowsOf(f, "meetings")).toEqual([]);
    expect(await onAgenda(f)).toHaveLength(3);
  });

  it("is gone on with when somebody ended it too early, and is a new one after half an hour", async () => {
    const f = await withThree();
    await start(f);
    await next(f, "pat");
    const { id, startedAt } = await theMeeting(f);
    await end(f);
    expect(await f.as.pat.mutation(api.familyMeeting.end, { meeting: id })).toEqual({ status: "already" });
    vi.advanceTimersByTime(GO_ON_MS - MINUTE);
    expect(await start(f, "robin")).toEqual({ status: "applied" });
    expect(await theMeeting(f)).toMatchObject({ id, leader: "Robin", at: "b-two", startedAt });
    await end(f, "robin");
    vi.advanceTimersByTime(GO_ON_MS);
    await start(f);
    expect((await theMeeting(f)).id).not.toBe(id);
    expect(await past(f)).toEqual([id]);
  });

  it("that nobody ended is over in the morning, and what was not talked about still waits", async () => {
    const f = await withThree();
    await start(f, "sam");
    await next(f, "sam");
    const { id, lastChangeAt } = await theMeeting(f);
    vi.advanceTimersByTime(SILENT_MS - MINUTE);
    expect(await now(f, "sam")).not.toBeNull();
    vi.advanceTimersByTime(2 * MINUTE);
    expect(await now(f, "sam")).toBeNull();
    expect(await past(f)).toEqual([id]);
    expect(await onAgenda(f)).toEqual(["b-two-word", "c-three-word"]);
    expect(await refusal(f.as.sam.mutation(api.familyMeeting.goOn, { meeting: id, step: 2, isTalked: true }))).toBe(IT_IS_OVER);
    expect(await refusal(f.as.sam.mutation(api.familyMeeting.lead, { meeting: id }))).toBe(IT_IS_OVER);
    // The next one begins anew, and this one ended when the last thing happened in it.
    await start(f);
    expect(await theMeeting(f)).toMatchObject({ at: "b-two", leader: "Pat" });
    expect((await rowsOf(f, "meetings"))[0]).toMatchObject({ endedAt: lastChangeAt });
    expect((await rowsOf(f, "meetings"))[0].leaderId).toBeUndefined();
  });

  it("that nobody ended stays over when a Parent changes something in it", async () => {
    const f = await family();
    vi.advanceTimersByTime(DAY);
    await f.as.pat.mutation(api.familyMeeting.changeLine, { meeting: f.on, key: "line-of-sam", version: 1, kind: "minute", text: "better-word" });
    await write(f, "pat", f.on, IMPROVE, "later-word");
    await f.as.pat.mutation(api.familyMeeting.keepNoWords, { meeting: f.on, item: "m-robin-now", tasks: [f.task] });
    expect(await now(f, "sam")).toBeNull();
    expect(await past(f)).toEqual([f.on, f.past]);
  });

  it("goes on for as long as somebody takes the lead", async () => {
    const f = await withThree();
    await start(f, "sam");
    const { id } = await theMeeting(f);
    for (const who of ["robin", "sam", "pat"] as const) {
      vi.advanceTimersByTime(SILENT_MS - MINUTE);
      await f.as[who].mutation(api.familyMeeting.lead, { meeting: id });
    }
    expect(await theMeeting(f)).toMatchObject({ id, leader: "Pat" });
  });

  it("that is gone on with takes no press from before it ended", async () => {
    const f = await withThree();
    await start(f);
    const before = await theMeeting(f);
    await write(f, "pat", before.id, IMPROVE, "one-word");
    await end(f);
    await start(f);
    expect(await f.as.pat.mutation(api.familyMeeting.goOn, { meeting: before.id, step: before.step, isTalked: true })).toEqual({ status: "already" });
    expect((await theMeeting(f)).at).toBe("a-one");
  });

  it("that nobody ended and that had nothing in it is not among the past ones, and goes with the next", async () => {
    const f = await withThree();
    await start(f, "sam");
    vi.advanceTimersByTime(DAY);
    expect(await past(f)).toEqual([]);
    await start(f);
    expect(await rowsOf(f, "meetings")).toHaveLength(1);
  });

  it("goes on for as long as somebody writes", async () => {
    const f = await withThree();
    await start(f);
    const { id } = await theMeeting(f);
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(SILENT_MS - 20 * MINUTE);
      await write(f, "robin", id, "a-one", `line-${i}-word`);
    }
    expect((await theMeeting(f)).id).toBe(id);
  });

  // Each time it does, every phone gets the whole Meeting anew.
  it("does not change with each line", async () => {
    const f = await withThree();
    await start(f);
    const { id } = await theMeeting(f);
    await write(f, "sam", id, "a-one", "first-word");
    const before = await theMeeting(f);
    vi.advanceTimersByTime(5 * MINUTE);
    await write(f, "sam", id, "a-one", "second-word");
    expect(await theMeeting(f)).toEqual(before);
  });

  it("keeps the phones of the Parents quiet for two hours about what waits for them", async () => {
    for (const [name, value] of [["VAPID_PUBLIC_KEY", "public-key"], ["VAPID_PRIVATE_KEY", "private-key"], ["VAPID_SUBJECT", "mailto:parents@example.org"]]) vi.stubEnv(name, value);
    const f = await withThree();
    const times = async () => (await f.t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).filter(({ name }) => name.startsWith("pushNode")).map(({ scheduledTime }) => Math.round((scheduledTime - Date.now()) / MINUTE) * MINUTE);
    await start(f);
    await f.as.sam.mutation(api.meetings.add, { text: "hidden-word", shownTo: "parents" });
    expect(await times()).toEqual([AFTER_THE_MEETING_MS]);
    await end(f);
    await f.as.sam.mutation(api.meetings.add, { text: "hidden-word", shownTo: "parents" });
    expect(await times()).toEqual([AFTER_THE_MEETING_MS, 0]);
  });
});

// --- What is written. ---------------------------------------------------------------------

describe("a line", () => {
  it("is there beside what others write in the same second", async () => {
    const f = await family();
    await Promise.all([write(f, "sam", f.on, "f-pat-all", "one-word"), write(f, "robin", f.on, "f-pat-all", "two-word"), write(f, "pat", f.on, "f-pat-all", "three-word", "decision")]);
    expect((await linesAt(f, "alex", f.on, "f-pat-all")).map(({ text }) => text).sort()).toEqual(["one-word", "three-word", "two-word"]);
    // The first line under it brings it into the Meeting, once.
    expect((await rowsOf(f, "meetingItems")).filter(({ key }) => key === "f-pat-all")).toHaveLength(1);
    expect(await onAgenda(f)).toEqual(["a-sam-all-word"]);
  });

  it("is stored once, however often a phone sends it", async () => {
    const f = await family();
    expect((await write(f, "sam", f.on, IMPROVE, "once-word", "minute", "line-same")).status).toBe("applied");
    expect((await write(f, "sam", f.on, IMPROVE, "once-word", "minute", "line-same")).status).toBe("already");
    expect(await linesAt(f, "sam", f.on, IMPROVE)).toHaveLength(1);
  });

  it("is not changed over what somebody else did with it since", async () => {
    const f = await family();
    const change = async (who: Person, version: number, text: string, kind: LineKind = "minute") => await f.as[who].mutation(api.familyMeeting.changeLine, { meeting: f.on, key: "line-of-robin", version, kind, text });
    await change("robin", 1, "better-word", "decision");
    expect(await refusal(change("pat", 1, "other-word"))).toBe(LINE_CHANGED);
    await change("pat", 2, "better-word");
    expect((await linesAt(f, "robin", f.on, "m-robin-now")).at(-1)).toEqual({ key: "line-of-robin", kind: "minute", text: "better-word", version: 3 });
    expect(await refusal(f.as.robin.mutation(api.familyMeeting.deleteLine, { meeting: f.on, key: "line-of-robin", version: 2 }))).toBe(LINE_CHANGED);
    await f.as.robin.mutation(api.familyMeeting.deleteLine, { meeting: f.on, key: "line-of-robin", version: 3 });
    expect(await refusal(change("pat", 3, "x"))).toBe(NO_SUCH_LINE);
  });

  // "Go on" is there for half an hour, and a Child who presses it leads.
  it("is not changed or deleted by a Child who goes on with a Meeting that was over", async () => {
    const f = await family();
    const { key } = await write(f, "pat", f.on, IMPROVE, "bed-at-eight-word", "decision");
    await end(f, "sam");
    expect(await start(f, "robin")).toEqual({ status: "applied" });
    expect(await theMeeting(f)).toMatchObject({ id: f.on, leader: "Robin" });
    const of = { meeting: f.on, key, version: 1 };
    expect(await refusal(f.as.robin.mutation(api.familyMeeting.changeLine, { ...of, kind: "decision", text: "bed-at-ten-word" }))).toBe(NOT_YOUR_LINE);
    expect(await refusal(f.as.robin.mutation(api.familyMeeting.deleteLine, of))).toBe(NOT_YOUR_LINE);
    expect((await linesAt(f, "sam", f.on, IMPROVE)).map(({ text }) => text)).toEqual(["bed-at-eight-word"]);
  });

  it("still comes in for an hour after the end, and later from a Parent alone", async () => {
    const f = await family();
    await end(f, "sam");
    vi.advanceTimersByTime(LATE_LINE_MS - MINUTE);
    // One under what the Meeting never got to says that it was talked about.
    expect((await write(f, "robin", f.on, "f-pat-all", "late-word")).status).toBe("applied");
    vi.advanceTimersByTime(2 * MINUTE);
    expect(await refusal(write(f, "robin", f.on, "f-pat-all", "later-word"))).toBe(IT_IS_OVER);
    expect((await write(f, "pat", f.on, "f-pat-all", "later-word")).status).toBe("applied");
    // What waits for the next one is not taken away by that.
    expect(await refusal(write(f, "pat", f.on, "a-sam-all", "later-word"))).toBe(NO_SUCH_AGENDA_ITEM);
    expect((await record(f, "robin", f.on)).lines.map(({ text }) => text)).toEqual(["sam-line-word", "robin-line-word", "late-word", "later-word"]);
  });

  it(`stops at ${MAX_LINES} of one Meeting`, async () => {
    const f = await family();
    await f.t.run(async (ctx) => {
      const meetingId = ctx.db.normalizeId("meetings", f.on)!;
      for (let i = 2; i < MAX_LINES; i++) await ctx.db.insert("meetingLines", { meetingId, place: IMPROVE, kind: "minute", text: "x", key: `line-many-${i}`, version: 1 });
    });
    expect(await refusal(write(f, "sam", f.on, IMPROVE, "one-more"))).toBe(`A Meeting has at most ${MAX_LINES} lines. Delete one first`);
  });

  it(`takes nothing more off the agenda after ${MAX_ITEMS} things, and still goes on and ends`, async () => {
    const f = await family();
    await f.t.run(async (ctx) => {
      const meetingId = ctx.db.normalizeId("meetings", f.on)!;
      for (let i = 1; i < MAX_ITEMS; i++) await ctx.db.insert("meetingItems", { meetingId, key: `many-${i}`, text: "x", version: 1 });
    });
    const full = `A Meeting is about at most ${MAX_ITEMS} things. The others wait for the next one`;
    expect(await refusal(write(f, "sam", f.on, "f-pat-all", "one-more"))).toBe(full);
    expect(await refusal(next(f, "sam"))).toBe(full);
    expect(await onAgenda(f)).toEqual(["a-sam-all-word", "f-pat-all-word"]);
    await write(f, "sam", f.on, "m-robin-now", "still-word");
    await next(f, "sam", { isTalked: false });
    expect((await theMeeting(f)).at).toBe("f-pat-all");
    await end(f, "sam");
    expect(await now(f, "pat")).toBeNull();
  });
});

// --- What becomes of it. ---------------------------------------------------------------------

describe("what the Family keeps no words of", () => {
  it("is gone with its Minutes from everything, and what was decided stays", async () => {
    const f = await family();
    // Robin asked for another word for it, and that waits for a Parent.
    await setLevel(f, "robin", "suggest");
    await putItem(f, "h-robin-all", { addedBy: f.ids.robin });
    await f.as.robin.mutation(api.meetings.change, { key: "h-robin-all", version: 1, text: "h-robin-all-word, but softer", shownTo: "everyone" });
    await f.as.robin.mutation(api.meetings.add, { text: "untouched-word", shownTo: "everyone" });
    await write(f, "sam", f.on, "h-robin-all", "said-word");
    await write(f, "sam", f.on, "h-robin-all", "decided-word", "decision");
    expect(await f.as.pat.mutation(api.familyMeeting.keepNoWords, { meeting: f.on, item: "h-robin-all" })).toEqual({ status: "applied" });

    const left = JSON.stringify(await f.t.run(async (ctx) => await Promise.all([...TABLES, "earlierVersions", "aiWork"].map((table) => ctx.db.query(table as "activity").collect()))));
    expect(left).not.toMatch(/h-robin-all-word|softer|said-word/);
    expect(left).toContain("untouched-word");
    expect((await rowsOf(f, "meetingItems")).find(({ key }) => key === "h-robin-all")).toMatchObject({ text: "", isWordless: true });
    expect((await rowsOf(f, "meetingItems")).find(({ key }) => key === "h-robin-all")).not.toHaveProperty("addedBy");
    expect((await theMeeting(f)).items).toContainEqual({ key: "h-robin-all", text: "", isTalked: true, isWordless: true });
    expect((await linesAt(f, "sam", f.on, "h-robin-all")).map(({ text }) => text)).toEqual(["decided-word"]);
  });

  it("takes no new line but a Decision, and does not come back", async () => {
    const f = await family();
    const [meeting, item] = [f.on, "m-robin-now"];
    await f.as.pat.mutation(api.familyMeeting.keepNoWords, { meeting, item, tasks: [f.task] });
    expect(await refusal(write(f, "robin", meeting, item, "again-word"))).toBe(NO_WORDS_KEPT);
    expect(await refusal(f.as.robin.mutation(api.familyMeeting.changeLine, { meeting, key: "line-of-robin", version: 1, kind: "minute", text: "again-word" }))).toBe(NO_WORDS_KEPT);
    expect((await write(f, "robin", meeting, item, "we-do-word", "decision")).status).toBe("applied");
    expect(await refusal(f.as.sam.mutation(api.familyMeeting.bringBack, { meeting, item }))).toBe(NO_WORDS_KEPT);
  });
});

describe("what was not talked about after all", () => {
  it("is on the agenda again as it was, also to whoever brought it", async () => {
    const f = await family();
    await f.as.pat.mutation(api.familyMeeting.bringBack, { meeting: f.past, item: "p-sam-past" });
    const { open } = await f.as.sam.query(api.meetings.agenda, {});
    expect(open.find(({ key }) => key === "p-sam-past")).toMatchObject({ text: "p-sam-past-word", isYours: true, version: 1 });
    expect((await record(f, "sam", f.past)).items.map(({ key }) => key)).toEqual(["q-pat-past"]);
  });

  it("stays when whoever leads has no room for it on the agenda, in words that do not say that it is theirs", async () => {
    const f = await family();
    await next(f, "sam");
    for (let i = 0; i < MAX_OPEN_OF_ONE; i++) await putItem(f, `z-${i}`, { addedBy: f.ids.sam });
    expect(await refusal(f.as.sam.mutation(api.familyMeeting.bringBack, { meeting: f.on, item: "a-sam-all" }))).toBe(NO_ROOM_ON_AGENDA);
    expect(NO_ROOM_ON_AGENDA).not.toMatch(/\byou/i);
    expect(await onAgenda(f)).not.toContain("a-sam-all-word");
    // To a Parent it would say how much of what is open is of one Member.
    await f.as.pat.mutation(api.familyMeeting.bringBack, { meeting: f.on, item: "a-sam-all" });
    expect(await onAgenda(f)).toContain("a-sam-all-word");
  });

  it("stays when something is written under it", async () => {
    const f = await family();
    expect(await refusal(f.as.pat.mutation(api.familyMeeting.bringBack, { meeting: f.past, item: "q-pat-past" }))).toBe(SOMETHING_IS_WRITTEN);
  });
});

describe("a past Meeting", () => {
  it("is deleted for good, with all that it dealt with, and the Activity says so without a word of it", async () => {
    const f = await family();
    // What somebody asked to change about it still waits, with its words.
    await f.t.run(async (ctx) => {
      const args = JSON.stringify({ key: "p-sam-past", version: 1, text: "softer-past-word", shownTo: "everyone" });
      await ctx.db.insert("proposals", { proposerKind: "member", proposerId: f.ids.sam, area: "meetings", kind: "agenda.change", summary: "x", args, status: "pending" });
    });
    await f.as.pat.mutation(api.familyMeeting.remove, { meeting: f.past, keepsItems: false });
    // The Task that came of it stays, and nothing says any more that it did.
    expect(await everything(f)).not.toMatch(/past(?!-task-word)/);
    expect((await rowsOf(f, "tasks")).map(({ title }) => title)).toContain("past-task-word");
    expect((await rowsOf(f, "meetingTasks")).map(({ meetingId }) => meetingId)).toEqual([f.on]);
    expect(await activity(f)).toEqual([expect.stringMatching(/^Pat deleted a Family Meeting$/)]);
    expect(await onAgenda(f)).not.toContain("p-sam-past-word");
  });

  it("that a Child played with is undone: all of it is on the agenda again", async () => {
    const f = await everybody();
    for (const key of ["a-one", "b-two"]) await putItem(f, key, { addedBy: f.ids.sam });
    await start(f, "robin");
    const { id } = await theMeeting(f);
    await write(f, "robin", id, "a-one", "silly-word");
    for (let i = 0; i < 4; i++) await next(f, "robin");
    await end(f, "robin");
    expect(await onAgenda(f)).toEqual([]);
    await f.as.pat.mutation(api.familyMeeting.remove, { meeting: id, keepsItems: true });
    expect(await onAgenda(f)).toEqual(["a-one-word", "b-two-word"]);
    expect(await everything(f)).not.toMatch(/silly/);
    expect([await rowsOf(f, "meetings"), await rowsOf(f, "meetingItems"), await rowsOf(f, "meetingLines")]).toEqual([[], [], []]);
    expect(await activity(f)).toEqual(["Pat deleted a Family Meeting, and put what it was about back on the agenda"]);
  });

  it("does not bring back what the Family keeps no words of", async () => {
    const f = await family();
    await f.as.pat.mutation(api.familyMeeting.keepNoWords, { meeting: f.past, item: "p-sam-past" });
    await f.as.pat.mutation(api.familyMeeting.remove, { meeting: f.past, keepsItems: true });
    expect(await onAgenda(f)).toEqual(["a-sam-all-word", "f-pat-all-word", "q-pat-past-word"]);
  });

  it("is there for a Member who joined later", async () => {
    const f = await family();
    await f.t.run(async (ctx) => await ctx.db.insert("members", { name: "Jo", email: "jo@example.org", role: "child", workosUserId: "user_jo" }));
    const jo = f.t.withIdentity({ subject: "user_jo" });
    expect((await jo.query(api.familyMeeting.past, {})).meetings).toEqual([{ id: f.past, startedAt: NOW - 7 * DAY }]);
    expect((await jo.query(api.familyMeeting.record, { meeting: f.past })).lines).toEqual([{ key: "line-past", kind: "decision", text: "past-line-word", place: "q-pat-past" }]);
  });

  it(`is among the newest ${MAX_PAST}, and the list says that there are more`, async () => {
    const f = await everybody();
    await f.t.run(async (ctx) => {
      for (let i = 0; i <= MAX_PAST; i++) {
        const meetingId = await ctx.db.insert("meetings", { kind: "family", startedAt: NOW - i * DAY, lastChangeAt: NOW, endedAt: NOW, current: END, step: 1 });
        if (i === 0) await ctx.db.insert("meetingItems", { meetingId, key: "k-any", text: "x", version: 1 });
      }
    });
    const { meetings, more } = await f.as.sam.query(api.familyMeeting.past, {});
    expect([meetings.length, more, meetings[0].startedAt, meetings.at(-1)!.startedAt]).toEqual([MAX_PAST, true, NOW, NOW - (MAX_PAST - 1) * DAY]);
  });
});

describe("a Member who leaves", () => {
  it("leads no more, and what they said and brought stays and is nobody's", async () => {
    const f = await family();
    const before = (await record(f, "robin", f.on)).lines.map(({ text }) => text);
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    expect(await theMeeting(f)).not.toHaveProperty("leader");
    expect((await record(f, "robin", f.on)).lines.map(({ text }) => text)).toEqual(before);
    for (const table of ["meetings", "meetingItems", "meetingLines"] as const) expect(JSON.stringify(await rowsOf(f, table))).not.toContain(f.ids.sam);
    // Somebody else goes on with it.
    await f.as.robin.mutation(api.familyMeeting.lead, { meeting: f.on });
    await next(f, "robin");
  });
});
