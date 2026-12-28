// Reminders of Tasks, from the Task to what the push service gets, on a clock
// that each test moves. The push service is a stand-in: nothing here is sent. All
// Members and Tasks are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import crons from "./crons";
import { dayOf } from "./lib/repeat";
import { MAX_REMINDED } from "./lib/taskAccess";
import { MORNINGS } from "./lib/taskNotices";
import { GIVEN_AFTER, lookForDue, WORTH_FOR, type ReminderSettings } from "./lib/taskReminders";
import { sortAtOf } from "./lib/taskRules";
import { MAX_ATTEMPTS, RETRY_AFTER_MS } from "./pushNode";
import { add, approve, change, everybody, MILK, newest, put, putProject, read, refusal, setAccess, toldOf, type Family, type Person, type Row } from "./test.tasks";

// A status is what it answers a device with; "none" is no answer at all, though
// it has the message.
const service = vi.hoisted(() => ({ got: [] as { at: number; endpoint: string; payload: string; options: Record<string, unknown> }[], status: new Map<string, number | "none">() }));

vi.mock("web-push", () => {
  class WebPushError extends Error {
    constructor(public statusCode: number) {
      super(`HTTP ${statusCode}`);
    }
  }
  return {
    default: {
      WebPushError,
      sendNotification: async ({ endpoint }: { endpoint: string }, payload: string, options: Record<string, unknown>) => {
        const status = service.status.get(endpoint);
        if (typeof status === "number") throw new WebPushError(status);
        service.got.push({ at: Date.now(), endpoint, payload, options });
        // The clock goes on while the sender waits, for as long as it does.
        if (status === "none") return await new Promise(() => vi.advanceTimersByTime(10_000));
      },
    },
  };
});

const NY = "America/New_York";
const MINUTE = 60_000;
const QUARTER = 15 * MINUTE;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Monday, January 4, 2027, in New York, from midnight on.
const MONDAY = Date.UTC(2027, 0, 4, 5);
const TODAY = dayOf(MONDAY, NY);
const at = (hour: number, minute = 0, day = 0) => MONDAY + day * DAY + hour * HOUR + minute * MINUTE;
const atTime = (hour: number, minute = 0, day = TODAY) => ({ dueDay: day, dueMinutes: hour * 60 + minute, timeZone: NY });
const MORNING = { morningMinutes: 7 * 60 + 30, timeZone: NY };

const endpointOf = (n: number) => `https://fcm.googleapis.com/fcm/send/${n}`;
const device = (n: number) => ({ endpoint: endpointOf(n), p256dh: "B" + "A".repeat(85) + "Q", auth: "a".repeat(21) + "w" });
const DEVICES: Record<Person, number> = { pat: 1, sam: 2, alex: 3, robin: 4 };

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: at(6) });
  vi.stubEnv("VAPID_PUBLIC_KEY", "public-key");
  vi.stubEnv("VAPID_PRIVATE_KEY", "private-key");
  vi.stubEnv("VAPID_SUBJECT", "https://family.example.org");
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/Title|milk/i);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  service.got = [];
  service.status.clear();
});

// Everyone has one device with notifications on.
async function family(): Promise<Family> {
  const f = await everybody();
  for (const [person, n] of Object.entries(DEVICES)) await f.as[person as Person].mutation(api.push.subscribe, device(n));
  return f;
}
const settle = async (f: Family, who: Person, what: Partial<ReminderSettings>) => await f.as[who].mutation(api.taskReminders.change, what);
const settings = async (f: Family, who: Person) => await f.as[who].query(api.taskReminders.settings, {});
// Pat's own, given to Pat.
const pats = async (f: Family, key: string, fields: Partial<Row> = {}, every?: string) =>
  await put(f, key, { ownerId: f.ids.pat, assigneeId: f.ids.pat, shownTo: "everyone", dueDay: TODAY, ...fields }, every);

const jobs = async (f: Family) => await f.t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
const pending = async (f: Family) => (await jobs(f)).filter((job) => job.state.kind === "pending");
const rows = async (f: Family) => await f.t.run(async (ctx) => ctx.db.query("taskReminders").collect());
const look = async (f: Family) => await f.t.mutation(internal.taskReminders.look, {});

// Moves the clock, looks on each quarter of an hour, and runs each job at the
// moment that it is due. Without looks, the service is out.
async function clockTo(f: Family, time: number, isOut = false) {
  for (;;) {
    const quarter = isOut ? Infinity : (Math.floor(Date.now() / QUARTER) + 1) * QUARTER;
    const waiting = (await pending(f)).map((job) => job.scheduledTime);
    const next = Math.min(time, quarter, ...waiting);
    vi.advanceTimersByTime(Math.max(0, next - Date.now()));
    await f.t.finishInProgressScheduledFunctions();
    if (next === quarter) await look(f);
    if (Date.now() >= time && !(await pending(f)).some((job) => job.scheduledTime <= time)) return;
  }
}

const clock = (time: number) => new Date(time).toLocaleString("en-US", { timeZone: NY, weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h23" }).replace(/,? 0?/, " ");
type Message = { title: string; body: string; url: string; tag: string };
const messages = () => service.got.map(({ payload }) => JSON.parse(payload) as Message);
// What the push service got: "Mon 7:30 on 1: 2 Tasks are due today".
const got = () => service.got.map(({ at: time, endpoint }, i) => `${clock(time)} on ${endpoint.split("/").at(-1)}: ${messages()[i].title}`);

describe("on the day that Reminders go live", () => {
  it("nobody hears of the Tasks that are there already", async () => {
    const f = await family();
    for (const [i, who] of (["pat", "sam", "alex", "robin"] as const).entries()) {
      await put(f, `late-${i}`, { ownerId: f.ids.pat, assigneeId: f.ids[who], shownTo: "everyone", dueDay: TODAY - 3 });
      await put(f, `today-${i}`, { ownerId: f.ids.pat, assigneeId: f.ids[who], shownTo: "everyone", ...atTime(9) });
    }
    await clockTo(f, at(6, 0, 1));
    expect(got()).toEqual([]);
    expect(await rows(f)).toEqual([]);
    // Only what is given to someone from here on.
    expect(await settings(f, "pat")).toEqual({ morningMinutes: null, timeZone: undefined, atTime: false, onGiven: true, showTitles: false, hasDevice: true });
  });

  it("the look is asked for on each quarter of an hour", () => {
    expect((crons as unknown as { crons: Record<string, unknown> }).crons["look for Tasks that are due"]).toMatchObject({ name: "taskReminders:look", schedule: { type: "cron", cron: "*/15 * * * *" } });
  });
});

describe("in the morning", () => {
  it("one notice says how many are due today on the Member's own list, on each of their devices", async () => {
    const f = await family();
    await f.as.pat.mutation(api.push.subscribe, device(9));
    await settle(f, "pat", MORNING);
    await pats(f, "today");
    await pats(f, "with a time", atTime(18));
    // Their own for Anyone.
    await pats(f, "anyones", { assigneeId: undefined });
    // Not these: tomorrow, without a day, done, someone else's.
    await pats(f, "tomorrow", { dueDay: TODAY + 1 });
    await pats(f, "no day", { dueDay: undefined });
    await pats(f, "done", { status: "done", doneAt: at(5) });
    await pats(f, "sams", { assigneeId: f.ids.sam });
    await clockTo(f, at(20));
    expect(got()).toEqual(["Mon 7:30 on 1: 3 Tasks are due today", "Mon 7:30 on 9: 3 Tasks are due today"]);
    expect(messages()[0]).toEqual({ title: "3 Tasks are due today", body: "Open the app to see them.", url: "/tasks", tag: `tasks-morning-${TODAY}` });
  });

  it("one Task is said so, and opens", async () => {
    const f = await family();
    await settle(f, "pat", MORNING);
    const taskId = await pats(f, "today");
    await clockTo(f, at(8));
    expect(messages()).toEqual([{ title: "A Task is due today", body: "Open the app to see it.", url: `/tasks/task/${taskId}`, tag: `tasks-morning-${TODAY}` }]);
  });

  it("it also says how many are late, of the Member's own list alone, and opens that", async () => {
    const f = await family();
    await settle(f, "pat", { ...MORNING, showTitles: true });
    const today = await pats(f, "today");
    await pats(f, "yesterday", { dueDay: TODAY - 1 });
    await clockTo(f, at(8));
    expect(messages()).toEqual([{ title: "A Task is due today, 1 is late", body: "Title-of-today", url: "/tasks", tag: `tasks-morning-${TODAY}` }]);
    // The day after there is one more, and one for Anyone of last year.
    await pats(f, "tomorrow", { dueDay: TODAY + 1 });
    await pats(f, "tomorrow too", atTime(6, 0, TODAY + 1));
    await pats(f, "anyones", { assigneeId: undefined, dueDay: TODAY - 300 });
    // Not these: done, without a day, someone else's, hidden, and on no list.
    await pats(f, "done", { dueDay: TODAY - 1, status: "done", doneAt: at(5) });
    await pats(f, "no day", { dueDay: undefined });
    await pats(f, "sams", { dueDay: TODAY - 1, assigneeId: f.ids.sam });
    await put(f, "hidden", { ownerId: f.ids.alex, assigneeId: f.ids.pat, shownTo: "owner", dueDay: TODAY - 1 });
    for (const status of ["open", "finished"] as const) {
      const projectId = await putProject(f, status, { ownerId: f.ids.pat, shownTo: "everyone", status });
      await pats(f, status, { projectId, shownTo: undefined, dueDay: TODAY - 1, assigneeId: status === "open" ? undefined : f.ids.pat });
    }
    await clockTo(f, at(8, 0, 1));
    // The one of 6:00 on that morning is late too.
    expect(messages()[1]).toMatchObject({ title: "A Task is due today, 4 are late", url: "/tasks" });
    // Late ones alone are no notice.
    await f.as.pat.mutation(api.tasks.tick, { taskId: today, done: true });
    await clockTo(f, at(20, 0, 3));
    expect(got()).toHaveLength(2);
  });

  it("one whose time is over is late, as the page says, and alone it is no notice", async () => {
    const f = await family();
    await settle(f, "pat", MORNING);
    await settle(f, "sam", MORNING);
    await pats(f, "at 6:30", atTime(6, 30));
    const both: Partial<Row>[] = [atTime(7, 29), atTime(7, 30)];
    for (const [i, fields] of both.entries()) await pats(f, `sams ${i}`, { assigneeId: f.ids.sam, ...fields });
    await clockTo(f, at(7, 30));
    expect(got()).toEqual(["Mon 7:30 on 2: A Task is due today, 1 is late"]);
  });

  it("a try that comes after the time of the last one says nothing", async () => {
    const f = await family();
    await settle(f, "pat", MORNING);
    await pats(f, "at 7:31", atTime(7, 31));
    for (const [time, sent] of [[at(7, 32) - 1, 1], [at(7, 32), 1]]) {
      vi.setSystemTime(time);
      await f.t.action(internal.pushNode.send, { memberIds: [f.ids.pat], tasks: { kind: "morning", day: TODAY } });
      expect(got()).toHaveLength(sent);
    }
  });

  it("a Task is late by the day of the Member's clock, and never counted twice", async () => {
    const f = await family();
    await settle(f, "pat", MORNING);
    await pats(f, "today");
    // The last minute of Sunday, and the last of Monday and the first of Tuesday in
    // New York, on two clocks that show another day then; and one of this morning.
    await pats(f, "late, in Kiritimati", { dueDay: TODAY, dueMinutes: 18 * 60 + 59, timeZone: "Pacific/Kiritimati" });
    await pats(f, "today, in Kiritimati", { dueDay: TODAY + 1, dueMinutes: 18 * 60 + 59, timeZone: "Pacific/Kiritimati" });
    await pats(f, "tomorrow, in Kiritimati", { dueDay: TODAY + 1, dueMinutes: 19 * 60, timeZone: "Pacific/Kiritimati" });
    await pats(f, "late, in Honolulu", { dueDay: TODAY - 1, dueMinutes: 18 * 60 + 59, timeZone: "Pacific/Honolulu" });
    await pats(f, "today, in Honolulu", { dueDay: TODAY, dueMinutes: 18 * 60 + 59, timeZone: "Pacific/Honolulu" });
    await pats(f, "tomorrow, in Honolulu", { dueDay: TODAY, dueMinutes: 19 * 60, timeZone: "Pacific/Honolulu" });
    await pats(f, "at 5", atTime(5));
    await clockTo(f, at(8));
    expect(got()).toEqual(["Mon 7:30 on 1: 3 Tasks are due today, 3 are late"]);
  });

  it("the late ones are counted again before each try", async () => {
    const f = await family();
    await settle(f, "pat", MORNING);
    await pats(f, "today");
    const taskId = await pats(f, "late", { dueDay: TODAY - 1 });
    service.status.set(endpointOf(DEVICES.pat), 503);
    await clockTo(f, at(7, 30));
    await f.as.pat.mutation(api.tasks.tick, { taskId, done: true });
    service.status.clear();
    await clockTo(f, at(8));
    expect(got()).toEqual(["Mon 7:30 on 1: A Task is due today"]);
  });

  it("many late ones hide none of today's", { timeout: 60_000 }, async () => {
    const f = await family();
    await settle(f, "pat", MORNING);
    await f.t.run(async (ctx) => {
      const row = { title: "Late", ownerId: f.ids.pat, assigneeId: f.ids.pat, shownTo: "everyone", status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, version: 1, dueDay: TODAY - 1 };
      for (let i = 0; i < MAX_REMINDED; i++) await ctx.db.insert("tasks", { ...row, sortAt: sortAtOf(row) });
    });
    await pats(f, "today");
    await clockTo(f, at(8));
    expect(got()).toEqual([`Mon 7:30 on 1: A Task is due today, ${MAX_REMINDED} are late`]);
    expect(messages()[0].body).toBe("Open the app to see them.");
  });

  it("500 are one notice", { timeout: 60_000 }, async () => {
    const f = await family();
    await settle(f, "pat", { ...MORNING, showTitles: true });
    for (let i = 0; i < 500; i++) await pats(f, `${"long ".repeat(48)}${i}`);
    await clockTo(f, at(8));
    expect(got()).toEqual(["Mon 7:30 on 1: 500 Tasks are due today"]);
    expect(service.got[0].payload.length).toBeLessThan(1000);
  });

  it("nothing is said on a day with nothing due, and the next day with one is", async () => {
    const f = await family();
    await settle(f, "pat", MORNING);
    await pats(f, "on Wednesday", { dueDay: TODAY + 2 });
    await clockTo(f, at(20, 0, 3));
    expect(got()).toEqual(["Wed 7:30 on 1: A Task is due today"]);
  });

  it("what comes later on that day is not told: nobody is told twice in one morning", async () => {
    const f = await family();
    await settle(f, "pat", MORNING);
    await clockTo(f, at(7, 31));
    await pats(f, "added at 7:31");
    await clockTo(f, at(20));
    expect(got()).toEqual([]);
  });

  it("begins with the next one when it is turned on after today's, and with today's before", async () => {
    const f = await family();
    await pats(f, "today");
    await pats(f, "tomorrow", { dueDay: TODAY + 1 });
    await pats(f, "sams", { assigneeId: f.ids.sam });
    await clockTo(f, at(7, 31));
    await settle(f, "pat", MORNING);
    await settle(f, "sam", { ...MORNING, morningMinutes: 8 * 60 });
    await clockTo(f, at(12, 0, 1));
    expect(got()).toEqual(["Mon 8:00 on 2: A Task is due today", "Tue 7:30 on 1: A Task is due today, 1 is late"]);
  });

  it("a later time on the same day is one that the Member asks for", async () => {
    const f = await family();
    await pats(f, "today");
    await settle(f, "pat", MORNING);
    await clockTo(f, at(8));
    await settle(f, "pat", { ...MORNING, morningMinutes: 10 * 60 });
    // The same tap twice, and an earlier time, which is over.
    await settle(f, "pat", { ...MORNING, morningMinutes: 10 * 60 });
    await clockTo(f, at(11));
    await settle(f, "pat", { ...MORNING, morningMinutes: 5 * 60 });
    await clockTo(f, at(20));
    expect(got()).toEqual(["Mon 7:30 on 1: A Task is due today", "Mon 10:00 on 1: A Task is due today"]);
  });

  it("is on the clock of the Member, wherever the Task has its time", async () => {
    const f = await family();
    vi.setSystemTime(at(-12));
    await settle(f, "pat", { ...MORNING, timeZone: "Asia/Tokyo" });
    await settle(f, "sam", MORNING);
    // Monday, 23:00 in New York is Tuesday, 13:00 in Tokyo.
    await pats(f, "late in New York", atTime(23));
    await pats(f, "sams", { ...atTime(23), assigneeId: f.ids.sam });
    await clockTo(f, at(20, 0, 1));
    // Tuesday, 7:30 in Tokyo.
    expect(got()).toEqual(["Mon 7:30 on 2: A Task is due today", "Mon 17:30 on 1: A Task is due today"]);
  });

  it("a day is as long as the Member's: the ends of it, on a clock far from UTC", async () => {
    const f = await family();
    await settle(f, "pat", { ...MORNING, timeZone: "Pacific/Kiritimati" });
    const tuesday = { dueDay: TODAY + 1, timeZone: "Pacific/Kiritimati" };
    await pats(f, "first minute", { ...tuesday, dueMinutes: 0 });
    await pats(f, "last minute", { ...tuesday, dueMinutes: 24 * 60 - 1 });
    await pats(f, "the day after", { ...tuesday, dueDay: TODAY + 2, dueMinutes: 0 });
    // The same first and last minutes, on a clock on the other side of the day.
    await pats(f, "from Honolulu", { dueDay: TODAY, dueMinutes: 0, timeZone: "Pacific/Honolulu" });
    await pats(f, "from Honolulu, too late", { dueDay: TODAY + 1, dueMinutes: 0, timeZone: "Pacific/Honolulu" });
    await clockTo(f, at(20));
    // The first minutes are over by the morning.
    expect(messages().map(({ title }) => title)).toEqual(["A Task is due today, 2 are late"]);
  });

  it("stays at its time when the clocks change, both ways, once a day", async () => {
    // Sunday, March 14 and Sunday, November 7, 2027, in New York.
    for (const [day, before, after] of [[Date.UTC(2027, 2, 14), 5, 4], [Date.UTC(2027, 10, 7), 4, 5]] as const) {
      service.got = [];
      const sunday = day / DAY;
      vi.setSystemTime(day - DAY + 11 * HOUR);
      const f = await family();
      await settle(f, "pat", MORNING);
      for (const one of [-1, 0, 1]) await pats(f, `${one}`, { dueDay: sunday + one });
      await clockTo(f, day + 2 * DAY);
      expect(service.got.map(({ at: time }) => time)).toEqual([day - DAY + (7.5 + before) * HOUR, day + (7.5 + after) * HOUR, day + DAY + (7.5 + after) * HOUR]);
    }
  });

  it("is still sent within the hour when the service was out, and not after that", async () => {
    const f = await family();
    await settle(f, "pat", MORNING);
    await settle(f, "sam", { ...MORNING, morningMinutes: 7 * 60 + 45 });
    for (const who of ["pat", "sam"] as const) await pats(f, who, { assigneeId: f.ids[who] });
    await pats(f, "tomorrow", { dueDay: TODAY + 1 });
    // The first look is at 8:30.
    await clockTo(f, at(8, 29), true);
    await clockTo(f, at(12, 0, 1));
    expect(got()).toEqual(["Mon 8:30 on 2: A Task is due today", "Tue 7:30 on 1: A Task is due today, 1 is late"]);
  });
});

describe("at the time of a Task", () => {
  it("the Member hears of it on the minute, and of one without a time not at all", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    const taskId = await pats(f, "at 9:07", atTime(9, 7));
    await pats(f, "on the quarter", atTime(9, 15));
    await pats(f, "no time");
    await pats(f, "sams", { ...atTime(9, 7), assigneeId: f.ids.sam });
    await clockTo(f, at(23, 59));
    expect(got()).toEqual(["Mon 9:07 on 1: A Task is due", "Mon 9:15 on 1: A Task is due"]);
    expect(messages()[0]).toEqual({ title: "A Task is due", body: "Open the app to see it.", url: `/tasks/task/${taskId}`, tag: `tasks-due-${at(9, 7)}` });
  });

  it("those of one minute are one notice", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    await pats(f, "one", atTime(9, 7));
    await pats(f, "two", atTime(9, 7));
    // The same moment on another clock.
    await pats(f, "three", { dueDay: TODAY, dueMinutes: 14 * 60 + 7, timeZone: "UTC" });
    await clockTo(f, at(12));
    expect(got()).toEqual(["Mon 9:07 on 1: 3 Tasks are due"]);
    expect(messages()[0].url).toBe("/tasks");
  });

  // What somebody does at 9:01, between two looks, that lets a Task of Sam's be
  // due at 9:04.
  const SOON: Record<string, (f: Family) => Promise<unknown>> = {
    "is added": (f) => add(f, "sam", { ...atTime(9, 4), assigneeId: f.ids.sam }),
    "is added for Anyone": (f) => add(f, "sam", atTime(9, 4)),
    "is moved there": async (f) => change(f, "pat", await sams(f, atTime(18)), atTime(9, 4)),
    "gets a time": async (f) => change(f, "pat", await sams(f, { dueDay: TODAY }), atTime(9, 4)),
    "is given to them": async (f) => change(f, "pat", await sams(f, { ...atTime(9, 4), assigneeId: f.ids.pat }), { assigneeId: f.ids.sam }),
    "is opened again": async (f) => f.as.sam.mutation(api.tasks.tick, { taskId: await sams(f, { ...atTime(9, 4), status: "done", doneAt: at(8) }), done: false }),
    "is skipped until then": async (f) => f.as.pat.mutation(api.tasks.skip, { taskId: await sams(f, { ...atTime(9, 4), dueDay: TODAY - 1 }, "day"), version: 1 }),
    "comes after one that is done": async (f) => f.as.sam.mutation(api.tasks.tick, { taskId: await sams(f, { ...atTime(9, 4), dueDay: TODAY - 1 }, "day"), done: true }),
    // In there it was for Anyone, and on nobody's list.
    "leaves a Project that they no longer see": async (f) => {
      const projectId = await putProject(f, "deck", { ownerId: f.ids.pat, shownTo: "everyone" });
      await add(f, "sam", { ...atTime(9, 4), projectId, shownTo: "everyone" });
      await f.as.pat.mutation(api.projects.change, { projectId, version: 1, name: "Deck", color: "teal", sections: [], shownTo: "owner", ...(await toldOf(f, projectId)) });
    },
    "is there when they turn it on": async (f) => {
      await settle(f, "sam", { atTime: false });
      await sams(f, atTime(9, 4));
      await settle(f, "sam", { atTime: true });
    },
  };
  const sams = async (f: Family, fields: Partial<Row>, every?: string) => {
    const taskId = await put(f, "sams", { ownerId: f.ids.pat, assigneeId: f.ids.sam, shownTo: "everyone", ...fields }, every);
    await f.t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("taskRepeats").collect()) await ctx.db.patch("taskRepeats", _id, { timeZone: NY });
    });
    return taskId;
  };
  for (const [what, happens] of Object.entries(SOON)) {
    it(`one that ${what} a few minutes before its time is told on the minute`, async () => {
      const f = await family();
      await settle(f, "sam", { atTime: true, onGiven: false });
      await clockTo(f, at(9, 1));
      await happens(f);
      await clockTo(f, at(12));
      expect(got()).toEqual(["Mon 9:04 on 2: A Task is due"]);
    });
  }

  it("one that comes to be due right before the next look is told on the minute too", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    await clockTo(f, at(9, 0) + 1000);
    for (const minute of [5, 14]) await add(f, "pat", { ...atTime(9, minute), assigneeId: f.ids.pat });
    await clockTo(f, at(12));
    expect(got()).toEqual(["Mon 9:05 on 1: A Task is due", "Mon 9:14 on 1: A Task is due"]);
  });

  it("a move on the board sets no job for any notice, to another section or beside another one, of a Task that any other change sets one for", async () => {
    const f = await family();
    for (const who of ["pat", "sam"] as const) await settle(f, who, { atTime: true, onGiven: true, ...MORNING });
    await clockTo(f, at(9, 1));
    const projectId = await putProject(f, "deck", { ownerId: f.ids.pat, shownTo: "everyone" });
    const inDeck = { ownerId: f.ids.pat, projectId, sectionId: "buy", ...atTime(9, 4) };
    const sams = await put(f, "sams", { ...inDeck, assigneeId: f.ids.sam });
    const other = await put(f, "other", { ...inDeck, assigneeId: f.ids.pat });
    const before = [await jobs(f), await rows(f)];
    const move = async (over: object) => await f.as.pat.mutation(api.projects.moveTask, { projectId, taskId: sams, timeZone: NY, ...over });
    await move({ beside: { taskId: other, side: "after" } });
    await move({ sectionId: "do" });
    await move({ sectionId: "buy", beside: { taskId: other, side: "before" } });
    await f.as.pat.mutation(api.projects.sortByDay, { projectId, sectionId: "buy" });
    expect([await jobs(f), await rows(f)]).toEqual(before);
    await change(f, "pat", sams, { sectionId: "do" });
    expect((await pending(f)).map(({ scheduledTime }) => scheduledTime)).toEqual([at(9, 4)]);
  });

  it("those of a Member who is removed are told on the minute to the Parent who has them then, with one job for each minute", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    await clockTo(f, at(9, 1));
    for (let i = 0; i < 5; i++) {
      await put(f, `shared ${i}`, { ownerId: f.ids.alex, assigneeId: f.ids.alex, shownTo: "everyone", ...atTime(9, 4) });
      await put(f, `given ${i}`, { ownerId: f.ids.pat, assigneeId: f.ids.alex, shownTo: "everyone", ...atTime(9, 5) });
    }
    await put(f, "private", { ownerId: f.ids.alex, assigneeId: f.ids.alex, shownTo: "owner", ...atTime(9, 6) });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.alex });
    expect((await pending(f)).filter(({ name }) => name.startsWith("taskReminders")).map(({ scheduledTime }) => scheduledTime)).toEqual([at(9, 4), at(9, 5)]);
    await clockTo(f, at(12));
    expect(got()).toEqual(["Mon 9:04 on 1: 5 Tasks are due", "Mon 9:05 on 1: 5 Tasks are due"]);
  });

  it("one that is due before the next look needs no job when nobody is to hear of it then", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    await f.as.alex.mutation(api.push.unsubscribe, { endpoint: endpointOf(DEVICES.alex) });
    await settle(f, "alex", { atTime: true });
    await clockTo(f, at(9, 1));
    // For someone who did not ask for it, for someone without a device, for
    // Anyone in a Project, for a minute that is over, for one that the next look
    // sets a job for, and for one that is done.
    await add(f, "sam", { ...atTime(9, 4), assigneeId: f.ids.sam });
    await add(f, "alex", { ...atTime(9, 4), assigneeId: f.ids.alex });
    await add(f, "pat", { ...atTime(9, 4), projectId: await putProject(f, "deck", { ownerId: f.ids.pat, shownTo: "everyone" }) });
    await add(f, "pat", { ...atTime(8, 50), assigneeId: f.ids.pat });
    await add(f, "pat", { ...atTime(9, 17), assigneeId: f.ids.pat });
    await change(f, "pat", await pats(f, "done", { status: "done", doneAt: at(8) }), atTime(9, 4));
    expect(await jobs(f)).toEqual([]);
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await add(f, "pat", { ...atTime(9, 4), assigneeId: f.ids.pat });
    vi.stubEnv("ALLOW_DEMO_SEED", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    await add(f, "pat", { ...atTime(9, 4), assigneeId: f.ids.pat });
    expect(await jobs(f)).toEqual([]);
  });

  it("ten that are added for one minute, and changed, are one notice", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    await clockTo(f, at(9, 1));
    for (let i = 0; i < 10; i++) await change(f, "pat", await add(f, "pat", { ...atTime(9, 4), assigneeId: f.ids.pat }), { title: "Buy bread" });
    await clockTo(f, at(12));
    expect(got()).toEqual(["Mon 9:04 on 1: 10 Tasks are due"]);
  });

  it("nothing that was due before it was turned on, or while it was off, is told", async () => {
    const f = await family();
    await pats(f, "at 8", atTime(8));
    await pats(f, "at 10", atTime(10));
    await pats(f, "at 12", atTime(12));
    await clockTo(f, at(8, 5));
    await settle(f, "pat", { atTime: true });
    await settle(f, "pat", { atTime: true });
    await clockTo(f, at(9, 50));
    await settle(f, "pat", { atTime: false });
    await clockTo(f, at(10, 10));
    await settle(f, "pat", { atTime: true });
    await clockTo(f, at(13));
    expect(got()).toEqual(["Mon 12:00 on 1: A Task is due"]);
  });

  // Changed at 9:05, after the look of 9:00 set a job for 9:07.
  const QUIET: Record<string, (f: Family, taskId: Id<"tasks">) => Promise<unknown>> = {
    "is done": (f, taskId) => f.as.pat.mutation(api.tasks.tick, { taskId, done: true }),
    "is done by someone else": (f, taskId) => f.as.alex.mutation(api.tasks.tick, { taskId, done: true }),
    "is moved to another day": (f, taskId) => change(f, "alex", taskId, { dueDay: TODAY + 9 }),
    "loses its time": (f, taskId) => change(f, "alex", taskId, { dueMinutes: undefined, timeZone: undefined }),
    "is skipped": async (f, taskId) => f.as.alex.mutation(api.tasks.skip, { taskId, version: (await read(f, taskId)).version }),
    "is deleted": async (f, taskId) => f.as.alex.mutation(api.tasks.remove, { taskId, version: (await read(f, taskId)).version, andAllToCome: true }),
    "is given to someone else": async (f, taskId) => {
      await settle(f, "robin", { onGiven: false });
      await change(f, "alex", taskId, { assigneeId: f.ids.robin });
    },
    "goes into a Project that was finished": async (f, taskId) => {
      const projectId = await putProject(f, "finished", { ownerId: f.ids.alex, shownTo: "everyone", status: "finished" });
      await f.t.run(async (ctx) => await ctx.db.patch("tasks", taskId, { projectId, shownTo: undefined }));
    },
    "is hidden from them": (f, taskId) => f.t.run(async (ctx) => await ctx.db.patch("tasks", taskId, { shownTo: "owner" })),
    "is one that they turned off": (f) => settle(f, "sam", { atTime: false }),
    "is not theirs to see, with their Access Off": (f) => setAccess(f, "sam", "off"),
    "has nobody any more, because they were removed": (f) => f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam }),
  };
  for (const [when, happens] of Object.entries(QUIET)) {
    it(`says nothing of one that ${when} two minutes before`, async () => {
      for (const isLate of [false, true]) {
        service.got = [];
        service.status.clear();
        vi.setSystemTime(at(6));
        const f = await family();
        await settle(f, "sam", { atTime: true });
        const taskId = await put(f, "sams", { ownerId: f.ids.pat, assigneeId: f.ids.sam, shownTo: "everyone", ...atTime(9, 7) }, "week");
        if (isLate) {
          // The same between two tries, because the push service is busy.
          service.status.set(endpointOf(DEVICES.sam), 503);
          await clockTo(f, at(9, 7));
          await happens(f, taskId);
          service.status.clear();
        } else {
          await clockTo(f, at(9, 5));
          await happens(f, taskId);
        }
        await clockTo(f, at(12));
        expect([isLate, got()]).toEqual([isLate, []]);
      }
    });
  }

  it("one that is done and opened again before its time is told, once", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    const taskId = await pats(f, "at 9:07", atTime(9, 7));
    await clockTo(f, at(9, 1));
    for (const done of [true, false, true, false]) await f.as.pat.mutation(api.tasks.tick, { taskId, done });
    await clockTo(f, at(12));
    expect(got()).toEqual(["Mon 9:07 on 1: A Task is due"]);
  });

  it("of one that repeats, the next one has a notice of its own, also when it comes on the same day", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    // Yesterday's at 18:00, every day, is done this morning.
    const taskId = await pats(f, "every day", { ...atTime(18), dueDay: TODAY - 1 }, "day");
    await f.t.run(async (ctx) => {
      const repeat = (await ctx.db.query("taskRepeats").first())!;
      await ctx.db.patch("taskRepeats", repeat._id, { timeZone: NY });
    });
    await clockTo(f, at(9));
    await f.as.pat.mutation(api.tasks.tick, { taskId, done: true });
    expect(await newest(f.t)).toMatchObject({ dueDay: TODAY, dueMinutes: 18 * 60, status: "open" });
    await clockTo(f, at(23));
    const next = (await newest(f.t))._id;
    expect(messages().map(({ url }) => url)).toEqual([`/tasks/task/${next}`]);
    // Done early the day after, it is not told of on that day.
    await f.as.pat.mutation(api.tasks.tick, { taskId: next, done: true });
    await clockTo(f, at(12, 0, 1));
    await f.as.pat.mutation(api.tasks.tick, { taskId: (await newest(f.t))._id, done: true });
    await clockTo(f, at(23, 0, 1));
    expect(got()).toEqual(["Mon 18:00 on 1: A Task is due"]);
  });

  it("a next one that nobody touched goes with an untick, before its notice and after it", async () => {
    for (const [minute, heard] of [
      [6, []],
      [8, ["Mon 9:07 on 1: A Task is due"]],
    ] as const) {
      service.got = [];
      vi.setSystemTime(at(6));
      const f = await family();
      await settle(f, "pat", { atTime: true });
      // Yesterday's is done at 9:05, so the next one is due today, before the next look.
      const taskId = await pats(f, "every day", atTime(9, 7, TODAY - 1), "day");
      await f.t.run(async (ctx) => await ctx.db.patch("taskRepeats", (await ctx.db.query("taskRepeats").first())!._id, { timeZone: NY }));
      await clockTo(f, at(9, 5));
      await f.as.pat.mutation(api.tasks.tick, { taskId, done: true, dueDay: TODAY - 1 });
      const next = await newest(f.t);
      expect(next).toMatchObject({ dueDay: TODAY, status: "open" });
      await clockTo(f, at(9, minute));
      // A notice is no touch: the untick deletes the next one all the same.
      expect(await f.t.run(async (ctx) => await ctx.db.query("taskRepeats").first())).not.toHaveProperty("isTouched");
      await f.as.pat.mutation(api.tasks.tick, { taskId, done: false });
      expect(await f.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).map((task) => task._id))).toEqual([taskId]);
      await clockTo(f, at(12));
      expect([minute, got()]).toEqual([minute, heard]);
    }
  });

  // What became of a daily one at 9:07 by 9:05, and what its Member hears from then on.
  type Repeating = { taskId: Id<"tasks">; tick: (taskId: Id<"tasks">, done: boolean) => Promise<unknown> };
  const REPEATS: Record<string, [(f: Family, one: Repeating) => Promise<unknown>, string[]]> = {
    "a tick that is taken back": [
      async (_, { taskId, tick }) => {
        await tick(taskId, true);
        await tick(taskId, false);
      },
      ["Mon 9:07 on 1: A Task is due", "Tue 9:07 on 1: A Task is due"],
    ],
    // Both stay, each due on its own day.
    "a tick that is taken back once somebody changed the next one": [
      async (f, { taskId, tick }) => {
        await tick(taskId, true);
        await change(f, "alex", (await newest(f.t))._id, { title: "Title, another" });
        await tick(taskId, false);
      },
      ["Mon 9:07 on 1: A Task is due", "Tue 9:07 on 1: A Task is due"],
    ],
    "a skip, and a tick from a page that was open before it": [
      async (f, { taskId }) => {
        await f.as.alex.mutation(api.tasks.skip, { taskId, version: (await read(f, taskId)).version });
        await refusal(f.as.pat.mutation(api.tasks.tick, { taskId, done: true, dueDay: TODAY }));
      },
      ["Tue 9:07 on 1: A Task is due"],
    ],
    "the end of the repeat": [async (f, { taskId }) => change(f, "pat", taskId, { repeats: null }), ["Mon 9:07 on 1: A Task is due"]],
  };
  for (const [what, [happens, heard]] of Object.entries(REPEATS)) {
    it(`follows a repeating Task through ${what}`, async () => {
      const f = await family();
      await settle(f, "pat", { atTime: true });
      const tick = (taskId: Id<"tasks">, done: boolean) => f.as.pat.mutation(api.tasks.tick, { taskId, done });
      const taskId = await pats(f, "every day", atTime(9, 7), "day");
      await f.t.run(async (ctx) => await ctx.db.patch("taskRepeats", (await ctx.db.query("taskRepeats").first())!._id, { timeZone: NY }));
      await clockTo(f, at(9, 5));
      await happens(f, { taskId, tick });
      await clockTo(f, at(12));
      // Whatever is still open of today is done now, so that tomorrow has the next one.
      for (const task of await f.t.run(async (ctx) => ctx.db.query("tasks").collect())) if (task.status === "open" && task.dueDay === TODAY) await tick(task._id, true);
      await clockTo(f, at(12, 0, 1));
      expect(got()).toEqual(heard);
    });
  }

  it("is told once however often a job or a look runs, and when two are at the same minute", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true, ...MORNING });
    await pats(f, "at 9:07", atTime(9, 7));
    await pats(f, "at 9:15", atTime(9, 15));
    await clockTo(f, at(7, 30));
    for (let i = 0; i < 3; i++) await look(f);
    await clockTo(f, at(9, 7));
    for (let i = 0; i < 3; i++) await f.t.mutation(internal.taskReminders.due, { memberId: f.ids.pat });
    await clockTo(f, at(9, 15));
    for (let i = 0; i < 3; i++) await look(f);
    await clockTo(f, at(12));
    expect(got()).toEqual(["Mon 7:30 on 1: 2 Tasks are due today", "Mon 9:07 on 1: A Task is due", "Mon 9:15 on 1: A Task is due"]);
  });

  it("is told once by two servers of which one is a little ahead", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    await pats(f, "at 9:10", atTime(9, 10));
    await clockTo(f, at(9, 9));
    // The one ahead told of it a moment ago, and this one looks now.
    await f.t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("taskReminders").collect()) await ctx.db.patch("taskReminders", _id, { toldUntil: at(9, 10) });
    });
    await look(f);
    await clockTo(f, at(12));
    expect(got()).toEqual([]);
  });

  it("is one notice for the last hour after the service was out, and none for what was due before", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    for (const [hour, minute] of [[7, 0], [9, 0], [10, 59], [11, 1]]) await pats(f, `${hour}:${minute}`, atTime(hour, minute));
    // 11:40 in New York.
    await pats(f, "in the west", { ...atTime(8, 40), timeZone: "America/Los_Angeles" });
    await clockTo(f, at(11, 59), true);
    await clockTo(f, at(15));
    expect(got()).toEqual(["Mon 12:00 on 1: 2 Tasks are due"]);
    // As long as the later one is worth it.
    expect(service.got[0].options.TTL).toBe((WORTH_FOR.due - 20 * MINUTE) / 1000);
  });

  it("is not lost when it is turned on once more, from another device", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    await clockTo(f, at(9, 1));
    // The look at 9:15 tells of it.
    await pats(f, "at 9:04", atTime(9, 4));
    await clockTo(f, at(9, 10));
    await settle(f, "pat", { atTime: true });
    await clockTo(f, at(12));
    expect(got()).toEqual(["Mon 9:15 on 1: A Task is due"]);
  });

  it("is at its moment on the clocks that are furthest apart", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    // 9:07 in New York is 14:07 UTC.
    await pats(f, "furthest ahead", { dueDay: TODAY + 1, dueMinutes: 4 * 60 + 7, timeZone: "Pacific/Kiritimati" });
    await pats(f, "furthest behind", { dueDay: TODAY, dueMinutes: 2 * 60 + 7, timeZone: "Etc/GMT+12" });
    await clockTo(f, at(23));
    expect(got()).toEqual(["Mon 9:07 on 1: 2 Tasks are due"]);
  });

  it("comes to everyone while a Task of any day is on a clock that nobody knows", async () => {
    const f = await family();
    for (const who of ["pat", "sam"] as const) await settle(f, who, { ...MORNING, atTime: true });
    // The page shows such a one by its day alone (dueIn).
    for (const assigneeId of [f.ids.pat, undefined]) await pats(f, "unknown", { assigneeId, dueDay: TODAY + 90, dueMinutes: 60, timeZone: "Mars/Olympus" });
    await pats(f, "pats", atTime(9, 7));
    await put(f, "sams", { ownerId: f.ids.pat, assigneeId: f.ids.sam, shownTo: "everyone", ...atTime(9, 7) });
    await clockTo(f, at(10));
    expect(got()).toEqual([1, 2].map((n) => `Mon 7:30 on ${n}: A Task is due today`).concat([1, 2].map((n) => `Mon 9:07 on ${n}: A Task is due`)));
  });

  it("is an hour later on the night that skips it, and at the first of two on the night that has it twice", async () => {
    // The third: five minutes before the clock shows one o'clock again.
    for (const [day, hour, expected] of [[Date.UTC(2027, 2, 14), 2.5, 3.5 + 4], [Date.UTC(2027, 10, 7), 1.5, 1.5 + 4], [Date.UTC(2027, 10, 7), 1 + 55 / 60, 1 + 55 / 60 + 4]] as const) {
      service.got = [];
      vi.setSystemTime(day);
      const f = await family();
      await settle(f, "pat", { atTime: true });
      await pats(f, "at night", { dueDay: day / DAY, dueMinutes: hour * 60, timeZone: NY });
      await clockTo(f, day + 12 * HOUR);
      expect(service.got.map(({ at: time }) => time)).toEqual([day + expected * HOUR]);
    }
  });
});

describe("a Task that is given to a Member", () => {
  it("is told a minute later, to them alone, and not when they turned it off", async () => {
    const f = await family();
    const taskId = await add(f, "pat", { assigneeId: f.ids.sam });
    await clockTo(f, at(7));
    expect(got()).toEqual(["Mon 6:01 on 2: A Task was given to you"]);
    expect(messages()[0]).toMatchObject({ body: "Open the app to see it.", url: `/tasks/task/${taskId}` });
    await settle(f, "sam", { onGiven: false });
    await add(f, "pat", { assigneeId: f.ids.sam });
    await clockTo(f, at(8));
    await settle(f, "sam", { onGiven: true });
    // By a change too.
    const later = await add(f, "pat");
    await change(f, "pat", later, { assigneeId: f.ids.sam });
    await clockTo(f, at(9));
    expect(got().slice(1)).toEqual(["Mon 8:01 on 2: A Task was given to you"]);
  });

  it("and becomes a Chore is told once, at the time of the Chore, and not as a Task", async () => {
    const f = await family();
    const make = async (taskId: string, dueAt?: number) =>
      await f.as.pat.mutation(api.tasks.makeChore, { taskId, version: 1, shownTo: "everyone", title: "Bins", points: 5, dueAt, timeZone: NY });
    await settle(f, "sam", MORNING);
    // Given a moment ago, and due today at ten.
    const given = await add(f, "pat", { assigneeId: f.ids.sam, ...atTime(10) });
    await make(given, at(10));
    // One that has no time as a Chore.
    await make(await add(f, "pat", { assigneeId: f.ids.sam, ...atTime(11) }));
    await clockTo(f, at(6, 0, 1));
    expect(service.got.map(({ at: time, endpoint }) => [time, endpoint])).toEqual([[at(10), endpointOf(DEVICES.sam)]]);
    expect(messages()[0].url).toMatch(/^\/chores/);
  });

  it("is told once with all others of that minute", async () => {
    const f = await family();
    const first = await add(f, "pat", { assigneeId: f.ids.sam });
    for (let i = 0; i < 4; i++) await add(f, i % 2 ? "alex" : "pat", { assigneeId: f.ids.sam });
    await clockTo(f, at(6) + MINUTE / 2);
    // Taken away and given again.
    await change(f, "pat", first, { assigneeId: f.ids.robin });
    await change(f, "pat", first, { assigneeId: f.ids.sam });
    await add(f, "alex", { assigneeId: f.ids.sam });
    await clockTo(f, at(6, 2));
    expect(got()).toEqual(["Mon 6:01 on 2: 6 Tasks were given to you"]);
    await add(f, "alex", { assigneeId: f.ids.sam });
    await clockTo(f, at(7));
    expect(got().slice(1)).toEqual(["Mon 6:03 on 2: A Task was given to you"]);
  });

  it("is not told to whoever gave it: themselves, or by a yes to a Child who asked", async () => {
    const f = await family();
    await add(f, "pat", { assigneeId: f.ids.pat });
    expect(await f.as.sam.mutation(api.tasks.add, { ...MILK, assigneeId: f.ids.pat })).toMatchObject({ status: "proposed" });
    await approve(f);
    expect(await f.as.sam.mutation(api.tasks.add, { ...MILK, assigneeId: f.ids.alex })).toMatchObject({ status: "proposed" });
    await clockTo(f, at(7));
    expect(got()).toEqual([]);
    // Pat says yes, and it is for Alex.
    await approve(f);
    const taskId = await add(f, "sam", { assigneeId: f.ids.sam });
    await f.as.sam.mutation(api.tasks.change, { taskId, version: 1, ...MILK, assigneeId: f.ids.pat });
    await approve(f);
    await clockTo(f, at(8));
    expect(got()).toEqual(["Mon 7:01 on 3: A Task was given to you"]);
  });

  it("is not told again with its next one, or when it is changed or opened again", async () => {
    const f = await family();
    const taskId = await add(f, "pat", { assigneeId: f.ids.sam, dueDay: TODAY, repeats: { every: "day", from: "due", timeZone: NY } });
    await clockTo(f, at(7));
    await change(f, "pat", taskId, { title: "Buy bread" });
    await f.as.sam.mutation(api.tasks.tick, { taskId, done: true });
    await f.as.sam.mutation(api.tasks.tick, { taskId, done: false });
    await f.as.sam.mutation(api.tasks.tick, { taskId, done: true });
    await clockTo(f, at(8));
    expect(got()).toHaveLength(1);
  });

  const QUIET: Record<string, (f: Family, taskId: Id<"tasks">) => Promise<unknown>> = {
    "is done": (f, taskId) => f.as.sam.mutation(api.tasks.tick, { taskId, done: true }),
    "is deleted": async (f, taskId) => f.as.pat.mutation(api.tasks.remove, { taskId, version: 1 }),
    "is taken back": (f, taskId) => change(f, "pat", taskId, { assigneeId: undefined }),
    "is hidden from them": (f, taskId) => f.t.run(async (ctx) => await ctx.db.patch("tasks", taskId, { shownTo: "owner" })),
    "is of an Area that is Off for them": (f) => setAccess(f, "sam", "off"),
    "comes when they turn it off": (f) => settle(f, "sam", { onGiven: false }),
    "goes with them, who were removed": (f) => f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam }),
  };
  for (const [when, happens] of Object.entries(QUIET)) {
    it(`is not told when it ${when} in that minute, or before the next try`, async () => {
      for (const isLate of [false, true]) {
        service.got = [];
        vi.setSystemTime(at(6));
        const f = await family();
        const taskId = await add(f, "pat", { assigneeId: f.ids.sam });
        if (isLate) {
          service.status.set(endpointOf(DEVICES.sam), 503);
          await clockTo(f, at(6, 1));
        }
        await happens(f, taskId);
        service.status.clear();
        await clockTo(f, at(7));
        expect([isLate, got()]).toEqual([isLate, []]);
      }
    });
  }

  it("given to somebody else in the same minute is told to that one alone", async () => {
    const f = await family();
    const taskId = await add(f, "pat", { assigneeId: f.ids.sam });
    await change(f, "pat", taskId, { assigneeId: f.ids.robin });
    await clockTo(f, at(7));
    expect(got()).toEqual(["Mon 6:01 on 4: A Task was given to you"]);
  });

  const taken = async (f: Family) => await f.t.run(async (ctx) => await ctx.db.query("taskTaken").collect());

  it("by mistake and taken back within a minute tells nobody, whoever had it or if it was Anyone's", async () => {
    const f = await family();
    const sams = await put(f, "sams", { ownerId: f.ids.pat, assigneeId: f.ids.sam, shownTo: "everyone" });
    const anyones = await put(f, "anyones", { ownerId: f.ids.pat, shownTo: "everyone" });
    // By way of a third one, and twice.
    for (const assigneeId of [f.ids.robin, f.ids.alex, f.ids.sam, f.ids.robin, f.ids.sam]) await change(f, "pat", sams, { assigneeId });
    for (const assigneeId of [f.ids.robin, undefined]) await change(f, "pat", anyones, { assigneeId });
    await clockTo(f, at(7));
    expect(got()).toEqual([]);
    expect(await taken(f)).toEqual([]);
  });

  it("is told to whoever had it once, but not a minute ago, or had another one", async () => {
    const f = await family();
    const taskId = await put(f, "sams", { ownerId: f.ids.pat, assigneeId: f.ids.sam, shownTo: "everyone" });
    await change(f, "pat", taskId, { assigneeId: f.ids.robin });
    await add(f, "pat", { assigneeId: f.ids.sam });
    await clockTo(f, at(6, 2));
    expect(got()).toEqual(["Mon 6:01 on 4: A Task was given to you", "Mon 6:01 on 2: A Task was given to you"]);
    expect(await taken(f)).toEqual([]);
    // A minute is over, also when the job that forgets it got lost.
    await f.t.run(async (ctx) => await ctx.db.insert("taskTaken", { taskId, memberId: f.ids.sam }));
    vi.setSystemTime(at(6, 4));
    await change(f, "pat", taskId, { assigneeId: f.ids.sam });
    await clockTo(f, at(7));
    expect(got().slice(2)).toEqual(["Mon 6:05 on 2: A Task was given to you"]);
    expect(await taken(f)).toEqual([]);
  });

  it("is told to whoever has it again and was never told of it", async () => {
    const f = await family();
    const taskId = await add(f, "pat", { assigneeId: f.ids.sam });
    await clockTo(f, at(6) + 50_000);
    await change(f, "pat", taskId, { assigneeId: undefined });
    await clockTo(f, at(6) + 70_000);
    expect(got()).toEqual([]);
    await change(f, "pat", taskId, { assigneeId: f.ids.sam });
    await clockTo(f, at(7));
    expect(got()).toEqual(["Mon 6:02 on 2: A Task was given to you"]);
  });

  it("leaves nothing for someone without a device, or while the Family has no push", async () => {
    const f = await family();
    await f.as.sam.mutation(api.push.unsubscribe, { endpoint: endpointOf(DEVICES.sam) });
    const taskId = await add(f, "pat", { assigneeId: f.ids.sam });
    await change(f, "pat", taskId, { assigneeId: undefined });
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    await change(f, "pat", await add(f, "pat", { assigneeId: f.ids.robin }), { assigneeId: undefined });
    expect(await taken(f)).toEqual([]);
    expect(await rows(f)).toEqual([]);
    expect(await jobs(f)).toEqual([]);
  });
});

describe("what a notice shows", () => {
  it("has no title unless the Member asks for it, and then no more than fits", async () => {
    const f = await family();
    await settle(f, "pat", { ...MORNING, atTime: true });
    await settle(f, "sam", { ...MORNING, showTitles: true });
    const many = ["Call the school", `${"Paint the shed and the fence ".repeat(3)}`, `!${"🦊".repeat(80)}`, "Buy bread", "Sweep"];
    for (const who of ["pat", "sam"] as const) for (const title of many) await pats(f, "x", { title, assigneeId: f.ids[who] });
    await clockTo(f, at(8));
    const said = Object.fromEntries(service.got.map(({ endpoint, payload }) => [endpoint.split("/").at(-1), (JSON.parse(payload) as Message).body]));
    expect(said).toEqual({ 1: "Open the app to see them.", 2: `Call the school, Paint the shed and the fence Paint the shed and the fence Pa…, !${"🦊".repeat(29)}…, and 2 more` });
  });

  it("leaves no title, note or name in a job that Convex keeps, whatever the Member asked for", async () => {
    const f = await family();
    await settle(f, "sam", { ...MORNING, atTime: true, showTitles: true });
    await put(f, "sams", { ownerId: f.ids.pat, assigneeId: f.ids.sam, shownTo: "everyone", ...atTime(9, 7) });
    // Given, so that all three are there, and each is tried twice.
    await add(f, "pat", { assigneeId: f.ids.sam });
    service.status.set(endpointOf(DEVICES.sam), 503);
    for (const time of [at(6, 1), at(7, 30), at(9, 7)]) {
      await clockTo(f, time);
      service.status.clear();
      await clockTo(f, time + MINUTE);
      service.status.set(endpointOf(DEVICES.sam), 503);
    }
    expect(messages().map(({ body }) => body)).toEqual(["Buy milk", "Title-of-sams", "Title-of-sams"]);
    const kept = JSON.stringify(await jobs(f));
    expect(kept).toContain("pushNode");
    expect(kept).not.toMatch(/Title|Notes|milk|Sam|Pat|due today|given to you/);
  });

  it("is only on the devices of the Member it is for: a tablet belongs to who turned it on last", async () => {
    const f = await family();
    await settle(f, "pat", { ...MORNING, showTitles: true });
    await pats(f, "today");
    // The tablet that Pat had is Sam's now.
    await f.as.sam.mutation(api.push.subscribe, device(DEVICES.pat));
    await clockTo(f, at(12));
    expect(got()).toEqual([]);
    // Nor is it kept for later than its hour.
    await f.as.pat.mutation(api.push.subscribe, device(DEVICES.pat));
    await clockTo(f, at(20));
    expect(got()).toEqual([]);
  });
});

describe("a push service that is busy, or gives no answer", () => {
  it("gets it again for the devices that missed it, and for those alone", async () => {
    const f = await family();
    await f.as.pat.mutation(api.push.subscribe, device(9));
    await settle(f, "pat", MORNING);
    await pats(f, "today");
    service.status.set(endpointOf(9), 503);
    await clockTo(f, at(7, 30));
    service.status.clear();
    await clockTo(f, at(12));
    expect(service.got.map(({ at: time, endpoint }) => [time - at(7, 30), endpoint.split("/").at(-1)])).toEqual([[0, "1"], [RETRY_AFTER_MS, "9"]]);
  });

  // Whether it has the message, nobody knows. A second one is the smaller fault
  // at the time of a Task, and none for the others, which the list says too.
  it("has it once more at the time of a Task, with a tag that shows one of the two, and not for the others", async () => {
    const f = await family();
    await settle(f, "sam", { ...MORNING, atTime: true });
    await put(f, "sams", { ownerId: f.ids.pat, assigneeId: f.ids.sam, shownTo: "everyone", ...atTime(9, 7) });
    await add(f, "pat", { assigneeId: f.ids.sam });
    service.status.set(endpointOf(DEVICES.sam), "none");
    await clockTo(f, at(12));
    const tags = messages().map(({ tag }) => tag.replace(/-\d+$/, ""));
    expect(tags).toEqual(["tasks-given", "tasks-morning", ...Array(MAX_ATTEMPTS).fill("tasks-due")]);
    expect(new Set(messages().slice(2).map(({ tag }) => tag)).size).toBe(1);
  });

  it("keeps it for a phone that is off as long as it is worth something, and wakes a phone only at the time of a Task", async () => {
    const f = await family();
    await settle(f, "sam", { ...MORNING, atTime: true });
    await put(f, "sams", { ownerId: f.ids.pat, assigneeId: f.ids.sam, shownTo: "everyone", ...atTime(9, 7) });
    await add(f, "pat", { assigneeId: f.ids.sam });
    await clockTo(f, at(12));
    expect(service.got.map(({ options }) => [options.TTL, options.urgency])).toEqual([
      [(WORTH_FOR.given - GIVEN_AFTER) / 1000, undefined],
      [WORTH_FOR.morning / 1000, undefined],
      [WORTH_FOR.due / 1000, "high"],
    ]);
  });

  it("gets nothing any more once it is not worth it", async () => {
    const f = await family();
    await settle(f, "pat", { ...MORNING, atTime: true });
    await pats(f, "at 9:07", atTime(9, 7));
    await pats(f, "today");
    const send = async (time: number, tasks: { kind: "morning"; day: number } | { kind: "due"; after: number; until: number }) => {
      vi.setSystemTime(time);
      await f.t.action(internal.pushNode.send, { memberIds: [f.ids.pat], tasks });
      return service.got.length;
    };
    const due = { kind: "due", after: at(9), until: at(9, 7) } as const;
    expect(await send(at(10, 6), due)).toBe(1);
    expect(await send(at(10, 7), due)).toBe(1);
    expect(await send(at(10, 29), { kind: "morning", day: TODAY })).toBe(2);
    expect(await send(at(10, 30), { kind: "morning", day: TODAY })).toBe(2);
  });
});

describe("what it costs", () => {
  const names = async (f: Family) => (await jobs(f)).map(({ name }) => name);

  it("is no job where nothing is to be told, or nobody to tell", async () => {
    const f = await family();
    await f.as.sam.mutation(api.push.unsubscribe, { endpoint: endpointOf(DEVICES.sam) });
    for (const who of ["pat", "sam"] as const) await settle(f, who, { ...MORNING, atTime: true });
    await settle(f, "robin", { onGiven: false });
    await pats(f, "tomorrow", atTime(9, 7, TODAY + 1));
    await pats(f, "sams", { assigneeId: f.ids.sam, ...atTime(9, 7) });
    await add(f, "pat", { assigneeId: f.ids.robin });
    await clockTo(f, at(12));
    expect(await names(f)).toEqual([]);
    // Nor while the Family has no push.
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    await clockTo(f, at(12, 0, 1));
    expect(await names(f)).toEqual([]);
  });

  // How many documents the look at eight reads, when each of the four Members has one
  // Task that is due then, and so many others over some days, from today on or from
  // another day: half of them with a time in the afternoon, on two clocks, and one in
  // five for Anyone.
  const readsOfALook = async (settings: Partial<ReminderSettings>, others: number, days: number, from = TODAY) => {
    vi.setSystemTime(at(6));
    const f = await family();
    const members = (Object.keys(DEVICES) as Person[]).map((who) => f.ids[who]);
    for (const who of Object.keys(DEVICES) as Person[]) await settle(f, who, settings);
    for (const [i, memberId] of members.entries()) await put(f, `due ${i}`, { ownerId: f.ids.pat, assigneeId: memberId, shownTo: "everyone", ...atTime(8) });
    for (let i = 0; i < others; i++) {
      const memberId = members[i % 4];
      const whose = i % 5 === 0 ? { ownerId: memberId } : { ownerId: f.ids.pat, assigneeId: memberId, shownTo: "everyone" };
      const time = { dueMinutes: 12 * 60 + ((i * 7) % 720), timeZone: i % 3 === 0 ? "Pacific/Kiritimati" : NY };
      await put(f, `${i}`, { ...whose, dueDay: from + (i % days), ...(i % 8 < 4 && time) });
    }
    vi.setSystemTime(at(8));
    return await f.t.run(async (ctx) => {
      await lookForDue(ctx);
      return (await ctx.meta.getTransactionMetrics()).documentsRead.used;
    });
  };

  it("is as little to read with 500 open Tasks as with 50, and as with none but for one on each clock", { timeout: 60_000 }, async () => {
    expect(await readsOfALook({ atTime: true }, 0, 1)).toBe(28);
    // Two clocks more in some lists, three in others.
    expect(await readsOfALook({ atTime: true }, 50, 2)).toBe(37);
    expect(await readsOfALook({ atTime: true }, 500, 2)).toBe(40);
    // Once a day the morning reads what is due on that day, and not the days around it.
    expect(await readsOfALook({ ...MORNING, atTime: true }, 500, 14, TODAY - 7)).toBe(108);
  });

  it("reads the Members once for all, and not where nothing is due", async () => {
    // A Member more is one document more for each time that they are read.
    const withMoreMembers = async (others: number, isDue: boolean) => {
      vi.setSystemTime(at(6));
      const f = await family();
      for (const who of ["pat", "sam", "alex"] as const) {
        await settle(f, who, { atTime: true });
        if (isDue) await put(f, who, { ownerId: f.ids.pat, assigneeId: f.ids[who], shownTo: "everyone", ...atTime(8) });
      }
      for (let i = 0; i < others; i++) await f.t.run(async (ctx) => await ctx.db.insert("members", { name: `Marlowe ${i}`, email: `marlowe${i}@example.com`, role: "child" }));
      vi.setSystemTime(at(8));
      return await f.t.run(async (ctx) => {
        await lookForDue(ctx);
        return (await ctx.meta.getTransactionMetrics()).documentsRead.used;
      });
    };
    expect((await withMoreMembers(5, true)) - (await withMoreMembers(0, true))).toBe(5);
    expect((await withMoreMembers(5, false)) - (await withMoreMembers(0, false))).toBe(0);
  });

  it("is one job for a minute at which many are due, and one for all that is given in a minute", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    for (const key of ["a", "b", "c"]) await pats(f, key, atTime(9, 20));
    await clockTo(f, at(9, 15));
    expect(await names(f)).toEqual(["taskReminders:due"]);
    const given = [await add(f, "pat", { assigneeId: f.ids.alex }), await add(f, "pat", { assigneeId: f.ids.alex })];
    expect(await names(f)).toEqual(["taskReminders:due", "taskReminders:given"]);
    for (const taskId of given) await change(f, "pat", taskId, { assigneeId: undefined });
    await clockTo(f, at(9, 17));
    expect(await names(f)).toEqual(["taskReminders:due", "taskReminders:given"]);
  });

  // Were each to set those of the minutes after it, they would double each minute.
  it("is one job for each minute at which one is due: a job sets no others", async () => {
    const f = await family();
    await settle(f, "pat", { atTime: true });
    for (const minute of [16, 17, 18, 19]) await pats(f, `at 9:${minute}`, atTime(9, minute));
    await clockTo(f, at(9, 20));
    expect(got()).toHaveLength(4);
    expect((await names(f)).filter((name) => name === "taskReminders:due")).toHaveLength(4);
  });
});

describe("after a Backup is restored", () => {
  const backUp = async (f: Family) => await f.t.run(async (ctx) => ({ rows: await ctx.db.query("taskReminders").collect() }));
  // Into the same deployment, which keeps the jobs set after the Backup.
  const restore = async (f: Family, backup: Awaited<ReturnType<typeof backUp>>) =>
    await f.t.run(async (ctx) => {
      for (const { _id, _creationTime, ...row } of backup.rows) await ctx.db.replace("taskReminders", _id, row);
    });

  it("what was told already is not told again, by the command that sets the others again", async () => {
    const f = await family();
    await settle(f, "pat", { ...MORNING, atTime: true });
    await pats(f, "at 7:40", atTime(7, 40));
    await pats(f, "at 9:07", atTime(9, 7));
    await add(f, "alex", { assigneeId: f.ids.pat });
    const backup = await backUp(f);
    await clockTo(f, at(7, 44));
    expect(got()).toHaveLength(3);
    await restore(f, backup);
    await f.t.mutation(internal.push.resyncReminders, {});
    await clockTo(f, at(23));
    // And what is still to come is.
    expect(got().slice(3)).toEqual(["Mon 9:07 on 1: A Task is due"]);
  });

  it("nothing of more than an hour ago is told again, were the command forgotten", async () => {
    const f = await family();
    await settle(f, "pat", { ...MORNING, atTime: true });
    await pats(f, "at 7:40", atTime(7, 40));
    await add(f, "alex", { assigneeId: f.ids.pat });
    const backup = await backUp(f);
    await clockTo(f, at(8, 41));
    expect(got()).toHaveLength(3);
    await restore(f, backup);
    await clockTo(f, at(23));
    expect(got()).toHaveLength(3);
    // One that waited to be told, and lost its job, does not hold up the next.
    await add(f, "alex", { assigneeId: f.ids.pat });
    await clockTo(f, at(23, 30));
    expect(got().slice(3)).toEqual(["Mon 23:01 on 1: A Task was given to you"]);
  });

  it("nothing is sent from a deployment for made-up data, where a drill puts the Family's for a while", async () => {
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    const f = await family();
    // Before the next look too.
    await pats(f, "at 6:05", atTime(6, 5));
    await settle(f, "pat", { ...MORNING, atTime: true });
    await pats(f, "at 9:07", atTime(9, 7));
    await clockTo(f, at(12));
    expect(got()).toEqual([]);
    expect(await jobs(f)).toEqual([]);
  });
});

describe("what a Member settles", () => {
  it("is theirs alone, and changes what they say of it and no more", async () => {
    const f = await family();
    expect(await settle(f, "pat", MORNING)).toEqual({ ...MORNING, atTime: false, onGiven: true, showTitles: false, hasDevice: true });
    await settle(f, "pat", { atTime: true });
    await settle(f, "pat", { onGiven: false });
    await settle(f, "pat", { showTitles: true });
    expect(await settings(f, "pat")).toEqual({ ...MORNING, atTime: true, onGiven: false, showTitles: true, hasDevice: true });
    expect(await settings(f, "alex")).toMatchObject({ morningMinutes: null, atTime: false, onGiven: true, showTitles: false });
    await settle(f, "pat", { morningMinutes: null });
    expect(await settings(f, "pat")).toEqual({ morningMinutes: null, timeZone: undefined, atTime: true, onGiven: false, showTitles: true, hasDevice: true });
    expect(await rows(f)).toHaveLength(1);
  });

  it("is a time in the morning, on a quarter of an hour, in a time zone", async () => {
    const f = await family();
    expect([MORNINGS[0], MORNINGS.at(-1), MORNINGS.length]).toEqual([4 * 60, 12 * 60, 33]);
    for (const morningMinutes of [7 * 60 + 31, 3 * 60 + 45, 12 * 60 + 15, -15, 7.5, NaN]) {
      expect([morningMinutes, await refusal(settle(f, "pat", { ...MORNING, morningMinutes }))]).toEqual([morningMinutes, "That is not a time in the morning"]);
    }
    for (const timeZone of [undefined, "", "Mars/Olympus"]) expect(await refusal(settle(f, "pat", { ...MORNING, timeZone }))).toBe("That is not a time zone");
    expect(await rows(f)).toEqual([]);
  });

  it("is a Child's to settle too, also with Access See, and says whether a device can show one", async () => {
    const f = await family();
    await setAccess(f, "sam", "see");
    await f.as.sam.mutation(api.push.unsubscribe, { endpoint: endpointOf(DEVICES.sam) });
    expect(await settle(f, "sam", { atTime: true })).toMatchObject({ atTime: true, hasDevice: false });
  });

  it("goes with a Member who is removed", async () => {
    const f = await family();
    await settle(f, "sam", MORNING);
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    expect(await rows(f)).toEqual([]);
  });
});
