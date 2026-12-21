import { describe, expect, it } from "vitest";
import { addDaysInZone, nextDue } from "./repeat";

const NY = "America/New_York";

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

  it("refuses a time zone it does not know", () => {
    expect(() => addDaysInZone(0, 1, "Not/AZone")).toThrow(/time zone/);
  });
});

describe("nextDue", () => {
  const due = Date.UTC(2026, 0, 5, 23, 0); // a Monday, 18:00 in New York

  it("is one interval after the due time when that is still ahead", () => {
    expect(nextDue(due, "daily", NY, due - 1000)).toBe(Date.UTC(2026, 0, 6, 23, 0));
    expect(nextDue(due, "weekly", NY, due)).toBe(Date.UTC(2026, 0, 12, 23, 0));
  });

  it("skips the times already past, so a Chore confirmed late is not born overdue", () => {
    const threeDaysLate = Date.UTC(2026, 0, 8, 12, 0);
    expect(nextDue(due, "daily", NY, threeDaysLate)).toBe(Date.UTC(2026, 0, 8, 23, 0));
    expect(nextDue(due, "weekly", NY, Date.UTC(2026, 0, 20, 0, 0))).toBe(Date.UTC(2026, 0, 26, 23, 0));
  });
});
