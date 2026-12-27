// The Connector for Google Calendar, alone and with the copy behind it, against a
// made-up Google (test.google.ts). Nothing here reaches a network. All Members,
// calendars and Events are made up.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { internal } from "../../_generated/api";
import { addCalendar } from "../../lib/calendarCopy";
import { guestMark } from "../../lib/guestMark";
import { familyWithParentAndChild, newTest } from "../../test.setup";
import { ALL_CONNECTORS, CALENDAR_CONNECTORS, enabledCalendarConnectors, MIN_EVERY_MINUTES } from "../index";
import { CalendarRefusal, type CalendarPage, type ReadFrom } from "../types";
import { googleCalendar } from ".";
import { answer, errorBody, MadeUpGoogle, moment, type Fields, type Role, type Settings } from "./test.google";

type T = ReturnType<typeof newTest>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NY = "America/New_York";
const ID = "secret-address@group.calendar.example.com";
const ACCESS_TOKEN = "ya29.made-up-token";
// Monday, January 4, 2027, at 7:00 AM in New York.
const NOW = Date.UTC(2027, 0, 4, 12);
const YEAR: ReadFrom = { startAt: Date.UTC(2027, 0, 1), endAt: Date.UTC(2028, 0, 1) };
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;

// What may be in no log, no error and no fault that is kept: each made-up Event,
// address, token and message of Google's in this file has one of these words.
const SECRET = /[Ss]ecret|ya29|Title|Place|Notes|example\.com|googleapis/;

let google: MadeUpGoogle;
const setUpGoogle = (over: Partial<Settings> = {}) => (google = new MadeUpGoogle({ id: ID, timeZone: NY, ...over }));

let log: MockInstance[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  setUpGoogle();
  log = (["error", "warn", "log", "info", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});
// Whatever a test did: a read sent nothing but a GET without a body, for the Events
// of this calendar and to Google alone, and no log says a word of it. A new Event is
// in adding.test.ts.
afterEach(() => {
  for (const { method, url, body, headers, redirect } of google.asked) {
    expect([method, url.origin, decodeURIComponent(url.pathname), body, redirect]).toEqual(["GET", "https://www.googleapis.com", `/calendar/v3/calendars/${google.settings.id}/events`, undefined, "manual"]);
    expect([...headers.keys()].sort()).toEqual(["accept", "authorization"]);
  }
  expect(JSON.stringify(log.flatMap((l) => l.mock.calls))).not.toMatch(SECRET);
  vi.restoreAllMocks();
  delete CALENDAR_CONNECTORS["google-calendar"];
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const connector = googleCalendar(async () => ACCESS_TOKEN);
const read = (from: ReadFrom = YEAR, page?: string, by = connector) => by.read({ externalId: google.settings.id, timeZone: NY }, from, page);

// One page with these Events, exactly as they are written here.
const page = (items: unknown, over: Fields = {}) => ({ kind: "calendar#events", accessRole: "reader", nextSyncToken: "secret-sync", items, ...over });
async function pageOf(items: unknown[], over: Fields = {}, from: ReadFrom = YEAR): Promise<CalendarPage> {
  google.instead = () => answer(200, page(items, over));
  return await read(from);
}

const RAW = {
  id: "e1",
  etag: '"33"',
  status: "confirmed",
  updated: "2026-12-20T10:00:00.123Z",
  htmlLink: "https://www.google.com/calendar/event?eid=e1",
  summary: "Title",
  location: "Place",
  description: "Notes",
  start: { dateTime: "2027-02-02T16:00:00-05:00", timeZone: "America/New_York" },
  end: { dateTime: "2027-02-02T23:30:00+01:00", timeZone: "Europe/Paris" },
  iCalUID: "e1@calendar.example.com",
  organizer: { self: true },
  eventType: "default",
};
const one = async (over: Fields = {}) => {
  const { changes } = await pageOf([{ ...RAW, ...over }]);
  expect(changes).toHaveLength(1);
  return changes[0] as Exclude<(typeof changes)[number], { isGone: true }>;
};

describe("the request", () => {
  it("asks for the window: every Event as its occurrences, and no more fields than are used", async () => {
    google.put("a", { summary: "Title a", start: { dateTime: "2027-02-02T16:00:00-05:00" }, end: { dateTime: "2027-02-02T17:00:00-05:00" } });
    await read({ startAt: Date.UTC(2026, 10, 30, 5), endAt: Date.UTC(2028, 1, 9, 5) });
    const [{ url, headers }] = google.asked;
    const { fields, ...query } = Object.fromEntries(url.searchParams);
    expect(query).toEqual({ singleEvents: "true", maxResults: "100", timeMin: "2026-11-30T05:00:00.000Z", timeMax: "2028-02-09T05:00:00.000Z" });
    expect(headers.get("Authorization")).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(headers.get("Accept")).toBe("application/json");
    // Not whose Event it is, who made it, where to call in, or what is attached.
    expect(fields).toMatch(/^kind,accessRole,nextPageToken,nextSyncToken,items\(.*\)$/);
    // Of the properties that apps put on an Event, only those of this app.
    expect(fields).not.toMatch(/creator|displayName|conference|hangout|attachments|extendedProperties(?!\/private)|reminders|color/i);
  });

  it("asks for each next page with the same query, and for changes with the token in place of the window", async () => {
    setUpGoogle({ pages: [1] });
    for (const id of ["a", "b"]) google.put(id, { start: { date: "2027-02-02" }, end: { date: "2027-02-03" } });
    const first = await read();
    const second = await read(YEAR, first.nextPage);
    const since = await read({ token: second.token! });
    expect([first.token, second.nextPage, since.nextPage]).toEqual([undefined, undefined, undefined]);
    const [one, two, three] = google.asked.map(({ url }) => Object.fromEntries(url.searchParams));
    expect(two).toEqual({ ...one, pageToken: first.nextPage });
    const { timeMin: _, timeMax: __, ...kept } = one;
    expect(three).toEqual({ ...kept, syncToken: second.token });
  });

  it("asks for no other address, whatever the calendar's is", async () => {
    for (const id of ["team/../../x?y=z#part@group.calendar.example.com", "@"]) {
      setUpGoogle({ id });
      google.put("a", { start: { date: "2027-02-02" }, end: { date: "2027-02-03" } });
      expect((await read()).changes).toHaveLength(1);
      expect(google.asked[0].url.pathname).toBe(`/calendar/v3/calendars/${encodeURIComponent(id)}/events`);
    }
  });

  // Google reads "primary" as the calendar of whoever signed in.
  it("asks for nothing when the calendar's id is no address", async () => {
    for (const id of ["primary", "", ".", ".."]) {
      setUpGoogle({ id });
      await expect(read()).rejects.toMatchObject({ kind: "notShared" });
      expect(google.asked).toEqual([]);
    }
  });
});

describe("an Event of Google's", () => {
  it("is ours, with the marks of its guests' addresses in place of them", async () => {
    const { changes, right, token } = await pageOf([
      {
        ...RAW,
        recurringEventId: "s1",
        originalStartTime: { dateTime: "2027-02-01T16:00:00-05:00", timeZone: "America/New_York" },
        attendees: [
          { email: "Secret-Guest@example.com", responseStatus: "accepted" },
          { email: "secret-other@example.com", responseStatus: "needsAction" },
          { email: "secret-no@example.com", responseStatus: "declined" },
          { email: "secret-room@example.com", resource: true },
          { responseStatus: "accepted" },
          null,
        ],
      },
    ]);
    expect([right, token]).toEqual(["read", "secret-sync"]);
    expect(changes).toEqual([
      {
        id: "e1",
        version: '"33"',
        updatedAt: Date.UTC(2026, 11, 20, 10, 0, 0, 123),
        uid: "e1@calendar.example.com",
        seriesId: "s1",
        originalStart: "2027-02-01T21:00:00.000Z",
        when: { startAt: Date.UTC(2027, 1, 2, 21), endAt: Date.UTC(2027, 1, 2, 22, 30), startZone: "America/New_York", endZone: "Europe/Paris" },
        isPrivate: false,
        title: "Title",
        place: "Place",
        notes: "Notes",
        link: "https://www.google.com/calendar/event?eid=e1",
        guests: [await guestMark("secret-guest@example.com"), await guestMark("secret-other@example.com")],
        traits: { isInvitation: false, hasGuests: true, isMadeByService: false, isLocked: false },
      },
    ]);
    expect(JSON.stringify(changes)).not.toMatch(/secret-/i);
  });

  it("that lasts all day ends on the day before Google's end", async () => {
    const when = async (start: string, end: string) => (await one({ start: { date: start }, end: { date: end } })).when;
    expect(await when("2027-02-02", "2027-02-03")).toEqual({ firstDay: day("2027-02-02"), lastDay: day("2027-02-02") });
    expect(await when("2027-02-26", "2027-03-02")).toEqual({ firstDay: day("2027-02-26"), lastDay: day("2027-03-01") });
    expect(await when("2028-02-28", "2028-03-01")).toEqual({ firstDay: day("2028-02-28"), lastDay: day("2028-02-29") });
    // An end that is no later than the start: its first day alone.
    for (const end of ["2027-02-02", "2027-01-01"]) expect(await when("2027-02-02", end)).toEqual({ firstDay: day("2027-02-02"), lastDay: day("2027-02-02") });
    // The occurrence of a series says when it was to be in the same form.
    expect((await one({ start: { date: "2027-02-02" }, end: { date: "2027-02-03" }, originalStartTime: { date: "2027-02-01" } })).originalStart).toBe("2027-02-01");
  });

  // The app finds the same occurrence on two calendars by it.
  it("says when an occurrence was to start in UTC, or by its day, on a calendar in any time zone and wherever it moved", async () => {
    const originalStart = async (originalStartTime: Fields, timeZone: string, when: Fields) => {
      google.instead = () => answer(200, page([{ ...RAW, recurringEventId: "s1", originalStartTime, ...when }]));
      const { changes } = await connector.read({ externalId: ID, timeZone }, YEAR, undefined);
      return (changes[0] as { originalStart?: string }).originalStart;
    };
    const moved = [{}, { start: { date: "2027-02-05" }, end: { date: "2027-02-06" } }, { start: { dateTime: "2027-02-04T09:00:00+09:00" }, end: { dateTime: "2027-02-04T10:00:00+09:00" } }];
    for (const when of moved) {
      // 11:00 PM in New York is the next day in Paris, in UTC and in Tokyo.
      const written: [Fields, string][] = [
        [{ dateTime: "2027-02-01T23:00:00-05:00", timeZone: NY }, NY],
        [{ dateTime: "2027-02-02T05:00:00+01:00", timeZone: NY }, "Europe/Paris"],
        [{ dateTime: "2027-02-02T13:00:00.000+09:00" }, "Asia/Tokyo"],
        [{ dateTime: "2027-02-02T04:00:00Z" }, "UTC"],
        [{ dateTime: "2027-02-01T23:00:00" }, NY],
        [{ dateTime: "2027-02-01T23:00:00", timeZone: NY }, "Asia/Tokyo"],
      ];
      for (const [time, timeZone] of written) expect([time, await originalStart(time, timeZone, when)]).toEqual([time, "2027-02-02T04:00:00.000Z"]);
      for (const timeZone of [NY, "Asia/Tokyo", "Pacific/Kiritimati", "Pacific/Pago_Pago"]) expect([timeZone, await originalStart({ date: "2027-02-01" }, timeZone, when)]).toEqual([timeZone, "2027-02-01"]);
    }
  });

  it("is at the moment that its offset says, or its zone, or else the calendar's zone", async () => {
    const startAt = async (start: Fields, end: Fields = { dateTime: "2027-12-31T00:00:00Z" }) => ((await one({ start, end })).when as { startAt: number }).startAt;
    const FOUR_PM = Date.UTC(2027, 1, 2, 21);
    for (const dateTime of ["2027-02-02T16:00:00-05:00", "2027-02-02T21:00:00Z", "2027-02-02T21:00:00.000z", "2027-02-02T16:00:00-0500", "2027-02-03T02:30:00+05:30", "2027-02-02T16:00:00"]) {
      expect([dateTime, await startAt({ dateTime })]).toEqual([dateTime, FOUR_PM]);
    }
    // The offset counts when the zone says something else, or is none.
    for (const timeZone of ["Europe/Paris", "Mars/Olympus", "", 7, null]) expect(await startAt({ dateTime: "2027-02-02T16:00:00-05:00", timeZone })).toBe(FOUR_PM);
    expect(await startAt({ dateTime: "2027-02-02T22:00:00", timeZone: "Europe/Paris" })).toBe(FOUR_PM);
    // In summer, and with parts of a second.
    expect(await startAt({ dateTime: "2027-07-02T16:00:00.25" })).toBe(Date.UTC(2027, 6, 2, 20, 0, 0, 250));
    // One that ends before it starts has no length.
    expect((await one({ end: { dateTime: "2027-02-02T15:00:00-05:00" } })).when).toMatchObject({ startAt: FOUR_PM, endAt: FOUR_PM });
  });

  it("is private unless Google says in a word that it is not", async () => {
    for (const visibility of [undefined, "default", "public"]) expect([visibility, (await one({ visibility })).isPrivate]).toEqual([visibility, false]);
    for (const visibility of ["private", "confidential", "secret", "", null, 7]) expect([visibility, (await one({ visibility })).isPrivate]).toEqual([visibility, true]);
  });

  it("is a plain one only when all of it says so", async () => {
    const traits = async (over: Fields) => Object.entries((await one(over)).traits).flatMap(([trait, is]) => (is ? [trait] : []));
    expect(await traits({})).toEqual([]);
    expect(await traits({ locked: false, attendees: [], attendeesOmitted: false })).toEqual([]);
    for (const organizer of [undefined, null, {}, { self: false }, { self: "true" }]) expect(await traits({ organizer })).toEqual(["isInvitation"]);
    for (const over of [{ attendees: [{ email: "secret@example.com" }] }, { attendeesOmitted: true }, { attendees: "secret" }]) expect(await traits(over)).toEqual(["hasGuests"]);
    for (const eventType of [undefined, "birthday", "fromGmail", "focusTime", "outOfOffice", "new"]) expect(await traits({ eventType })).toEqual(["isMadeByService"]);
    for (const locked of [true, null, "false"]) expect(await traits({ locked })).toEqual(["isLocked"]);
  });

  it("has a link only to its page at Google Calendar", async () => {
    const links = ["https://www.google.com/calendar/event?eid=x", "https://calendar.google.com/calendar/event?eid=x&ctz=America/New_York"];
    for (const htmlLink of links) expect((await one({ htmlLink })).link).toBe(htmlLink);
    for (const htmlLink of ["https://calendar.example.com/event", "http://www.google.com/calendar/event", "https://www.google.com/url?q=https://example.com", "https://www.google.com.example.com/calendar/", "https://www.google.com@example.com/calendar/", "https://calendar.google.com.example.com/", "https://sites.google.com/calendar/", "https://www.google.com/calendar/../url?q=x", "https:\\\\example.com/calendar", "javascript:alert(1)", "secret"]) {
      expect([htmlLink, (await one({ htmlLink })).link]).toEqual([htmlLink, undefined]);
    }
  });

  it("goes without the parts that have a wrong form, and stays", async () => {
    const wrong = [7, null, {}, ["secret"], true];
    for (const x of wrong) {
      const got = await one({ etag: x, updated: x, htmlLink: x, summary: x, location: x, description: x, iCalUID: x, recurringEventId: x, originalStartTime: x, colorId: x, attendees: x });
      expect([x, JSON.parse(JSON.stringify(got))]).toEqual([
        x,
        { id: "e1", version: "", when: expect.anything(), isPrivate: false, guests: [], traits: { isInvitation: false, hasGuests: true, isMadeByService: false, isLocked: false } },
      ]);
    }
    for (const updated of ["yesterday", "2027-13-01T00:00:00Z", "2027-02-30T00:00:00Z", ""]) expect((await one({ updated })).updatedAt).toBeUndefined();
  });

  it("is gone when it is cancelled, whatever else is left of it", async () => {
    const { changes } = await pageOf(
      [{ id: "a", status: "cancelled" }, { ...RAW, id: "b", status: "cancelled" }, { id: "c", status: "cancelled", recurringEventId: "s1", originalStartTime: { date: "secret" } }],
      {},
      { token: "secret-sync" },
    );
    expect(changes).toEqual([{ id: "a", isGone: true }, { id: "b", isGone: true, updatedAt: Date.UTC(2026, 11, 20, 10, 0, 0, 123) }, { id: "c", isGone: true }]);
  });

  // Where somebody works that day: Google shows it beside the days, as no Event.
  it("is left out when it only says where somebody works", async () => {
    expect((await pageOf([{ ...RAW, eventType: "workingLocation" }, { ...RAW, id: "e2" }])).changes.map(({ id }) => id)).toEqual(["e2"]);
  });
});

describe("what the app may see", () => {
  it("is what Google says of the calendar", async () => {
    const rights = { freeBusyReader: "busy", reader: "read", writerWithoutPrivateAccess: "write", writer: "write", owner: "write", somethingNew: "busy", "": "busy" };
    for (const [accessRole, right] of Object.entries(rights)) expect([accessRole, (await pageOf([RAW], { accessRole })).right]).toEqual([accessRole, right]);
    await expect(pageOf([RAW], { accessRole: "none" })).rejects.toMatchObject({ kind: "notShared" });
  });
});

// --- What goes wrong. Each with what a read of everything makes of it, and, where
// that is another thing, a read of changes.

type Fault = "fault" | "tokenEnded" | "notShared" | "signInRefused" | "unavailable";
const secretError = (code: number, reason: string) => answer(code, errorBody(code, reason, "secret message about Title at secret-address@group.calendar.example.com"));
const reasonInDetails = (code: number, status: string, reason?: string) =>
  answer(code, { error: { code, status, message: "secret message", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason, metadata: { consumer: "projects/secret" } }] } });
const secretPage = (over: Fields = {}, item: Fields = {}) => answer(200, page([{ ...RAW, attendees: [{ email: "secret-guest@example.com" }], ...item }], over));
const PAGE_TEXT = JSON.stringify(page([RAW]));
const streamOf = (pull: (control: ReadableStreamDefaultController<Uint8Array>) => void | Promise<void>) => new Response(new ReadableStream({ pull }), { status: 200 });

const FAULTS: Record<string, [() => Response | Promise<Response>, Fault, ofChanges?: Fault]> = {
  // 401 and 403, by their reasons.
  "a sign-in that is refused": [() => secretError(401, "authError"), "signInRefused"],
  "a sign-in that is refused by a page of another kind": [() => answer(401, "<html>secret</html>"), "signInRefused"],
  ...Object.fromEntries(["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "dailyLimitExceeded"].map((r) => [`403 ${r}`, [() => secretError(403, r), "unavailable"]])),
  ...Object.fromEntries(["accessNotConfigured", "accountDisabled", "accountDeleted", "insufficientAudience"].map((r) => [`403 ${r}`, [() => secretError(403, r), "signInRefused"]])),
  ...Object.fromEntries(["forbidden", "insufficientPermissions", "secretNewReason"].map((r) => [`403 ${r}`, [() => secretError(403, r), "notShared"]])),
  "403 with a rate limit in its details": [() => reasonInDetails(403, "PERMISSION_DENIED", "RATE_LIMIT_EXCEEDED"), "unavailable"],
  "403 with a switched-off service in its details": [() => reasonInDetails(403, "PERMISSION_DENIED", "SERVICE_DISABLED"), "signInRefused"],
  "403 with no reason": [() => reasonInDetails(403, "PERMISSION_DENIED"), "notShared"],
  "403 that is not Google's": [() => answer(403, "<html>secret firewall</html>"), "fault"],
  // The others.
  "400": [() => secretError(400, "badRequest"), "fault", "tokenEnded"],
  "404": [() => secretError(404, "notFound"), "notShared"],
  "404 that is not Google's": [() => answer(404, "<html>secret</html>"), "fault"],
  "410": [() => secretError(410, "fullSyncRequired"), "fault", "tokenEnded"],
  "410 of a calendar that is deleted": [() => secretError(410, "deleted"), "notShared", "tokenEnded"],
  "418": [() => secretError(418, "secret"), "fault"],
  "408": [() => secretError(408, "secret"), "unavailable"],
  "429": [() => secretError(429, "rateLimitExceeded"), "unavailable"],
  "500": [() => secretError(500, "backendError"), "unavailable"],
  "503 that is not JSON": [() => answer(503, "secret Title"), "unavailable"],
  // No answer, or half of one.
  "a connection that breaks": [() => Promise.reject(new TypeError("secret")), "unavailable"],
  "an answer that breaks off": [
    () => {
      let sent = false;
      return streamOf((control) => {
        if (sent) return control.error(new TypeError("secret connection"));
        sent = true;
        control.enqueue(new TextEncoder().encode(PAGE_TEXT));
      });
    },
    "unavailable",
  ],
  "an answer that is cut in the middle": [() => answer(200, PAGE_TEXT.slice(0, -40)), "fault"],
  // No page of Events.
  "a redirect": [() => new Response(null, { status: 302, headers: { Location: "https://secret.example.com/" } }), "fault"],
  "204": [() => new Response(null, { status: 204 }), "fault"],
  "206": [() => answer(206, PAGE_TEXT), "fault"],
  "a page of HTML": [() => answer(200, "<html>secret Title</html>"), "fault"],
  "nothing at all": [() => answer(200, ""), "fault"],
  // The error of JSON.parse would quote it.
  "a line of text": [() => answer(200, "secret"), "fault"],
  // One letter of the title is no UTF-8. All else is right.
  "bytes that are no text": [() => new Response(new TextEncoder().encode(PAGE_TEXT).map((byte, n) => (n === PAGE_TEXT.indexOf("Title") ? 0xff : byte)), { status: 200 }), "fault"],
  ...Object.fromEntries([null, [], "secret", 7, {}, { items: [] }].map((x) => [`JSON of another form: ${JSON.stringify(x)}`, [() => answer(200, JSON.stringify(x)), "fault"]])),
  "a page of another kind": [() => secretPage({ kind: "calendar#calendarList" }), "fault"],
  "an error with 200": [() => answer(200, errorBody(200, "secret", "secret")), "fault"],
  "Events that are no list": [() => secretPage({ items: { secret: RAW } }), "fault"],
  "no role": [() => secretPage({ accessRole: undefined }), "fault"],
  "a role that is no text": [() => secretPage({ accessRole: ["reader"] }), "fault"],
  "no token and no next page": [() => secretPage({ nextSyncToken: undefined }), "fault"],
  "a token that is no text": [() => secretPage({ nextSyncToken: 7 }), "fault"],
  "an empty token": [() => secretPage({ nextSyncToken: "" }), "fault"],
  "a next page that is no text": [() => secretPage({ nextPageToken: { secret: 1 } }), "fault"],
  // An Event that cannot be read is no reason to go on as if it were not there.
  ...Object.fromEntries([null, "secret", 7, [], {}, { ...RAW, id: "" }, { ...RAW, id: 7 }].map((x, i) => [`an Event of another form, ${i}`, [() => answer(200, page([RAW, x])), "fault"]])),
  ...Object.fromEntries(
    (
      [
        { start: undefined },
        { end: undefined },
        { start: "2027-02-02" },
        { start: {} },
        { start: { date: "2027-02-02" } },
        { start: { date: "2027-02-30" }, end: { date: "2027-03-02" } },
        { start: { date: "2027-2-3" }, end: { date: "2027-03-02" } },
        { start: { date: 20270202 }, end: { date: "2027-03-02" } },
        { start: { date: "2027-02-02", dateTime: "2027-02-02T16:00:00Z" } },
        { start: { date: "2027-02-02", dateTime: "2027-02-02T16:00:00Z" }, end: { date: "2027-02-03" } },
        { start: { dateTime: "secret" } },
        { start: { dateTime: "2027-02-02" } },
        { start: { dateTime: "2027-02-30T16:00:00Z" } },
        { start: { dateTime: "2027-02-02T24:30:00Z" } },
        { start: { dateTime: "2027-02-02T16:00:00+99:00" } },
        { start: { dateTime: "2027-02-02T16:00:00", timeZone: "Secret/Olympus" } },
        { start: { dateTime: 1801602000000 } },
      ] as Fields[]
    ).map((x, i) => [`a time that cannot be read, ${i}`, [() => secretPage({}, x), "fault"]]),
  ),
  // singleEvents gives none. Its occurrences are not told, so no change is known.
  "a series as a whole": [() => secretPage({}, { recurrence: ["RRULE:FREQ=DAILY"] }), "fault", "tokenEnded"],
};

// The error that some work ends with, and after how long: the made-up clock moves on
// until it does.
async function endOf(work: Promise<unknown>): Promise<{ err: Error; took: number }> {
  const began = Date.now();
  let end: { err: unknown; took: number } | undefined;
  const ends = (err?: unknown) => void (end = { err, took: Date.now() - began });
  work.then(() => ends(), ends);
  for (let n = 0; !end && n < 300; n++) await vi.advanceTimersByTimeAsync(1000);
  expect(end?.err).toBeInstanceOf(Error);
  return end as { err: Error; took: number };
}
const failureOf = async (work: Promise<unknown>) => (await endOf(work)).err;
// All that an error can carry to a log, and to a report of it.
const allOf = (err: Error) => [err.name, err.message, err.stack?.split("\n    at ")[0], err.cause, ...Object.entries(err)].map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n");

describe("an answer that is no page", () => {
  it.each(Object.entries(FAULTS))("%s", async (_, [give, whole, ofChanges = whole]) => {
    for (const [from, expected] of [[YEAR, whole], [{ token: "secret-sync" }, ofChanges]] as const) {
      google.instead = give;
      const err = await failureOf(read(from));
      expect(err instanceof CalendarRefusal ? err.kind : "fault").toBe(expected);
      expect(allOf(err)).not.toMatch(SECRET);
      expect(err.cause).toBeUndefined();
    }
  });

  it("says how long Google asks to be left alone, in seconds or until a time", async () => {
    const waits: [string | undefined, number | undefined][] = [["120", 120_000], ["Mon, 04 Jan 2027 12:05:00 GMT", 5 * MINUTE], ["Mon, 04 Jan 2027 11:00:00 GMT", 0], ["soon", undefined], ["-5", undefined], ["", undefined], [undefined, undefined]];
    for (const [after, waitMs] of waits) {
      for (const [status, reason] of [[429, "rateLimitExceeded"], [403, "rateLimitExceeded"], [503, "backendError"]] as const) {
        google.instead = () => answer(status, errorBody(status, reason, "secret"), after === undefined ? {} : { "Retry-After": after });
        vi.setSystemTime(NOW);
        const err = await failureOf(read());
        expect([after, status, (err as CalendarRefusal).kind, (err as CalendarRefusal).waitMs]).toEqual([after, status, "unavailable", waitMs]);
      }
    }
  });
});

// The family is told of a read that fails, and the next one is half an hour later.
describe("a moment's trouble at Google", () => {
  const passing: [string, () => Response | Promise<Response>][] = ["500", "503 that is not JSON", "429", "403 rateLimitExceeded", "a connection that breaks", "an answer that breaks off"].map((name) => [name, FAULTS[name][0]]);

  it.each(passing)("is waited out, twice at most: %s", async (_, give) => {
    google.put("a", { summary: "Title a", start: { date: "2027-02-02" }, end: { date: "2027-02-03" } });
    for (const troubles of [1, 2, 3]) {
      google.asked.length = 0;
      google.instead = () => (google.asked.length <= troubles ? give() : undefined);
      const began = Date.now();
      const work = read();
      if (troubles === 3) expect(await endOf(work)).toMatchObject({ err: { kind: "unavailable" }, took: 5000 });
      else {
        await vi.advanceTimersByTimeAsync(5000);
        expect((await work).changes).toHaveLength(1);
      }
      // Each time the same request.
      expect(new Set(google.asked.map(({ url }) => url.href)).size).toBe(1);
      expect([google.asked.length, Date.now() - began]).toEqual([Math.min(troubles + 1, 3), expect.any(Number)]);
    }
  });

  it("is left alone for as long as Google asks, when that is soon, and not asked again when it is not", async () => {
    for (const [after, took, times] of [["0", 5000, 3], ["3", 7000, 3], ["10", 20_000, 3], ["11", 0, 1], ["86400", 0, 1]] as const) {
      google.asked.length = 0;
      google.instead = () => answer(429, "", { "Retry-After": after });
      expect([after, (await endOf(read())).took, google.asked.length]).toEqual([after, took, times]);
    }
  });

  it("and a calendar that is not there are the only things it asks again for", async () => {
    for (const [name, [give, whole]] of Object.entries(FAULTS)) {
      if (whole === "unavailable" || whole === "signInRefused") continue;
      google.asked.length = 0;
      google.instead = give;
      await failureOf(read());
      expect([name, google.asked.length]).toEqual([name, whole === "notShared" ? 3 : 1]);
    }
  });

  // "Suggested action: Use exponential backoff" (guides/errors, 404). Believed at
  // once, one such answer would hide the calendar from the family for a day.
  it("does not hide a calendar that Google finds again", async () => {
    google.put("a", { summary: "Title a", start: { date: "2027-02-02" }, end: { date: "2027-02-03" } });
    for (const name of ["404", "403 forbidden"]) {
      for (const troubles of [1, 2]) {
        google.asked.length = 0;
        google.instead = () => (google.asked.length <= troubles ? FAULTS[name][0]() : undefined);
        const work = read();
        work.catch(() => {});
        await vi.advanceTimersByTimeAsync(5000);
        expect((await work).changes).toHaveLength(1);
      }
    }
  });

  it("is an empty page when Google leaves out the list of Events", async () => {
    google.instead = () => answer(200, page(undefined));
    expect(await read()).toEqual({ changes: [], right: "read", token: "secret-sync" });
  });
});

describe("a time limit", () => {
  const lasts = async (give: () => Response | Promise<Response>, by = connector) => {
    google.instead = give;
    return await endOf(read(YEAR, undefined, by));
  };
  const never = () => new Promise<never>(() => {});
  const drip = () => streamOf((control) => new Promise<void>((resolve) => setTimeout(() => (control.enqueue(new Uint8Array([0x20])), resolve()), 1000)));
  it.each<[string, () => Response | Promise<Response>, typeof connector]>([
    ["is never answered", never, connector],
    ["is answered with nothing more", () => streamOf(never), connector],
    ["is answered a little at a time, without an end", drip, connector],
    ["waits for its token", never, googleCalendar(never)],
  ])("ends a request that %s", async (_, give, by) => {
    const { err, took } = await lasts(give, by);
    // Three times 30 seconds, with 1 and 4 between them.
    expect([(err as CalendarRefusal).kind, took]).toEqual(["unavailable", 95_000]);
    // Each is stopped, not only left.
    expect(google.asked.map(({ signal }) => signal?.aborted)).toEqual(by === connector ? [true, true, true] : []);
  });

  it("has a size with it: an endless answer is not read to its end", async () => {
    let sent = 0;
    const chunk = new Uint8Array(256 * 1024).fill(0x20);
    const endless = () => streamOf((control) => (sent++, control.enqueue(chunk)));
    const { err, took } = await lasts(endless);
    expect([err instanceof CalendarRefusal, allOf(err), took]).toEqual([false, expect.not.stringMatching(SECRET), 0]);
    // Convex goes on to take in an answer that is only left, and holds all of it.
    expect(google.asked[0].signal?.aborted).toBe(true);
    expect(sent * chunk.length).toBeLessThan(9 * 1024 * 1024);
  });

  it("stops the request of an answer that it does not read", async () => {
    for (const status of [401, 418, 503]) {
      google.asked.length = 0;
      google.instead = () => new Response(new ReadableStream({ pull: (control) => control.enqueue(new Uint8Array(1024)) }), { status });
      await failureOf(read());
      expect([status, google.asked.map(({ signal }) => signal?.aborted)]).toEqual([status, google.asked.map(() => true)]);
    }
  });

  it("leaves room for the largest page of Google's", async () => {
    // A hundred Events with 8,192 letters of notes, 4 bytes each.
    const items = Array.from({ length: 100 }, (_, n) => ({ ...RAW, id: `e${n}`, description: "😀".repeat(8192) }));
    expect((await pageOf(items)).changes).toHaveLength(100);
  });
});

describe("the way in, which is given to it", () => {
  it("is asked for a new token once when Google refuses the one it gave", async () => {
    const asked: boolean[] = [];
    google.tokens.clear();
    google.tokens.add("ya29.secret-new");
    const by = googleCalendar(async (isRefused) => (asked.push(isRefused), isRefused ? "ya29.secret-new" : "ya29.secret-old"));
    expect((await read(YEAR, undefined, by)).token).toBeDefined();
    expect(asked).toEqual([false, true]);
    // A new one that is refused too ends it.
    google.tokens.clear();
    await expect(read(YEAR, undefined, by)).rejects.toMatchObject({ kind: "signInRefused" });
    expect([asked, google.asked.length]).toEqual([[false, true, false, true], 4]);
  });

  it("is not asked again and again when it has no other", async () => {
    google.tokens.clear();
    await expect(read()).rejects.toMatchObject({ kind: "signInRefused" });
    expect(google.asked).toHaveLength(1);
  });

  it("may refuse in its own way, and any other error of it goes no further", async () => {
    expect(await failureOf(read(YEAR, undefined, googleCalendar(async () => Promise.reject(new CalendarRefusal("unavailable", 5)))))).toMatchObject({ kind: "unavailable", waitMs: 5 });
    const broken = [async () => Promise.reject(new Error("secret key")), async () => "", async () => 7 as unknown as string, async () => "ya29.secret\r\nX-Other: 1", () => { throw new Error("secret key"); }];
    for (const by of broken) {
      const err = await failureOf(read(YEAR, undefined, googleCalendar(by)));
      expect([err instanceof CalendarRefusal, allOf(err), err.cause]).toEqual([false, expect.not.stringMatching(SECRET), undefined]);
    }
    expect(google.asked).toEqual([]);
  });
});

describe("the Connector", () => {
  it("is in no list of the app's, so no setting turns it on", () => {
    expect([connector.id, connector.area, connector.arrives]).toEqual(["google-calendar", "calendar", { kind: "poll", everyMinutes: 15 }]);
    expect(connector.arrives.everyMinutes).toBeGreaterThanOrEqual(MIN_EVERY_MINUTES);
    expect(connector.isPretend).toBeUndefined();
    expect([...Object.keys(ALL_CONNECTORS), ...Object.keys(CALENDAR_CONNECTORS)]).not.toContain(connector.id);
    expect(enabledCalendarConnectors({ CONNECTORS: "google-calendar", ALLOW_DEMO_SEED: "true" }).map(({ id }) => id)).toEqual(["pretend-calendar"]);
  });

  // Not only what the tests asked: what the source can ask at all.
  it("sends its requests from one place, writes to nobody, and has no word for a guest that it could send", () => {
    const sources = import.meta.glob<string>("./*.ts", { query: "?raw", import: "default", eager: true });
    const own = Object.keys(sources).filter((path) => !/\.test\.ts$|\/test\./.test(path));
    expect(own.sort()).toEqual(["./api.ts", "./index.ts", "./mapping.ts"]);
    expect(own.filter((path) => /\bfetch\b/.test(sources[path]))).toEqual(["./api.ts"]);
    expect(sources["./api.ts"].match(/\bfetch\b/g)).toHaveLength(1);
    // Two places write: one adds, and one changes or deletes.
    expect(sources["./api.ts"].match(/await askToWrite\(/g)).toHaveLength(2);
    expect(own.flatMap((path) => sources[path].match(/\bsendUpdates.*?[,}]/g) ?? [])).toEqual(['sendUpdates: "none",', 'sendUpdates: "none",']);
    for (const path of own) {
      expect([path, /PUT|XMLHttpRequest|WebSocket|sendBeacon|EventSource|"use node"|console\./.exec(sources[path])?.[0]]).toEqual([path, undefined]);
      expect([path, /sendNotifications|supportsAttachments|conferenceData|attendees:|attachments:|reminders:/.exec(sources[path])?.[0]]).toEqual([path, undefined]);
    }
    // One line writes a rule, for a new series.
    expect(own.flatMap((path) => sources[path].match(/recurrence:/g) ?? [])).toHaveLength(1);
  });
});

// --- With the core behind it.

describe("the copy of a Google calendar", () => {
  const settle = (t: T) => t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1000));
  const readsOf = (t: T) => t.run(async (ctx) => (await ctx.db.query("calendarReads").first())!);
  const rows = (t: T) => t.run(async (ctx) => await ctx.db.query("events").collect());
  // What the copy holds of each Event, without what differs from copy to copy.
  const held = async (t: T) => (await rows(t)).map(({ _id, _creationTime, calendarId, memberIds, ...fields }) => fields).sort((a, b) => (a.externalId < b.externalId ? -1 : 1));

  async function copy() {
    vi.stubEnv("CONNECTORS", "google-calendar");
    CALENDAR_CONNECTORS["google-calendar"] = connector;
    const t = newTest();
    const { childId: sam } = await familyWithParentAndChild(t);
    await t.run(async (ctx) => void (await addCalendar(ctx, { connectorId: "google-calendar", externalId: ID, name: "Family", color: "teal", timeZone: NY, right: "read", shownTo: "everyone" })));
    await settle(t);
    return { t, sam };
  }
  async function sync(t: T) {
    vi.setSystemTime(Math.max(Date.now(), (await readsOf(t)).nextReadAt));
    google.asked.length = 0;
    await t.mutation(internal.connections.pollDue, {});
    await settle(t);
  }
  const weekLater = async (t: T) => {
    vi.setSystemTime(Date.now() + 7 * DAY);
    await sync(t);
  };
  const askedForAll = () => google.asked.some(({ url }) => url.searchParams.has("timeMin"));
  const expectAsFresh = async (t: T, what: string) => {
    expect([what, (await readsOf(t)).error, await held(t)]).toEqual([what, undefined, await held((await copy()).t)]);
  };

  const timed = (date: string, hour = 16) => ({ start: { dateTime: `${date}T${hour}:00:00-05:00`, timeZone: NY }, end: { dateTime: `${date}T${hour + 1}:30:00-05:00`, timeZone: NY } });
  const allDay = (first: string, after: string) => ({ start: { date: first }, end: { date: after } });
  const weekly = (count: number) => ({ recurrence: [`RRULE:FREQ=WEEKLY;COUNT=${count}`] });

  // 3 that are kept of 4 alone, and 8 + 3 + 4 occurrences.
  function family() {
    google.put("single", { summary: "Title of single", ...timed("2027-01-06") });
    google.put("trip", { summary: "Title of trip", ...allDay("2027-01-08", "2027-01-11") });
    google.put("private", { summary: "Title secret", visibility: "private", ...timed("2027-01-07") });
    google.put("far", { summary: "Title of far", ...timed("2029-02-06") });
    google.put("soccer", { summary: "Title of soccer", ...timed("2027-01-05"), ...weekly(8) });
    google.put("chess", { summary: "Title of chess", ...allDay("2027-01-06", "2027-01-07"), ...weekly(3) });
    google.put("yoga", { summary: "Title of yoga", ...timed("2027-01-07", 10), ...weekly(4) });
  }
  const steps: Record<string, () => void> = {
    "one is added": () => google.put("new", { summary: "Title of new", ...timed("2027-01-12") }),
    "one is changed": () => google.put("single", { summary: "Title 2 of single", location: "Place" }),
    "one is moved": () => google.put("single", timed("2027-03-20")),
    "one becomes private": () => google.put("trip", { visibility: "private" }),
    "one is deleted": () => google.remove("new"),
    "one comes into the days that are kept": () => google.put("far", timed("2027-02-06")),
    "an occurrence is moved": () => google.putOccurrence("soccer", 3, timed("2027-01-27", 18)),
    "an occurrence is deleted": () => google.removeOccurrence("soccer", 4),
    "a series has another title": () => google.put("soccer", { summary: "Title 2 of soccer" }),
    "a series ends earlier": () => google.put("soccer", weekly(6)),
    "a series moves to another hour": () => google.put("yoga", timed("2027-01-07", 11)),
    "a series is deleted": () => google.remove("chess"),
    "a series is deleted that has an exception": () => google.remove("soccer"),
  };

  it("is what Google has: a moment by the clocks of the calendar, days, series, Busy ones", async () => {
    setUpGoogle({ pages: [2, 0, 3] });
    family();
    google.put("soccer", weekly(20));
    const { t } = await copy();
    const got = await held(t);
    expect(got).toHaveLength(3 + 20 + 3 + 4);
    expect(got.find((e) => e.externalId === "single")).toMatchObject({ title: "Title of single", startAt: Date.UTC(2027, 0, 6, 21), startZone: NY, changeable: true, isBusy: false });
    expect(got.find((e) => e.externalId === "trip")).toMatchObject({ allDay: true, firstDay: day("2027-01-08"), lastDay: day("2027-01-10") });
    expect(got.find((e) => e.externalId === "private")).toEqual({ externalId: "private", version: '"1"', updatedAt: NOW, isBusy: true, changeable: false, allDay: false, isLong: false, firstDay: day("2027-01-07"), lastDay: day("2027-01-07"), startAt: Date.UTC(2027, 0, 7, 21), endAt: Date.UTC(2027, 0, 7, 22, 30) });
    // March 16 is after the clocks change: still 4:00 PM on the wall.
    const soccer = got.filter((e) => e.seriesId === "soccer").map((e) => e.startAt);
    expect(soccer).toEqual(expect.arrayContaining([moment("2027-01-05T16:00:00", NY), Date.UTC(2027, 2, 9, 21), Date.UTC(2027, 2, 16, 20)]));
  });

  // The open questions of what a read of changes tells, each way it may be.
  const ways = [true, false].flatMap((tokenKeepsWindow) => (["occurrences", "series"] as const).map((tells) => ({ tokenKeepsWindow, tells })));
  it.each(ways)("is after each change what a read of everything gives (window kept: $tokenKeepsWindow, a series told by its $tells)", async (way) => {
    setUpGoogle({ ...way, pages: [2, 0, 3] });
    family();
    const { t } = await copy();
    await expectAsFresh(t, "the first read");
    for (const [what, change] of Object.entries(steps)) {
      vi.setSystemTime(Date.now() + MINUTE);
      change();
      await sync(t);
      await expectAsFresh(t, what);
    }
    // And with nothing new it asks for no more than that.
    await sync(t);
    expect([askedForAll(), google.asked.length]).toEqual([false, 1]);
  }, 20_000);

  // One occurrence of it a year is in the days that are kept, so one is all that a
  // change to the series tells of. Where the one before it went need not be told.
  it.each(ways)("has a yearly series on its new day alone (window kept: $tokenKeepsWindow, a series told by its $tells)", async (way) => {
    setUpGoogle(way);
    google.put("party", { summary: "Title of party", ...allDay("2027-03-20", "2027-03-21"), recurrence: ["RRULE:FREQ=YEARLY;COUNT=5"] });
    const { t } = await copy();
    vi.setSystemTime(Date.now() + MINUTE);
    google.put("party", allDay("2027-03-27", "2027-03-28"));
    await sync(t);
    expect((await held(t)).map((e) => e.firstDay)).toEqual([day("2027-03-27")]);
    await sync(t);
    expect([askedForAll(), google.asked.length]).toEqual([false, 1]);
  });

  it("is right a week later at the latest where Google tells nothing of what went", async () => {
    setUpGoogle({ tells: "silent", tellsMovedOut: false });
    family();
    const { t } = await copy();
    google.remove("chess");
    google.put("single", timed("2029-01-06"));
    await sync(t);
    expect((await held(t)).filter((e) => e.seriesId === "chess" || e.externalId === "single")).toHaveLength(4);
    await weekLater(t);
    expect(askedForAll()).toBe(true);
    await expectAsFresh(t, "a week later");
    expect((await held(t)).filter((e) => e.seriesId === "chess" || e.externalId === "single")).toEqual([]);
  });

  it("starts again when Google ends the token, in the same read", async () => {
    family();
    const { t } = await copy();
    google.remove("single");
    google.endTokens();
    await sync(t);
    expect(google.asked).toHaveLength(2);
    await expectAsFresh(t, "a new token");
  });

  it("loses the titles when Google shows the app less, and gets them again", async () => {
    family();
    // Google shows the title of a public one to everybody, and the app still does not.
    google.put("public", { summary: "Title of public", visibility: "public", ...timed("2027-01-08") });
    const { t } = await copy();
    // The private one stays Busy, also where Google shows its title to the app.
    const roles: [Role, number][] = [["freeBusyReader", 0], ["reader", 18], ["writer", 18]];
    for (const [role, titles] of roles) {
      google.settings.role = role;
      await sync(t);
      expect([role, (await rows(t)).filter((e) => e.title).length]).toEqual([role, titles]);
      await expectAsFresh(t, role);
    }
  });

  it("is hidden when it is no longer shared with the app", async () => {
    family();
    const { t } = await copy();
    google.settings.role = "none";
    await sync(t);
    expect((await readsOf(t)).error).toBe("notShared");
  });

  it("knows the Members among the guests, and nobody else", async () => {
    google.put("a", { ...timed("2027-01-06"), attendees: [{ email: "SAM@example.org" }, { email: "secret-guest@example.com" }] });
    const { t, sam } = await copy();
    expect((await rows(t)).map((e) => e.memberIds)).toEqual([[sam]]);
    expect(JSON.stringify(await t.run(async (ctx) => [await ctx.db.query("events").collect(), await ctx.db.query("calendarReads").collect()]))).not.toMatch(new RegExp(`sam@|secret-guest|${await guestMark("sam@example.org")}|${await guestMark("secret-guest@example.com")}`, "i"));
  });

  // The first read and a later one, for every faulty answer there is.
  it.each(Object.entries(FAULTS))("stays as it is, and says one word of why, after: %s", async (_, [give, whole, ofChanges = whole]) => {
    family();
    const { t } = await copy();
    const before = await held(t);
    google.put("single", { summary: "Title 2 of single" });
    // Only the changes go wrong. Where that ends the token, all of it is read.
    google.instead = ({ url }) => (url.searchParams.has("syncToken") ? give() : undefined);
    await sync(t);
    const reads = await readsOf(t);
    expect(reads.error).toBe(ofChanges === "tokenEnded" ? undefined : ofChanges);
    if (ofChanges !== "tokenEnded") expect(await held(t)).toEqual(before);
    // Now everything does.
    google.instead = give;
    await sync(t);
    const { syncToken: _token, ...kept } = await readsOf(t);
    expect(kept.error).toBe(whole);
    expect(JSON.stringify(kept)).not.toMatch(SECRET);
    const words = log.flatMap((l) => l.mock.calls.flat());
    expect(words.length).toBeGreaterThan(0);
    for (const word of words) expect(word).toMatch(/^Calendar \S+ could not be read: (fault|notShared|signInRefused|unavailable)$/);
  });

  it("is never half of what Google has: a page that fails after others changes nothing", async () => {
    setUpGoogle({ pages: [3] });
    family();
    const { t } = await copy();
    const before = await held(t);
    google.endTokens();
    google.put("single", { summary: "Title 2 of single" });
    for (const [give] of [FAULTS["an answer that is cut in the middle"], FAULTS["500"], FAULTS["a page of HTML"]]) {
      let good = 0;
      google.instead = ({ url }) => {
        if (url.searchParams.has("syncToken")) return undefined;
        return good < 3 ? (good++, undefined) : give();
      };
      await sync(t);
      expect([good, (await readsOf(t)).error === undefined, await held(t)]).toEqual([3, false, before]);
    }
    google.instead = undefined;
    await sync(t);
    await expectAsFresh(t, "the service is well again");
  });
});
