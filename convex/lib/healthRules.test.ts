import { describe, expect, it } from "vitest";
import { demoObservations } from "../seedData";
import { worksOut } from "./healthRules";
import { OBSERVATION_KINDS, type ObservationFields } from "./observationRules";
import { KG_PER_LB } from "./trainingRules";
import { dayOf } from "./repeat";

// All values are made up.
const NY = "America/New_York";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 25, 20, 0);
const TODAY = NOW / DAY - 20 / 24;

const at = (ago: number, value: number, over: Partial<ObservationFields> = {}): ObservationFields => ({ at: NOW - ago * DAY, value, ...over });
// One value a day: the last is today's, or as many days ago as `ago`.
const daily = (values: number[], ago = 0) => values.map((value, i) => at(ago + values.length - 1 - i, value));
const steady = (n: number, value = 60) => Array.from({ length: n }, () => value);
const look = (observations: ObservationFields[], over: Partial<Parameters<typeof worksOut>[0]> = {}) =>
  worksOut({ kind: "pulse", isChild: false, timeZone: "UTC", now: NOW, ...over }, observations);
const sides = (observations: ObservationFields[], over?: Parameters<typeof look>[1]) =>
  look(observations, over).alerts.map(({ part, side, from, to }) => `${part} ${side} ${from - TODAY} to ${to - TODAY}`);

// A pulse that has been 60 for a long time, and what it did since.
const since = (...values: number[]) => daily([...steady(80), ...values]);

describe("a Baseline", () => {
  it("is there once 14 days have a value, not at 13", () => {
    expect(look(daily(steady(13))).baseline).toBeUndefined();
    expect(look(daily(steady(14))).baseline).toEqual({ value: { low: 60, high: 60 } });
    expect(look([]).baseline).toBeUndefined();
  });

  it("counts days with a value, wherever the gaps are", () => {
    const everySixth = (n: number) => Array.from({ length: n }, (_, i) => at(i * 6, 60));
    expect(look(everySixth(13)).baseline).toBeUndefined();
    expect(look(everySixth(14)).baseline).toBeDefined();
  });

  it("does not take several values on one day for several days", () => {
    const thrice = Array.from({ length: 13 }, (_, i) => [0, 1, 2].map((n) => at(i, 60, { at: NOW - i * DAY - n * HOUR }))).flat();
    expect(thrice).toHaveLength(39);
    expect(look(thrice).baseline).toBeUndefined();
  });

  it("is the middle 80% of the days", () => {
    // 50 to 70, each on one day, in an order that does not matter.
    const values = Array.from({ length: 21 }, (_, i) => 50 + ((i * 8) % 21));
    expect(look(daily(values)).baseline).toEqual({ value: { low: 52, high: 68 } });
  });

  it("takes a value between two days where the middle 80% ends there", () => {
    const { low, high } = look(daily(Array.from({ length: 14 }, (_, i) => i * 10))).baseline!.value;
    expect([low, high]).toEqual([expect.closeTo(13), expect.closeTo(117)]);
  });

  it("looks back 90 days, today included", () => {
    expect(look([...daily(steady(13)), at(89, 60)]).baseline).toBeDefined();
    expect(look([...daily(steady(13)), at(90, 60)]).baseline).toBeUndefined();
  });

  it("leaves out what is dated after today", () => {
    expect(look([...daily(steady(13)), at(-1, 60)]).baseline).toBeUndefined();
  });

  it("hardly moves for one wild value", () => {
    const usual = Array.from({ length: 40 }, (_, i) => 58 + (i % 5));
    const wild = usual.with(20, 300);
    expect(look(daily(usual)).baseline).toEqual({ value: { low: 58, high: 62 } });
    expect(look(daily(wild)).baseline).toEqual({ value: { low: 58, high: 62 } });
  });

  it("does not depend on the order the Observations come in", () => {
    const values = daily([...Array.from({ length: 40 }, (_, i) => 55 + ((i * 7) % 10)), 80, 81, 82]);
    expect(look(values.toReversed())).toEqual(look(values));
  });

  it("is there for each kind but a Height, and not for what grows with a Child", () => {
    const having = (isChild: boolean) => Object.keys(OBSERVATION_KINDS).filter((kind) => look(daily(steady(30)), { kind, isChild }).baseline);
    expect(having(false)).toEqual(["weight", "bodyFat", "bloodPressure", "pulse", "sleep"]);
    expect(having(true)).toEqual(["bloodPressure", "pulse", "sleep"]);
    expect(look(daily(steady(30)), { kind: "constructor" }).baseline).toBeUndefined();
  });
});

describe("the value of a day", () => {
  const onOneDay = (kind: string, ...values: number[]) => look(values.map((value, i) => at(0, value, { at: NOW - i * HOUR })), { kind }).days;

  it("is the middle one of several, so a slip does not count", () => {
    expect(onOneDay("pulse", 60, 300, 62)).toEqual([{ day: TODAY, value: 62 }]);
    expect(onOneDay("pulse", 60, 63)).toEqual([{ day: TODAY, value: 61.5 }]);
  });

  it("is the longest for Sleep, so a nap does not shorten the night", () => {
    expect(onOneDay("sleep", 40, 470)).toEqual([{ day: TODAY, value: 470 }]);
  });

  it("takes each number of a blood pressure on its own", () => {
    const three = [at(0, 118, { second: 80 }), at(0, 140, { second: 76 }), at(0, 120, { second: 78 })];
    expect(look(three, { kind: "bloodPressure" }).days).toEqual([{ day: TODAY, value: 120, second: 78 }]);
  });
});

describe("an Alert", () => {
  it("comes on the third day outside the Baseline, not on the second", () => {
    expect(sides(since(75, 75))).toEqual([]);
    expect(sides(since(75, 75, 75))).toEqual(["value above -2 to 0"]);
    expect(sides(since(45, 45, 45))).toEqual(["value below -2 to 0"]);
    expect(look(since(75, 75, 75)).alerts[0].usual).toEqual({ low: 60, high: 60 });
  });

  it("says each day it has lasted", () => {
    expect(sides(since(75, 80, 76, 90, 75))).toEqual(["value above -4 to 0"]);
  });

  it("is over on the first day back in the Baseline", () => {
    expect(sides(since(75, 75, 75, 75, 60))).toEqual([]);
  });

  it("needs the days on one side", () => {
    expect(sides(since(75, 45, 75))).toEqual([]);
    expect(sides(since(45, 75, 75, 75))).toEqual(["value above -2 to 0"]);
  });

  it("needs one day after the other, without a gap", () => {
    expect(sides([...daily(steady(60), 10), at(3, 75), at(1, 75), at(0, 75)])).toEqual([]);
    expect(sides([...daily(steady(60), 20), at(14, 75), at(7, 75), at(0, 75)])).toEqual([]);
    expect(sides([...daily(steady(60), 10), at(4, 75), at(2, 75), at(1, 75), at(0, 75)])).toEqual(["value above -2 to 0"]);
  });

  it("does not take several values on one day for several days", () => {
    const today = [0, 1, 2, 3].map((n) => at(0, 75, { at: NOW - n * HOUR }));
    expect(sides([...daily(steady(60), 1), ...today])).toEqual([]);
  });

  it("stands while today has no value yet, and is gone a day later", () => {
    const till = (ago: number) => daily([...steady(80), 75, 75, 75], ago);
    expect(sides(till(1))).toEqual(["value above -3 to -1"]);
    expect(sides(till(2))).toEqual([]);
  });

  it("does not come from one wild value, on whichever of the three days", () => {
    for (const days of [[300, 60, 60], [60, 300, 60], [60, 60, 300]]) expect(sides(since(...days))).toEqual([]);
    // Nor from one among the other values of each day.
    const thrice = [0, 1, 2].flatMap((ago) => [60, 300, 61].map((value, n) => at(ago, value, { at: NOW - ago * DAY - n * HOUR })));
    expect(sides([...daily(steady(60), 3), ...thrice])).toEqual([]);
  });

  it("does not come from values that are all the same", () => {
    expect(sides(daily(steady(90)))).toEqual([]);
  });

  // The Baseline of a value that never moves is that one value.
  it.each([
    ["weight", 70, 0.5],
    ["bodyFat", 22, 0.5],
    ["pulse", 60, 3],
    ["sleep", 450, 30],
  ])("leaves out a difference that a device makes by itself: %s", (kind, usual, least) => {
    const moved = (by: number) => daily([...steady(80, usual), usual + by, usual + by, usual + by]);
    expect(sides(moved(least), { kind })).toEqual([]);
    expect(sides(moved(-least), { kind })).toEqual([]);
    expect(sides(moved(least + 0.1), { kind })).toEqual(["value above -2 to 0"]);
    expect(sides(moved(-least - 0.1), { kind })).toEqual(["value below -2 to 0"]);
  });

  it("does not come from too few days", () => {
    // With 14 days there is a Baseline, but three of them are too large a part
    // of it to be outside.
    expect(look(daily([...steady(11), 75, 75, 75])).baseline).toBeDefined();
    for (let before = 0; before < 19; before++) expect([before, sides(daily([...steady(before), 75, 75, 75]))]).toEqual([before, []]);
    expect(sides(daily([...steady(27), 75, 75, 75]))).toEqual(["value above -2 to 0"]);
  });

  it("ends when a new level has become the usual one", () => {
    const lasting = (n: number) => sides(daily([...steady(80), ...steady(n, 75)]));
    expect(lasting(8)).toEqual(["value above -7 to 0"]);
    expect(lasting(20)).toEqual([]);
  });

  it("does not come for what grows: a Height, and a Child's Weight and Body fat", () => {
    const grown = daily([...steady(80, 40), 45, 45, 45]);
    expect(sides(grown, { kind: "weight" })).toHaveLength(1);
    expect(sides(grown, { kind: "weight", isChild: true })).toEqual([]);
    expect(sides(grown, { kind: "bodyFat", isChild: true })).toEqual([]);
    expect(sides(grown, { kind: "height" })).toEqual([]);
    expect(sides(since(75, 75, 75), { isChild: true })).toHaveLength(1);
  });

  it("judges the two numbers of a blood pressure each on its own", () => {
    const pressures = (...last: [number, number][]) => [
      ...daily(steady(80, 118), last.length).map((o) => ({ ...o, second: 76 })),
      ...last.map(([value, second], i) => at(last.length - 1 - i, value, { second })),
    ];
    const kind = "bloodPressure";
    expect(look(pressures([118, 76]), { kind }).baseline).toEqual({ value: { low: 118, high: 118 }, second: { low: 76, high: 76 } });
    expect(sides(pressures([135, 76], [135, 76], [135, 76]), { kind })).toEqual(["value above -2 to 0"]);
    expect(sides(pressures([118, 90], [118, 90], [118, 90]), { kind })).toEqual(["second above -2 to 0"]);
    expect(sides(pressures([135, 90], [135, 90], [135, 90]), { kind })).toEqual(["value above -2 to 0", "second above -2 to 0"]);
    // Each number outside on some of the days only.
    expect(sides(pressures([135, 76], [118, 90], [135, 76]), { kind })).toEqual([]);
    // As much as a cuff differs from itself, and a little more.
    expect(sides(pressures([121, 79], [121, 79], [121, 79]), { kind })).toEqual([]);
    expect(sides(pressures([122, 76], [122, 76], [122, 76]), { kind })).toEqual(["value above -2 to 0"]);
  });

  it("is the same for one who weighs in pounds: what they typed is stored in kilograms", () => {
    const typed = (pounds: number[]) => daily(pounds.map((lb) => Math.round(lb * KG_PER_LB * 1000) / 1000));
    const usual = Array.from({ length: 80 }, (_, i) => 150 + (i % 3));
    expect(sides(typed([...usual, 152.5, 152.5, 152.5]), { kind: "weight" })).toEqual([]);
    expect(sides(typed([...usual, 154, 154, 154]), { kind: "weight" })).toEqual(["value above -2 to 0"]);
  });
});

describe("the made-up Family of a preview", () => {
  const alerts = (email: Parameters<typeof demoObservations>[0], kind: string) => {
    const { baseline, alerts } = look(demoObservations(email, NOW).filter((o) => o.kind === kind), { kind });
    return [baseline !== undefined, alerts.map(({ side, from, to }) => [side, to - from + 1])];
  };
  it("shows a Baseline with an Alert, one without, and a kind with too few days", () => {
    expect(alerts("e2e-parent@example.org", "pulse")).toEqual([true, [["above", 4]]]);
    expect(alerts("robin@example.org", "sleep")).toEqual([true, []]);
    expect(alerts("e2e-parent@example.org", "weight")).toEqual([false, []]);
  });
});

describe("a day", () => {
  it("is one of the Member's own clock, not of UTC", () => {
    // 20:00 and 23:30 on one evening in New York are two dates in UTC.
    const evening = [Date.UTC(2026, 11, 25, 1, 0), Date.UTC(2026, 11, 25, 4, 30)].map((t) => ({ at: t, value: 60 }));
    expect(look(evening, { timeZone: NY }).days).toHaveLength(1);
    // 18:00 and 20:00 on one evening in New York.
    const across = [Date.UTC(2026, 11, 24, 23, 0), Date.UTC(2026, 11, 25, 1, 0)].map((t) => ({ at: t, value: 60 }));
    expect(look(across, { timeZone: NY }).days).toHaveLength(1);
    expect(look(across, { timeZone: "UTC" }).days).toHaveLength(2);
  });

  it("starts at midnight for the Member, for which day is today too", () => {
    const threeDays = daily([...steady(80), 75, 75, 75], 1);
    // The last value is from Dec 24, 20:00 UTC. At 04:00 UTC on Dec 26 it is
    // still Dec 25 in New York.
    const now = Date.UTC(2026, 11, 26, 4, 0);
    expect(look(threeDays, { now, timeZone: NY }).alerts).toHaveLength(1);
    expect(look(threeDays, { now, timeZone: "UTC" }).alerts).toEqual([]);
  });

  it.each([
    ["short", "forward", Date.UTC(2026, 2, 8), 5, 4],
    ["long", "back", Date.UTC(2026, 10, 1), 4, 5],
  ])("is as %s as the clocks make it when they go %s", (_, __, midnight, before, after) => {
    // 00:10 on the day itself, 23:50 on it, and 00:10 on the day after.
    const [start, end, next] = [midnight + before * HOUR + 10 * MINUTE, midnight + DAY + after * HOUR - 10 * MINUTE, midnight + DAY + after * HOUR + 10 * MINUTE];
    const [first, last, following] = [start, end, next].map((t) => dayOf(t, NY));
    expect(last).toBe(first);
    expect(following).toBe(first + 1);
  });

  it("follows the one before when the clocks change between them", () => {
    // 06:00 each day in New York: 23 hours apart on March 8, 2026.
    const six = (d: number) => Date.UTC(2026, 2, d, d < 8 ? 11 : 10, 0);
    const mornings = Array.from({ length: 40 }, (_, i) => ({ at: six(9 - i), value: i < 3 ? 75 : 60 }));
    const { alerts, days } = look(mornings, { timeZone: NY, now: six(9) + HOUR });
    expect(days).toHaveLength(40);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].to - alerts[0].from).toBe(2);
  });
});
