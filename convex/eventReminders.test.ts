// Reminders before an Event, from the calendar's copy to what the push service
// gets, on a clock that each test moves. The push service is a stand-in: nothing
// here is sent. All Members, calendars and Events are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { CALENDAR_CONNECTORS } from "./connectors";
import { PRETEND_CALENDARS, pretendCalendar } from "./connectors/pretendCalendar";
import crons from "./crons";
import { REMIND_MINUTES } from "./lib/calendarRules";
import { LOOKS_EVERY, TOLD_AT_ONCE } from "./lib/eventReminders";
import { momentsAt } from "./lib/repeat";
import { RETRY_AFTER_MS } from "./pushNode";
import { familyWithParentAndChild, newTest } from "./test.setup";

type Push = { at: number; endpoint: string; message: Record<string, unknown>; options: Record<string, unknown> };
// A status is what it answers a device with; "none" is no answer at all, which
// ends only for a sender that has a limit of its own.
const service = vi.hoisted(() => ({ got: [] as Push[], status: new Map<string, number | "none">() }));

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
        // The clock goes on while the sender waits, for as long as it does.
        if (status === "none") return await new Promise(() => vi.advanceTimersByTime(10_000));
        if (status) throw new WebPushError(status);
        service.got.push({ at: Date.now(), endpoint, message: JSON.parse(payload) as Push["message"], options });
      },
    },
  };
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Monday, January 4, 2027, from midnight on.
const MONDAY = Date.UTC(2027, 0, 4);
const at = (hour: number, minute = 0) => MONDAY + hour * HOUR + minute * MINUTE;
const clock = (time: number) => new Date(time).toISOString().slice(11, 16);

const endpointOf = (n: number) => `https://fcm.googleapis.com/fcm/send/${n}`;
const device = (n: number) => ({ endpoint: endpointOf(n), p256dh: "B" + "A".repeat(85) + "Q", auth: "a".repeat(21) + "w" });

const nothing = () => Promise.reject(new Error("No test here asks the service"));

beforeEach(() => {
  vi.useFakeTimers({ now: at(12) });
  vi.stubEnv("VAPID_PUBLIC_KEY", "public-key");
  vi.stubEnv("VAPID_PRIVATE_KEY", "private-key");
  vi.stubEnv("VAPID_SUBJECT", "https://family.example.org");
  vi.stubEnv("CONNECTORS", "fake");
  CALENDAR_CONNECTORS.fake = { id: "fake", name: "Fake Calendar", area: "calendar", arrives: { kind: "poll", everyMinutes: 15 }, read: nothing };
});
afterEach(() => {
  delete CALENDAR_CONNECTORS.fake;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  service.got = [];
  service.status.clear();
});

type T = ReturnType<typeof newTest>;
type As = Pick<T, "query" | "mutation">;

// Pat, a Parent, on device 1, and Sam, a Child, on device 2.
async function family() {
  const t = newTest();
  const { parentId: patId, childId: samId, asParent, asChild } = await familyWithParentAndChild(t);
  const pat: As = asParent;
  const sam: As = asChild;
  await pat.mutation(api.push.subscribe, device(1));
  await sam.mutation(api.push.subscribe, device(2));
  return { t, patId, samId, pat, sam };
}

type CalendarFields = Omit<Doc<"calendars">, "_id" | "_creationTime">;
type EventFields = Omit<Doc<"events">, "_id" | "_creationTime">;

const addCalendar = async (t: T, { reads, ...over }: Partial<CalendarFields> & { reads?: Partial<Doc<"calendarReads">> } = {}) =>
  await t.run(async (ctx) => {
    const calendarId = await ctx.db.insert("calendars", { connectorId: "fake", externalId: `${Math.random()}@calendar.example.com`, name: "Family", color: "teal", timeZone: "America/New_York", right: "read", shownTo: "everyone", mayWrite: false, ...over });
    // Read a moment from now for as long as a test lasts, unless it says otherwise.
    await ctx.db.insert("calendarReads", { calendarId, connectorId: "fake", held: 1, nextReadAt: 0, failures: 0, lastReadAt: MONDAY + 300 * DAY, ...reads });
    return calendarId;
  });

const WORDS = { title: "Dentist for Sam", place: "12 Mill Road", notes: "Bring the card", link: "https://calendar.example.com/1" };
const eventRow = (calendarId: Id<"calendars">, startAt: number | undefined, over: Partial<EventFields> = {}): EventFields => {
  const day = Math.floor((startAt ?? at(15)) / DAY);
  const times = startAt === undefined ? { allDay: true } : { allDay: false, startAt, endAt: startAt + HOUR };
  const externalId = over.externalId ?? "dentist";
  return { calendarId, externalId, uid: `${externalId}@calendar.example.com`, version: "1", updatedAt: 1, isBusy: false, ...times, firstDay: day, lastDay: day, isLong: false, ...WORDS, memberIds: [], changeable: true, ...over };
};
const addEvent = async (t: T, calendarId: Id<"calendars">, startAt: number | undefined, over: Partial<EventFields> = {}) =>
  await t.run(async (ctx) => await ctx.db.insert("events", eventRow(calendarId, startAt, over)));
const change = async (t: T, eventId: Id<"events">, to: Partial<EventFields>) => await t.run(async (ctx) => await ctx.db.patch("events", eventId, to));

const remindMe = async (as: As, minutes: number | null) => await as.mutation(api.calendar.setReminder, { minutes });
const look = async (t: T) => {
  await t.mutation(internal.eventReminders.remind, {});
  vi.advanceTimersByTime(0);
  await t.finishInProgressScheduledFunctions();
};
// Moves the clock, and looks every five minutes on the way, as the timer does.
async function clockTo(t: T, time: number) {
  for (let next = Math.floor(Date.now() / LOOKS_EVERY) * LOOKS_EVERY + LOOKS_EVERY; next <= time; next += LOOKS_EVERY) {
    vi.setSystemTime(next);
    await look(t);
  }
  vi.setSystemTime(time);
}

const jobs = async (t: T) => await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());
const told = async (t: T) => await t.run(async (ctx) => await ctx.db.query("eventReminders").collect());
const settings = async (t: T) => await t.run(async (ctx) => await ctx.db.query("calendarSettings").collect());
// What the push service got: "14:30 on 1", and of which start.
const got = () => service.got.map((push) => `${clock(push.at)} on ${push.endpoint.split("/").at(-1)}`);
const startsTold = () => service.got.map(({ message }) => clock((message.timed as { at: number }).at));
const NOT_KNOWN = " It may have changed: the app could not read the calendar lately.";

describe("a Reminder before an Event", () => {
  it("is off until a Member turns it on, each for themselves", async () => {
    const { t, pat, sam } = await family();
    await addEvent(t, await addCalendar(t), at(15));
    await addEvent(t, await addCalendar(t), at(17), { externalId: "dinner" });
    expect(await pat.query(api.calendar.reminder, {})).toEqual({ isSetUp: true, hasDevice: true, minutes: null, titles: false });
    await clockTo(t, at(16));
    expect(got()).toEqual([]);

    await remindMe(sam, 30);
    await clockTo(t, at(18));
    expect(got()).toEqual(["16:30 on 2"]);
    expect(await sam.query(api.calendar.reminder, {})).toMatchObject({ minutes: 30, titles: false });
    expect(await pat.query(api.calendar.reminder, {})).toMatchObject({ minutes: null });
  });

  it("says when, and no word of what: no title, place, note, calendar or name", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 30);
    const eventId = await addEvent(t, await addCalendar(t, { name: "Kitchen wall" }), at(16, 30));
    await clockTo(t, at(17));
    expect(service.got).toHaveLength(1);
    const { message, options } = service.got[0];
    expect(message).toEqual({
      title: "ForteFamily",
      // For a service worker from before Reminders of Events, which knows no time.
      body: "Something on the Calendar soon. Open the app to see when.",
      url: `/calendar/event/${eventId}`,
      timed: { body: "Something on the Calendar at {time}", at: at(16, 30) },
      tag: (await told(t))[0]._id,
    });
    for (const word of [...Object.values(WORDS), "Kitchen wall", "Sam", "example.com"]) expect(JSON.stringify(message)).not.toContain(word);
    // A phone that sleeps gets it at once, and one that is off gets none after the start.
    expect(options).toMatchObject({ urgency: "high", TTL: 30 * 60 });
  });

  it("keeps the words of an Event out of what Convex keeps of a job, also with titles on", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 30);
    await pat.mutation(api.calendar.setReminder, { titles: true });
    await addEvent(t, await addCalendar(t), at(15));
    await clockTo(t, at(15));
    expect(got()).toEqual(["14:30 on 1"]);
    const kept = JSON.stringify([await jobs(t), await told(t)]);
    expect(kept).toContain("eventReminderId");
    for (const word of [...Object.values(WORDS), "dentist"]) expect(kept).not.toContain(word);
  });

  it("comes as long before as the Member chose, or up to five minutes earlier, and never later", async () => {
    for (const minutes of REMIND_MINUTES) {
      service.got = [];
      vi.setSystemTime(at(12));
      const { t, pat } = await family();
      await remindMe(pat, minutes);
      const calendarId = await addCalendar(t);
      for (const minute of [0, 4, 5, 12, 59]) await addEvent(t, calendarId, at(15, minute), { externalId: `at-${minute}` });
      await clockTo(t, at(16));
      const early = service.got.map((push) => (push.message.timed as { at: number }).at - minutes * MINUTE - push.at);
      expect([minutes, early]).toEqual([minutes, [0, 4, 0, 2, 4].map((n) => n * MINUTE)]);
    }
  });

  it("comes at the time of each Member, whatever another one chose", async () => {
    const { t, pat, sam } = await family();
    await remindMe(pat, 30);
    await remindMe(sam, 60);
    await addEvent(t, await addCalendar(t), at(15));
    await clockTo(t, at(16));
    expect(got()).toEqual(["14:00 on 2", "14:30 on 1"]);
  });

  it("comes at its time, not five minutes early, when the timer is some seconds or minutes late", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 30);
    await addEvent(t, await addCalendar(t), at(15, 5));
    for (const late of [20_000, 4 * MINUTE + 59_000]) {
      vi.setSystemTime(at(14, 30) + late);
      await look(t);
      expect(got()).toEqual([]);
    }
    vi.setSystemTime(at(14, 37));
    await look(t);
    expect(got()).toEqual(["14:37 on 1"]);
  });

  it("goes for an Event with times alone, and says nothing of one that lasts all day", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 120);
    const calendarId = await addCalendar(t);
    await addEvent(t, calendarId, undefined, { externalId: "holiday" });
    await clockTo(t, at(26));
    expect(got()).toEqual([]);
  });
});

describe("who gets it", () => {
  it("is whom the Event is for, and everyone who sees it when it names nobody", async () => {
    const { t, patId, samId, pat, sam } = await family();
    for (const as of [pat, sam]) await remindMe(as, 10);
    const calendarId = await addCalendar(t);
    await addEvent(t, calendarId, at(13), { externalId: "pats", memberIds: [patId] });
    await addEvent(t, calendarId, at(14), { externalId: "sams", memberIds: [samId] });
    await addEvent(t, calendarId, at(15), { externalId: "both", memberIds: [samId, patId] });
    await addEvent(t, calendarId, at(16), { externalId: "family" });
    await clockTo(t, at(17));
    expect(got()).toEqual(["12:50 on 1", "13:50 on 2", "14:50 on 1", "14:50 on 2", "15:50 on 1", "15:50 on 2"]);
  });

  // What each may see of an Event is what the week shows them.
  it("asks whom an Event is for on the calendars that the Member sees, and on no other", async () => {
    const { t, samId, pat, sam } = await family();
    for (const as of [pat, sam]) await remindMe(as, 10);
    const [shared, sams] = [await addCalendar(t), await addCalendar(t, { shownTo: [samId] })];
    for (const [calendarId, memberIds] of [[shared, []], [sams, [samId]]] as const) await addEvent(t, calendarId, at(14), { memberIds: [...memberIds] });
    // On a calendar that both see, it is for Sam alone.
    const both = await addCalendar(t);
    for (const [calendarId, memberIds] of [[shared, []], [both, [samId]]] as const) await addEvent(t, calendarId, at(16), { externalId: "second", memberIds: [...memberIds] });
    await clockTo(t, at(17));
    expect(got()).toEqual(["13:50 on 1", "13:50 on 2", "15:50 on 2"]);
  });

  const NOBODY: [string, { calendar?: Partial<CalendarFields>; event?: Partial<EventFields> }][] = [
    ["is on a calendar that is hidden from them", { calendar: { shownTo: [] } }],
    ["is on a calendar shown in a way that the app does not know", { calendar: { shownTo: "neighbors" } }],
    ["is on a calendar that the service no longer shares", { calendar: { notSharedSince: at(9) } }],
    // A restore drill puts the Family's calendars where no Connector is on.
    ["is on a calendar whose Connector is off here", { calendar: { connectorId: "other" } }],
    ["is Busy", { event: { isBusy: true, uid: undefined, title: undefined, place: undefined, notes: undefined, link: undefined } }],
  ];
  for (const [why, { calendar, event }] of NOBODY) {
    it(`is nobody when the Event ${why}`, async () => {
      const { t, pat } = await family();
      await remindMe(pat, 30);
      await addEvent(t, await addCalendar(t, calendar), at(15), event);
      await clockTo(t, at(16));
      expect([got(), await told(t), await jobs(t)]).toEqual([[], [], []]);
    });
  }

  it("is a Child too, but none whose Access to the Calendar is Off", async () => {
    const { t, samId, pat, sam } = await family();
    await remindMe(sam, 30);
    const calendarId = await addCalendar(t);
    await addEvent(t, calendarId, at(14), { externalId: "first" });
    await addEvent(t, calendarId, at(16), { externalId: "second" });
    await clockTo(t, at(15));
    expect(got()).toEqual(["13:30 on 2"]);
    await pat.mutation(api.access.set, { subject: { kind: "member", memberId: samId }, area: "calendar", level: "off" });
    await clockTo(t, at(16));
    expect([got(), await told(t)]).toEqual([["13:30 on 2"], [expect.objectContaining({ startAt: at(14) })]]);
  });

  it("is a Member with a device: one turned on in time still gets it", async () => {
    const { t, sam } = await family();
    await remindMe(sam, 30);
    await sam.mutation(api.push.unsubscribe, { endpoint: endpointOf(2) });
    expect(await sam.query(api.calendar.reminder, {})).toMatchObject({ hasDevice: false });
    await addEvent(t, await addCalendar(t), at(15));
    await clockTo(t, at(14, 40));
    expect(await told(t)).toEqual([]);
    await sam.mutation(api.push.subscribe, device(3));
    await clockTo(t, at(15));
    expect(got()).toEqual(["14:45 on 3"]);
  });

  it("is nobody while the Family has no push set up", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 30);
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    await addEvent(t, await addCalendar(t), at(15));
    await clockTo(t, at(16));
    expect([await told(t), await jobs(t)]).toEqual([[], []]);
    expect(await pat.query(api.calendar.reminder, {})).toMatchObject({ isSetUp: false });
  });
});

describe("what is true when it is sent", () => {
  type Case = { t: T; calendarId: Id<"calendars">; eventId: Id<"events">; patId: Id<"members">; samId: Id<"members">; pat: As; sam: As };
  // Between the look that found the Event and the try that would tell Sam of it.
  const AFTER: Record<string, (about: Case) => Promise<unknown>> = {
    "its calendar was hidden": ({ t, calendarId }) => t.run(async (ctx) => await ctx.db.patch("calendars", calendarId, { shownTo: "parents" })),
    "its calendar was taken out": ({ t, calendarId }) => t.run(async (ctx) => await ctx.db.delete("calendars", calendarId)),
    "its calendar is no longer shared": ({ t, calendarId }) => t.run(async (ctx) => await ctx.db.patch("calendars", calendarId, { notSharedSince: Date.now() })),
    "it became private": ({ t, eventId }) => change(t, eventId, { isBusy: true, uid: undefined, title: undefined }),
    "it was deleted": ({ t, eventId }) => t.run(async (ctx) => await ctx.db.delete("events", eventId)),
    "it moved": ({ t, eventId }) => change(t, eventId, { startAt: at(17), endAt: at(18) }),
    "it is for someone else": ({ t, eventId, patId }) => change(t, eventId, { memberIds: [patId] }),
    "their Access was taken away": ({ pat, samId }) => pat.mutation(api.access.set, { subject: { kind: "member", memberId: samId }, area: "calendar", level: "off" }),
    "they turned Reminders off": ({ sam }) => remindMe(sam, null),
    "their device is another Member's": ({ pat }) => pat.mutation(api.push.subscribe, device(2)),
    "it began": async () => vi.setSystemTime(at(15)),
  };
  const setUp = async () => {
    const f = await family();
    await remindMe(f.sam, 10);
    const calendarId = await addCalendar(f.t);
    const eventId = await addEvent(f.t, calendarId, at(15));
    // The push service is busy, so there is another try.
    service.status.set(endpointOf(2), 503);
    await clockTo(f.t, at(14, 50));
    expect((await jobs(f.t)).filter((job) => job.state.kind === "pending")).toHaveLength(1);
    service.status.clear();
    return { ...f, calendarId, eventId };
  };
  const nextTry = async (t: T) => {
    vi.advanceTimersByTime(RETRY_AFTER_MS);
    await t.finishInProgressScheduledFunctions();
    expect((await jobs(t)).filter((job) => job.state.kind !== "success")).toEqual([]);
  };

  it("goes with the next try when nothing changed, for the time that is left", async () => {
    const { t } = await setUp();
    await nextTry(t);
    expect(got()).toEqual(["14:50 on 2"]);
    expect(service.got[0].options.TTL).toBe(10 * 60 - RETRY_AFTER_MS / 1000);
  });

  for (const [why, happens] of Object.entries(AFTER)) {
    it(`goes to nobody once ${why}`, async () => {
      const about = await setUp();
      await happens(about);
      await nextTry(about.t);
      expect(got()).toEqual([]);
    });
  }

  it("goes to nobody once they left the Family, and nothing stays of what they were told or chose", async () => {
    const { t, samId, pat } = await setUp();
    await pat.mutation(api.members.remove, { memberId: samId });
    expect([await told(t), await settings(t)]).toEqual([[], []]);
    await nextTry(t);
    expect(got()).toEqual([]);
  });

  it("shows the title only if titles are on by then", async () => {
    const { t, sam } = await setUp();
    await sam.mutation(api.calendar.setReminder, { titles: true });
    await nextTry(t);
    expect(service.got[0].message).toMatchObject({ title: WORDS.title });
  });
});

describe("one for each Event and start", () => {
  it("goes once to each of a Member's devices, however often the job runs", async () => {
    const { t, pat } = await family();
    await pat.mutation(api.push.subscribe, device(3));
    await remindMe(pat, 60);
    await addEvent(t, await addCalendar(t), at(15));
    vi.setSystemTime(at(14));
    await Promise.all([look(t), look(t)]);
    await look(t);
    await clockTo(t, at(16));
    expect(got()).toEqual(["14:00 on 1", "14:00 on 3"]);
  });

  it("goes again to the device alone whose push service gave no answer, and takes its own place there", async () => {
    const { t, pat } = await family();
    await pat.mutation(api.push.subscribe, device(3));
    await remindMe(pat, 60);
    await addEvent(t, await addCalendar(t), at(15));
    service.status.set(endpointOf(3), "none");
    await clockTo(t, at(14));
    expect(got()).toEqual(["14:00 on 1"]);
    service.status.clear();
    vi.advanceTimersByTime(RETRY_AFTER_MS);
    await t.finishInProgressScheduledFunctions();
    expect(got()).toEqual(["14:00 on 1", "14:00 on 3"]);
    expect(service.got.map(({ message }) => message.tag)).toEqual(Array(2).fill((await told(t))[0]._id));
  });

  it("goes once for an Event on two calendars, and for a row that a whole read made anew", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 60);
    const [one, two] = [await addCalendar(t), await addCalendar(t)];
    const eventId = await addEvent(t, one, at(15));
    await addEvent(t, two, at(15), { externalId: "dentist-too", uid: "dentist@calendar.example.com" });
    await clockTo(t, at(14, 10));
    expect(got()).toEqual(["14:00 on 1"]);
    await t.run(async (ctx) => {
      await ctx.db.delete("events", eventId);
      await ctx.db.insert("events", eventRow(one, at(15), { version: "2", title: "Another title", endAt: at(17) }));
    });
    await clockTo(t, at(16));
    expect(got()).toHaveLength(1);
  });

  // An Event has no uid where the service gave none: then its own id stands for it.
  it("tells of two Events at one time apart, also of two without a uid", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 60);
    const calendarId = await addCalendar(t);
    for (const externalId of ["one", "two"]) await addEvent(t, calendarId, at(15), { externalId });
    for (const externalId of ["three", "four"]) await addEvent(t, calendarId, at(15), { externalId, uid: undefined });
    await clockTo(t, at(16));
    expect(got()).toEqual(Array(4).fill("14:00 on 1"));
    // A device shows each beside the others, and a second push of one in its place.
    expect(new Set(service.got.map(({ message }) => message.tag)).size).toBe(4);
  });

  it("goes for each occurrence of a series, by the start that it had at first", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 60);
    const calendarId = await addCalendar(t);
    // The one of 13:00 was moved to where the next one is.
    for (const hour of [13, 15]) await addEvent(t, calendarId, at(15), { externalId: `swim-${hour}`, uid: "swim@calendar.example.com", seriesId: "swim", originalStart: `T${hour}` });
    await clockTo(t, at(16));
    expect(got()).toEqual(["14:00 on 1", "14:00 on 1"]);
  });

  it("goes for each day of an Event that repeats, half an hour before that day's own start, also once the clocks have changed", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 30);
    const calendarId = await addCalendar(t);
    const NY = "America/New_York";
    // March 13 to 15, 2027, at 5:30 PM.
    const first = Date.UTC(2027, 2, 13) / DAY;
    const wall = (minutes: number) => ({ day: first, minutes });
    const when = { start: wall(17 * 60 + 30), end: wall(18 * 60), timeZone: NY };
    const { occurrences } = await pretendCalendar.writes!.addSeries({ externalId: PRETEND_CALENDARS.family, timeZone: NY }, { id: "soccer", title: "Soccer", when, isFor: [], repeats: { every: "day", until: first + 2, times: 3 } });
    for (const { id, uid, seriesId, originalStart, when } of occurrences) await addEvent(t, calendarId, (when as { startAt: number }).startAt, { externalId: id, uid, seriesId, originalStart });
    for (let day = 0; day < 3; day++) {
      vi.setSystemTime(Date.UTC(2027, 2, 13 + day, 20));
      await clockTo(t, Date.UTC(2027, 2, 13 + day, 23));
    }
    expect(service.got.map(({ at }) => new Date(at).toISOString())).toEqual(["2027-03-13T22:00:00.000Z", "2027-03-14T21:00:00.000Z", "2027-03-15T21:00:00.000Z"]);
  });

  it("goes again for an Event that moved, before its new start", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 30);
    const eventId = await addEvent(t, await addCalendar(t), at(15));
    await clockTo(t, at(14, 40));
    await change(t, eventId, { startAt: at(17), endAt: at(18), version: "2" });
    await clockTo(t, at(18));
    expect([got(), startsTold()]).toEqual([["14:30 on 1", "16:30 on 1"], ["15:00", "17:00"]]);
  });

  // The last word that the Member had is the time that no longer holds.
  it("goes again for an Event that moved back, when the Member was told of the other start in between", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 60);
    const eventId = await addEvent(t, await addCalendar(t), at(15));
    for (const [time, startAt] of [[at(14, 10), at(14, 45)], [at(14, 20), at(15)], [at(14, 30), at(14, 45)]] as const) {
      await clockTo(t, time);
      await change(t, eventId, { startAt, endAt: startAt + HOUR });
    }
    await clockTo(t, at(16));
    expect([got(), startsTold()]).toEqual([["14:00 on 1", "14:15 on 1", "14:25 on 1", "14:35 on 1"], ["15:00", "14:45", "15:00", "14:45"]]);
  });

  it("does not go again for an Event that moved away and back when nobody was told of the other start", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 60);
    const calendarId = await addCalendar(t);
    const eventId = await addEvent(t, calendarId, at(15));
    // Told of while the first one is away, and nothing to do with it.
    await addEvent(t, calendarId, at(15, 15), { externalId: "another" });
    await clockTo(t, at(14, 10));
    await change(t, eventId, { startAt: at(20), endAt: at(21) });
    await clockTo(t, at(14, 20));
    await change(t, eventId, { startAt: at(15), endAt: at(16) });
    await clockTo(t, at(16));
    expect([got(), startsTold()]).toEqual([["14:00 on 1", "14:15 on 1"], ["15:00", "15:15"]]);
  });

  it("goes once for each start of an Event that two calendars have at two times", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 60);
    for (const startAt of [at(15), at(15, 10)]) await addEvent(t, await addCalendar(t), startAt);
    await clockTo(t, at(16));
    expect([got(), startsTold()]).toEqual([["14:00 on 1", "14:10 on 1"], ["15:00", "15:10"]]);
  });

  it("goes late rather than not at all for an Event that the app heard of late, and never once it has begun", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 60);
    const calendarId = await addCalendar(t);
    await clockTo(t, at(14, 52));
    await addEvent(t, calendarId, at(15), { externalId: "soon" });
    await addEvent(t, calendarId, at(14, 55), { externalId: "at the next look" });
    await addEvent(t, calendarId, at(14, 50), { externalId: "begun" });
    await clockTo(t, at(16));
    expect([got(), startsTold()]).toEqual([["14:55 on 1"], ["15:00"]]);
    expect((await told(t)).map((row) => clock(row.startAt))).toEqual(["15:00"]);
  });

  it("forgets what it told of once that has begun and the Member hears of another", async () => {
    const { t, pat, sam } = await family();
    for (const as of [pat, sam]) await remindMe(as, 60);
    const calendarId = await addCalendar(t);
    for (const startAt of [at(14), at(14, 30), at(17)]) await addEvent(t, calendarId, startAt, { externalId: `at-${startAt}` });
    await clockTo(t, at(15));
    expect((await told(t)).map((row) => clock(row.startAt)).sort()).toEqual(["14:00", "14:00", "14:30", "14:30"]);
    await clockTo(t, at(17));
    expect((await told(t)).map((row) => clock(row.startAt))).toEqual(["17:00", "17:00"]);
  });
});

describe("a copy that is old", () => {
  const said = async (reads: Partial<Doc<"calendarReads">>, second?: Partial<Doc<"calendarReads">>) => {
    service.got = [];
    vi.setSystemTime(at(12));
    const { t, pat } = await family();
    await remindMe(pat, 30);
    await addEvent(t, await addCalendar(t, { reads }), at(15));
    if (second) await addEvent(t, await addCalendar(t, { reads: second }), at(15));
    await clockTo(t, at(15));
    expect(service.got).toHaveLength(1);
    const { timed, body } = service.got[0].message as { timed: { body: string }; body: string };
    return [timed.body.replace("Something on the Calendar at {time}", ""), body.replace("Something on the Calendar soon. Open the app to see when.", "")];
  };

  it("says so beside the time", async () => {
    // It counts as old an hour after the last read, as in the week, or at once when that failed.
    expect(await said({ lastReadAt: at(13, 31) })).toEqual(["", ""]);
    expect(await said({ lastReadAt: at(13, 29) })).toEqual([`.${NOT_KNOWN}`, NOT_KNOWN]);
    expect(await said({ lastReadAt: at(14, 29), error: "unavailable" })).toEqual([`.${NOT_KNOWN}`, NOT_KNOWN]);
    expect(await said({ lastReadAt: undefined })).toEqual([`.${NOT_KNOWN}`, NOT_KNOWN]);
  });

  it("is as good as new for an Event that a calendar with a new copy has too", async () => {
    expect(await said({ lastReadAt: at(9) }, { lastReadAt: at(14, 20) })).toEqual(["", ""]);
    expect(await said({ lastReadAt: at(9) }, { lastReadAt: at(9) })).toEqual([`.${NOT_KNOWN}`, NOT_KNOWN]);
  });

  it("says so with a title too", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 30);
    await pat.mutation(api.calendar.setReminder, { titles: true });
    await addEvent(t, await addCalendar(t, { reads: { lastReadAt: at(9) } }), at(15));
    await clockTo(t, at(15));
    expect(service.got[0].message).toMatchObject({ title: WORDS.title, timed: { body: `At {time}.${NOT_KNOWN}` } });
  });
});

describe("the night that the clocks change", () => {
  const NY = "America/New_York";
  const night = async (day: number, minutes: number[]) => {
    const { t, pat } = await family();
    await remindMe(pat, 30);
    const calendarId = await addCalendar(t);
    const starts = minutes.flatMap((minute) => momentsAt(day, minute, NY));
    for (const startAt of starts) await addEvent(t, calendarId, startAt, { externalId: `at-${startAt}` });
    vi.setSystemTime(starts[0] - 3 * HOUR);
    await clockTo(t, starts.at(-1)! + HOUR);
    return service.got.map(({ at: time, message }) => [(message.timed as { at: number }).at, time]);
  };

  it("tells of each of the two half past ones when they go back, half an hour before", async () => {
    // November 7, 2027: 1:30 comes at 05:30 and at 06:30 UTC.
    const [first, second] = [Date.UTC(2027, 10, 7, 5, 30), Date.UTC(2027, 10, 7, 6, 30)];
    expect(await night(Date.UTC(2027, 10, 7) / DAY, [90])).toEqual([[first, first - 30 * MINUTE], [second, second - 30 * MINUTE]]);
  });

  it("counts half an hour, not the clock's hour and a half, when they go forward", async () => {
    // March 14, 2027: 2:00 is skipped, so 3:00 comes at 07:00 UTC, right after 1:59.
    const three = Date.UTC(2027, 2, 14, 7);
    expect(await night(Date.UTC(2027, 2, 14) / DAY, [180])).toEqual([[three, three - 30 * MINUTE]]);
  });
});

describe("many Events", () => {
  it("make no job, and a look that finds nothing to tell writes nothing", async () => {
    const { t, pat, sam } = await family();
    for (const as of [pat, sam]) await remindMe(as, 120);
    const calendarId = await addCalendar(t);
    for (let day = 1; day <= 60; day++) await addEvent(t, calendarId, at(15) + day * DAY, { externalId: `day-${day}` });
    await clockTo(t, at(16));
    expect([await jobs(t), await told(t)]).toEqual([[], []]);
  });

  it("at one time go out some with each look, the nearest first, and each once", async () => {
    const { t, pat } = await family();
    await remindMe(pat, 30);
    const calendarId = await addCalendar(t);
    for (let i = 0; i < TOLD_AT_ONCE * 2; i++) await addEvent(t, calendarId, at(15, 1), { externalId: `many-${i}` });
    await addEvent(t, calendarId, at(15), { externalId: "nearest" });
    await clockTo(t, at(15));
    expect(got()).toEqual([...Array(TOLD_AT_ONCE).fill("14:30 on 1"), ...Array(TOLD_AT_ONCE).fill("14:35 on 1"), "14:40 on 1"]);
    expect(startsTold()[0]).toBe("15:00");
    expect(new Set(service.got.map(({ message }) => message.url)).size).toBe(TOLD_AT_ONCE * 2 + 1);
  });

  it("are looked for every five minutes, on the clock", () => {
    expect(LOOKS_EVERY).toBe(5 * MINUTE);
    expect((crons as unknown as { crons: object }).crons).toMatchObject({ "remind of Events": { name: "eventReminders:remind", schedule: { type: "cron", cron: "*/5 * * * *" } } });
  });
});

describe("the settings of a Member", () => {
  const refusal = async (run: Promise<unknown>) => await run.then(() => "no refusal", (err: { data?: string }) => err.data);

  it("take one of the times that the app offers, and no other", async () => {
    const { t, pat } = await family();
    for (const minutes of [0, -30, 15, 1440, 30.5, Number.NaN]) expect(await refusal(remindMe(pat, minutes))).toBe("That is not a time that the app offers");
    expect(await settings(t)).toEqual([]);
    for (const minutes of REMIND_MINUTES) {
      await remindMe(pat, minutes);
      expect(await pat.query(api.calendar.reminder, {})).toMatchObject({ minutes });
    }
    expect(await settings(t)).toHaveLength(1);
  });

  it("show titles only once the Member says so, and forget that when Reminders are turned off", async () => {
    const { t, pat, sam } = await family();
    expect(await refusal(pat.mutation(api.calendar.setReminder, { titles: true }))).toBe("Turn the Reminder on first");
    await remindMe(sam, 30);
    await remindMe(pat, 30);
    await pat.mutation(api.calendar.setReminder, { titles: true });
    await remindMe(pat, 60);
    const calendarId = await addCalendar(t);
    await addEvent(t, calendarId, at(15));
    await addEvent(t, calendarId, at(17), { externalId: "untitled", title: undefined });
    await clockTo(t, at(18));
    const words = service.got.map(({ endpoint, message }) => [endpoint.at(-1), message.title, (message.timed as { body: string }).body]);
    expect(words).toEqual([
      ["1", WORDS.title, "At {time}"],
      ["2", "ForteFamily", "Something on the Calendar at {time}"],
      ["1", "ForteFamily", "Something on the Calendar at {time}"],
      ["2", "ForteFamily", "Something on the Calendar at {time}"],
    ]);
    expect(JSON.stringify(service.got)).not.toContain(WORDS.place);

    await pat.mutation(api.calendar.setReminder, { titles: false });
    expect(await pat.query(api.calendar.reminder, {})).toMatchObject({ minutes: 60, titles: false });
    await pat.mutation(api.calendar.setReminder, { titles: true });
    await remindMe(pat, null);
    await remindMe(pat, null);
    expect(await settings(t)).toHaveLength(1);
    await remindMe(pat, 30);
    expect(await pat.query(api.calendar.reminder, {})).toMatchObject({ minutes: 30, titles: false });
  });
});
