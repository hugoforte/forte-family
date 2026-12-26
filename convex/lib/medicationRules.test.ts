import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { dueIn, endedAt, MAX_TIMES, nextDayIn, parseMedication, sameMedication, startedAt, withoutWaiting, type Schedule } from "./medicationRules";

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
