import { describe, expect, it } from "vitest";
import { agoText, formatWhenInYears, fromLocalInput, toLocalInput } from "./time";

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
