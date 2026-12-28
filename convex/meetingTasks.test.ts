// The Action Items of a Family Meeting: a line that becomes a Task by the rules of Tasks,
// what the Meeting says of it from then on, and what the next one begins with. Who may call
// what, and that no answer holds a name too many, is in familyMeeting.test.ts. All Members
// and all that is said here is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { END_IT_FIRST, NO_SUCH_LINE, ONLY_A_PARENT_AFTER, type MakeTask } from "./lib/familyMeeting";
import { END, IMPROVE, LATE_LINE_MS, LOOK_BACK, MAX_ACTION_ITEMS } from "./lib/familyMeetingRules";
import { NO_SUCH_TASK } from "./lib/taskAccess";
import { MAX_OPEN_TASKS, MAX_TASK_TITLE } from "./lib/taskRules";
import { TOUCHED } from "./lib/tasks";
import { add, approve, change, everybody, NOW, PEOPLE, put, putProject, read, refusal, setAccess, TODAY, waiting, lines as activity, type Family, type Person } from "./test.tasks";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WEEK = 7 * 24 * HOUR;

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type Held = Family & { meeting: Id<"meetings"> };
const LINE = "line-key-1";

// Pat leads a Meeting. Sam wrote one line in it, and Robin another one.
async function held(): Promise<Held> {
  const f = await everybody();
  await f.t.run(async (ctx) => await ctx.db.insert("agendaItems", { key: "a-item", text: "a-item-word", shownTo: "everyone", status: "open", version: 1, addedBy: f.ids.sam }));
  await f.as.pat.mutation(api.familyMeeting.start, {});
  const meeting = (await f.as.pat.query(api.familyMeeting.now, {}))!.id as Id<"meetings">;
  const h = { ...f, meeting };
  await write(h, LINE, "sam");
  await write(h, "line-key-2", "robin");
  return h;
}
const write = async (h: Held, key: string, who: Person = "pat", place = "a-item") => await h.as[who].mutation(api.familyMeeting.addLine, { meeting: h.meeting, place, key, kind: "minute", text: `${key}-word` });
const make = async (h: Held, who: Person = "pat", over: Partial<MakeTask> = {}) => await h.as[who].mutation(api.familyMeeting.makeTask, { meeting: h.meeting, line: LINE, title: "Call the dentist", ...over });
const made = async (h: Held, who: Person = "pat", over: Partial<MakeTask> = {}): Promise<string> => {
  const answer = await make(h, who, over);
  expect(answer).toEqual({ status: "applied", task: expect.any(String) });
  return (answer as { task: string }).task;
};
const agreed = async (h: Held, who: Person = "robin", meeting: string = h.meeting) => await h.as[who].query(api.familyMeeting.tasks, { meeting });
const titles = async (h: Held, who: Person = "robin") => (await agreed(h, who))!.tasks.map(({ title }) => title);
const lookBack = async (h: Family, who: Person = "robin") => await h.as[who].query(api.familyMeeting.lookBack, {});
const end = async (h: Held) => await h.as.pat.mutation(api.familyMeeting.end, { meeting: h.meeting });
const takeBack = async (h: Held, task: string, who: Person = "pat") => await h.as[who].mutation(api.familyMeeting.takeBackTask, { meeting: h.meeting, task });
const tick = async (h: Family, taskId: string, who: Person = "pat", done = true) => await h.as[who].mutation(api.tasks.tick, { taskId, done });
const rows = async <T extends "tasks" | "meetingTasks" | "meetings" | "taskReminders" | "taskRepeats">({ t }: Pick<Family, "t">, table: T) => await t.run(async (ctx) => (await ctx.db.query(table).collect()) as Doc<T>[]);
const start = async (h: Family, who: Person = "pat") => {
  await h.as[who].mutation(api.familyMeeting.start, {});
  return (await h.as[who].query(api.familyMeeting.now, {}))!;
};

describe("a line that becomes a Task", () => {
  it("is the Task that the list of Tasks would have made: everyone sees it, it is for that Member and due that day", async () => {
    // Somebody whose phone gets notices, so that one is asked for.
    vi.stubEnv("VAPID_PUBLIC_KEY", "a").stubEnv("VAPID_PRIVATE_KEY", "b").stubEnv("VAPID_SUBJECT", "mailto:x@example.org");
    const [h, other] = [await held(), await held()];
    const fields = (f: Family) => ({ title: "Call the dentist", assigneeId: f.ids.robin, dueDay: TODAY + 6 });
    for (const f of [h, other]) await f.t.run(async (ctx) => await ctx.db.insert("pushSubscriptions", { memberId: f.ids.robin, endpoint: "https://push.example.org/1", p256dh: "k", auth: "a" } as never));
    await made(h, "pat", fields(h));
    await add(other, "pat", fields(other));
    const bare = async (f: Family) => (await rows(f, "tasks")).map(({ _id, _creationTime, ...row }) => row);
    expect(await bare(h)).toEqual(await bare(other));
    expect(await bare(h)).toMatchObject([{ title: "Call the dentist", shownTo: "everyone", assigneeId: h.ids.robin, ownerId: h.ids.pat, dueDay: TODAY + 6, version: 1 }]);
    expect(await activity(h)).toEqual(await activity(other));
    expect(await activity(h)).toEqual(["Pat gave Robin the Task Call the dentist"]);
    // One notice, that of Tasks.
    const told = async (f: Family) => (await rows(f, "taskReminders")).map(({ given }) => given?.taskIds.length);
    expect(await told(h)).toEqual([1]);
    expect(await told(other)).toEqual([1]);
  });

  it("is in the Meeting for everyone, with whom it is for, and the Task says nothing of the Meeting or of who wrote the line", async () => {
    const h = await held();
    const id = await made(h, "pat", { assigneeId: h.ids.robin, dueDay: TODAY + 6 });
    for (const who of PEOPLE) expect([who, await agreed(h, who)]).toEqual([who, { add: "allow", asked: [], tasks: [{ id, line: LINE, title: "Call the dentist", who: "Robin", dueDay: TODAY + 6 }] }]);
    const task = await read(h, id, "robin");
    expect(task.owner?.name).toBe("Pat");
    expect(JSON.stringify([task, await rows(h, "tasks")])).not.toMatch(/meeting|line-key|a-item/i);
    expect(JSON.stringify(task)).not.toMatch(/Sam/);
  });

  it("takes nothing but the title, the person and the day from who asks", async () => {
    const h = await held();
    const id = await made(h, "pat", { shownTo: "owner", notes: "x", projectId: "y", repeats: { every: "day" } } as never);
    expect(await read(h, id)).toMatchObject({ shownTo: "everyone", hasNotes: false });
    expect((await rows(h, "tasks"))[0].projectId).toBeUndefined();
    expect(await rows(h, "taskRepeats")).toEqual([]);
  });

  it("of a Child for themself or for Anyone is there at once", async () => {
    const h = await held();
    await made(h, "sam", { assigneeId: h.ids.sam });
    await made(h, "robin", { line: "line-key-2" });
    expect((await agreed(h))!.tasks.map(({ who }) => who)).toEqual(["Sam", undefined]);
  });

  it("of a Child for somebody else waits for a Parent, and the others read only that a Parent is asked", async () => {
    const h = await held();
    expect(await make(h, "sam", { assigneeId: h.ids.robin })).toEqual({ status: "proposed" });
    expect(await rows(h, "tasks")).toEqual([]);
    for (const who of PEOPLE) expect(await agreed(h, who)).toEqual({ add: "allow", tasks: [], asked: [LINE] });
    // Nobody makes a second one meanwhile.
    expect(await make(h, "pat")).toEqual({ status: "already" });
    expect((await waiting(h)).map(({ summary }) => summary)).toEqual(["Add the Task Call the dentist (for Robin)"]);
    await approve(h);
    expect(await agreed(h)).toMatchObject({ asked: [], tasks: [{ line: LINE, title: "Call the dentist", who: "Robin" }] });
    expect(await rows(h, "meetingTasks")).toEqual([expect.not.objectContaining({ proposalId: expect.anything() })]);
  });

  it("that a Parent says no to can become one again", async () => {
    const h = await held();
    await make(h, "sam", { assigneeId: h.ids.robin });
    await approve(h, false);
    expect(await agreed(h)).toEqual({ add: "allow", tasks: [], asked: [] });
    await made(h);
  });

  it("is a Task also when a Parent says yes after the Meeting is deleted, or came from no Meeting", async () => {
    const h = await held();
    await make(h, "sam", { assigneeId: h.ids.robin });
    await end(h);
    await h.as.pat.mutation(api.familyMeeting.remove, { meeting: h.meeting, keepsItems: false });
    await approve(h);
    await h.as.sam.mutation(api.tasks.add, { title: "Another", assigneeId: h.ids.robin, shownTo: "everyone", subtasks: [] });
    await approve(h);
    expect((await rows(h, "tasks")).map(({ title }) => title)).toEqual(["Call the dentist", "Another"]);
    expect(await rows(h, "meetingTasks")).toEqual([]);
  });

  it("keeps to the limits and refusals of Tasks, and nothing is left of what was refused", async () => {
    const h = await held();
    await setAccess(h, "robin", "off");
    await setAccess(h, "sam", "see");
    const no: [Person, Partial<MakeTask>, string | RegExp][] = [
      ["pat", { title: "" }, /title|Task/i],
      ["pat", { title: "x".repeat(MAX_TASK_TITLE + 1) }, new RegExp(`${MAX_TASK_TITLE}`)],
      ["pat", { assigneeId: h.ids.robin }, "Robin does not use Tasks: their Access is Off. Give it to someone else"],
      ["pat", { assigneeId: "nobody" }, "That Member is no longer in the Family"],
      ["pat", { dueDay: 0.5 }, "That is not a day"],
      ["pat", { line: "line-key-9" }, NO_SUCH_LINE],
      ["sam", {}, "Access to Tasks is See: no changes"],
      ["robin", {}, "No Access to Tasks"],
    ];
    for (const [who, over, why] of no) expect([over, await refusal(make(h, who, over))]).toEqual([over, typeof why === "string" ? why : expect.stringMatching(why)]);
    await h.t.run(async (ctx) => {
      for (let i = 0; i < MAX_OPEN_TASKS; i++) await ctx.db.insert("tasks", { title: "x", ownerId: h.ids.pat, shownTo: "owner", status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: 1, version: 1 });
    });
    expect(await refusal(make(h))).toMatch(`${MAX_OPEN_TASKS} open Tasks`);
    expect(await rows(h, "meetingTasks")).toEqual([]);
  });

  it("waits for a Parent when their Access to Tasks is Suggest", async () => {
    const h = await held();
    await setAccess(h, "sam", "suggest");
    expect((await agreed(h, "sam"))!.add).toBe("propose");
    expect(await make(h, "sam", { assigneeId: h.ids.sam })).toEqual({ status: "proposed" });
  });

  it("is one Task when two phones make it one, and the second hears that it is there", async () => {
    const h = await held();
    await made(h, "pat", { title: "First" });
    expect(await make(h, "robin", { title: "Second" })).toEqual({ status: "already" });
    expect((await rows(h, "tasks")).map(({ title }) => title)).toEqual(["First"]);
    // The same line of another Meeting is another one.
    expect(await titles(h)).toEqual(["First"]);
  });

  it("can be made for an hour after the end, for what waited for a connection, and later by a Parent alone", async () => {
    const h = await held();
    await end(h);
    const [{ endedAt }] = await rows(h, "meetings");
    vi.setSystemTime(endedAt! + LATE_LINE_MS - MINUTE);
    await made(h, "sam");
    vi.setSystemTime(endedAt! + LATE_LINE_MS);
    expect(await refusal(make(h, "sam", { line: "line-key-2" }))).toBe(ONLY_A_PARENT_AFTER);
    await made(h, "pat", { line: "line-key-2" });
  });

  it(`is one of at most ${MAX_ACTION_ITEMS} of a Meeting, and those that are gone or Private do not count`, async () => {
    const h = await held();
    const ids: string[] = [];
    for (let i = 0; i < MAX_ACTION_ITEMS; i++) {
      await write(h, `line-many-${i}`, "pat", IMPROVE);
      ids.push(await made(h, "pat", { line: `line-many-${i}`, title: `T${i}` }));
    }
    expect(await refusal(make(h))).toBe(`At most ${MAX_ACTION_ITEMS} Tasks come of one Meeting. Add this one under Tasks`);
    await change(h, "pat", ids[3], { shownTo: "owner" });
    await made(h, "robin");
    await h.as.pat.mutation(api.tasks.remove, { taskId: ids[4], version: 1 });
    await made(h, "robin", { line: "line-key-2" });
    expect(await titles(h)).toHaveLength(MAX_ACTION_ITEMS);
  });
});

describe("the Undo of it", () => {
  it("deletes the Task, and the line can become one again", async () => {
    const h = await held();
    const id = await made(h, "sam", { assigneeId: h.ids.sam });
    expect(await takeBack(h, id, "sam")).toEqual({ status: "applied" });
    expect(await rows(h, "tasks")).toEqual([]);
    expect(await titles(h)).toEqual([]);
    await made(h);
  });

  it("is only for whoever made it, and only for a Task of this Meeting", async () => {
    const h = await held();
    const id = await made(h, "sam");
    for (const who of ["pat", "robin"] as const) expect(await refusal(takeBack(h, id, who))).toBe(NO_SUCH_TASK);
    const elsewhere = await add(h, "sam", { title: "Mine" });
    for (const task of [elsewhere, h.ids.sam, "never"]) expect(await refusal(takeBack(h, task, "sam"))).toBe(NO_SUCH_TASK);
    expect(await rows(h, "tasks")).toHaveLength(2);
  });

  it("takes back nothing that somebody else did: a tick, a change, or a question about it", async () => {
    const did: Record<string, (h: Held, id: string) => Promise<unknown>> = {
      ticked: async (h, id) => await tick(h, id, "robin"),
      changed: async (h, id) => await change(h, "alex", id, { title: "Call the vet" }),
      hidden: async (h, id) => await change(h, "pat", id, { shownTo: "parents" }),
      asked: async (h, id) => await change(h, "robin", id, { title: "Call the vet" }),
    };
    for (const [what, doIt] of Object.entries(did)) {
      const h = await held();
      const id = await made(h);
      await doIt(h, id);
      expect([what, await refusal(takeBack(h, id))]).toEqual([what, TOUCHED]);
      expect([what, (await rows(h, "tasks")).length]).toEqual([what, 1]);
    }
  });
});

describe("what the Meeting says of a Task", () => {
  it("is what it is now, and nothing of one that is deleted or that not everyone sees", async () => {
    const h = await held();
    const id = await made(h, "pat", { assigneeId: h.ids.robin });
    await change(h, "pat", id, { title: "Call the vet", assigneeId: undefined, dueDay: TODAY });
    expect((await agreed(h))!.tasks).toEqual([{ id, line: LINE, title: "Call the vet", dueDay: TODAY }]);
    const none = { add: "allow", tasks: [], asked: [] };
    for (const shownTo of ["parents", "owner"] as const) {
      await change(h, "pat", id, { shownTo });
      // Pat sees the Task, and the phone on the table may be Pat's.
      for (const who of PEOPLE) expect([shownTo, who, await agreed(h, who)]).toEqual([shownTo, who, none]);
    }
    await change(h, "pat", id, { shownTo: "everyone" });
    expect(await titles(h)).toEqual(["Call the vet"]);
    const { version } = await read(h, id);
    await h.as.pat.mutation(api.tasks.remove, { taskId: id, version });
    for (const who of PEOPLE) expect(await agreed(h, who)).toEqual(none);
  });

  it("comes with the days of the Meeting, by the next of which one is usually done", async () => {
    const h = await held();
    await h.as.pat.mutation(api.meetings.setDay, { weekday: 0, minutes: 17 * 60, timeZone: "America/Chicago", version: 0 });
    for (const who of PEOPLE) expect((await agreed(h, who))!.days).toEqual({ weekday: 0, minutes: 17 * 60, timeZone: "America/Chicago", leftOut: [] });
  });

  it("follows whoever sees its Project", async () => {
    const h = await held();
    const id = await made(h);
    const project = async (shownTo: string) => await putProject(h, shownTo, { ownerId: h.ids.pat, shownTo });
    const into = async (projectId: string, shownTo: "everyone" | "parents") => await change(h, "pat", id, { projectId, shownTo });
    await into(await project("everyone"), "everyone");
    expect(await titles(h)).toEqual(["Call the dentist"]);
    await into(await project("parents"), "parents");
    for (const who of PEOPLE) expect(await titles(h, who)).toEqual([]);
  });

  it("lets a new one be made in the place of one that is Private, without a word of it", async () => {
    const h = await held();
    await change(h, "pat", await made(h), { shownTo: "owner" });
    await made(h, "robin", { title: "Again" });
    expect(await titles(h)).toEqual(["Again"]);
  });

  it("is nothing at all for whoever has no Access to Tasks", async () => {
    const h = await held();
    await made(h);
    await setAccess(h, "robin", "off");
    expect(await agreed(h, "robin")).toBeNull();
    await end(h);
    expect(await lookBack(h, "robin")).toBeNull();
    // It begins with them all the same: the others at the table see them.
    vi.setSystemTime(NOW + WEEK);
    expect((await start(h, "robin")).at).toBe(LOOK_BACK);
  });

  it("goes with a Member who leaves when it was theirs to do, and stays when they made it", async () => {
    const h = await held();
    await made(h, "pat", { assigneeId: h.ids.sam, title: "For Sam" });
    await made(h, "sam", { line: "line-key-2", title: "By Sam" });
    await end(h);
    await h.as.pat.mutation(api.members.remove, { memberId: h.ids.sam });
    expect(await titles(h)).toEqual(["By Sam"]);
    expect((await lookBack(h))!.tasks.map(({ title }) => title)).toEqual(["By Sam"]);
    // The Task itself is Anyone's now, as each one that they had.
    expect((await rows(h, "tasks")).map(({ title, assigneeId, ownerId }) => [title, assigneeId, ownerId])).toEqual([["For Sam", undefined, h.ids.pat], ["By Sam", undefined, h.ids.pat]]);
  });

  it("stays when the Family keeps no words of what it came of, and nothing says any more what that was", async () => {
    const h = await held();
    await made(h);
    await make(h, "sam", { line: "line-key-2", assigneeId: h.ids.robin });
    await h.as.pat.mutation(api.familyMeeting.keepNoWords, { meeting: h.meeting, item: "a-item" });
    expect(await titles(h)).toEqual(["Call the dentist"]);
    expect(await h.as.robin.query(api.familyMeeting.lines, { meeting: h.meeting, place: "a-item" })).toEqual([]);
    expect(JSON.stringify(await rows(h, "meetingTasks"))).not.toMatch(/a-item|word/);
    expect((await waiting(h))).toHaveLength(1);
  });

  it("stays when its line is deleted, and when the Meeting is deleted the Task alone stays", async () => {
    const h = await held();
    const id = await made(h);
    await h.as.pat.mutation(api.familyMeeting.deleteLine, { meeting: h.meeting, key: LINE, version: 1 });
    expect(await titles(h)).toEqual(["Call the dentist"]);
    expect(await refusal(h.as.pat.mutation(api.familyMeeting.remove, { meeting: h.meeting, keepsItems: true }))).toBe(END_IT_FIRST);
    await end(h);
    await h.as.pat.mutation(api.familyMeeting.remove, { meeting: h.meeting, keepsItems: true });
    expect(await rows(h, "meetingTasks")).toEqual([]);
    expect((await read(h, id, "robin")).title).toBe("Call the dentist");
    expect(await lookBack(h)).toBeNull();
  });
});

describe("what the next Meeting begins with", () => {
  it("is each Task of the last one, in the order in which it was said, with how it stands and not whose it is", async () => {
    const h = await held();
    for (const i of [3, 4, 5]) await write(h, `line-key-${i}`);
    const ids = [
      await made(h, "pat", { assigneeId: h.ids.sam, title: "Late", dueDay: TODAY + 2 }),
      await made(h, "pat", { line: "line-key-2", assigneeId: h.ids.robin, title: "Done", dueDay: TODAY + 1 }),
      await made(h, "pat", { line: "line-key-3", title: "Open" }),
      await made(h, "pat", { line: "line-key-4", assigneeId: h.ids.sam, title: "Chore" }),
    ];
    // While it is under way the page of the agenda says nothing of it.
    expect(await lookBack(h)).toBeNull();
    await end(h);
    await tick(h, ids[1], "robin");
    await h.as.pat.mutation(api.tasks.makeChore, { taskId: ids[3], version: 1, shownTo: "everyone", title: "Bins", points: 5, timeZone: "UTC" });
    vi.setSystemTime(NOW + WEEK);
    const [{ startedAt }] = await rows(h, "meetings");
    const expected = {
      startedAt,
      tasks: [
        { id: ids[0], title: "Late", stands: "open", dueDay: TODAY + 2 },
        { id: ids[1], title: "Done", stands: "done" },
        { id: ids[2], title: "Open", stands: "open" },
        { id: ids[3], title: "Chore", stands: "chore" },
      ],
    };
    for (const who of PEOPLE) expect([who, await lookBack(h, who)]).toEqual([who, expected]);
    const now = await start(h);
    expect(now.at).toBe(LOOK_BACK);
    // And no less while that Meeting is under way.
    expect(await lookBack(h)).toEqual(expected);
  });

  it("never says in one answer whose a Task is and that it is not done", async () => {
    const h = await held();
    await made(h, "pat", { assigneeId: h.ids.sam, dueDay: TODAY - 1 });
    expect(JSON.stringify(await agreed(h))).not.toMatch(/stands|open|done|late/);
    await end(h);
    expect(JSON.stringify(await lookBack(h))).not.toMatch(/who|Sam|Pat/);
  });

  it("goes on with the first thing on the agenda, and lines and Tasks can come of it", async () => {
    const h = await held();
    await made(h);
    await end(h);
    vi.setSystemTime(NOW + WEEK);
    await h.t.run(async (ctx) => await ctx.db.insert("agendaItems", { key: "b-item", text: "b", shownTo: "everyone", status: "open", version: 1 }));
    const { id, step } = await start(h);
    const second = { ...h, meeting: id as Id<"meetings"> };
    await write(second, "line-back-1", "robin", LOOK_BACK);
    await made(second, "robin", { line: "line-back-1", title: "Ask again" });
    expect((await h.as.sam.query(api.familyMeeting.record, { meeting: id })).lines).toMatchObject([{ place: LOOK_BACK, text: "line-back-1-word" }]);
    await h.as.pat.mutation(api.familyMeeting.goOn, { meeting: id, step, isTalked: true });
    expect((await h.as.pat.query(api.familyMeeting.now, {}))!.at).toBe("b-item");
    // Back to it from anywhere.
    await h.as.pat.mutation(api.familyMeeting.goOn, { meeting: id, step: step + 1, isTalked: false, to: LOOK_BACK });
    expect((await h.as.pat.query(api.familyMeeting.now, {}))!.at).toBe(LOOK_BACK);
  });

  it("is the agenda itself when nothing came of the last one, or nothing is left that everyone sees", async () => {
    const h = await held();
    const id = await made(h);
    await end(h);
    await change(h, "pat", id, { shownTo: "parents" });
    vi.setSystemTime(NOW + WEEK);
    for (const who of PEOPLE) expect(await lookBack(h, who)).toBeNull();
    expect((await start(h)).at).toBe(IMPROVE);
  });

  it("is of the last Meeting alone, and one that somebody started and left is none", async () => {
    const h = await held();
    await made(h);
    await end(h);
    const [{ startedAt }] = await rows(h, "meetings");
    vi.setSystemTime(NOW + HOUR);
    await start(h, "sam");
    vi.setSystemTime(NOW + WEEK);
    // Nobody ended Sam's, and nothing is in it.
    expect((await lookBack(h))!.startedAt).toBe(startedAt);
    const second = await start(h);
    expect(second.at).toBe(LOOK_BACK);
    await write({ ...h, meeting: second.id as Id<"meetings"> }, "line-other-1", "pat", IMPROVE);
    await h.as.pat.mutation(api.familyMeeting.end, { meeting: second.id });
    expect(await lookBack(h)).toBeNull();
  });

  it("is kept when a Task is all that came of a Meeting, and nothing is kept when that is Private", async () => {
    for (const [shownTo, kept] of [["everyone", 1], ["owner", 0]] as const) {
      const f = await everybody();
      const { id } = await start(f);
      const h = { ...f, meeting: id as Id<"meetings"> };
      await write(h, LINE, "pat", IMPROVE);
      const task = await made(h);
      await h.as.pat.mutation(api.familyMeeting.deleteLine, { meeting: id, key: LINE, version: 1 });
      if (shownTo === "owner") await change(h, "pat", task, { shownTo });
      expect(await end(h)).toEqual({ status: kept ? "applied" : "nothing" });
      expect([(await rows(h, "meetings")).length, (await rows(h, "meetingTasks")).length, (await rows(h, "tasks")).length]).toEqual([kept, kept, 1]);
    }
  });

  it("says of one that repeats how that one stood", async () => {
    const h = await held();
    const id = await made(h, "pat", { dueDay: TODAY });
    await change(h, "pat", id, { repeats: { every: "week", from: "due", firstDay: TODAY, timeZone: "UTC" } as never });
    await end(h);
    await tick(h, id);
    expect((await lookBack(h))!.tasks).toEqual([{ id, title: "Call the dentist", stands: "done" }]);
  });
});

it("a Task that is in no Meeting is in none of the answers", async () => {
  const h = await held();
  await put(h, "other", { ownerId: h.ids.pat, shownTo: "everyone" });
  expect(await titles(h)).toEqual([]);
  expect((await h.as.pat.query(api.familyMeeting.now, {}))!.at).not.toBe(END);
});
