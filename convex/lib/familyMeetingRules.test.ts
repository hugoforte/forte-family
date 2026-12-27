import { describe, expect, it } from "vitest";
import { END, endOf, following, GO_ON_MS, goesOn, IMPROVE, isUnderWay, MAX_LINE_TEXT, mayChangeLine, parseLine, parseLineKey, SILENT_MS, START, type LineViewer, type Stop } from "./familyMeetingRules";

const NOW = Date.UTC(2027, 0, 3, 23);

describe("a Family Meeting", () => {
  it("is under way until somebody ends it, or until nothing happened in it for six hours", () => {
    expect(isUnderWay({ lastChangeAt: NOW }, NOW)).toBe(true);
    expect(isUnderWay({ lastChangeAt: NOW - SILENT_MS + 1 }, NOW)).toBe(true);
    expect(isUnderWay({ lastChangeAt: NOW - SILENT_MS }, NOW)).toBe(false);
    expect(isUnderWay({ lastChangeAt: NOW, endedAt: NOW }, NOW)).toBe(false);
  });

  it("was over when somebody ended it, or else when the last thing happened", () => {
    expect(endOf({ lastChangeAt: NOW - 5, endedAt: NOW })).toBe(NOW);
    expect(endOf({ lastChangeAt: NOW - 5 })).toBe(NOW - 5);
  });

  it("is gone on with for half an hour after somebody ended it", () => {
    expect(goesOn({ endedAt: NOW - GO_ON_MS + 1 }, NOW)).toBe(true);
    expect(goesOn({ endedAt: NOW - GO_ON_MS }, NOW)).toBe(false);
    expect(goesOn({}, NOW)).toBe(false);
  });
});

describe("what comes next", () => {
  const stops: Stop[] = [
    { key: "c", isTalked: false },
    { key: "a", isTalked: false },
    { key: "b", isTalked: true },
    { key: "d", isTalked: false },
  ];

  it("is the next one that still waits, then how to improve, then the end", () => {
    const way = [START];
    while (way.at(-1) !== END) way.push(following(stops, way.at(-1)!));
    expect(way).toEqual(["", "a", "c", "d", IMPROVE, END]);
    expect(following(stops, END)).toBe(END);
  });

  it("is found from a place that is gone, and with nothing on the agenda", () => {
    expect(following(stops, "bb")).toBe("c");
    expect(following([], START)).toBe(IMPROVE);
    expect(following([{ key: "a", isTalked: true }], START)).toBe(IMPROVE);
  });
});

describe("a line", () => {
  it("is one line, however it was typed", () => {
    expect(parseLine({ kind: "minute", text: "  We   try\n it " })).toEqual({ kind: "minute", text: "We try it" });
    expect(parseLine({ kind: "decision", text: "Bed at nine", more: 1 })).toEqual({ kind: "decision", text: "Bed at nine" });
  });

  it("is refused when it is empty, too long or neither of the two, without a word of it", () => {
    for (const text of [undefined, "", " \n ", 7]) expect(() => parseLine({ kind: "minute", text })).toThrow("Write something first");
    expect(parseLine({ kind: "minute", text: "a".repeat(MAX_LINE_TEXT) }).text).toHaveLength(MAX_LINE_TEXT);
    expect(() => parseLine({ kind: "minute", text: "a".repeat(MAX_LINE_TEXT + 1) })).toThrow("That is too long: at most 500 characters");
    expect(() => parseLine({ kind: "pie", text: "Pie" })).toThrow("Say whether it is a Decision");
  });

  it("has a key that a phone made", () => {
    const key = "0b5f1a52-8a68-4a5c-9a0e-3f3a1f0c2d11";
    expect(parseLineKey(key)).toBe(key);
    for (const wrong of [undefined, 7, "", "short", "With Words In It", "a".repeat(41)]) expect(() => parseLineKey(wrong)).toThrow("key must be an id");
  });

  it("is changed by whoever wrote it, whoever leads and the Parents, and after the Meeting by the Parents", () => {
    const viewer = (over: Partial<LineViewer>): LineViewer => ({ memberId: "sam", isParent: false, mayWrite: true, isLeading: false, ...over });
    const table: [string, LineViewer, boolean, boolean][] = [
      ["whoever wrote it", viewer({}), true, false],
      ["a sibling", viewer({ memberId: "robin" }), false, false],
      ["a sibling who leads", viewer({ memberId: "robin", isLeading: true }), true, false],
      ["a Parent", viewer({ memberId: "pat", isParent: true }), true, true],
      ["whoever wrote it, at See now", viewer({ mayWrite: false }), false, false],
      ["whoever leads, at See now", viewer({ memberId: "robin", isLeading: true, mayWrite: false }), false, false],
    ];
    for (const [who, them, during, after] of table) expect([who, mayChangeLine(them, { addedBy: "sam" }, true), mayChangeLine(them, { addedBy: "sam" }, false)]).toEqual([who, during, after]);
    // One of a Member who left is nobody's.
    expect(mayChangeLine(viewer({}), {}, true)).toBe(false);
  });
});
