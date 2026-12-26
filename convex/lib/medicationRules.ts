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

// When it is taken and how much. No times: as needed.
export type Timing = {
  amount?: string;
  // Minutes past midnight, on the clock of its time zone.
  times: number[];
  days: number[];
  timeZone: string;
};
// remind: whether each Dose has a Reminder. Absent from what an app from before
// Reminders sends, and then a new Medication has none and another one stays as
// it is.
export type MedicationFields = Timing & { name: string; remind?: boolean };
// A Timing from one instant to another. A Medication has one after the other,
// so that a change never says something else of a Dose that was already due.
export type Schedule = Timing & { from: number; until?: number };

export const isAsNeeded = ({ times }: Pick<Timing, "times">): boolean => times.length === 0;

export function parseMedication(raw: Record<string, unknown>): MedicationFields {
  const name = typeof raw.name === "string" ? oneLine(raw.name) : "";
  if (name === "") throw new ConvexError("A Medication needs a name");
  if (name.length > MAX_NAME) throw new ConvexError(`A Medication's name is at most ${MAX_NAME} characters`);
  const amount = parseAmount(raw.amount);
  const times = parseNumbers(raw.times, 24 * 60, "A Medication's times are times of a day");
  if (times.length > MAX_TIMES) throw new ConvexError(`A Medication has at most ${MAX_TIMES} times a day`);
  const days = times.length === 0 ? [] : parseNumbers(raw.days, 7, "A Medication's days are days of the week");
  if (times.length > 0 && days.length === 0) throw new ConvexError("Pick at least one day of the week");
  if (typeof raw.timeZone !== "string" || raw.timeZone.length > 64 || !isTimeZone(raw.timeZone)) {
    throw new ConvexError("A Medication's times need a time zone");
  }
  if (raw.remind !== undefined && typeof raw.remind !== "boolean") throw new ConvexError("A Medication's Reminder is on or off");
  return { name, amount, times, days, timeZone: raw.timeZone, remind: raw.remind };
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

export const timingOf = ({ amount, times, days, timeZone }: Timing): Timing => ({ amount, times, days, timeZone });

export function sameTiming(a: Timing, b: Timing): boolean {
  return a.amount === b.amount && a.timeZone === b.timeZone && a.times.join() === b.times.join() && a.days.join() === b.days.join();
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
export function startedAt(schedules: Schedule[], next: Timing, at: number): Schedule[] {
  return [...endedAt(schedules, at), { ...timingOf(next), from: at }].slice(-MAX_SCHEDULES);
}

// The schedules without one that has not started by now, as if it had never
// been asked for: another one takes its place.
export function withoutWaiting(schedules: Schedule[], now: number): Schedule[] {
  const started = schedules.filter((s) => s.from <= now);
  return started.length === schedules.length ? schedules : started.map((s, i) => (i === started.length - 1 ? { ...s, until: undefined } : s));
}

// The midnight that ends this day, on the clock of a time zone.
export const nextDayIn = (at: number, timeZone: string): number => atMinutes(dayOf(at, timeZone) + 1, 0, timeZone);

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
    for (let day = dayOf(first, s.timeZone); day <= dayOf(end, s.timeZone); day++) {
      // Day 0 was a Thursday.
      if (!s.days.includes((day + 4) % 7)) continue;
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
