import { describe, expect, it } from "vitest";
import { fromLocalInput, toLocalInput } from "./time";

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
