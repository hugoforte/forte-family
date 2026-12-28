// The Parents' Meeting (ADR-0023): who may call what, what it does with what a Child wrote
// for the Parents first, and what becomes of its Tasks. That no other function of the app
// tells a Child of it is in parentsMeetingHidden.test.ts, and what both kinds of Meeting do
// is in familyMeeting.test.ts. All Members and all that is said here is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import * as familyFunctions from "./familyMeeting";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS } from "./lib/accessRules";
import {
  addLine,
  bringBack,
  changeLine,
  deleteLine,
  deleteMeeting,
  endMeeting,
  goOn,
  keepNoWords,
  leadMeeting,
  makeTask,
  NO_SUCH_MEETING,
  readLast,
  readLines,
  readLookBack,
  readNow,
  readPast,
  readRecord,
  readTasks,
  startMeeting,
  takeBackTask,
} from "./lib/familyMeeting";
import { CAME_OF_PARENTS, END, IMPROVE, MAX_ACTION_ITEMS, type LineKind } from "./lib/familyMeetingRules";
import { NO_AGENT } from "./lib/meetings";
import { MAX_GONE } from "./lib/meetingTasks";
import { PARENTS_KIND } from "./lib/meetingUnderWay";
import { NO_SUCH_TASK } from "./lib/taskAccess";
import { MAX_IN_PROJECT, MAX_OPEN_IN_PROJECT } from "./lib/taskRules";
import { requireToldOf } from "./lib/tasks";
import * as parentsFunctions from "./parentsMeeting";
import { add, change, everybody, NOBODY, NOW, putProject, read, refusal, TODAY, toldOf, type Family, type Person } from "./test.tasks";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const own = api.parentsMeeting;
const rowsOf = async <T extends TableNames>({ t }: Pick<Family, "t">, table: T) => await t.run(async (ctx) => (await ctx.db.query(table).collect()) as Doc<T>[]);
const putItem = async ({ t }: Pick<Family, "t">, key: string, row: Partial<Doc<"agendaItems">>) =>
  await t.run(async (ctx) => await ctx.db.insert("agendaItems", { key, text: `${key}-word`, shownTo: "parents", status: "open", version: 1, ...row }));
const now = async (f: Family, who: Person = "pat") => (await f.as[who].query(own.now, {}))!;
const start = async (f: Family, who: Person = "pat") => {
  await f.as[who].mutation(own.start, {});
  return (await now(f, who)).id;
};
const next = async (f: Family, who: Person = "pat", isTalked = true) => {
  const { id, step } = await now(f, who);
  await f.as[who].mutation(own.goOn, { meeting: id, step, isTalked });
};
const end = async (f: Family, who: Person = "pat") => await f.as[who].mutation(own.end, { meeting: (await now(f, who)).id });
const write = async (f: Family, meeting: string, place: string, key: string, kind: LineKind = "minute", who: Person = "pat") => await f.as[who].mutation(own.addLine, { meeting, place, key, kind, text: `${key}-word` });
const record = async (f: Family, meeting: string, who: Person = "alex") => await f.as[who].query(own.record, { meeting });
const agenda = async (f: Family, who: Person) => await f.as[who].query(api.meetings.agenda, {});

// Two things that the Parents wrote, and two of a Child: one that waits for them, and one
// that a Parent took out of the Family Meeting.
async function atHome() {
  const f = await everybody();
  await putItem(f, "a-pat", { addedBy: f.ids.pat });
  await putItem(f, "b-sam", { addedBy: f.ids.sam });
  await putItem(f, "c-sam", { addedBy: f.ids.sam, status: "apart" });
  await putItem(f, "d-alex", { addedBy: f.ids.alex });
  return f;
}
// The database, and how often it was asked.
function counted({ db: real }: MutationCtx) {
  let count = 0;
  const db = new Proxy(real, {
    get: (target, name) => {
      const its = Reflect.get(target, name) as unknown;
      if (typeof its !== "function") return its;
      return (...args: unknown[]) => {
        if (name === "get" || name === "query") count++;
        return its.apply(target, args) as unknown;
      };
    },
  });
  return { db, count: () => count };
}
// All that Sam and Robin have of a Meeting.
const ofTheChildren = async (f: Family) =>
  JSON.stringify(
    await Promise.all(
      (["sam", "robin"] as const).map(async (who) => [
        await agenda(f, who),
        await f.as[who].query(api.familyMeeting.now, {}),
        await f.as[who].query(api.familyMeeting.last, {}),
        await f.as[who].query(api.familyMeeting.past, {}),
        await f.as[who].query(api.familyMeeting.lookBack, {}),
        await f.as[who].query(api.proposals.mine, {}),
      ]),
    ),
  );

describe("the door", () => {
  it("has each function that the Family Meeting has, by the same name", () => {
    expect(Object.keys(parentsFunctions).sort()).toEqual(Object.keys(familyFunctions).sort());
  });

  // What each function does, for a caller that Convex would not let through to it.
  const CORES: Record<string, (ctx: never, caller: Caller, args: unknown) => Promise<unknown>> = {
    now: (ctx, caller) => readNow(ctx, caller, PARENTS_KIND),
    last: (ctx, caller) => readLast(ctx, caller, PARENTS_KIND),
    past: (ctx, caller) => readPast(ctx, caller, PARENTS_KIND),
    lookBack: (ctx, caller) => readLookBack(ctx, caller, PARENTS_KIND),
    start: (ctx, caller) => startMeeting(ctx, caller, {}, PARENTS_KIND),
    ...Object.fromEntries(
      Object.entries({ lines: readLines, record: readRecord, tasks: readTasks, lead: leadMeeting, goOn, end: endMeeting, addLine, changeLine, deleteLine, keepNoWords, bringBack, makeTask, takeBackTask, remove: deleteMeeting }).map(([name, core]) => [
        name,
        (ctx: never, caller: Caller, args: unknown) => core(ctx, caller, args, PARENTS_KIND),
      ]),
    ),
  };

  it("is shut before anything is read, for a Child and for each Agent", async () => {
    const f = await atHome();
    const meeting = await start(f);
    expect(Object.keys(CORES).sort()).toEqual(Object.keys(parentsFunctions).sort());
    const members = await rowsOf(f, "members");
    const member = (id: string) => members.find(({ _id }) => _id === id)!;
    const connection = { name: "Helper" } as never;
    // Whatever asks the database is found out.
    const trap = { db: new Proxy({}, { get: () => { throw new Error("something was read"); } }) } as never;
    for (const [name, core] of Object.entries(CORES)) {
      const args = { meeting, place: "b-sam", item: "b-sam", key: "line-key-1", line: "line-key-1", task: "x", kind: "minute", text: "x", version: 1 };
      const asking = async (caller: Caller) => [name, await refusal(core(trap, caller, args))];
      expect(await asking({ kind: "member", member: member(f.ids.sam) })).toEqual([name, NO_SUCH_MEETING]);
      // A Parent's own Agent, and that of a Child.
      for (const id of [f.ids.pat, f.ids.sam]) expect(await asking({ kind: "agent", member: member(id), connection } as never)).toEqual([name, NO_AGENT]);
      expect(await asking({ kind: "member", member: member(f.ids.pat) })).toEqual([name, "something was read"]);
    }
  });

  it("is shut for whoever is not in the Family, or no more", async () => {
    const f = await atHome();
    await start(f);
    for (const who of NOBODY) for (const fn of ["now", "last", "past", "lookBack"] as const) expect([who, await refusal(f.as[who].query(own[fn], {}))]).toEqual([who, await refusal(f.as[who].query(api.meetings.agenda, {}))]);
  });

  it("takes no Meeting of the other kind, also from a Parent", async () => {
    const f = await atHome();
    await f.as.pat.mutation(api.familyMeeting.start, {});
    const [parents, family] = [await start(f), (await f.as.pat.query(api.familyMeeting.now, {}))!.id];
    expect(parents).not.toBe(family);
    for (const [door, other] of [[own, family], [api.familyMeeting, parents]] as const) {
      expect(await refusal(f.as.pat.query(door.record, { meeting: other }))).toBe(NO_SUCH_MEETING);
      expect(await refusal(f.as.pat.query(door.lines, { meeting: other, place: IMPROVE }))).toBe(NO_SUCH_MEETING);
      expect(await f.as.pat.query(door.tasks, { meeting: other })).toBeNull();
      expect(await refusal(f.as.pat.mutation(door.addLine, { meeting: other, place: IMPROVE, key: "line-key-1", kind: "minute", text: "x" }))).toBe(NO_SUCH_MEETING);
      expect(await refusal(f.as.pat.mutation(door.end, { meeting: other }))).toBe(NO_SUCH_MEETING);
    }
  });
});

describe("a Parents' Meeting", () => {
  it("is about what is for the Parents first, and says whose words of a Child they are", async () => {
    const f = await atHome();
    await putItem(f, "e-robin-all", { addedBy: f.ids.robin, shownTo: "everyone" });
    await start(f);
    expect((await now(f, "alex")).items).toEqual([
      { key: "a-pat", text: "a-pat-word", isTalked: false },
      // What will stay on the agenda says so before it is talked about.
      { key: "b-sam", text: "b-sam-word", from: "Sam", isTalked: false, stays: true },
      // Nothing says who wrote what was taken out of the Family Meeting.
      { key: "c-sam", text: "c-sam-word", isTalked: false, stays: true },
      { key: "d-alex", text: "d-alex-word", isTalked: false },
    ]);
  });

  // By no answer, no notice, and no move of a page: byte by byte.
  it("changes nothing for a Child, at any Access, from its start until it is deleted", async () => {
    for (const [name, value] of [["VAPID_PUBLIC_KEY", "a"], ["VAPID_PRIVATE_KEY", "b"], ["VAPID_SUBJECT", "mailto:x@example.org"]]) vi.stubEnv(name, value);
    for (const level of ACCESS_LEVELS) {
      const f = await atHome();
      await f.as.sam.mutation(api.meetings.change, { key: "b-sam", version: 1, text: "b-sam-word", shownTo: "parents" });
      await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids.sam }, area: "meetings", level });
      const seen = async () => (level === "off" ? await refusal(agenda(f, "sam")) : await ofTheChildren(f));
      const before = await seen();
      const [scheduled, lines] = [async () => await f.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).length), async () => (await rowsOf(f, "activity")).length];
      const [notices, activity] = [await scheduled(), await lines()];
      const isSame = async () => expect([await seen(), await scheduled(), await lines()]).toEqual([before, notices, activity]);
      const meeting = await start(f);
      await isSame();
      for (const key of ["a-pat", "b-sam", "c-sam", "d-alex"]) await write(f, meeting, key, `line-${key}`);
      await write(f, meeting, "b-sam", "line-decision", "decision");
      await next(f);
      await isSame();
      await f.as.pat.mutation(own.makeTask, { meeting, line: "line-decision", title: "Ask the teacher" });
      expect(await seen()).toEqual(before);
      // The Activity is for the Parents alone, and says of a Task for Parents what it always does.
      expect((await f.as.pat.query(own.tasks, { meeting }))!.tasks).toHaveLength(1);
      await end(f);
      const tasks = (await f.as.pat.query(own.tasks, { meeting }))!.tasks.map(({ id }) => id);
      await f.as.pat.mutation(own.keepNoWords, { meeting, item: "b-sam", tasks: [] });
      await f.as.pat.mutation(own.deleteLine, { meeting, key: "line-c-sam", version: 1 });
      await f.as.pat.mutation(own.bringBack, { meeting, item: "c-sam" });
      expect(tasks).toHaveLength(1);
      expect(await seen()).toEqual(before);
      const [then, told] = [await lines(), await scheduled()];
      await f.as.pat.mutation(own.remove, { meeting, keepsItems: false });
      expect([await seen(), await lines(), await scheduled()]).toEqual([before, then, told]);
      expect(await rowsOf(f, "meetings")).toEqual([]);
    }
  });

  it("takes what a Parent wrote off the agenda, and gives it back for the Parents alone", async () => {
    const f = await atHome();
    await start(f);
    await next(f);
    const keys = async () => (await rowsOf(f, "agendaItems")).map(({ key }) => key);
    expect(await keys()).toEqual(["b-sam", "c-sam", "d-alex"]);
    const { id, items } = await now(f);
    expect(items[0]).toEqual({ key: "a-pat", text: "a-pat-word", isTalked: true });
    await f.as.alex.mutation(own.bringBack, { meeting: id, item: "a-pat" });
    expect((await rowsOf(f, "agendaItems")).at(-1)).toMatchObject({ key: "a-pat", text: "a-pat-word", addedBy: f.ids.pat, shownTo: "parents", status: "open", version: 1 });
    // So does a Meeting that goes, with what it was about.
    await next(f);
    await next(f);
    await write(f, id, IMPROVE, "line-key-1");
    await end(f);
    await f.as.pat.mutation(own.remove, { meeting: id, keepsItems: true });
    expect((await rowsOf(f, "agendaItems")).map(({ key, shownTo, status }) => [key, shownTo, status]).sort()).toEqual([["a-pat", "parents", "open"], ["b-sam", "parents", "open"], ["c-sam", "parents", "apart"], ["d-alex", "parents", "open"]]);
    expect(await rowsOf(f, "meetingItems")).toEqual([]);
    expect(await rowsOf(f, "meetingLines")).toEqual([]);
  });

  it("leaves what a Child wrote as it is, keeps no words of it, and shows it as it stands now", async () => {
    const f = await atHome();
    const rows = async () => (await rowsOf(f, "agendaItems")).filter(({ key }) => /sam/.test(key));
    const before = await rows();
    const meeting = await start(f);
    for (const key of ["b-sam", "c-sam"]) await write(f, meeting, key, `line-${key}`);
    expect(await rows()).toEqual(before);
    expect((await rowsOf(f, "meetingItems")).map(({ key, text, addedBy }) => [key, text, addedBy])).toEqual([["b-sam", "", undefined], ["c-sam", "", undefined]]);
    const items = async () => (await record(f, meeting)).items;
    expect(await items()).toEqual([
      { key: "b-sam", text: "b-sam-word", from: "Sam", isTalked: true, stays: true },
      { key: "c-sam", text: "c-sam-word", isTalked: true, stays: true },
    ]);
    // Sam changes it, gives it to everyone, and takes it off, and is told no more than ever.
    await f.as.sam.mutation(api.meetings.change, { key: "b-sam", version: 1, text: "better-word", shownTo: "parents" });
    expect((await items())[0]).toEqual({ key: "b-sam", text: "better-word", from: "Sam", isTalked: true, stays: true });
    await f.as.sam.mutation(api.meetings.change, { key: "b-sam", version: 2, text: "better-word", shownTo: "everyone" });
    // Nobody is told who wrote one for everyone (ADR-0019).
    expect((await items())[0]).toEqual({ key: "b-sam", text: "better-word", isTalked: true, stays: true });
    expect((await now(f)).items.find(({ key }) => key === "b-sam")).not.toHaveProperty("from");
    expect(await f.as.sam.mutation(api.meetings.takeOff, { key: "b-sam", version: 3 })).toMatchObject({ status: "applied" });
    expect((await items())[0]).toEqual({ key: "b-sam", text: "", isTalked: true, isGone: true });
    // What the Parents wrote under it is theirs, and stays.
    expect((await record(f, meeting)).lines.map(({ key }) => key)).toEqual(["line-b-sam", "line-c-sam"]);
  });

  // Were one of a Parent gone, the one that stays would be a Child's, and nobody is told that.
  it("treats all that was taken out of the Family Meeting alike, whoever wrote it", async () => {
    const f = await everybody();
    for (const who of ["alex", "sam"] as const) await putItem(f, `a-${who}`, { addedBy: f.ids[who], status: "apart" });
    const meeting = await start(f);
    for (const who of ["alex", "sam"]) await write(f, meeting, `a-${who}`, `line-${who}`);
    expect((await record(f, meeting, "pat")).items).toEqual(["alex", "sam"].map((who) => ({ key: `a-${who}`, text: `a-${who}-word`, isTalked: true, stays: true })));
    expect((await agenda(f, "pat")).first.map(({ key }) => key)).toEqual(["a-alex", "a-sam"]);
  });

  it("lets a question of a Child to a Parent wait, also when its words go from the record", async () => {
    const f = await atHome();
    await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids.sam }, area: "meetings", level: "suggest" });
    await f.as.sam.mutation(api.meetings.change, { key: "b-sam", version: 1, text: "other-word", shownTo: "parents" });
    const asks = async () => (await agenda(f, "sam")).asks;
    const before = await asks();
    expect(before).toHaveLength(1);
    const meeting = await start(f);
    await write(f, meeting, "b-sam", "line-key-1");
    await f.as.pat.mutation(own.keepNoWords, { meeting, item: "b-sam", tasks: [] });
    expect((await record(f, meeting)).items).toEqual([{ key: "b-sam", text: "", isWordless: true, isTalked: true }]);
    expect((await record(f, meeting)).lines).toEqual([]);
    await end(f);
    await f.as.pat.mutation(own.remove, { meeting, keepsItems: false });
    expect(await asks()).toEqual(before);
    expect((await agenda(f, "pat")).first.map(({ key }) => key)).toContain("b-sam");
  });

  it("is under way beside a Family Meeting, and neither has what is of the other one", async () => {
    const f = await atHome();
    await putItem(f, "e-robin-all", { addedBy: f.ids.robin, shownTo: "everyone" });
    await f.as.robin.mutation(api.familyMeeting.start, {});
    const meeting = await start(f);
    await write(f, meeting, IMPROVE, "line-key-1");
    const family = (await f.as.robin.query(api.familyMeeting.now, {}))!;
    expect(family.items.map(({ key }) => key)).toEqual(["e-robin-all"]);
    expect(await f.as.pat.query(api.familyMeeting.now, {})).toEqual({ ...family, youLead: false });
    expect((await now(f)).items.map(({ key }) => key)).toEqual(["a-pat", "b-sam", "c-sam", "d-alex"]);
    expect(await refusal(f.as.pat.mutation(own.addLine, { meeting, place: "e-robin-all", key: "line-key-2", kind: "minute", text: "x" }))).toMatch(/not on the agenda|no such/i);
    await end(f);
    expect(await f.as.robin.query(api.familyMeeting.now, {})).toEqual(family);
    expect((await f.as.pat.query(api.familyMeeting.past, {})).meetings).toEqual([]);
    expect((await f.as.pat.query(own.past, {})).meetings.map(({ id }) => id)).toEqual([meeting]);
  });

  // In a Family Meeting it waits for two hours, because the phone of a Parent may lie there
  // for all to see.
  it("holds back no notice to the Parents about what a Child writes for them meanwhile", async () => {
    for (const [name, value] of [["VAPID_PUBLIC_KEY", "public-key"], ["VAPID_PRIVATE_KEY", "private-key"], ["VAPID_SUBJECT", "mailto:parents@example.org"]]) vi.stubEnv(name, value);
    const f = await atHome();
    await start(f);
    await f.as.sam.mutation(api.meetings.add, { text: "sam-word", shownTo: "parents" });
    const jobs = (await f.t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).filter(({ name }) => name.startsWith("pushNode"));
    expect(jobs.map(({ scheduledTime }) => scheduledTime - Date.now() < MINUTE)).toEqual([true]);
  });
});

describe("a Task that came of a Parents' Meeting", () => {
  async function agreed(over: { assigneeId?: string; dueDay?: number } = {}) {
    const f = await atHome();
    const meeting = await start(f);
    await write(f, meeting, IMPROVE, "line-key-1", "decision");
    const answer = await f.as.pat.mutation(own.makeTask, { meeting, line: "line-key-1", title: "Ask the teacher", ...over });
    return { f, meeting, task: (answer as { task: string }).task };
  }
  const asChild = async (f: Family) => JSON.stringify([await f.as.sam.query(api.tasks.list, { whose: "everyone", limit: 100 }), await f.as.sam.query(api.familyMeeting.lookBack, {})]);

  it("is for the Parents, and no Child can be given it", async () => {
    const { f, meeting, task } = await agreed({ dueDay: TODAY + 7 });
    expect(await rowsOf(f, "tasks")).toMatchObject([{ shownTo: "parents", ownerId: f.ids.pat, dueDay: TODAY + 7 }]);
    expect(await asChild(f)).not.toMatch(/teacher/);
    expect(await refusal(read(f, task, "sam"))).toBe(NO_SUCH_TASK);
    await write(f, meeting, IMPROVE, "line-key-2", "decision");
    const give = async (assigneeId: string) => await f.as.pat.mutation(own.makeTask, { meeting, line: "line-key-2", title: "Buy a gift", assigneeId });
    expect(await refusal(give(f.ids.sam))).not.toBe("no refusal");
    expect(await rowsOf(f, "tasks")).toHaveLength(1);
    expect(await give(f.ids.alex)).toMatchObject({ status: "applied" });
    // The Parents have no day of their own, so none is named, also not that of the Family.
    await f.as.pat.mutation(api.meetings.setDay, { weekday: 0, minutes: 17 * 60, timeZone: "UTC", version: 0 });
    expect(await f.as.alex.query(own.tasks, { meeting })).toEqual({ add: "allow", tasks: [{ id: task, line: "line-key-1", place: IMPROVE, title: "Ask the teacher", dueDay: TODAY + 7 }, { id: expect.any(String), line: "line-key-2", place: IMPROVE, title: "Buy a gift", who: "Alex" }], asked: [] });
  });

  it("is what the next one of the Parents begins with, and never one of the Family", async () => {
    const { f } = await agreed();
    await end(f);
    vi.advanceTimersByTime(7 * DAY);
    expect((await f.as.alex.query(own.lookBack, {}))!.tasks.map(({ title, stands }) => [title, stands])).toEqual([["Ask the teacher", "open"]]);
    for (const who of ["pat", "sam"] as const) expect(await f.as[who].query(api.familyMeeting.lookBack, {})).toBeNull();
    await f.as.pat.mutation(api.familyMeeting.start, {});
    expect((await f.as.sam.query(api.familyMeeting.now, {}))!.at).not.toBe("=back");
  });

  it("is not in the Meeting for the other Parent once it is Private", async () => {
    const { f, meeting, task } = await agreed();
    await change(f, "pat", task, { shownTo: "owner" });
    for (const who of ["pat", "alex"] as const) expect((await f.as[who].query(own.tasks, { meeting }))!.tasks).toEqual([]);
  });

  it("goes to everyone only when that Parent said that they know where it came from", async () => {
    const { f, meeting, task } = await agreed();
    const seen = async () => (await rowsOf(f, "tasks"))[0].shownTo;
    expect(await refusal(change(f, "pat", task, { shownTo: "everyone" }))).toBe(CAME_OF_PARENTS);
    expect(await refusal(change(f, "pat", task, { shownTo: "everyone", assigneeId: f.ids.sam }))).toBe(CAME_OF_PARENTS);
    expect(await refusal(change(f, "pat", task, { shownTo: "everyone", isTold: "yes" as never }))).toBe(CAME_OF_PARENTS);
    expect(await seen()).toBe("parents");
    // Nothing else needs it.
    await change(f, "pat", task, { title: "Ask the coach" });
    expect(await change(f, "pat", task, { title: "Ask the coach", shownTo: "everyone", assigneeId: f.ids.sam, isTold: true })).toEqual({ status: "applied" });
    expect(await seen()).toBe("everyone");
    // Sam sees the Task, and nothing of where it came from.
    const plain = await add(f, "pat", { title: "Ask the coach", assigneeId: f.ids.sam });
    expect(await read(f, task, "sam")).toEqual({ ...(await read(f, plain, "sam")), _id: task, version: 3, createdAt: expect.any(Number) });
    expect((await f.as.pat.query(own.tasks, { meeting }))!.tasks.map(({ who }) => who)).toEqual(["Sam"]);
    await change(f, "pat", task, { title: "Ask the coach twice" });
  });

  // Once everyone sees the Task, a Child asks for things about it, and the Meeting notes that
  // for the day on which its words go.
  it("that everyone sees by then goes with the words as any Task that somebody deletes, for a Child who asked about it", async () => {
    const f = await atHome();
    const meeting = await start(f);
    await write(f, meeting, "a-pat", "line-key-1");
    const { task } = (await f.as.pat.mutation(own.makeTask, { meeting, line: "line-key-1", title: "secret-title" })) as { task: string };
    await change(f, "pat", task, { shownTo: "everyone", isTold: true });
    expect(await f.as.robin.mutation(api.tasks.remove, { taskId: task, version: 2 })).toMatchObject({ status: "proposed" });
    const ask = (await f.as.pat.query(api.proposals.pending, {})).entries[0]._id;
    const ofRobin = async () => JSON.stringify([await f.as.robin.query(api.proposals.mine, {}), await f.as.robin.query(api.tasks.list, { whose: "everyone", limit: 100 })]);
    expect(await ofRobin()).toContain("secret-title");
    expect(await ofRobin()).not.toMatch(/meeting/i);
    await f.as.pat.mutation(api.proposals.decide, { proposalId: ask, approve: false });
    expect(await ofRobin()).not.toMatch(/meeting/i);
    await f.as.alex.mutation(own.keepNoWords, { meeting, item: "a-pat", tasks: [task], asks: [], keepsTasks: false });
    expect(await rowsOf(f, "tasks")).toEqual([]);
    expect(await ofRobin()).not.toMatch(/secret-title|meeting/i);
    expect(JSON.stringify(await f.as.pat.query(api.activity.recent, {}))).not.toMatch(/secret-title|Parents' Meeting/);
  });

  it("is asked about too as the next one of a Task that repeats, and in a Project that is shown anew", async () => {
    const { f, task } = await agreed({ dueDay: TODAY });
    await change(f, "pat", task, { repeats: { every: "week", from: "due", timeZone: "UTC" } as never });
    await f.as.pat.mutation(api.tasks.tick, { taskId: task, done: true });
    const again = (await rowsOf(f, "tasks")).find(({ status }) => status === "open")!._id;
    expect(again).not.toBe(task);
    expect(await refusal(change(f, "pat", again, { shownTo: "everyone" }))).toBe(CAME_OF_PARENTS);
    const project = await putProject(f, "winter", { ownerId: f.ids.pat, shownTo: "parents" });
    await change(f, "pat", again, { projectId: project, shownTo: "parents" });
    const { words } = await f.as.pat.query(api.projects.project, { projectId: project, doneLimit: 2000 });
    const show = async (isTold?: boolean) => await f.as.pat.mutation(api.projects.change, { projectId: project, version: 1, name: "Winter", color: "teal", sections: [{ id: "buy", name: "Buy" }], shownTo: "everyone", ...(await toldOf(f, project)), ...(isTold && { isTold, words }) } as never);
    expect(await refusal(show())).toBe(CAME_OF_PARENTS);
    expect((await rowsOf(f, "projects"))[0].shownTo).toBe("parents");
    expect(await show(true)).toEqual({ status: "applied" });
  });

  it("is asked about also when it was Private meanwhile, however many of a full Meeting were so", async () => {
    const { f, meeting, task } = await agreed();
    const more = async (nth: number) => {
      await write(f, meeting, IMPROVE, `line-many-${nth}`);
      const made = await f.as.pat.mutation(own.makeTask, { meeting, line: `line-many-${nth}`, title: `T${nth}` });
      return (made as { task: string }).task;
    };
    const hidden = [task as string];
    for (let nth = 1; nth < MAX_ACTION_ITEMS; nth++) hidden.push(await more(nth));
    for (const one of hidden.slice(0, MAX_GONE + 2)) await change(f, "pat", one, { shownTo: "owner" });
    await more(MAX_ACTION_ITEMS);
    expect(await refusal(change(f, "pat", task, { shownTo: "everyone" }))).toBe(CAME_OF_PARENTS);
  });

  // Whatever takes the link to the Meeting away, the words are the same.
  it("is asked about also when whoever had to do it left the Family", async () => {
    const f = await atHome();
    const { alex, pat } = f.ids;
    const meeting = await start(f);
    await write(f, meeting, IMPROVE, "line-key-1");
    const { task } = (await f.as.alex.mutation(own.makeTask, { meeting, line: "line-key-1", title: "Ask the teacher", assigneeId: alex })) as { task: string };
    await f.as.pat.mutation(api.members.remove, { memberId: alex });
    expect(await rowsOf(f, "tasks")).toMatchObject([{ ownerId: pat, shownTo: "parents" }]);
    expect(await refusal(change(f, "pat", task, { shownTo: "everyone" }))).toBe(CAME_OF_PARENTS);
  });

  it("is asked about also when it was Private to one Parent while the other kept no words of the Meeting", async () => {
    const f = await atHome();
    const meeting = await start(f);
    await write(f, meeting, "a-pat", "line-key-1");
    const { task } = (await f.as.pat.mutation(own.makeTask, { meeting, line: "line-key-1", title: "Ask the teacher" })) as { task: string };
    await change(f, "pat", task, { shownTo: "owner" });
    expect(await f.as.alex.mutation(own.keepNoWords, { meeting, item: "a-pat", tasks: [], asks: [], keepsTasks: false })).toEqual({ status: "applied" });
    expect(await rowsOf(f, "meetingTasks")).toEqual([]);
    expect(await refusal(change(f, "pat", task, { shownTo: "everyone" }))).toBe(CAME_OF_PARENTS);
  });

  it("is asked about also when the Meeting is deleted", async () => {
    const { f, meeting, task } = await agreed();
    await end(f);
    await f.as.alex.mutation(own.remove, { meeting, keepsItems: false });
    expect(await rowsOf(f, "meetings")).toEqual([]);
    expect(await refusal(change(f, "pat", task, { shownTo: "everyone" }))).toBe(CAME_OF_PARENTS);
  });

  it("is asked about as each one of a Task that repeats, done or open, also once the repeat has ended", async () => {
    const { f, task } = await agreed({ dueDay: TODAY });
    await change(f, "pat", task, { repeats: { every: "week", from: "due", timeZone: "UTC" } as never });
    const open = async () => (await rowsOf(f, "tasks")).find(({ status }) => status === "open")!._id;
    for (let i = 0; i < 3; i++) await f.as.pat.mutation(api.tasks.tick, { taskId: await open(), done: true });
    const all = (await rowsOf(f, "tasks")).map(({ _id }) => _id);
    expect(all).toHaveLength(4);
    for (const one of all) expect(await refusal(change(f, "pat", one, { shownTo: "everyone" }))).toBe(CAME_OF_PARENTS);
    await change(f, "pat", await open(), { repeats: null });
    for (const one of all) expect(await refusal(change(f, "pat", one, { shownTo: "everyone" }))).toBe(CAME_OF_PARENTS);
  });

  // The Task of a Parent and nothing else: no row is left of one that is gone, and none is made
  // of one that everyone could read from the first.
  it("is noted as long as it is there, and one of the Family Meeting never", async () => {
    const { f, task } = await agreed({ dueDay: TODAY });
    expect(await rowsOf(f, "tasksOfParents")).toMatchObject([{ taskId: task }]);
    await change(f, "pat", task, { repeats: { every: "week", from: "due", timeZone: "UTC" } as never });
    await f.as.pat.mutation(api.tasks.tick, { taskId: task, done: true });
    expect(await rowsOf(f, "tasksOfParents")).toHaveLength(2);
    // The next one goes with the tick.
    await f.as.pat.mutation(api.tasks.tick, { taskId: task, done: false });
    expect(await rowsOf(f, "tasksOfParents")).toMatchObject([{ taskId: task }]);
    await f.as.pat.mutation(api.familyMeeting.start, {});
    const { id } = (await f.as.pat.query(api.familyMeeting.now, {}))!;
    await f.as.pat.mutation(api.familyMeeting.addLine, { meeting: id, place: IMPROVE, key: "line-key-9", kind: "minute", text: "x" });
    await f.as.pat.mutation(api.familyMeeting.makeTask, { meeting: id, line: "line-key-9", title: "x", dueDay: TODAY });
    expect(await rowsOf(f, "tasksOfParents")).toHaveLength(1);
    const { version } = (await rowsOf(f, "tasks")).find(({ _id }) => _id === task)!;
    await f.as.pat.mutation(api.tasks.remove, { taskId: task, version, andAllToCome: true });
    expect(await rowsOf(f, "tasksOfParents")).toEqual([]);
  });

  // A yes is to the words that were there: the other Parent may write more meanwhile.
  it("is shown with its Project only as it was when the Parent said that they read it", async () => {
    const { f, task } = await agreed();
    const project = await putProject(f, "winter", { ownerId: f.ids.pat, shownTo: "parents" });
    await change(f, "pat", task, { projectId: project, shownTo: "parents" });
    const wordsNow = async () => (await f.as.pat.query(api.projects.project, { projectId: project, doneLimit: 2000 })).words;
    const show = async (words: string | undefined) =>
      await f.as.pat.mutation(api.projects.change, { projectId: project, version: 1, name: "Winter", color: "teal", sections: [{ id: "buy", name: "Buy" }], shownTo: "everyone", ...(await toldOf(f, project)), isTold: true, ...(words && { words }) } as never);
    const before = await wordsNow();
    await change(f, "alex", task, { notes: "what the teacher said about Sam" });
    for (const words of [before, undefined]) expect(await refusal(show(words))).toBe(CAME_OF_PARENTS);
    expect((await rowsOf(f, "projects"))[0].shownTo).toBe("parents");
    expect(await show(await wordsNow())).toEqual({ status: "applied" });
    // Only who says who sees a Project is asked that.
    expect(await f.as.sam.query(api.projects.project, { projectId: project, doneLimit: 2000 })).not.toHaveProperty("words");
  });

  it("goes into a Project that everyone sees only with the same word", async () => {
    const { f, task } = await agreed();
    const project = await putProject(f, "winter", { ownerId: f.ids.pat, shownTo: "everyone" });
    expect(await refusal(change(f, "pat", task, { projectId: project, shownTo: "everyone" }))).toBe(CAME_OF_PARENTS);
    expect(await change(f, "pat", task, { projectId: project, shownTo: "everyone", isTold: true })).toEqual({ status: "applied" });
  });

  // A Child sees their own Project whoever else it is shown to.
  it.each(["owner", "parents", "everyone"] as const)("goes into a Project of a Child only with the same word, when that is shown to %s", async (shownTo) => {
    const { f, task } = await agreed();
    const project = await putProject(f, "of-sam", { ownerId: f.ids.sam, shownTo });
    expect(await refusal(change(f, "pat", task, { projectId: project, shownTo }))).toBe(CAME_OF_PARENTS);
    expect(await refusal(read(f, task, "sam"))).toBe(NO_SUCH_TASK);
    expect(await change(f, "pat", task, { projectId: project, shownTo, isTold: true })).toEqual({ status: "applied" });
    expect(await read(f, task, "sam")).toMatchObject({ title: "Ask the teacher" });
  });

  // The refusal is for a Parent: it names the Parents' Meeting.
  it("says nothing of where it came from to a Child who shows their Project with it to everyone", async () => {
    for (const level of ["act", "suggest"] as const) {
      const { f, task } = await agreed();
      await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids.sam }, area: "tasks", level });
      const project = await putProject(f, "of-sam", { ownerId: f.ids.sam, shownTo: "owner" });
      await change(f, "pat", task, { projectId: project, shownTo: "owner", isTold: true });
      const show = { projectId: project, version: 1, name: "Winter", color: "teal", sections: [], shownTo: "everyone", ...(await toldOf(f, project)) };
      expect(await f.as.sam.mutation(api.projects.change, show as never)).toMatchObject({ status: "proposed" });
      const [{ _id }] = (await f.as.pat.query(api.proposals.pending, {})).entries;
      await f.as.pat.mutation(api.proposals.decide, { proposalId: _id, approve: true });
      expect(await read(f, task, "robin")).toMatchObject({ title: "Ask the teacher" });
      expect(JSON.stringify(await f.as.sam.query(api.proposals.mine, {}))).not.toMatch(/Parents' Meeting/);
    }
  });

  // Convex stops a change after 4,096 questions to the database, and then nobody could show a
  // Project that is full to anybody.
  it("is looked for once in a Project with all that it can hold, also the done ones of a repeat", async () => {
    const { f } = await agreed();
    const [pat, project] = [f.ids.pat, await putProject(f, "winter", { ownerId: f.ids.pat, shownTo: "parents" })];
    await f.t.run(async (ctx) => {
      const row = { title: "x", ownerId: pat, projectId: project, hasNotes: false, subtasksTotal: 0, subtasksDone: 0, version: 1, sortAt: 0 };
      const done: Id<"tasks">[] = [];
      while (done.length < MAX_IN_PROJECT - MAX_OPEN_IN_PROJECT) done.push(await ctx.db.insert("tasks", { ...row, status: "done", doneAt: NOW }));
      for (let i = 0; i < MAX_OPEN_IN_PROJECT; i++) {
        const taskId = await ctx.db.insert("tasks", { ...row, status: "open", dueDay: TODAY });
        await ctx.db.insert("taskRepeats", { taskId, every: "day", from: "due", firstDay: TODAY, timeZone: "UTC", done: done.slice(i * 9, i * 9 + 9).map((taskId) => ({ taskId, doneAt: NOW })) });
      }
    });
    const asked = await f.t.run(async (ctx) => {
      const tasks = await ctx.db.query("tasks").withIndex("by_project_status_sort", (q) => q.eq("projectId", project)).collect();
      expect(tasks).toHaveLength(MAX_IN_PROJECT);
      const { db, count } = counted(ctx);
      const owned = { ownerId: pat, ownerRole: "parent" } as const;
      await requireToldOf({ ...ctx, db } as unknown as MutationCtx, { kind: "member", member: (await ctx.db.get("members", pat))! }, tasks, { ...owned, shownTo: "parents" }, { ...owned, shownTo: "everyone" });
      return count();
    });
    expect(asked).toBeGreaterThan(MAX_IN_PROJECT);
    expect(asked).toBeLessThan(2300);
  });

  it("needs no word more than any other one when it came of the Family Meeting, or of none", async () => {
    const f = await atHome();
    const plain = await add(f, "pat", { shownTo: "parents" });
    expect(await change(f, "pat", plain, { shownTo: "everyone" })).toEqual({ status: "applied" });
    await f.as.pat.mutation(api.familyMeeting.start, {});
    const { id } = (await f.as.pat.query(api.familyMeeting.now, {}))!;
    await f.as.pat.mutation(api.familyMeeting.addLine, { meeting: id, place: IMPROVE, key: "line-key-1", kind: "minute", text: "x" });
    const { task } = (await f.as.pat.mutation(api.familyMeeting.makeTask, { meeting: id, line: "line-key-1", title: "x" })) as { task: string };
    await change(f, "pat", task, { shownTo: "parents" });
    expect(await change(f, "pat", task, { shownTo: "everyone" })).toEqual({ status: "applied" });
  });
});

describe("the Parents themselves", () => {
  it("have no Access that one could turn Off", async () => {
    const f = await atHome();
    expect(await refusal(f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids.alex }, area: "meetings", level: "off" }))).not.toBe("no refusal");
    // Nor does a row that is there from before they were a Parent.
    await f.t.run(async (ctx) => await ctx.db.insert("access", { subjectKind: "member", memberId: f.ids.alex, area: "meetings", level: "see" }));
    await start(f, "alex");
    expect(await now(f, "alex")).toMatchObject({ youLead: true, mayWrite: true });
  });

  it("read the Meetings that were before they were a Parent", async () => {
    const f = await atHome();
    const meeting = await start(f);
    await write(f, meeting, IMPROVE, "line-key-1");
    await end(f);
    expect(await refusal(f.as.robin.query(own.past, {}))).toBe(NO_SUCH_MEETING);
    await f.t.run(async (ctx) => await ctx.db.patch("members", f.ids.robin, { role: "parent" }));
    expect((await f.as.robin.query(own.past, {})).meetings.map(({ id }) => id)).toEqual([meeting]);
    expect((await record(f, meeting, "robin")).lines.map(({ text }) => text)).toEqual(["line-key-1-word"]);
    // And whoever is no Parent any more reads none.
    await f.t.run(async (ctx) => await ctx.db.patch("members", f.ids.robin, { role: "child" }));
    expect(await refusal(record(f, meeting, "robin"))).toBe(NO_SUCH_MEETING);
  });

  it("can be one alone", async () => {
    const f = await atHome();
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.alex });
    const meeting = await start(f);
    await next(f);
    await write(f, meeting, IMPROVE, "line-key-1");
    expect(await end(f)).toEqual({ status: "applied" });
    expect((await f.as.pat.query(own.past, {})).meetings).toHaveLength(1);
  });

  it("go on without one who leads and leaves the Family, and no name of theirs stays", async () => {
    const f = await atHome();
    const meeting = await start(f, "alex");
    await write(f, meeting, "d-alex", "line-key-1", "decision", "alex");
    await f.as.alex.mutation(own.makeTask, { meeting, line: "line-key-1", title: "Ask the teacher", assigneeId: f.ids.alex });
    // The Family Meeting has a leader of its own then.
    await f.as.sam.mutation(api.familyMeeting.start, {});
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.alex });
    expect(await now(f)).not.toHaveProperty("leader");
    expect(await f.as.sam.query(api.familyMeeting.now, {})).toMatchObject({ leader: "Sam" });
    expect(JSON.stringify([await now(f), await record(f, meeting, "pat"), await f.as.pat.query(own.tasks, { meeting })])).not.toMatch(/Alex/);
    expect((await rowsOf(f, "meetings")).filter(({ leaderId }) => leaderId === f.ids.alex)).toEqual([]);
    expect([...(await rowsOf(f, "meetingItems")), ...(await rowsOf(f, "meetingLines"))].filter(({ addedBy }) => addedBy === f.ids.alex)).toEqual([]);
    expect(await f.as.pat.mutation(own.lead, { meeting })).toEqual({ status: "applied" });
  });

  it("have what they wrote about a Child who leaves, without that Child's words", async () => {
    const f = await atHome();
    const meeting = await start(f);
    await write(f, meeting, "b-sam", "line-key-1");
    await end(f);
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    const { items, lines } = await record(f, meeting);
    expect(items).toHaveLength(1);
    expect(JSON.stringify(items)).not.toMatch(/Sam/);
    expect(lines.map(({ text }) => text)).toEqual(["line-key-1-word"]);
  });
});

// Convex stops a change after 4,096 questions to the database, and then no Meeting would start.
describe("a Meeting that starts with all that it can have", () => {
  it.each(["family", "parents"] as const)("asks the database less often than Convex allows: %s", async (kind) => {
    const f = await everybody();
    const shownTo = kind === "parents" ? "parents" : "everyone";
    const projectId = await putProject(f, "all", { ownerId: f.ids.alex, shownTo });
    await f.t.run(async (ctx) => {
      const writers = [f.ids.sam];
      while (writers.length < 45) writers.push(await ctx.db.insert("members", { name: `Kim ${writers.length}`, email: `kim${writers.length}@example.org`, role: "child" }));
      for (const [i, addedBy] of writers.flatMap((id) => Array.from({ length: 30 }, () => id)).entries()) await ctx.db.insert("agendaItems", { key: `item-${i}`, text: "x", shownTo, status: "open", version: 1, addedBy });
      for (let held = 1; held <= 5; held++) {
        const startedAt = NOW - held * 60 * MINUTE;
        const meetingId = await ctx.db.insert("meetings", { kind, startedAt, lastChangeAt: startedAt, endedAt: startedAt + MINUTE, current: END, step: 1 });
        for (let i = 0; i < 50; i++) {
          const taskId = await ctx.db.insert("tasks", { title: "x", ownerId: f.ids.pat, assigneeId: f.ids.alex, projectId, status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, version: 1, sortAt: 0 });
          await ctx.db.insert("meetingTasks", { meetingId, line: `line-${i}`, place: IMPROVE, taskId });
        }
      }
    });
    const asked = await f.t.run(async (ctx) => {
      const { db, count } = counted(ctx);
      await startMeeting({ ...ctx, db } as unknown as MutationCtx, { kind: "member", member: (await ctx.db.get("members", f.ids.pat))! }, {}, kind);
      return count();
    });
    expect((await rowsOf(f, "meetings")).at(-1)).toMatchObject({ kind, current: "=back" });
    expect(asked).toBeGreaterThan(1000);
    // One question more for each of the 250 Tasks, or each of the 1,350 Items, is too much.
    expect(asked).toBeLessThan(1400);
  });
});

// A function that names no kind gets the Family Meeting: this is what the code from before
// the Parents' Meeting asks, and what a page of it would show (the revert).
describe("the code that knows of no other kind", () => {
  it("finds no Parents' Meeting, newest or by its ID", async () => {
    const f = await atHome();
    const meeting = await start(f);
    await write(f, meeting, IMPROVE, "line-key-1");
    const caller = async (ctx: QueryCtx): Promise<Caller> => ({ kind: "member", member: (await ctx.db.get("members", f.ids.pat))! });
    await f.t.run(async (ctx) => {
      expect(await readNow(ctx, await caller(ctx))).toBeNull();
      expect(await readLast(ctx, await caller(ctx))).toEqual({ mayStart: true });
      expect((await readPast(ctx, await caller(ctx))).meetings).toEqual([]);
      expect(await refusal(readRecord(ctx, await caller(ctx), { meeting }))).toBe(NO_SUCH_MEETING);
    });
    expect((await rowsOf(f, "meetings")).map(({ kind, current }) => [kind, current !== END])).toEqual([["parents", true]]);
  });
});
