import { describe, expect, it } from "vitest";
import { dayOf } from "../../convex/lib/repeat";
import { agoText, deviceTimeZone, formatDate, formatDayNumber, formatWhenInYears, fromLocalInput, noonOf, startOfDay, toLocalInput } from "./time";

describe("calendar days", () => {
  const now = new Date(2026, 2, 10, 9, 0).getTime();

  it("begin at midnight on this device, over a change of the clocks and a month too", () => {
    expect(startOfDay(now, 0)).toBe(new Date(2026, 2, 10).getTime());
    expect(startOfDay(now, 9)).toBe(new Date(2026, 2, 1).getTime());
    expect(startOfDay(now, 69)).toBe(new Date(2025, 11, 31).getTime());
    expect(startOfDay(now, -1)).toBe(new Date(2026, 2, 11).getTime());
  });

  it("have a number that says the same day everywhere in the app", () => {
    const day = dayOf(now, deviceTimeZone());
    expect(noonOf(day)).toBe(new Date(2026, 2, 10, 12).getTime());
    expect(formatDayNumber(day)).toBe("Mar 10");
  });

  it("say their year when it is not this one", () => {
    expect(formatDate(now, now)).toBe("Mar 10");
    expect(formatDate(startOfDay(now, 69), now)).toBe("Dec 31, 2025");
  });
});

describe("how long ago", () => {
  const now = new Date(2026, 2, 10, 9, 0).getTime();
  it.each([
    [new Date(2026, 2, 10, 9, 0), "just now"],
    [new Date(2026, 2, 10, 8, 55), "5 min ago"],
    [new Date(2026, 2, 10, 0, 5), "8 h ago"],
    [new Date(2026, 2, 9, 23, 0), "yesterday"],
    [new Date(2026, 2, 9, 0, 1), "yesterday"],
    [new Date(2026, 2, 4, 21, 0), "6 days ago"],
    [new Date(2026, 1, 1, 9, 0), "Feb 1, 2026"],
    // A time a little ahead of this device's clock.
    [new Date(2026, 2, 10, 9, 1), "just now"],
    [new Date(2026, 2, 10, 15, 0), "Tue, Mar 10, 3:00 PM"],
  ])("%s is %s", (at, text) => {
    expect(agoText(at.getTime(), now).replace(/\s/g, " ")).toBe(text);
  });

  it("says the year of a time when it is not this one", () => {
    expect(formatWhenInYears(new Date(2026, 0, 15, 8, 0).getTime(), now).replace(/\s/g, " ")).toBe("Thu, Jan 15, 8:00 AM");
    expect(formatWhenInYears(new Date(2024, 0, 15, 8, 0).getTime(), now).replace(/\s/g, " ")).toBe("Jan 15, 2024, 8:00 AM");
  });
});

describe("datetime-local values", () => {
  it("round-trips a time through the input's local format, to the minute", () => {
    const at = new Date(2026, 0, 5, 18, 30).getTime();
    expect(toLocalInput(at)).toBe("2026-01-05T18:30");
    expect(fromLocalInput("2026-01-05T18:30")).toBe(at);
  });

  it("reads an empty input as no time", () => {
    expect(fromLocalInput("")).toBeUndefined();
    expect(toLocalInput(undefined)).toBe("");
  });
});
