// The days of an Event that repeats: at month ends, in leap years, over the changes of
// the clocks, and how many there may be. All of it is made up.
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { parseAsked, type AskedTimes } from "./calendarAsks";
import { isWholeSeries, MAX_TIMES, parseRepeats, timesOfSeries, type EventRepeats, type SeriesRow } from "./calendarRepeats";
import { atMinutes } from "./repeat";

const DAY = 24 * 60 * 60_000;
const NY = "America/New_York";
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
const dateOf = (number: number) => new Date(number * DAY).toISOString().slice(0, 10);
const clock = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
const timed = (first: string, from: string, to: string, last = first, timeZone = NY) => ({ start: { day: day(first), minutes: clock(from) }, end: { day: day(last), minutes: clock(to) }, timeZone });
const whole = (first: string, last = first) => ({ firstDay: day(first), lastDay: day(last) });

const datesOf = (when: AskedTimes, repeats: EventRepeats): string[] =>
  timesOfSeries(when, repeats).map((time) => ("firstDay" in time ? dateOf(time.firstDay) : new Date(time.startAt).toLocaleDateString("sv-SE", { timeZone: time.startZone })));
const dates = (when: AskedTimes, raw: object): string[] => datesOf(when, parseRepeats(raw, when));

function refusal(when: AskedTimes, raw: unknown): string {
  try {
    parseRepeats(raw, when);
  } catch (err) {
    expect(err).toBeInstanceOf(ConvexError);
    return (err as ConvexError<string>).data;
  }
  return "no refusal";
}

describe("an Event that repeats", () => {
  it("has its last day and how many there are, whichever of the two was asked for", () => {
    const tuesday = timed("2027-01-12", "17:30", "18:30");
    const tuesdays = { every: "week", until: day("2027-03-30"), times: 12 };
    expect(parseRepeats({ every: "week", times: 12 }, tuesday)).toEqual(tuesdays);
    // The last day that it may be on is a Sunday.
    expect(parseRepeats({ every: "week", until: day("2027-04-04") }, tuesday)).toEqual(tuesdays);
    // Parsed once more, as a Proposal is, it is the same. A number that does not go with
    // the day counts for nothing.
    expect(parseRepeats({ ...tuesdays, times: 99 }, tuesday)).toEqual(tuesdays);
    expect(parseAsked({ title: "Soccer", when: tuesday, memberIds: [], repeats: { every: "week", times: 12, more: "not kept" } }).repeats).toEqual(tuesdays);
    expect(parseAsked({ title: "Soccer", when: tuesday, memberIds: [] })).not.toHaveProperty("repeats");
  });

  it("is on each day, or on the same day of each week, month or year", () => {
    expect(dates(whole("2027-02-27"), { every: "day", times: 3 })).toEqual(["2027-02-27", "2027-02-28", "2027-03-01"]);
    expect(dates(whole("2027-12-28"), { every: "week", until: day("2028-01-11") })).toEqual(["2027-12-28", "2028-01-04", "2028-01-11"]);
    expect(dates(whole("2027-11-15"), { every: "month", times: 3 })).toEqual(["2027-11-15", "2027-12-15", "2028-01-15"]);
    expect(dates(whole("2027-06-01"), { every: "year", times: 3 })).toEqual(["2027-06-01", "2028-06-01", "2029-06-01"]);
  });

  // RFC 5545, 3.3.10: an "invalid date (e.g., February 30)" is "ignored", and "MUST NOT be
  // counted".
  it("leaves out the months and the years without its day, and does not count them", () => {
    expect(dates(whole("2027-01-29"), { every: "month", times: 3 })).toEqual(["2027-01-29", "2027-03-29", "2027-04-29"]);
    expect(dates(whole("2028-01-29"), { every: "month", times: 3 })).toEqual(["2028-01-29", "2028-02-29", "2028-03-29"]);
    expect(dates(whole("2027-01-30"), { every: "month", times: 3 })).toEqual(["2027-01-30", "2027-03-30", "2027-04-30"]);
    expect(dates(whole("2027-01-31"), { every: "month", times: 4 })).toEqual(["2027-01-31", "2027-03-31", "2027-05-31", "2027-07-31"]);
    expect(dates(whole("2028-02-29"), { every: "year", times: 2 })).toEqual(["2028-02-29", "2032-02-29"]);
  });

  it("has an end, more than once and not too often", () => {
    const first = whole("2027-01-31");
    for (const raw of [undefined, null, "week", {}, { every: "hour", times: 3 }, { every: "constructor", times: 3 }]) expect([raw, refusal(first, raw)]).toEqual([raw, "Say how often the Event repeats"]);
    for (const end of [{}, { times: 0 }, { times: 2.5 }, { times: "3" }, { times: Number.NaN }, { until: "2027-03-01" }, { until: 1.5 }, { until: null }]) {
      expect([end, refusal(first, { every: "week", ...end })]).toEqual([end, "Say when it ends: on a day, or after a number of times"]);
    }
    const once = "With that end, the Event is there only once. Let it end later, or not repeat.";
    for (const end of [{ times: 1 }, { until: day("2027-02-27") }, { until: day("2027-01-01") }]) expect([end, refusal(first, { every: "month", ...end })]).toEqual([end, once]);
    const tooOften = `An Event that is added here repeats at most ${MAX_TIMES} times. Let it end sooner, or add it in the calendar itself.`;
    for (const every of ["day", "week", "month", "year"]) {
      expect([every, refusal(first, { every, times: MAX_TIMES })]).toEqual([every, "no refusal"]);
      expect([every, refusal(first, { every, times: MAX_TIMES + 1 })]).toEqual([every, tooOften]);
    }
    expect(refusal(first, { every: "day", until: first.firstDay + MAX_TIMES - 1 })).toBe("no refusal");
    expect(refusal(first, { every: "day", until: first.firstDay + MAX_TIMES })).toBe(tooOften);
    // Four hundred years of them.
    expect(refusal(whole("2028-02-29"), { every: "year", times: MAX_TIMES })).toBe("That is too far away. Let it end sooner.");
  });

  it("ends before the next one starts", () => {
    const overlaps = (every: string) => `An Event that repeats every ${every} has to end before the next one starts`;
    expect(refusal(whole("2027-01-04", "2027-01-05"), { every: "day", times: 3 })).toBe(overlaps("day"));
    expect(refusal(whole("2027-01-04", "2027-01-10"), { every: "week", times: 3 })).toBe("no refusal");
    expect(refusal(whole("2027-01-04", "2027-01-11"), { every: "week", times: 3 })).toBe(overlaps("week"));
    expect(refusal(whole("2027-02-01", "2027-02-28"), { every: "month", times: 2 })).toBe("no refusal");
    expect(refusal(whole("2027-02-01", "2027-03-01"), { every: "month", times: 2 })).toBe(overlaps("month"));
    // January has room for it, and February does not.
    expect(refusal(whole("2027-01-01", "2027-01-30"), { every: "month", times: 2 })).toBe("no refusal");
    expect(refusal(whole("2027-01-01", "2027-01-30"), { every: "month", times: 3 })).toBe(overlaps("month"));
    // Over midnight, up to the time that the next one starts.
    expect(refusal(timed("2027-01-04", "19:00", "19:00", "2027-01-05"), { every: "day", times: 3 })).toBe("no refusal");
    expect(refusal(timed("2027-01-04", "19:00", "19:01", "2027-01-05"), { every: "day", times: 3 })).toBe(overlaps("day"));
  });
});

describe("an Event that repeats over a change of the clocks", () => {
  // In New York they go forward on March 14, 2027, at 2:00 AM, and back on November 7.
  it("keeps its time on the wall, and its length", () => {
    const at = (when: AskedTimes, raw: object) => timesOfSeries(when, parseRepeats(raw, when)).map((time) => ("startAt" in time ? [new Date(time.startAt).toISOString(), (time.endAt - time.startAt) / 60_000, time.startZone, time.endZone] : []));
    expect(at(timed("2027-03-07", "16:00", "17:30"), { every: "week", times: 2 })).toEqual([
      ["2027-03-07T21:00:00.000Z", 90, NY, NY],
      ["2027-03-14T20:00:00.000Z", 90, NY, NY],
    ]);
    expect(at(timed("2027-11-06", "23:00", "03:00", "2027-11-07"), { every: "day", times: 2 }).map(([, minutes]) => minutes)).toEqual([300, 300]);
  });

  it("is refused in words when one of its days does not have its time, and nobody's pages say what comes of it", () => {
    const night = timed("2027-03-01", "02:30", "03:30");
    const skipped = "The clocks go forward on March 14, 2027, so that day does not have the time when it starts. Pick another time, or let it end before that day.";
    expect(refusal(night, { every: "day", until: day("2027-03-14") })).toBe(skipped);
    expect(refusal(night, { every: "day", until: day("2027-03-13") })).toBe("no refusal");
    expect(refusal(timed("2027-03-07", "02:30", "03:30"), { every: "week", times: 5 })).toBe(skipped);
    // Where nobody changes the clocks.
    expect(refusal(timed("2027-03-01", "02:30", "03:30", "2027-03-01", "Asia/Kolkata"), { every: "day", times: 30 })).toBe("no refusal");
  });

  // A series goes with the name of its time zone and no offset, which would say which of
  // the two is meant.
  it("does not begin in the hour that comes twice, and may come through it later", () => {
    const twice = "The clocks go back that night, so one of its times comes twice. Pick another day or time for the first one.";
    expect(refusal(timed("2027-11-07", "01:30", "04:00"), { every: "week", times: 3 })).toBe(twice);
    expect(refusal(timed("2027-11-07", "00:30", "01:30"), { every: "week", times: 3 })).toBe(twice);
    const nights = timed("2027-11-06", "01:30", "02:00");
    expect(datesOf(nights, parseRepeats({ every: "day", times: 3 }, nights))).toEqual(["2027-11-06", "2027-11-07", "2027-11-08"]);
  });
});

describe("whether a series is as it was asked for", () => {
  const when = timed("2027-10-26", "17:30", "18:30");
  const asked = parseAsked({ title: "Soccer", place: "Field 3", notes: "Shirts", when, memberIds: ["sam", "pat"], repeats: { every: "week", times: 4 } }) as ReturnType<typeof parseAsked> & { repeats: EventRepeats };
  const row = (date: string, over: Partial<SeriesRow> = {}): SeriesRow => ({
    allDay: false,
    firstDay: day(date),
    lastDay: day(date),
    startAt: atMinutes(day(date), clock("17:30"), NY),
    endAt: atMinutes(day(date), clock("18:30"), NY),
    title: "Soccer",
    place: "Field 3",
    notes: "Shirts",
    memberIds: ["pat", "sam"],
    ...over,
  });
  const all = ["2027-10-26", "2027-11-02", "2027-11-09", "2027-11-16"];
  const days = { from: day("2027-10-01"), to: day("2027-12-31") };
  const isWhole = (rows: SeriesRow[], within = days) => isWholeSeries(asked, rows, within, NY);

  it("is when each one is there and nothing is other, over a change of the clocks too", () => {
    expect(isWhole(all.map((date) => row(date)))).toBe(true);
    expect(isWhole(all.map((date) => row(date)).reverse())).toBe(true);
  });

  it("is not when one is gone, one is new, or one is other in anything that the app knows", () => {
    expect(isWhole(all.slice(1).map((date) => row(date)))).toBe(false);
    expect(isWhole([...all, "2027-11-23"].map((date) => row(date)))).toBe(false);
    expect(isWhole([])).toBe(false);
    // One in the place of another.
    expect(isWhole([...all.slice(0, 3), all[2]].map((date) => row(date)))).toBe(false);
    const at = (time: string) => atMinutes(day(all[2]), clock(time), NY);
    for (const over of [{ title: "Practice" }, { title: undefined }, { place: "Field 4" }, { notes: undefined }, { memberIds: ["sam"] }, { memberIds: [] }, { startAt: at("17:00") }, { endAt: at("19:30") }, { allDay: true, startAt: undefined, endAt: undefined }]) {
      expect([over, isWhole(all.map((date, i) => row(date, i === 2 ? over : {})))]).toEqual([over, false]);
    }
  });

  it("is about the days that the copy holds", () => {
    const some = { from: day("2027-11-02"), to: day("2027-11-15") };
    expect(isWhole(all.slice(1, 3).map((date) => row(date)), some)).toBe(true);
    expect(isWhole(all.slice(1, 2).map((date) => row(date)), some)).toBe(false);
    // Of days on which it has none, the copy cannot tell.
    expect(isWhole([], { from: day("2028-01-01"), to: day("2028-12-31") })).toBe(false);
  });

  describe("and goes on over midnight", () => {
    const nights = parseAsked({ title: "Night shift", when: timed("2027-11-01", "22:00", "07:00", "2027-11-02"), memberIds: [], repeats: { every: "day", times: 8 } }) as typeof asked;
    const night = (date: string, until = "07:00"): SeriesRow => ({
      allDay: false,
      firstDay: day(date),
      lastDay: day(date) + 1,
      startAt: atMinutes(day(date), clock("22:00"), NY),
      endAt: atMinutes(day(date) + 1, clock(until), NY),
      title: "Night shift",
      memberIds: [],
    });

    it("counts one that is on the first or the last day of the copy in part", () => {
      const within = { from: day("2027-11-03"), to: day("2027-11-04") };
      const some = ["2027-11-02", "2027-11-03", "2027-11-04"];
      expect(isWholeSeries(nights, some.map((date) => night(date)), within, NY)).toBe(true);
      for (const missing of some) expect([missing, isWholeSeries(nights, some.filter((date) => date !== missing).map((date) => night(date)), within, NY)]).toEqual([missing, false]);
    });

    // In the night to November 7 the clocks go back: nine hours end at 6:00, and ten at 7:00.
    it("takes its length or its end on the wall where the clocks change, and nothing else", () => {
      const dates = Array.from({ length: 8 }, (_, i) => dateOf(day("2027-11-01") + i));
      const ending = (until: string, on = "2027-11-06") => isWholeSeries(nights, dates.map((date) => night(date, date === on ? until : "07:00")), days, NY);
      expect([ending("07:00"), ending("06:00"), ending("08:00")]).toEqual([true, true, false]);
      expect(ending("06:00", "2027-11-05")).toBe(false);
    });
  });

  it("is so by its days for one that lasts all day", () => {
    const camp = parseAsked({ title: "Camp", when: whole("2027-07-01", "2027-07-02"), memberIds: [], repeats: { every: "month", times: 2 } }) as typeof asked;
    const rows = (last: string): SeriesRow[] => [["2027-07-01", "2027-07-02"], ["2027-08-01", last]].map(([first, end]) => ({ allDay: true, firstDay: day(first), lastDay: day(end), title: "Camp", memberIds: [] }));
    const within = { from: day("2027-06-01"), to: day("2027-12-31") };
    expect([isWholeSeries(camp, rows("2027-08-02"), within, NY), isWholeSeries(camp, rows("2027-08-03"), within, NY)]).toEqual([true, false]);
  });
});
