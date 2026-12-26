import { describe, expect, it } from "vitest";
import { addDaysInZone, atMinutes, minutesOfDay, momentsAt, nextDue } from "./repeat";

const NY = "America/New_York";

describe("momentsAt", () => {
  const day = (year: number, month: number, date: number) => Date.UTC(year, month, date) / (24 * 60 * 60_000);

  it("is one moment, two in the hour that comes again, and none in the hour that is skipped", () => {
    // 2027-03-14 and 2027-11-07 in New York.
    expect(momentsAt(day(2027, 2, 14), 90, NY)).toEqual([Date.UTC(2027, 2, 14, 6, 30)]);
    expect(momentsAt(day(2027, 2, 14), 150, NY)).toEqual([]);
    expect(momentsAt(day(2027, 10, 7), 90, NY)).toEqual([Date.UTC(2027, 10, 7, 5, 30), Date.UTC(2027, 10, 7, 6, 30)]);
    expect(momentsAt(day(2027, 10, 7), 150, NY)).toEqual([Date.UTC(2027, 10, 7, 7, 30)]);
    // The clocks of Lord Howe Island move by half an hour.
    expect(momentsAt(day(2027, 3, 4), 105, "Australia/Lord_Howe")).toHaveLength(2);
    expect(momentsAt(day(2027, 3, 4), 125, "Australia/Lord_Howe")).toHaveLength(1);
  });

  it("has the moment of atMinutes first", () => {
    for (const minutes of [60, 90, 150]) expect(momentsAt(day(2027, 10, 7), minutes, NY)[0]).toBe(atMinutes(day(2027, 10, 7), minutes, NY));
  });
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
