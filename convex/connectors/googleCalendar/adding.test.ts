// A new Event on its way to the made-up Google (test.google.ts), and what comes of
// it when an answer is lost. Nothing here reaches a network. All Members, calendars
// and Events are made up.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { MAX_FOR } from "../../lib/calendarAsks";
import { CalendarRefusal, WriteRefusal, type NewEvent } from "../types";
import { googleCalendar } from ".";
import { answer, errorBody, MadeUpGoogle, type Asked, type Fields, type Role, type Settings } from "./test.google";

const DAY = 24 * 60 * 60_000;
const NY = "America/New_York";
const ID = "secret-address@group.calendar.example.com";
// Monday, January 4, 2027, at 7:00 AM in New York.
const NOW = Date.UTC(2027, 0, 4, 12);
const SECRET = /[Ss]ecret|ya29|Title|Place|Notes|example\.com|googleapis/;
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
const at = (date: string, clock: string) => ({ day: day(date), minutes: Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) });

const EVENT: NewEvent = {
  id: "0123456789abcdef0123456789abcdef",
  title: "Title of dentist",
  place: "Place, 12 Example Street",
  notes: "Notes: bring <b>both</b> cards.\nAsk secret-guest@example.com",
  when: { start: at("2027-02-02", "16:00"), end: at("2027-02-02", "17:30"), timeZone: NY },
  isFor: ["sam", "pat"],
};

let google: MadeUpGoogle;
const setUpGoogle = (over: Partial<Settings> = {}) => (google = new MadeUpGoogle({ id: ID, timeZone: NY, role: "writer", ...over }));

let log: MockInstance[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  setUpGoogle();
  log = (["error", "warn", "log", "info", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});

const EVENTS = `/calendar/v3/calendars/${ID}/events`;
// Every field that a new Event may have at Google. None of these names a guest, a
// place to call in, a file, a reminder or a rule to repeat it.
const MAY_LEAVE = ["description", "end", "extendedProperties", "id", "location", "start", "summary"];

// Whatever a test did: each request was the one that adds an Event, or the one that
// asks for it again, and wrote to nobody.
afterEach(() => {
  for (const { method, url, body, headers, redirect } of google.asked) {
    const { fields, ...query } = Object.fromEntries(url.searchParams);
    expect([url.origin, redirect]).toEqual(["https://www.googleapis.com", "manual"]);
    expect(fields).not.toMatch(/creator|displayName|conference|hangout|attachments|shared|reminders|color/i);
    if (method === "GET") {
      expect([decodeURIComponent(url.pathname), query, body]).toEqual([`${EVENTS}/${EVENT.id}`, {}, undefined]);
      continue;
    }
    expect([method, decodeURIComponent(url.pathname), query]).toEqual(["POST", EVENTS, { sendUpdates: "none" }]);
    expect([...headers.keys()].sort()).toEqual(["accept", "authorization", "content-type"]);
    const sent = JSON.parse(String(body)) as Fields;
    expect(Object.keys(sent).filter((field) => !MAY_LEAVE.includes(field))).toEqual([]);
    expect(Object.keys(sent.extendedProperties as Fields)).toEqual(["private"]);
    expect(Object.keys((sent.extendedProperties as { private: Fields }).private)).toEqual(["forteFamilyFor"]);
    for (const time of [sent.start, sent.end]) expect(["date", "dateTime,timeZone"]).toContain(Object.keys(time as Fields).join());
  }
  expect(google.mailed).toEqual([]);
  expect(JSON.stringify(log.flatMap((l) => l.mock.calls))).not.toMatch(SECRET);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const connector = googleCalendar(async () => "ya29.made-up-token");
const add = async (event: NewEvent = EVENT, by = connector) => (await by.writes!.add({ externalId: google.settings.id, timeZone: NY }, event)).now;
const sent = () => JSON.parse(String(google.asked[0].body)) as { start: Fields; end: Fields } & Fields;

// How it ends, with the made-up clock moving on until it does.
async function endOf(work: Promise<unknown>): Promise<{ value?: unknown; err?: Error; took: number }> {
  const began = Date.now();
  let end: { value?: unknown; err?: Error; took: number } | undefined;
  work.then(
    (value) => (end = { value, took: Date.now() - began }),
    (err: Error) => (end = { err, took: Date.now() - began }),
  );
  for (let n = 0; !end && n < 400; n++) await vi.advanceTimersByTimeAsync(1000);
  return end!;
}
async function refusal(work: Promise<unknown>): Promise<string> {
  const { err } = await endOf(work);
  if (!err) return "added";
  expect([err.message, err.stack?.split("\n    at ")[0], JSON.stringify(err), err.cause].join("\n")).not.toMatch(SECRET);
  expect(err.cause).toBeUndefined();
  return err instanceof WriteRefusal ? err.kind : "fault";
}
const methods = () => google.asked.map(({ method }) => method);

describe("a new Event", () => {
  it("is sent with its times by the clocks of its zone, and whom it is for out of sight", async () => {
    await add();
    expect(google.asked).toHaveLength(1);
    expect(sent()).toEqual({
      id: EVENT.id,
      summary: EVENT.title,
      location: EVENT.place,
      description: EVENT.notes,
      start: { dateTime: "2027-02-02T16:00:00", timeZone: NY },
      end: { dateTime: "2027-02-02T17:30:00", timeZone: NY },
      extendedProperties: { private: { forteFamilyFor: "sam,pat" } },
    });
    expect(google.asked[0].headers.get("Content-Type")).toBe("application/json");
    expect(google.all()).toHaveLength(1);
  });

  it("comes back as a read brings it", async () => {
    const added = await add();
    expect(added).toMatchObject({
      id: EVENT.id,
      title: EVENT.title,
      place: EVENT.place,
      notes: EVENT.notes,
      when: { startAt: Date.UTC(2027, 1, 2, 21), endAt: Date.UTC(2027, 1, 2, 22, 30), startZone: NY, endZone: NY },
      isPrivate: false,
      isFor: ["sam", "pat"],
      traits: { isInvitation: false, hasGuests: false, isMadeByService: false, isLocked: false },
    });
    const { changes } = await connector.read({ externalId: ID, timeZone: NY }, { startAt: NOW, endAt: NOW + 100 * DAY }, undefined);
    expect(changes).toEqual([added]);
    google.asked.length = 0;
  });

  it("has no place and no note where none was typed, and is for the whole Family when nobody is named", async () => {
    expect(await add({ id: EVENT.id, title: "Title", when: EVENT.when, isFor: [] })).toMatchObject({ isFor: [], place: undefined, notes: undefined });
    expect(Object.keys(sent()).sort()).toEqual(["end", "extendedProperties", "id", "start", "summary"]);
  });

  it("keeps everyone it is for, as many as there may be", async () => {
    const isFor = Array.from({ length: MAX_FOR }, (_, i) => `k${String(i).padStart(31, "0")}`);
    expect((await add({ ...EVENT, isFor })).isFor).toEqual(isFor);
  });

  it("that lasts all day is sent by its dates, and Google's end is the day after the last", async () => {
    const added = await add({ ...EVENT, when: { firstDay: day("2027-02-27"), lastDay: day("2027-02-28") } });
    expect([sent().start, sent().end]).toEqual([{ date: "2027-02-27" }, { date: "2027-03-01" }]);
    expect(added.when).toEqual({ firstDay: day("2027-02-27"), lastDay: day("2027-02-28") });
  });

  it("is on a calendar in another time zone at the time where it is", async () => {
    setUpGoogle({ timeZone: "Asia/Tokyo" });
    const added = await add({ ...EVENT, when: { ...EVENT.when, timeZone: "Europe/Paris" } as NewEvent["when"] });
    expect(added.when).toEqual({ startAt: Date.UTC(2027, 1, 2, 15), endAt: Date.UTC(2027, 1, 2, 16, 30), startZone: "Europe/Paris", endZone: "Europe/Paris" });
  });

  // 2027-11-07 in New York, and 2027-04-04 on Lord Howe Island, by half an hour.
  it("in the hour that comes twice is in the first, whichever Google would take", async () => {
    for (const twice of ["first", "second"] as const) {
      setUpGoogle({ twice });
      const first = await add({ ...EVENT, when: { start: at("2027-11-07", "01:30"), end: at("2027-11-07", "03:00"), timeZone: NY } });
      expect(first.when).toMatchObject({ startAt: Date.UTC(2027, 10, 7, 5, 30), endAt: Date.UTC(2027, 10, 7, 8) });
      expect([sent().start, sent().end]).toEqual([{ dateTime: "2027-11-07T01:30:00-04:00", timeZone: NY }, { dateTime: "2027-11-07T03:00:00", timeZone: NY }]);
      setUpGoogle({ twice });
      await add({ ...EVENT, when: { start: at("2027-04-04", "01:45"), end: at("2027-04-04", "03:00"), timeZone: "Australia/Lord_Howe" } });
      expect(sent().start).toEqual({ dateTime: "2027-04-04T01:45:00+11:00", timeZone: "Australia/Lord_Howe" });
    }
  });

  it("goes to no calendar whose id is no address", async () => {
    setUpGoogle({ id: "primary" });
    expect([await refusal(add()), google.asked]).toEqual(["notAllowed", []]);
  });
});

// A lost answer, before Google did it or after.
const lost: Record<string, () => Response | Promise<Response>> = {
  "a connection that breaks": () => Promise.reject(new TypeError("secret")),
  "an answer that never comes": () => new Promise(() => {}),
  "500": () => answer(500, errorBody(500, "backendError", "secret")),
  "503 that is not JSON": () => answer(503, "secret Title"),
  "408": () => answer(408, "secret"),
  "200 with half of the Event": () => answer(200, '{"id":"0123'),
  "200 with nothing": () => answer(200, ""),
  "204": () => new Response(null, { status: 204 }),
};

describe("an answer that is lost", () => {
  it.each(Object.entries(lost))("after Google added it: one Event, and not two (%s)", async (_, give) => {
    for (const times of [1, 2]) {
      setUpGoogle();
      let left = times;
      google.onTheWay = (_, own) => (left-- > 0 ? give() : own);
      const { value } = await endOf(add());
      expect(value).toMatchObject({ id: EVENT.id, title: EVENT.title, isFor: ["sam", "pat"] });
      expect(google.all()).toHaveLength(1);
      // The same request again, and then the one Event there is.
      expect(methods()).toEqual(times === 1 ? ["POST", "POST", "GET"] : ["POST", "POST", "POST", "GET"]);
      const [first, ...others] = google.asked.filter(({ method }) => method === "POST").map(({ url, body }) => `${url.href} ${String(body)}`);
      expect(new Set(others)).toEqual(new Set([first]));
    }
  });

  it.each(Object.entries(lost))("before Google added it: one Event (%s)", async (_, give) => {
    let left = 2;
    google.instead = () => (left-- > 0 ? give() : undefined);
    expect((await endOf(add())).value).toMatchObject({ id: EVENT.id });
    expect([google.all().length, methods()]).toEqual([1, ["POST", "POST", "POST"]]);
  });

  it("each time: nobody knows whether it is there", async () => {
    for (const give of Object.values(lost)) {
      setUpGoogle();
      google.onTheWay = () => give();
      expect([await refusal(add()), google.all().length]).toEqual(["notKnown", 1]);
    }
  });

  it("and then Google's no to the next try: the first may have been done", async () => {
    for (const [status, reason] of [[403, "forbidden"], [400, "invalid"], [429, "rateLimitExceeded"]] as const) {
      setUpGoogle();
      let n = 0;
      google.onTheWay = () => (n++ === 0 ? Promise.reject(new TypeError("secret")) : answer(status, errorBody(status, reason, "secret")));
      expect([status, await refusal(add())]).toEqual([status, "notKnown"]);
    }
  });

  it("and then none about the Event that is there: nobody knows either", async () => {
    google.onTheWay = (asked, own) => (asked.method === "GET" || google.asked.length === 1 ? answer(500, "secret") : own);
    expect([await refusal(add()), google.all().length]).toEqual(["notKnown", 1]);
  });

  it("also when it is the one about the Event that is there: that is asked again", async () => {
    for (const give of [...Object.values(lost), () => answer(404, errorBody(404, "notFound", "secret"))]) {
      setUpGoogle();
      let left = 2;
      google.onTheWay = (asked, own) => (google.asked.length === 1 ? answer(500, "secret") : asked.method === "GET" && left-- > 0 ? give() : own);
      expect((await endOf(add())).value).toMatchObject({ id: EVENT.id });
      expect([google.all().length, methods()]).toEqual([1, ["POST", "POST", "GET", "GET", "GET"]]);
    }
  });

  it("is found by another try, hours later", async () => {
    google.onTheWay = () => answer(500, "secret");
    await refusal(add());
    google.onTheWay = undefined;
    google.asked.length = 0;
    vi.setSystemTime(NOW + DAY / 4);
    expect((await endOf(add())).value).toMatchObject({ id: EVENT.id });
    expect([google.all().length, methods()]).toEqual([1, ["POST", "GET"]]);
    // Deleted since, by somebody at Google: it is not put there again.
    google.remove(EVENT.id);
    expect([await refusal(add()), google.all()]).toEqual(["gone", []]);
  });

  it("ends within two minutes, and stops what it asked", async () => {
    google.onTheWay = () => new Promise(() => {});
    const { took } = await endOf(add());
    expect(took).toBeLessThanOrEqual(2 * 60_000);
    expect(google.asked.map(({ signal }) => signal?.aborted)).toEqual([true, true, true]);
  });
});

describe("Google's no", () => {
  const no = (status: number, reason: string) => () => answer(status, errorBody(status, reason, "secret Title"));
  const NOS: [string, () => Response, string, number][] = [
    ["403 forbidden", no(403, "forbidden"), "notAllowed", 1],
    ["403 of a reason that is not known", no(403, "secretNewReason"), "notAllowed", 1],
    ["403 of the app", no(403, "accessNotConfigured"), "notAllowed", 1],
    ["403 that is not Google's", () => answer(403, "<html>secret</html>"), "notAllowed", 1],
    ["404", no(404, "notFound"), "notAllowed", 1],
    ["401", no(401, "authError"), "notAllowed", 1],
    ["400", no(400, "invalid"), "notTaken", 1],
    ["413", no(413, "secret"), "notTaken", 1],
    ["a redirect", () => new Response(null, { status: 302, headers: { Location: "https://secret.example.com/" } }), "notTaken", 1],
    // Asked too often: again, and then no more.
    ["429", no(429, "rateLimitExceeded"), "unavailable", 3],
    ["403 rateLimitExceeded", no(403, "rateLimitExceeded"), "unavailable", 3],
  ];
  it.each(NOS)("%s", async (_, give, kind, times) => {
    google.instead = give;
    expect([await refusal(add()), google.asked.length, google.all()]).toEqual([kind, times, []]);
  });

  it("is a no from the start where the app may only read", async () => {
    for (const role of ["none", "freeBusyReader", "reader"] satisfies Role[]) {
      setUpGoogle({ role });
      expect([role, await refusal(add())]).toEqual([role, "notAllowed"]);
    }
  });

  it("asks to be left alone for longer than a person waits", async () => {
    google.instead = () => answer(429, "", { "Retry-After": "60" });
    expect([await refusal(add()), google.asked.length]).toEqual(["unavailable", 1]);
  });
});

describe("the way in", () => {
  it("that fails sends nothing, and says so", async () => {
    const by = (accessToken: () => Promise<string>) => add(EVENT, googleCalendar(accessToken));
    expect(await refusal(by(async () => { throw new CalendarRefusal("signInRefused"); }))).toBe("notAllowed");
    expect(await refusal(by(async () => { throw new CalendarRefusal("unavailable"); }))).toBe("unavailable");
    expect(await refusal(by(async () => { throw new Error("secret key"); }))).toBe("unavailable");
    expect(await refusal(by(async () => "secret\ntoken"))).toBe("unavailable");
    expect(google.asked).toEqual([]);
  });

  // Google's 401 added nothing, whatever becomes of the next token.
  it("that fails once Google refused a token says that nothing was added", async () => {
    google.tokens.clear();
    const by = (err: Error) => add(EVENT, googleCalendar((isRefused) => (isRefused ? Promise.reject(err) : Promise.resolve("ya29.ended"))));
    expect(await refusal(by(new CalendarRefusal("signInRefused")))).toBe("notAllowed");
    expect(await refusal(by(new CalendarRefusal("unavailable")))).toBe("unavailable");
    expect(await refusal(by(new Error("secret key")))).toBe("unavailable");
    expect(google.all()).toEqual([]);
    // But not when an answer before it was lost.
    google.tokens.add("ya29.ended");
    google.onTheWay = () => (google.tokens.clear(), answer(500, "secret"));
    expect([await refusal(by(new CalendarRefusal("signInRefused"))), google.all().length]).toEqual(["notKnown", 1]);
  });

  it("is asked for a new token once when Google refuses the one it gave", async () => {
    google.tokens.clear();
    google.tokens.add("ya29.second");
    const given: boolean[] = [];
    const by = googleCalendar(async (isRefused) => (given.push(isRefused), isRefused ? "ya29.second" : "ya29.first"));
    expect(await add(EVENT, by)).toMatchObject({ id: EVENT.id });
    expect([given, google.all().length]).toEqual([[false, true], 1]);
  });
});

// The made-up Google itself, where it would write to somebody: so that the lines
// above that look for a mail can find one.
it("a guest at the made-up Google gets a mail unless it is told not to", async () => {
  const by = async (query: string) => {
    const body = JSON.stringify({ id: `guest${google.all().length}`, start: { date: "2027-02-02" }, end: { date: "2027-02-03" }, attendees: [{ email: "guest@example.org" }] });
    await google.fetch(`https://www.googleapis.com${encodeURI(EVENTS)}${query}`, { method: "POST", body, headers: { Authorization: "Bearer ya29.made-up-token", "Content-Type": "application/json" } });
    return google.mailed.splice(0);
  };
  expect([await by(""), await by("?sendUpdates=none")]).toEqual([["guest@example.org"], []]);
  google.asked.splice(0) satisfies Asked[];
});
