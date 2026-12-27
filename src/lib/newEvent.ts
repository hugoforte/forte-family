// What is typed in the form of a new Event, as its inputs hold it, and what the app
// is asked for with it (convex/lib/calendarAsks.ts). The form of an Event that is there
// has the same inputs (changedEvent.ts). Times are those of a clock on the wall all the
// way: only the day to show afterwards is by a moment.
import type { WallTime } from "../../convex/lib/calendarAsks";
import type { Every } from "../../convex/lib/calendarRepeats";
import { dayOf, minutesOfDay, momentsAt } from "../../convex/lib/repeat";
import { fromDateInput, toDateInput } from "./time";

export type TypedTimes = {
  allDay: boolean;
  // "2027-01-06T16:00", as a datetime-local input holds it, for one with times.
  starts: string;
  ends: string;
  // "2027-01-06", as a date input holds it, for one that lasts all day.
  firstDay: string;
  lastDay: string;
};
export type TypedRepeats = {
  every: "never" | Every;
  endsBy: "day" | "times";
  // "2027-03-30", as a date input holds it.
  until: string;
  times: string;
};
export type TypedEvent = TypedTimes & {
  // Only of a new Event: one that is there is changed alone.
  repeats: TypedRepeats;
  title: string;
  place: string;
  notes: string;
  // Empty until one is picked.
  calendarId: string;
  memberIds: string[];
  // Only in a form where the whole Family has to be picked as well: whether it is.
  // Everywhere else, nobody by name means the whole Family.
  isForAll?: boolean;
};

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;
const HOUR = 60;
const MORNING = 9 * HOUR;

// The minutes on the wall since day 0, only to count with: no moment in time.
type Wall = number;
const wallOf = ({ day, minutes }: WallTime): Wall => day * DAY_MINUTES + minutes;
const toInput = (wall: Wall): string => new Date(wall * MINUTE_MS).toISOString().slice(0, 16);
const dateOf = (input: string): string => input.slice(0, 10);
const clockOf = (input: string): string => input.slice(11);
export const wallInput = (time: WallTime): string => toInput(wallOf(time));

function wallTime(input: string): WallTime | undefined {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(input)) return undefined;
  const at = Date.parse(`${input.slice(0, 16)}Z`) / MINUTE_MS;
  return Number.isNaN(at) ? undefined : { day: Math.floor(at / DAY_MINUTES), minutes: at % DAY_MINUTES };
}
const wall = (input: string): Wall | undefined => {
  const time = wallTime(input);
  return time && wallOf(time);
};

// An empty form for an hour from a time on.
function blankFrom(time: WallTime, calendarId: string): TypedEvent {
  const starts = wallOf(time);
  const date = toDateInput(time.day);
  return { title: "", allDay: false, starts: toInput(starts), ends: toInput(starts + HOUR), firstDay: date, lastDay: date, repeats: { every: "never", endsBy: "day", until: "", times: "" }, place: "", notes: "", calendarId, memberIds: [] };
}

// One for a day: from the next hour when that is today, or else from the morning.
export function blankEvent(day: number, now: number, zone: string, calendarId: string): TypedEvent {
  const nextHour = (Math.floor(minutesOfDay(now, zone) / HOUR) + 1) * HOUR;
  return blankFrom({ day, minutes: day === dayOf(now, zone) ? Math.min(nextHour, DAY_MINUTES - HOUR) : MORNING }, calendarId);
}

// One from a moment on, by the clock there. Its calendar and whom it is for are not
// picked yet.
export const blankEventAt = (at: number, zone: string): TypedEvent => ({ ...blankFrom({ day: dayOf(at, zone), minutes: minutesOfDay(at, zone) }, ""), isForAll: false });

// Whether nobody is picked, where that is not the whole Family.
export const isForNobodyYet = ({ memberIds, isForAll }: Pick<TypedEvent, "memberIds" | "isForAll">): boolean => isForAll === false && memberIds.length === 0;

// Whom it starts for: a Child's as their own, which asks nobody.
export const startsFor = (viewer: { _id: string; role: string }, blank: TypedEvent): TypedEvent => (viewer.role === "child" ? { ...blank, memberIds: [viewer._id] } : blank);

// Another start, or another first day: the end goes along, so that the Event stays
// as long as it was.
export function withStarts<T extends TypedTimes>(typed: T, value: string): T {
  if (typed.allDay) {
    const [before, after, last] = [typed.firstDay, value, typed.lastDay].map(fromDateInput);
    if (after === undefined || last === undefined) return { ...typed, firstDay: value };
    return { ...typed, firstDay: value, lastDay: toDateInput(before === undefined ? Math.max(after, last) : last + after - before) };
  }
  const [before, after, ends] = [typed.starts, value, typed.ends].map(wall);
  if (after === undefined || ends === undefined) return { ...typed, starts: value };
  const moved = before === undefined ? (ends > after ? ends : after + HOUR) : ends + after - before;
  return { ...typed, starts: value, ends: toInput(moved) };
}

// From times to whole days, or back. The days go along, and the times wait.
export function withAllDay<T extends TypedTimes>(typed: T, allDay: boolean): T {
  if (allDay) {
    const [starts, ends] = [wall(typed.starts), wall(typed.ends)];
    // One that ends at midnight is not on the day after.
    const lastDay = starts !== undefined && ends !== undefined && ends > starts ? dateOf(toInput(ends - 1)) : dateOf(typed.ends);
    return { ...typed, allDay, firstDay: dateOf(typed.starts), lastDay };
  }
  const on = (date: string, input: string) => (date === "" || input === "" ? "" : `${date}T${clockOf(input)}`);
  const [starts, ends] = [on(typed.firstDay, typed.starts), on(typed.lastDay, typed.ends)];
  const [from, to] = [wall(starts), wall(ends)];
  const isBefore = from !== undefined && to !== undefined && (to <= from || to % DAY_MINUTES === 0);
  return { ...typed, allDay, starts, ends: isBefore ? toInput(to + DAY_MINUTES) : ends };
}

// The Event that the app is asked for. A time that is missing is left out, and
// parseAsked says so.
export function askedFrom(typed: Omit<TypedEvent, "calendarId" | "repeats">, timeZone: string) {
  const { title, place, notes, memberIds } = typed;
  const when = typed.allDay
    ? { firstDay: fromDateInput(typed.firstDay), lastDay: fromDateInput(typed.lastDay) }
    : { start: wallTime(typed.starts), end: wallTime(typed.ends), timeZone };
  return { title, place, notes, when, memberIds };
}

// How it is asked to repeat: with the one end that is picked, also when something is typed
// for the other. An end that is missing is left out, and parseRepeats says so.
export function repeatsFrom({ every, endsBy, until, times }: TypedRepeats): { every: Every; until?: number; times?: number } | undefined {
  if (every === "never") return undefined;
  if (endsBy === "day") return { every, until: fromDateInput(until) };
  return { every, times: /^\d+$/.test(times) ? Number(times) : undefined };
}

const momentsOf = (input: string, timeZone: string): number[] => {
  const time = wallTime(input);
  return time ? momentsAt(time.day, time.minutes, timeZone) : [];
};

// Whether the clocks go back over this time, so that it comes a second time.
export const comesTwice = (input: string, timeZone: string): boolean => momentsOf(input, timeZone).length > 1;

// When one with times starts: in the hour that comes twice, the first time.
export const momentOfStart = (typed: TypedTimes, timeZone: string): number | undefined => momentsOf(typed.starts, timeZone)[0];

// The first day it is on.
export const dayOfTyped = (typed: TypedTimes): number | undefined => (typed.allDay ? fromDateInput(typed.firstDay) : wallTime(typed.starts)?.day);
