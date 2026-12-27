// An Event on its way from a Parent to a calendar: whether it may go, that it goes
// once, and what the copy, the Activity and the Parents get of it. Against a made-up
// service, and at the end against the made-up Google. All Members, calendars and
// Events are made up. calendar.test.ts asks who may call what.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { CALENDAR_CONNECTORS } from "./connectors";
import { googleCalendar } from "./connectors/googleCalendar";
import { answer, MadeUpGoogle } from "./connectors/googleCalendar/test.google";
import { CalendarRefusal, WRITE_REFUSALS, WriteRefusal, type CalendarConnector, type ImportedEvent, type NewEvent } from "./connectors/types";
import { NO_SUCH_CALENDAR } from "./lib/calendarAccess";
import { MAX_A_DAY, MAX_AN_HOUR, setMayWrite, TOO_MANY } from "./lib/calendarChanges";
import { addCalendar, dropCalendar, type NewCalendar } from "./lib/calendarCopy";
import { KEPT_FOR_DAYS, MAX_EVENTS } from "./lib/calendarRules";
import { atMinutes } from "./lib/repeat";
import { familyWithParentAndChild, newTest } from "./test.setup";

type T = ReturnType<typeof newTest>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NY = "America/New_York";
// Monday, January 4, 2027, at 7:00 AM in New York.
const NOW = Date.UTC(2027, 0, 4, 12);
const TODAY = Date.UTC(2027, 0, 4) / DAY;
const at = (day: number, hour: number) => atMinutes(TODAY + day, hour * 60, NY);
const ADDRESS = "secret-address@calendar.example.com";
const SECRET = /Title|Place|Notes|example\.com|secret|ya29/;

const ASKED = {
  title: "Title of dentist",
  place: "Place of dentist",
  notes: "Notes of dentist",
  when: { start: { day: TODAY + 1, minutes: 16 * 60 }, end: { day: TODAY + 1, minutes: 17 * 60 }, timeZone: NY },
  memberIds: [] as string[],
};

const plain = { isInvitation: false, hasGuests: false, isMadeByService: false, isLocked: false };
const added = ({ id, title, place, notes, when, isFor }: NewEvent): ImportedEvent => {
  if ("firstDay" in when) return { id, version: "1", updatedAt: Date.now(), isPrivate: false, title, place, notes, isFor, traits: plain, when };
  const [startAt, endAt] = [when.start, when.end].map((time) => atMinutes(time.day, time.minutes, when.timeZone));
  return { id, version: "1", updatedAt: Date.now(), isPrivate: false, title, place, notes, isFor, traits: plain, when: { startAt, endAt, startZone: when.timeZone, endZone: when.timeZone } };
};

// The made-up service: what is on it, each Event it was asked to add, and what it
// does in place of adding one, or before it says so.
const service = {
  events: new Map<string, ImportedEvent>(),
  asked: [] as NewEvent[],
  // What each read asked for: everything, or the changes since a token.
  kinds: [] as ("all" | "changes")[],
  add: undefined as undefined | ((event: NewEvent) => Promise<ImportedEvent | void>),
  read: undefined as undefined | (() => Promise<void>),
};
const put = (event: NewEvent) => service.events.get(event.id) ?? (service.events.set(event.id, added(event)), service.events.get(event.id)!);
const connector: CalendarConnector = {
  id: "fake",
  name: "Fake Calendar",
  area: "calendar",
  isPretend: true,
  arrives: { kind: "poll", everyMinutes: 15 },
  // It tells every Event as changed.
  read: async (_, from) => {
    service.kinds.push("token" in from ? "changes" : "all");
    const changes = [...service.events.values()];
    await service.read?.();
    return { changes, right: "write", token: "1" };
  },
  writes: {
    add: async (_, event) => {
      service.asked.push(event);
      return { isDone: true, now: (await service.add?.(event)) ?? put(event) };
    },
    // calendarEdits.test.ts is about these.
    change: () => Promise.reject(new Error("No test here changes an Event")),
    remove: () => Promise.reject(new Error("No test here deletes an Event")),
    restore: () => Promise.reject(new Error("No test here brings back an Event")),
    // calendarSeries.test.ts is about these.
    addSeries: () => Promise.reject(new Error("No test here adds a series")),
    removeSeries: () => Promise.reject(new Error("No test here deletes a series")),
  },
};

let log: MockInstance[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("CONNECTORS", "google-calendar");
  vi.stubEnv("ALLOW_DEMO_SEED", "true");
  CALENDAR_CONNECTORS.fake = connector;
  Object.assign(service, { events: new Map(), asked: [], kinds: [], add: undefined, read: undefined });
  log = (["error", "warn", "log", "info", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});
afterEach(() => {
  // Whatever a test did: no log holds a word of an Event, or an address.
  expect(JSON.stringify(log.flatMap((l) => l.mock.calls))).not.toMatch(SECRET);
  vi.restoreAllMocks();
  delete CALENDAR_CONNECTORS.fake;
  delete CALENDAR_CONNECTORS["google-calendar"];
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

// Lets everything run that is due now, and whatever it starts, for so many seconds.
// The job of a switch is due in weeks.
async function settle(t: T, seconds = 1) {
  for (const _ of [1, 2]) {
    for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(seconds * 25);
    await t.finishInProgressScheduledFunctions();
  }
}
const turn = (t: T, memberId: Id<"members">, calendarId: Id<"calendars">, isOn: boolean) => t.run(async (ctx) => await setMayWrite(ctx, (await ctx.db.get("members", memberId))!, calendarId, isOn));

async function setup(over: Partial<NewCalendar> = {}) {
  const t = newTest();
  const { parentId: pat, childId: sam, asParent, asChild } = await familyWithParentAndChild(t);
  const alex = await t.run(async (ctx) => await ctx.db.insert("members", { name: "Alex", email: "alex@example.org", role: "parent", workosUserId: "user_alex" }));
  const calendarId = await t.run(async (ctx) => await addCalendar(ctx, { connectorId: "fake", externalId: ADDRESS, name: "Family", color: "teal", timeZone: NY, right: "write", shownTo: "everyone", ...over }));
  await settle(t);
  return { t, pat, sam, alex, asPat: asParent, asSam: asChild, asAlex: t.withIdentity({ subject: "user_alex" }), calendarId };
}
type Setup = Awaited<ReturnType<typeof setup>>;
async function open(over: Partial<NewCalendar> = {}): Promise<Setup> {
  const made = await setup(over);
  await turn(made.t, made.pat, made.calendarId, true);
  return made;
}

type As = Pick<T, "query" | "mutation">;
const ask = async (as: As, calendarId: string, over: object = {}) => (await as.mutation(api.calendar.add, { calendarId, event: { ...ASKED, ...over } })).changeId!;
const change = (as: As, changeId: string) => as.query(api.calendar.change, { changeId });
const refusal = async (run: Promise<unknown>): Promise<unknown> =>
  await run.then(
    () => "no refusal",
    (err: unknown) => (err instanceof ConvexError ? err.data : `an error: ${(err as Error).message}`),
  );
const titles = async (as: As) => (await as.query(api.calendar.week, { first: TODAY })).events.map((e) => e.title);
const changes = (t: T) => t.run(async (ctx) => await ctx.db.query("eventChanges").collect());
const rows = (t: T) => t.run(async (ctx) => await ctx.db.query("events").collect());
const calendar = (t: T, id: Id<"calendars">) => t.run(async (ctx) => (await ctx.db.get("calendars", id))!);
const jobs = (t: T) => t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());
const activity = async (as: As) => (await as.query(api.activity.recent, {})).map((e) => [e.action, e.actorName, e.subjectName, e.summary]);

describe("the switch that lets the app write to a calendar", () => {
  const mayAdd = async ({ asPat, calendarId }: Setup) => [(await asPat.query(api.calendar.addTo, {})).length, await refusal(ask(asPat, calendarId))];

  it("is off for each new calendar, and nothing goes to one before a Parent turns it on", async () => {
    const s = await setup();
    expect(await calendar(s.t, s.calendarId)).toMatchObject({ mayWrite: false });
    expect(await mayAdd(s)).toEqual([0, NO_SUCH_CALENDAR]);
    await turn(s.t, s.pat, s.calendarId, true);
    expect(await mayAdd(s)).toEqual([1, "no refusal"]);
    await turn(s.t, s.pat, s.calendarId, false);
    expect(await mayAdd(s)).toEqual([0, NO_SUCH_CALENDAR]);
    expect(await calendar(s.t, s.calendarId)).toMatchObject({ mayWrite: false });
  });

  it("is for one calendar, and says nothing of another", async () => {
    const s = await open();
    const other = await s.t.run(async (ctx) => await addCalendar(ctx, { connectorId: "fake", externalId: "secret-other@calendar.example.com", name: "Other", color: "red", timeZone: NY, right: "write", shownTo: "everyone" }));
    await settle(s.t);
    expect([(await s.asPat.query(api.calendar.addTo, {})).map((c) => c._id), await refusal(ask(s.asPat, other))]).toEqual([[s.calendarId], NO_SUCH_CALENDAR]);
  });

  it("stays off for every calendar but a pretend one, and for that where the made-up Family may not be", async () => {
    CALENDAR_CONNECTORS["google-calendar"] = googleCalendar(async () => "ya29.none");
    const s = await setup();
    const no = "The app only reads that calendar";
    await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { connectorId: "google-calendar" }));
    expect(await refusal(turn(s.t, s.pat, s.calendarId, true))).toBe(no);
    await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { connectorId: "fake" }));
    CALENDAR_CONNECTORS.fake = { ...connector, writes: undefined };
    expect(await refusal(turn(s.t, s.pat, s.calendarId, true))).toBe(no);
    CALENDAR_CONNECTORS.fake = connector;
    vi.stubEnv("ALLOW_DEMO_SEED", "");
    expect(await refusal(turn(s.t, s.pat, s.calendarId, true))).toBe(no);
    expect(await jobs(s.t)).toHaveLength(1);
  });

  it("holds for as long as nobody turns it off, by one job at a time", async () => {
    const s = await open();
    await turn(s.t, s.pat, s.calendarId, true);
    for (let day = 0; day < 65; day++) {
      await vi.advanceTimersByTimeAsync(DAY);
      await s.t.finishInProgressScheduledFunctions();
    }
    const pending = async () => (await jobs(s.t)).filter((job) => job.name === "calendarWrites:renewSwitch" && job.state.kind === "pending").length;
    expect([await pending(), (await s.asPat.query(api.calendar.addTo, {})).length]).toEqual([1, 1]);
    await turn(s.t, s.pat, s.calendarId, false);
    expect(await pending()).toBe(0);
  });

  // A Backup holds the rows and no jobs.
  it("is off after a restore, whatever the row says, until a Parent turns it on again", async () => {
    const s = await open();
    const restored = await calendar(s.t, s.calendarId);
    const putBack = () => s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { mayWrite: restored.mayWrite, writeJobId: restored.writeJobId }));
    await turn(s.t, s.pat, s.calendarId, false);
    await putBack();
    expect([(await calendar(s.t, s.calendarId)).mayWrite, ...(await mayAdd(s))]).toEqual([true, 0, NO_SUCH_CALENDAR]);
    // Neither does the job that was, when it runs, bring it back.
    await s.t.mutation(internal.calendarWrites.renewSwitch, { calendarId: s.calendarId, due: 0 });
    expect(await mayAdd(s)).toEqual([0, NO_SUCH_CALENDAR]);
    // In another deployment there is no such job at all.
    for (const writeJobId of [undefined, "", "no such job"]) {
      await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { writeJobId }));
      expect(await mayAdd(s)).toEqual([0, NO_SUCH_CALENDAR]);
    }
    await turn(s.t, s.pat, s.calendarId, true);
    expect(await mayAdd(s)).toEqual([1, "no refusal"]);
  });

  it("is off too for a calendar that was taken out of the app, once a restore brings it back", async () => {
    const s = await open();
    const { _id, _creationTime, ...restored } = await calendar(s.t, s.calendarId);
    await s.t.run(async (ctx) => await dropCalendar(ctx, s.calendarId));
    await settle(s.t);
    const calendarId = await s.t.run(async (ctx) => await ctx.db.insert("calendars", restored));
    expect([restored.mayWrite, ...(await mayAdd({ ...s, calendarId }))]).toEqual([true, 0, NO_SUCH_CALENDAR]);
  });

  it("opens nothing that the service does not: no write there, no longer shared, never read, or off here", async () => {
    const s = await open();
    const { right, notSharedSince, readFrom } = await calendar(s.t, s.calendarId);
    for (const closed of [{ right: "read" }, { right: "busy" }, { notSharedSince: NOW }, { readFrom: undefined }] satisfies Partial<Doc<"calendars">>[]) {
      await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, closed));
      expect([closed, ...(await mayAdd(s))]).toEqual([closed, 0, NO_SUCH_CALENDAR]);
      await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { right, notSharedSince, readFrom }));
    }
    vi.stubEnv("ALLOW_DEMO_SEED", "");
    expect(await mayAdd(s)).toEqual([0, NO_SUCH_CALENDAR]);
  });
});

describe("a new Event", () => {
  it("is in the week as soon as the service has it, and stays one after the next read", async () => {
    const s = await open();
    const changeId = await ask(s.asPat, s.calendarId, { memberIds: [s.sam] });
    expect([await change(s.asPat, changeId), await titles(s.asSam)]).toEqual([{ status: "waiting", reason: undefined }, []]);
    // Before any read could have brought it.
    let atOnce: unknown;
    service.read = async () => void (atOnce ??= await titles(s.asSam));
    await settle(s.t);
    expect(atOnce).toEqual([ASKED.title]);
    expect(await change(s.asPat, changeId)).toEqual({ status: "sent", reason: undefined });
    const before = await rows(s.t);
    expect(before).toMatchObject([{ title: ASKED.title, place: ASKED.place, notes: ASKED.notes, startAt: at(1, 16), endAt: at(1, 17), startZone: NY, memberIds: [s.sam], changeable: true, isBusy: false }]);
    // Read again, by its changes and then whole, it is the same one.
    for (const [wait, kind] of [[16 * MINUTE, "changes"], [8 * DAY, "all"]] as const) {
      vi.setSystemTime(Date.now() + wait);
      service.kinds = [];
      await s.t.mutation(internal.connections.pollDue, {});
      await settle(s.t);
      expect([service.kinds, await rows(s.t)]).toEqual([[kind], before]);
    }
    expect((await s.t.run(async (ctx) => await ctx.db.query("calendarReads").first()))?.held).toBe(1);
  });

  it("goes to the service once, with an id of the app's own that nothing else has", async () => {
    const s = await open();
    for (let i = 0; i < 3; i++) await ask(s.asPat, s.calendarId);
    await settle(s.t);
    const ids = service.asked.map(({ id }) => id);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(service.asked[0]).toEqual({ id: ids[0], title: ASKED.title, place: ASKED.place, notes: ASKED.notes, when: ASKED.when, isFor: [] });
    expect((await changes(s.t)).map((row) => row.externalId)).toEqual(ids);
  });

  it("is not taken out again by a read that began before it was there", async () => {
    const s = await open();
    service.events.set("other", { ...added({ ...ASKED, id: "other", isFor: [] }), title: "Title of other" });
    // The service answers with what it had then, once the new one is there.
    let goOn = () => {};
    const waits = new Promise<void>((resolve) => (goOn = resolve));
    service.read = () => ((service.read = undefined), waits);
    vi.setSystemTime(Date.now() + 16 * MINUTE);
    await s.t.mutation(internal.connections.pollDue, {});
    await vi.advanceTimersByTimeAsync(10);
    const changeId = await ask(s.asPat, s.calendarId);
    for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(10);
    expect(await change(s.asPat, changeId)).toMatchObject({ status: "sent" });
    goOn();
    await settle(s.t);
    expect((await titles(s.asPat)).sort()).toEqual([ASKED.title, "Title of other"]);
  });

  it("makes room by a read of everything when the calendar is full", async () => {
    service.events.set("gone", added({ ...ASKED, id: "gone", isFor: [] }));
    const s = await open();
    service.events.clear();
    // As if the rest of them were in the copy too.
    await s.t.run(async (ctx) => await ctx.db.patch("calendarReads", (await ctx.db.query("calendarReads").first())!._id, { held: MAX_EVENTS }));
    const held: number[] = [];
    service.read = async () => void held.push((await rows(s.t)).length);
    service.kinds = [];
    const changeId = await ask(s.asPat, s.calendarId);
    await settle(s.t);
    expect([await change(s.asPat, changeId), service.kinds, held, (await rows(s.t)).map((e) => e.externalId)]).toEqual([{ status: "sent", reason: undefined }, ["changes", "all"], [1, 1], [service.asked[0].id]]);
  });

  it("is on its days where the calendar is, and has to be on days that the app shows", async () => {
    const s = await open();
    const { readFrom, readTo } = await calendar(s.t, s.calendarId);
    const no = "That day is too far away for the app to show. Add the Event in the calendar itself.";
    const days = (firstDay: number, lastDay: number) => refusal(ask(s.asPat, s.calendarId, { when: { firstDay, lastDay } }));
    expect([await days(readFrom! - 1, readFrom!), await days(readTo!, readTo! + 1)]).toEqual([no, no]);
    expect([await days(readFrom!, readFrom!), await days(readTo!, readTo!)]).toEqual(["no refusal", "no refusal"]);
    // The last day there is over in Auckland, and not yet begun in Honolulu.
    const lateOn = (timeZone: string) => refusal(ask(s.asPat, s.calendarId, { when: { start: { day: readTo!, minutes: 22 * 60 }, end: { day: readTo!, minutes: 23 * 60 }, timeZone } }));
    expect([await lateOn("Pacific/Auckland"), await lateOn("Pacific/Honolulu")]).toEqual(["no refusal", no]);
  });

  it("is for Members, by their ids, and is refused in words that repeat nothing", async () => {
    const s = await open();
    const refusals = [];
    const left = await s.t.run(async (ctx) => {
      const id = await ctx.db.insert("members", { name: "Kim", email: "kim@example.org", role: "child" });
      await ctx.db.delete("members", id);
      return id;
    });
    for (const over of [{ memberIds: ["secret"] }, { memberIds: [s.calendarId] }, { memberIds: [s.pat, left] }, { title: " " }, { title: "Title".repeat(100) }, { when: { ...ASKED.when, timeZone: "secret/zone" } }, { when: { ...ASKED.when, end: ASKED.when.start } }]) {
      refusals.push(await refusal(ask(s.asPat, s.calendarId, over)));
    }
    expect(refusals).toEqual(["An Event is for Members of this Family", "An Event is for Members of this Family", "An Event is for Members of this Family", "Give the Event a title", "A title is at most 300 characters", "That is not a time zone", "An Event has to end after it starts"]);
    for (const event of [null, 5, "secret", [], {}]) expect(await refusal(s.asPat.mutation(api.calendar.add, { calendarId: s.calendarId, event: event as never }))).toBe("Give the Event a title");
    // Convex checks none of the arguments, so none is where it should be.
    for (const args of [undefined, {}, { calendarId: s.calendarId }]) expect(await refusal(s.asPat.mutation(api.calendar.add, args as never))).toBe("Give the Event a title");
    for (const args of [{ event: ASKED }, { calendarId: 5, event: ASKED }]) expect(await refusal(s.asPat.mutation(api.calendar.add, args as never))).toBe(NO_SUCH_CALENDAR);
    expect([service.asked, await changes(s.t)]).toEqual([[], []]);
  });

  it("goes nowhere when whoever asked may no longer add it by the time it is sent", async () => {
    const closing: Record<string, (s: Setup) => Promise<unknown>> = {
      "the switch is off": (s) => turn(s.t, s.alex, s.calendarId, false),
      "the calendar is not shown to them": (s) => s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { shownTo: [s.alex] })),
      "they are no Parent": (s) => s.t.run(async (ctx) => await ctx.db.patch("members", s.pat, { role: "child" })),
      "they left": (s) => s.t.run(async (ctx) => await ctx.db.delete("members", s.pat)),
      "the calendar is out of the app": (s) => s.t.run(async (ctx) => await ctx.db.delete("calendars", s.calendarId)),
      "the Connector is off": async () => vi.stubEnv("ALLOW_DEMO_SEED", ""),
    };
    for (const [name, close] of Object.entries(closing)) {
      vi.stubEnv("ALLOW_DEMO_SEED", "true");
      const s = await open();
      await ask(s.asPat, s.calendarId);
      await close(s);
      await settle(s.t);
      expect([name, service.asked, (await changes(s.t)).map((row) => [row.status, row.reason])]).toEqual([name, [], [["failed", "notAllowed"]]]);
    }
  });
});

describe("a write that waits", () => {
  it("is sent by its own job alone, and never again", async () => {
    const s = await open();
    const changeId = await ask(s.asPat, s.calendarId);
    await settle(s.t);
    expect(service.asked).toHaveLength(1);
    const [sent] = await changes(s.t);
    // As a Backup of the moment before has it: its job has run.
    await s.t.run(async (ctx) => await ctx.db.patch("eventChanges", sent._id, { status: "waiting" }));
    expect(await change(s.asPat, changeId)).toEqual({ status: "notKnown", reason: undefined });
    for (const jobId of [sent.jobId, undefined, "no such job"]) {
      await s.t.run(async (ctx) => await ctx.db.patch("eventChanges", sent._id, { jobId }));
      await s.t.action(internal.calendarWrites.send, { changeId: sent._id });
      vi.setSystemTime(Date.now() + DAY);
      await s.t.mutation(internal.connections.pollDue, {});
      await settle(s.t);
      expect([jobId, service.asked.length, await change(s.asPat, changeId)]).toEqual([jobId, 1, { status: "notKnown", reason: undefined }]);
    }
  });

  it("is not sent when its row is gone, and nothing is kept for it", async () => {
    const s = await open();
    service.add = async () => void (await s.t.run(async (ctx) => await ctx.db.delete("eventChanges", (await ctx.db.query("eventChanges").first())!._id)));
    await ask(s.asPat, s.calendarId);
    await settle(s.t);
    expect([service.asked.length, await changes(s.t)]).toEqual([1, []]);
    await ask(s.asPat, s.calendarId);
    await s.t.run(async (ctx) => await ctx.db.delete("eventChanges", (await ctx.db.query("eventChanges").first())!._id));
    await settle(s.t);
    expect(service.asked).toHaveLength(1);
  });

  it("has a job that names it and nothing of the Event", async () => {
    const s = await open();
    const changeId = await ask(s.asPat, s.calendarId);
    await settle(s.t);
    expect((await jobs(s.t)).filter((job) => job.name === "calendarWrites:send").map((job) => job.args)).toEqual([[{ changeId }]]);
    expect(JSON.stringify(await jobs(s.t))).not.toMatch(SECRET);
  });
});

describe("a write that goes wrong", () => {
  it("says why in one word, and shows nothing in the week", async () => {
    for (const kind of WRITE_REFUSALS) {
      const s = await open();
      service.add = () => Promise.reject(new WriteRefusal(kind));
      const changeId = await ask(s.asPat, s.calendarId);
      await settle(s.t);
      expect([await change(s.asPat, changeId), await rows(s.t)]).toEqual([kind === "notKnown" ? { status: "notKnown", reason: undefined } : { status: "failed", reason: kind }, []]);
      expect(log[0].mock.lastCall).toEqual([`Calendar ${s.calendarId} could not be changed (add): ${kind}`]);
      expect((await activity(s.asPat)).map(([action]) => action)).toEqual(["calendar.changed"]);
    }
  });

  it("is not known when the service says something else, or nothing for too long", async () => {
    const odd: (() => Promise<unknown>)[] = [
      () => Promise.reject(new Error("secret Title")),
      () => Promise.reject(new CalendarRefusal("unavailable")),
      () => Promise.resolve({ ...added({ ...ASKED, id: "another", isFor: [] }) }),
      () => Promise.resolve("secret"),
      () => new Promise(() => {}),
    ];
    for (const [i, give] of odd.entries()) {
      const s = await open();
      service.add = give as typeof service.add;
      const changeId = await ask(s.asPat, s.calendarId);
      // The last one ends when the core has waited long enough.
      for (let n = 0; n < 160; n++) await vi.advanceTimersByTimeAsync(1000);
      await settle(s.t);
      expect([i, await change(s.asPat, changeId), await rows(s.t)]).toEqual([i, { status: "notKnown", reason: undefined }, []]);
    }
  });

  it("can be tried again when nobody knows, with the same id, so there is one Event", async () => {
    const s = await open();
    // It is there, and the answer is lost.
    service.add = async (event) => {
      put(event);
      throw new WriteRefusal("notKnown");
    };
    const again = async (changeId: string) => (await s.asPat.mutation(api.calendar.tryAgain, { changeId })).changeId;
    const first = await ask(s.asPat, s.calendarId);
    expect(await again(first)).toBe(first);
    await settle(s.t);
    service.add = undefined;
    // Two taps, or two tabs: two requests at one moment are what Google does not
    // promise to tell apart.
    const second = await again(first);
    expect([second === first, await again(first), await again(second)]).toEqual([false, second, second]);
    await settle(s.t);
    expect([await change(s.asPat, second), await titles(s.asPat), service.events.size]).toEqual([{ status: "sent", reason: undefined }, [ASKED.title], 1]);
    // Nor once it is there.
    expect([await again(first), await again(second)]).toEqual([second, second]);
    await settle(s.t);
    expect(service.asked).toEqual([service.asked[0], service.asked[0]]);
  });

  // "Nothing was added" would have the person write it anew, with another id.
  it("stays not known when another try gets a no, because the first may have arrived", async () => {
    const nos: Record<string, (s: Setup) => unknown> = {
      ...Object.fromEntries((["notAllowed", "notTaken", "unavailable"] as const).map((kind) => [kind, () => (service.add = () => Promise.reject(new WriteRefusal(kind)))])),
      "the switch is off": (s) => turn(s.t, s.pat, s.calendarId, false),
    };
    for (const [name, sayNo] of Object.entries(nos)) {
      const s = await open();
      service.add = () => Promise.reject(new WriteRefusal("notKnown"));
      const first = await ask(s.asPat, s.calendarId);
      await settle(s.t);
      const { changeId } = await s.asPat.mutation(api.calendar.tryAgain, { changeId: first });
      await sayNo(s);
      await settle(s.t);
      expect([name, await change(s.asPat, changeId)]).toEqual([name, { status: "notKnown", reason: undefined }]);
    }
  });

  it("failed for sure when the service says that it was there and is deleted", async () => {
    const s = await open();
    service.add = () => Promise.reject(new WriteRefusal("notKnown"));
    const first = await ask(s.asPat, s.calendarId);
    await settle(s.t);
    service.add = () => Promise.reject(new WriteRefusal("gone"));
    const { changeId } = await s.asPat.mutation(api.calendar.tryAgain, { changeId: first });
    await settle(s.t);
    expect(await change(s.asPat, changeId)).toEqual({ status: "failed", reason: "gone" });
  });

  it("can be tried again after a restore only once a Parent turned the switch on again", async () => {
    const s = await open();
    service.add = () => Promise.reject(new WriteRefusal("notKnown"));
    const changeId = await ask(s.asPat, s.calendarId);
    await settle(s.t);
    await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { writeJobId: "no such job" }));
    expect(await refusal(s.asPat.mutation(api.calendar.tryAgain, { changeId }))).toBe(NO_SUCH_CALENDAR);
    await turn(s.t, s.pat, s.calendarId, true);
    expect(await refusal(s.asPat.mutation(api.calendar.tryAgain, { changeId }))).toBe("no refusal");
  });
});

describe("the limits for the whole Family", () => {
  const told = async (t: T) => (await jobs(t)).filter((job) => job.name === "pushNode:send").map((job) => job.args[0] as { memberIds: string[]; message: { title: string; body: string; url: string } });
  beforeEach(() => {
    for (const key of ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"]) vi.stubEnv(key, "made-up");
    vi.stubEnv("VAPID_SUBJECT", "https://family.example.org");
  });
  const many = async (s: Setup, n: number) => {
    for (let i = 0; i < n; i++) await ask(i % 2 ? s.asPat : s.asAlex, s.calendarId);
  };

  it(`are ${MAX_AN_HOUR} in an hour: then the app stops, and tells the Parents once`, async () => {
    expect([MAX_AN_HOUR, MAX_A_DAY]).toEqual([20, 50]);
    const s = await open();
    await many(s, 19);
    expect(await told(s.t)).toEqual([]);
    await many(s, 1);
    expect(await told(s.t)).toEqual([{ memberIds: [s.pat, s.alex], message: { title: "Calendar", body: expect.stringContaining("so it has stopped"), url: "/activity" } }]);
    expect([await refusal(ask(s.asPat, s.calendarId)), await refusal(ask(s.asAlex, s.calendarId))]).toEqual([TOO_MANY, TOO_MANY]);
    expect((await activity(s.asPat)).filter(([, , , summary]) => summary?.includes("limit"))).toEqual([["calendar.changed", "Alex", undefined, "reached the limit of 20 changes to calendars in an hour and 50 in a day"]]);
    vi.setSystemTime(Date.now() + HOUR + MINUTE);
    expect(await refusal(ask(s.asPat, s.calendarId))).toBe("no refusal");
    expect(await told(s.t)).toHaveLength(1);
  });

  it("tell the Parents once, and not again for each Event that finds the room of an old one", async () => {
    const s = await open();
    await many(s, 1);
    vi.setSystemTime(Date.now() + 30 * MINUTE);
    await many(s, 19);
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    await many(s, 1);
    expect([await refusal(ask(s.asPat, s.calendarId)), (await told(s.t)).length]).toEqual([TOO_MANY, 1]);
  });

  // A name would say that Pat has a calendar that Alex may not know of.
  it("name nobody when the last one goes to a calendar that not every Parent sees", async () => {
    const s = await setup({ shownTo: "everyone" });
    await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { shownTo: [s.pat] }));
    await turn(s.t, s.pat, s.calendarId, true);
    for (let i = 0; i < MAX_AN_HOUR; i++) await ask(s.asPat, s.calendarId);
    expect([(await told(s.t)).length, await activity(s.asAlex)]).toEqual([1, [["calendar.changed", undefined, undefined, expect.stringMatching(/^reached the limit/)]]]);
  });

  it(`are ${MAX_A_DAY} in a day, whatever became of them`, async () => {
    const s = await open();
    service.add = () => Promise.reject(new WriteRefusal("notTaken"));
    for (const n of [19, 19, 12]) {
      expect(await refusal(ask(s.asPat, s.calendarId))).toBe("no refusal");
      await many(s, n - 1);
      vi.setSystemTime(Date.now() + 2 * HOUR);
    }
    expect([(await changes(s.t)).length, (await told(s.t)).length, await refusal(ask(s.asPat, s.calendarId))]).toEqual([50, 1, TOO_MANY]);
    vi.setSystemTime(Date.now() + DAY);
    expect(await refusal(ask(s.asPat, s.calendarId))).toBe("no refusal");
  });

  it("count another try too, so that no fault goes round and round", async () => {
    const s = await open();
    service.add = () => Promise.reject(new WriteRefusal("notKnown"));
    let changeId: string = await ask(s.asPat, s.calendarId);
    for (let i = 1; i < MAX_AN_HOUR; i++) {
      await settle(s.t);
      ({ changeId } = await s.asPat.mutation(api.calendar.tryAgain, { changeId }));
    }
    await settle(s.t);
    expect([await refusal(s.asPat.mutation(api.calendar.tryAgain, { changeId })), service.asked.length]).toEqual([TOO_MANY, MAX_AN_HOUR]);
  });
});

describe("what others hear of it", () => {
  it("is who added it and for whom, and no word of the Event or the calendar", async () => {
    const s = await open();
    await ask(s.asPat, s.calendarId, { memberIds: [s.sam] });
    await ask(s.asAlex, s.calendarId, { memberIds: [s.sam, s.pat] });
    await ask(s.asPat, s.calendarId);
    await settle(s.t);
    expect((await activity(s.asPat)).reverse()).toEqual([
      ["calendar.changed", "Pat", undefined, "let the app change a calendar"],
      ["event.changed", "Pat", "Sam", "added an Event for Sam"],
      ["event.changed", "Alex", undefined, "added an Event for Sam and Pat"],
      ["event.changed", "Pat", undefined, "added an Event"],
    ]);
    await turn(s.t, s.alex, s.calendarId, false);
    expect((await activity(s.asPat))[0]).toEqual(["calendar.changed", "Alex", undefined, "stopped the app from changing a calendar"]);
    expect(JSON.stringify(await s.t.run(async (ctx) => await ctx.db.query("activity").collect()))).not.toMatch(SECRET);
  });

  // Every Parent reads the Activity, and one of them may not know of the calendar.
  it("is nothing where a calendar is shown to Members by name", async () => {
    const s = await setup();
    await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { shownTo: [s.pat] }));
    await turn(s.t, s.pat, s.calendarId, true);
    await ask(s.asPat, s.calendarId);
    await settle(s.t);
    await turn(s.t, s.pat, s.calendarId, false);
    expect([await titles(s.asPat), await titles(s.asAlex), await activity(s.asAlex)]).toEqual([[ASKED.title], [], []]);
  });
});

describe("what the app was asked to write", () => {
  it(`is kept for ${KEPT_FOR_DAYS} days`, async () => {
    const s = await open();
    await ask(s.asPat, s.calendarId);
    await settle(s.t);
    vi.setSystemTime(Date.now() + (KEPT_FOR_DAYS - 1) * DAY);
    await ask(s.asPat, s.calendarId);
    // More than go at once.
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.query("eventChanges").first())!;
      for (let i = 0; i < 150; i++) await ctx.db.insert("eventChanges", row);
    });
    await s.t.mutation(internal.calendarWrites.forgetOld, {});
    expect(await changes(s.t)).toHaveLength(152);
    vi.setSystemTime(Date.now() + 2 * DAY);
    await s.t.mutation(internal.calendarWrites.forgetOld, {});
    await settle(s.t);
    expect(await changes(s.t)).toHaveLength(1);
  });

  it("goes with its calendar", async () => {
    const s = await open();
    await ask(s.asPat, s.calendarId);
    await settle(s.t);
    await s.t.run(async (ctx) => await dropCalendar(ctx, s.calendarId));
    await settle(s.t);
    expect([await changes(s.t), await rows(s.t)]).toEqual([[], []]);
  });
});

describe("with the made-up Google behind it", () => {
  it("one Event comes of a lost answer, and Google keeps whom it is for", async () => {
    const google = new MadeUpGoogle({ id: ADDRESS, timeZone: NY, role: "writer" });
    CALENDAR_CONNECTORS["google-calendar"] = googleCalendar(async () => "ya29.made-up-token");
    const s = await setup({ connectorId: "google-calendar" });
    // As a Parent's yes would leave it.
    await s.t.run(async (ctx) => {
      const { calendarId } = s;
      await ctx.db.patch("calendars", calendarId, { mayWrite: true, writeJobId: await ctx.scheduler.runAfter(20 * DAY, internal.calendarWrites.renewSwitch, { calendarId, due: 0 }) });
    });
    let isLost = false;
    google.onTheWay = (asked, own) => (asked.method === "POST" && !isLost ? ((isLost = true), answer(500, "secret")) : own);
    const changeId = await ask(s.asPat, s.calendarId, { memberIds: [s.sam] });
    await settle(s.t, 10);
    expect([await change(s.asPat, changeId), google.all().length, google.mailed]).toEqual([{ status: "sent", reason: undefined }, 1, []]);
    const before = await rows(s.t);
    expect(before).toMatchObject([{ title: ASKED.title, memberIds: [s.sam], startAt: at(1, 16) }]);
    // Read again, by its changes and then whole, it is the same one.
    for (const wait of [16 * MINUTE, 8 * DAY]) {
      vi.setSystemTime(Date.now() + wait);
      google.asked.length = 0;
      await s.t.mutation(internal.connections.pollDue, {});
      await settle(s.t);
      expect([google.asked.some(({ url }) => url.searchParams.has("timeMin")), await rows(s.t)]).toEqual([wait > DAY, before]);
    }
  });
});
