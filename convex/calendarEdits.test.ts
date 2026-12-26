// An Event that a Parent changes or deletes, and a write that a Parent takes back:
// what may go, what Google and the copy have then, and what a Parent reads of it later.
// All against the made-up Google, with a calendar that the app may write to. All
// Members, calendars and Events are made up. calendar.test.ts asks who may call what,
// and calendarWrites.test.ts is about the job and its limits.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CALENDAR_CONNECTORS } from "./connectors";
import { googleCalendar } from "./connectors/googleCalendar";
import { answer, MadeUpGoogle, type Fields, type Settings } from "./connectors/googleCalendar/test.google";
import { CHANGED_SINCE, NO_SUCH_CALENDAR, NOT_TO_CHANGE } from "./lib/calendarAccess";
import { MAX_AN_HOUR, NO_SUCH_CHANGE, TOO_MANY } from "./lib/calendarChanges";
import { addCalendar } from "./lib/calendarCopy";
import { CHANGES_A_PAGE } from "./lib/calendarHistory";
import { KEPT_FOR_DAYS } from "./lib/calendarRules";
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
const dayOn = (month: number, day: number) => Date.UTC(2027, month - 1, day) / DAY;
const ADDRESS = "secret-address@calendar.example.com";
const SECRET = /Title|Place|Notes|example\.com|secret|ya29/;

const dentist: Fields = {
  summary: "Title of dentist",
  location: "Place of dentist",
  description: "Notes of dentist",
  start: { dateTime: "2027-01-05T16:00:00-05:00", timeZone: NY },
  end: { dateTime: "2027-01-05T17:00:00-05:00", timeZone: NY },
  // What the app knows nothing of has to stay.
  colorId: "7",
  reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 90 }] },
};
const camp: Fields = { summary: "Title of camp", start: { date: "2027-01-08" }, end: { date: "2027-01-10" } };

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

async function setup(events: Record<string, Fields> = { dentist }, settings: Partial<Settings> = {}) {
  const google = new MadeUpGoogle({ id: ADDRESS, timeZone: NY, role: "writer", ...settings });
  for (const [id, fields] of Object.entries(events)) google.put(id, fields);
  const t = newTest();
  const { parentId: pat, childId: sam, asParent: asPat, asChild: asSam } = await familyWithParentAndChild(t);
  const alex = await t.run(async (ctx) => await ctx.db.insert("members", { name: "Alex", email: "alex@example.org", role: "parent", workosUserId: "user_alex" }));
  const calendarId = await t.run(async (ctx) => await addCalendar(ctx, { connectorId: "google-calendar", externalId: ADDRESS, name: "Family", color: "teal", timeZone: NY, right: "write", shownTo: "everyone" }));
  const made = { t, google, pat, sam, alex, asPat, asSam, asAlex: t.withIdentity({ subject: "user_alex" }), calendarId };
  await settle(made);
  await letWrite(made);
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
// As a Parent's yes would leave it.
const letWrite = ({ t, calendarId }: { t: T; calendarId: Id<"calendars"> }) =>
  t.run(async (ctx) => {
    const writeJobId = await ctx.scheduler.runAfter(20 * DAY, internal.calendarWrites.renewSwitch, { calendarId, due: 0 });
    await ctx.db.patch("calendars", calendarId, { mayWrite: true, writeJobId });
  });
const readNow = async (s: Setup) => {
  vi.setSystemTime(Date.now() + 16 * MINUTE);
  await s.t.mutation(internal.connections.pollDue, {});
  await settle(s);
};

const refusal = async (run: Promise<unknown>): Promise<unknown> =>
  await run.then(
    () => "no refusal",
    (err: unknown) => (err instanceof ConvexError ? err.data : `an error: ${(err as Error).message}`),
  );
// The Event in the copy, or undefined.
const rowOf = async (s: Setup, externalId: string) => (await s.t.run(async (ctx) => await ctx.db.query("events").collect())).find((e) => e.externalId === externalId);
const idOf = async (s: Setup, externalId: string): Promise<string> => (await rowOf(s, externalId))!._id;
const open = async (s: Setup, externalId: string, as: As = s.asPat) => await as.query(api.calendar.event, { eventId: await idOf(s, externalId) });
const written = (s: Setup) => s.t.run(async (ctx) => await ctx.db.query("eventChanges").collect());
const outcome = (s: Setup, changeId: string, as: As = s.asPat) => as.query(api.calendar.change, { changeId });
const SENT = { status: "sent", reason: undefined };

type Opened = Awaited<ReturnType<typeof open>>;
type Over = Partial<{ title: string; place: string; notes: string; memberIds: string[]; when: object }>;
// What the form sends for an Event that was opened, with what somebody typed over it.
const typed = ({ _id, title, place, notes, edit }: Opened, over: Over) => ({ eventId: _id, version: edit!.version, event: { title, place, notes, memberIds: edit!.memberIds, ...over } }) as never;
async function change(s: Setup, externalId: string, over: Over, as: As = s.asPat): Promise<string> {
  return (await as.mutation(api.calendar.edit, typed(await open(s, externalId), over))).changeId!;
}
async function remove(s: Setup, externalId: string, as: As = s.asPat): Promise<string> {
  const { _id, edit } = await open(s, externalId);
  return (await as.mutation(api.calendar.remove, { eventId: _id, version: edit!.version })).changeId!;
}
async function add(s: Setup, over: object = {}): Promise<string> {
  const event = { title: "Title of party", when: { firstDay: TODAY + 3, lastDay: TODAY + 3 }, memberIds: [], ...over };
  return (await s.asPat.mutation(api.calendar.add, { calendarId: s.calendarId, event })).changeId!;
}
const takeBack = async (s: Setup, changeId: string, as: As = s.asPat): Promise<string> => (await as.mutation(api.calendar.takeBack, { changeId })).changeId;
const history = async (s: Setup, as: As = s.asPat, before?: number) => await as.query(api.calendar.changes, { before });
const atGoogle = (s: Setup, id: string) => s.google.all().find((e) => e.id === id);
const sentWith = (s: Setup, method: string) => s.google.asked.filter((asked) => asked.method === method);
const activity = async (s: Setup) => (await s.asAlex.query(api.activity.recent, {})).map((e) => [e.actorName, e.subjectName, e.summary]).reverse();
const at = (day: number, hour: number) => atMinutes(day, hour * 60, NY);

describe("a change to an Event", () => {
  it("writes only what the person changed, and the copy has it before any read", async () => {
    const s = await setup();
    const before = await rowOf(s, "dentist");
    s.google.asked.length = 0;
    const changeId = await change(s, "dentist", { place: "Place of hygienist", memberIds: [s.sam] });
    let atOnce: unknown;
    s.google.instead = async ({ method }) => void (method === "GET" && (atOnce ??= (await rowOf(s, "dentist"))?.place));
    await settle(s);
    expect([await outcome(s, changeId), atOnce]).toEqual([SENT, "Place of hygienist"]);
    const [asked, ...more] = sentWith(s, "PATCH");
    expect(more).toEqual([]);
    expect(Object.keys(JSON.parse(String(asked.body)) as object).sort()).toEqual(["extendedProperties", "location"]);
    expect(asked.headers.get("If-Match")).toBe(before!.version);
    expect(atGoogle(s, "dentist")).toMatchObject({ ...dentist, location: "Place of hygienist" });
    const after = await rowOf(s, "dentist");
    expect(after).toMatchObject({ title: "Title of dentist", place: "Place of hygienist", memberIds: [s.sam], startAt: before!.startAt });
    expect(after!.version).not.toBe(before!.version);
    await readNow(s);
    expect([await rowOf(s, "dentist"), s.google.mailed]).toEqual([after, []]);
  });

  it("takes a text away that is empty now, and gives one that was not there", async () => {
    const s = await setup({ dentist, camp });
    await change(s, "dentist", { place: " ", notes: undefined });
    await change(s, "camp", { place: "Place of lake" });
    await settle(s);
    expect([atGoogle(s, "dentist"), atGoogle(s, "camp")]).toMatchObject([{ location: undefined, description: undefined, summary: "Title of dentist" }, { location: "Place of lake" }]);
    const [one, other] = [await rowOf(s, "dentist"), await rowOf(s, "camp")];
    expect([one?.title, one?.place, one?.notes, other?.place]).toEqual(["Title of dentist", undefined, undefined, "Place of lake"]);
  });

  it("does nothing when somebody else was first, and shows the Event as it is now", async () => {
    const s = await setup();
    const opened = await open(s, "dentist");
    s.google.put("dentist", { summary: "Title of surgeon" });
    const changeId = (await s.asPat.mutation(api.calendar.edit, typed(opened, { place: "Place of hygienist" }))).changeId!;
    let read: string | undefined;
    s.google.instead = async ({ url }) => void (url.pathname.endsWith("/events") && (read ??= (await rowOf(s, "dentist"))?.title));
    await settle(s);
    expect([await outcome(s, changeId), read]).toEqual([{ status: "failed", reason: "changed" }, "Title of surgeon"]);
    expect(atGoogle(s, "dentist")).toMatchObject({ summary: "Title of surgeon", location: "Place of dentist" });
    // From here on the app knows, and says so before it asks anyone.
    s.google.asked.length = 0;
    expect(await refusal(s.asPat.mutation(api.calendar.edit, typed(opened, { place: "Place of hygienist" })))).toBe(CHANGED_SINCE);
    await settle(s);
    expect([sentWith(s, "PATCH"), (await written(s)).length]).toEqual([[], 1]);
    // They look at it, and decide.
    await change(s, "dentist", { place: "Place of hygienist" });
    await settle(s);
    expect(atGoogle(s, "dentist")).toMatchObject({ summary: "Title of surgeon", location: "Place of hygienist" });
  });

  it.each(["all", "id"] as const)("says that the Event is gone when somebody deleted it, and takes it out of the copy: Google keeps of it %s", async (deletedKeeps) => {
    for (const deletedSays of [410, 412] as const) {
      const s = await setup({ dentist }, { deletedKeeps, deletedSays });
      const opened = await open(s, "dentist");
      s.google.remove("dentist");
      const changeId = (await s.asPat.mutation(api.calendar.edit, typed(opened, { title: "Title of hygienist" }))).changeId!;
      await settle(s);
      expect([await outcome(s, changeId), await rowOf(s, "dentist"), s.google.all()]).toEqual([{ status: "failed", reason: "gone" }, undefined, []]);
    }
  });

  it("is refused when nothing is different, and in words that repeat nothing", async () => {
    const s = await setup();
    const { readFrom, readTo } = (await s.t.run(async (ctx) => await ctx.db.get("calendars", s.calendarId)))!;
    const tooFar = "That day is too far away for the app to show. Change the Event in the calendar itself.";
    const days = (firstDay: number, lastDay = firstDay) => ({ when: { firstDay, lastDay } });
    const refused: [Over, string][] = [
      [{}, "Nothing in the Event is different"],
      [{ title: "  Title of dentist " }, "Nothing in the Event is different"],
      [{ title: " " }, "Give the Event a title"],
      [{ notes: "Notes".repeat(5000) }, "A note is at most 4,000 characters"],
      [{ memberIds: ["secret"] }, "An Event is for Members of this Family"],
      [days(TODAY + 2, TODAY + 1), "The last day comes before the first"],
      [days(readFrom! - 1), tooFar],
      [days(readTo! + 1), tooFar],
    ];
    for (const [over, no] of refused) expect([over, await refusal(change(s, "dentist", over))]).toEqual([over, no]);
    for (const args of [undefined, {}, { eventId: 5 }, { eventId: "secret", version: "1", event: {} }]) expect(await refusal(s.asPat.mutation(api.calendar.edit, args as never))).toBe("An Event is for the whole Family, or for up to 20 of you by name");
    for (const args of [{ event: { memberIds: [] } }, { eventId: 5, event: { memberIds: [] } }, { eventId: "secret", version: "1", event: { memberIds: [] } }]) expect(await refusal(s.asPat.mutation(api.calendar.edit, args as never))).toBe(NOT_TO_CHANGE);
    expect(await written(s)).toEqual([]);
    expect([await refusal(change(s, "dentist", days(readFrom!))), (await written(s)).length]).toEqual(["no refusal", 1]);
  });
});

describe("the deletion of an Event", () => {
  it("takes it from the calendar and from the week at once", async () => {
    const s = await setup({ dentist, camp });
    const changeId = await remove(s, "dentist");
    let atOnce: unknown;
    s.google.instead = async ({ method }) => void (method === "GET" && (atOnce ??= [await rowOf(s, "dentist")]));
    await settle(s);
    expect([await outcome(s, changeId), atOnce, s.google.all().map((e) => e.id), s.google.mailed]).toEqual([SENT, [undefined], ["camp"], []]);
    await readNow(s);
    expect((await s.asPat.query(api.calendar.week, { first: TODAY })).events.map((e) => e.title)).toEqual(["Title of camp"]);
  });

  it.each([410, 412] as const)("is done when somebody deleted it already: Google answers %d", async (deletedSays) => {
    const s = await setup({ dentist }, { deletedSays });
    const opened = await open(s, "dentist");
    s.google.remove("dentist");
    const changeId = (await s.asPat.mutation(api.calendar.remove, { eventId: opened._id, version: opened.edit!.version })).changeId!;
    await settle(s);
    expect([await outcome(s, changeId), await rowOf(s, "dentist")]).toEqual([SENT, undefined]);
  });

  it("is not done when somebody changed it first", async () => {
    const s = await setup();
    const opened = await open(s, "dentist");
    s.google.put("dentist", { summary: "Title of surgeon" });
    const changeId = (await s.asPat.mutation(api.calendar.remove, { eventId: opened._id, version: opened.edit!.version })).changeId!;
    await settle(s);
    expect([await outcome(s, changeId), (await rowOf(s, "dentist"))?.title]).toEqual([{ status: "failed", reason: "changed" }, "Title of surgeon"]);
    expect(await refusal(s.asPat.mutation(api.calendar.remove, { eventId: opened._id, version: opened.edit!.version }))).toBe(CHANGED_SINCE);
  });
});

describe("one occurrence of a series", () => {
  const swimming: Fields = { summary: "Title of swimming", start: { dateTime: "2027-01-05T18:00:00-05:00", timeZone: NY }, end: { dateTime: "2027-01-05T19:00:00-05:00", timeZone: NY }, recurrence: ["RRULE:FREQ=WEEKLY;COUNT=4"] };
  const week = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("events").collect()).map((e) => [e.title, e.startAt]).sort((a, b) => Number(a[1]) - Number(b[1])));
  const usual = [1, 8, 15, 22].map((day) => ["Title of swimming", at(TODAY + day, 18)]);

  it("is changed alone, and the rest of the series stays", async () => {
    const s = await setup({ swimming });
    const second = s.google.occurrence("swimming", 1);
    expect((await open(s, second)).edit).toMatchObject({ isOccurrence: true, mayChange: true });
    await change(s, second, { title: "Title of diving", when: { start: { day: TODAY + 9, minutes: 17 * 60 }, end: { day: TODAY + 9, minutes: 18 * 60 }, timeZone: NY } });
    await settle(s);
    await readNow(s);
    expect(await week(s)).toEqual([usual[0], ["Title of diving", at(TODAY + 9, 17)], usual[2], usual[3]]);
    expect(sentWith(s, "PATCH").map(({ url }) => decodeURIComponent(url.pathname.split("/").at(-1)!))).toEqual([second]);
  });

  it("is deleted alone, and comes back alone", async () => {
    const s = await setup({ swimming });
    const second = s.google.occurrence("swimming", 1);
    const changeId = await remove(s, second);
    await settle(s);
    await readNow(s);
    expect(await week(s)).toEqual([usual[0], usual[2], usual[3]]);
    expect((await history(s)).changes).toMatchObject([{ isOccurrence: true, mayTakeBack: true }]);
    await takeBack(s, changeId);
    await settle(s);
    await readNow(s);
    expect(await week(s)).toEqual(usual);
  });
});

describe("an Event that the app does not change", () => {
  const guests = [{ email: "robin@example.com" }];
  it.each<[string, Fields]>([
    ["an invitation", { ...dentist, organizer: { email: "robin@example.com" }, attendees: guests }],
    ["one with guests", { ...dentist, attendees: guests }],
    ["a birthday", { ...camp, eventType: "birthday" }],
    ["one that Google made from a mail", { ...dentist, eventType: "fromGmail" }],
    ["a locked one", { ...dentist, locked: true }],
    ["a Busy one", { ...dentist, visibility: "private" }],
  ])("is %s: no buttons, and a no to whoever asks anyway", async (_, fields) => {
    const s = await setup({ other: fields });
    const e = await open(s, "other");
    expect(e.edit).toBeUndefined();
    const { version } = (await rowOf(s, "other"))!;
    expect([await refusal(s.asPat.mutation(api.calendar.remove, { eventId: e._id, version })), await refusal(s.asPat.mutation(api.calendar.edit, { eventId: e._id, version, event: { title: "Title", memberIds: [] } }))]).toEqual([NOT_TO_CHANGE, NOT_TO_CHANGE]);
    await settle(s);
    expect([sentWith(s, "PATCH"), sentWith(s, "DELETE"), await written(s)]).toEqual([[], [], []]);
  });

  // calendarWishes.test.ts is about what a Child may do.
  it("is any for a Child with See, on a calendar whose switch is off, that the service only shows, or that a restore brought back", async () => {
    const s = await setup();
    const both = async (as: As) => {
      const eventId = await idOf(s, "dentist");
      const { version } = (await rowOf(s, "dentist"))!;
      return [(await as.query(api.calendar.event, { eventId })).edit, await refusal(as.mutation(api.calendar.remove, { eventId, version })), await refusal(as.mutation(api.calendar.edit, { eventId, version, event: { title: "Title", memberIds: [] } }))];
    };
    const none = [undefined, NOT_TO_CHANGE, NOT_TO_CHANGE];
    await s.asPat.mutation(api.access.set, { subject: { kind: "member", memberId: s.sam }, area: "calendar", level: "see" });
    expect(await both(s.asSam)).toEqual(none);
    for (const closed of [{ mayWrite: false }, { right: "read" }, { writeJobId: "no such job" }]) {
      const { mayWrite, right, writeJobId } = (await s.t.run(async (ctx) => await ctx.db.get("calendars", s.calendarId)))!;
      await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, closed));
      expect([closed, await both(s.asPat)]).toEqual([closed, none]);
      await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { mayWrite, right, writeJobId }));
    }
    expect((await both(s.asPat)).slice(1)).toEqual(["no refusal", "no refusal"]);
  });

  // The app would write back the part that it has, in the place of the whole.
  it("is one with more text than the copy keeps, but it can be deleted", async () => {
    const s = await setup({ dentist: { ...dentist, description: "Notes ".repeat(3000) } });
    expect((await open(s, "dentist")).edit).toMatchObject({ mayChange: false });
    expect(await refusal(change(s, "dentist", { title: "Title of hygienist" }))).toBe(NOT_TO_CHANGE);
    const changeId = await remove(s, "dentist");
    await settle(s);
    expect([await outcome(s, changeId), s.google.all()]).toEqual([SENT, []]);
    await takeBack(s, changeId);
    await settle(s);
    expect(atGoogle(s, "dentist")).toMatchObject({ description: "Notes ".repeat(3000), summary: "Title of dentist" });
  });
});

describe("a write whose answer is lost", () => {
  // `gets` of the looks at the one Event after it are lost too.
  const lose = (s: Setup, method: string, how: "arrives" | "is lost", gets = 0) => {
    let left = 0;
    const lost = () => answer(500, "secret Title");
    if (how === "is lost") s.google.instead = (asked) => (asked.method === method ? lost() : undefined);
    s.google.onTheWay = (asked, own) => {
      if (asked.method === method) {
        left = gets;
        return lost();
      }
      const isOne = asked.method === "GET" && !asked.url.pathname.endsWith("/events");
      return isOne && left-- > 0 ? lost() : own;
    };
  };
  const works = (s: Setup) => ((s.google.instead = undefined), (s.google.onTheWay = undefined));

  it.each(["change", "deletion"])("is settled by a look at the Event: a %s that arrived is done, and done once", async (what) => {
    const s = await setup();
    const [method, start] = what === "change" ? (["PATCH", () => change(s, "dentist", { title: "Title of hygienist" })] as const) : (["DELETE", () => remove(s, "dentist")] as const);
    lose(s, method, "arrives");
    const changeId = await start();
    await settle(s, 60);
    const after = await rowOf(s, "dentist");
    expect([await outcome(s, changeId), after?.title, after?.version]).toEqual([SENT, ...(what === "change" ? ["Title of hygienist", '"2"'] : [undefined, undefined])]);
  });

  it.each(["arrives", "is lost"] as const)("is not known while no look works either, and another try finds out: the first one %s", async (how) => {
    const s = await setup();
    lose(s, "PATCH", how, 100);
    const first = await change(s, "dentist", { title: "Title of hygienist" });
    await settle(s, 180);
    expect(await outcome(s, first)).toEqual({ status: "notKnown", reason: undefined });
    // The copy was read again, so the week is right either way.
    expect((await rowOf(s, "dentist"))?.title).toBe(how === "arrives" ? "Title of hygienist" : "Title of dentist");
    const [row] = await written(s);
    // Offered to whoever asked for it, and to nobody else.
    const offered = async (as: As) => (await history(s, as)).changes.map((c) => c.mayTryAgain);
    expect([await offered(s.asPat), await offered(s.asAlex)]).toEqual([[true], [false]]);
    expect(await refusal(s.asAlex.mutation(api.calendar.tryAgain, { changeId: first }))).toBe(NO_SUCH_CHANGE);
    works(s);
    const { changeId: second } = await s.asPat.mutation(api.calendar.tryAgain, { changeId: first });
    await settle(s, 60);
    expect([await outcome(s, second), atGoogle(s, "dentist")?.summary]).toEqual([SENT, "Title of hygienist"]);
    expect((await written(s))[1]).toMatchObject({ mark: row.mark, fields: row.fields, before: row.before, version: row.version });
    // One row for the person, with what became of the last try, and it can be taken back.
    expect((await history(s)).changes).toMatchObject([{ _id: second, status: "sent", mayTakeBack: true, mayTryAgain: false, was: { title: "Title of dentist" }, now: { title: "Title of hygienist" } }]);
    await takeBack(s, second);
    await settle(s);
    expect(atGoogle(s, "dentist")?.summary).toBe("Title of dentist");
  });

  it("is settled for a take-back in the same manner", async () => {
    const s = await setup();
    const changeId = await remove(s, "dentist");
    await settle(s);
    lose(s, "PATCH", "arrives", 100);
    const back = await takeBack(s, changeId);
    await settle(s, 180);
    const told = async () => (await history(s)).changes.map((c) => [c.kind, c.status, c.isTakenBack]);
    expect(await told()).toEqual([
      ["restore", "notKnown", false],
      ["delete", "sent", false],
    ]);
    works(s);
    await s.asPat.mutation(api.calendar.tryAgain, { changeId: back });
    await settle(s, 60);
    expect([atGoogle(s, "dentist")?.summary, await told()]).toEqual([
      "Title of dentist",
      [
        ["restore", "sent", false],
        ["delete", "sent", true],
      ],
    ]);
  });

  it("failed for sure when another try finds that somebody else was first", async () => {
    const s = await setup();
    lose(s, "PATCH", "is lost", 100);
    const changeId = await change(s, "dentist", { title: "Title of hygienist" });
    await settle(s, 180);
    works(s);
    s.google.put("dentist", { summary: "Title of surgeon" });
    const { changeId: second } = await s.asPat.mutation(api.calendar.tryAgain, { changeId });
    await settle(s, 60);
    expect([await outcome(s, second), (await rowOf(s, "dentist"))?.title]).toEqual([{ status: "failed", reason: "changed" }, "Title of surgeon"]);
  });

  // The 412 is about its own first try, and says nothing of who changed the Event.
  it("is not known still when another try only hears that the version is another one", async () => {
    const s = await setup();
    lose(s, "PATCH", "arrives", 100);
    const first = await change(s, "dentist", { title: "Title of hygienist" });
    await settle(s, 180);
    s.google.onTheWay = (asked, own) => (asked.method === "GET" && !asked.url.pathname.endsWith("/events") ? answer(500, "secret") : own);
    const { changeId: second } = await s.asPat.mutation(api.calendar.tryAgain, { changeId: first });
    await settle(s, 180);
    expect(await outcome(s, second)).toEqual({ status: "notKnown", reason: undefined });
    works(s);
    const { changeId: third } = await s.asPat.mutation(api.calendar.tryAgain, { changeId: second });
    await settle(s, 60);
    expect([await outcome(s, third), atGoogle(s, "dentist")?.summary]).toEqual([SENT, "Title of hygienist"]);
  });

  // Found out hours later, an Event has the version of whoever changed it meanwhile.
  const theirs: Record<string, Fields> = {
    "its title": { summary: "Title of theirs" },
    "its times": { start: { date: "2027-01-12" }, end: { date: "2027-01-13" } },
    "whom it is for": { extendedProperties: { private: { forteFamilyFor: "" } } },
  };
  it.each(["change", "add"].flatMap((what) => Object.keys(theirs).map((which) => [what, which])))("cannot be taken back when somebody changed the Event before the app knew: %s, and %s", async (what, which) => {
    const s = await setup({ camp });
    lose(s, what === "add" ? "POST" : "PATCH", "arrives", 100);
    const first = what === "add" ? await add(s, { memberIds: [s.sam] }) : await change(s, "camp", { place: "Place of trip", memberIds: [s.sam] });
    await settle(s, 180);
    expect((await outcome(s, first)).status).toBe("notKnown");
    works(s);
    const [{ externalId, mark }] = await written(s);
    const { extendedProperties, ...rest } = theirs[which];
    s.google.put(externalId, { ...rest, ...(extendedProperties !== undefined && { extendedProperties: { private: { forteFamilyFor: "", forteFamilyChange: mark } } }) });
    const after = atGoogle(s, externalId);
    const { changeId: second } = await s.asPat.mutation(api.calendar.tryAgain, { changeId: first });
    await settle(s, 60);
    expect(await outcome(s, second)).toEqual(SENT);
    expect([(await history(s)).changes[0].mayTakeBack, await refusal(takeBack(s, second))]).toEqual([false, CHANGED_SINCE]);
    await settle(s);
    expect(atGoogle(s, externalId)).toEqual(after);
  });

  it("can be taken back when nobody was there meanwhile: an Event that was added", async () => {
    const s = await setup();
    lose(s, "POST", "arrives", 100);
    const when = { start: { day: TODAY + 3, minutes: 9 * 60 }, end: { day: TODAY + 3, minutes: 10 * 60 }, timeZone: "Europe/Paris" };
    const first = await add(s, { place: "Place of party", notes: "Notes of party", when, memberIds: [s.sam] });
    await settle(s, 180);
    works(s);
    const { changeId: second } = await s.asPat.mutation(api.calendar.tryAgain, { changeId: first });
    await settle(s, 60);
    expect((await history(s)).changes).toMatchObject([{ status: "sent", mayTakeBack: true }]);
    await takeBack(s, second);
    await settle(s);
    expect(s.google.all().map((e) => e.id)).toEqual(["dentist"]);
  });
});

describe("a write that is taken back", () => {
  it("deletes what was added", async () => {
    const s = await setup();
    const changeId = await add(s);
    await settle(s);
    expect((await history(s)).changes).toMatchObject([{ kind: "add", by: "Pat", mayTakeBack: true, isTakenBack: false, now: { title: "Title of party", allDay: true, firstDay: TODAY + 3 } }]);
    const back = await takeBack(s, changeId, s.asAlex);
    await settle(s);
    expect([await outcome(s, back, s.asAlex), s.google.all().map((e) => e.id)]).toEqual([SENT, ["dentist"]]);
    expect((await history(s)).changes).toMatchObject([
      { _id: back, kind: "delete", takesBack: true, by: "Alex", mayTakeBack: false },
      { _id: changeId, kind: "add", takesBack: false, isTakenBack: true, mayTakeBack: false },
    ]);
  });

  it("puts back the fields that were changed, and only those", async () => {
    const s = await setup();
    const { when } = { when: { start: { day: TODAY + 2, minutes: 9 * 60 }, end: { day: TODAY + 2, minutes: 10 * 60 }, timeZone: NY } };
    const changeId = await change(s, "dentist", { title: "Title of hygienist", place: " ", when, memberIds: [s.sam] });
    await settle(s);
    expect((await history(s)).changes).toMatchObject([
      { was: { title: "Title of dentist", place: "Place of dentist", startAt: at(TODAY + 1, 16), who: [] }, now: { title: "Title of hygienist", startAt: at(TODAY + 2, 9), firstDay: TODAY + 2, who: [{ name: "Sam" }] } },
    ]);
    expect((await history(s)).changes[0].now?.place).toBeUndefined();
    s.google.asked.length = 0;
    await takeBack(s, changeId);
    await settle(s);
    expect(Object.keys(JSON.parse(String(sentWith(s, "PATCH")[0].body)) as object).sort()).toEqual(["end", "extendedProperties", "location", "start", "summary"]);
    expect(await rowOf(s, "dentist")).toMatchObject({ title: "Title of dentist", place: "Place of dentist", notes: "Notes of dentist", startAt: at(TODAY + 1, 16), endAt: at(TODAY + 1, 17), startZone: NY, memberIds: [] });
    expect(atGoogle(s, "dentist")).toMatchObject({ colorId: "7", reminders: dentist.reminders });
  });

  it.each(["all", "id"] as const)("brings back what was deleted: Google keeps of it %s", async (deletedKeeps) => {
    const s = await setup({ dentist }, { deletedKeeps });
    const before = await rowOf(s, "dentist");
    const changeId = await remove(s, "dentist");
    await settle(s);
    const [told] = (await history(s)).changes;
    expect([told.kind, told.mayTakeBack, told.was?.title, told.now]).toEqual(["delete", true, "Title of dentist", undefined]);
    await takeBack(s, changeId);
    await settle(s);
    const { title, place, notes, startAt, endAt } = before!;
    expect(await rowOf(s, "dentist")).toMatchObject({ title, place, notes, startAt, endAt });
    expect((await history(s)).changes).toMatchObject([
      { kind: "restore", takesBack: true, mayTakeBack: false, now: { title: "Title of dentist" } },
      { kind: "delete", isTakenBack: true, mayTakeBack: false },
    ]);
  });

  it("is not once somebody changed the Event since, by Google or by the app", async () => {
    const somebody: Record<string, (s: Setup) => Promise<unknown>> = {
      "Google, and the copy knows": async (s) => {
        s.google.put("dentist", { location: "Place of surgeon" });
        await readNow(s);
      },
      "Google, and it is deleted": async (s) => {
        s.google.remove("dentist");
        await readNow(s);
      },
      "the app": async (s) => {
        await change(s, "dentist", { notes: "Notes of surgeon" }, s.asAlex);
        await settle(s);
      },
    };
    for (const [name, act] of Object.entries(somebody)) {
      const s = await setup();
      const changeId = await change(s, "dentist", { title: "Title of hygienist" });
      await settle(s);
      await act(s);
      const count = (await written(s)).length;
      expect([name, await refusal(takeBack(s, changeId)), (await history(s)).changes.at(-1)?.mayTakeBack]).toEqual([name, CHANGED_SINCE, false]);
      await settle(s);
      expect([name, (await written(s)).length]).toEqual([name, count]);
    }
  });

  it("changes nothing where the copy does not know yet that somebody was first", async () => {
    const s = await setup();
    const changed = await change(s, "dentist", { title: "Title of hygienist" });
    await settle(s);
    s.google.put("dentist", { location: "Place of surgeon" });
    const back = await takeBack(s, changed);
    await settle(s);
    expect([await outcome(s, back), atGoogle(s, "dentist")]).toMatchObject([{ status: "failed", reason: "changed" }, { summary: "Title of hygienist", location: "Place of surgeon" }]);
    // One that somebody brought back in Google, and changed there.
    const deleted = await remove(s, "dentist");
    await settle(s);
    s.google.put("dentist", { ...dentist, summary: "Title of surgeon" });
    const restored = await takeBack(s, deleted);
    await settle(s);
    expect([await outcome(s, restored), (await rowOf(s, "dentist"))?.title]).toEqual([{ status: "failed", reason: "changed" }, "Title of surgeon"]);
  });

  it("is no deletion that somebody else took back, or did themselves", async () => {
    const s = await setup({ dentist, camp });
    const deleted = await remove(s, "dentist");
    await settle(s);
    s.google.put("dentist", dentist);
    await readNow(s);
    // The app was too late for this one, and then it went all the same.
    const opened = await open(s, "camp");
    s.google.put("camp", { summary: "Title of trip" });
    const failed = (await s.asPat.mutation(api.calendar.remove, { eventId: opened._id, version: opened.edit!.version })).changeId!;
    await settle(s);
    s.google.remove("camp");
    await readNow(s);
    expect((await history(s)).changes.map((c) => [c._id, c.status, c.mayTakeBack])).toEqual([
      [failed, "failed", false],
      [deleted, "sent", false],
    ]);
    expect([await refusal(takeBack(s, failed)), await refusal(takeBack(s, deleted)), (await written(s)).length]).toEqual([CHANGED_SINCE, CHANGED_SINCE, 2]);
  });

  it("goes on its way once, however often somebody taps, and again when it failed", async () => {
    const s = await setup();
    const changeId = await change(s, "dentist", { title: "Title of hygienist" });
    await settle(s);
    s.google.instead = ({ method }) => (method === "PATCH" ? answer(403, "rateLimitExceeded") : undefined);
    await takeBack(s, changeId);
    expect([await refusal(takeBack(s, changeId)), await refusal(takeBack(s, changeId, s.asAlex))]).toEqual([CHANGED_SINCE, CHANGED_SINCE]);
    await settle(s, 60);
    s.google.instead = undefined;
    expect((await history(s)).changes[1]).toMatchObject({ isTakenBack: false, mayTakeBack: true });
    await takeBack(s, changeId, s.asAlex);
    await settle(s);
    expect([atGoogle(s, "dentist")?.summary, await refusal(takeBack(s, changeId))]).toEqual(["Title of dentist", CHANGED_SINCE]);
  });

  it("is one that was done: not one that failed, and not a take-back", async () => {
    const s = await setup();
    s.google.instead = ({ method }) => (method === "PATCH" ? answer(400, "invalid") : undefined);
    const failed = await change(s, "dentist", { title: "Title of hygienist" });
    await settle(s);
    s.google.instead = undefined;
    const done = await change(s, "dentist", { title: "Title of hygienist" });
    await settle(s);
    const back = await takeBack(s, done);
    await settle(s);
    for (const changeId of [failed, back]) expect(await refusal(takeBack(s, changeId))).toBe(CHANGED_SINCE);
    for (const changeId of ["no such id", s.calendarId]) expect(await refusal(takeBack(s, changeId))).toBe(NO_SUCH_CHANGE);
    expect((await history(s)).changes.map((c) => [c._id, c.mayTakeBack])).toEqual([
      [back, false],
      [done, false],
      [failed, false],
    ]);
  });

  it("counts for the limits like every write", async () => {
    const s = await setup();
    const changeId = await change(s, "dentist", { title: "Title of hygienist" });
    await settle(s);
    for (let i = 1; i < MAX_AN_HOUR; i++) await add(s);
    expect(await refusal(takeBack(s, changeId))).toBe(TOO_MANY);
  });

  it("needs the switch, also after a restore, and a day that the copy still has", async () => {
    const s = await setup({ early: { ...dentist, start: { dateTime: "2026-12-02T16:00:00-05:00", timeZone: NY }, end: { dateTime: "2026-12-02T17:00:00-05:00", timeZone: NY } } });
    const changeId = await remove(s, "early");
    await settle(s);
    const { writeJobId } = (await s.t.run(async (ctx) => await ctx.db.get("calendars", s.calendarId)))!;
    await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { writeJobId: "no such job" }));
    expect([await refusal(takeBack(s, changeId)), (await history(s)).changes[0].mayTakeBack]).toEqual([NO_SUCH_CHANGE, false]);
    await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { writeJobId }));
    expect((await history(s)).changes[0].mayTakeBack).toBe(true);
    vi.setSystemTime(Date.now() + 8 * DAY);
    await readNow(s);
    expect([await refusal(takeBack(s, changeId)), (await history(s)).changes[0].mayTakeBack]).toEqual([CHANGED_SINCE, false]);
  });
});

describe("what a Parent reads of the writes", () => {
  it("is of each calendar that they see, the newest first, and nothing of the rest", async () => {
    const s = await setup({ dentist, camp });
    await change(s, "dentist", { title: "Title of hygienist" });
    await remove(s, "camp");
    await settle(s);
    expect((await history(s, s.asAlex)).changes.map((c) => [c.kind, c.by, c.calendar.name, c.status])).toEqual([
      ["delete", "Pat", "Family", "sent"],
      ["change", "Pat", "Family", "sent"],
    ]);
    const [{ _id: hidden }] = await written(s);
    await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { shownTo: [s.pat] }));
    expect([await history(s, s.asAlex), await refusal(takeBack(s, hidden, s.asAlex)), (await history(s)).changes.length]).toEqual([{ changes: [], older: undefined }, NO_SUCH_CHANGE, 2]);
    expect(await refusal(history(s, s.asSam))).toBe("Only a Parent sees what the app changed");
  });

  it("comes a page at a time", async () => {
    const s = await setup();
    await add(s);
    await settle(s);
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.query("eventChanges").first())!;
      for (let i = 0; i < 2 * CHANGES_A_PAGE; i++) await ctx.db.insert("eventChanges", { ...row, mark: `mark-${i}`, externalId: `event-${i}` });
    });
    const seen: string[] = [];
    const sizes: number[] = [];
    let before: number | undefined;
    do {
      const { changes, older } = await history(s, s.asPat, before);
      sizes.push(changes.length);
      seen.push(...changes.map((c) => c._id));
      before = older;
    } while (before !== undefined);
    expect([sizes, new Set(seen).size]).toEqual([[CHANGES_A_PAGE, CHANGES_A_PAGE, 1], 2 * CHANGES_A_PAGE + 1]);
  });

  // What the service calls private is Busy everywhere in the app, and nothing of it is
  // kept.
  it("is nothing of an Event that somebody made private since, but that it was changed", async () => {
    const s = await setup();
    const changeId = await change(s, "dentist", { title: "Title of hygienist" });
    await settle(s);
    s.google.put("dentist", { visibility: "private" });
    const waiting = await change(s, "dentist", { title: "Title of surgeon" });
    await settle(s);
    const { changes } = await history(s);
    expect(changes).toMatchObject([{ status: "failed", reason: "changed" }, { status: "sent" }]);
    for (const c of changes) expect([c.was, c.now, c.mayTakeBack]).toEqual([undefined, undefined, false]);
    expect(JSON.stringify([changes, await written(s)])).not.toMatch(/Title|Place|Notes/);
    expect([await refusal(takeBack(s, changeId)), await refusal(takeBack(s, waiting))]).toEqual([CHANGED_SINCE, CHANGED_SINCE]);
    // Nor of one whose answer never came: another try would write it again.
    await s.t.run(async (ctx) => await ctx.db.patch("eventChanges", (await ctx.db.query("eventChanges").first())!._id, { status: "notKnown" }));
    expect([await refusal(s.asPat.mutation(api.calendar.tryAgain, { changeId })), (await history(s)).changes.map((c) => [c.status, c.mayTryAgain])]).toEqual([
      CHANGED_SINCE,
      [
        ["failed", false],
        ["notKnown", false],
      ],
    ]);
  });

  // The read makes each Event of such a calendar Busy, but one that was deleted is in no
  // read.
  it("is nothing of an Event once the service shows the app only the times of its calendar", async () => {
    const s = await setup({ dentist, camp });
    await remove(s, "dentist");
    await change(s, "camp", { title: "Title of trip" });
    await settle(s);
    s.google.settings.role = "freeBusyReader";
    await readNow(s);
    await settle(s, 60);
    const { changes } = await history(s);
    expect(changes.map((c) => [c.kind, c.was, c.now, c.mayTakeBack])).toEqual([
      ["change", undefined, undefined, false],
      ["delete", undefined, undefined, false],
    ]);
  });

  it("is not sent when the Event became private while it waited", async () => {
    const s = await setup();
    const changeId = await change(s, "dentist", { title: "Title of hygienist" });
    await s.t.run(async (ctx) => await ctx.db.patch("eventChanges", (await ctx.db.query("eventChanges").first())!._id, { before: undefined, fields: undefined }));
    await settle(s);
    expect([await outcome(s, changeId), sentWith(s, "PATCH")]).toEqual([{ status: "failed", reason: "changed" }, []]);
  });

  it(`is gone after ${KEPT_FOR_DAYS} days`, async () => {
    const s = await setup();
    await remove(s, "dentist");
    await settle(s);
    vi.setSystemTime(Date.now() + (KEPT_FOR_DAYS + 1) * DAY);
    await s.t.mutation(internal.calendarWrites.forgetOld, {});
    expect((await history(s)).changes).toEqual([]);
  });

  it("is, after a restore, the rows of the Backup: none goes out again, and the switch is off", async () => {
    const s = await setup();
    const changeId = await change(s, "dentist", { title: "Title of hygienist" });
    // As a Backup of this moment has it: no job is in one.
    await s.t.run(async (ctx) => {
      await ctx.db.patch("eventChanges", (await ctx.db.query("eventChanges").first())!._id, { jobId: "no such job" });
      await ctx.db.patch("calendars", s.calendarId, { writeJobId: "no such job" });
    });
    await settle(s);
    expect([await outcome(s, changeId), sentWith(s, "PATCH"), await refusal(s.asPat.mutation(api.calendar.tryAgain, { changeId }))]).toEqual([{ status: "notKnown", reason: undefined }, [], NO_SUCH_CALENDAR]);
    expect((await history(s)).changes).toMatchObject([{ status: "notKnown", mayTakeBack: false, mayTryAgain: false }]);
  });
});

describe("the times of an Event that is changed", () => {
  const dance = (start: string, end: string, over: Fields = {}): Fields => ({ summary: "Title of dance", start: { dateTime: start, timeZone: NY }, end: { dateTime: end, timeZone: NY }, ...over });
  const wall = (day: number, from: number, to: number) => ({ start: { day, minutes: from * 60 }, end: { day, minutes: to * 60 }, timeZone: NY });

  // 2027: the clocks go forward on March 14 and back on November 7.
  it.each([
    ["forward", dance("2027-03-13T10:00:00-05:00", "2027-03-13T11:00:00-05:00"), dayOn(3, 14), Date.UTC(2027, 2, 14, 14)],
    ["back", dance("2027-11-06T10:00:00-04:00", "2027-11-06T11:00:00-04:00"), dayOn(11, 7), Date.UTC(2027, 10, 7, 15)],
  ])("are those of the clocks there when it moves to the day that they go %s, and those before when it is taken back", async (_, event, day, startAt) => {
    const s = await setup({ dance: event });
    const before = await rowOf(s, "dance");
    const changeId = await change(s, "dance", { when: wall(day, 10, 11) });
    await settle(s);
    expect(await rowOf(s, "dance")).toMatchObject({ firstDay: day, lastDay: day, startAt, endAt: startAt + 60 * MINUTE });
    await takeBack(s, changeId);
    await settle(s);
    expect(await rowOf(s, "dance")).toMatchObject({ firstDay: day - 1, startAt: before!.startAt, endAt: before!.endAt });
  });

  it("are refused in the hour that the clocks skip", async () => {
    const s = await setup({ dance: dance("2027-03-13T10:00:00-05:00", "2027-03-13T11:00:00-05:00") });
    expect(await refusal(change(s, "dance", { when: wall(dayOn(3, 14), 2, 4) }))).toMatch(/^The clocks go forward over that time/);
  });

  // The clock on the wall does not say which of the two it is.
  it("stay the second 1:30 when only the title, or only the end, is changed in the hour that comes twice", async () => {
    const second = Date.UTC(2027, 10, 7, 6, 30);
    const s = await setup({ dance: dance("2027-11-07T01:30:00-05:00", "2027-11-07T03:00:00-05:00") });
    expect((await rowOf(s, "dance"))?.startAt).toBe(second);
    const day = dayOn(11, 7);
    await change(s, "dance", { title: "Title of ball", when: { start: { day, minutes: 90 }, end: { day, minutes: 3 * 60 }, timeZone: NY } });
    await settle(s);
    expect(await rowOf(s, "dance")).toMatchObject({ title: "Title of ball", startAt: second });
    await change(s, "dance", { when: { start: { day, minutes: 90 }, end: { day, minutes: 4 * 60 }, timeZone: NY } });
    await settle(s);
    expect(await rowOf(s, "dance")).toMatchObject({ startAt: second, endAt: Date.UTC(2027, 10, 7, 9) });
  });

  it("are days for one that lasts all day, and can become hours and days again", async () => {
    const s = await setup({ camp });
    expect(await rowOf(s, "camp")).toMatchObject({ allDay: true, firstDay: TODAY + 4, lastDay: TODAY + 5 });
    const longer = await change(s, "camp", { when: { firstDay: TODAY + 4, lastDay: TODAY + 6 } });
    await settle(s);
    // Google's end is the day after the last.
    expect([atGoogle(s, "camp"), await rowOf(s, "camp")]).toMatchObject([{ start: { date: "2027-01-08" }, end: { date: "2027-01-11" } }, { firstDay: TODAY + 4, lastDay: TODAY + 6 }]);
    await takeBack(s, longer);
    await settle(s);
    expect(await rowOf(s, "camp")).toMatchObject({ firstDay: TODAY + 4, lastDay: TODAY + 5 });
    const hours = await change(s, "camp", { when: wall(TODAY + 4, 9, 12) });
    await settle(s);
    expect(await rowOf(s, "camp")).toMatchObject({ allDay: false, startAt: at(TODAY + 4, 9), endAt: at(TODAY + 4, 12) });
    await takeBack(s, hours);
    await settle(s);
    expect([atGoogle(s, "camp"), await rowOf(s, "camp")]).toMatchObject([{ start: { date: "2027-01-08" }, end: { date: "2027-01-10" } }, { allDay: true, firstDay: TODAY + 4, lastDay: TODAY + 5 }]);
    expect((await rowOf(s, "camp"))?.startAt).toBeUndefined();
  });

  it("can take it to the last day that the copy has, and no further", async () => {
    const s = await setup();
    const { readTo } = (await s.t.run(async (ctx) => await ctx.db.get("calendars", s.calendarId)))!;
    expect(await refusal(change(s, "dentist", { when: wall(readTo! + 1, 9, 10) }))).toMatch(/^That day is too far away/);
    // Over midnight, into the day after the last.
    expect(await refusal(change(s, "dentist", { when: { start: { day: readTo!, minutes: 23 * 60 }, end: { day: readTo! + 1, minutes: 60 }, timeZone: NY } }))).toMatch(/^That day is too far away/);
    const changeId = await change(s, "dentist", { when: wall(readTo!, 9, 10) });
    await settle(s);
    expect([await outcome(s, changeId), (await rowOf(s, "dentist"))?.firstDay]).toEqual([SENT, readTo]);
    await takeBack(s, changeId);
    await settle(s);
    expect((await rowOf(s, "dentist"))?.firstDay).toBe(TODAY + 1);
  });
});

describe("what the Activity says of it", () => {
  it("is who did what and for whom, and no word of the Event", async () => {
    const s = await setup({ dentist, camp });
    const added = await add(s, { memberIds: [s.sam] });
    await settle(s);
    await takeBack(s, added);
    await settle(s);
    const changed = await change(s, "dentist", { title: "Title of hygienist", memberIds: [s.sam] });
    await settle(s);
    await takeBack(s, changed, s.asAlex);
    const deleted = await remove(s, "camp");
    await settle(s);
    await takeBack(s, deleted);
    await settle(s);
    expect(await activity(s)).toEqual([
      ["Pat", "Sam", "added an Event for Sam"],
      ["Pat", "Sam", "took back an Event that the app had added for Sam"],
      ["Pat", "Sam", "changed an Event for Sam"],
      ["Alex", undefined, "took back a change to an Event"],
      ["Pat", undefined, "deleted an Event"],
      ["Pat", undefined, "brought back an Event"],
    ]);
  });

  it("is nothing where a calendar is shown to Members by name", async () => {
    const s = await setup({ dentist, camp });
    await s.t.run(async (ctx) => await ctx.db.patch("calendars", s.calendarId, { shownTo: [s.pat] }));
    await change(s, "dentist", { title: "Title of hygienist" });
    await takeBack(s, await remove(s, "camp")).catch(() => {});
    await settle(s);
    expect([(await written(s)).map((row) => row.status), await activity(s)]).toEqual([["sent", "sent"], []]);
  });
});
