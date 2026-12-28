// The Reminder of the Family Meeting, from the switch to what the push service gets, on a
// clock that each test moves. The push service is a stand-in: nothing here is sent. All
// Members and Agenda Items are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { Caller } from "./lib/access";
import type { AccessLevel } from "./lib/accessRules";
import { changeMeetingReminder, readMeetingReminder } from "./lib/meetingReminders";
import { NO_AGENT } from "./lib/meetings";
import { dayOf } from "./lib/repeat";
import { MAX_ATTEMPTS, RETRY_AFTER_MS } from "./pushNode";
import { everybody, NOBODY, refusal, type Family, type Person } from "./test.tasks";

// A status is what it answers a device with; "none" is no answer at all, though it has the
// message.
const service = vi.hoisted(() => ({ got: [] as { at: number; endpoint: string; payload: string; options: Record<string, unknown> }[], tries: [] as number[], status: new Map<string, number | "none">() }));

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
        service.tries.push(Date.now());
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
// Sunday, January 10, 2027, in New York, from midnight on.
const SUNDAY = Date.UTC(2027, 0, 10, 5);
const TODAY = dayOf(SUNDAY, NY);
const at = (hour: number, minute = 0, day = 0) => SUNDAY + day * DAY + hour * HOUR + minute * MINUTE;

const endpointOf = (n: number) => `https://fcm.googleapis.com/fcm/send/${n}`;
const device = (n: number) => ({ endpoint: endpointOf(n), p256dh: "B" + "A".repeat(85) + "Q", auth: "a".repeat(21) + "w" });
const DEVICES: Record<Person, number> = { pat: 1, sam: 2, alex: 3, robin: 4 };

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: at(12) });
  vi.stubEnv("VAPID_PUBLIC_KEY", "public-key");
  vi.stubEnv("VAPID_PRIVATE_KEY", "private-key");
  vi.stubEnv("VAPID_SUBJECT", "https://family.example.org");
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/-word|fcm/i);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  service.got = [];
  service.tries = [];
  service.status.clear();
});

type Time = { weekday?: number; minutes?: number; timeZone?: string };
const setDay = async (f: Family, { weekday = 0, minutes = 17 * 60, timeZone = NY }: Time = {}) => {
  const version = (await f.as.pat.query(api.meetings.agenda, {})).days?.version ?? 0;
  await f.as.pat.mutation(api.meetings.setDay, { weekday, minutes, timeZone, version });
};
const leaveOut = async (f: Family, day: number, isLeftOut = true) => await f.as.pat.mutation(api.meetings.leaveOut, { day, isLeftOut });
const turn = async (f: Family, who: Person, isOn: boolean) => await f.as[who].mutation(api.meetingReminders.change, { isOn });
const setAccess = async (f: Family, who: "sam" | "robin", level: AccessLevel) => await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids[who] }, area: "meetings", level });

// Everyone has a device with notifications on, and there is a Meeting on Sundays at five.
async function family(time: Time | null = {}): Promise<Family> {
  const f = await everybody();
  for (const [person, n] of Object.entries(DEVICES)) await f.as[person as Person].mutation(api.push.subscribe, device(n));
  if (time) await setDay(f, time);
  return f;
}
// The same, and Pat wants the Reminder.
async function reminded(time: Time = {}): Promise<Family> {
  const f = await family(time);
  await turn(f, "pat", true);
  return f;
}
const rows = async (f: Family) => await f.t.run(async (ctx) => await ctx.db.query("meetingReminders").collect());
// A Meeting as it is in the database.
const held = async (f: Family, startedAt: number, over: Partial<Doc<"meetings">> = {}) =>
  await f.t.run(async (ctx) => await ctx.db.insert("meetings", { kind: "family", startedAt, lastChangeAt: startedAt, current: "=end", step: 1, ...over }));

const jobs = async (f: Family) => await f.t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
const pending = async (f: Family) => (await jobs(f)).filter((job) => job.state.kind === "pending");
const names = async (f: Family) => (await jobs(f)).map(({ name }) => name.replace(/\.js|\.ts/, ""));
const look = async (f: Family) => await f.t.mutation(internal.taskReminders.look, {});

// Moves the clock, looks on each quarter of an hour, and runs each job at the moment that
// it is due. Without looks, the service is out.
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

// Goes on to a later time, past looks that have nothing to do with the test.
async function skipTo(f: Family, time: number) {
  expect(await pending(f)).toEqual([]);
  vi.setSystemTime(time);
}

const clock = (time: number) => new Date(time).toLocaleString("en-US", { timeZone: NY, weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h23" }).replace(/,? 0?/, " ");
type Message = { title: string; body: string; url: string; tag: string };
const messages = () => service.got.map(({ payload }) => JSON.parse(payload.replaceAll("\u202f", " ")) as Message);
// What the push service got: "Sun 16:00 on 1: Family Meeting at 5:00 PM".
const got = () => service.got.map(({ at: time, endpoint }, i) => `${clock(time)} on ${endpoint.split("/").at(-1)}: ${messages()[i].title}`);
const AT_FIVE = "Family Meeting at 5:00 PM";

describe("on the day that it goes live", () => {
  it("nobody gets anything, with the rows that are stored today", { timeout: 60_000 }, async () => {
    // Every row of the tables as a Family has them before this: a day, an agenda, a Meeting
    // of last week, devices, and Reminders of Tasks. None is about this Reminder.
    const f = await family();
    await f.as.sam.mutation(api.meetings.add, { text: "sam-word", shownTo: "everyone" });
    await held(f, at(17, 0, -7), { endedAt: at(18, 0, -7) });
    for (const who of ["pat", "sam", "alex", "robin"] as const) await f.as[who].mutation(api.taskReminders.change, { atTime: true, morningMinutes: 450, timeZone: NY });
    service.got = [];
    await clockTo(f, at(23));
    await skipTo(f, at(12, 0, 7));
    await clockTo(f, at(23, 0, 7));
    expect(got()).toEqual([]);
    expect(await rows(f)).toEqual([]);
    // The look sees that a Meeting is near, and tells nobody.
    expect((await names(f)).filter((name) => name.startsWith("pushNode"))).toEqual([]);
    for (const who of ["pat", "sam", "alex", "robin"] as const) expect(await f.as[who].query(api.meetingReminders.settings, {})).toEqual({ isOn: false, hasDevice: true, hasDay: true });
  });
});

describe("the Reminder of the Family Meeting", () => {
  it("goes out once, an hour before, to each device of whoever wants it, and to nobody else", { timeout: 60_000 }, async () => {
    const f = await reminded();
    await f.as.pat.mutation(api.push.subscribe, device(9));
    await turn(f, "sam", true);
    // Each look of a week.
    await clockTo(f, at(12, 0, 7));
    expect(got().sort()).toEqual([`Sun 16:00 on 1: ${AT_FIVE}`, `Sun 16:00 on 2: ${AT_FIVE}`, `Sun 16:00 on 9: ${AT_FIVE}`]);
    // And the next week again.
    await clockTo(f, at(23, 0, 7));
    expect(got().slice(3).sort()).toEqual([`Sun 16:00 on 1: ${AT_FIVE}`, `Sun 16:00 on 2: ${AT_FIVE}`, `Sun 16:00 on 9: ${AT_FIVE}`]);
  });

  it("is worth nothing once the Meeting begins, and reaches a phone that sleeps", async () => {
    await clockTo(await reminded(), at(20));
    // The seconds up to five. The two jobs before it take a millisecond each.
    expect(service.got.map(({ options }) => [options.TTL, options.urgency])).toEqual([[3599, "high"]]);
  });

  it("says when, and is the same whatever is on the agenda", async () => {
    const f = await reminded();
    await clockTo(f, at(20));
    const [plain] = messages();
    expect(plain).toEqual({ title: AT_FIVE, body: "If you would like to talk about something, you can put it on the agenda.", url: "/meetings/today", tag: `meeting-${TODAY}` });
    for (const shownTo of ["everyone", "parents"] as const) await f.as.sam.mutation(api.meetings.add, { text: "sam-word", shownTo });
    // What is for the Parents first has a notice of its own (meetings.test.ts).
    await clockTo(f, at(21));
    await skipTo(f, at(12, 0, 7));
    service.got = [];
    await clockTo(f, at(20, 0, 7));
    expect(messages()).toEqual([{ ...plain, tag: `meeting-${TODAY + 7}` }]);
  });

  it.each([
    ["on no quarter of an hour", { minutes: 17 * 60 + 5 }, "Sun 16:15 on 1: Family Meeting at 5:05 PM"],
    ["a minute after a look", { minutes: 17 * 60 + 1 }, "Sun 16:15 on 1: Family Meeting at 5:01 PM"],
    ["just after midnight", { weekday: 1, minutes: 20 }, "Sun 23:30 on 1: Family Meeting at 12:20 AM"],
    ["at midnight", { weekday: 1, minutes: 0 }, "Sun 23:00 on 1: Family Meeting at 12:00 AM"],
    // Five in the evening in Paris is eleven in the morning in New York.
    ["by the clock of the Family, wherever the device is", { weekday: 1, timeZone: "Europe/Paris" }, "Mon 10:00 on 1: Family Meeting at 5:00 PM"],
  ])("comes at the first look of the last hour: a Meeting %s", async (_name, time, notice) => {
    const f = await reminded(time);
    await clockTo(f, at(12, 0, 2));
    expect(got()).toEqual([notice]);
  });

  it("keeps to the wall clock over both changes of the clocks", async () => {
    // Summer time begins in New York on March 14 and ends on November 7, both a Sunday.
    for (const [sunday, zone] of [[Date.UTC(2027, 2, 14, 5), "summer"], [Date.UTC(2027, 10, 7, 4), "winter"]] as const) {
      service.got = [];
      vi.setSystemTime(sunday - 6 * DAY);
      const f = await reminded();
      vi.setSystemTime(sunday);
      await clockTo(f, sunday + 23 * HOUR);
      expect([zone, got()]).toEqual([zone, [`Sun 16:00 on 1: ${AT_FIVE}`]]);
      expect(service.got[0].options.TTL).toBe(3599);
    }
  });

  it("comes once in the night when an hour comes twice, before the first of the two", async () => {
    // The clocks go back from two to one. Half past one in the first hour is 5:30 UTC.
    const sunday = Date.UTC(2027, 10, 7, 4);
    vi.setSystemTime(sunday - DAY);
    const f = await reminded({ minutes: 60 + 30 });
    await clockTo(f, sunday + 12 * HOUR);
    expect(service.got.map(({ at: time }) => Math.floor((time - Date.UTC(2027, 10, 7, 4, 30)) / 1000))).toEqual([0]);
  });

  it("comes an hour of real time before a Meeting in the night of the change", async () => {
    // At half past two the clocks skip to half past three.
    const sunday = Date.UTC(2027, 2, 14, 5);
    vi.setSystemTime(sunday - DAY);
    const f = await reminded({ minutes: 2 * 60 + 30 });
    await clockTo(f, sunday + 12 * HOUR);
    expect(got()).toEqual(["Sun 1:30 on 1: Family Meeting at 3:30 AM"]);
  });
});

describe("when the Meeting changes", () => {
  const moved = async (when: number, time: Time) => {
    const f = await reminded();
    await clockTo(f, when);
    await setDay(f, time);
    await clockTo(f, at(23, 0, 2));
    return got();
  };

  it.each([
    ["to later that day, before the notice", at(15, 50), { minutes: 18 * 60 }, ["Sun 17:00 on 1: Family Meeting at 6:00 PM"]],
    ["to half an hour later, before the notice", at(15, 50), { minutes: 17 * 60 + 30 }, ["Sun 16:30 on 1: Family Meeting at 5:30 PM"]],
    ["to within the hour", at(15, 50), { minutes: 16 * 60 + 20 }, ["Sun 16:00 on 1: Family Meeting at 4:20 PM"]],
    // There is no look before it begins.
    ["to five minutes from now", at(15, 50), { minutes: 15 * 60 + 55 }, []],
    ["to a time that is over", at(15, 50), { minutes: 9 * 60 }, []],
    ["to later that day, after the notice", at(16, 10), { minutes: 20 * 60 }, [`Sun 16:00 on 1: ${AT_FIVE}`]],
    ["to another day, before the notice", at(15, 50), { weekday: 2 }, [`Tue 16:00 on 1: ${AT_FIVE}`]],
    // It is another Meeting then.
    ["to another day, after the notice", at(16, 10), { weekday: 1 }, [`Sun 16:00 on 1: ${AT_FIVE}`, `Mon 16:00 on 1: ${AT_FIVE}`]],
  ] as const)("it moves %s", async (_name, when, time, notices) => {
    expect(await moved(when, time)).toEqual(notices);
  });

  it("says nothing of one that is left out, and tells of the next", async () => {
    const f = await reminded();
    await leaveOut(f, TODAY);
    await clockTo(f, at(23));
    expect(got()).toEqual([]);
    await skipTo(f, at(12, 0, 7));
    await clockTo(f, at(23, 0, 7));
    expect(got()).toEqual([`Sun 16:00 on 1: ${AT_FIVE}`]);
  });

  it("tells of one that happens after all, while it is still to come", async () => {
    const f = await reminded();
    await leaveOut(f, TODAY);
    await clockTo(f, at(16, 20));
    await leaveOut(f, TODAY, false);
    await clockTo(f, at(23));
    expect(got()).toEqual([`Sun 16:30 on 1: ${AT_FIVE}`]);
  });

  it("says nothing without a day", async () => {
    const f = await reminded();
    await f.as.pat.mutation(api.meetings.clearDay, { version: 1 });
    await clockTo(f, at(23));
    expect(got()).toEqual([]);
    expect(await turn(f, "pat", true)).toEqual({ isOn: true, hasDevice: true, hasDay: false });
  });
});

describe("when the Family meets by itself", () => {
  it.each([
    ["it runs already", { startedAt: at(15, 40) }],
    ["it was held early that day", { startedAt: at(12, 1), endedAt: at(12, 50) }],
  ])("there is no Reminder: %s", async (_name, { startedAt, ...over }) => {
    const f = await reminded();
    await clockTo(f, at(15, 45));
    await held(f, startedAt, over);
    await clockTo(f, at(23));
    expect(got()).toEqual([]);
  });

  it("one that began the day before and still goes on is a Meeting under way", async () => {
    const f = await reminded({ minutes: 30 });
    vi.setSystemTime(at(23, 20, 6));
    await held(f, at(23, 10, 6));
    await clockTo(f, at(5, 0, 7));
    expect(got()).toEqual([]);
  });

  it("one of the day before that is over does not count, nor one that nobody ended", async () => {
    // At eight in the evening it is the next day already by UTC.
    for (const over of [{ endedAt: at(21, 0, -1) }, {}]) {
      service.got = [];
      vi.setSystemTime(at(12));
      const f = await reminded();
      await held(f, at(20, 0, -1), over);
      await clockTo(f, at(23));
      expect(got()).toEqual([`Sun 16:00 on 1: ${AT_FIVE}`]);
    }
  });

  it("one that somebody only started, and left, keeps nobody from the Reminder once it is over", async () => {
    const f = await reminded();
    await skipTo(f, at(9, 0, 7));
    await f.as.sam.mutation(api.familyMeeting.start, {});
    await clockTo(f, at(23, 0, 7));
    expect(got()).toEqual([`Sun 16:00 on 1: ${AT_FIVE}`]);
    // With one line in it, it was held.
    service.got = [];
    await skipTo(f, at(9, 0, 14));
    await f.as.sam.mutation(api.familyMeeting.start, {});
    const { last } = await f.as.sam.query(api.familyMeeting.last, {});
    await f.as.sam.mutation(api.familyMeeting.addLine, { meeting: last!.id, place: "=improve", key: "line-0001", kind: "minute", text: "sam-word" });
    await clockTo(f, at(23, 0, 14));
    expect(got()).toEqual([]);
  });

  it("nothing comes after a Meeting that nobody held", async () => {
    const f = await reminded();
    await clockTo(f, at(15, 59));
    await clockTo(f, at(17), true);
    expect(got()).toEqual([]);
    await clockTo(f, at(12, 0, 2));
    expect(got()).toEqual([]);
  });
});

// A Reminder that did not come, or came at another time, would tell a Child of it (ADR-0023).
describe("when the Parents meet by themselves", () => {
  const all = async (f: Family) => [got(), service.got.map(({ options: { TTL, urgency }, payload }) => [TTL, urgency, payload]), (await rows(f)).map(({ isOn, toldDay }) => [isOn, toldDay]), await names(f)];
  // Pat and Sam want it. The Parents do what they do, and the clock goes on to the evening.
  const evening = async (parents: (f: Family) => Promise<unknown> = async () => {}) => {
    service.got = [];
    vi.setSystemTime(at(12));
    const f = await reminded();
    await turn(f, "sam", true);
    await parents(f);
    await clockTo(f, at(23));
    return await all(f);
  };
  const meets = async (f: Family, from: number, until: number) => {
    await clockTo(f, from);
    await f.as.pat.mutation(api.parentsMeeting.start, {});
    const { id: meeting } = (await f.as.pat.query(api.parentsMeeting.now, {}))!;
    await f.as.pat.mutation(api.parentsMeeting.addLine, { meeting, place: "=improve", key: "line-0001", kind: "minute", text: "pat-word" });
    await clockTo(f, until);
    await f.as.pat.mutation(api.parentsMeeting.end, { meeting });
  };

  it.each([
    ["that day, before the Reminder", at(13), at(13, 50)],
    ["while it goes out", at(15, 40), at(16, 40)],
    ["when the Family Meeting begins", at(16, 50), at(17, 40)],
  ])("the Reminder is the same: %s", { timeout: 60_000 }, async (_name, from, until) => {
    const without = await evening();
    expect(without[0]).toEqual([`Sun 16:00 on 1: ${AT_FIVE}`, `Sun 16:00 on 2: ${AT_FIVE}`]);
    expect(await evening(async (f) => await meets(f, from, until))).toEqual(without);
  });

  it("it does not bring back the Reminder of a day on which the Family met", async () => {
    const family = async (f: Family) => await held(f, at(12, 1), { endedAt: at(12, 50) });
    const without = await evening(family);
    expect(without[0]).toEqual([]);
    expect(await evening(async (f) => (await family(f), await meets(f, at(14), at(14, 30))))).toEqual(without);
  });

  it("there is no Reminder of it, neither with nor without a day for the Family Meeting", async () => {
    const f = await family(null);
    for (const who of ["pat", "sam", "alex"] as const) await turn(f, who, true);
    await meets(f, at(15, 40), at(16, 40));
    await clockTo(f, at(23));
    expect(got()).toEqual([]);
    for (const who of ["pat", "sam"] as const) expect(await f.as[who].query(api.meetingReminders.settings, {})).toEqual({ isOn: true, hasDevice: true, hasDay: false });
  });
});

describe("a job that is late, or runs twice", () => {
  it("tells at the first look after an hour without service, as long as the Meeting is still to come", async () => {
    for (const [back, notices] of [[at(16, 40), [`Sun 16:45 on 1: ${AT_FIVE}`]], [at(16, 50), []], [at(18), []]] as const) {
      service.got = [];
      vi.setSystemTime(at(12));
      const f = await reminded();
      await clockTo(f, at(15, 50));
      await clockTo(f, back, true);
      await clockTo(f, at(23));
      expect([back, got()]).toEqual([back, notices]);
    }
  });

  it("tells once, however often it runs", async () => {
    const f = await reminded();
    await clockTo(f, at(16));
    for (let i = 0; i < 3; i++) {
      await look(f);
      await f.t.mutation(internal.meetingReminders.tell, {});
    }
    await clockTo(f, at(23));
    expect(got()).toEqual([`Sun 16:00 on 1: ${AT_FIVE}`]);
  });

  it("that waited until the Meeting began tells nobody, nor one that asks to tell of another day", async () => {
    const f = await reminded();
    // Two hours before is too early.
    await skipTo(f, at(15));
    await f.t.mutation(internal.meetingReminders.tell, {});
    expect(await pending(f)).toEqual([]);
    const asks = async (day: number) => await f.t.query(internal.meetingReminders.toSend, { memberId: f.ids.pat, meeting: { day } });
    expect(await asks(TODAY - 7)).toBeNull();
    expect(await asks(TODAY + 7)).toBeNull();
    expect(await asks(TODAY)).toMatchObject({ until: at(17) });
    await skipTo(f, at(17));
    expect(await asks(TODAY)).toBeNull();
    await f.t.mutation(internal.meetingReminders.tell, {});
    expect(await pending(f)).toEqual([]);
  });

  it("does not take the Reminders of Tasks with it when it fails", async () => {
    const f = await reminded();
    await f.as.pat.mutation(api.taskReminders.change, { atTime: true });
    await f.as.alex.mutation(api.tasks.add, { title: "Buy milk", shownTo: "everyone", subtasks: [], assigneeId: f.ids.pat, dueDay: TODAY, dueMinutes: 16 * 60, timeZone: NY });
    await clockTo(f, at(15, 59));
    service.got = [];
    // Two rows of one Member are nothing that the app writes, and it stops at them.
    await f.t.run(async (ctx) => await ctx.db.insert("meetingReminders", { memberId: f.ids.pat, isOn: true }));
    await clockTo(f, at(16, 5));
    expect(got()).toContain("Sun 16:00 on 1: A Task is due");
  });
});

describe("before each try", () => {
  // The push service is busy at first, and the change comes before the second try.
  const changedMeanwhile = async (change: (f: Family) => Promise<unknown>) => {
    const f = await reminded();
    service.status.set(endpointOf(1), 503);
    await clockTo(f, at(16) + 1000);
    expect(service.tries).toHaveLength(1);
    await change(f);
    service.status.clear();
    await clockTo(f, at(23));
    return got();
  };

  it("goes again to a busy service, and says what is true by then", async () => {
    expect(await changedMeanwhile(async () => {})).toEqual([`Sun 16:00 on 1: ${AT_FIVE}`]);
    expect(service.tries.map((time) => Math.floor((time - at(16)) / 1000))).toEqual([0, RETRY_AFTER_MS / 1000]);
    expect(service.got[0].options.TTL).toBe(3599 - RETRY_AFTER_MS / 1000);
    service.got = [];
    service.tries = [];
    vi.setSystemTime(at(12));
    expect(await changedMeanwhile(async (f) => await setDay(f, { minutes: 18 * 60 }))).toEqual(["Sun 16:00 on 1: Family Meeting at 6:00 PM"]);
  });

  it.each<[string, (f: Family) => Promise<unknown>]>([
    ["the Member turned it off", async (f) => await turn(f, "pat", false)],
    ["it is left out", async (f) => await leaveOut(f, TODAY)],
    ["it is on another day", async (f) => await setDay(f, { weekday: 5 })],
    ["there is no day", async (f) => await f.as.pat.mutation(api.meetings.clearDay, { version: 1 })],
    ["its time is over", async (f) => await setDay(f, { minutes: 15 * 60 })],
    ["it began", async (f) => await f.as.alex.mutation(api.familyMeeting.start, {})],
  ])("does not go again when %s", async (_name, change) => {
    expect(await changedMeanwhile(change)).toEqual([]);
    expect(service.tries).toHaveLength(1);
  });

  it("does not go again to a service that may have it, for two of one Meeting are one too many", async () => {
    const f = await reminded();
    service.status.set(endpointOf(1), "none");
    await clockTo(f, at(23));
    expect(got()).toEqual([`Sun 16:00 on 1: ${AT_FIVE}`]);
    expect(service.tries).toHaveLength(1);
  });

  it("gives up after a few tries", async () => {
    const f = await reminded();
    service.status.set(endpointOf(1), 503);
    await clockTo(f, at(23));
    expect(service.tries).toHaveLength(MAX_ATTEMPTS);
  });
});

describe("who gets it", () => {
  it("is settled by each for themselves, a Child too, and by nobody for somebody else", async () => {
    const f = await family();
    await turn(f, "sam", true);
    const isOn = async (who: Person) => (await f.as[who].query(api.meetingReminders.settings, {})).isOn;
    expect([await isOn("pat"), await isOn("alex"), await isOn("sam"), await isOn("robin")]).toEqual([false, false, true, false]);
    expect((await rows(f)).map(({ memberId }) => memberId)).toEqual([f.ids.sam]);
    await clockTo(f, at(23));
    expect(got()).toEqual([`Sun 16:00 on 2: ${AT_FIVE}`]);
  });

  it("is whoever has it on, and not twice for one who turns it off and on", async () => {
    const f = await reminded();
    await turn(f, "pat", false);
    await clockTo(f, at(16));
    expect(got()).toEqual([]);
    // On again while it is still to come: at the next look.
    await turn(f, "pat", true);
    await clockTo(f, at(16, 20));
    expect(got()).toEqual([`Sun 16:15 on 1: ${AT_FIVE}`]);
    await turn(f, "pat", false);
    await turn(f, "pat", true);
    await clockTo(f, at(23));
    expect(got()).toHaveLength(1);
    expect(await rows(f)).toHaveLength(1);
  });

  it("nothing is kept for one who never turned it on", async () => {
    const f = await family();
    expect(await turn(f, "pat", false)).toEqual({ isOn: false, hasDevice: true, hasDay: true });
    expect(await rows(f)).toEqual([]);
  });

  it("is told late when their first device is turned on late", async () => {
    const f = await everybody();
    await setDay(f);
    expect(await turn(f, "pat", true)).toEqual({ isOn: true, hasDevice: false, hasDay: true });
    await clockTo(f, at(16, 20));
    expect((await names(f)).filter((name) => name.startsWith("pushNode"))).toEqual([]);
    await f.as.pat.mutation(api.push.subscribe, device(1));
    await clockTo(f, at(23));
    expect(got()).toEqual([`Sun 16:30 on 1: ${AT_FIVE}`]);
  });

  it("is nobody whose Access to Meetings is Off, before the look or after it, and one who may only see", async () => {
    const f = await family();
    await turn(f, "sam", true);
    await turn(f, "robin", true);
    await setAccess(f, "sam", "off");
    await setAccess(f, "robin", "see");
    await clockTo(f, at(23));
    expect(got()).toEqual([`Sun 16:00 on 4: ${AT_FIVE}`]);
    await skipTo(f, at(12, 0, 7));
    service.status.set(endpointOf(4), 503);
    await clockTo(f, at(16, 0, 7) + 1000);
    await setAccess(f, "robin", "off");
    service.status.clear();
    await clockTo(f, at(23, 0, 7));
    expect(got()).toHaveLength(1);
  });

  it("is told late when they get Access to Meetings late", async () => {
    const f = await family();
    await turn(f, "sam", true);
    await setAccess(f, "sam", "off");
    await clockTo(f, at(16, 20));
    expect(got()).toEqual([]);
    await setAccess(f, "sam", "act");
    await clockTo(f, at(23));
    expect(got()).toEqual([`Sun 16:30 on 2: ${AT_FIVE}`]);
  });

  it("is nobody who left, and nothing of them stays", async () => {
    const f = await family();
    await turn(f, "robin", true);
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.robin });
    expect(await rows(f)).toEqual([]);
    await clockTo(f, at(23));
    expect(got()).toEqual([]);
  });
});

describe("the two functions that a page calls", () => {
  it("are all, but for the two that run by themselves", async () => {
    type Registered = { isPublic?: boolean; isInternal?: boolean };
    const all = Object.entries(await import("./meetingReminders")) as unknown as [string, Registered][];
    expect(all.filter(([, f]) => f.isPublic).map(([name]) => name).sort()).toEqual(["change", "settings"]);
    expect(all.filter(([, f]) => f.isInternal).map(([name]) => name).sort()).toEqual(["tell", "toSend"]);
  });

  it("answer each Member of themselves alone, and nobody else", async () => {
    const f = await family();
    await turn(f, "alex", true);
    await f.as.sam.mutation(api.meetings.add, { text: "sam-word", shownTo: "parents" });
    for (const who of ["pat", "sam", "robin"] as const) {
      expect(await f.as[who].query(api.meetingReminders.settings, {})).toEqual({ isOn: false, hasDevice: true, hasDay: true });
      expect(await turn(f, who, true)).toEqual({ isOn: true, hasDevice: true, hasDay: true });
    }
    for (const level of ["see", "suggest", "act"] as const) {
      await setAccess(f, "sam", level);
      expect([level, await turn(f, "sam", level !== "suggest")]).toEqual([level, { isOn: level !== "suggest", hasDevice: true, hasDay: true }]);
    }
    await setAccess(f, "sam", "off");
    const before = await rows(f);
    for (const who of ["sam", ...NOBODY] as const) {
      expect([who, await refusal(f.as[who].query(api.meetingReminders.settings, {}))]).not.toEqual([who, "no refusal"]);
      expect([who, await refusal(f.as[who].mutation(api.meetingReminders.change, { isOn: false }))]).not.toEqual([who, "no refusal"]);
    }
    expect(await rows(f)).toEqual(before);
  });

  it("are closed to every Agent, at any Access", async () => {
    const f = await family();
    const agentOf = async (memberId: Id<"members">): Promise<Caller> => ({ kind: "agent", member: await f.t.run(async (ctx) => (await ctx.db.get("members", memberId))!) });
    await f.as.pat.mutation(api.access.set, { subject: { kind: "agent", memberId: f.ids.sam }, area: "meetings", level: "act" });
    await f.as.pat.mutation(api.access.set, { subject: { kind: "familyAgent" }, area: "meetings", level: "act" });
    for (const caller of [await agentOf(f.ids.sam), await agentOf(f.ids.pat), { kind: "familyAgent" } as Caller]) {
      expect(await refusal(f.t.run(async (ctx) => await readMeetingReminder(ctx, caller)))).toBe(NO_AGENT);
      expect(await refusal(f.t.run(async (ctx) => await changeMeetingReminder(ctx, caller, true)))).toBe(NO_AGENT);
    }
    expect(await rows(f)).toEqual([]);
  });

  it("leave no line in the Activity", async () => {
    const f = await family();
    const lines = async () => (await f.t.run(async (ctx) => await ctx.db.query("activity").collect())).length;
    const before = await lines();
    await turn(f, "sam", true);
    await turn(f, "sam", false);
    expect(await lines()).toBe(before);
  });
});

describe("where nothing may be sent", () => {
  it("nothing is, from a deployment for made-up data, where a drill puts the Family's for a while", async () => {
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    const f = await reminded();
    await clockTo(f, at(16, 5));
    await f.t.mutation(internal.meetingReminders.tell, {});
    await clockTo(f, at(23));
    expect(await jobs(f)).toEqual([]);
    expect(service.tries).toEqual([]);
    // Nobody is said to have been told.
    expect((await rows(f)).map(({ toldDay }) => toldDay)).toEqual([undefined]);
  });

  it("nothing is, without the keys", async () => {
    const f = await reminded();
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    await clockTo(f, at(23));
    expect(await jobs(f)).toEqual([]);
    expect(service.tries).toEqual([]);
  });
});

describe("after a restore", () => {
  type Rows = Awaited<ReturnType<typeof rows>>;
  const restore = async (f: Family, backup: Rows) =>
    await f.t.run(async (ctx) => {
      for (const { _id, _creationTime, ...row } of backup) await ctx.db.replace("meetingReminders", _id, row);
    });

  it("what was told already is not told again, by the command that sets the others again", async () => {
    const f = await reminded();
    const backup = await rows(f);
    await clockTo(f, at(16, 5));
    expect(got()).toHaveLength(1);
    await restore(f, backup);
    await f.t.mutation(internal.push.resyncReminders, {});
    await clockTo(f, at(23));
    expect(got()).toHaveLength(1);
    // And the next one is.
    await skipTo(f, at(12, 0, 7));
    await clockTo(f, at(23, 0, 7));
    expect(got()).toHaveLength(2);
  });

  it("the one that is still to come is told, when the command ran before its hour", async () => {
    const f = await reminded();
    await clockTo(f, at(15, 40));
    await f.t.mutation(internal.push.resyncReminders, {});
    await clockTo(f, at(23));
    expect(got()).toEqual([`Sun 16:00 on 1: ${AT_FIVE}`]);
  });

  it("nothing comes of a Meeting of last week, were the command forgotten", async () => {
    const f = await reminded();
    const backup = await rows(f);
    await clockTo(f, at(23));
    await skipTo(f, at(17, 0, 1));
    service.got = [];
    await restore(f, backup);
    await clockTo(f, at(17, 0, 3));
    expect(got()).toEqual([]);
  });
});

describe("what it costs", () => {
  it("is no job at all but in the hour before a Meeting, and then one for each look and each Member", async () => {
    const f = await reminded();
    await clockTo(f, at(15, 59));
    expect(await names(f)).toEqual([]);
    await clockTo(f, at(23));
    // Each look of that hour starts one, of which the first tells.
    expect((await names(f)).sort()).toEqual([...Array(4).fill("meetingReminders:tell"), "pushNode:send"]);
  });

  it("is one row more to read for a look, that of the day", async () => {
    const readsOf = async (time: number, isSet: boolean) => {
      vi.setSystemTime(at(12));
      const f = isSet ? await reminded() : await family(null);
      // From the second week on there is a past Meeting too.
      await held(f, at(17, 0, -7), { endedAt: at(18, 0, -7) });
      vi.setSystemTime(time);
      return await f.t.run(async (ctx) => {
        const { lookForMeeting } = await import("./lib/meetingReminders");
        await lookForMeeting(ctx);
        return (await ctx.meta.getTransactionMetrics()).documentsRead.used;
      });
    };
    // Within the hour, that of the newest Meeting too.
    expect([await readsOf(at(12), false), await readsOf(at(12), true), await readsOf(at(16), true)]).toEqual([0, 1, 2]);
  });
});
