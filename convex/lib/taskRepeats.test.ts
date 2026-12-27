// When the next one of a Task that repeats is due. Every date is made up.
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { atMinutes } from "./repeat";
import { nextDay, parseRepeats, ruleFor, ruleOf, TASK_EVERY, type TaskEvery, type TaskRule } from "./taskRepeats";

const DAY = 24 * 60 * 60_000;
const NY = "America/New_York";
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
const dateOf = (number: number | undefined) => (number === undefined ? "none" : new Date(number * DAY).toISOString().slice(0, 10));
const clock = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
// "2027-01-04 09:00" on the wall in New York.
const at = (text: string, timeZone = NY) => atMinutes(day(text.slice(0, 10)), clock(text.slice(11)), timeZone);

const rule = (every: TaskEvery, firstDay: string, over: Partial<TaskRule> = {}): TaskRule => ({ every, from: "due", timeZone: NY, firstDay: day(firstDay), ...over });
type Asked = { rule: TaskRule; due: string; time?: string; now: string; how?: "done" | "skipped" };
const next = ({ rule, due, time, now, how = "done" }: Asked) => dateOf(nextDay(rule, { dueDay: day(due), dueMinutes: time === undefined ? undefined : clock(time) }, at(now, rule.timeZone), how));

// The days one after the other, each done on its day.
function each(of: TaskRule, first: string, count: number): string[] {
  const days = [first];
  while (days.length < count) days.push(next({ rule: of, due: days.at(-1)!, now: `${days.at(-1)} 12:00` }));
  return days;
}

describe("the next one of a Task that repeats", () => {
  it("is one step after the last, done on its day", () => {
    expect(each(rule("day", "2027-02-27"), "2027-02-27", 3)).toEqual(["2027-02-27", "2027-02-28", "2027-03-01"]);
    expect(each(rule("week", "2027-12-28"), "2027-12-28", 3)).toEqual(["2027-12-28", "2028-01-04", "2028-01-11"]);
    expect(each(rule("month", "2027-11-15"), "2027-11-15", 3)).toEqual(["2027-11-15", "2027-12-15", "2028-01-15"]);
    expect(each(rule("quarter", "2027-08-15"), "2027-08-15", 3)).toEqual(["2027-08-15", "2027-11-15", "2028-02-15"]);
    expect(each(rule("year", "2027-06-01"), "2027-06-01", 3)).toEqual(["2027-06-01", "2028-06-01", "2029-06-01"]);
  });

  it("is on the last day of a month without its day, and then on its own again", () => {
    expect(each(rule("month", "2027-01-31"), "2027-01-31", 5)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
    expect(each(rule("quarter", "2026-11-30"), "2026-11-30", 4)).toEqual(["2026-11-30", "2027-02-28", "2027-05-30", "2027-08-30"]);
    expect(each(rule("year", "2028-02-29"), "2028-02-29", 5)).toEqual(["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });

  it("is on Monday to Friday only, for each weekday", () => {
    // January 7, 2027, is a Thursday.
    expect(each(rule("weekday", "2027-01-07"), "2027-01-07", 4)).toEqual(["2027-01-07", "2027-01-08", "2027-01-11", "2027-01-12"]);
    // The first one may be on a Saturday; only the next ones are not.
    expect(next({ rule: rule("weekday", "2027-01-09"), due: "2027-01-09", now: "2027-01-09 10:00" })).toBe("2027-01-11");
    expect(next({ rule: rule("weekday", "2027-01-04"), due: "2027-01-04", now: "2027-01-08 10:00" })).toBe("2027-01-11");
  });

  it("is the first one after today when it was done late, however many were missed", () => {
    const fridays = rule("week", "2027-01-01");
    // Due on Friday, done on Monday: this Friday.
    expect(next({ rule: fridays, due: "2027-01-01", now: "2027-01-04 09:00" })).toBe("2027-01-08");
    // Done on a later Friday, which counts for that one.
    expect(next({ rule: fridays, due: "2027-01-01", now: "2027-01-22 09:00" })).toBe("2027-01-29");
    expect(next({ rule: rule("day", "2027-01-01"), due: "2027-01-01", now: "2027-01-05 09:00" })).toBe("2027-01-06");
    expect(next({ rule: rule("month", "2027-01-31"), due: "2027-01-31", now: "2027-04-02 09:00" })).toBe("2027-04-30");
    // Years late, over many months of each length.
    expect(next({ rule: rule("month", "2027-01-31"), due: "2027-01-31", now: "2047-02-10 09:00" })).toBe("2047-02-28");
    expect(next({ rule: rule("quarter", "2027-01-31"), due: "2027-01-31", now: "2047-02-10 09:00" })).toBe("2047-04-30");
    expect(next({ rule: rule("day", "2027-01-01"), due: "2027-01-01", now: "2047-02-10 09:00" })).toBe("2047-02-11");
    expect(next({ rule: rule("year", "2027-03-01"), due: "2027-03-01", now: "2047-02-10 09:00" })).toBe("2047-03-01");
  });

  it("is one step after its day, not after today, when it was done early", () => {
    expect(next({ rule: rule("week", "2027-01-08"), due: "2027-01-08", now: "2027-01-04 09:00" })).toBe("2027-01-15");
    expect(next({ rule: rule("month", "2027-01-31"), due: "2027-02-28", now: "2027-02-01 09:00" })).toBe("2027-03-31");
    expect(next({ rule: rule("weekday", "2027-01-08"), due: "2027-01-08", now: "2027-01-05 09:00" })).toBe("2027-01-11");
  });

  // As a Chore: its next time that is still ahead, so nothing is late from the start
  // and nothing is left out.
  it("with a time, is the next one whose time is still ahead", () => {
    const daily = rule("day", "2027-01-04");
    expect(next({ rule: daily, due: "2027-01-04", time: "18:00", now: "2027-01-04 18:30" })).toBe("2027-01-05");
    expect(next({ rule: daily, due: "2027-01-04", time: "18:00", now: "2027-01-05 09:00" })).toBe("2027-01-05");
    expect(next({ rule: daily, due: "2027-01-04", time: "18:00", now: "2027-01-05 18:00" })).toBe("2027-01-06");
    // Done after midnight.
    expect(next({ rule: daily, due: "2027-01-04", time: "23:00", now: "2027-01-05 00:30" })).toBe("2027-01-05");
    expect(next({ rule: daily, due: "2027-01-06", time: "18:00", now: "2027-01-04 09:00" })).toBe("2027-01-07");
    expect(next({ rule: rule("weekday", "2027-01-08"), due: "2027-01-08", time: "18:00", now: "2027-01-11 09:00" })).toBe("2027-01-11");
    expect(next({ rule: rule("weekday", "2027-01-08"), due: "2027-01-08", time: "18:00", now: "2027-01-11 18:30" })).toBe("2027-01-12");
  });

  // In New York the clocks go forward on March 14, 2027, at 2:00, and back on
  // November 7 at 2:00.
  it("keeps to the wall clock over both changes of the clocks", () => {
    const nights = rule("day", "2027-03-13");
    expect(next({ rule: nights, due: "2027-03-13", time: "02:30", now: "2027-03-13 02:31" })).toBe("2027-03-14");
    // That night has no 02:30: it is due at 03:30.
    expect(next({ rule: nights, due: "2027-03-13", time: "02:30", now: "2027-03-14 03:29" })).toBe("2027-03-14");
    expect(next({ rule: nights, due: "2027-03-13", time: "02:30", now: "2027-03-14 03:30" })).toBe("2027-03-15");
    expect(next({ rule: rule("day", "2027-11-06"), due: "2027-11-06", time: "01:30", now: "2027-11-07 01:29" })).toBe("2027-11-07");
    // The second time that the clock shows 01:15 it is past the first 01:30.
    const secondQuarter = at("2027-11-07 01:15") + 60 * 60_000;
    expect(dateOf(nextDay(rule("day", "2027-11-06"), { dueDay: day("2027-11-06"), dueMinutes: clock("01:30") }, secondQuarter, "done"))).toBe("2027-11-08");
    // Days without a time are days, however long each one is.
    expect(each(rule("day", "2027-03-13"), "2027-03-13", 3)).toEqual(["2027-03-13", "2027-03-14", "2027-03-15"]);
    expect(each(rule("week", "2027-10-31"), "2027-10-31", 3)).toEqual(["2027-10-31", "2027-11-07", "2027-11-14"]);
  });

  it("takes today from the time zone that it was set in", () => {
    // It is Tuesday in Kiritimati, and still Monday in New York.
    const now = at("2027-01-04 12:00");
    const daily = (timeZone: string) => dateOf(nextDay(rule("day", "2027-01-01", { timeZone }), { dueDay: day("2027-01-01") }, now, "done"));
    expect([daily(NY), daily("Pacific/Kiritimati")]).toEqual(["2027-01-05", "2027-01-06"]);
  });

  it("counted from the day it is done, is one step after today, early or late", () => {
    const haircut = rule("month", "2027-01-10", { from: "done" });
    expect(next({ rule: haircut, due: "2027-01-10", now: "2027-01-22 09:00" })).toBe("2027-02-22");
    expect(next({ rule: haircut, due: "2027-01-10", now: "2027-01-05 09:00" })).toBe("2027-02-05");
    expect(next({ rule: haircut, due: "2027-01-10", now: "2027-01-31 09:00" })).toBe("2027-02-28");
    expect(next({ rule: rule("weekday", "2027-01-04", { from: "done" }), due: "2027-01-04", now: "2027-01-08 09:00" })).toBe("2027-01-11");
    expect(next({ rule: rule("quarter", "2027-01-10", { from: "done" }), due: "2027-01-10", time: "18:00", now: "2027-01-22 09:00" })).toBe("2027-04-22");
  });

  it("skipped, is one step after its day, or after today when that is over", () => {
    const skip = (over: Partial<Asked> & Pick<Asked, "rule" | "now">) => next({ due: "2027-01-08", how: "skipped", ...over });
    expect(skip({ rule: rule("week", "2027-01-01"), now: "2027-01-04 09:00" })).toBe("2027-01-15");
    expect(skip({ rule: rule("week", "2027-01-01"), now: "2027-02-01 09:00" })).toBe("2027-02-05");
    expect(skip({ rule: rule("month", "2027-01-08", { from: "done" }), now: "2027-01-04 09:00" })).toBe("2027-02-08");
    expect(skip({ rule: rule("month", "2027-01-08", { from: "done" }), now: "2027-01-20 09:00" })).toBe("2027-02-20");
  });

  it("is none after the last day that a Task can have", () => {
    const last = 100_000;
    expect(nextDay({ ...rule("day", "2027-01-01"), firstDay: last }, { dueDay: last }, at("2027-01-01 09:00"), "done")).toBeUndefined();
    expect(nextDay({ ...rule("week", "2027-01-01"), firstDay: last - 7 }, { dueDay: last - 7 }, at("2027-01-01 09:00"), "done")).toBe(last);
  });
});

describe("what a rule may hold", () => {
  const refusal = (raw: unknown) => {
    try {
      parseRepeats(raw);
    } catch (err) {
      return (err as ConvexError<string>).data;
    }
    return "no refusal";
  };

  it("is one of the words, a day to count from and a time zone, and nothing else is kept", () => {
    for (const every of TASK_EVERY) expect(parseRepeats({ every, from: "done", timeZone: NY, more: "not kept" })).toEqual({ every, from: "done", timeZone: NY });
    for (const every of [undefined, null, "", "hour", "constructor", 7]) expect([every, refusal({ every, from: "due", timeZone: NY })]).toEqual([every, "That is not how often a Task repeats"]);
    expect(refusal({ every: "day", from: "birth", timeZone: NY })).toBe("A repeat counts from the due day or from the day it is done");
    for (const timeZone of [undefined, "Not/AZone", 5]) expect(refusal({ every: "day", from: "due", timeZone })).toBe("That is not a time zone");
    expect(refusal("week")).toBe("Expected an object");
  });

  it("counts from the day that a person gave it, and anew once they give another day or another rule", () => {
    const monthly = rule("month", "2027-01-31");
    const february = { dueDay: day("2027-02-28") };
    const was = { rule: monthly, ...february };
    const first = (...args: Parameters<typeof ruleFor>) => dateOf(ruleFor(...args).firstDay);
    expect(first(monthly, february)).toBe("2027-02-28");
    expect(first(monthly, february, was)).toBe("2027-01-31");
    expect(first(monthly, { dueDay: day("2027-02-27") }, was)).toBe("2027-02-27");
    expect(first({ ...monthly, every: "year" }, february, was)).toBe("2027-02-28");
    expect(first(monthly, february, { ...was, rule: { ...monthly, from: "done" } })).toBe("2027-02-28");
  });

  // As rows are whose version was taken back.
  it("is none when the row has a word that this code does not know", () => {
    const row = { every: "week", from: "due", timeZone: NY, firstDay: 5 };
    expect(ruleOf(row)).toEqual(row);
    expect(ruleOf({ ...row, every: "fortnight" })).toBeUndefined();
    expect(ruleOf({ ...row, from: "birth" })).toBeUndefined();
    expect(ruleOf({ ...row, timeZone: "Not/AZone" })).toBeUndefined();
  });
});
