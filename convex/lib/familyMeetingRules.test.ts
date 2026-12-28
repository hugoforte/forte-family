import { describe, expect, it } from "vitest";
import { END, endOf, following, GO_ON_MS, goesOn, IMPROVE, isFixedPlace, isUnderWay, LOOK_BACK, lookBackSince, MAX_LINE_TEXT, mayChangeLine, parseLine, parseLineKey, SILENT_MS, START, WEEK, type LineViewer, type Stop } from "./familyMeetingRules";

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

  it("looks back at the one of last week also when a small one was held since, and not at the one before", () => {
    const daysAgo = (days: number) => NOW - days * 24 * 60 * 60 * 1000;
    const isLookedAt = (days: number, last: number) => daysAgo(days) >= lookBackSince(daysAgo(last), NOW);
    expect([7, 8, 9].map((days) => isLookedAt(days, 6))).toEqual([true, true, true]);
    expect(isLookedAt(14, 7)).toBe(false);
    expect(isLookedAt(14, 0)).toBe(false);
    // After a holiday: the last one, and a small one that came right after it.
    expect(isLookedAt(30, 30)).toBe(true);
    expect(isLookedAt(30, 29)).toBe(true);
    expect(isLookedAt(37, 30)).toBe(false);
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
    // After what the last Meeting agreed on comes the first one that waits.
    expect(following(stops, LOOK_BACK)).toBe(following(stops, START));
    expect(following([{ key: "0", isTalked: false }], LOOK_BACK)).toBe("0");
    expect(following([{ key: "a", isTalked: true }], START)).toBe(IMPROVE);
  });

  it("is the week ahead after all that somebody brought, when there is something in it", () => {
    const way = [START];
    while (way.at(-1) !== END) way.push(following(stops, way.at(-1)!, true));
    expect(way).toEqual(["", "a", "c", "d", WEEK, IMPROVE, END]);
    expect(following([], LOOK_BACK, true)).toBe(WEEK);
    expect(following([], START, true)).toBe(WEEK);
    // Also from there when nothing is left in it.
    expect(following(stops, WEEK)).toBe(IMPROVE);
    expect(following([], IMPROVE, true)).toBe(END);
  });

  it("is written under at three places besides the Agenda Items", () => {
    expect([LOOK_BACK, WEEK, IMPROVE, END, START, "a"].filter(isFixedPlace)).toEqual([LOOK_BACK, WEEK, IMPROVE]);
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

  it("is changed by whoever wrote it and the Parents, and after the Meeting by the Parents", () => {
    const viewer = (over: Partial<LineViewer>): LineViewer => ({ memberId: "sam", isParent: false, mayWrite: true, ...over });
    const table: [string, LineViewer, boolean, boolean][] = [
      ["whoever wrote it", viewer({}), true, false],
      ["a sibling", viewer({ memberId: "robin" }), false, false],
      ["a Parent", viewer({ memberId: "pat", isParent: true }), true, true],
      ["whoever wrote it, at See now", viewer({ mayWrite: false }), false, false],
    ];
    for (const [who, them, during, after] of table) expect([who, mayChangeLine(them, { addedBy: "sam" }, true), mayChangeLine(them, { addedBy: "sam" }, false)]).toEqual([who, during, after]);
    // One of a Member who left is nobody's.
    expect(mayChangeLine(viewer({}), {}, true)).toBe(false);
  });
});
