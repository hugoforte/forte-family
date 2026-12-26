// The copy of a calendar against a made-up service that keeps versions, gives
// pages and tokens, and fails when it is told to. All Members, calendars and
// Events are made up.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { BYTES_A_SECOND, MAX_PAGES } from "./calendarSync";
import { CALENDAR_CONNECTORS, enabledCalendarConnectors, enabledConnectors, ALL_CONNECTORS } from "./connectors";
import { CalendarRefusal, type CalendarConnector, type CalendarPage, type GoneEvent, type ImportedEvent, type ReadFrom } from "./connectors/types";
import { addCalendar, DAYS_AHEAD, DAYS_BACK, EMPTY_BELIEVED_UP_TO, failRead, finishRead, KEPT_AT_ONCE, type NewCalendar, type ReadFailure } from "./lib/calendarCopy";
import { MAX_CALENDARS, MAX_EVENTS } from "./lib/calendarRules";
import { guestMark } from "./lib/guestMark";
import { atMinutes } from "./lib/repeat";
import { familyWithParentAndChild, newTest } from "./test.setup";

type T = ReturnType<typeof newTest>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NY = "America/New_York";
// Monday, January 4, 2027, at 7:00 AM in New York.
const NOW = Date.UTC(2027, 0, 4, 12);
const TODAY = Date.UTC(2027, 0, 4) / DAY;
const at = (day: number, hour: number) => atMinutes(TODAY + day, hour * 60, NY);
const ADDRESS = "secret-address@calendar.example.com";
// The scheduler moves the fake clock on by a few milliseconds.
const near = (time: number) => expect.closeTo(time, -3);

const event = (id: string, day: number, over: Partial<ImportedEvent> = {}): ImportedEvent => ({
  id,
  version: "1",
  updatedAt: NOW - DAY,
  uid: `${id}@calendar.example.com`,
  when: { startAt: at(day, 16), endAt: at(day, 17), startZone: NY, endZone: NY },
  isPrivate: false,
  title: `Title of ${id}`,
  place: `Place of ${id}`,
  notes: `Notes of ${id}`,
  traits: { isInvitation: false, hasGuests: false, isMadeByService: false, isLocked: false },
  ...over,
});

// A calendar at the service: what is on it now, and each change in order, which
// a token counts.
const service = {
  events: new Map<string, ImportedEvent>(),
  log: [] as { id: string; gone?: GoneEvent }[],
  pageSize: 250,
  right: undefined as CalendarPage["right"],
  asked: [] as { externalId: string; from: ReadFrom; page?: string }[],
  // Called before each page; throws or gives a page of its own.
  before: undefined as undefined | ((from: ReadFrom, page: string | undefined) => CalendarPage | void | Promise<CalendarPage | void>),
  reset() {
    Object.assign(this, { events: new Map(), log: [], pageSize: 250, right: undefined, asked: [], before: undefined });
  },
  put(...events: ImportedEvent[]) {
    for (const e of events) {
      this.events.set(e.id, e);
      this.log.push({ id: e.id });
    }
  },
  remove(id: string, updatedAt = Date.now()) {
    this.events.delete(id);
    this.log.push({ id, gone: { id, isGone: true, updatedAt } });
  },
};

const spanOf = ({ when }: ImportedEvent) => ("firstDay" in when ? [atMinutes(when.firstDay, 0, NY), atMinutes(when.lastDay + 1, 0, NY)] : [when.startAt, when.endAt]);

const connector: CalendarConnector = {
  id: "fake",
  name: "Fake Calendar",
  area: "calendar",
  arrives: { kind: "poll", everyMinutes: 15 },
  read: async ({ externalId }, from, page) => {
    service.asked.push({ externalId, from, page });
    const own = await service.before?.(from, page);
    if (own) return own;
    const all: (ImportedEvent | GoneEvent)[] =
      "token" in from
        ? [...new Set(service.log.slice(Number(from.token)).map(({ id }) => id))].map((id) => service.events.get(id) ?? service.log.findLast((l) => l.id === id)!.gone!)
        : [...service.events.values()].filter((e) => spanOf(e)[0] < from.endAt && spanOf(e)[1] > from.startAt);
    const start = Number(page ?? 0);
    const next = start + service.pageSize;
    return { changes: all.slice(start, next), right: service.right, ...(next < all.length ? { nextPage: String(next) } : { token: String(service.log.length) }) };
  },
};

let errors: MockInstance;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("CONNECTORS", "fake");
  vi.stubEnv("ALLOW_DEMO_SEED", "");
  CALENDAR_CONNECTORS.fake = connector;
  service.reset();
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  // Whatever a test did: no log holds a word of an Event, or an address.
  expect(JSON.stringify(errors.mock.calls)).not.toMatch(/Title|Place|Notes|example\.com|secret/);
  errors.mockRestore();
  delete CALENDAR_CONNECTORS.fake;
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const settle = (t: T) => t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));
const calendars = (t: T) => t.run(async (ctx) => await ctx.db.query("calendars").collect());
const allReads = (t: T) => t.run(async (ctx) => await ctx.db.query("calendarReads").collect());
// The calendar with its row of reads, and with what they do not have spelled out.
const none = { syncToken: undefined, readFrom: undefined, readTo: undefined, error: undefined, notSharedSince: undefined, wasEmpty: undefined };
const calendarOf = async (t: T): Promise<Doc<"calendars"> & Omit<Doc<"calendarReads">, "_id">> => ({ ...none, ...(await allReads(t))[0], ...(await calendars(t))[0] });
// Whether each read since the last sync began from a token.
const reads = () => service.asked.filter(({ page }) => page === undefined).map(({ from }) => "token" in from);
const rows = (t: T) => t.run(async (ctx) => await ctx.db.query("events").collect());
const titles = async (t: T) => (await rows(t)).map((e) => e.title).sort();
const patch = (t: T, fields: Partial<Doc<"calendarReads">>) => t.run(async (ctx) => void (await ctx.db.patch("calendarReads", (await ctx.db.query("calendarReads").first())!._id, fields)));

// The next read, when it is due, or after so long.
async function sync(t: T, after?: number) {
  const { nextReadAt } = await calendarOf(t);
  vi.setSystemTime(after === undefined ? Math.max(Date.now(), nextReadAt) : Date.now() + after);
  service.asked = [];
  await t.mutation(internal.connections.pollDue, {});
  await settle(t);
}

// A Family with one calendar, read for the first time.
const setup = (...events: ImportedEvent[]) => setupWith(() => ({}), ...events);
async function setupWith(over: (ids: { pat: Id<"members">; sam: Id<"members"> }) => Partial<NewCalendar>, ...events: ImportedEvent[]) {
  const t = newTest();
  const { parentId: pat, childId: sam, asParent, asChild } = await familyWithParentAndChild(t);
  service.put(...events);
  const calendarId = await t.run(async (ctx) => await addCalendar(ctx, { connectorId: "fake", externalId: ADDRESS, name: "Family", color: "teal", timeZone: NY, right: "read", shownTo: "everyone", ...over({ pat, sam }) }));
  await settle(t);
  return { t, pat, sam, asParent, asChild, calendarId };
}
const week = (as: Pick<T, "query">, first = TODAY) => as.query(api.calendar.week, { first });
const copies = (as: Pick<T, "query">) => as.query(api.calendar.copies, {});

describe("the first read of a calendar", () => {
  it("brings in every page of the days around today, and says when", async () => {
    service.pageSize = 7;
    const { t, asChild } = await setup(...Array.from({ length: 20 }, (_, i) => event(`e${i}`, i)), event("old", -DAYS_BACK - 1), event("first", -DAYS_BACK), event("last", DAYS_AHEAD), event("far", DAYS_AHEAD + 1));
    expect(await titles(t)).toHaveLength(22);
    expect(await titles(t)).not.toContain("Title of far");
    expect(service.asked.map(({ page }) => page)).toEqual([undefined, "7", "14", "21"]);
    expect(service.asked[0].from).toEqual({ startAt: at(-DAYS_BACK, 0), endAt: at(DAYS_AHEAD + 1, 0) });
    expect(await calendarOf(t)).toMatchObject({ held: 22, readFrom: TODAY - DAYS_BACK, readTo: TODAY + DAYS_AHEAD, syncToken: "24", failures: 0, lastReadAt: near(NOW), nextReadAt: near(NOW + 15 * MINUTE) });
    expect((await week(asChild)).events.map((e) => e.title)).toEqual(Array.from({ length: 9 }, (_, i) => `Title of e${i}`));
  });

  it("asks for what changed from then on, no sooner than it is due", async () => {
    const { t } = await setup(event("stays", 1), event("changes", 2), event("goes", 3));
    const before = await rows(t);
    await sync(t, MINUTE);
    expect(service.asked).toEqual([]);
    service.put(event("changes", 4, { version: "2", updatedAt: NOW, title: "Title now" }), event("new", 5));
    service.remove("goes");
    await sync(t);
    expect(service.asked.map(({ from }) => from)).toEqual([{ token: "3" }]);
    expect(await titles(t)).toEqual(["Title now", "Title of new", "Title of stays"]);
    // The same row, so whoever has it open keeps it.
    expect((await rows(t)).find((e) => e.title === "Title now")).toMatchObject({ _id: before.find((e) => e.externalId === "changes")!._id, version: "2", firstDay: TODAY + 4 });
    expect(await calendarOf(t)).toMatchObject({ held: 3, syncToken: "6" });
  });

  it("counts its days from today where the calendar is", async () => {
    const { t } = await setupWith(() => ({ timeZone: "Pacific/Auckland" }));
    // It is Tuesday there already.
    expect(await calendarOf(t)).toMatchObject({ readFrom: TODAY + 1 - DAYS_BACK, readTo: TODAY + 1 + DAYS_AHEAD });
  });

  // Convex keeps a job's arguments, and a Backup of today holds the rows alone.
  it("is started with the calendar's id here and nothing else", async () => {
    const { t, calendarId } = await setup(event("a", 1));
    await sync(t);
    const jobs = await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.map((job) => [job.name, job.args])).toEqual([
      ["calendarSync:read", [{ calendarId }]],
      ["calendarSync:read", [{ calendarId }]],
    ]);
  });

  it("ends the same when it is done again: an Event is never there twice", async () => {
    const { t } = await setup(...Array.from({ length: 5 }, (_, i) => event(`e${i}`, i)));
    const before = await rows(t);
    await patch(t, { syncToken: "0" });
    await sync(t);
    await patch(t, { syncToken: undefined });
    await sync(t);
    expect(await rows(t)).toEqual(before);
    expect((await calendarOf(t)).held).toBe(5);
  });
});

describe("a private Event", () => {
  it("is Busy before anything is saved, and one that becomes private loses its words", async () => {
    const { t, asChild } = await setup(event("private", 1, { isPrivate: true }), event("later", 2));
    const { _id, _creationTime, calendarId, ...kept } = (await rows(t)).find((e) => e.externalId === "private")!;
    expect(kept).toEqual({ externalId: "private", version: "1", updatedAt: NOW - DAY, isBusy: true, allDay: false, firstDay: TODAY + 1, lastDay: TODAY + 1, isLong: false, startAt: at(1, 16), endAt: at(1, 17), memberIds: [], changeable: false });
    service.put(event("later", 2, { version: "2", updatedAt: NOW, isPrivate: true }));
    await sync(t);
    expect((await rows(t)).map((e) => [e.isBusy, e.title, e.notes])).toEqual([[true, undefined, undefined], [true, undefined, undefined]]);
    expect(JSON.stringify(await week(asChild))).not.toMatch(/Title|Place|Notes/);
  });

  it("stays Busy whatever an older answer says, and becomes Busy on one", async () => {
    const { t } = await setup(event("a", 1, { updatedAt: NOW - 10, isPrivate: true }), event("b", 2, { updatedAt: NOW - 10 }));
    service.put(event("a", 1, { updatedAt: NOW - 20 }), event("b", 2, { updatedAt: NOW - 20, isPrivate: true }));
    await sync(t);
    expect((await rows(t)).map((e) => [e.externalId, e.isBusy, e.title])).toEqual([["a", true, undefined], ["b", true, undefined]]);
  });

  it("is each one on a calendar that shows times only, and each of them when the service begins to show no more", async () => {
    const { t } = await setup(event("a", 1), event("b", 2));
    service.right = "busy";
    // Nothing on it changed, so the token alone would bring nothing.
    await sync(t);
    expect(service.asked.map(({ from }) => "token" in from)).toEqual([true, false]);
    expect((await rows(t)).map((e) => [e.isBusy, e.title])).toEqual([[true, undefined], [true, undefined]]);
    expect(await calendarOf(t)).toMatchObject({ right: "busy", held: 2 });
    service.right = "read";
    await sync(t);
    expect(await titles(t)).toEqual(["Title of a", "Title of b"]);
  });

  it("is not guessed at: an answer that shows more halfway is refused", async () => {
    const { t } = await setup(event("a", 1));
    await patch(t, { syncToken: undefined });
    service.before = (_, page) => (page ? { changes: [], right: "busy" } : { changes: [event("b", 1)], right: "read", nextPage: "2" });
    await sync(t);
    expect([await titles(t), (await calendarOf(t)).error]).toEqual([["Title of a"], "fault"]);
  });
});

describe("whom an Event is for", () => {
  const whoOf = async (t: T) => Object.fromEntries((await rows(t)).map((e) => [e.externalId, e.memberIds]));

  it("is whom the app wrote on it, else the Members among its guests, else nobody", async () => {
    const guests = [await guestMark("SAM@example.org "), await guestMark("grandma@example.com")];
    const { t, pat, sam } = await setup(event("guests", 1, { guests }), event("strangers", 2, { guests: guests.slice(1) }), event("none", 3), event("everyone", 4, { guests, isFor: [] }));
    // An address in place of its mark is nobody's.
    service.put(event("mark", 5, { guests, isFor: [pat, "someone who left"] }), event("address", 6, { guests: ["sam@example.org"] }));
    await sync(t);
    expect(await whoOf(t)).toEqual({ guests: [sam], strangers: [], none: [], everyone: [], mark: [pat], address: [] });
    // Nothing of a guest is kept, a Member's or another's.
    expect(JSON.stringify(await rows(t))).not.toMatch(new RegExp(`sam@|grandma|${guests.join("|")}`, "i"));
  });

  it("is the Member whose calendar it is, for a Busy one too, unless it says more", async () => {
    const guests = [await guestMark("pat@example.org")];
    const { t, pat, sam } = await setupWith(({ sam }) => ({ ownerId: sam }), event("own", 1), event("busy", 2, { isPrivate: true, guests }), event("pats", 3, { guests }));
    expect(await whoOf(t)).toEqual({ own: [sam], busy: [sam], pats: [pat] });
  });
});

describe("a series", () => {
  const occurrence = (n: number, over: Partial<ImportedEvent> = {}) => event(`soccer-${n}`, n * 7, { title: `Soccer ${n}`, uid: "soccer@calendar.example.com", seriesId: "soccer", originalStart: `2027-01-${4 + n * 7}`, ...over });

  it("is its occurrences: one that was moved is on its new day only, and one that was deleted is gone", async () => {
    const { t, asChild } = await setup(...[0, 1, 2, 3].map((n) => occurrence(n)));
    service.put(occurrence(1, { version: "2", updatedAt: NOW, when: { startAt: at(9, 10), endAt: at(9, 11) } }));
    service.remove("soccer-2");
    await sync(t);
    const shown = await Promise.all([0, 7, 14, 21].map(async (first) => (await week(asChild, TODAY + first)).events.filter((e) => e.firstDay >= TODAY + first && e.firstDay < TODAY + first + 7).map((e) => [e.title, e.firstDay - TODAY])));
    expect(shown).toEqual([[["Soccer 0", 0]], [["Soccer 1", 9]], [], [["Soccer 3", 21]]]);
    // Read whole, it is the same.
    const before = await rows(t);
    await patch(t, { syncToken: undefined });
    await sync(t);
    expect(await rows(t)).toEqual(before);
  });

  // What a service tells of a series may not be all that happened to it.
  it("is read whole when more than one of its occurrences changed, so none that is told nowhere stays", async () => {
    for (const isPrivate of [false, true]) {
      service.reset();
      const { t } = await setup(...[0, 1, 2, 3].map((n) => occurrence(n, { isPrivate })), event("other", 1));
      service.put(occurrence(0, { isPrivate, version: "2" }));
      await sync(t);
      expect(reads()).toEqual([true]);
      // It ends after the second one now. The others are gone, and nothing says so.
      service.put(occurrence(0, { isPrivate, version: "3" }), occurrence(1, { isPrivate, version: "3" }));
      for (const id of ["soccer-2", "soccer-3"]) service.events.delete(id);
      await sync(t);
      expect(reads()).toEqual([true, false]);
      expect((await rows(t)).map((e) => e.externalId).sort()).toEqual(["other", "soccer-0", "soccer-1"]);
    }
  });

  // A yearly one has a single occurrence in the days that are kept.
  it("is read whole when one of its occurrences comes that the copy does not know, so the one before it goes", async () => {
    for (const isPrivate of [false, true]) {
      service.reset();
      const { t } = await setup(occurrence(1, { isPrivate }), event("other", 1));
      service.events.delete("soccer-1");
      service.put(occurrence(2, { isPrivate }));
      await sync(t);
      expect([reads(), (await rows(t)).map((e) => e.externalId).sort()]).toEqual([[true, false], ["other", "soccer-2"]]);
      // And that is all: the next read asks for changes again.
      service.put(occurrence(2, { isPrivate, version: "2" }));
      await sync(t);
      expect(reads()).toEqual([true]);
    }
  });

  it("is read whole when something goes that the copy does not know, which may be the series itself", async () => {
    for (const isPrivate of [false, true]) {
      service.reset();
      const { t } = await setup(...[0, 1, 2].map((n) => occurrence(n, { isPrivate })), event("other", 1));
      service.remove("other");
      await sync(t);
      expect(reads()).toEqual([true]);
      for (const n of [0, 1, 2]) service.events.delete(`soccer-${n}`);
      service.log.push({ id: "soccer", gone: { id: "soccer", isGone: true } });
      await sync(t);
      expect([reads(), await rows(t)]).toEqual([[true, false], []]);
      // And that is all: the next read asks for changes again.
      await sync(t);
      expect(reads()).toEqual([true]);
    }
  });

  it("stays at its time on the wall when the clocks change, both ways", async () => {
    // Sundays at 6:00 PM, around March 14 and November 7, 2027.
    const [march, november] = [Date.UTC(2027, 2, 14) / DAY - TODAY, Date.UTC(2027, 10, 7) / DAY - TODAY];
    const days = [march - 7, march, march + 7, november - 7, november, november + 7];
    const { t, asChild } = await setup(...days.map((day) => event(`on ${day}`, day, { when: { startAt: at(day, 18), endAt: at(day, 19) } })));
    for (const day of days) {
      const { events } = await week(asChild, TODAY + day);
      const shown = events.filter((e) => e.firstDay === TODAY + day);
      expect([day, shown.map((e) => new Date(e.startAt!).toLocaleTimeString("en-US", { timeZone: NY }))]).toEqual([day, ["6:00:00 PM"]]);
    }
  });
});

describe("Events of every length", () => {
  it("come in on each of their days: all day, over midnight, over many days, and a flight", async () => {
    const { t, asChild } = await setup(
      event("holiday", 0, { when: { firstDay: TODAY + 1, lastDay: TODAY + 1 } }),
      event("night", 0, { when: { startAt: at(2, 22), endAt: at(3, 1) } }),
      event("trip", 0, { when: { firstDay: TODAY + 5, lastDay: TODAY + 25 } }),
      event("flight", 0, { when: { startAt: at(4, 9), endAt: at(4, 17), startZone: "Europe/Paris", endZone: NY } }),
    );
    expect((await rows(t)).map((e) => [e.externalId, e.allDay, e.firstDay - TODAY, e.lastDay - TODAY, e.isLong])).toEqual([
      ["holiday", true, 1, 1, false],
      ["night", false, 2, 3, false],
      ["flight", false, 4, 4, false],
      ["trip", true, 5, 25, true],
    ]);
    const { events } = await week(asChild);
    expect(events.map((e) => e.title)).toEqual(["Title of holiday", "Title of night", "Title of flight", "Title of trip"]);
    expect(events[2]).toMatchObject({ startZone: "Europe/Paris", endZone: NY });
    // In the middle of the trip, and past its end.
    expect((await week(asChild, TODAY + 14)).events.map((e) => e.title)).toEqual(["Title of trip"]);
    expect((await week(asChild, TODAY + 28)).events).toEqual([]);
  });

  it("change their length without staying where they were", async () => {
    const { t, asChild } = await setup(event("trip", 0, { when: { firstDay: TODAY + 5, lastDay: TODAY + 25 } }));
    service.put(event("trip", 0, { version: "2", updatedAt: NOW, when: { startAt: at(6, 9), endAt: at(6, 10) } }));
    await sync(t);
    expect((await week(asChild, TODAY + 14)).events).toEqual([]);
    expect((await week(asChild)).events).toMatchObject([{ allDay: false, firstDay: TODAY + 6 }]);
    expect(await rows(t)).toMatchObject([{ isLong: false }]);
  });

  it("that move out of the days of the copy leave it", async () => {
    const { t } = await setup(event("a", 1), event("b", 2));
    service.put(event("a", DAYS_AHEAD + 5, { version: "2", updatedAt: NOW }), event("c", DAYS_AHEAD + 1), event("d", -DAYS_BACK - 1));
    await sync(t);
    expect([await titles(t), (await calendarOf(t)).held]).toEqual([["Title of b"], 1]);
  });
});

describe("the same Event on two calendars", () => {
  it("is one in the week, with both", async () => {
    const { t, asParent, calendarId } = await setup(event("dinner", 1));
    const second = await t.run(async (ctx) => await addCalendar(ctx, { connectorId: "fake", externalId: "other@calendar.example.com", name: "Other", color: "pink", timeZone: NY, right: "read", shownTo: "everyone" }));
    await settle(t);
    expect(await rows(t)).toHaveLength(2);
    expect((await week(asParent)).events).toMatchObject([{ calendarIds: [calendarId, second], title: "Title of dinner" }]);
  });
});

describe("a read that fails", () => {
  const many = Array.from({ length: 30 }, (_, i) => event(`e${i}`, i));

  it("on a page in the middle leaves the copy as it was, and the next one gets everything", async () => {
    const { t } = await setup(...many);
    const before = await rows(t);
    service.pageSize = 10;
    service.put(...many.map((e) => ({ ...e, version: "2", updatedAt: NOW, title: "Title now" })));
    service.remove("e0");
    service.before = (_, page) => {
      if (page === "20") throw new Error("Title of e5 at secret-address@calendar.example.com");
    };
    await sync(t);
    expect(await rows(t)).toEqual(before);
    expect(await calendarOf(t)).toMatchObject({ syncToken: "30", failures: 1, error: "fault", lastReadAt: near(NOW) });
    expect(errors.mock.calls).toEqual([[`Calendar ${(await calendarOf(t))._id} could not be read: fault`]]);
    service.before = undefined;
    await sync(t);
    expect(service.asked[0].from).toEqual({ token: "30" });
    expect(await titles(t)).toEqual(Array.from({ length: 29 }, () => "Title now"));
    expect(await calendarOf(t)).toMatchObject({ failures: 0, error: undefined });
  });

  it("the first time leaves nothing half done", async () => {
    service.pageSize = 10;
    service.before = (_, page) => {
      if (page === "20") throw new CalendarRefusal("unavailable");
    };
    const { t, asChild } = await setup(...many);
    expect(await rows(t)).toEqual([]);
    expect((await calendarOf(t)).syncToken).toBeUndefined();
    expect((await copies(asChild)).map((c) => [c.trouble, c.lastReadAt])).toEqual([["notRead", undefined]]);
  });

  it("waits longer each time, up to a day, and as long as the service asks", async () => {
    const { t } = await setup(event("a", 1));
    service.before = () => {
      throw new CalendarRefusal("unavailable");
    };
    const waits = [];
    for (let i = 0; i < 8; i++) {
      await sync(t);
      waits.push(Math.round(((await calendarOf(t)).nextReadAt - Date.now()) / MINUTE));
    }
    expect(waits).toEqual([30, 60, 120, 240, 480, 960, 1440, 1440]);
    await patch(t, { failures: 0 });
    service.before = () => {
      throw new CalendarRefusal("unavailable", 3 * 60 * MINUTE);
    };
    await sync(t);
    expect(Math.round(((await calendarOf(t)).nextReadAt - Date.now()) / MINUTE)).toBe(180);
    expect(await titles(t)).toEqual(["Title of a"]);
  });

  // "Retry-After" can hold a date, which as a number is none.
  it("waits as usual when how long the service asks cannot be read, and does not stop for good", async () => {
    const { t } = await setup(event("a", 1));
    for (const [waitMs, minutes] of [[Number.NaN, 30], [-5, 60], [Number.POSITIVE_INFINITY, 1440]]) {
      service.before = () => {
        throw new CalendarRefusal("unavailable", waitMs);
      };
      await sync(t);
      expect([waitMs, Math.round(((await calendarOf(t)).nextReadAt - Date.now()) / MINUTE)]).toEqual([waitMs, minutes]);
    }
  });

  it("because the app is not let in keeps the Events, and tries once a day", async () => {
    const { t, asChild } = await setup(event("a", 1));
    service.before = () => {
      throw new CalendarRefusal("signInRefused");
    };
    await sync(t);
    expect(await calendarOf(t)).toMatchObject({ error: "signInRefused", nextReadAt: near(Date.now() + DAY), syncToken: "1" });
    expect([await copies(asChild), await week(asChild)]).toMatchObject([[{ trouble: "notRead" }], { events: [{ title: "Title of a" }] }]);
  });

  // Convex would log the whole row that the schema refuses.
  it("is not what one odd Event makes of it: the rest comes in, and no row is refused", async () => {
    const odd = [{}, null, { id: 7 }, { id: "no time" }, { ...event("numbers", 1), version: 7, uid: 7, title: 7, place: {}, notes: [], link: {}, guests: "all", isFor: 7, traits: 7 }, { ...event("halves", 2), title: "\ud83d", version: "\udc00", uid: "\ud83d", guests: [null, "\ud83d"] }, { ...event("zones", 3), when: { startAt: at(3, 9), endAt: at(3, 10), startZone: {}, endZone: "\ud83d" } }];
    service.before = () => ({ changes: [...odd, event("fine", 4)] as ImportedEvent[], token: "1" });
    const { t } = await setup();
    expect(errors).not.toHaveBeenCalled();
    expect((await rows(t)).map((e) => [e.externalId, e.title, e.version, e.changeable])).toEqual([
      ["numbers", undefined, "", false],
      ["halves", undefined, "", true],
      ["zones", "Title of zones", "1", true],
      ["fine", "Title of fine", "1", true],
    ]);
  });

  it("does so for pages that do not end, for an answer in another form, and for no answer at all", async () => {
    const { t } = await setup(event("a", 1));
    let page = 0;
    const answers: (() => unknown)[] = [
      () => ({ changes: [], nextPage: String(++page) }),
      () => ({ changes: [], nextPage: "again" }),
      () => ({ changes: [{ name: "Title of x" }, { name: "Title of y" }], token: "9" }),
      () => ({}),
      () => undefined,
      // The schema would refuse these only once the copy is changed.
      () => ({ changes: [event("b", 1)], token: 9 }),
      () => ({ changes: [], token: "9", right: { role: "reader" } }),
    ];
    const read = vi.spyOn(connector, "read");
    for (const [i, answer] of answers.entries()) {
      read.mockImplementation(async () => answer() as CalendarPage);
      read.mockClear();
      await sync(t);
      expect([i, (await calendarOf(t)).error, (await calendarOf(t)).syncToken, await titles(t)]).toEqual([i, "fault", "1", ["Title of a"]]);
      expect([i, read.mock.calls.length]).toEqual([i, [MAX_PAGES, 2][i] ?? 1]);
    }
    read.mockRestore();
  });
});

// Convex stops an action at 10 minutes, and a stopped one shows no error.
describe("a service that is slow", () => {
  const LONGEST = 6 * MINUTE;
  // As settle, but over minutes.
  const settleSlowly = (t: T) => t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(10_000));
  async function syncSlowly(t: T): Promise<number> {
    const { nextReadAt } = await calendarOf(t);
    vi.setSystemTime(nextReadAt);
    await t.mutation(internal.connections.pollDue, {});
    await settleSlowly(t);
    const { error, nextReadAt: next, failures } = await calendarOf(t);
    expect(error).toBe("fault");
    return next - nextReadAt - Math.min(15 * 2 ** failures * MINUTE, DAY);
  }
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  it("and never answers is waited for no longer, and the copy stays", async () => {
    const { t } = await setup(event("a", 1));
    service.before = () => new Promise<never>(() => {});
    expect(await syncSlowly(t)).toBeLessThan(LONGEST);
    expect([await titles(t), (await calendarOf(t)).syncToken]).toEqual([["Title of a"], "1"]);
    service.before = undefined;
    await sync(t);
    expect((await calendarOf(t)).error).toBeUndefined();
  });

  it("has one time for the changes and for everything after them", async () => {
    const { t } = await setup(event("a", 1));
    let page = 0;
    service.before = async (from) => {
      await wait(MINUTE);
      if ("token" in from && page === 4) throw new CalendarRefusal("tokenEnded");
      return { changes: [event(`p${page}`, 1)], nextPage: String(++page) };
    };
    expect(await syncSlowly(t)).toBeLessThan(LONGEST);
    expect(service.asked.some(({ from }) => !("token" in from))).toBe(true);
    expect(await titles(t)).toEqual(["Title of a"]);
  });
});

describe("a token that has ended", () => {
  it("makes the same read ask for everything, and find what the token had not told", async () => {
    const { t } = await setup(event("a", 1), event("b", 2));
    service.events.delete("a");
    service.events.set("c", event("c", 3));
    service.before = (from) => {
      if ("token" in from) throw new CalendarRefusal("tokenEnded");
    };
    await sync(t);
    expect(service.asked.map(({ from }) => "token" in from)).toEqual([true, false]);
    expect([await titles(t), await calendarOf(t)]).toEqual([["Title of b", "Title of c"], expect.objectContaining({ held: 2, failures: 0 })]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("does not go round in circles when the whole read says so too", async () => {
    const { t } = await setup(event("a", 1));
    service.before = () => {
      throw new CalendarRefusal("tokenEnded");
    };
    await sync(t);
    expect([service.asked.length, (await calendarOf(t)).error, await titles(t)]).toEqual([2, "fault", ["Title of a"]]);
  });

  it("is not needed: a service that gives none is read whole each time", async () => {
    service.before = () => ({ changes: [...service.events.values()] });
    const { t } = await setup(event("a", 1));
    service.put(event("b", 2));
    await sync(t);
    expect([service.asked.length, "token" in service.asked[0].from, await titles(t)]).toEqual([1, false, ["Title of a", "Title of b"]]);
  });
});

describe("once a week", () => {
  it("everything is compared, so a change that was missed does not stay, and the days move on", async () => {
    const { t } = await setup(event("a", 1), event("ghost", 2), event("old", -DAYS_BACK), event("later", DAYS_AHEAD + 3));
    // The service forgets to tell of these two.
    service.events.delete("ghost");
    service.events.set("missed", event("missed", 3));
    for (let day = 1; day < 7; day++) {
      await sync(t, DAY);
      expect([day, "token" in service.asked[0].from]).toEqual([day, true]);
    }
    expect(await titles(t)).toEqual(["Title of a", "Title of ghost", "Title of old"]);
    await sync(t, DAY);
    expect(service.asked.map(({ from }) => "token" in from)).toEqual([false]);
    expect(await titles(t)).toEqual(["Title of a", "Title of later", "Title of missed"]);
    expect(await calendarOf(t)).toMatchObject({ readFrom: TODAY + 7 - DAYS_BACK, readTo: TODAY + 7 + DAYS_AHEAD, held: 3 });
  });
});

describe("an answer that is older", () => {
  it("never replaces a newer one, nor deletes it, in a read of changes or of everything", async () => {
    const { t } = await setup(event("a", 1, { version: "2", updatedAt: NOW - 10, title: "Title newer" }));
    service.put(event("a", 5, { updatedAt: NOW - 20 }));
    await sync(t);
    await patch(t, { syncToken: undefined });
    await sync(t);
    expect(await rows(t)).toMatchObject([{ title: "Title newer", version: "2", firstDay: TODAY + 1 }]);
    service.remove("a", NOW - 20);
    await sync(t);
    expect(await titles(t)).toEqual(["Title newer"]);
    service.remove("a", NOW - 5);
    await sync(t);
    expect([await titles(t), (await calendarOf(t)).held]).toEqual([[], 0]);
  });

  it("does not count when an Event comes twice, on two pages", async () => {
    const [older, newer] = [event("a", 1, { updatedAt: NOW - 20, title: "Title older" }), event("a", 2, { updatedAt: NOW - 10, title: "Title newer" })];
    for (const [first, second] of [[older, newer], [newer, older]]) {
      service.before = (_, page) => (page ? { changes: [second], token: "1" } : { changes: [first], nextPage: "2" });
      const { t } = await setup();
      expect(await titles(t)).toEqual(["Title newer"]);
    }
  });

  it("from a read that a newer one overtook writes nothing at all", async () => {
    const { t, calendarId } = await setup(event("a", 1));
    service.put(event("b", 2));
    // While this read waits for its answer, another begins and ends.
    let isFirst = true;
    service.before = async () => {
      if (!isFirst) return;
      isFirst = false;
      await t.action(internal.calendarSync.read, { calendarId });
      return { changes: [event("a", 1, { updatedAt: NOW, title: "Title of the slow one" }), event("slow", 3)], token: "slow" };
    };
    await sync(t);
    expect([await titles(t), (await calendarOf(t)).syncToken]).toEqual([["Title of a", "Title of b"], "2"]);
  });

  it("is told from a newer one also when the clock ran back between them", async () => {
    const { t, calendarId } = await setup(event("a", 1));
    const older = (await t.mutation(internal.calendarSync.begin, { calendarId }))!.run;
    vi.setSystemTime(Date.now() - 60 * MINUTE);
    const newer = (await t.mutation(internal.calendarSync.begin, { calendarId }))!.run;
    expect(newer).toBeGreaterThan(older);
    expect((await t.mutation(internal.calendarSync.begin, { calendarId }))!.run).toBeGreaterThan(newer);
  });

  it("nor does its failure, or its end", async () => {
    const { t, calendarId } = await setup(event("a", 1));
    const run = (await calendarOf(t)).readRun! - 1;
    const before = await calendarOf(t);
    expect(await t.mutation(internal.calendarSync.fail, { calendarId, run, failure: "notShared" })).toBe(false);
    await t.mutation(internal.calendarSync.finish, { calendarId, run, result: { token: "x", right: "busy", days: { from: 0, to: 1 } } });
    expect(await t.mutation(internal.calendarSync.drop, { calendarId, run, kept: [], after: "" })).toEqual({ isCurrent: false });
    expect(await t.mutation(internal.calendarSync.believe, { calendarId, run })).toBe(false);
    expect([await calendarOf(t), await titles(t)]).toEqual([before, ["Title of a"]]);
  });
});

describe("an answer that is empty", () => {
  const some = (n: number) => Array.from({ length: n }, (_, i) => event(`e${i}`, i));
  const emptied = async (n: number) => {
    const made = await setup(...some(n));
    service.events.clear();
    await patch(made.t, { syncToken: undefined });
    await sync(made.t);
    return made;
  };

  it("is believed at once for a calendar with few Events", async () => {
    const { t } = await emptied(EMPTY_BELIEVED_UP_TO);
    expect([await titles(t), (await calendarOf(t)).held]).toEqual([[], 0]);
  });

  it("is kept back for one with more, until the next read says the same", async () => {
    const { t } = await emptied(EMPTY_BELIEVED_UP_TO + 1);
    expect(await titles(t)).toHaveLength(EMPTY_BELIEVED_UP_TO + 1);
    expect(await calendarOf(t)).toMatchObject({ wasEmpty: true, lastReadAt: near(NOW) });
    await sync(t);
    expect("token" in service.asked[0].from).toBe(false);
    expect([await titles(t), (await calendarOf(t)).wasEmpty]).toEqual([[], undefined]);
  });

  it("is not said a second time by a read that failed", async () => {
    const { t } = await setup(...some(30));
    service.before = () => {
      throw new CalendarRefusal("unavailable");
    };
    await sync(t);
    service.before = undefined;
    service.events.clear();
    await patch(t, { syncToken: undefined });
    await sync(t);
    expect(await titles(t)).toHaveLength(30);
  });

  it("is forgotten when the next read has Events again, and the one after has to say it twice again", async () => {
    const { t } = await emptied(30);
    service.put(...some(30));
    await sync(t);
    expect([(await titles(t)).length, (await calendarOf(t)).wasEmpty]).toEqual([30, undefined]);
    service.events.clear();
    await patch(t, { syncToken: undefined });
    await sync(t);
    expect(await titles(t)).toHaveLength(30);
  });

  it("means nothing changed, when changes were asked for", async () => {
    const { t } = await setup(...some(30));
    await sync(t);
    expect([await titles(t), await calendarOf(t)]).toEqual([expect.objectContaining({ length: 30 }), expect.objectContaining({ wasEmpty: undefined })]);
  });
});

describe("a very full calendar", () => {
  // Five a day.
  const full = (n: number) => Array.from({ length: n }, (_, i) => event(`e${String(i).padStart(5, "0")}`, Math.floor(i / 5) - 20));

  it("holds its 2,000 Events, makes room before it adds, and never holds more", async () => {
    const { t, asChild } = await setup(...full(MAX_EVENTS));
    expect(await rows(t)).toHaveLength(MAX_EVENTS);
    expect(await calendarOf(t)).toMatchObject({ held: MAX_EVENTS, readTo: TODAY + DAYS_AHEAD });
    const { events, more } = await week(asChild, TODAY + 7);
    expect([events.length, more]).toEqual([11 * 5, false]);
    // As many that go as come, and more than are written at once.
    for (let i = 0; i <= KEPT_AT_ONCE; i++) service.put(event(`other${i}`, 1));
    for (let i = 0; i <= KEPT_AT_ONCE; i++) service.remove(`e${String(i).padStart(5, "0")}`);
    await sync(t);
    expect([reads(), (await calendarOf(t)).held]).toEqual([[true], MAX_EVENTS]);
    // Changes that would pass the limit make it read everything.
    service.put(...Array.from({ length: KEPT_AT_ONCE + 5 }, (_, i) => event(`new${i}`, 1)));
    await sync(t);
    expect(reads()).toEqual([true, false]);
    const { held, readTo } = await calendarOf(t);
    expect(held).toBe((await rows(t)).length);
    expect(held).toBeLessThanOrEqual(1800);
    expect(readTo).toBeLessThan(TODAY + DAYS_AHEAD);
  }, 30_000);

  it("holds the earliest when there are more, and says to which day", async () => {
    const { t, asChild } = await setup(...full(MAX_EVENTS + 1));
    // Room for a tenth more, so the next ones do not make it read everything.
    expect(await calendarOf(t)).toMatchObject({ held: 1800, readTo: TODAY + 339 });
    expect((await week(asChild)).calendars).toMatchObject([{ readTo: TODAY + 339 }]);
    service.put(event("within", 3), event("past the end", 350));
    await sync(t);
    expect(reads()).toEqual([true]);
    expect(await calendarOf(t)).toMatchObject({ held: 1801, readTo: TODAY + 339 });
  }, 30_000);

  // A service may tell of days that the copy does not hold, for years ahead.
  it("is read whole when more changed than it can hold, and not to the end of the changes", async () => {
    const { t } = await setup(event("a", 1));
    service.before = (from, page) => {
      if (!("token" in from)) return;
      const n = Number(page ?? 0);
      return { changes: Array.from({ length: 250 }, (_, i) => event(`far${n}-${i}`, 1000 + n)), nextPage: String(n + 1) };
    };
    service.put(event("b", 2));
    await sync(t);
    expect([service.asked.length, reads(), await titles(t)]).toEqual([MAX_EVENTS / 250 + 2, [true, false], ["Title of a", "Title of b"]]);
    expect((await calendarOf(t)).error).toBeUndefined();
  });

  // Changes alone would now fit, and end as if the last days were still held.
  it("is read whole again after a whole read that was stopped once it had made room", async () => {
    const { t, calendarId } = await setup(...full(MAX_EVENTS));
    service.put(event("one more", 1));
    const { run } = (await t.mutation(internal.calendarSync.begin, { calendarId }))!;
    const kept = (await rows(t)).filter((e) => e.firstDay <= TODAY + 339).map((e) => e.externalId);
    for (let after: string | undefined = ""; after !== undefined; ) after = (await t.mutation(internal.calendarSync.drop, { calendarId, run, kept, after })).after;
    expect((await calendarOf(t)).held).toBe(1800);
    await sync(t);
    expect(reads()).toEqual([false]);
    expect(await calendarOf(t)).toMatchObject({ held: 1796, readTo: TODAY + 338 });
  }, 30_000);
});

describe("a calendar with very long notes", () => {
  it("is written a little at a time: Convex refuses more than so much in a second", async () => {
    const { t } = await setup();
    const n = 250;
    service.put(...Array.from({ length: n }, (_, i) => event(`e${i}`, i, { notes: "語".repeat(4000) })));
    const { nextReadAt } = await calendarOf(t);
    vi.setSystemTime(nextReadAt);
    await t.mutation(internal.connections.pollDue, {});
    const start = Date.now();
    const meanwhile: ReturnType<typeof calendarOf>[] = [];
    await t.finishAllScheduledFunctions(() => {
      meanwhile.push(calendarOf(t));
      vi.advanceTimersByTime(250);
    });
    const written = (n * 12_000) / BYTES_A_SECOND;
    expect((Date.now() - start) / 1000).toBeGreaterThan(written - 1);
    expect(await calendarOf(t)).toMatchObject({ held: n, failures: 0, syncToken: String(n) });
    // Stopped anywhere before the end, the next read asks for the same again.
    const halfway = (await Promise.all(meanwhile)).filter(({ held }) => held > 0 && held < n);
    expect(halfway.length).toBeGreaterThan(0);
    expect(new Set(halfway.map(({ syncToken }) => syncToken))).toEqual(new Set(["0"]));
  });
});

// An open week is read again, all its Events, whenever a row it read is written.
describe("a read that brings nothing", () => {
  // The tables that the end of a read patches.
  const written = async (t: T, calendarId: Id<"calendars">, end: (ctx: MutationCtx, run: number) => Promise<unknown>) => {
    const { run } = (await t.mutation(internal.calendarSync.begin, { calendarId }))!;
    return await t.run(async (ctx) => {
      const tables: string[] = [];
      const patch = (table: "calendars", ...rest: [Id<"calendars">, object]) => {
        tables.push(table);
        return ctx.db.patch(table, ...rest);
      };
      await end({ ...ctx, db: new Proxy(ctx.db, { get: (own, name) => (name === "patch" ? patch : Reflect.get(own, name)) }) }, run);
      return tables;
    });
  };

  it("writes no row that the week reads, whether it comes to its end or fails", async () => {
    const { t, calendarId } = await setup(event("a", 1));
    const { readFrom, readTo, right } = await calendarOf(t);
    const days = { from: readFrom!, to: readTo! };
    const ends = (over: object = {}) => written(t, calendarId, (ctx, run) => finishRead(ctx, calendarId, run, { token: "2", right, days, ...over }));
    const fails = (failure: ReadFailure) => written(t, calendarId, (ctx, run) => failRead(ctx, calendarId, run, failure));
    expect(await ends()).toEqual(["calendarReads"]);
    expect(await fails("unavailable")).toEqual(["calendarReads"]);
    // The first time it is not shared, the week changes; from then on it does not.
    expect(await fails("notShared")).toEqual(["calendars", "calendarReads"]);
    expect(await fails("notShared")).toEqual(["calendarReads"]);
    expect(await ends()).toEqual(["calendars", "calendarReads"]);
    expect(await ends({ right: "busy" })).toEqual(["calendars", "calendarReads"]);
  });

  it("leaves the calendar and its Events as they were, the whole way through", async () => {
    const { t } = await setup(event("a", 1));
    const before = [await calendars(t), await rows(t)];
    for (let i = 0; i < 3; i++) await sync(t);
    expect([await calendars(t), await rows(t)]).toEqual(before);
    expect((await calendarOf(t)).lastReadAt).toBeGreaterThan(NOW + 30 * MINUTE);
  });
});

describe("a calendar that the service shares no more", () => {
  const refuse = () => {
    service.before = () => {
      throw new CalendarRefusal("notShared");
    };
  };

  it("shows nobody an Event from then on, says so, and asks once a day", async () => {
    const { t, asChild } = await setup(event("a", 1));
    refuse();
    await sync(t);
    expect([await copies(asChild), await week(asChild)]).toMatchObject([[{ trouble: "notShared" }], { calendars: [{ name: "Family" }], events: [] }]);
    expect(await calendarOf(t)).toMatchObject({ notSharedSince: near(Date.now()), nextReadAt: near(Date.now() + DAY), syncToken: undefined, held: 1 });
  });

  it("shows them no more when the next read fails for another reason", async () => {
    const { t, asChild } = await setup(event("a", 1));
    refuse();
    await sync(t);
    for (const kind of ["unavailable", "signInRefused"] as const) {
      service.before = () => {
        throw new CalendarRefusal(kind);
      };
      await sync(t);
      expect([kind, await copies(asChild), await week(asChild)]).toMatchObject([kind, [{ trouble: "notShared" }], { events: [] }]);
    }
  });

  it("is there again when it is shared again, with what changed meanwhile", async () => {
    const { t, asChild } = await setup(event("a", 1), event("b", 2));
    refuse();
    await sync(t);
    service.remove("a");
    service.before = undefined;
    await sync(t);
    expect((await week(asChild, TODAY)).events.map((e) => e.title)).toEqual(["Title of b"]);
    expect(await calendarOf(t)).toMatchObject({ notSharedSince: undefined, error: undefined, failures: 0 });
  });

  it("loses its copy after a week, and stays in the app", async () => {
    const { t } = await setup(...Array.from({ length: 250 }, (_, i) => event(`e${i}`, i)));
    refuse();
    for (let day = 0; day < 7; day++) await sync(t);
    expect(await rows(t)).toHaveLength(250);
    await sync(t);
    expect(await rows(t)).toEqual([]);
    expect(await calendarOf(t)).toMatchObject({ held: 0, readFrom: undefined, readTo: undefined });
    service.before = undefined;
    await sync(t);
    expect(await rows(t)).toHaveLength(250);
  });
});

describe("a calendar that goes while it is read", () => {
  it("gets nothing written, and leaves nothing behind", async () => {
    const { t, asParent, sam } = await setupWith(({ sam }) => ({ ownerId: sam }), event("a", 1));
    service.put(event("b", 2));
    service.before = async () => {
      await asParent.mutation(api.members.remove, { memberId: sam });
    };
    await sync(t);
    expect([await calendars(t), await allReads(t), await rows(t)]).toEqual([[], [], []]);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe("putting a calendar in the app", () => {
  const fields: NewCalendar = { connectorId: "fake", externalId: ADDRESS, name: " School ", color: "blue", timeZone: NY, right: "write" };
  const adding = (t: T, over: object = {}) => t.run(async (ctx) => await addCalendar(ctx, { ...fields, ...over }));

  it("shows it to the Parents alone, and lets the app change nothing on it", async () => {
    const t = newTest();
    const { asParent, asChild } = await familyWithParentAndChild(t);
    service.put(event("a", 1));
    await adding(t);
    await settle(t);
    expect(await calendarOf(t)).toMatchObject({ name: "School", shownTo: "parents", mayWrite: false });
    expect([(await week(asParent)).events.length, (await week(asChild)).events.length]).toEqual([1, 0]);
  });

  it("is refused for one that is there, one too many, and a time zone or color that does not exist, without its address", async () => {
    const t = newTest();
    await adding(t);
    await expect(adding(t)).rejects.toThrow("That calendar is in the app already");
    await expect(adding(t, { externalId: "x", timeZone: "Mars/Olympus" })).rejects.toThrow("That is not a time zone");
    await expect(adding(t, { externalId: "x", color: "beige" })).rejects.toThrow("That is not a color for a calendar");
    for (let i = 1; i < MAX_CALENDARS; i++) await adding(t, { externalId: `c${i}` });
    await expect(adding(t, { externalId: "one more" })).rejects.toThrow(`at most ${MAX_CALENDARS} calendars`);
    await settle(t);
  });
});

describe("where a calendar is read", () => {
  it("is only where its Connector is on: a restored one on a drill asks for nothing and stays as it is", async () => {
    const { t } = await setup(event("a", 1));
    const before = { calendars: await calendars(t), reads: await allReads(t), rows: await rows(t) };
    // A drill: the made-up Family is allowed, and CONNECTORS names nothing.
    vi.stubEnv("CONNECTORS", "");
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await sync(t, 30 * DAY);
    // A job that was waiting does no more.
    await t.action(internal.calendarSync.read, { calendarId: before.calendars[0]._id });
    expect(service.asked).toEqual([]);
    expect({ calendars: await calendars(t), reads: await allReads(t), rows: await rows(t) }).toEqual(before);
  });

  it("a pretend one is on only for the made-up Family, whatever CONNECTORS says", () => {
    const on = (CONNECTORS?: string, ALLOW_DEMO_SEED?: string) => enabledCalendarConnectors({ CONNECTORS, ALLOW_DEMO_SEED }).map((c) => c.id);
    for (const setting of [undefined, "", "tonal", "pretend-calendar", "tonal, pretend-calendar"]) {
      for (const allow of [undefined, "", "false", "TRUE", "1"]) expect([setting, allow, on(setting, allow)]).toEqual([setting, allow, []]);
      expect([setting, on(setting, "true")]).toEqual([setting, ["pretend-calendar"]]);
    }
    expect(on("fake")).toEqual(["fake"]);
  });

  it("asks no Connector that would be asked too often", () => {
    CALENDAR_CONNECTORS.fake = { ...connector, arrives: { kind: "poll", everyMinutes: 5 } };
    expect(enabledCalendarConnectors({ CONNECTORS: "fake" })).toEqual([]);
  });

  it("no calendar Connector is mistaken for one that a Member signs in to", () => {
    expect(enabledConnectors("fake, tonal").map((c) => c.id)).toEqual(["tonal"]);
    expect(errors).not.toHaveBeenCalled();
    expect(Object.keys(CALENDAR_CONNECTORS).filter((id) => ALL_CONNECTORS[id])).toEqual([]);
    for (const [id, c] of Object.entries(CALENDAR_CONNECTORS)) expect(c.id).toBe(id);
  });
});
