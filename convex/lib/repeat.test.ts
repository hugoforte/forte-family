import { describe, expect, it } from "vitest";
import { addDaysInZone, minutesOfDay, nextDue, stepFrom, weekdayOf, type Every } from "./repeat";

const NY = "America/New_York";

describe("stepFrom", () => {
  const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / (24 * 60 * 60_000);
  const dateOf = (number: number | undefined) => (number === undefined ? undefined : new Date(number * 24 * 60 * 60_000).toISOString().slice(0, 10));
  const steps = (first: string, every: Every, missing: "leave out" | "last of the month", of = [0, 1, 2, 3]) => of.map((n) => dateOf(missing === "leave out" ? stepFrom(day(first), every, n, missing) : stepFrom(day(first), every, n, missing)));

  it("is on each day, or on the same day of each week, month or year, whatever becomes of a missing one", () => {
    for (const missing of ["leave out", "last of the month"] as const) {
      expect(steps("2027-02-27", "day", missing)).toEqual(["2027-02-27", "2027-02-28", "2027-03-01", "2027-03-02"]);
      expect(steps("2027-12-28", "week", missing)).toEqual(["2027-12-28", "2028-01-04", "2028-01-11", "2028-01-18"]);
      expect(steps("2027-11-15", "month", missing)).toEqual(["2027-11-15", "2027-12-15", "2028-01-15", "2028-02-15"]);
      expect(steps("2027-06-01", "year", missing)).toEqual(["2027-06-01", "2028-06-01", "2029-06-01", "2030-06-01"]);
    }
  });

  // RFC 5545, 3.3.10: an "invalid date (e.g., February 30)" is "ignored".
  it("leaves out the months and the years without its day, when it is asked to", () => {
    expect(steps("2027-01-29", "month", "leave out")).toEqual(["2027-01-29", undefined, "2027-03-29", "2027-04-29"]);
    expect(steps("2028-01-29", "month", "leave out")).toEqual(["2028-01-29", "2028-02-29", "2028-03-29", "2028-04-29"]);
    expect(steps("2027-01-31", "month", "leave out", [1, 2, 3, 4, 5, 6])).toEqual([undefined, "2027-03-31", undefined, "2027-05-31", undefined, "2027-07-31"]);
    expect(steps("2028-02-29", "year", "leave out", [0, 1, 2, 3, 4])).toEqual(["2028-02-29", undefined, undefined, undefined, "2032-02-29"]);
  });

  it("takes the last day of a month without its day, when it is asked to, and goes back to its own", () => {
    expect(steps("2027-01-31", "month", "last of the month", [1, 2, 3, 11, 12, 13])).toEqual(["2027-02-28", "2027-03-31", "2027-04-30", "2027-12-31", "2028-01-31", "2028-02-29"]);
    expect(steps("2027-01-29", "month", "last of the month", [1, 13])).toEqual(["2027-02-28", "2028-02-29"]);
    expect(steps("2028-02-29", "year", "last of the month", [1, 2, 3, 4])).toEqual(["2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });
});

it("weekdayOf is 0 on a Sunday and 6 on a Saturday", () => {
  const sunday = Date.UTC(2027, 0, 3) / (24 * 60 * 60_000);
  expect([0, 1, 5, 6, 7].map((days) => weekdayOf(sunday + days))).toEqual([0, 1, 5, 6, 0]);
});

describe("addDaysInZone", () => {
  it("keeps the wall-clock time across a daylight saving change", () => {
    // 2026-03-07 18:00 in New York (EST, UTC-5); the clocks go forward on the 8th.
    const before = Date.UTC(2026, 2, 7, 23, 0);
    // 2026-03-08 18:00 EDT is 22:00 UTC.
    expect(addDaysInZone(before, 1, NY)).toBe(Date.UTC(2026, 2, 8, 22, 0));
    // And back in the fall: 2026-10-31 18:00 EDT to 2026-11-01 18:00 EST.
    expect(addDaysInZone(Date.UTC(2026, 9, 31, 22, 0), 1, NY)).toBe(Date.UTC(2026, 10, 1, 23, 0));
  });

  it("adds a week, and works in UTC", () => {
    expect(addDaysInZone(Date.UTC(2026, 0, 1, 9, 30), 7, "UTC")).toBe(Date.UTC(2026, 0, 8, 9, 30));
  });

  it("moves a time the clocks skip forward, never back", () => {
    // 2026-03-08 02:30 does not exist in New York; 03:30 EDT (07:30 UTC) does.
    expect(addDaysInZone(Date.UTC(2026, 2, 7, 7, 30), 1, NY)).toBe(Date.UTC(2026, 2, 8, 7, 30));
  });

  it("refuses a time zone it does not know", () => {
    expect(() => addDaysInZone(0, 1, "Not/AZone")).toThrow(/time zone/);
  });
});

describe("minutesOfDay", () => {
  it("reads the wall-clock time in the time zone", () => {
    expect(minutesOfDay(Date.UTC(2026, 0, 5, 23, 15), NY)).toBe(18 * 60 + 15);
  });
});

describe("nextDue", () => {
  const due = Date.UTC(2026, 0, 5, 23, 0); // a Monday, 18:00 in New York
  const six = 18 * 60;

  it("is one interval after the due time when that is still ahead", () => {
    expect(nextDue(due, "daily", NY, six, due - 1000)).toBe(Date.UTC(2026, 0, 6, 23, 0));
    expect(nextDue(due, "weekly", NY, six, due)).toBe(Date.UTC(2026, 0, 12, 23, 0));
  });

  it("skips the times already past, so a Chore confirmed late is not born overdue", () => {
    const threeDaysLate = Date.UTC(2026, 0, 8, 12, 0);
    expect(nextDue(due, "daily", NY, six, threeDaysLate)).toBe(Date.UTC(2026, 0, 8, 23, 0));
    expect(nextDue(due, "weekly", NY, six, Date.UTC(2026, 0, 20, 0, 0))).toBe(Date.UTC(2026, 0, 26, 23, 0));
  });

  it("catches up from a due time years ago in one step", () => {
    const longAgo = Date.UTC(2000, 0, 3, 23, 0);
    const now = Date.UTC(2026, 11, 20, 12, 0);
    expect(nextDue(longAgo, "daily", NY, six, now)).toBe(Date.UTC(2026, 11, 20, 23, 0));
  });

  it("returns to the Chore's own time after a night the clocks skipped it", () => {
    const stockholm = "Europe/Stockholm";
    const halfPastTwo = 2 * 60 + 30;
    // 2026-03-28 02:30 CET (01:30 UTC). The 29th has no 02:30: 03:30 CEST.
    let at = Date.UTC(2026, 2, 28, 1, 30);
    at = nextDue(at, "daily", stockholm, halfPastTwo, at);
    expect(at).toBe(Date.UTC(2026, 2, 29, 1, 30));
    at = nextDue(at, "daily", stockholm, halfPastTwo, at);
    // 2026-03-30 02:30 CEST is 00:30 UTC.
    expect(at).toBe(Date.UTC(2026, 2, 30, 0, 30));
  });

  it("keeps a midnight Chore on its own day where the clocks skip midnight", () => {
    const santiago = "America/Santiago";
    // Chile goes forward at 00:00 on 2026-09-06: midnight becomes 01:00.
    let at = Date.UTC(2026, 8, 5, 4, 0); // 2026-09-05 00:00 CLT (UTC-4)
    at = nextDue(at, "daily", santiago, 0, at);
    expect(at).toBe(Date.UTC(2026, 8, 6, 4, 0)); // 01:00 CLST, on the 6th
    at = nextDue(at, "daily", santiago, 0, at);
    expect(at).toBe(Date.UTC(2026, 8, 7, 3, 0)); // 00:00 CLST on the 7th
  });
});
