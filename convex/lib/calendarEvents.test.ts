// What becomes of an Event that a service gives. All of them are made up.
import { describe, expect, it } from "vitest";
import { DAYS_AHEAD, DAYS_BACK } from "./calendarCopy";
import { MAX_EVENTS } from "./calendarRules";
import { batchesOf, changeOf, fitting, MAX_EVENT_NOTES, MAX_EVENT_PLACE, MAX_EVENT_TITLE, type EventChange } from "./calendarEvents";
import { atMinutes } from "./repeat";

const DAY = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;
const NY = "America/New_York";
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
const DAYS = { from: day("2027-01-01"), to: day("2027-12-31") };
const NOW = Date.UTC(2027, 0, 4, 12);
// A moment by the clock on the wall in New York.
const at = (date: string, hour: number, minute = 0) => atMinutes(day(date), hour * 60 + minute, NY);

const traits = { isInvitation: false, hasGuests: false, isMadeByService: false, isLocked: false };
const EVENT = {
  id: "e1",
  version: "v1",
  updatedAt: 5,
  uid: "e1@calendar.example.com",
  seriesId: "s1",
  originalStart: "2027-02-01",
  when: { startAt: at("2027-02-02", 16), endAt: at("2027-02-02", 17), startZone: NY, endZone: "Europe/Paris" },
  isPrivate: false,
  title: "Soccer",
  place: "Field 3",
  notes: "Both shirts",
  link: "https://calendar.example.com/e1",
  guests: ["sam@example.com"],
  isFor: ["m1"],
  traits,
};

const parse = (over: object = {}, calendar: { timeZone?: string; right?: string } = {}) => changeOf({ ...EVENT, ...over }, { timeZone: NY, right: "read", ...calendar }, DAYS, NOW);
const eventOf = (over: object = {}, calendar = {}) => parse(over, calendar)?.event;
const days = (when: object, timeZone = NY) => {
  const event = eventOf({ when }, { timeZone });
  return event && [event.firstDay, event.lastDay, event.isLong];
};

describe("an Event from a service", () => {
  it("is kept as it is, with its days", () => {
    expect(parse()).toEqual({
      externalId: "e1",
      updatedAt: 5,
      seriesId: "s1",
      isFor: ["m1"],
      guests: ["sam@example.com"],
      event: {
        version: "v1",
        updatedAt: 5,
        isBusy: false,
        uid: "e1@calendar.example.com",
        seriesId: "s1",
        originalStart: "2027-02-01",
        allDay: false,
        firstDay: day("2027-02-02"),
        lastDay: day("2027-02-02"),
        isLong: false,
        ...EVENT.when,
        title: "Soccer",
        place: "Field 3",
        notes: "Both shirts",
        link: "https://calendar.example.com/e1",
        changeable: true,
      },
    });
  });

  it("is Busy when it is private, when nothing says that it is not, and on a calendar that shows no more", () => {
    const busy = { externalId: "e1", updatedAt: 5, seriesId: "s1", event: { version: "v1", updatedAt: 5, isBusy: true, allDay: false, firstDay: day("2027-02-02"), lastDay: day("2027-02-02"), isLong: false, startAt: EVENT.when.startAt, endAt: EVENT.when.endAt, changeable: false } };
    for (const isPrivate of [true, undefined, null, "no", 0]) expect([isPrivate, parse({ isPrivate })]).toEqual([isPrivate, busy]);
    for (const right of ["busy", "", "owner"]) expect([right, parse({}, { right })]).toEqual([right, busy]);
    // Nothing else of it is kept, in any field.
    expect(JSON.stringify(eventOf({ isPrivate: true }))).not.toMatch(/Soccer|Field|shirts|example|Paris|New_York|s1|m1/);
  });

  it("can be changed in the app only when it says that it is a plain one", () => {
    expect(eventOf()?.changeable).toBe(true);
    for (const trait of Object.keys(traits)) {
      for (const value of [true, undefined, "false"]) expect([trait, value, eventOf({ traits: { ...traits, [trait]: value } })?.changeable]).toEqual([trait, value, false]);
    }
    expect(eventOf({ traits: undefined })?.changeable).toBe(false);
  });

  it("keeps text up to its limit, and says when some was left out", () => {
    const full = { title: "t".repeat(MAX_EVENT_TITLE), place: "p".repeat(MAX_EVENT_PLACE), notes: "n".repeat(MAX_EVENT_NOTES) };
    expect(eventOf(full)).toMatchObject(full);
    expect(eventOf(full)).not.toHaveProperty("isCut", true);
    for (const key of ["title", "place", "notes"] as const) {
      const event = eventOf({ ...full, [key]: `${full[key]}!` });
      expect([key, event?.[key], event?.isCut]).toEqual([key, full[key], true]);
    }
  });

  it("keeps text as it was typed: a tag stays letters", () => {
    const notes = '<b>Both</b> shirts &amp; socks\n\t<img src="https://example.com/x.png" onerror="alert(1)">';
    expect(eventOf({ notes })?.notes).toBe(notes);
  });

  it("goes without what no text needs, and never keeps half a character", () => {
    expect(eventOf({ title: "  A\u0000B\u0007C\r\nD\u007f  ", notes: "one\r\ntwo\rthree\u0000\u001b[31m\tfour" })).toMatchObject({ title: "A B C D", notes: "one\ntwo\nthree[31m\tfour" });
    expect(eventOf({ title: "a\ud83d", place: "\udc00b" })).toMatchObject({ title: "a", place: "b" });
    // The limit falls in the middle of the last one.
    const event = eventOf({ title: `${"t".repeat(MAX_EVENT_TITLE - 1)}😀` });
    expect([event?.title, event?.isCut]).toEqual(["t".repeat(MAX_EVENT_TITLE - 1), true]);
  });

  it("goes without a title, a place or notes that are empty or no text", () => {
    for (const none of [undefined, null, "", "  \n ", 7, { text: "x" }]) {
      const event = eventOf({ title: none, place: none, notes: none });
      expect([none, event?.title, event?.place, event?.notes, event?.isCut]).toEqual([none, undefined, undefined, undefined, undefined]);
    }
  });

  it("keeps a link only to an https address, with no password in it", () => {
    for (const link of ["http://example.com", "javascript:alert(1)", "data:text/html,x", "//example.com", "https://pat:secret@example.com/", "not a link", `https://example.com/${"x".repeat(2000)}`, 7, undefined]) {
      expect([link, eventOf({ link })?.link]).toEqual([link, undefined]);
    }
    expect(eventOf({ link: "https://example.com/a?b=c" })?.link).toBe("https://example.com/a?b=c");
  });

  it("has a time zone only when there is one of that name", () => {
    expect(eventOf({ when: { ...EVENT.when, startZone: "Mars/Olympus", endZone: 7 } })).toMatchObject({ startZone: undefined, endZone: undefined, startAt: EVENT.when.startAt });
  });

  it("without an id is nothing at all, and one that cannot be read is one to delete", () => {
    for (const raw of [null, undefined, "e1", 7, {}, { ...EVENT, id: "" }, { ...EVENT, id: 7 }, { ...EVENT, id: "x".repeat(1025) }]) expect(changeOf(raw, { timeZone: NY, right: "read" }, DAYS, NOW)).toBeNull();
    const { startAt, endAt } = EVENT.when;
    for (const when of [
      undefined,
      null,
      "tomorrow",
      {},
      { startAt },
      { startAt, endAt: startAt - 1 },
      { startAt: Number.NaN, endAt },
      { startAt: String(startAt), endAt },
      { startAt: 9e15, endAt: 9e15 },
      { startAt: -DAY, endAt: DAY },
      { firstDay: DAYS.from },
      { firstDay: DAYS.from + 1, lastDay: DAYS.from },
      { firstDay: DAYS.from + 0.5, lastDay: DAYS.from + 1 },
      { firstDay: "2027-02-02", lastDay: "2027-02-02" },
    ]) {
      expect([when, parse({ when })]).toEqual([when, { externalId: "e1", updatedAt: 5, seriesId: "s1" }]);
    }
  });

  it("that is gone is one to delete, whatever else comes with it", () => {
    expect(parse({ isGone: true })).toEqual({ externalId: "e1", updatedAt: 5, isGone: true });
    expect(changeOf({ id: "e1", isGone: true }, { timeZone: NY, right: "read" }, DAYS, NOW)).toEqual({ externalId: "e1", updatedAt: undefined, isGone: true });
  });

  it("changed no later than now, so that a wrong clock keeps no later change out", () => {
    expect(eventOf({ updatedAt: NOW + DAY })?.updatedAt).toBe(NOW);
    for (const updatedAt of [undefined, Number.NaN, "today"]) expect(eventOf({ updatedAt })?.updatedAt).toBe(NOW);
  });
});

describe("the days of an Event", () => {
  it("that lasts all day are its own, in every time zone", () => {
    const when = { firstDay: day("2027-02-02"), lastDay: day("2027-02-03") };
    for (const zone of [NY, "Pacific/Auckland", "Pacific/Pago_Pago", "UTC"]) {
      expect([zone, eventOf({ when }, { timeZone: zone })]).toEqual([zone, expect.objectContaining({ allDay: true, ...when })]);
      expect(eventOf({ when }, { timeZone: zone })).not.toHaveProperty("startAt");
    }
  });

  it("are both when it goes over midnight, and one when it ends at midnight", () => {
    const [second, third] = [day("2027-02-02"), day("2027-02-03")];
    expect(days({ startAt: at("2027-02-02", 22), endAt: at("2027-02-03", 1) })).toEqual([second, third, false]);
    expect(days({ startAt: at("2027-02-02", 22), endAt: at("2027-02-03", 0) })).toEqual([second, second, false]);
    expect(days({ startAt: at("2027-02-03", 0), endAt: at("2027-02-03", 0) })).toEqual([third, third, false]);
    expect(days({ startAt: at("2027-02-02", 0), endAt: at("2027-02-03", 0) })).toEqual([second, second, false]);
  });

  it("are days of its calendar: the same moment is another day elsewhere", () => {
    const when = { startAt: at("2027-02-02", 21), endAt: at("2027-02-02", 22) };
    expect(days(when)).toEqual([day("2027-02-02"), day("2027-02-02"), false]);
    expect(days(when, "Europe/Paris")).toEqual([day("2027-02-03"), day("2027-02-03"), false]);
  });

  it("hold on the days when the clocks change, which have 23 and 25 hours", () => {
    for (const [date, hours] of [["2027-03-14", 23], ["2027-11-07", 25]] as const) {
      const [start, next] = [at(date, 0), at(date, 24)];
      expect([date, (next - start) / HOUR]).toEqual([date, hours]);
      expect(days({ startAt: start, endAt: next })).toEqual([day(date), day(date), false]);
      expect(days({ startAt: start, endAt: next + 1 })).toEqual([day(date), day(date) + 1, false]);
      // 6:00 PM is on that day still, before and after the change.
      expect(days({ startAt: at(date, 18), endAt: at(date, 19) })).toEqual([day(date), day(date), false]);
    }
  });

  it("make it a long one past seven", () => {
    const first = day("2027-02-01");
    expect(days({ firstDay: first, lastDay: first + 6 })).toEqual([first, first + 6, false]);
    expect(days({ firstDay: first, lastDay: first + 7 })).toEqual([first, first + 7, true]);
  });

  it("decide whether the copy holds it: any day within is enough", () => {
    const isHeld = (firstDay: number, lastDay: number) => days({ firstDay, lastDay }) !== undefined;
    expect([isHeld(DAYS.from - 9, DAYS.from - 1), isHeld(DAYS.from - 9, DAYS.from), isHeld(DAYS.to, DAYS.to + 9), isHeld(DAYS.to + 1, DAYS.to + 9), isHeld(DAYS.from - 9, DAYS.to + 9)]).toEqual([false, true, true, false, true]);
  });
});

describe("batches of changes", () => {
  const sizes = (changes: EventChange[], maxCount: number, maxBytes: number) => batchesOf(changes, maxCount, maxBytes).map(({ batch }) => batch.map((c) => c.externalId.length));
  const change = (length: number): EventChange => ({ externalId: "x".repeat(length) });

  it("have so many at most, and so many bytes, in their order, with none left out", () => {
    expect(sizes([], 2, 100)).toEqual([]);
    expect(sizes([1, 2, 3, 4, 5].map(change), 2, 1000)).toEqual([[1, 2], [3, 4], [5]]);
    // Each has 17 bytes around its id.
    expect(sizes([20, 20, 30, 40].map(change), 9, 86)).toEqual([[20, 20], [30], [40]]);
    // One that is too large is written alone, not left out.
    expect(sizes([5, 500, 5].map(change), 9, 100)).toEqual([[5], [500], [5]]);
  });

  it("count bytes and not characters", () => {
    expect(batchesOf([{ externalId: "語".repeat(10) }], 9, 100)[0].bytes).toBe(17 + 30);
  });
});

describe("a calendar with very many Events", () => {
  const changes = (n: number, perDay: number, first = DAYS.from): EventChange[] =>
    Array.from({ length: n }, (_, i) => ({ externalId: `e${i}`, event: { firstDay: first + Math.floor(i / perDay) } as EventChange["event"] })).reverse();

  it("holds all of them up to the limit, the earliest first", () => {
    const { kept, to } = fitting(changes(20, 2), DAYS, 20);
    expect([kept.length, kept[0].event?.firstDay, to]).toEqual([20, DAYS.from, DAYS.to]);
  });

  it("holds fewer days past it: whole ones, the earliest, with room to spare", () => {
    const { kept, to } = fitting(changes(21, 2), DAYS, 20);
    // The 19th is the first that is left out, with the other one of its day.
    expect([kept.length, to]).toEqual([18, DAYS.from + 8]);
    expect(kept.every((c) => c.event!.firstDay <= to)).toBe(true);
    expect(fitting(changes(101, 1), DAYS, 100).kept).toHaveLength(90);
  });

  // Each has one Event on each day that the copy holds, however many years it goes on.
  it("has room for four series of every day, and with a fifth holds some 360 days in place of 436", () => {
    const whole = { from: DAYS.from, to: DAYS.from + DAYS_BACK + DAYS_AHEAD };
    const series = (n: number) => fitting(changes(436 * n, n), whole, MAX_EVENTS);
    expect([series(4).kept.length, series(4).to]).toEqual([4 * 436, whole.to]);
    expect([series(5).kept.length, series(5).to - whole.from + 1]).toEqual([1800, 360]);
  });

  it("holds those that began before its days when the first day alone has too many", () => {
    const { kept, to } = fitting([...changes(30, 30), { externalId: "trip", event: { firstDay: DAYS.from - 3 } as EventChange["event"] }], DAYS, 20);
    expect([kept.map((c) => c.externalId), to]).toEqual([["trip"], DAYS.from - 1]);
  });

  it("holds none that is gone", () => {
    expect(fitting([{ externalId: "gone" }], DAYS, 20)).toEqual({ kept: [], to: DAYS.to });
  });
});
