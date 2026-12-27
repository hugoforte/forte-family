// An Event that repeats, from the tap that adds it to the tap that takes all of it back:
// one write, what the copy has of it, what a Child may do alone, and what keeps the app
// from deleting what somebody changed. All against the made-up Google, with a calendar
// that the app may write to. All Members, calendars and Events are made up.
// lib/calendarRepeats.test.ts is about its days.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CALENDAR_CONNECTORS } from "./connectors";
import { googleCalendar } from "./connectors/googleCalendar";
import { answer, MadeUpGoogle, type Settings } from "./connectors/googleCalendar/test.google";
import { CHANGED_SINCE } from "./lib/calendarAccess";
import type { CalendarWrites, ImportedEvent } from "./connectors/types";
import { judge, MAX_AN_HOUR, TOO_MANY } from "./lib/calendarChanges";
import { addCalendar, KEPT_AT_ONCE } from "./lib/calendarCopy";
import { MAX_TIMES, SERIES_CHANGED } from "./lib/calendarRepeats";
import { MAX_TIMES_ALONE } from "./lib/calendarRules";
import { ASK_FIRST } from "./lib/calendarWishes";
import { atMinutes } from "./lib/repeat";
import { familyWithParentAndChild, newTest } from "./test.setup";

type T = ReturnType<typeof newTest>;
type As = Pick<T, "query" | "mutation">;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NY = "America/New_York";
// Monday, January 4, 2027, at 7:00 AM in New York.
const NOW = Date.UTC(2027, 0, 4, 12);
const TODAY = Date.UTC(2027, 0, 4) / DAY;
const TUESDAY = TODAY + 8;
const ADDRESS = "secret-address@calendar.example.com";
const SECRET = /Title|Place|Notes|example\.com|secret|ya29/;

let log: MockInstance[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("CONNECTORS", "google-calendar");
  CALENDAR_CONNECTORS["google-calendar"] = googleCalendar(async () => "ya29.made-up-token");
  log = (["error", "warn", "log", "info", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});
afterEach(() => {
  // Whatever a test did: no log holds a word of an Event, or an address.
  expect(JSON.stringify(log.flatMap((l) => l.mock.calls))).not.toMatch(SECRET);
  vi.restoreAllMocks();
  delete CALENDAR_CONNECTORS["google-calendar"];
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function setup(settings: Partial<Settings> = {}) {
  const google = new MadeUpGoogle({ id: ADDRESS, timeZone: NY, role: "writer", ...settings });
  const t = newTest();
  const { parentId: pat, childId: sam, asParent: asPat, asChild: asSam } = await familyWithParentAndChild(t);
  const alex = await t.run(async (ctx) => await ctx.db.insert("members", { name: "Alex", email: "alex@example.org", role: "parent", workosUserId: "user_alex" }));
  const calendarId = await t.run(async (ctx) => await addCalendar(ctx, { connectorId: "google-calendar", externalId: ADDRESS, name: "Family", color: "teal", timeZone: NY, right: "write", shownTo: "everyone" }));
  const made = { t, google, pat, sam, alex, asPat, asSam, asAlex: t.withIdentity({ subject: "user_alex" }), calendarId };
  await settle(made);
  // As a Parent's yes would leave it.
  await t.run(async (ctx) => {
    const writeJobId = await ctx.scheduler.runAfter(20 * DAY, internal.calendarWrites.renewSwitch, { calendarId, due: 0 });
    await ctx.db.patch("calendars", calendarId, { mayWrite: true, writeJobId });
  });
  return made;
}
type Setup = Awaited<ReturnType<typeof setup>>;

// Lets everything run that is due within some seconds. The job of the switch is due in
// weeks.
async function settle({ t }: { t: T }, seconds = 10): Promise<void> {
  for (const _ of [1, 2]) {
    for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(seconds * 25);
    await t.finishInProgressScheduledFunctions();
  }
}
const readNow = async (s: Setup, after = 16 * MINUTE) => {
  vi.setSystemTime(Date.now() + after);
  await s.t.mutation(internal.connections.pollDue, {});
  await settle(s);
};
const refusal = async (run: Promise<unknown>): Promise<unknown> =>
  await run.then(
    () => "no refusal",
    (err: unknown) => (err instanceof ConvexError ? err.data : `an error: ${(err as Error).message}`),
  );

type Over = { as?: As; ask?: true; memberIds?: string[]; when?: object; repeats?: unknown };
const evening = (day = TUESDAY) => ({ start: { day, minutes: 17 * 60 + 30 }, end: { day, minutes: 18 * 60 + 30 }, timeZone: NY });
// Soccer every Tuesday from January 12 to March 30.
const add = async (s: Setup, { as = s.asPat, ask, ...over }: Over = {}) =>
  await as.mutation(api.calendar.add, { calendarId: s.calendarId, event: { title: "Title of soccer", place: "Place of soccer", notes: "Notes of soccer", when: evening(), repeats: { every: "week", times: 12 }, memberIds: [s.sam], ...over }, ask } as never);
async function added(s: Setup, over: Over = {}): Promise<Id<"eventChanges">> {
  const { changeId } = await add(s, over);
  await settle(s);
  return changeId!;
}
const rows = async (s: Setup) => (await s.t.run(async (ctx) => await ctx.db.query("events").collect())).sort((a, b) => a.firstDay - b.firstDay);
const written = (s: Setup) => s.t.run(async (ctx) => await ctx.db.query("eventChanges").collect());
const outcome = (s: Setup, changeId: string, as: As = s.asPat) => as.query(api.calendar.change, { changeId });
const SENT = { status: "sent", reason: undefined };
const takeBack = async (s: Setup, changeId: string, as: As = s.asPat): Promise<string> => (await as.mutation(api.calendar.takeBack, { changeId })).changeId;
const history = async (s: Setup, as: As = s.asPat) => (await as.query(api.calendar.changes, {})).changes;
const sentWith = (s: Setup, method: string) => s.google.asked.filter((asked) => asked.method === method);
const activity = async (s: Setup) => (await s.asAlex.query(api.activity.recent, {})).map((e) => [e.actorName, e.subjectName, e.summary]).reverse();
// One occurrence as the form changes it, or deletes it.
async function changeOne(s: Setup, eventId: Id<"events">, over: object, as: As = s.asPat) {
  const { title, place, notes, edit } = await as.query(api.calendar.event, { eventId });
  return await as.mutation(api.calendar.edit, { eventId, version: edit!.version, event: { title, place, notes, memberIds: edit!.memberIds, ...over } } as never);
}
async function deleteOne(s: Setup, eventId: Id<"events">, as: As = s.asPat) {
  const { edit } = await as.query(api.calendar.event, { eventId });
  return await as.mutation(api.calendar.remove, { eventId, version: edit!.version });
}

describe("a new Event that repeats", () => {
  it.each(["occurrences", "series"] as const)("is one write, is in every week at once, and stays once after the next reads (%s)", async (tells) => {
    const s = await setup({ tells });
    let atOnce: number | undefined;
    s.google.instead = async ({ url }) => void (url.pathname.endsWith("/events") && url.searchParams.get("singleEvents") === "true" && (atOnce ??= (await rows(s)).length));
    const changeId = await added(s);
    expect([await outcome(s, changeId), atOnce, sentWith(s, "POST").length, (await written(s)).length]).toEqual([SENT, 12, 1, 1]);
    const [row] = await written(s);
    expect(row.asked?.repeats).toEqual({ every: "week", until: TUESDAY + 77, times: 12 });
    expect(s.google.all().map((e) => e.id)).toEqual([row.externalId]);
    const first = await rows(s);
    expect(first.map((e) => e.firstDay)).toEqual(Array.from({ length: 12 }, (_, n) => TUESDAY + 7 * n));
    for (const e of first) expect(e).toMatchObject({ seriesId: row.externalId, title: "Title of soccer", memberIds: [s.sam], addedBy: { memberId: s.pat, version: e.version }, startAt: atMinutes(e.firstDay, 17 * 60 + 30, NY) });
    await readNow(s);
    await readNow(s, 8 * DAY);
    expect((await rows(s)).map((e) => e._id)).toEqual(first.map((e) => e._id));
    expect((await s.asSam.query(api.calendar.week, { first: TODAY + 7 })).events.filter((e) => e.firstDay === TUESDAY).map((e) => e.title)).toEqual(["Title of soccer"]);
    expect(await activity(s)).toEqual([["Pat", "Sam", "added an Event that repeats for Sam"]]);
  });

  it("counts once for the limits, however often it repeats", async () => {
    const s = await setup();
    for (let n = 0; n < MAX_AN_HOUR; n++) await add(s, { repeats: { every: "day", times: MAX_TIMES } });
    expect([await refusal(add(s)), (await written(s)).length]).toEqual([TOO_MANY, MAX_AN_HOUR]);
  });

  it("fits in the copy at once, all of it", () => {
    expect(MAX_TIMES).toBeLessThanOrEqual(KEPT_AT_ONCE);
  });

  it("is refused in words for one that repeats too often, never, or without an end, and only its first day has to be one that the app shows", async () => {
    const s = await setup();
    const { readTo } = (await s.t.run(async (ctx) => await ctx.db.get("calendars", s.calendarId)))!;
    const refused: [Over, string][] = [
      [{ repeats: { every: "day", times: MAX_TIMES + 1 } }, "An Event that is added here repeats at most 100 times. Let it end sooner, or add it in the calendar itself."],
      [{ repeats: { every: "week", until: TUESDAY + 6 } }, "With that end, the Event is there only once. Let it end later, or not repeat."],
      [{ repeats: { every: "week" } }, "Say when it ends: on a day, or after a number of times"],
      [{ repeats: { every: "secret", times: 3 } }, "Say how often the Event repeats"],
      [{ repeats: null }, "Say how often the Event repeats"],
      [{ when: evening(readTo! + 1) }, "That day is too far away for the app to show. Add the Event in the calendar itself."],
    ];
    for (const [over, no] of refused) expect([over, await refusal(add(s, over))]).toEqual([over, no]);
    expect(await written(s)).toEqual([]);
    await added(s, { when: evening(readTo!) });
    expect((await rows(s)).map((e) => e.firstDay)).toEqual([readTo]);
  });

  it("goes on past the last day of the copy, which gets the next ones as its days move on", async () => {
    const s = await setup();
    const changeId = await added(s, { repeats: { every: "week", times: MAX_TIMES } });
    const { readTo } = (await s.t.run(async (ctx) => await ctx.db.get("calendars", s.calendarId)))!;
    const until = (day: number) => Math.floor((day - TUESDAY) / 7) + 1;
    expect((await rows(s)).length).toBe(until(readTo!));
    await readNow(s, 8 * DAY);
    const later = await rows(s);
    expect([later.length, later.at(-1)?.addedBy, later.at(-2)?.addedBy?.memberId]).toEqual([until(readTo! + 8), undefined, s.pat]);
    // All of it can go still.
    await takeBack(s, changeId);
    await settle(s);
    expect([s.google.all(), await rows(s)]).toEqual([[], []]);
  });

  it("is there once when the answer was lost and somebody tried again", async () => {
    const s = await setup();
    s.google.onTheWay = ({ method }, own) => (method === "POST" ? answer(500, "secret") : own);
    const { changeId } = await add(s);
    await settle(s, 60);
    expect((await outcome(s, changeId!)).status).toBe("notKnown");
    // The next read brings it, and it is nobody's own by that.
    await readNow(s);
    expect((await rows(s)).map((e) => e.addedBy)).toEqual(Array(12).fill(undefined));
    s.google.onTheWay = undefined;
    const again = (await s.asPat.mutation(api.calendar.tryAgain, { changeId: changeId! })).changeId;
    await settle(s);
    expect([await outcome(s, again), s.google.all().length, (await rows(s)).length]).toEqual([SENT, 1, 12]);
    expect((await rows(s))[0].addedBy?.memberId).toBe(s.pat);
    expect((await history(s)).map((c) => [c._id, c.mayTakeBack])).toEqual([[again, true]]);
  });

  it("is not the app's to take back when somebody changed one of them before the other try found it", async () => {
    const s = await setup();
    s.google.onTheWay = ({ method }, own) => (method === "POST" ? answer(500, "secret") : own);
    const { changeId } = await add(s);
    await settle(s, 60);
    s.google.onTheWay = undefined;
    s.google.putOccurrence((await written(s))[0].externalId, 3, { summary: "Title of final" });
    const again = (await s.asPat.mutation(api.calendar.tryAgain, { changeId: changeId! })).changeId;
    await settle(s);
    expect([await outcome(s, again), (await rows(s)).map((e) => e.addedBy)]).toEqual([SENT, Array(12).fill(undefined)]);
    expect([(await history(s))[0].mayTakeBack, await refusal(takeBack(s, again))]).toEqual([false, CHANGED_SINCE]);
  });

  // The app keeps 400 days, so that its Events there are all as they were asked for.
  it("is not the app's to take back when somebody let it end on another day before the other try found it", async () => {
    for (const until of ["20281001T035959Z", "20300101T045959Z"]) {
      const s = await setup();
      s.google.onTheWay = ({ method }, own) => (method === "POST" ? answer(500, "secret") : own);
      const { changeId } = await add(s, { repeats: { every: "week", times: MAX_TIMES } });
      await settle(s, 60);
      s.google.onTheWay = undefined;
      s.google.put((await written(s))[0].externalId, { recurrence: [`RRULE:FREQ=WEEKLY;UNTIL=${until}`] });
      const again = (await s.asPat.mutation(api.calendar.tryAgain, { changeId: changeId! })).changeId;
      await settle(s);
      expect([until, await outcome(s, again), (await history(s))[0].mayTakeBack, await refusal(takeBack(s, again))]).toEqual([until, SENT, false, CHANGED_SINCE]);
    }
  });

  it("is sent also when Google does not say what its occurrences are, and the next read brings them", async () => {
    const s = await setup();
    s.google.instead = ({ url }) => (url.pathname.endsWith("/instances") ? answer(500, "secret") : undefined);
    const changeId = await added(s);
    await settle(s, 60);
    expect([await outcome(s, changeId), (await rows(s)).length, s.google.all().length]).toEqual([SENT, 12, 1]);
    await takeBack(s, changeId);
    await settle(s);
    expect(s.google.all()).toEqual([]);
  });
});

describe("what a service gives of a new series", () => {
  const givenAs = (change: (given: ImportedEvent[]) => ImportedEvent[]) => {
    const own = CALENDAR_CONNECTORS["google-calendar"];
    const addSeries: CalendarWrites["addSeries"] = async (...args) => {
      const got = await own.writes!.addSeries(...args);
      return { ...got, occurrences: change(got.occurrences) };
    };
    CALENDAR_CONNECTORS["google-calendar"] = { ...own, writes: { ...own.writes!, addSeries } };
  };

  it("is not kept when it is of another one", async () => {
    const s = await setup();
    givenAs((given) => given.map((e, n) => (n === 3 ? { ...e, seriesId: "another" } : e)));
    expect([(await outcome(s, await added(s))).status, await rows(s)]).toEqual(["notKnown", []]);
  });

  it("goes into the copy up to what it takes at once", async () => {
    const s = await setup();
    givenAs((given) => [...given, ...given.map((e) => ({ ...e, id: `${e.id}x` }))]);
    let atOnce: number | undefined;
    s.google.instead = async ({ url }) => void (url.pathname.endsWith("/events") && url.searchParams.get("singleEvents") === "true" && (atOnce ??= (await rows(s)).length));
    await added(s, { repeats: { every: "day", times: 60 } });
    expect(atOnce).toBe(KEPT_AT_ONCE);
  });
});

describe("a whole series that is taken back", () => {
  it("goes with every occurrence, from Google and from every week at once", async () => {
    const s = await setup();
    const changeId = await added(s);
    expect(await history(s)).toMatchObject([{ kind: "add", mayTakeBack: true, isTakenBack: false, isOccurrence: false, now: { title: "Title of soccer", firstDay: TUESDAY, repeats: { every: "week", until: TUESDAY + 77, times: 12 } } }]);
    expect((await history(s))[0].eventId).toBe((await rows(s))[0]._id);
    let atOnce: number | undefined;
    s.google.instead = async ({ url }) => void (url.pathname.endsWith("/events") && url.searchParams.get("singleEvents") === "true" && (atOnce ??= (await rows(s)).length));
    const back = await takeBack(s, changeId, s.asAlex);
    await settle(s);
    expect([await outcome(s, back, s.asAlex), s.google.all(), atOnce, sentWith(s, "DELETE").length, s.google.mailed]).toEqual([SENT, [], 0, 1, []]);
    await readNow(s);
    expect(await rows(s)).toEqual([]);
    expect(await history(s)).toMatchObject([
      { _id: back, kind: "delete", takesBack: true, by: "Alex", mayTakeBack: false, was: { title: "Title of soccer", repeats: { times: 12 } } },
      { _id: changeId, isTakenBack: true, mayTakeBack: false },
    ]);
    expect((await history(s))[0].now).toBeUndefined();
    // It cannot be brought back.
    expect(await refusal(takeBack(s, back))).toBe(CHANGED_SINCE);
    expect((await activity(s)).at(-1)).toEqual(["Alex", "Sam", "took back an Event that repeats for Sam"]);
  });

  // What the copy knows: nothing is asked of Google.
  it("stays when somebody changed or deleted one of them, or changed them all", async () => {
    const somebody: Record<string, (s: Setup, seriesId: string) => Promise<unknown> | void> = {
      "another title for one": (s, id) => s.google.putOccurrence(id, 3, { summary: "Title of final" }),
      "another place for one": (s, id) => s.google.putOccurrence(id, 3, { location: "Place of final" }),
      "other notes for one": (s, id) => s.google.putOccurrence(id, 3, { description: "Notes of final" }),
      "another time for one": (s, id) => s.google.putOccurrence(id, 3, { start: { dateTime: "2027-02-02T18:00:00-05:00", timeZone: NY }, end: { dateTime: "2027-02-02T19:00:00-05:00", timeZone: NY } }),
      "one deleted": (s, id) => s.google.removeOccurrence(id, 3),
      "one that is for others": (s, id) => s.google.putOccurrence(id, 3, { extendedProperties: { private: { forteFamilyFor: s.pat } } }),
      "a guest for one": (s, id) => s.google.putOccurrence(id, 3, { attendees: [{ email: "guest@example.org" }] }),
      "one changed by the app": async (s) => await changeOne(s, (await rows(s))[3]._id, { place: "Place of final" }),
      "one deleted by the app": async (s) => await deleteOne(s, (await rows(s))[3]._id),
      "all of them": (s, id) => s.google.put(id, { summary: "Title of chess" }),
      "two more": (s, id) => s.google.put(id, { recurrence: ["RRULE:FREQ=WEEKLY;COUNT=14"] }),
    };
    for (const [name, act] of Object.entries(somebody)) {
      const s = await setup();
      const changeId = await added(s);
      await act(s, (await written(s))[0].externalId);
      await settle(s);
      await readNow(s);
      const count = (await written(s)).length;
      s.google.asked.length = 0;
      expect([name, await refusal(takeBack(s, changeId))]).toEqual([name, SERIES_CHANGED]);
      await settle(s);
      expect([name, (await written(s)).length, s.google.asked.length, s.google.all().length]).toEqual([name, count, 0, 1]);
    }
  });

  // What only Google knows, and whether a change to one gives the series another version
  // its pages do not say.
  it.each([true, false])("stays when only Google knows that somebody was there (another version of the series: %s)", async (seriesGoesAlong) => {
    const somebody: Record<string, (s: Setup, seriesId: string) => Promise<unknown> | void> = {
      "one changed": (s, id) => s.google.putOccurrence(id, 3, { summary: "Title of final" }),
      "one deleted": (s, id) => s.google.removeOccurrence(id, 3),
      "all changed": (s, id) => s.google.put(id, { summary: "Title of chess" }),
      // The app keeps 400 days, and this one comes after them.
      "one that the copy does not have": (s, id) => s.google.putOccurrence(id, 80, { summary: "Title of final" }),
    };
    for (const [name, act] of Object.entries(somebody)) {
      const s = await setup({ seriesGoesAlong });
      const changeId = await added(s, { repeats: { every: "week", times: MAX_TIMES } });
      await act(s, (await written(s))[0].externalId);
      const back = await takeBack(s, changeId);
      await settle(s);
      expect([name, await outcome(s, back), s.google.all().length, sentWith(s, "DELETE").length]).toEqual([name, { status: "failed", reason: "changed" }, 1, 0]);
      // And the week has what somebody made of it.
      expect([name, (await rows(s)).length > 50]).toEqual([name, true]);
    }
  });

  it("stays when one was changed and changed back: Google still has it as another", async () => {
    const s = await setup();
    const changeId = await added(s);
    const { changeId: one } = await changeOne(s, (await rows(s))[3]._id, { place: "Place of final" });
    await settle(s);
    await takeBack(s, one!);
    await settle(s);
    const back = await takeBack(s, changeId);
    await settle(s);
    expect([await outcome(s, back), s.google.all().length]).toEqual([{ status: "failed", reason: "changed" }, 1]);
  });

  it("goes when somebody deleted all of it already, and has no button once the copy knows", async () => {
    const s = await setup();
    const changeId = await added(s);
    s.google.remove((await written(s))[0].externalId);
    const back = await takeBack(s, changeId);
    await settle(s);
    expect([await outcome(s, back), await rows(s)]).toEqual([SENT, []]);
    const other = await setup();
    const added2 = await added(other);
    other.google.remove((await written(other))[0].externalId);
    await readNow(other);
    expect([(await history(other))[0].mayTakeBack, await refusal(takeBack(other, added2))]).toEqual([false, SERIES_CHANGED]);
  });

  it("is not known when the answer is lost, and another try finds that it is gone", async () => {
    const s = await setup();
    const changeId = await added(s);
    s.google.onTheWay = ({ method, url }, own) => (method === "DELETE" || (method === "GET" && s.google.all().length === 0 && !url.pathname.endsWith("/events")) ? answer(500, "secret") : own);
    const back = await takeBack(s, changeId);
    await settle(s, 90);
    expect((await outcome(s, back)).status).toBe("notKnown");
    s.google.onTheWay = undefined;
    const again = (await s.asPat.mutation(api.calendar.tryAgain, { changeId: back })).changeId;
    await settle(s);
    expect([await outcome(s, again), await rows(s), s.google.all()]).toEqual([SENT, [], []]);
  });

  it("goes on its way once, however often somebody taps", async () => {
    const s = await setup();
    const changeId = await added(s);
    await takeBack(s, changeId);
    expect(await refusal(takeBack(s, changeId, s.asAlex))).toBe(CHANGED_SINCE);
  });
});

describe("one occurrence of a series that the app added", () => {
  it("is changed or deleted alone, and the rest stays", async () => {
    const s = await setup();
    await added(s);
    const [, second, third] = await rows(s);
    await changeOne(s, second._id, { place: "Place of final" });
    await deleteOne(s, third._id);
    await settle(s);
    await readNow(s);
    const now = await rows(s);
    expect([now.length, now.filter((e) => e.place === "Place of final").map((e) => e.firstDay), now.some((e) => e.firstDay === third.firstDay), s.google.all().length]).toEqual([11, [second.firstDay], false, 1]);
  });

  it("takes the words of the whole write along when it becomes private", async () => {
    const s = await setup();
    await added(s);
    const { externalId } = (await written(s))[0];
    s.google.putOccurrence(externalId, 3, { visibility: "private" });
    await readNow(s);
    expect(JSON.stringify([await written(s), await history(s)])).not.toMatch(/Title|Place|Notes/);
    const [{ kind, now, mayTakeBack }] = await history(s);
    expect([kind, now, mayTakeBack]).toEqual(["add", undefined, false]);
  });
});

describe("a Child's Event that repeats", () => {
  const forTimes = (times: number, every = "day") => ({ repeats: { every, times } });

  it(`needs nobody's yes for themselves alone up to ${MAX_TIMES_ALONE} times, and each of them is theirs`, async () => {
    const s = await setup();
    const own = { as: s.asSam, memberIds: [s.sam] };
    expect(await refusal(add(s, { ...own, ...forTimes(MAX_TIMES_ALONE + 1) }))).toBe(ASK_FIRST);
    expect(await written(s)).toEqual([]);
    await added(s, { ...own, ...forTimes(MAX_TIMES_ALONE) });
    const mine = await rows(s);
    expect(mine.map((e) => e.addedBy?.memberId)).toEqual(Array(MAX_TIMES_ALONE).fill(s.sam));
    expect((await changeOne(s, mine[4]._id, { title: "Title of games" }, s.asSam)).changeId).toBeDefined();
    expect((await deleteOne(s, mine[5]._id, s.asSam)).changeId).toBeDefined();
    await settle(s);
    expect((await rows(s)).length).toBe(MAX_TIMES_ALONE - 1);
  });

  it("waits for a Parent when it is for others or longer, and says how often and until when", async () => {
    const s = await setup();
    for (const over of [{ memberIds: [], ...forTimes(3) }, { memberIds: [s.sam, s.pat], ...forTimes(3) }]) expect(await refusal(add(s, { as: s.asSam, ...over }))).toBe(ASK_FIRST);
    const { proposalId } = await add(s, { as: s.asSam, ask: true, memberIds: [s.sam], ...forTimes(52, "week") });
    const [proposal] = await s.t.run(async (ctx) => await ctx.db.query("proposals").collect());
    expect([proposal.summary, await written(s)]).toEqual(["Add an Event that repeats for Sam", []]);
    const repeats = { every: "week", until: TUESDAY + 51 * 7, times: 52 };
    expect(await s.asPat.query(api.calendar.proposed, { proposalId: proposalId! })).toMatchObject({ ask: "add", stands: "open", then: { title: "Title of soccer", firstDay: TUESDAY, repeats } });
    expect(await s.asSam.query(api.calendar.wishes, {})).toMatchObject([{ status: "pending", then: { repeats } }]);
    await s.asPat.mutation(api.proposals.decide, { proposalId: proposalId!, approve: true, recordSeen: true });
    await settle(s);
    expect([s.google.all().length, (await rows(s)).length]).toEqual([1, 52]);
    expect(await s.asSam.query(api.calendar.wishes, {})).toMatchObject([{ status: "approved", then: { repeats }, write: { status: "sent" } }]);
  });

  it("is a Parent's to take back, and not the Child's", async () => {
    const s = await setup();
    const changeId = await added(s, { as: s.asSam, memberIds: [s.sam] });
    expect(await refusal(takeBack(s, changeId, s.asSam))).not.toBe("no refusal");
    // The history is a Parent's alone, and the rule for the deletion says the same.
    const [{ calendarId, externalId, asked }] = await written(s);
    const judged = await s.t.run(async (ctx) => await judge(ctx, { kind: "member", member: (await ctx.db.get("members", s.sam))! }, { calendarId, externalId, kind: "delete", mark: "any", asked, isTheirs: true }));
    expect(judged).toBe("propose");
    await takeBack(s, changeId);
    await settle(s);
    expect(await rows(s)).toEqual([]);
  });
});
