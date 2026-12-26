// An Event at the made-up Google (test.google.ts) that the app changes, deletes and
// restores: what it sends, what it leaves alone, and what comes of it when somebody
// else was first or an answer is lost. Nothing here reaches a network. All Members,
// calendars and Events are made up.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { knownFrom, type EventBefore } from "../../lib/calendarAsks";
import { CalendarRefusal, WriteRefusal, type ChangedFields, type ImportedEvent, type KnownEvent, type Written } from "../types";
import { googleCalendar } from ".";
import { answer, errorBody, MadeUpGoogle, type Asked, type Fields, type Role, type Settings } from "./test.google";

const DAY = 24 * 60 * 60_000;
const NY = "America/New_York";
const ADDRESS = "secret-address@group.calendar.example.com";
// Monday, January 4, 2027, at 7:00 AM in New York.
const NOW = Date.UTC(2027, 0, 4, 12);
const SECRET = /[Ss]ecret|ya29|Title|Place|Notes|example\.com|googleapis/;
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
const at = (date: string, clock: string, timeZone = NY) => ({ day: day(date), minutes: Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)), timeZone });
const local = (date: string, clock: string, offset = "-05:00") => ({ dateTime: `${date}T${clock}:00${offset}`, timeZone: NY });

const ID = "dentist0123456789";
const MARK = "0123456789abcdef0123456789abcdef";
const own = (mark: string) => ({ extendedProperties: { private: { forteFamilyChange: mark } } });

let google: MadeUpGoogle;
// A dentist's Event with everything on it that the app must leave alone, and a series.
function setUpGoogle(over: Partial<Settings> = {}): MadeUpGoogle {
  google = new MadeUpGoogle({ id: ADDRESS, timeZone: NY, role: "writer", ...over });
  google.put(ID, {
    summary: "Title of dentist",
    location: "Place of dentist",
    description: "Notes of dentist",
    start: { dateTime: "2027-02-02T21:00:00Z", timeZone: NY },
    end: { dateTime: "2027-02-02T22:30:00Z", timeZone: NY },
    colorId: "7",
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 45 }] },
    attachments: [{ fileUrl: "https://drive.example.com/form" }],
    extendedProperties: { private: { anotherApp: "kept" }, shared: { anotherApps: "kept" } },
  });
  google.put("soccer", { summary: "Title of soccer", location: "Place of soccer", start: local("2027-02-02", "17:30"), end: local("2027-02-02", "18:30"), recurrence: ["RRULE:FREQ=WEEKLY;COUNT=4"] });
  return google;
}

let log: MockInstance[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  setUpGoogle();
  log = (["error", "warn", "log", "info", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});

const EVENTS = `/calendar/v3/calendars/${ADDRESS}/events`;
// Every field that a change may name. None of these is a guest, a place to call in, a
// file, a reminder or a rule to repeat it.
const MAY_LEAVE = ["description", "end", "extendedProperties", "location", "start", "status", "summary"];

// Whatever a test did: each request was about one Event, wrote to nobody, and a write
// named the version of the Event.
afterEach(() => {
  for (const { method, url, body, headers, redirect } of google.asked) {
    const { fields = "", ...query } = Object.fromEntries(url.searchParams);
    expect([url.origin, redirect]).toEqual(["https://www.googleapis.com", "manual"]);
    expect(decodeURIComponent(url.pathname)).toMatch(new RegExp(`^${EVENTS}/(${ID}|soccer_\\d{8}T\\d{6}Z)$`));
    expect(fields).not.toMatch(/creator|displayName|conference|hangout|attachments|shared|reminders|color/i);
    if (method === "GET") {
      expect([query, body, headers.get("If-Match")]).toEqual([{}, undefined, null]);
      continue;
    }
    expect([["PATCH", "DELETE"].includes(method), query]).toEqual([true, { sendUpdates: "none" }]);
    expect(headers.get("If-Match")).toMatch(/^"\d+"$/);
    if (method === "DELETE") {
      expect([fields, body]).toEqual(["", undefined]);
      continue;
    }
    expect(headers.get("Content-Type")).toBe("application/json");
    const sent = JSON.parse(String(body)) as Fields;
    expect(Object.keys(sent).filter((field) => !MAY_LEAVE.includes(field))).toEqual([]);
    const { extendedProperties } = sent as { extendedProperties?: { private: Fields } };
    if (extendedProperties) {
      expect(Object.keys(extendedProperties)).toEqual(["private"]);
      expect(Object.keys(extendedProperties.private).filter((key) => key !== "forteFamilyFor")).toEqual(["forteFamilyChange"]);
    }
  }
  expect(google.mailed).toEqual([]);
  expect(JSON.stringify(log.flatMap((l) => l.mock.calls))).not.toMatch(SECRET);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const connector = googleCalendar(async () => "ya29.made-up-token");
const calendar = () => ({ externalId: google.settings.id, timeZone: google.settings.timeZone });

// The Event as the app read it last, and how it is at Google with no request counted.
async function known(id = ID): Promise<KnownEvent> {
  const { changes } = await connector.read(calendar(), { startAt: NOW, endAt: NOW + 400 * DAY }, undefined);
  google.asked.length = 0;
  const { version, when, isFor = [], ...rest } = changes.find((e) => e.id === id) as ImportedEvent;
  const times = "firstDay" in when ? { allDay: true, ...when } : { allDay: false, firstDay: 0, lastDay: 0, ...when };
  return knownFrom(id, version, { ...rest, ...times, memberIds: isFor } as EventBefore);
}
const occurrence = (n: number) => google.occurrence("soccer", n);
const now = (id = ID) => google.all().find((e) => e.id === id);

const change = (was: KnownEvent, fields: ChangedFields, mark = MARK, by = connector) => by.writes!.change(calendar(), { was, mark, fields });
const remove = (was: KnownEvent, mark = MARK, by = connector) => by.writes!.remove(calendar(), { was, mark });
const restore = (was: KnownEvent, mark = MARK, by = connector) => by.writes!.restore(calendar(), { was, mark });

type End = { value?: Written; err?: Error; took: number };
// How it ends, with the made-up clock moving on until it does.
async function endOf(work: Promise<Written>): Promise<End> {
  const began = Date.now();
  let end: End | undefined;
  work.then(
    (value) => (end = { value, took: Date.now() - began }),
    (err: Error) => (end = { err, took: Date.now() - began }),
  );
  for (let n = 0; !end && n < 400; n++) await vi.advanceTimersByTimeAsync(1000);
  return end!;
}
async function outcome(work: Promise<Written>): Promise<string> {
  const { value, err } = await endOf(work);
  if (value) return value.isDone ? "done" : value.now === undefined ? "other" : "isGone" in value.now ? "other: gone" : `other: ${value.now.title}`;
  expect([err!.message, err!.stack?.split("\n    at ")[0], JSON.stringify(err), err!.cause].join("\n")).not.toMatch(SECRET);
  return err instanceof WriteRefusal ? err.kind : "fault";
}
const sent = (n = 0) => JSON.parse(String(google.asked[n].body)) as Fields;
const methods = () => google.asked.map(({ method }) => method).join(" ");

describe("a change", () => {
  it("names the fields that changed, the version, and the app's own mark", async () => {
    const was = await known();
    const { value } = await endOf(change(was, { title: "Title of doctor" }));
    expect(google.asked).toHaveLength(1);
    expect([sent(), google.asked[0].headers.get("If-Match")]).toEqual([{ summary: "Title of doctor", ...own(MARK) }, was.version]);
    expect(value).toMatchObject({ isDone: true, now: { id: ID, title: "Title of doctor", place: was.place, notes: was.notes, when: was.when } });
    expect((value!.now as ImportedEvent).version).not.toBe(was.version);
  });

  it("leaves everything else on the Event as it is", async () => {
    const before = now()!;
    await change(await known(), { title: "Title", place: "Place", notes: "Notes", start: at("2027-02-03", "09:00"), end: at("2027-02-03", "10:00"), isFor: ["sam"] });
    const after = now()!;
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    for (const field of ["colorId", "reminders", "attachments"]) expect([field, after[field]]).toEqual([field, before[field]]);
    expect(after.extendedProperties).toEqual({ private: { anotherApp: "kept", forteFamilyFor: "sam", forteFamilyChange: MARK }, shared: { anotherApps: "kept" } });
  });

  it("takes away a place and notes that are to go", async () => {
    const { value } = await endOf(change(await known(), { place: null, notes: null }));
    expect(sent()).toMatchObject({ location: null, description: null });
    expect(value!.now).toMatchObject({ place: undefined, notes: undefined, title: "Title of dentist" });
  });

  it("makes one with times last all day, and back, with nothing left of the other", async () => {
    const was = await known();
    const allDay = await endOf(change(was, { start: { day: day("2027-02-27") }, end: { day: day("2027-02-28") } }));
    expect(sent()).toMatchObject({ start: { date: "2027-02-27", dateTime: null, timeZone: null }, end: { date: "2027-03-01", dateTime: null, timeZone: null } });
    expect(allDay.value!.now).toMatchObject({ when: { firstDay: day("2027-02-27"), lastDay: day("2027-02-28") } });
    const back = await endOf(change(await known(), { start: at("2027-02-27", "09:00"), end: at("2027-02-27", "10:00") }));
    expect(sent()).toMatchObject({ start: { date: null, dateTime: "2027-02-27T09:00:00", timeZone: NY } });
    expect(back.value!.now).toMatchObject({ when: { startAt: Date.UTC(2027, 1, 27, 14), endAt: Date.UTC(2027, 1, 27, 15), startZone: NY } });
  });

  it("of one end alone leaves the other, also over the days that the clocks change", async () => {
    // From the Saturday evening before each change to the Sunday morning of it.
    const nights = [
      { evening: "2027-03-13", offset: "-05:00", morning: "2027-03-14", startAt: Date.UTC(2027, 2, 14, 1), endAt: Date.UTC(2027, 2, 14, 12) },
      { evening: "2027-11-06", offset: "-04:00", morning: "2027-11-07", startAt: Date.UTC(2027, 10, 7, 0), endAt: Date.UTC(2027, 10, 7, 13) },
    ];
    for (const { evening, offset, morning, startAt, endAt } of nights) {
      setUpGoogle();
      google.put(ID, { start: local(evening, "20:00", offset), end: local(evening, "21:00", offset) });
      const { value } = await endOf(change(await known(), { end: at(morning, "08:00") }));
      expect(Object.keys(sent()).sort()).toEqual(["end", "extendedProperties"]);
      expect(value!.now).toMatchObject({ when: { startAt, endAt } });
    }
  });

  it("puts back a moment in the hour that comes twice, whichever of the two it was", async () => {
    for (const hour of [5, 6]) {
      const startAt = Date.UTC(2027, 10, 7, hour, 30);
      const { value } = await endOf(change(await known(), { start: { at: startAt, timeZone: NY }, end: { at: startAt + DAY / 12, timeZone: NY } }));
      expect(value!.now).toMatchObject({ when: { startAt, endAt: startAt + DAY / 12, startZone: NY } });
    }
  });

  it("puts back a time that had no time zone of its own", async () => {
    const startAt = Date.UTC(2027, 1, 3, 15);
    await endOf(change(await known(), { start: { at: startAt }, end: { at: startAt + DAY / 24 } }));
    expect(sent().start).toEqual({ date: null, dateTime: "2027-02-03T15:00:00.000Z", timeZone: null });
    expect((await known()).when).toEqual({ startAt, endAt: startAt + DAY / 24, startZone: undefined, endZone: undefined });
  });

  it("of one occurrence leaves the others of its series", async () => {
    const was = await known(occurrence(1));
    const { value } = await endOf(change(was, { title: "Title of match", start: at("2027-02-10", "09:00"), end: at("2027-02-10", "10:00") }));
    expect(decodeURIComponent(google.asked[0].url.pathname)).toBe(`${EVENTS}/${occurrence(1)}`);
    expect(value!.now).toMatchObject({ id: occurrence(1), seriesId: "soccer", originalStart: was.originalStart, title: "Title of match" });
    const others = await Promise.all([0, 2, 3].map(async (n) => (await known(occurrence(n))).title));
    expect([others, (await known(occurrence(1))).title]).toEqual([["Title of soccer", "Title of soccer", "Title of soccer"], "Title of match"]);
  });

  it("is refused when it names no version, or any", async () => {
    const was = await known();
    for (const version of ["", "*", '"1", "2"', "1", '"a\nb"', '"é"']) expect([version, await outcome(change({ ...was, version }, { title: "Title" }))]).toEqual([version, "notTaken"]);
    expect(google.asked).toEqual([]);
  });
});

describe("somebody else who was first", () => {
  it("keeps what they wrote, and the app gets the Event as it is now", async () => {
    const was = await known();
    google.put(ID, { summary: "Title of theirs", location: "Place of theirs" });
    const theirs = now();
    const { value } = await endOf(change(was, { title: "Title of mine" }));
    expect(value).toMatchObject({ isDone: false, now: { title: "Title of theirs", place: "Place of theirs" } });
    expect([now(), methods()]).toEqual([theirs, "PATCH GET"]);
    // Asked again with the version that it is now, it goes.
    expect(await outcome(change(await known(), { title: "Title of mine" }))).toBe("done");
  });

  it("keeps an Event that they changed from being deleted", async () => {
    const was = await known();
    google.put(ID, { summary: "Title of theirs" });
    expect([await outcome(remove(was)), now()?.summary, methods()]).toEqual(["other: Title of theirs", "Title of theirs", "DELETE GET"]);
  });

  it("has deleted it: that is told, and a change brings nothing back", async () => {
    for (const deletedSays of [410, 412] as const) {
      setUpGoogle({ deletedSays });
      const was = await known();
      google.remove(ID);
      expect([deletedSays, await outcome(change(was, { title: "Title of mine" })), now()]).toEqual([deletedSays, "other: gone", undefined]);
    }
  });

  it("is known also when Google does not say how the Event is now", async () => {
    const was = await known();
    google.put(ID, { summary: "Title of theirs" });
    google.instead = ({ method }) => (method === "GET" ? answer(500, "secret") : undefined);
    expect(await outcome(change(was, { title: "Title of mine" }))).toBe("other");
    // Nor when it has become something that the app cannot show.
    setUpGoogle();
    google.instead = ({ method }) => (method === "GET" ? answer(200, { id: ID, recurrence: ["RRULE:FREQ=DAILY"] }) : undefined);
    expect(await outcome(change({ ...was, version: '"99"' }, { title: "Title of mine" }))).toBe("other");
  });
});

describe("a deletion", () => {
  it("deletes that version, and tells the app that it is gone", async () => {
    const { value } = await endOf(remove(await known()));
    expect([value, now(), methods()]).toEqual([{ isDone: true, now: { id: ID, isGone: true } }, undefined, "DELETE"]);
  });

  it("counts as done when it was deleted already", async () => {
    for (const deletedSays of [410, 412] as const) {
      setUpGoogle({ deletedSays });
      const was = await known();
      google.remove(ID);
      expect([await outcome(remove(was)), methods()]).toEqual(["done", deletedSays === 410 ? "DELETE" : "DELETE GET"]);
    }
  });

  it("is done whether its answer is empty or not", async () => {
    for (const give of [() => answer(200, ""), () => answer(200, "secret")]) {
      setUpGoogle();
      const was = await known();
      google.onTheWay = give;
      expect([await outcome(remove(was)), google.asked.length]).toEqual(["done", 1]);
    }
  });

  it("of one occurrence is by its status, and leaves the others", async () => {
    const { value } = await endOf(remove(await known(occurrence(1))));
    expect([methods(), sent(), value]).toEqual(["PATCH", { status: "cancelled" }, { isDone: true, now: expect.objectContaining({ id: occurrence(1), isGone: true }) }]);
    const { changes } = await connector.read(calendar(), { startAt: NOW, endAt: NOW + 100 * DAY }, undefined);
    google.asked.length = 0;
    expect(changes.map(({ id }) => id).sort()).toEqual([ID, occurrence(0), occurrence(2), occurrence(3)].sort());
    expect(await outcome(remove({ ...(await known(occurrence(0))), id: occurrence(1), version: '"1"' }))).toBe("done");
  });
});

describe("an Event that comes back", () => {
  it("is as it was, whatever Google still says of it", async () => {
    for (const deletedKeeps of ["all", "id"] as const) {
      setUpGoogle({ deletedKeeps });
      const [was, before] = [await known(), now()!];
      await endOf(remove(was));
      const { value } = await endOf(restore(was));
      const { id, version, ...rest } = was;
      expect(value).toMatchObject({ isDone: true, now: { id, title: rest.title, place: rest.place, notes: rest.notes, when: rest.when } });
      expect([now()?.colorId, now()?.reminders, methods()]).toEqual([before.colorId, before.reminders, "DELETE GET PATCH"]);
      expect(sent(2)).toEqual({ status: "confirmed", ...own(MARK) });
      // Where Google names no version of it, there is none to ask for.
      expect(google.asked[2].headers.get("If-Match")).toEqual(deletedKeeps === "all" ? expect.stringMatching(/^"\d+"$/) : null);
      google.asked.length = 0;
    }
  });

  it("as one occurrence is where it had been moved to, whatever Google still says of it", async () => {
    for (const deletedKeeps of ["all", "id"] as const) {
      setUpGoogle({ deletedKeeps });
      google.putOccurrence("soccer", 1, { start: local("2027-02-10", "09:00"), end: local("2027-02-10", "10:00"), summary: "Title of match" });
      const was = { ...(await known(occurrence(1))), isFor: ["sam"] };
      await endOf(remove(was));
      const { value } = await endOf(restore(was));
      expect(value!.now).toMatchObject({ id: occurrence(1), title: "Title of match", place: "Place of soccer", when: was.when, isFor: ["sam"] });
      expect((await known(occurrence(2))).title).toBe("Title of soccer");
    }
  });

  it("as an occurrence with a text that the app has cut leaves the text to Google", async () => {
    const was = { ...(await known(occurrence(1))), notes: "Notes that go on", isCut: true };
    await endOf(remove(was));
    await endOf(restore(was));
    expect(Object.keys(sent(2)).sort()).toEqual(["end", "extendedProperties", "start", "status"]);
  });

  it("is left alone when somebody else brought it back", async () => {
    const was = await known();
    await endOf(remove(was));
    await google.fetch(`https://www.googleapis.com${encodeURI(EVENTS)}/${ID}`, { method: "PATCH", body: '{"status":"confirmed","summary":"Title of theirs"}', headers: { Authorization: "Bearer ya29.made-up-token", "Content-Type": "application/json" } });
    google.asked.length = 0;
    expect([await outcome(restore(was)), methods()]).toEqual(["other: Title of theirs", "GET"]);
  });

  // Somebody brought it back in Google, let it repeat, and deleted all of it.
  it("is left alone when it is a whole series by now", async () => {
    const [was, { start, end }] = [await known(), now()!];
    await endOf(remove(was));
    google.asked.length = 0;
    const series = { id: ID, start, end, etag: '"9"', updated: "2027-01-05T10:00:00.000Z", status: "cancelled", recurrence: ["RRULE:FREQ=WEEKLY"] };
    google.instead = ({ method }) => (method === "GET" ? answer(200, series) : undefined);
    expect([await outcome(restore(was)), methods()]).toEqual(["other: gone", "GET"]);
  });

  it("is not there to bring back once Google has deleted it for good", async () => {
    const was = await known();
    for (const [status, reason] of [[404, "notFound"], [410, "deleted"]] as const) {
      google.instead = () => answer(status, errorBody(status, reason, "secret"));
      expect([status, await outcome(restore(was))]).toEqual([status, "gone"]);
    }
  });
});

// A lost answer, before Google did it or after.
const lost: Record<string, () => Response | Promise<Response>> = {
  "a connection that breaks": () => Promise.reject(new TypeError("secret")),
  "an answer that never comes": () => new Promise(() => {}),
  "500": () => answer(500, errorBody(500, "backendError", "secret")),
  "200 with half of the Event": () => answer(200, '{"id":"0123'),
};
type Edit = (was: KnownEvent, mark?: string) => Promise<Written>;
const edits: Record<string, Edit> = {
  "a change": (was, mark) => change(was, { title: "Title of doctor" }, mark),
  "a deletion": (was, mark) => remove(was, mark),
  "a deletion of one occurrence": (was, mark) => remove(was, mark),
  "a restore": (was, mark) => restore(was, mark),
};
// Each edit, with the Event that it is for, and whether it is done at Google.
async function toEdit(name: string): Promise<{ edit: () => Promise<Written>; isIn: () => boolean }> {
  const id = name.includes("occurrence") ? occurrence(1) : ID;
  const was = await known(id);
  if (name === "a restore") await endOf(remove(was));
  google.asked.length = 0;
  const isIn = () => (name === "a change" ? now()?.summary === "Title of doctor" : name === "a restore" ? now() !== undefined : name === "a deletion" ? now() === undefined : google.asked.some(({ method }) => method === "PATCH"));
  return { edit: () => edits[name](was), isIn };
}
const isWrite = ({ method }: Asked) => method !== "GET";

describe.each(Object.keys(edits))("an answer to %s that is lost", (name) => {
  // A DELETE has no body to break off.
  const ways = Object.entries(lost).filter(([way]) => name !== "a deletion" || !way.startsWith("200"));
  it.each(ways)("after Google did it is settled by a read (%s)", async (_, give) => {
    for (const times of [1, 2, 3]) {
      setUpGoogle();
      const { edit, isIn } = await toEdit(name);
      let left = times;
      google.onTheWay = (asked, own) => (isWrite(asked) && left-- > 0 ? give() : own);
      expect([times, await outcome(edit()), isIn()]).toEqual([times, "done", true]);
    }
  });

  it("before Google did it is asked for again", async () => {
    const { edit, isIn } = await toEdit(name);
    let left = 2;
    google.instead = (asked) => (isWrite(asked) && left-- > 0 ? answer(500, "secret") : undefined);
    expect([await outcome(edit()), isIn()]).toEqual(["done", true]);
  });

  it("each time, and never did it: the read says that nothing was done", async () => {
    const { edit } = await toEdit(name);
    google.instead = (asked) => (isWrite(asked) ? answer(500, "secret") : undefined);
    const before = JSON.stringify(google.all());
    expect([await outcome(edit()), JSON.stringify(google.all())]).toEqual(["unavailable", before]);
  });

  it("with no answer to the read either is not known", async () => {
    const { edit } = await toEdit(name);
    let n = 0;
    // A restore reads the Event first.
    google.onTheWay = (asked, own) => (isWrite(asked) || n > 0 ? (n++, answer(500, "secret")) : own);
    expect(await outcome(edit())).toBe("notKnown");
    // Hours later, another try finds out.
    google.onTheWay = undefined;
    vi.setSystemTime(Date.now() + DAY / 4);
    expect(await outcome(edit())).toBe("done");
  });

  it("ends in time for the core to hear of it", async () => {
    const { edit } = await toEdit(name);
    google.onTheWay = (asked, own) => (isWrite(asked) || google.asked.length > 2 ? new Promise(() => {}) : own);
    const { err, took } = await endOf(edit());
    expect([err instanceof WriteRefusal && err.kind, took <= 140_000]).toEqual(["notKnown", true]);
  });
});

it("a change that arrived is not taken for one that somebody else made since", async () => {
  const was = await known();
  google.onTheWay = (asked, own) => (isWrite(asked) ? answer(500, "secret") : own);
  // Another edit of the app's own, with another mark, is somebody else.
  expect(await outcome(change(was, { title: "Title of mine" }, "another"))).toBe("done");
  google.onTheWay = undefined;
  expect(await outcome(change(was, { title: "Title of mine" }))).toBe("other: Title of mine");
});

it("a change that arrived is not done when somebody has deleted the Event since", async () => {
  const was = await known();
  google.onTheWay = (asked, own) => {
    if (!isWrite(asked)) return own;
    if (now()) google.remove(ID);
    return answer(500, "secret");
  };
  expect(await outcome(change(was, { title: "Title of mine" }))).toBe("other: gone");
});

describe("Google's no", () => {
  const no = (status: number, reason: string) => () => answer(status, errorBody(status, reason, "secret Title"));
  const NOS: [string, () => Response, string, number][] = [
    ["403 forbiddenForNonOrganizer", no(403, "forbiddenForNonOrganizer"), "notAllowed", 1],
    ["403 that is not Google's", () => answer(403, "<html>secret</html>"), "notAllowed", 1],
    ["404", no(404, "notFound"), "notAllowed", 1],
    ["400", no(400, "invalid"), "notTaken", 1],
    ["422", no(422, "secret"), "notTaken", 1],
    ["429", no(429, "rateLimitExceeded"), "unavailable", 3],
    ["403 rateLimitExceeded", no(403, "rateLimitExceeded"), "unavailable", 3],
  ];
  it.each(NOS)("%s", async (_, give, kind, times) => {
    for (const edit of [edits["a change"], edits["a deletion"]]) {
      setUpGoogle();
      const was = await known();
      google.instead = give;
      expect([await outcome(edit(was)), google.asked.length, now()?.summary]).toEqual([kind, times, "Title of dentist"]);
    }
  });

  it("after an answer that was lost holds once the read says that nothing was done", async () => {
    const was = await known();
    let n = 0;
    google.instead = (asked) => (!isWrite(asked) ? undefined : n++ === 0 ? answer(500, "secret") : no(403, "forbidden")());
    expect([await outcome(change(was, { title: "Title" })), methods()]).toEqual(["notAllowed", "PATCH PATCH GET"]);
  });

  it("is a no from the start where the app may only read", async () => {
    for (const role of ["reader", "none"] satisfies Role[]) {
      const was = await known();
      google.settings.role = role;
      for (const edit of Object.values(edits)) expect(["notAllowed", "gone", "other: Title of dentist"]).toContain(await outcome(edit(was)));
      expect(now()?.summary).toBe("Title of dentist");
      setUpGoogle();
    }
  });

  it("is one without a request where the way in fails, or the calendar has no address", async () => {
    const was = await known();
    const by = (err: Error) => googleCalendar(() => Promise.reject(err));
    for (const [err, kind] of [[new CalendarRefusal("signInRefused"), "notAllowed"], [new Error("secret key"), "unavailable"]] as const) {
      expect([await outcome(change(was, { title: "Title" }, MARK, by(err))), await outcome(remove(was, MARK, by(err))), await outcome(restore(was, MARK, by(err)))]).toEqual([kind, kind, kind]);
    }
    setUpGoogle({ id: "primary" });
    for (const edit of Object.values(edits)) expect(await outcome(edit(was))).toBe("notAllowed");
    expect(google.asked).toEqual([]);
  });
});

// The made-up Google itself, where it would write to somebody: so that the lines above
// that look for a mail can find one.
it("a guest at the made-up Google gets a mail of a change and a deletion unless it is told not to", async () => {
  const ask = async (method: string, query: string, body?: string) => {
    google.put(ID, { attendees: [{ email: "guest@example.org" }] });
    await google.fetch(`https://www.googleapis.com${encodeURI(EVENTS)}/${ID}${query}`, { method, body, headers: { Authorization: "Bearer ya29.made-up-token", "Content-Type": "application/json" } });
    return google.mailed.splice(0).length;
  };
  const QUIET = "?sendUpdates=none";
  expect([await ask("PATCH", "", "{}"), await ask("PATCH", QUIET, "{}"), await ask("DELETE", QUIET)]).toEqual([1, 0, 0]);
  setUpGoogle();
  expect(await ask("DELETE", "")).toBe(1);
  google.asked.length = 0;
});
