// When a repeating Chore is next due. Each due time is the Chore's own
// time of day on the wall clock of the time zone it was set in, so a Chore
// due at 18:00 stays due at 18:00 after the clocks change. A time the clocks
// skip that night moves forward (02:30 becomes 03:30), and the next night is
// back at 02:30.
import { v, type Infer } from "convex/values";

export const REPEATS = ["never", "daily", "weekly"] as const;
export const repeatsValidator = v.union(...REPEATS.map((r) => v.literal(r)));
export type Repeats = Infer<typeof repeatsValidator>;
export const REPEATS_NAMES: Record<Repeats, string> = { never: "Once", daily: "Every day", weekly: "Every week" };

const DAYS: Record<Exclude<Repeats, "never">, number> = { daily: 1, weekly: 7 };
const DAY_MS = 24 * 60 * 60 * 1000;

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

// The wall clock in the time zone at an instant (whole seconds), read as if
// it were UTC.
function wallAsUtc(at: number, timeZone: string): number {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(new Date(Math.floor(at / 1000) * 1000))
      .map((p) => [p.type, Number(p.value)]),
  );
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

// How far the time zone is ahead of UTC at an instant, in milliseconds.
function offsetAt(at: number, timeZone: string): number {
  const whole = Math.floor(at / 1000) * 1000;
  return wallAsUtc(whole, timeZone) - whole;
}

// The instants the wall clock shows `wall` (a wall-clock time read as UTC), the
// first one first: two in the hour the clocks go back, none in the hour they skip.
function instantsOf(wall: number, timeZone: string): number[] {
  const candidates = new Set([offsetAt(wall - DAY_MS, timeZone), offsetAt(wall + DAY_MS, timeZone)].map((o) => wall - o));
  return [...candidates].filter((t) => wallAsUtc(t, timeZone) === wall).sort((a, b) => a - b);
}

// The instant the wall clock shows `wall`: of two, the first; of none, the time
// as many minutes past the skip as `wall` was into it.
function instantOf(wall: number, timeZone: string): number {
  const [first] = instantsOf(wall, timeZone);
  if (first !== undefined) return first;
  // Skipped: read with the offset before the skip, which lands after it.
  return wall - offsetAt(wall - DAY_MS, timeZone);
}

// The minutes past midnight the wall clock shows at an instant.
export function minutesOfDay(at: number, timeZone: string): number {
  const wall = wallAsUtc(at, timeZone);
  return Math.floor((wall % DAY_MS) / 60000);
}

// The calendar day the wall clock shows at an instant, as a number that is one
// more for the next day, however long the clocks made this one.
export function dayOf(at: number, timeZone: string): number {
  return Math.floor(wallAsUtc(at, timeZone) / DAY_MS);
}

// The instant so many minutes past midnight on a calendar day, by the day's
// number (dayOf).
export function atMinutes(day: number, minutes: number, timeZone: string): number {
  return instantOf(day * DAY_MS + minutes * 60_000, timeZone);
}

// Every instant at which the wall clock shows so many minutes past midnight on
// that day: one, or two where the clocks go back over it, or none where they skip it.
export function momentsAt(day: number, minutes: number, timeZone: string): number[] {
  return instantsOf(day * DAY_MS + minutes * 60_000, timeZone);
}

// The same wall-clock time `days` days later.
export function addDaysInZone(at: number, days: number, timeZone: string): number {
  return instantOf(wallAsUtc(at, timeZone) + days * DAY_MS, timeZone) + (at % 1000);
}

// The first due time after `after`: `minutes` past midnight on the day
// `repeats` steps after `due`'s day, or on a later step.
export function nextDue(
  due: number,
  repeats: Exclude<Repeats, "never">,
  timeZone: string,
  minutes: number,
  after: number,
): number {
  const step = DAYS[repeats] * DAY_MS;
  const dueDay = Math.floor(wallAsUtc(due, timeZone) / DAY_MS) * DAY_MS;
  const at = (day: number) => instantOf(day + minutes * 60000, timeZone);
  // Jump close by arithmetic, then step: a Chore unconfirmed for years still
  // lands on the next time ahead.
  const behind = Math.floor((after - due) / step) - 1;
  let day = dueDay + Math.max(1, behind) * step;
  while (at(day) <= after) day += step;
  return at(day);
}
