// When a repeating Chore is next due. Days are added on the wall clock of the
// time zone the Chore was set in, so a Chore due at 18:00 stays due at 18:00
// after the clocks change.
import { v, type Infer } from "convex/values";

export const REPEATS = ["never", "daily", "weekly"] as const;
export const repeatsValidator = v.union(...REPEATS.map((r) => v.literal(r)));
export type Repeats = Infer<typeof repeatsValidator>;
export const REPEATS_NAMES: Record<Repeats, string> = { never: "Once", daily: "Every day", weekly: "Every week" };

const DAYS: Record<Exclude<Repeats, "never">, number> = { daily: 1, weekly: 7 };

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      });
    } catch {
      throw new Error(`Not a time zone: ${timeZone}`);
    }
    formatters.set(timeZone, f);
  }
  return f;
}

export function isTimeZone(timeZone: string): boolean {
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

// The wall clock in the time zone at an instant, read as if it were UTC.
function wallAsUtc(at: number, timeZone: string): number {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(new Date(at))
      .map((p) => [p.type, Number(p.value)]),
  );
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

// How far the time zone is ahead of UTC at an instant, in milliseconds.
function offsetAt(at: number, timeZone: string): number {
  const whole = Math.floor(at / 1000) * 1000;
  return wallAsUtc(whole, timeZone) - whole;
}

export function addDaysInZone(at: number, days: number, timeZone: string): number {
  const ms = at % 1000;
  const wall = new Date(wallAsUtc(at - ms, timeZone));
  wall.setUTCDate(wall.getUTCDate() + days);
  const target = wall.getTime();
  // Two passes settle the offset on either side of a change.
  let guess = target - offsetAt(at, timeZone);
  guess = target - offsetAt(guess, timeZone);
  return guess + ms;
}

// The first due time after `after`, stepping from `due` by the repeat.
export function nextDue(due: number, repeats: Exclude<Repeats, "never">, timeZone: string, after: number): number {
  let next = addDaysInZone(due, DAYS[repeats], timeZone);
  // Bounded: a Chore left a few years unconfirmed still ends.
  for (let i = 0; next <= after && i < 5000; i++) next = addDaysInZone(next, DAYS[repeats], timeZone);
  return next;
}
