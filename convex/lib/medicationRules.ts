// What a Medication (glossary) may hold, and when its Doses are due. Free of
// the database, so the app shares it. No message here repeats what was typed:
// a refusal is logged, and what is in Health never is (ADR-0012).
//
// Nothing here checks an amount, or says when a Dose may be taken: the app
// keeps a list and gives no advice.
import { ConvexError } from "convex/values";
import { atMinutes, dayOf, isTimeZone } from "./repeat";

export const MAX_NAME = 100;
export const MAX_AMOUNT = 100;
export const MAX_TIMES = 6;
// How many of a Medication's schedules are kept, the last ones.
const MAX_SCHEDULES = 20;

// The days of the week as numbers, from Sunday.
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

// Every so many days, counted on the calendar from a first day: its number
// (dayOf), which is the same date on any clock.
export type EveryFew = { days: number; first: number };
const MIN_EVERY = 2;
export const MAX_EVERY = 31;
// Later than any day that someone means, in the year 2243.
const MAX_DAY = 100_000;

// When it is taken and how much. No times: as needed.
export type Timing = {
  amount?: string;
  // Minutes past midnight, on the clock of its time zone.
  times: number[];
  // The days of the week, and none where `every` says the days. So an app from
  // before that never shows "Every day" for it, and saves none. What it does
  // show: forApp (medications.ts).
  days: number[];
  every?: EveryFew;
  timeZone: string;
};
// remind: whether each Dose has a Reminder. Absent from what an app from before
// Reminders sends, and then a new Medication has none and another one stays as
// it is.
// every: null where the days of the week say it. Absent from what an app from
// before it sends, which may not change a Medication that has it.
export type MedicationFields = Omit<Timing, "every"> & { name: string; every?: EveryFew | null; remind?: boolean };
type Sent = Omit<MedicationFields, "name">;
// When a change of the amount or the times starts: at once, or with the next
// day, so that today's Doses stay as they are.
export type Starts = "now" | "tomorrow";
// How long after it was due a Dose can still be marked, or its mark taken back.
export const CHANGES_FOR = 3 * 24 * 60 * 60_000;
// A Timing from one instant to another. A Medication has one after the other,
// so that a change never says something else of a Dose that was already due.
export type Schedule = Timing & { from: number; until?: number };

export const isAsNeeded = ({ times }: Pick<Timing, "times">): boolean => times.length === 0;

// "Every other day", or "Every 3 days".
export const everyText = (days: number): string => (days === 2 ? "Every other day" : `Every ${days} days`);

export function parseMedication(raw: Record<string, unknown>): MedicationFields {
  const name = typeof raw.name === "string" ? oneLine(raw.name) : "";
  if (name === "") throw new ConvexError("A Medication needs a name");
  if (name.length > MAX_NAME) throw new ConvexError(`A Medication's name is at most ${MAX_NAME} characters`);
  const amount = parseAmount(raw.amount);
  const times = parseNumbers(raw.times, 24 * 60, "A Medication's times are times of a day");
  if (times.length > MAX_TIMES) throw new ConvexError(`A Medication has at most ${MAX_TIMES} times a day`);
  const every = raw.every === undefined ? undefined : times.length === 0 ? null : parseEvery(raw.every);
  const days = times.length === 0 || every ? [] : parseNumbers(raw.days, 7, "A Medication's days are days of the week");
  if (times.length > 0 && !every && days.length === 0) throw new ConvexError("Pick at least one day of the week");
  if (typeof raw.timeZone !== "string" || raw.timeZone.length > 64 || !isTimeZone(raw.timeZone)) {
    throw new ConvexError("A Medication's times need a time zone");
  }
  if (raw.remind !== undefined && typeof raw.remind !== "boolean") throw new ConvexError("A Medication's Reminder is on or off");
  return { name, amount, times, days, every, timeZone: raw.timeZone, remind: raw.remind };
}

function parseEvery(raw: unknown): EveryFew | null {
  if (raw === null) return null;
  const { days, first } = Object(raw) as Partial<Record<keyof EveryFew, unknown>>;
  if (typeof days !== "number" || !Number.isInteger(days) || days < MIN_EVERY || days > MAX_EVERY) throw new ConvexError(`Pick from every ${MIN_EVERY} to every ${MAX_EVERY} days`);
  if (typeof first !== "number" || !Number.isInteger(first) || first < 0 || first > MAX_DAY) throw new ConvexError("Every few days needs its first day");
  return { days, first };
}

const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");

function parseAmount(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") throw new ConvexError("A Medication's amount is text");
  const amount = oneLine(raw);
  if (amount.length > MAX_AMOUNT) throw new ConvexError(`A Medication's amount is at most ${MAX_AMOUNT} characters`);
  return amount === "" ? undefined : amount;
}

// Whole numbers from 0 up to a limit, each once and in order.
function parseNumbers(raw: unknown, below: number, refusal: string): number[] {
  if (!Array.isArray(raw) || !raw.every((n) => Number.isInteger(n) && n >= 0 && n < below)) throw new ConvexError(refusal);
  return [...new Set(raw as number[])].sort((a, b) => a - b);
}

export const timingOf = ({ amount, times, days, every, timeZone }: Sent): Timing => ({ amount, times, days, every: every ?? undefined, timeZone });

export const sameDays = (a: Pick<Sent, "days" | "every">, b: Pick<Sent, "days" | "every">): boolean =>
  a.days.join() === b.days.join() && a.every?.days === b.every?.days && a.every?.first === b.every?.first;

export function sameTiming(a: Sent, b: Sent): boolean {
  return a.amount === b.amount && a.timeZone === b.timeZone && a.times.join() === b.times.join() && sameDays(a, b);
}

// Whether a Medication stays the same with what was sent for it.
export const sameMedication = (now: MedicationFields, sent: MedicationFields): boolean =>
  now.name === sent.name && sameTiming(now, sent) && (sent.remind === undefined || now.remind === sent.remind);

// The schedules with the last one ended at an instant, and without any that
// had not started by then.
export function endedAt(schedules: Schedule[], at: number): Schedule[] {
  return schedules.filter((s) => s.from < at).map((s) => (s.until === undefined || s.until > at ? { ...s, until: at } : s));
}

// The schedules once another one starts at an instant.
export function startedAt(schedules: Schedule[], next: Sent, at: number): Schedule[] {
  return [...endedAt(schedules, at), { ...timingOf(next), from: at }].slice(-MAX_SCHEDULES);
}

// The schedules without one that has not started by now, as if it had never
// been asked for: another one takes its place.
export function withoutWaiting(schedules: Schedule[], now: number): Schedule[] {
  const started = schedules.filter((s) => s.from <= now);
  return started.length === schedules.length ? schedules : started.map((s, i) => (i === started.length - 1 ? { ...s, until: undefined } : s));
}

// The midnight that ends this day, on the clock of each of these time zones:
// that of a place far to the east is in the middle of today.
export const nextDayIn = (at: number, ...timeZones: string[]): number => Math.max(...timeZones.map((timeZone) => atMinutes(dayOf(at, timeZone) + 1, 0, timeZone)));

const MINUTE = 60_000;
// Since when a Medication that is added now has Doses: from this minute, or
// from the one that it is approved in. What was due before is not. A Dose at
// this very minute is still ahead.
export const addedFrom = (now: number): number => Math.ceil(now / MINUTE) * MINUTE - MINUTE;

// Whether an edit changes when it is taken or how much: a new name, or a
// Reminder turned on or off, does not, and counts at once. One that waits for
// tomorrow can also be made to start now.
export function restarts(schedules: Schedule[], next: Sent, starts: Starts, now: number): boolean {
  const last = schedules[schedules.length - 1];
  return !sameTiming(last, next) || (starts === "now" && last.from > now);
}

// The schedules after an edit. The form shows the days that come of it before
// it is saved.
export function changedAt(schedules: Schedule[], next: Sent, starts: Starts, now: number): Schedule[] {
  if (!restarts(schedules, next, starts, now)) return schedules;
  const before = withoutWaiting(schedules, now);
  // Tomorrow on both clocks, where it goes over to another one.
  return startedAt(before, next, starts === "now" ? now : nextDayIn(now, next.timeZone, before[before.length - 1].timeZone));
}

// The first of its days from a day on, by their numbers.
export const dayInTurn = ({ days, first }: EveryFew, from: number): number => first + Math.ceil(Math.max(0, from - first) / days) * days;

// A Dose that is due, by the instant that names it: what a schedule gives for
// one instant stays the same, so a mark finds its Dose again.
export type Due = { dueAt: number; amount?: string; timeZone: string };

// The Doses due from one instant on and before another, soonest first.
export function dueIn(schedules: Schedule[], from: number, until: number): Due[] {
  return schedules.flatMap((s) => {
    const first = Math.max(from, s.from);
    const end = Math.min(until, s.until ?? until);
    if (first >= end || isAsNeeded(s)) return [];
    const found: Due[] = [];
    const { every } = s;
    const start = dayOf(first, s.timeZone);
    const lastDay = dayOf(end, s.timeZone);
    for (let day = every ? dayInTurn(every, start) : start; day <= lastDay; day += every ? every.days : 1) {
      // Day 0 was a Thursday.
      if (!every && !s.days.includes((day + 4) % 7)) continue;
      let last = -Infinity;
      // Where the clocks skip an hour, a time in it moves past the ones after
      // it, or onto one of them. A millisecond keeps those two Doses.
      const instants = s.times.map((minutes) => atMinutes(day, minutes, s.timeZone)).sort((a, b) => a - b);
      for (const instant of instants) {
        const dueAt = Math.max(instant, last + 1);
        last = dueAt;
        if (dueAt >= first && dueAt < end) found.push({ dueAt, amount: s.amount, timeZone: s.timeZone });
      }
    }
    return found;
  });
}

// When the first Dose from an instant on is due, however far that is.
export function nextDueAt(schedules: Schedule[], from: number): number | undefined {
  for (const s of schedules) {
    const start = Math.max(from, s.from);
    const day = dayOf(start, s.timeZone);
    // Its times on the first of its days can have passed: then the next one.
    const last = s.every ? dayInTurn(s.every, day) + s.every.days : day + 7;
    const [next] = dueIn([s], start, atMinutes(last + 1, 0, s.timeZone));
    if (next) return next.dueAt;
  }
  return undefined;
}
