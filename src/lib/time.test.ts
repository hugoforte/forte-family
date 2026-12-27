import { afterEach, describe, expect, it } from "vitest";
import { dayOf } from "../../convex/lib/repeat";
import { agoText, dayText, deviceTimeZone, formatDate, formatDayNumber, formatWhenInYears, fromLocalInput, noonOf, sameClock, startOfDay, toLocalInput, zoneName } from "./time";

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

describe("the day of a time, in words", () => {
  const now = new Date(2026, 2, 10, 9, 0).getTime();
  it.each([
    [new Date(2026, 2, 10, 15, 30), "Today, 3:30 PM"],
    [new Date(2026, 2, 10, 0, 0), "Today, 12:00 AM"],
    [new Date(2026, 2, 10, 23, 59), "Today, 11:59 PM"],
    [new Date(2026, 2, 11, 0, 0), "Tomorrow, 12:00 AM"],
    [new Date(2026, 2, 9, 23, 59), "Yesterday, 11:59 PM"],
    [new Date(2026, 2, 8, 9, 0), "Sun, Mar 8, 9:00 AM · 2 days ago"],
    [new Date(2026, 2, 12, 9, 0), "Thu, Mar 12, 9:00 AM · in 2 days"],
    [new Date(2026, 3, 9, 9, 0), "Thu, Apr 9, 9:00 AM · in 30 days"],
    [new Date(2026, 3, 10, 9, 0), "Fri, Apr 10, 9:00 AM"],
    [new Date(2027, 0, 5, 9, 0), "Jan 5, 2027, 9:00 AM"],
  ])("%s is %s", (at, text) => {
    expect(dayText(at.getTime(), now).replace(/\s/g, " ")).toBe(text);
  });

  describe("on a device in", () => {
    const zone = process.env.TZ;
    afterEach(() => {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    });

    // One moment, 10:30 in the evening in Chicago.
    it.each([
      ["America/Chicago", "Today, 10:30 PM"],
      ["Europe/Stockholm", "Tomorrow, 5:30 AM"],
      ["Pacific/Honolulu", "Today, 6:30 PM"],
    ])("%s goes by the calendar there", (there, text) => {
      process.env.TZ = there;
      expect(deviceTimeZone()).toBe(there);
      const at = Date.UTC(2026, 0, 16, 4, 30);
      expect(dayText(at, at - 6 * 60 * 60_000).replace(/\s/g, " ")).toBe(text);
    });

    // The clocks go forward on March 8, 2026, so that day has 23 hours; and
    // back on November 1, which has 25.
    it("Chicago counts days, not hours, over a change of the clocks", () => {
      process.env.TZ = "America/Chicago";
      const said = (at: Date, from: Date) => dayText(at.getTime(), from.getTime()).replace(/\s/g, " ");
      expect(said(new Date(2026, 2, 8, 0, 15), new Date(2026, 2, 7, 23, 45))).toBe("Tomorrow, 12:15 AM");
      expect(said(new Date(2026, 2, 9, 0, 15), new Date(2026, 2, 7, 23, 45))).toBe("Mon, Mar 9, 12:15 AM · in 2 days");
      expect(said(new Date(2026, 2, 9, 9, 0), new Date(2026, 2, 8, 0, 30))).toBe("Tomorrow, 9:00 AM");
      expect(said(new Date(2026, 10, 2, 0, 15), new Date(2026, 9, 31, 23, 45))).toBe("Mon, Nov 2, 12:15 AM · in 2 days");
      expect(said(new Date(2026, 9, 31, 23, 45), new Date(2026, 10, 2, 0, 15))).toBe("Sat, Oct 31, 11:45 PM · 2 days ago");
    });

    it("Chicago keeps the time a Member picked, on both sides of a change of the clocks", () => {
      process.env.TZ = "America/Chicago";
      for (const when of ["2026-03-07T09:00", "2026-03-08T09:00", "2026-11-01T09:00", "2026-11-02T09:00"]) expect(toLocalInput(fromLocalInput(when))).toBe(when);
    });
  });
});

describe("a time zone", () => {
  it("is named by its place", () => {
    expect([zoneName("America/New_York"), zoneName("UTC"), zoneName("America/Argentina/Buenos_Aires")]).toEqual(["New York", "UTC", "Buenos Aires"]);
  });

  it("shows the same clock as another one only when it does all year", () => {
    const now = Date.UTC(2027, 0, 4);
    expect(sameClock("America/New_York", "America/Detroit", now)).toBe(true);
    // In winter alone.
    expect(sameClock("America/New_York", "America/Panama", now)).toBe(false);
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
