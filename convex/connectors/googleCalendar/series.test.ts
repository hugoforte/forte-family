// An Event that repeats on its way to the made-up Google (test.google.ts), what comes of
// it when an answer is lost, and how the whole of it goes again. Nothing here reaches a
// network. All Members, calendars and Events are made up.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { MAX_TIMES, parseRepeats, timesOfSeries, type Every } from "../../lib/calendarRepeats";
import { WriteRefusal, type ImportedEvent, type NewSeries } from "../types";
import { googleCalendar } from ".";
import { occurrencesFrom } from "./mapping";
import { answer, errorBody, MadeUpGoogle, type Asked, type Fields, type Settings } from "./test.google";

const DAY = 24 * 60 * 60_000;
const NY = "America/New_York";
const ID = "secret-address@group.calendar.example.com";
// Monday, January 4, 2027, at 7:00 AM in New York.
const NOW = Date.UTC(2027, 0, 4, 12);
const SECRET = /[Ss]ecret|ya29|Title|Place|Notes|example\.com|googleapis/;
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
const at = (date: string, clock: string) => ({ day: day(date), minutes: Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) });
const timed = (date: string, from: string, to: string, timeZone = NY) => ({ start: at(date, from), end: at(date, to), timeZone });
const allDay = (first: string, last = first) => ({ firstDay: day(first), lastDay: day(last) });

// As the form asks for one, with its end counted by the app.
const series = (when: NewSeries["when"], every: Every, times: number): NewSeries => ({
  id: "0123456789abcdef0123456789abcdef",
  title: "Title of soccer",
  place: "Place of soccer",
  notes: "Notes of soccer",
  when,
  isFor: ["sam"],
  repeats: parseRepeats({ every, times }, when),
});
// Tuesdays.
const SOCCER = series(timed("2027-01-12", "17:30", "18:30"), "week", 12);

let google: MadeUpGoogle;
const setUpGoogle = (over: Partial<Settings> = {}) => (google = new MadeUpGoogle({ id: ID, timeZone: NY, role: "writer", ...over }));

let log: MockInstance[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  setUpGoogle();
  log = (["error", "warn", "log", "info", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});
// Whatever a test did: nobody got a mail, and each write says so.
afterEach(() => {
  for (const { method, url, body } of google.asked) {
    if (method === "GET") continue;
    expect([method, url.searchParams.get("sendUpdates")]).toEqual([method, "none"]);
    if (method === "POST") expect(Object.keys(JSON.parse(String(body)) as Fields).sort()).toEqual(["description", "end", "extendedProperties", "id", "location", "recurrence", "start", "summary"]);
  }
  expect(google.mailed).toEqual([]);
  expect(JSON.stringify(log.flatMap((l) => l.mock.calls))).not.toMatch(SECRET);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const { writes, read } = googleCalendar(async () => "ya29.made-up-token");
const calendar = () => ({ externalId: google.settings.id, timeZone: google.settings.timeZone });
const add = async (event: NewSeries = SOCCER) => await writes!.addSeries(calendar(), event);
const remove = async (version: string) => await writes!.removeSeries(calendar(), { id: SOCCER.id, version });
const sent = () => JSON.parse(String(google.asked[0].body)) as { start: Fields; end: Fields; recurrence: string[] } & Fields;
const ruleOf = async (event: NewSeries) => {
  setUpGoogle();
  await add(event);
  return sent().recurrence;
};
const askedFor = () => google.asked.map(({ method, url }) => `${method} ${url.pathname.split("/events")[1]}${url.searchParams.has("iCalUID") ? "?iCalUID" : ""}`);
const byStart = (events: readonly ImportedEvent[]) => [...events].sort((a, b) => JSON.stringify(a.when).localeCompare(JSON.stringify(b.when)));
const readAll = async (days = 400) => {
  const { changes } = await read(calendar(), { startAt: NOW, endAt: NOW + days * DAY }, undefined);
  return changes as ImportedEvent[];
};

async function endOf(work: Promise<unknown>): Promise<{ value?: unknown; err?: Error }> {
  let end: { value?: unknown; err?: Error } | undefined;
  work.then(
    (value) => (end = { value }),
    (err: Error) => (end = { err }),
  );
  for (let n = 0; !end && n < 400; n++) await vi.advanceTimersByTimeAsync(1000);
  return end!;
}
async function refusal(work: Promise<unknown>): Promise<string> {
  const { value, err } = await endOf(work);
  if (!err) return JSON.stringify(value);
  expect([err.message, err.stack?.split("\n    at ")[0], JSON.stringify(err), err.cause].join("\n")).not.toMatch(SECRET);
  return err instanceof WriteRefusal ? err.kind : "fault";
}

describe("a new series", () => {
  it("is one request, with the first Event, the name of its time zone and one rule", async () => {
    const { version, occurrences, isLater } = await add();
    expect(sent()).toEqual({
      id: SOCCER.id,
      summary: SOCCER.title,
      location: SOCCER.place,
      description: SOCCER.notes,
      start: { dateTime: "2027-01-12T17:30:00", timeZone: NY },
      end: { dateTime: "2027-01-12T18:30:00", timeZone: NY },
      extendedProperties: { private: { forteFamilyFor: "sam" } },
      // Until the end of Tuesday, March 30, in New York, where it is summer time by then.
      recurrence: ["RRULE:FREQ=WEEKLY;UNTIL=20270331T035959Z"],
    });
    expect(askedFor()).toEqual(["POST ", `GET /${SOCCER.id}/instances`]);
    expect([occurrences.length, isLater, version, google.all().length]).toEqual([12, undefined, '"1"', 1]);
  });

  it("comes back as a read brings it: each occurrence with its own id, and the series and the words of all", async () => {
    const { occurrences } = await add();
    expect(occurrences[0]).toMatchObject({ seriesId: SOCCER.id, title: SOCCER.title, place: SOCCER.place, notes: SOCCER.notes, isFor: ["sam"], isPrivate: false });
    expect(new Set(occurrences.map(({ id }) => id)).size).toBe(12);
    expect(byStart(await readAll())).toEqual(byStart(occurrences));
  });

  it("names its last day: as a date for one that lasts all day, with the time zone all the same", async () => {
    expect(await ruleOf(series(allDay("2027-01-12", "2027-01-13"), "week", 3))).toEqual(["RRULE:FREQ=WEEKLY;UNTIL=20270126"]);
    expect([sent().start, sent().end]).toEqual([{ date: "2027-01-12", timeZone: NY }, { date: "2027-01-14", timeZone: NY }]);
    expect(await ruleOf(series(timed("2027-01-12", "23:00", "23:30"), "day", 5))).toEqual(["RRULE:FREQ=DAILY;UNTIL=20270117T045959Z"]);
    expect(await ruleOf(series(timed("2027-01-31", "09:00", "10:00", "Asia/Tokyo"), "month", 3))).toEqual(["RRULE:FREQ=MONTHLY;UNTIL=20270531T145959Z"]);
    expect(await ruleOf(series(allDay("2028-02-29"), "year", 2))).toEqual(["RRULE:FREQ=YEARLY;UNTIL=20320229"]);
  });

  // What the form says and what a service makes of the rule are the same days.
  it("has the days that the app counted, also where a month has none, and keeps its time on the wall when the clocks change", async () => {
    const all: [NewSeries["when"], Every, number][] = [
      [allDay("2027-01-31"), "month", 7],
      [allDay("2027-01-30"), "month", 12],
      [allDay("2028-02-29"), "year", 3],
      [timed("2027-03-02", "17:30", "18:30"), "week", 40],
      [timed("2027-01-05", "23:30", "23:45"), "day", MAX_TIMES],
      [timed("2027-01-31", "02:30", "03:00"), "month", 5],
      [{ start: at("2027-01-08", "22:00"), end: at("2027-01-09", "07:00"), timeZone: "Europe/Paris" }, "week", 20],
    ];
    for (const [when, every, times] of all) {
      setUpGoogle();
      const event = series(when, every, times);
      const { occurrences } = await add(event);
      expect(occurrences).toHaveLength(times);
      expect(occurrences.map((e) => e.when).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual(timesOfSeries(when, event.repeats).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
    }
  });

  it("takes as many pages as Google gives", async () => {
    setUpGoogle({ pages: [5, 1] });
    expect((await add()).occurrences).toHaveLength(12);
    expect(askedFor()).toHaveLength(5);
  });

  it("has no occurrence that somebody has deleted since", async () => {
    expect(await occurrencesFrom([{ kind: "calendar#event", id: `${SOCCER.id}_20270112T223000Z`, status: "cancelled" }], NY)).toEqual([]);
  });

  it("is added also when Google does not tell its occurrences: a read brings them", async () => {
    google.instead = ({ method }) => (method === "GET" ? answer(500, "secret") : undefined);
    const { value } = await endOf(add());
    expect(value).toMatchObject({ version: expect.stringMatching(/./) as string, occurrences: [] });
    google.instead = undefined;
    expect(await readAll()).toHaveLength(12);
  });

  it("whose answer is lost is there once, and isLater", async () => {
    for (const isDone of [true, false]) {
      setUpGoogle();
      let left = 1;
      const lose = (_: Asked) => (left-- > 0 ? answer(500, errorBody(500, "backendError", "secret")) : undefined);
      if (isDone) google.onTheWay = (asked, own) => lose(asked) ?? own;
      else google.instead = lose;
      const { value } = (await endOf(add())) as { value: Awaited<ReturnType<typeof add>> };
      expect([value.occurrences.length, value.isLater, google.all().length]).toEqual([12, isDone ? true : undefined, 1]);
    }
    google.onTheWay = () => answer(500, "secret");
    expect([await refusal(add()), google.all().length]).toEqual(["notKnown", 1]);
  });

  it("is gone when somebody deleted all of it before another try", async () => {
    await add();
    google.remove(SOCCER.id);
    expect(await refusal(add())).toBe("gone");
  });
});

describe("a whole series that goes again", () => {
  const added = async (settings: Partial<Settings> = {}) => {
    setUpGoogle(settings);
    const { version } = await add();
    google.asked.length = 0;
    return version;
  };

  it("goes with every occurrence, once Google said that none is other than the rest", async () => {
    const version = await added();
    expect(await remove(version)).toEqual({ isDone: true });
    expect(askedFor()).toEqual([`GET /${SOCCER.id}`, "GET ?iCalUID", `DELETE /${SOCCER.id}`]);
    const [, exceptions, deleted] = google.asked;
    expect(Object.fromEntries(exceptions.url.searchParams)).toMatchObject({ singleEvents: "false", showDeleted: "true" });
    expect(deleted.headers.get("If-Match")).toBe(version);
    expect([google.all(), await readAll()]).toEqual([[], []]);
  });

  // Whether a change to one occurrence gives the series another version, no page says.
  it.each([true, false])("stays when somebody changed or deleted one occurrence (another version of the series: %s)", async (seriesGoesAlong) => {
    for (const isDeleted of [true, false]) {
      const version = await added({ seriesGoesAlong });
      if (isDeleted) google.removeOccurrence(SOCCER.id, 11);
      else google.putOccurrence(SOCCER.id, 11, { summary: "Title of final" });
      expect([await remove(version), google.all().length]).toEqual([{ isDone: false }, 1]);
      expect(askedFor().filter((asked) => asked.startsWith("DELETE"))).toEqual([]);
    }
  });

  it("stays when somebody changed all of it, also between the question and the deletion", async () => {
    const version = await added();
    google.put(SOCCER.id, { summary: "Title of chess" });
    expect([await remove(version), google.all().length]).toEqual([{ isDone: false }, 1]);
    // Its version says so, and nothing more is asked.
    expect(askedFor()).toEqual([`GET /${SOCCER.id}`]);
    const again = await added();
    google.instead = ({ method }) => void (method === "DELETE" && google.put(SOCCER.id, { summary: "Title of chess" }));
    expect([await remove(again), google.all().length]).toEqual([{ isDone: false }, 1]);
  });

  // The next try comes seconds after the answer that nobody had changed one.
  it("stays when somebody changes one occurrence while Google is too busy to delete it", async () => {
    for (const busy of [answer(503, errorBody(503, "backendError", "secret")), answer(429, errorBody(429, "rateLimitExceeded", "secret"))]) {
      const version = await added();
      let left = 1;
      google.instead = ({ method }) => {
        if (method !== "DELETE" || left-- <= 0) return undefined;
        google.putOccurrence(SOCCER.id, 11, { summary: "Title of final" });
        return busy;
      };
      expect([(await endOf(remove(version))).value, google.all().length]).toEqual([{ isDone: false }, 1]);
    }
  });

  it("stays when Google lets the app see the calendar no more before another try, and says so", async () => {
    const version = await added();
    let isBusy = false;
    google.instead = ({ method, url }) => {
      if (method === "DELETE") isBusy = true;
      if (method === "DELETE") return answer(503, errorBody(503, "backendError", "secret"));
      return isBusy && url.searchParams.has("iCalUID") ? answer(403, errorBody(403, "forbidden", "secret")) : undefined;
    };
    expect([await refusal(remove(version)), google.all().length]).toEqual(["notAllowed", 1]);
  });

  it("goes with another try when Google was too busy for the first", async () => {
    const version = await added();
    let left = 1;
    google.instead = ({ method }) => (method === "DELETE" && left-- > 0 ? answer(503, errorBody(503, "backendError", "secret")) : undefined);
    expect([(await endOf(remove(version))).value, google.all()]).toEqual([{ isDone: true }, []]);
  });

  it("stays when Google does not say what became of its occurrences", async () => {
    const version = await added();
    google.instead = ({ url }) => (url.searchParams.has("iCalUID") ? answer(500, "secret") : undefined);
    expect([await refusal(remove(version)), google.all().length]).toEqual(["unavailable", 1]);
    // A list without the series itself says nothing of its occurrences either.
    for (const items of [[], [{ id: "another", etag: version, status: "confirmed" }]]) {
      google.instead = ({ url }) => (url.searchParams.has("iCalUID") ? answer(200, { kind: "calendar#events", items }) : undefined);
      expect([await remove(version), google.all().length]).toEqual([{ isDone: false }, 1]);
    }
    // Nor can one be asked for without the iCalUID that the occurrences share.
    google.instead = ({ method, url }) => (method === "GET" && url.pathname.endsWith(SOCCER.id) ? answer(200, { kind: "calendar#event", id: SOCCER.id, etag: version, status: "confirmed" }) : undefined);
    expect([await remove(version), google.all().length]).toEqual([{ isDone: false }, 1]);
  });

  it("counts as done when it is deleted already, or the answer was lost", async () => {
    const version = await added();
    google.remove(SOCCER.id);
    expect(await remove(version)).toEqual({ isDone: true });
    const other = await added();
    let left = 1;
    google.onTheWay = ({ method }, own) => (method === "DELETE" && left-- > 0 ? answer(500, "secret") : own);
    expect([(await endOf(remove(other))).value, google.all()]).toEqual([{ isDone: true }, []]);
  });

  it("is not Google's to forget: one that it knows no more is gone", async () => {
    await added();
    expect(await refusal(writes!.removeSeries(calendar(), { id: "0".repeat(32), version: '"1"' }))).toBe("gone");
  });
});
