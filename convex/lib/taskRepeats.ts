// How a Task repeats: the rule by which the next one gets its day once this one
// is done or skipped. Only one is open at a time, and nothing is kept of those
// to come. Free of the database, so the form shows the same day that the backend
// writes (tasks.ts).
import { ConvexError } from "convex/values";
import { isDay } from "./calendarRules";
import { asObject } from "./parse";
import { atMinutes, dayOf, isTimeZone, stepFrom, weekdayOf, type Every } from "./repeat";

export const TASK_EVERY = ["day", "weekday", "week", "month", "quarter", "year"] as const;
export type TaskEvery = (typeof TASK_EVERY)[number];
export const EVERY_NAMES: Record<TaskEvery, string> = {
  day: "Every day",
  weekday: "Every weekday (Monday to Friday)",
  week: "Every week",
  month: "Every month",
  quarter: "Every 3 months",
  year: "Every year",
};

// The next one is so long after the day this one was due, or after the day it
// is done, for a filter or a haircut.
export const COUNTED_FROM = ["due", "done"] as const;
export type CountedFrom = (typeof COUNTED_FROM)[number];

// What a person picks. The time zone says which day is today, and is that of the
// due time when there is one.
export type TaskRepeats = { every: TaskEvery; from: CountedFrom; timeZone: string };
// With the day that the steps are counted from, so that the 31st is back after a
// shorter month.
export type TaskRule = TaskRepeats & { firstDay: number };

// So many done ones stay for each rule: with every day, the last month of them.
export const KEPT_DONE = 30;

export function parseRepeats(raw: unknown): TaskRepeats {
  const o = asObject(raw);
  const every = TASK_EVERY.find((one) => one === o.every);
  if (!every) throw new ConvexError("That is not how often a Task repeats");
  const from = COUNTED_FROM.find((one) => one === o.from);
  if (!from) throw new ConvexError("A repeat counts from the due day or from the day it is done");
  if (typeof o.timeZone !== "string" || !isTimeZone(o.timeZone)) throw new ConvexError("That is not a time zone");
  return { every, from, timeZone: o.timeZone };
}

// The rule that a Task gets when it is due so. Its steps are counted from the day
// that a person gave it, so from this one, unless the Task `was` due on it and
// repeated in the same way before.
export function ruleFor({ every, from, timeZone }: TaskRepeats, due: { dueDay?: number; timeZone?: string }, was?: { rule: TaskRule; dueDay?: number }): TaskRule {
  if (due.dueDay === undefined) throw new ConvexError("A Task that repeats needs a due day");
  const isAsBefore = was !== undefined && was.dueDay === due.dueDay && was.rule.every === every && was.rule.from === from;
  return { every, from, timeZone: due.timeZone ?? timeZone, firstDay: isAsBefore ? was.rule.firstDay : due.dueDay };
}

// The rule in a row. The database holds strings, and one that this code does not
// know is of a later version that was taken back: that Task does not repeat, and
// its row stays as it is.
export function ruleOf({ every, from, timeZone, firstDay }: { every: string; from: string; timeZone: string; firstDay: number }): TaskRule | undefined {
  const [knownEvery, knownFrom] = [TASK_EVERY.find((one) => one === every), COUNTED_FROM.find((one) => one === from)];
  return knownEvery && knownFrom && isTimeZone(timeZone) ? { every: knownEvery, from: knownFrom, timeZone, firstDay } : undefined;
}

// The steps of repeat.ts that each is made of, and the most days in one.
const STEPS: Record<Exclude<TaskEvery, "weekday">, { every: Every; count: number; days: number }> = {
  day: { every: "day", count: 1, days: 1 },
  week: { every: "week", count: 1, days: 7 },
  month: { every: "month", count: 1, days: 31 },
  quarter: { every: "month", count: 3, days: 92 },
  year: { every: "year", count: 1, days: 366 },
};

// The first day of the rule, counted from `first`, that is after `after` and for
// which `isAhead` says yes.
function firstAfter(every: TaskEvery, first: number, after: number, isAhead: (day: number) => boolean = () => true): number {
  if (every === "weekday") {
    let day = after + 1;
    while ([0, 6].includes(weekdayOf(day)) || !isAhead(day)) day++;
    return day;
  }
  const { every: unit, count, days } = STEPS[every];
  const dayAt = (steps: number) => stepFrom(first, unit, steps * count, "last of the month");
  // Close to it at once, and never past it: no step is longer than `days`.
  let steps = Math.max(1, Math.floor((after - first) / days));
  while (dayAt(steps) <= after || !isAhead(dayAt(steps))) steps++;
  return dayAt(steps);
}

// The day of the next one when a Task due on this day is done or skipped now, or
// undefined when that is further away than a Task can be due.
//
// Counted from the due day, those missed are left out: the next one is after
// today, or, with a time, the first whose moment is still ahead, as for a Chore.
export function nextDay({ every, from, timeZone, firstDay }: TaskRule, { dueDay, dueMinutes }: { dueDay: number; dueMinutes?: number }, now: number, how: "done" | "skipped"): number | undefined {
  const today = dayOf(now, timeZone);
  const nextOne = () => {
    if (from === "done") {
      const last = how === "done" ? today : Math.max(today, dueDay);
      return firstAfter(every, last, last);
    }
    if (dueMinutes === undefined) return firstAfter(every, firstDay, Math.max(today, dueDay));
    return firstAfter(every, firstDay, Math.max(today - 1, dueDay), (day) => atMinutes(day, dueMinutes, timeZone) > now);
  };
  const day = nextOne();
  return isDay(day) ? day : undefined;
}
