import { describe, expect, it } from "vitest";
import { asksWhatCame, changedParts, isOver } from "./visits";

// All made up.
const AT = new Date(2026, 2, 10, 15, 30).getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const visit = { kind: "dentist", with: "Dr. Alvarez", at: AT };

describe("a Visit", () => {
  it("is coming up until an hour after it began: they may be in the waiting room", () => {
    for (const now of [AT - DAY, AT - MIN, AT, AT + 59 * MIN]) expect(isOver(visit, now)).toBe(false);
    for (const now of [AT + HOUR, AT + DAY]) expect(isOver(visit, now)).toBe(true);
  });

  it("asks what came of it from then on for 30 days, unless it has a note", () => {
    for (const now of [AT - DAY, AT, AT + 59 * MIN]) expect(asksWhatCame(visit, now)).toBe(false);
    for (const now of [AT + HOUR, AT + 29 * DAY]) expect(asksWhatCame(visit, now)).toBe(true);
    // Also on the other side of a change of the clocks: until that day ends.
    expect(asksWhatCame(visit, new Date(2026, 3, 9, 23, 59).getTime())).toBe(true);
    expect(asksWhatCame(visit, new Date(2026, 3, 10, 0, 1).getTime())).toBe(false);
    expect(asksWhatCame({ ...visit, note: "No cavities." }, AT + DAY)).toBe(false);
  });
});

describe("what differs between two versions of a Visit", () => {
  it.each([
    [{ at: AT + DAY }, "when"],
    [{ note: "No cavities." }, "what came of it"],
    [{ kind: "doctor" }, "the kind"],
    [{ with: "Dr. Okafor", at: AT + DAY }, "with whom and when"],
    [{ kind: "doctor", with: "Dr. Okafor", at: AT + DAY, note: "All well." }, "the kind, with whom, when and what came of it"],
  ])("%j is said as %s", (change, words) => {
    expect(changedParts(visit, { ...visit, ...change })).toBe(words);
  });
});
