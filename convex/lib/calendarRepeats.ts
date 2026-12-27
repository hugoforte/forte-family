// An Event that repeats, as a person asks for one: every day, week, month or year from
// its first day on, always with an end. Free of the database, so the form and the backend
// count alike. A service gets the rule and works out the days itself; what is worked out
// here is for the words in the form, for the limits, and to see later whether anybody
// changed one of them.
//
// A month or a year without the day of the first one is left out, and does not count: a
// "recurrence instance with an invalid date (e.g., February 30)" is no part of a series
// (RFC 5545, 3.3.10, https://www.rfc-editor.org/rfc/rfc5545).
import { ConvexError } from "convex/values";
import type { ImportedEvent } from "../connectors/types";
import type { AskedEvent, AskedTimes, WallTime } from "./calendarAsks";
import { isDay } from "./calendarRules";
import { dayOf, minutesOfDay, momentsAt } from "./repeat";

export const EVERY = ["day", "week", "month", "year"] as const;
export type Every = (typeof EVERY)[number];
// `until` is the day of the last one, and `times` how many there are with the first. The
// two say the same, and both are kept, so that nobody has to count again.
export type EventRepeats = { every: Every; until: number; times: number };

// Of one Event that is added here. All of its days go into the copy at once
// (KEPT_AT_ONCE in calendarCopy.ts), which has room for some 2,000 Events of a calendar.
export const MAX_TIMES = 100;

const DAY_MS = 24 * 60 * 60_000;
const DAY_MINUTES = 24 * 60;

// The day of the one that is so many steps after the first, if that month or year has it.
function stepFrom(first: number, every: Every, steps: number): number | undefined {
  if (every === "day" || every === "week") return first + steps * (every === "day" ? 1 : 7);
  const date = new Date(first * DAY_MS);
  const at = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + steps * (every === "month" ? 1 : 12), date.getUTCDate());
  return new Date(at).getUTCDate() === date.getUTCDate() ? at / DAY_MS : undefined;
}

// Its days from the first one to the last, or one more than there may be.
function daysFrom(first: number, every: Every, until: number): number[] {
  const days: number[] = [];
  for (let steps = 0; days.length <= MAX_TIMES; steps++) {
    const day = stepFrom(first, every, steps);
    if (day === undefined) continue;
    if (day > until) break;
    days.push(day);
  }
  return days;
}

export const firstDayOf = (when: AskedTimes): number => ("firstDay" in when ? when.firstDay : when.start.day);

const minutesOf = ({ day, minutes }: WallTime): number => day * DAY_MINUTES + minutes;
// How long it takes on the wall, in days.
const lengthOf = (when: AskedTimes): number => ("firstDay" in when ? when.lastDay - when.firstDay + 1 : (minutesOf(when.end) - minutesOf(when.start)) / DAY_MINUTES);

const dateWords = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

// What a service does with a time that the clocks skip, or that comes twice, its pages do
// not say, and a series names its time zone only. So no such time is asked for. Later in
// the series one may come twice: the week then shows what the service made of it.
function requireTimes({ start, end, timeZone }: Extract<AskedTimes, { start: WallTime }>, days: readonly number[]): void {
  if ([start, end].some(({ day, minutes }) => momentsAt(day, minutes, timeZone).length > 1)) {
    throw new ConvexError("The clocks go back that night, so one of its times comes twice. Pick another day or time for the first one.");
  }
  const skipped = days.find((day) => momentsAt(day, start.minutes, timeZone).length === 0);
  if (skipped !== undefined) {
    throw new ConvexError(`The clocks go forward on ${dateWords.format(skipped * DAY_MS)}, so that day does not have the time when it starts. Pick another time, or let it end before that day.`);
  }
}

// How an Event with these times repeats, or a refusal that says what to change. Of an end
// on a day and a number of times, the day counts.
export function parseRepeats(raw: unknown, when: AskedTimes): EventRepeats {
  const { every: asked, until, times } = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const every = EVERY.find((one) => one === asked);
  if (!every) throw new ConvexError("Say how often the Event repeats");
  const isEnd = until === undefined ? Number.isInteger(times) && (times as number) > 0 : typeof until === "number" && isDay(until);
  if (!isEnd) throw new ConvexError("Say when it ends: on a day, or after a number of times");
  const first = firstDayOf(when);
  const days = until === undefined ? daysFrom(first, every, Infinity).slice(0, times as number) : daysFrom(first, every, until as number);
  if (days.length > MAX_TIMES) throw new ConvexError(`An Event that is added here repeats at most ${MAX_TIMES} times. Let it end sooner, or add it in the calendar itself.`);
  if (days.length < 2) throw new ConvexError("With that end, the Event is there only once. Let it end later, or not repeat.");
  const last = days[days.length - 1];
  if (!isDay(last)) throw new ConvexError("That is too far away. Let it end sooner.");
  // One of them on a day at most, whoever adds it.
  if (days.some((day, i) => i > 0 && day - days[i - 1] < lengthOf(when))) throw new ConvexError(`An Event that repeats every ${every} has to end before the next one starts`);
  if (!("firstDay" in when)) requireTimes(when, days);
  return { every, until: last, times: days.length };
}

// The times of each of them. One with times keeps its time on the wall and the length of
// the first: "the same exact duration will apply to all the members" (RFC 5545, 3.8.5.3).
export function timesOfSeries(when: AskedTimes, { every, until }: EventRepeats): ImportedEvent["when"][] {
  const days = daysFrom(firstDayOf(when), every, until);
  if ("firstDay" in when) return days.map((day) => ({ firstDay: day, lastDay: day + when.lastDay - when.firstDay }));
  const { start, end, timeZone } = when;
  const [startAt] = momentsAt(start.day, start.minutes, timeZone);
  const length = momentsAt(end.day, end.minutes, timeZone)[0] - startAt;
  return days.map((day) => {
    const [at] = momentsAt(day, start.minutes, timeZone);
    return { startAt: at, endAt: at + length, startZone: timeZone, endZone: timeZone };
  });
}

// --- Whether it is still as it was asked for. -------------------------------

// Why the app does not take one back: said at the tap, or once the service has answered.
export const SERIES_CHANGED = "Somebody changed one of these Events, or all of them, so nothing was deleted. You can still delete them in the calendar itself.";

export type SeriesRow = { allDay: boolean; firstDay: number; lastDay: number; startAt?: number; endAt?: number; title?: string; place?: string; notes?: string; memberIds: readonly string[] };

const textOf = (words: Pick<SeriesRow, "title" | "place" | "notes" | "memberIds">) => JSON.stringify([words.title ?? null, words.place ?? null, words.notes ?? null, [...words.memberIds].sort()]);

// Whether these are all the Events that a series has in some days, each as it was asked
// for. Its days are those of `calendarZone`. Of a time that comes twice, either will do,
// and one that goes on over a change of the clocks may have its length or its end on the
// wall: a service's pages may say neither.
export function isWholeSeries(asked: AskedEvent & { repeats: EventRepeats }, rows: readonly SeriesRow[], within: { from: number; to: number }, calendarZone: string): boolean {
  const { when } = asked;
  const wanted = timesOfSeries(when, asked.repeats).filter((time) => {
    const [first, last] = "firstDay" in time ? [time.firstDay, time.lastDay] : [dayOf(time.startAt, calendarZone), dayOf(time.endAt - 1, calendarZone)];
    return first <= within.to && last >= within.from;
  });
  const zone = "firstDay" in when ? undefined : when.timeZone;
  const dayOn = ({ firstDay, startAt }: { firstDay?: number; startAt?: number }) => (zone === undefined || startAt === undefined ? firstDay! : dayOf(startAt, zone));
  const isInPlace = (row: SeriesRow): boolean => {
    if ("firstDay" in when) return row.allDay && row.lastDay - row.firstDay === when.lastDay - when.firstDay;
    const { startAt, endAt } = row;
    if (startAt === undefined || endAt === undefined || minutesOfDay(startAt, when.timeZone) !== when.start.minutes) return false;
    const [first] = timesOfSeries(when, { ...asked.repeats, until: when.start.day }) as [{ startAt: number; endAt: number }];
    const isSameEnd = minutesOfDay(endAt, when.timeZone) === when.end.minutes && dayOf(endAt, when.timeZone) - dayOf(startAt, when.timeZone) === when.end.day - when.start.day;
    return isSameEnd || endAt - startAt === first.endAt - first.startAt;
  };
  const daysOf = (times: readonly number[]) => JSON.stringify([...times].sort((a, b) => a - b));
  if (rows.length === 0 || !rows.every((row) => isInPlace(row) && textOf(row) === textOf(asked))) return false;
  return daysOf(rows.map(dayOn)) === daysOf(wanted.map(dayOn));
}
