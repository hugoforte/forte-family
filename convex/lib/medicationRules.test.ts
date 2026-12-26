import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { changedAt, dayInTurn, dueIn, endedAt, MAX_TIMES, nextDayIn, nextDueAt, parseMedication, sameMedication, startedAt, withoutWaiting, type Schedule } from "./medicationRules";

const NY = "America/New_York";
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const EIGHT = 8 * 60;
const TWENTY = 20 * 60;
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const typed = { name: "White tablet", amount: "10 mg", times: [EIGHT], days: EVERY_DAY, timeZone: NY };

const refusal = (raw: Record<string, unknown>) => {
  try {
    parseMedication({ ...typed, ...raw });
  } catch (err) {
    if (err instanceof ConvexError) return String(err.data);
    throw err;
  }
  return "no refusal";
};

describe("parseMedication", () => {
  it("keeps what was typed, trimmed, with its times and days once each and in order", () => {
    expect(parseMedication({ ...typed, name: "  White \n tablet ", amount: " 10  mg ", times: [TWENTY, EIGHT, TWENTY], days: [5, 1, 3, 1], more: "left out" })).toEqual({
      name: "White tablet",
      amount: "10 mg",
      times: [EIGHT, TWENTY],
      days: [1, 3, 5],
      timeZone: NY,
    });
    expect(parseMedication({ ...typed, amount: " " })).not.toHaveProperty("amount", expect.anything());
    expect(parseMedication({ ...typed, amount: undefined }).amount).toBeUndefined();
  });

  it("takes no time at all as one taken as needed, which has no days either", () => {
    expect(parseMedication({ ...typed, times: [] })).toMatchObject({ times: [], days: [] });
  });

  it("takes midnight, and the last minute of a day", () => {
    expect(parseMedication({ ...typed, times: [0, 1439] }).times).toEqual([0, 1439]);
  });

  it("refuses what cannot be one, in words that never repeat it", () => {
    for (const [raw, why] of [
      [{ name: " " }, "A Medication needs a name"],
      [{ name: 62.519 }, "A Medication needs a name"],
      [{ name: "62.519".repeat(20) }, "A Medication's name is at most 100 characters"],
      [{ amount: 62.519 }, "A Medication's amount is text"],
      [{ amount: "62.519".repeat(20) }, "A Medication's amount is at most 100 characters"],
      [{ times: "62.519" }, "A Medication's times are times of a day"],
      [{ times: undefined }, "A Medication's times are times of a day"],
      [{ times: [62.519] }, "A Medication's times are times of a day"],
      [{ times: [-1] }, "A Medication's times are times of a day"],
      [{ times: [1440] }, "A Medication's times are times of a day"],
      [{ times: Array.from({ length: MAX_TIMES + 1 }, (_, i) => i) }, "A Medication has at most 6 times a day"],
      [{ days: [] }, "Pick at least one day of the week"],
      [{ days: [7] }, "A Medication's days are days of the week"],
      [{ days: "62.519" }, "A Medication's days are days of the week"],
      [{ timeZone: "62.519" }, "A Medication's times need a time zone"],
      [{ timeZone: undefined }, "A Medication's times need a time zone"],
      [{ timeZone: "a".repeat(100_000) }, "A Medication's times need a time zone"],
    ] as const) {
      expect([raw, refusal(raw)]).toEqual([raw, why]);
    }
  });

  it("knows one that did not change", () => {
    const one = parseMedication(typed);
    expect(sameMedication(one, parseMedication({ ...typed, name: "White  tablet" }))).toBe(true);
    for (const other of [{ name: "Red tablet" }, { amount: "20 mg" }, { amount: "" }, { times: [EIGHT, TWENTY] }, { days: [1] }, { timeZone: "UTC" }]) {
      expect([other, sameMedication(one, parseMedication({ ...typed, ...other }))]).toEqual([other, false]);
    }
  });
});

const schedule = (over: Partial<Schedule> = {}): Schedule => ({ from: 0, amount: "10 mg", times: [EIGHT], days: EVERY_DAY, timeZone: NY, ...over });
const due = (schedules: Schedule[], from: number, until: number) => dueIn(schedules, from, until).map((d) => new Date(d.dueAt).toISOString().slice(0, 16));

describe("dueIn", () => {
  // Monday, January 5, 2026, in New York: midnight is 05:00 UTC.
  const monday = Date.UTC(2026, 0, 5, 5);

  it("gives each time of each day, from a time on and before another", () => {
    const twice = [schedule({ times: [EIGHT, TWENTY] })];
    expect(due(twice, monday, monday + 2 * DAY)).toEqual(["2026-01-05T13:00", "2026-01-06T01:00", "2026-01-06T13:00", "2026-01-07T01:00"]);
    expect(due(twice, monday + 8 * HOUR, monday + 20 * HOUR)).toEqual(["2026-01-05T13:00"]);
    expect(due(twice, monday + 8 * HOUR + 1, monday + 20 * HOUR + 1)).toEqual(["2026-01-06T01:00"]);
  });

  it("knows midnight as the start of its day, and the last minute as its end", () => {
    expect(due([schedule({ times: [0, 1439], days: [1] })], monday - DAY, monday + 2 * DAY)).toEqual(["2026-01-05T05:00", "2026-01-06T04:59"]);
  });

  it("keeps to the days of the week, those of its own time zone", () => {
    // 20:00 on Monday in New York is Tuesday in UTC.
    expect(due([schedule({ times: [TWENTY], days: [1] })], monday - 7 * DAY, monday + 7 * DAY)).toEqual(["2025-12-30T01:00", "2026-01-06T01:00"]);
    expect(due([schedule({ days: [0, 6] })], monday, monday + 7 * DAY)).toEqual(["2026-01-10T13:00", "2026-01-11T13:00"]);
  });

  it("gives nothing for one taken as needed", () => {
    expect(due([schedule({ times: [], days: [] })], monday, monday + DAY)).toEqual([]);
  });

  it("starts and stops in the middle of a day", () => {
    const noon = monday + 12 * HOUR;
    const twice = { times: [EIGHT, TWENTY] };
    expect(due([schedule({ ...twice, from: noon })], monday, monday + DAY)).toEqual(["2026-01-06T01:00"]);
    expect(due([schedule({ ...twice, until: noon })], monday, monday + DAY)).toEqual(["2026-01-05T13:00"]);
  });

  it("gives each Dose the amount and the times of the schedule it falls in", () => {
    const noon = monday + 12 * HOUR;
    const schedules = [schedule({ times: [EIGHT, TWENTY], until: noon }), schedule({ times: [9 * 60, 21 * 60], amount: "20 mg", from: noon })];
    expect(dueIn(schedules, monday, monday + DAY)).toEqual([
      { dueAt: monday + 8 * HOUR, amount: "10 mg", timeZone: NY },
      { dueAt: monday + 21 * HOUR, amount: "20 mg", timeZone: NY },
    ]);
  });

  it("moves a Dose at a time that the clocks skip to an hour later, on that day only", () => {
    const half = [schedule({ times: [2 * 60 + 30] })];
    // March 8, 2026: 2:00 becomes 3:00 in New York.
    expect(due(half, Date.UTC(2026, 2, 7, 5), Date.UTC(2026, 2, 10, 4))).toEqual(["2026-03-07T07:30", "2026-03-08T07:30", "2026-03-09T06:30"]);
  });

  it("gives a Dose at a time that comes twice once, the first of the two", () => {
    // November 1, 2026: 2:00 becomes 1:00 again in New York.
    expect(due([schedule({ times: [90] })], Date.UTC(2026, 9, 31, 4), Date.UTC(2026, 10, 3, 5))).toEqual(["2026-10-31T05:30", "2026-11-01T05:30", "2026-11-02T06:30"]);
  });

  it("keeps two Doses apart that the skipped hour would make one", () => {
    const found = dueIn([schedule({ times: [2 * 60 + 30, 3 * 60 + 30] })], Date.UTC(2026, 2, 8, 5), Date.UTC(2026, 2, 9, 4));
    expect(found).toHaveLength(2);
    expect(new Set(found.map((d) => d.dueAt)).size).toBe(2);
    expect(found.map((d) => new Date(d.dueAt).toISOString().slice(0, 16))).toEqual(["2026-03-08T07:30", "2026-03-08T07:30"]);
  });

  it("leaves a time after the skipped hour where it is, also beside one that moves past it", () => {
    // 2:30 is due at 3:30 that day, and 3:00 stays 3:00.
    const found = dueIn([schedule({ times: [2 * 60 + 30, 3 * 60] })], Date.UTC(2026, 2, 8, 5), Date.UTC(2026, 2, 9, 4));
    expect(found.map((d) => d.dueAt)).toEqual([Date.UTC(2026, 2, 8, 7), Date.UTC(2026, 2, 8, 7, 30)]);
  });

  it("says the same of one Dose whatever the times that are asked about", () => {
    const schedules = [schedule({ times: [0, 90, 150, 180, 210, 1439] })];
    const [from, until] = [Date.UTC(2026, 2, 7, 5), Date.UTC(2026, 2, 10, 4)];
    for (const { dueAt } of dueIn(schedules, from, until)) expect(dueIn(schedules, dueAt, dueAt + 1).map((d) => d.dueAt)).toEqual([dueAt]);
  });

  it("keeps its own time zone on a trip", () => {
    // 8:00 in New York is 14:00 in Stockholm, whatever the device's zone is.
    expect(due([schedule()], monday, monday + DAY)).toEqual(["2026-01-05T13:00"]);
    expect(due([schedule({ timeZone: "Europe/Stockholm" })], monday, monday + DAY)).toEqual(["2026-01-05T07:00"]);
  });
});

describe("every few days", () => {
  const monday = Date.UTC(2026, 0, 5, 5);
  const day = (iso: string) => Date.parse(iso) / DAY;
  const every = (days: number, first: string) => ({ days, first: day(first) });
  const few = (days: number, first: string, over: Partial<Schedule> = {}) => schedule({ days: [], every: every(days, first), ...over });
  // The days of the Doses, on the clock of their own time zone.
  const daysOf = (schedules: Schedule[], from: string, until: string) =>
    dueIn(schedules, Date.parse(from), Date.parse(until)).map((d) => new Date(d.dueAt).toLocaleString("sv-SE", { timeZone: d.timeZone }).slice(0, 16));

  it("is kept with its first day, and with no day of the week", () => {
    const { every: kept, days } = parseMedication({ ...typed, every: { ...every(2, "2026-01-05"), more: "left out" } });
    expect([kept, days]).toEqual([every(2, "2026-01-05"), []]);
    expect(parseMedication({ ...typed, days: undefined, every: every(31, "2026-01-05") }).every).toEqual(every(31, "2026-01-05"));
  });

  it("tells one that is not from an app that does not know of it", () => {
    expect(parseMedication({ ...typed, every: null }).every).toBeNull();
    expect(parseMedication(typed).every).toBeUndefined();
    // Taken as needed has no days at all.
    expect(parseMedication({ ...typed, times: [], every: every(2, "2026-01-05") }).every).toBeNull();
    expect(parseMedication({ ...typed, times: [] }).every).toBeUndefined();
  });

  it("is from 2 to 31 days, from a day of the calendar", () => {
    for (const days of [1, 32, 0, -2, 2.5, "2", undefined, NaN]) expect([days, refusal({ every: { days, first: day("2026-01-05") } })]).toEqual([days, "Pick from every 2 to every 31 days"]);
    for (const first of [NaN, null, undefined, 1.5, -1, "2026-01-05", 1e9]) expect([first, refusal({ every: { days: 2, first } })]).toEqual([first, "Every few days needs its first day"]);
    for (const other of ["62.519", 62.519, [], true]) expect(refusal({ every: other })).toMatch(/^Pick from every 2/);
  });

  it("is another one with other days or another first day", () => {
    const one = parseMedication({ ...typed, every: every(2, "2026-01-05") });
    expect(sameMedication(one, { ...one })).toBe(true);
    for (const other of [every(3, "2026-01-05"), every(2, "2026-01-06"), null, undefined]) expect(sameMedication(one, { ...one, every: other })).toBe(false);
    expect(sameMedication(parseMedication(typed), parseMedication({ ...typed, every: null }))).toBe(true);
  });

  it("counts the days of the calendar from its first day, and gives none before it", () => {
    expect(daysOf([few(2, "2026-01-07")], "2026-01-05T05:00Z", "2026-01-12T05:00Z")).toEqual(["2026-01-07 08:00", "2026-01-09 08:00", "2026-01-11 08:00"]);
    expect(daysOf([few(31, "2026-01-07", { times: [EIGHT, TWENTY] })], "2026-01-05T05:00Z", "2026-02-12T05:00Z")).toEqual(["2026-01-07 08:00", "2026-01-07 20:00", "2026-02-07 08:00", "2026-02-07 20:00"]);
    // Years later it still counts from the same day.
    expect(daysOf([few(3, "2016-02-29")], "2026-01-05T05:00Z", "2026-01-12T05:00Z")).toEqual(["2026-01-07 08:00", "2026-01-10 08:00"]);
  });

  it("goes over the turn of a year and a leap day", () => {
    expect(daysOf([few(2, "2027-12-30")], "2027-12-30T05:00Z", "2028-01-04T05:00Z")).toEqual(["2027-12-30 08:00", "2028-01-01 08:00", "2028-01-03 08:00"]);
    expect(daysOf([few(2, "2028-02-27")], "2028-02-27T05:00Z", "2028-03-04T05:00Z")).toEqual(["2028-02-27 08:00", "2028-02-29 08:00", "2028-03-02 08:00"]);
  });

  it("does not move when the clocks change: it counts days, not hours", () => {
    // Forward on March 8, back on November 1. At 0:00 and at 23:59, an hour
    // more or less would be another day.
    const times = [0, 1439];
    expect(daysOf([few(2, "2026-03-05", { times })], "2026-03-07T05:00Z", "2026-03-12T04:00Z")).toEqual(["2026-03-07 00:00", "2026-03-07 23:59", "2026-03-09 00:00", "2026-03-09 23:59", "2026-03-11 00:00", "2026-03-11 23:59"]);
    expect(daysOf([few(2, "2026-10-31", { times })], "2026-10-31T04:00Z", "2026-11-03T05:00Z")).toEqual(["2026-10-31 00:00", "2026-10-31 23:59", "2026-11-02 00:00", "2026-11-02 23:59"]);
    // 2:30 does not exist on March 8: that Dose is an hour later, on its day.
    expect(daysOf([few(2, "2026-03-06", { times: [150] })], "2026-03-08T05:00Z", "2026-03-11T04:00Z")).toEqual(["2026-03-08 03:30", "2026-03-10 02:30"]);
  });

  it("keeps to the days of its own time zone on a trip", () => {
    // 8:00 on Wednesday in Tokyo is 18:00 on Tuesday in New York.
    expect(due([few(2, "2026-01-07", { timeZone: "Asia/Tokyo" })], monday, monday + 5 * DAY)).toEqual(["2026-01-06T23:00", "2026-01-08T23:00"]);
  });

  it("says the same of one Dose whatever the times that are asked about", () => {
    const schedules = [few(3, "2026-03-05", { times: [0, 150, 1439] })];
    const found = dueIn(schedules, Date.UTC(2026, 2, 1), Date.UTC(2026, 2, 20));
    expect(found).toHaveLength(15);
    for (const { dueAt } of found) expect(dueIn(schedules, dueAt, dueAt + 1).map((d) => d.dueAt)).toEqual([dueAt]);
  });

  it("has a next Dose however far it is, and none after its end", () => {
    const next = (schedules: Schedule[], from = monday) => {
      const at = nextDueAt(schedules, from);
      return at === undefined ? undefined : new Date(at).toISOString().slice(0, 16);
    };
    expect(next([schedule()])).toBe("2026-01-05T13:00");
    expect(next([schedule({ days: [0] })], monday + 9 * HOUR)).toBe("2026-01-11T13:00");
    expect(next([few(31, "2026-01-05")], monday + 9 * HOUR)).toBe("2026-02-05T13:00");
    // The first day is years ahead.
    expect(next([few(2, "2031-01-06")])).toBe("2031-01-06T13:00");
    // The one in force ends before its next day, so the one after it counts.
    expect(next(startedAt([few(31, "2026-01-05")], { ...typed, times: [TWENTY] }, monday + 3 * DAY), monday + 9 * HOUR)).toBe("2026-01-09T01:00");
    expect(next(endedAt([few(31, "2026-01-05")], monday + 3 * DAY), monday + 9 * HOUR)).toBeUndefined();
    expect(next([schedule({ times: [], days: [] })])).toBeUndefined();
  });

  it("goes on counting through a change, from now or from tomorrow", () => {
    const at = monday + 9 * HOUR;
    const other = { amount: "20 mg", times: [TWENTY], days: [], every: every(2, "2026-01-05"), timeZone: NY };
    const days = (schedules: Schedule[]) => daysOf(schedules, "2026-01-05T05:00Z", "2026-01-10T05:00Z");
    // This morning's is as it was. From now on, this evening's comes too.
    expect(days(changedAt([few(2, "2026-01-05")], other, "now", at))).toEqual(["2026-01-05 08:00", "2026-01-05 20:00", "2026-01-07 20:00", "2026-01-09 20:00"]);
    expect(days(changedAt([few(2, "2026-01-05")], other, "tomorrow", at))).toEqual(["2026-01-05 08:00", "2026-01-07 20:00", "2026-01-09 20:00"]);
    // From every day to every other day: a day that both have counts once.
    expect(days(changedAt([schedule()], { ...other, times: [EIGHT] }, "tomorrow", at))).toEqual(["2026-01-05 08:00", "2026-01-07 08:00", "2026-01-09 08:00"]);
  });

  it("finds the first of its days from a day on", () => {
    const from = (first: string, on: string) => dayInTurn(every(3, first), day(on)) - day("2026-01-01");
    expect(["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"].map((on) => from("2026-01-05", on))).toEqual([4, 7, 7, 7]);
    expect(from("2026-02-01", "2026-01-05")).toBe(31);
  });
});

describe("a schedule that changes", () => {
  const now = Date.UTC(2026, 0, 5, 17, 20, 30);
  const next = { amount: "20 mg", times: [9 * 60], days: [1], timeZone: NY };

  it("ends the one before it where it starts", () => {
    expect(startedAt([schedule()], next, now)).toEqual([schedule({ until: now }), { ...next, from: now }]);
  });

  it("takes the place of one that had not started", () => {
    const tomorrow = nextDayIn(now, NY);
    const waiting = startedAt([schedule()], next, tomorrow);
    const again = { ...next, amount: "5 mg" };
    expect(startedAt(waiting, again, tomorrow)).toEqual([schedule({ until: tomorrow }), { ...again, from: tomorrow }]);
    expect(startedAt(waiting, again, now)).toEqual([schedule({ until: now }), { ...again, from: now }]);
    expect(endedAt(waiting, now)).toEqual([schedule({ until: now })]);
  });

  it("goes on as if one that has not started had never been asked for", () => {
    const tomorrow = nextDayIn(now, NY);
    const earlier = schedule({ until: now - DAY });
    const waiting = startedAt([earlier, schedule({ from: now - DAY })], next, tomorrow);
    expect(withoutWaiting(waiting, now)).toEqual([earlier, schedule({ from: now - DAY })]);
    // From the moment that it starts, it is the one in force.
    expect(withoutWaiting(waiting, tomorrow)).toEqual(waiting);
  });

  it("leaves one that ended before as it was", () => {
    const ended = schedule({ until: now - DAY });
    expect(endedAt([ended, schedule({ from: now - DAY })], now)).toEqual([ended, schedule({ from: now - DAY, until: now })]);
  });

  it("keeps the last of many", () => {
    let schedules = [schedule()];
    for (let i = 1; i <= 100; i++) schedules = startedAt(schedules, next, now + i * DAY);
    expect(schedules.length).toBeLessThan(100);
    expect(schedules.at(-1)).toEqual({ ...next, from: now + 100 * DAY });
  });

  it("starts tomorrow at the midnight of its own time zone, also where the clocks skip it", () => {
    expect(nextDayIn(now, NY)).toBe(Date.UTC(2026, 0, 6, 5));
    expect(nextDayIn(Date.UTC(2026, 0, 6, 4, 59), NY)).toBe(Date.UTC(2026, 0, 6, 5));
    expect(nextDayIn(Date.UTC(2026, 0, 6, 5), NY)).toBe(Date.UTC(2026, 0, 7, 5));
    // Chile goes forward at midnight on September 6, 2026: that day starts at 1:00.
    expect(nextDayIn(Date.UTC(2026, 8, 5, 15), "America/Santiago")).toBe(Date.UTC(2026, 8, 6, 4));
  });
});
