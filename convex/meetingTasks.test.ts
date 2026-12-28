// The Action Items of a Family Meeting: a line that becomes a Task by the rules of Tasks,
// what the Meeting says of it from then on, and what the next one begins with. Who may call
// what, and that no answer holds a name too many, is in familyMeeting.test.ts. All Members
// and all that is said here is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { CAME_SINCE, END_IT_FIRST, NO_SUCH_LINE, ONLY_A_PARENT_AFTER, ONLY_A_PARENT_FORGETS, type MakeTask } from "./lib/familyMeeting";
import { END, IMPROVE, LATE_LINE_MS, LOOK_BACK, MAX_ACTION_ITEMS, SILENT_MS } from "./lib/familyMeetingRules";
import { MAX_GONE } from "./lib/meetingTasks";
import { NO_SUCH_TASK } from "./lib/taskAccess";
import { MAX_OPEN_TASKS, MAX_TASK_TITLE } from "./lib/taskRules";
import { ASK_FIRST, TOUCHED } from "./lib/tasks";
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
// Every word that the backend has, in any table.
const all = async ({ t }: Family) => await t.run(async (ctx) => JSON.stringify(await Promise.all((["tasks", "taskDetails", "taskRepeats", "meetingTasks", "meetingLines", "meetingItems", "agendaItems", "proposals", "activity", "taskReminders", "chores"] as const).map(async (table) => await ctx.db.query(table).collect()))));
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
    for (const who of PEOPLE) expect([who, await agreed(h, who)]).toEqual([who, { add: "allow", asked: [], tasks: [{ id, line: LINE, place: "a-item", title: "Call the dentist", who: "Robin", dueDay: TODAY + 6 }] }]);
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
    for (const who of PEOPLE) expect(await agreed(h, who)).toEqual({ add: "allow", tasks: [], asked: [{ line: LINE, place: "a-item" }] });
    // Nobody makes a second one meanwhile.
    expect(await make(h, "pat")).toEqual({ status: "already" });
    expect((await waiting(h)).map(({ summary }) => summary)).toEqual(["Add the Task Call the dentist (for Robin)"]);
    await approve(h);
    expect(await agreed(h)).toMatchObject({ asked: [], tasks: [{ line: LINE, title: "Call the dentist", who: "Robin" }] });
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

  it("can be made for as long as the record of the Meeting says, to whoever that ends for", async () => {
    const h = await held();
    const until = async (who: Person) => (await h.as[who].query(api.familyMeeting.record, { meeting: h.meeting })).mayMakeUntil;
    // While it is under way whoever writes may, and a Parent always.
    for (const who of PEOPLE) expect([who, await until(who)]).toEqual([who, undefined]);
    await end(h);
    const { endedAt } = (await rows(h, "meetings"))[0];
    for (const who of PEOPLE) expect([who, await until(who)]).toEqual([who, ["sam", "robin"].includes(who) ? endedAt! + LATE_LINE_MS : undefined]);
    await h.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: h.ids.sam }, area: "meetings", level: "suggest" });
    expect(await until("sam")).toBeUndefined();
    vi.setSystemTime(endedAt! + LATE_LINE_MS);
    expect(await until("robin")).toBeUndefined();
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

  it("leaves its words where the Family can still delete them, also when others came in its place", async () => {
    const h = await held();
    const [gone, hidden] = [await made(h, "pat", { title: "Call the dentist", assigneeId: h.ids.sam }), await made(h, "pat", { line: "line-key-2", title: "Ask the dentist", assigneeId: h.ids.robin })];
    await write(h, "line-key-3", "sam");
    await make(h, "sam", { line: "line-key-3", assigneeId: h.ids.robin, title: "Pay the dentist" });
    await approve(h, false);
    for (let i = 0; i < MAX_ACTION_ITEMS - 2; i++) {
      await write(h, `line-many-${i}`, "pat", IMPROVE);
      await made(h, "pat", { line: `line-many-${i}`, title: `T${i}` });
    }
    await h.as.pat.mutation(api.tasks.remove, { taskId: gone, version: 1 });
    await change(h, "pat", hidden, { shownTo: "owner", title: "Private", assigneeId: undefined });
    for (const line of ["more-key-1", "more-key-2"]) {
      await write(h, line, "pat", IMPROVE);
      await made(h, "pat", { line, title: line });
    }
    expect(await titles(h)).toHaveLength(MAX_ACTION_ITEMS);
    for (const one of ["Call", "Ask", "Pay"]) expect(await all(h)).toContain(`${one} the dentist`);
    await h.as.pat.mutation(api.familyMeeting.keepNoWords, { meeting: h.meeting, item: "a-item", keepsTasks: true });
    expect(await all(h)).not.toMatch(/dentist/);
  });

  it(`is remembered when it is gone, but only the last ${MAX_GONE} of a full Meeting: the words of the others go`, async () => {
    const h = await held();
    const ids: string[] = [];
    for (let i = 0; i < MAX_ACTION_ITEMS; i++) {
      await write(h, `line-many-${i}`, "pat", IMPROVE);
      ids.push(await made(h, "pat", { line: `line-many-${i}`, title: `Title ${i}.`, assigneeId: h.ids.sam }));
    }
    for (const taskId of ids.slice(0, MAX_GONE + 2)) await h.as.pat.mutation(api.tasks.remove, { taskId, version: 1 });
    const areSaid = async () => (await all(h)).match(/Title [0-4]\./g)!.filter((one, i, them) => them.indexOf(one) === i).sort();
    expect(await areSaid()).toEqual(["Title 0.", "Title 1.", "Title 2.", "Title 3.", "Title 4."]);
    await made(h);
    expect(await rows(h, "meetingTasks")).toHaveLength(MAX_ACTION_ITEMS - 2 + 1);
    expect(await areSaid()).toEqual(["Title 2.", "Title 3.", "Title 4."]);
    expect(await titles(h)).toHaveLength(MAX_ACTION_ITEMS - (MAX_GONE + 2) + 1);
  });

  it("leaves whoever asked a Parent the answer when a full Meeting drops it, without a word of what it was about", async () => {
    const h = await held();
    // Sam asked for one, and Robin that another one is changed.
    await make(h, "sam", { assigneeId: h.ids.robin, notes: "x" } as never);
    await approve(h, false);
    const changed = await made(h, "pat", { line: "line-key-2", title: "Pay the dentist" });
    await change(h, "robin", changed, { title: "See the dentist", notes: "The dentist is kind" });
    await approve(h);
    await h.as.pat.mutation(api.tasks.remove, { taskId: changed, version: 2 });
    const mine = async (who: Person) => (await h.as[who].query(api.proposals.mine, {})).map(({ summary, status, decidedByName }) => [summary, status, decidedByName]);
    expect(await mine("sam")).toEqual([[expect.stringContaining("dentist"), "declined", "Pat"]]);
    expect(await mine("robin")).toEqual([[expect.stringContaining("dentist"), "approved", "Pat"]]);
    for (let i = 0; i < MAX_ACTION_ITEMS; i++) {
      await write(h, `line-many-${i}`, "pat", IMPROVE);
      const id = await made(h, "pat", { line: `line-many-${i}`, title: `Title ${i}.` });
      if (i < MAX_GONE) await h.as.pat.mutation(api.tasks.remove, { taskId: id, version: 1 });
    }
    expect(await all(h)).not.toMatch(/dentist/i);
    expect(await mine("sam")).toEqual([["Add a Task", "declined", "Pat"]]);
    expect(await mine("robin")).toEqual([["Change a Task", "approved", "Pat"]]);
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

  it("takes back nothing that was done and is open again: somebody wants it", async () => {
    const h = await held();
    const id = await made(h, "pat", { assigneeId: h.ids.robin });
    await tick(h, id, "robin");
    await tick(h, id, "robin", false);
    expect(await refusal(takeBack(h, id))).toBe(TOUCHED);
    expect(await titles(h)).toEqual(["Call the dentist"]);
  });

  it("says no, and asks nobody, once whoever made it may only suggest", async () => {
    const h = await held();
    const id = await made(h, "sam", { assigneeId: h.ids.sam });
    await setAccess(h, "sam", "suggest");
    expect(await refusal(takeBack(h, id, "sam"))).toBe(ASK_FIRST);
    expect(await waiting(h)).toEqual([]);
    expect(await titles(h)).toEqual(["Call the dentist"]);
  });
});

describe("what the Meeting says of a Task", () => {
  it("is what it is now, and nothing of one that is deleted or that not everyone sees", async () => {
    const h = await held();
    const id = await made(h, "pat", { assigneeId: h.ids.robin });
    await change(h, "pat", id, { title: "Call the vet", assigneeId: undefined, dueDay: TODAY });
    expect((await agreed(h))!.tasks).toEqual([{ id, line: LINE, place: "a-item", title: "Call the vet", dueDay: TODAY }]);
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

  it("is in the order in which the Family made them, whatever the keys of their lines are", async () => {
    const h = await held();
    await write(h, "line-key-3");
    for (const line of ["line-key-3", LINE, "line-key-2"]) await made(h, "pat", { line, title: line });
    expect(await titles(h)).toEqual(["line-key-3", LINE, "line-key-2"]);
  });

  it("is something that happens in the Meeting, which is not over then for hours to come", async () => {
    const h = await held();
    vi.setSystemTime(NOW + SILENT_MS - MINUTE);
    await made(h);
    vi.setSystemTime(NOW + 2 * SILENT_MS - 2 * MINUTE);
    expect((await h.as.robin.query(api.familyMeeting.now, {}))?.id).toBe(h.meeting);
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

  it("goes with them also when not everyone saw it just then, or so many others came after it", async () => {
    const h = await held();
    const hidden = await made(h, "pat", { assigneeId: h.ids.alex, title: "Hidden" });
    await made(h, "pat", { line: "line-key-2", assigneeId: h.ids.alex, title: "Long ago" });
    await change(h, "pat", hidden, { shownTo: "parents" });
    const other = await put(h, "other", { ownerId: h.ids.pat, shownTo: "everyone" });
    await h.t.run(async (ctx) => {
      const elsewhere = await ctx.db.insert("meetings", { kind: "family", startedAt: NOW - WEEK, lastChangeAt: NOW - WEEK, endedAt: NOW - WEEK, current: END, step: 1 });
      for (let i = 0; i < 4 * MAX_ACTION_ITEMS; i++) await ctx.db.insert("meetingTasks", { meetingId: elsewhere, line: `line-of-old-${i}`, place: IMPROVE, taskId: other });
    });
    await h.as.pat.mutation(api.members.remove, { memberId: h.ids.alex });
    await change(h, "pat", hidden, { shownTo: "everyone" });
    expect(await titles(h)).toEqual([]);
  });

  it("is nothing from the moment that they leave, also while their Tasks still wait to become Anyone's", async () => {
    const h = await held();
    const id = await made(h, "pat", { assigneeId: h.ids.sam });
    await h.t.run(async (ctx) => await ctx.db.delete("members", h.ids.sam));
    expect(await titles(h)).toEqual([]);
    expect(await lookBack(h)).toBeNull();
    expect(await rows(h, "tasks")).toMatchObject([{ _id: id, assigneeId: h.ids.sam }]);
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

describe("a Task of what the Family keeps no words of", () => {
  const keepNone = async (h: Held, tasks?: string[], who: Person = "pat", asks: string[] = []) => await h.as[who].mutation(api.familyMeeting.keepNoWords, { meeting: h.meeting, item: "a-item", ...(tasks && { tasks }), asks, keepsTasks: false });
  const decide = async (h: Held, key: string) => await h.as.pat.mutation(api.familyMeeting.addLine, { meeting: h.meeting, place: "a-item", key, kind: "decision", text: "Decided" });

  it("goes with the words, whoever made it and whatever somebody did with it since", async () => {
    const h = await held();
    const mine = await made(h, "pat", { assigneeId: h.ids.sam });
    const theirs = await made(h, "robin", { line: "line-key-2", title: "Hide the dentist's bill" });
    await change(h, "alex", mine, { title: "Call the dentist, now", notes: "The dentist said so" });
    await tick(h, theirs, "sam");
    expect(await all(h)).toMatch(/dentist/i);
    expect(await keepNone(h, [mine, theirs])).toEqual({ status: "applied" });
    expect(await rows(h, "tasks")).toEqual([]);
    expect(await rows(h, "meetingTasks")).toEqual([]);
    expect(await agreed(h)).toEqual({ add: "allow", tasks: [], asked: [] });
  });

  it("leaves its words in no table: not in the Activity, nor in what a Parent was or is asked for", async () => {
    const h = await held();
    await write(h, "line-key-3");
    await write(h, "line-key-4");
    const given = await made(h, "pat", { assigneeId: h.ids.sam });
    await make(h, "sam", { line: "line-key-2", assigneeId: h.ids.robin, title: "Tell Robin of the dentist" });
    await approve(h);
    await make(h, "sam", { line: "line-key-3", assigneeId: h.ids.robin, title: "Ask the dentist" });
    await approve(h, false);
    await make(h, "sam", { line: "line-key-4", assigneeId: h.ids.robin, title: "Pay the dentist" });
    // A question about one of them, which has its title too.
    await change(h, "robin", given, { title: "See the dentist" });
    const ids = (await agreed(h))!.tasks.map(({ id }) => id);
    expect(ids).toHaveLength(2);
    await keepNone(h, ids, "pat", ["line-key-4"]);
    expect(await all(h)).not.toMatch(/dentist|word"/i);
    expect(await waiting(h)).toEqual([]);
    expect(await activity(h)).toEqual(expect.arrayContaining(["Pat gave Sam a Task", "Pat deleted a Task of which the Family keeps no words"]));
  });

  it("leaves none of a question about it that a Parent decided, nor of a title that it had before", async () => {
    const h = await held();
    const id = await made(h, "pat", { assigneeId: h.ids.sam });
    await change(h, "robin", id, { title: "See the dentist", notes: "The dentist is kind" });
    await approve(h);
    await change(h, "pat", id, { title: "Go there", notes: undefined, assigneeId: h.ids.alex });
    // One that a Parent says no to, and one that nobody is left to say yes to.
    await change(h, "sam", id, { title: "No dentist" });
    await approve(h, false);
    await change(h, "sam", id, { title: "Another dentist" });
    await change(h, "pat", id, { shownTo: "parents" });
    await change(h, "pat", id, { shownTo: "everyone" });
    expect(await all(h)).toMatch(/dentist/i);
    await keepNone(h, [id]);
    expect(await all(h)).not.toMatch(/dentist|Go there/i);
    expect(await h.t.run(async (ctx) => await ctx.db.query("proposals").collect())).toEqual([]);
  });

  it("leaves none when somebody deleted it under Tasks before, or took it back", async () => {
    const h = await held();
    const id = await made(h, "pat", { assigneeId: h.ids.sam });
    await change(h, "robin", id, { notes: "Of the dentist" });
    await h.as.alex.mutation(api.tasks.remove, { taskId: id, version: 1 });
    await takeBack(h, await made(h, "pat", { line: "line-key-2", assigneeId: h.ids.sam, title: "A dentist" }));
    expect(await all(h)).toMatch(/dentist/i);
    await keepNone(h, []);
    expect(await all(h)).not.toMatch(/dentist/i);
    expect(await activity(h)).toEqual(expect.arrayContaining(["Alex deleted a Task", "Pat deleted a Task", "Pat gave Sam a Task"]));
  });

  it("leaves none however much the Activity says of everything else since the Meeting began", async () => {
    const h = await held();
    await h.t.run(async (ctx) => {
      for (let i = 0; i < 1001; i++) await ctx.db.insert("activity", { action: "member.added", summary: `Other ${i}` });
    });
    const id = await made(h, "pat", { assigneeId: h.ids.sam });
    await keepNone(h, [id]);
    expect(await all(h)).not.toMatch(/dentist/i);
  });

  it("changes nothing that the Activity says of another Task with the same title", async () => {
    const h = await held();
    await add(h, "pat", { title: "Call the dentist", assigneeId: h.ids.robin });
    const id = await made(h, "pat", { assigneeId: h.ids.sam });
    await keepNone(h, [id]);
    expect(await activity(h)).toEqual(expect.arrayContaining(["Pat gave Robin the Task Call the dentist", "Pat gave Sam a Task"]));
    expect((await rows(h, "tasks")).map(({ title }) => title)).toEqual(["Call the dentist"]);
  });

  // Each question to a Parent about it, and what the Activity says of that afterwards.
  it.each<[string, string, (h: Held, id: string) => Promise<unknown>]>([
    ["to change it", "Change a Task", async (h, id) => await change(h, "robin", id, { title: "The dentist, or a dentist", notes: "The dentist\nis kind" })],
    ["to delete it", "Delete a Task", async (h, id) => await h.as.robin.mutation(api.tasks.remove, { taskId: id, version: 2 })],
    ["to finish it", "Finish a Task", async (h, id) => await tick(h, id, "robin")],
    ["to finish a part of it", "Tick a part of a Task", async (h, id) => await h.as.robin.mutation(api.tasks.tick, { taskId: id, done: true, subtaskId: (await read(h, id)).subtasks[0].id })],
    ["to skip it", "Skip a Task this time", async (h, id) => await h.as.robin.mutation(api.tasks.skip, { taskId: id, version: 2 })],
    ["to open it again", "Open a Task again", async (h, id) => (await tick(h, id, "sam"), await tick(h, id, "robin", false))],
  ])("goes with the question %s", async (_, said, ask) => {
    const h = await held();
    const id = await made(h, "pat", { assigneeId: h.ids.sam, title: "Call (or see?) the dentist", dueDay: TODAY + 1 });
    await change(h, "pat", id, { subtasks: [{ title: "Find the dentist" }], ...(said.startsWith("Skip") && { repeats: { every: "week", from: "due", timeZone: "UTC" } as const }) });
    await ask(h, id);
    expect((await waiting(h)).map(({ summary }) => summary)).toEqual([expect.stringContaining("dentist")]);
    await keepNone(h, [id]);
    expect(await all(h)).not.toMatch(/dentist/i);
    expect((await activity(h)).join()).toContain(said);
  });

  it("takes no line of the Activity along that is about another Task", async () => {
    const h = await held();
    for (const title of ["Call the dentist again", "Call"]) await add(h, "pat", { title, assigneeId: h.ids.sam });
    const id = await made(h, "pat", { assigneeId: h.ids.sam, title: "Call the dentist" });
    await keepNone(h, [id]);
    expect(await activity(h)).toEqual(expect.arrayContaining(["Pat gave Sam the Task Call the dentist again", "Pat gave Sam the Task Call", "Pat gave Sam a Task"]));
  });

  // The question says so of each one, so that no answer says which one is not done.
  it("does not come again when it repeats and is still open, and the next one stays when it is done", async () => {
    for (const isDone of [false, true]) {
      const h = await held();
      const id = await made(h, "pat", { dueDay: TODAY + 1 });
      await change(h, "pat", id, { repeats: { every: "week", from: "due", timeZone: "UTC" } });
      expect(JSON.stringify(await agreed(h))).not.toMatch(/repeat|week|open/);
      if (isDone) await tick(h, id);
      await keepNone(h, [id]);
      const left = [await rows(h, "tasks"), await rows(h, "taskRepeats")];
      expect([isDone, ...left.map(({ length }) => length)]).toEqual([isDone, isDone ? 1 : 0, isDone ? 1 : 0]);
    }
  });

  it("goes also when its line was deleted before", async () => {
    const h = await held();
    const id = await made(h);
    await h.as.pat.mutation(api.familyMeeting.deleteLine, { meeting: h.meeting, key: LINE, version: 1 });
    await keepNone(h, [id]);
    expect(await rows(h, "tasks")).toEqual([]);
  });

  it("stays when it came of a Decision, as that does, and so do those of everything else", async () => {
    const h = await held();
    await decide(h, "line-key-3");
    await write(h, "line-key-4", "pat", IMPROVE);
    const gone = await made(h);
    await made(h, "pat", { line: "line-key-3", title: "Decided" });
    await made(h, "pat", { line: "line-key-4", title: "Elsewhere" });
    await keepNone(h, [gone]);
    expect(await titles(h)).toEqual(["Decided", "Elsewhere"]);
    expect((await rows(h, "tasks")).map(({ title }) => title)).toEqual(["Decided", "Elsewhere"]);
    // And one can still come of a Decision.
    await decide(h, "line-key-5");
    await made(h, "pat", { line: "line-key-5", title: "Another" });
  });

  describe("that a Parent keeps", () => {
    const keepIt = async (h: Held, tasks: string[]) => await h.as.pat.mutation(api.familyMeeting.keepNoWords, { meeting: h.meeting, item: "a-item", tasks, keepsTasks: true });

    it("stays as it is, in the Meeting and in what the next one begins with, and the words go", async () => {
      const h = await held();
      const id = await made(h, "pat", { assigneeId: h.ids.sam });
      const before = await rows(h, "tasks");
      expect(await keepIt(h, [id])).toEqual({ status: "applied" });
      expect(await rows(h, "tasks")).toEqual(before);
      expect(await activity(h)).toEqual(["Pat gave Sam the Task Call the dentist"]);
      expect((await agreed(h))!.tasks).toMatchObject([{ id, line: LINE, who: "Sam" }]);
      expect(await h.as.pat.query(api.familyMeeting.lines, { meeting: h.meeting, place: "a-item" })).toEqual([]);
      expect(await all(h)).not.toMatch(/-word/);
      await end(h);
      expect((await lookBack(h))!.tasks).toEqual([{ id, title: "Call the dentist", stands: "open" }]);
    });

    it("stays also when it is not one yet: a Parent can still say yes", async () => {
      const h = await held();
      await make(h, "sam", { assigneeId: h.ids.robin });
      await keepIt(h, []);
      expect((await agreed(h))!.asked).toEqual([{ line: LINE, place: "a-item" }]);
      await approve(h);
      expect(await titles(h)).toEqual(["Call the dentist"]);
    });

    it("leaves nothing of what a Parent said no to, which is no Task", async () => {
      const h = await held();
      const id = await made(h, "pat", { line: "line-key-2", title: "Kept" });
      await make(h, "sam", { assigneeId: h.ids.robin });
      await approve(h, false);
      await keepIt(h, [id]);
      expect(await all(h)).not.toMatch(/dentist/);
      expect(await titles(h)).toEqual(["Kept"]);
    });

    it("has to be named too: whoever presses knows what still says something of it", async () => {
      const h = await held();
      const id = await made(h);
      for (const named of [[], [id, "never"]]) expect(await refusal(keepIt(h, named))).toBe(CAME_SINCE);
      expect(await h.as.pat.query(api.familyMeeting.lines, { meeting: h.meeting, place: "a-item" })).toHaveLength(2);
      expect(await refusal(h.as.pat.mutation(api.familyMeeting.keepNoWords, { meeting: h.meeting, item: "a-item", tasks: [], keepsTasks: "yes" as never }))).toBe("Say whether its Tasks stay");
    });
  });

  it("goes only when whoever presses was told of it by its name: nothing goes when another one is there by now", async () => {
    const h = await held();
    const id = await made(h);
    const second = await made(h, "robin", { line: "line-key-2" });
    for (const named of [undefined, [], [id], [id, "never"], [id, second, "never"]]) expect([named, await refusal(keepNone(h, named))]).toEqual([named, CAME_SINCE]);
    // Neither does it go, or its question to a Parent, for a page that was told of no such thing.
    await write(h, "line-key-3");
    await make(h, "sam", { line: "line-key-3", assigneeId: h.ids.robin });
    for (const asks of [[], ["line-key-2"], ["line-key-3", "never"]]) expect([asks, await refusal(keepNone(h, [id, second], "pat", asks))]).toEqual([asks, CAME_SINCE]);
    const toldOfNone = { meeting: h.meeting, item: "a-item", tasks: [id, second], keepsTasks: false };
    expect(await refusal(h.as.pat.mutation(api.familyMeeting.keepNoWords, toldOfNone))).toBe(CAME_SINCE);
    expect(await waiting(h)).toHaveLength(1);
    await approve(h, false);
    expect(await titles(h)).toHaveLength(2);
    expect(await h.as.pat.query(api.familyMeeting.lines, { meeting: h.meeting, place: "a-item" })).toHaveLength(3);
    expect(await refusal(keepNone(h, "all" as never))).toMatch(/list/);
    await keepNone(h, [second, id]);
    expect(await titles(h)).toEqual([]);
  });

  it("stays, and its question to a Parent too, when whoever presses does not say that it goes", async () => {
    const h = await held();
    const id = await made(h);
    await make(h, "sam", { line: "line-key-2", assigneeId: h.ids.robin });
    await h.as.pat.mutation(api.familyMeeting.keepNoWords, { meeting: h.meeting, item: "a-item", tasks: [id] });
    expect(await titles(h)).toEqual(["Call the dentist"]);
    expect(await waiting(h)).toHaveLength(1);
  });

  it("stays when not everyone sees it any more, and nobody is told that there is one", async () => {
    const h = await held();
    const id = await made(h, "robin", { assigneeId: h.ids.robin });
    await change(h, "robin", id, { shownTo: "owner" });
    expect(await keepNone(h, [])).toEqual({ status: "applied" });
    expect(await rows(h, "tasks")).toHaveLength(1);
    expect(await read(h, id, "robin")).toMatchObject({ title: "Call the dentist" });
    // It is not of this Meeting any more either, also when everyone sees it again.
    await change(h, "robin", id, { shownTo: "everyone" });
    expect(await titles(h)).toEqual([]);
  });

  it("takes along what everyone read of it before it was hidden, but no question that still waits", async () => {
    const h = await held();
    const id = await made(h, "pat", { assigneeId: h.ids.alex });
    await change(h, "robin", id, { notes: "The dentist is kind" });
    await approve(h, false);
    await change(h, "pat", id, { shownTo: "parents" });
    // Only a Child asks for something, and none sees it: one from the time between two changes.
    const waits = await h.t.run(async (ctx) => {
      const { _id, _creationTime, ...declined } = (await ctx.db.query("proposals").first())!;
      const proposalId = await ctx.db.insert("proposals", { ...declined, status: "pending" });
      const row = (await ctx.db.query("meetingTasks").first())!;
      await ctx.db.patch("meetingTasks", row._id, { asks: [...row.asks!, proposalId] });
      return proposalId;
    });
    await keepNone(h, []);
    expect((await rows(h, "tasks")).map(({ title }) => title)).toEqual(["Call the dentist"]);
    expect((await activity(h)).join()).not.toMatch(/dentist/);
    expect(await h.t.run(async (ctx) => (await ctx.db.query("proposals").collect()).map(({ _id }) => _id))).toEqual([waits]);
  });

  it("goes with all to come when it repeats, and leaves the Chore that was made of it", async () => {
    const h = await held();
    const repeats = await made(h, "pat", { dueDay: TODAY + 1 });
    await change(h, "pat", repeats, { repeats: { every: "week", from: "due", timeZone: "UTC" } });
    const chore = await made(h, "pat", { line: "line-key-2", assigneeId: h.ids.sam, title: "Bins" });
    await h.as.pat.mutation(api.tasks.makeChore, { taskId: chore, version: 1, shownTo: "everyone", title: "Bins", points: 5, timeZone: "UTC" });
    await keepNone(h, [repeats, chore]);
    expect(await rows(h, "tasks")).toEqual([]);
    expect(await rows(h, "taskRepeats")).toEqual([]);
    expect(await h.t.run(async (ctx) => (await ctx.db.query("chores").collect()).length)).toBe(1);
  });

  it("goes by the word of a Parent alone", async () => {
    const h = await held();
    const id = await made(h, "sam", { assigneeId: h.ids.sam });
    await h.as.sam.mutation(api.familyMeeting.lead, { meeting: h.meeting });
    expect(await refusal(keepNone(h, [id], "sam"))).toBe(ONLY_A_PARENT_FORGETS);
    expect(await titles(h)).toEqual(["Call the dentist"]);
  });
});

// To lead a Meeting, or to have written its line, gives no say over the Task of another.
describe("who changes or deletes a Task that came of a line", () => {
  it.each([
    ["the Child who wrote the line", "sam", false],
    ["a Child who leads", "robin", true],
  ] as const)("is not %s: Tasks asks a Parent", async (_, who, leads) => {
    const h = await held();
    if (leads) await h.as[who].mutation(api.familyMeeting.lead, { meeting: h.meeting });
    for (const assigneeId of [undefined, h.ids.pat]) {
      const id = await made(h, "pat", { line: assigneeId ? "line-key-2" : LINE, assigneeId });
      expect(await refusal(takeBack(h, id, who))).toBe(NO_SUCH_TASK);
      const before = await rows(h, "tasks");
      await change(h, who, id, { title: "Something else" });
      await h.as[who].mutation(api.tasks.remove, { taskId: id, version: 1 });
      expect(await rows(h, "tasks")).toEqual(before);
      expect(await waiting(h)).toHaveLength(2);
      await approve(h, false);
      await approve(h, false);
    }
  });

  it("is whoever made it, also of a line of somebody else, and a Parent", async () => {
    const h = await held();
    const id = await made(h, "robin");
    await change(h, "robin", id, { title: "Mine to change" });
    const second = await made(h, "robin", { line: "line-key-2" });
    await h.as.alex.mutation(api.tasks.remove, { taskId: second, version: 1 });
    expect(await titles(h)).toEqual(["Mine to change"]);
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

  it("is not of one that somebody started and left, nor of the Meeting of the week before the last", async () => {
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
    vi.setSystemTime(NOW + 2 * WEEK);
    expect(await lookBack(h)).toBeNull();
  });

  it("is of the last one after a break too, also when somebody started one since and left it", async () => {
    const h = await held();
    await made(h);
    await end(h);
    vi.setSystemTime(NOW + 3 * WEEK);
    await start(h, "sam");
    vi.setSystemTime(NOW + 3 * WEEK + 7 * HOUR);
    expect((await lookBack(h))!.tasks).toHaveLength(1);
  });

  // A Child plays with it, or the Family goes on after dinner: the Meeting of Sunday is not
  // the last one any more, and what was agreed there is still what everybody means.
  it.each([
    ["on the day after", 24 * HOUR, WEEK],
    ["on the same day", 2 * HOUR, WEEK],
    ["on the day before the next one", 6 * 24 * HOUR, WEEK],
    ["on the day after, and the Family skips a week", 24 * HOUR, 2 * WEEK],
  ])("is of the Meeting of the Family too when somebody held a small one %s", async (_, small, next) => {
    const h = await held();
    const id = await made(h);
    await end(h);
    const [{ startedAt }] = await rows(h, "meetings");
    vi.setSystemTime(NOW + small);
    const { id: second } = await start(h, "sam");
    const play = { ...h, meeting: second as Id<"meetings"> };
    await write(play, "line-play-1", "sam", IMPROVE);
    vi.setSystemTime(NOW + next);
    expect(await lookBack(h)).toEqual({ startedAt, tasks: [{ id, title: "Call the dentist", stands: "open" }] });
    expect((await start(h)).at).toBe(LOOK_BACK);
    expect((await lookBack(h))!.tasks).toHaveLength(1);
  });

  it("is of all that were since, in the order in which it was said, and says that there are several", async () => {
    const h = await held();
    await made(h);
    await end(h);
    const [{ startedAt }] = await rows(h, "meetings");
    vi.setSystemTime(NOW + 2 * 24 * HOUR);
    const { id } = await start(h);
    const second = { ...h, meeting: id as Id<"meetings"> };
    await write(second, "line-later-1", "sam", IMPROVE);
    await made(second, "sam", { line: "line-later-1", title: "Buy flour" });
    await end(second);
    vi.setSystemTime(NOW + WEEK);
    for (const who of PEOPLE) expect(await lookBack(h, who)).toMatchObject({ startedAt, isSeveral: true, tasks: [{ title: "Call the dentist" }, { title: "Buy flour" }] });
  });

  // One change of the database reads only so much. No Family holds so many in nine days, and
  // when one does, the newest are there whole.
  describe("is of so many at most:", () => {
    const hold = async (h: Family, nth: number, tasks: number) => {
      vi.setSystemTime(NOW + nth * 8 * HOUR);
      const { id } = await start(h);
      for (let i = 0; i < tasks; i++) {
        const taskId = await put(h, "x", { ownerId: h.ids.pat, shownTo: "everyone", title: `Of ${nth}` });
        await h.t.run(async (ctx) => await ctx.db.insert("meetingTasks", { meetingId: id as Id<"meetings">, line: `line-of-${nth}-${i}`, place: IMPROVE, taskId }));
      }
      await end({ ...h, meeting: id as Id<"meetings"> });
    };
    const from = async (h: Family) => {
      const said = (await lookBack(h))!.tasks.map(({ title }) => title);
      return [...new Set(said)].map((title) => [title, said.filter((one) => one === title).length]);
    };

    it("fourteen Meetings, and one that is under way is none of them", async () => {
      const h = await everybody();
      for (let nth = 0; nth <= 14; nth++) await hold(h, nth, 1);
      const newest = Array.from({ length: 14 }, (_, i) => [`Of ${i + 1}`, 1]);
      expect(await from(h)).toEqual(newest);
      vi.setSystemTime(NOW + 15 * 8 * HOUR);
      await start(h);
      expect(await from(h)).toEqual(newest);
    });

    it("as many Tasks as four Meetings can have, and all of one or none", async () => {
      const h = await everybody();
      for (const [nth, tasks] of [2, MAX_ACTION_ITEMS, MAX_ACTION_ITEMS, 1, MAX_ACTION_ITEMS, MAX_ACTION_ITEMS - 1].entries()) await hold(h, nth, tasks);
      expect(await from(h)).toEqual([["Of 1", 50], ["Of 2", 50], ["Of 3", 1], ["Of 4", 50], ["Of 5", 49]]);
    });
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
