// The Calendar's week on this device: which days an Event has, the words for its
// times, and what a day without any may say. A day is a number (convex/lib/
// repeat.ts), and the time zone is the device's, handed in. Someone plans their
// day by this: a day says "Nothing" only when the app knows that there is nothing.
import { DATES_APART, isDay } from "../../convex/lib/calendarRules";
import { atMinutes, dayOf, isTimeZone, nextDue, minutesOfDay, type Repeats } from "../../convex/lib/repeat";
import { agoText, deviceTimeZone, fromDateInput, toDateInput } from "./time";

export const WEEK_DAYS = 7;
const DAY_MS = 24 * 60 * 60_000;

// --- The week. --------------------------------------------------------------

// The Monday of a day's week. Day 0 was a Thursday.
export const weekStart = (day: number): number => day - ((day + 3) % WEEK_DAYS);

// A day in an address, or nothing for what is none.
export function dayFrom(param: string | null): number | undefined {
  const day = param !== null && /^\d{4}-\d{2}-\d{2}$/.test(param) ? fromDateInput(param) : undefined;
  return day !== undefined && isDay(day) && isDay(day + WEEK_DAYS) ? day : undefined;
}

// The week that ?week= stands for, by any of its days, or else today's.
export const weekFrom = (param: string | null, today: number): number => weekStart(dayFrom(param) ?? today);

// The address of a day's week: the plain one for the week of today.
export const addressOfWeek = (day: number, today: number): string => (weekStart(day) === weekStart(today) ? "/calendar" : `/calendar?week=${toDateInput(weekStart(day))}`);

const dayWords = (day: number, words: Intl.DateTimeFormatOptions) => new Date(day * DAY_MS).toLocaleDateString(undefined, { ...words, timeZone: "UTC" });
const yearOf = (day: number) => new Date(day * DAY_MS).getUTCFullYear();

// "Jan 4", with the year when it is not today's.
const dateName = (day: number, today: number) => dayWords(day, { month: "short", day: "numeric", ...(yearOf(day) !== yearOf(today) && { year: "numeric" }) });

export function weekName(first: number, today: number): string {
  const last = first + WEEK_DAYS - 1;
  if (yearOf(first) !== yearOf(last)) return [first, last].map((day) => dayWords(day, { month: "short", day: "numeric", year: "numeric" })).join(" to ");
  return `${dayWords(first, { month: "short", day: "numeric" })} to ${dateName(last, today)}`;
}

export const weekdayName = (day: number): string => dayWords(day, { weekday: "short" });
export const dayNumber = (day: number): string => dayWords(day, { day: "numeric" });
export const fullDayName = (day: number): string => dayWords(day, { weekday: "long", month: "long", day: "numeric" });

// --- The days and times of an Event. ----------------------------------------

export type Occurrence = { allDay: boolean; firstDay: number; lastDay: number; startAt?: number; endAt?: number; startZone?: string; endZone?: string };

// The first and the last day that an Event has a part in. One that lasts all day
// keeps its dates wherever the device is; one with times has the days they fall
// on here, and none after it when it ends at midnight.
export function daysOf(e: Occurrence, zone: string): { first: number; last: number } {
  if (e.allDay || e.startAt === undefined) return { first: e.firstDay, last: e.lastDay };
  const first = dayOf(e.startAt, zone);
  return { first, last: e.endAt !== undefined && e.endAt > e.startAt ? dayOf(e.endAt - 1, zone) : first };
}

// The Events of a day in its order: those that take all of it, those that go on
// from the day before, then by the clock. The first day of one with times is a day
// of its calendar's time zone, so it has no say in the order.
export function ofDay<E extends Occurrence>(events: readonly E[], day: number, zone: string): E[] {
  const place = (e: E) => (e.allDay ? 0 : daysOf(e, zone).first < day ? 1 : 2);
  const start = (e: E) => (e.allDay ? e.firstDay : (e.startAt ?? 0));
  return events
    .filter((e) => {
      const { first, last } = daysOf(e, zone);
      return first <= day && day <= last;
    })
    .sort((a, b) => place(a) - place(b) || start(a) - start(b) || (a.endAt ?? 0) - (b.endAt ?? 0));
}

export const clock = (at: number, timeZone: string, more: Intl.DateTimeFormatOptions = {}) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone, ...more });
const aheadOfUtc = (at: number, zone: string) => dayOf(at, zone) * 24 * 60 + minutesOfDay(at, zone) - Math.floor(at / 60_000);

// Whether the clock shows this time twice, because it goes back over it: there is
// another moment, as far off as the clock goes back, at which it shows the same.
function isTwice(at: number, zone: string): boolean {
  const ahead = aheadOfUtc(at, zone);
  return [at - DAY_MS, at + DAY_MS].some((near) => {
    const back = ahead - aheadOfUtc(near, zone);
    return back !== 0 && aheadOfUtc(at + back * 60_000, zone) === ahead - back;
  });
}

const BY_WHICH_CLOCK: Intl.DateTimeFormatOptions = { timeZoneName: "short" };
// The time of an Event, which says by which clock it is when that shows it twice.
const time = (at: number, zone: string) => clock(at, zone, isTwice(at, zone) ? BY_WHICH_CLOCK : {});

// From when to when on one day of the clock. Where the clocks change in between,
// or show one of the times twice, both say by which clock they are.
function between(startAt: number, endAt: number | undefined, zone: string): string {
  if (endAt === undefined || endAt <= startAt) return time(startAt, zone);
  const isMidnight = minutesOfDay(endAt, zone) === 0 && dayOf(endAt, zone) > dayOf(startAt, zone);
  const isPlain = aheadOfUtc(startAt, zone) === aheadOfUtc(endAt, zone) && !isTwice(startAt, zone) && !isTwice(endAt, zone);
  const words = isPlain ? {} : BY_WHICH_CLOCK;
  const [starts, ends] = [clock(startAt, zone, words), isMidnight ? "midnight" : clock(endAt, zone, words)];
  // "9:15 to 10:00 AM": the half of the day once, when it is the same.
  const half = /\s[AP]M$/.exec(ends)?.[0];
  return `${half && starts.endsWith(half) ? starts.slice(0, -half.length) : starts} to ${ends}`;
}

// The end of an Event on a later day: "Sun 9:00 AM", or the date from a week on.
function laterEnd(e: Occurrence & { endAt: number }, day: number, zone: string): string {
  const last = dayOf(e.endAt, zone);
  const name = last - day < WEEK_DAYS ? weekdayName(last) : `${dayWords(last, { month: "short", day: "numeric" })},`;
  return `${name} ${time(e.endAt, zone)}`;
}

// What an Event says of its times on one of its days.
export function timesOn(e: Occurrence, day: number, zone: string): string {
  const { first, last } = daysOf(e, zone);
  if (e.allDay || e.startAt === undefined) return first === last ? "All day" : `All day, day ${day - first + 1} of ${last - first + 1}`;
  if (e.endAt === undefined || first === last) return between(e.startAt, e.endAt, zone);
  if (day === last) return minutesOfDay(e.endAt, zone) === 0 ? "All day" : `Until ${time(e.endAt, zone)}`;
  return `${day === first ? `From ${time(e.startAt, zone)}` : "All day"}, until ${laterEnd({ ...e, endAt: e.endAt }, day, zone)}`;
}

// When an Event is, in full: the day and then the times, or the start and then
// the end.
export function whenLines(e: Occurrence, zone: string, now: number): string[] {
  const { first, last } = daysOf(e, zone);
  const isOtherYear = [first, last].some((day) => yearOf(day) !== yearOf(dayOf(now, zone)));
  const name = (day: number) => dayWords(day, { weekday: "long", month: "long", day: "numeric", ...(isOtherYear && { year: "numeric" }) });
  if (e.allDay || e.startAt === undefined) return first === last ? [name(first), "All day"] : [`${name(first)} to ${name(last)}`, `All day, ${last - first + 1} days`];
  if (e.endAt === undefined || first === last) return [name(first), between(e.startAt, e.endAt, zone)];
  return [`${name(first)}, ${time(e.startAt, zone)}`, `to ${name(dayOf(e.endAt, zone))}, ${time(e.endAt, zone)}`];
}

// "in Paris", from "Europe/Paris".
export const placeOf = (zone: string) => (/^(Etc\/)?(UTC|GMT|UCT|Zulu)$/.test(zone) ? "UTC" : `in ${zone.slice(zone.lastIndexOf("/") + 1).replaceAll("_", " ")}`);

// The times of an Event by the clocks where it is, when those show another time
// than this device: on a trip, or for a call with someone far away. With the
// weekday where that is another too, for either end.
export function timesThere(e: Occurrence, zone: string): string | undefined {
  if (e.allDay || e.startAt === undefined) return undefined;
  const { startAt, endAt = e.startAt } = e;
  const isElsewhere = (at: number, there: string | undefined): there is string => there !== undefined && isTimeZone(there) && aheadOfUtc(at, there) !== aheadOfUtc(at, zone);
  const isOtherDay = (at: number, there: string) => dayOf(at, there) !== dayOf(at, zone);
  const when = (at: number, there: string) => `${isOtherDay(at, there) ? `${weekdayName(dayOf(at, there))} ` : ""}${time(at, there)}`;
  const [starts, ends] = [isElsewhere(startAt, e.startZone), isElsewhere(endAt, e.endZone)];
  if (starts && ends && e.startZone === e.endZone) {
    const there = e.startZone!;
    const { first, last } = daysOf(e, there);
    if (first === last) return `${isOtherDay(startAt, there) ? `${weekdayName(first)} ` : ""}${between(startAt, endAt, there)} ${placeOf(there)}`;
    return `${weekdayName(first)} ${time(startAt, there)} to ${weekdayName(dayOf(endAt, there))} ${time(endAt, there)} ${placeOf(there)}`;
  }
  const parts = [...(starts ? [`starts ${when(startAt, e.startZone!)} ${placeOf(e.startZone!)}`] : []), ...(ends ? [`ends ${when(endAt, e.endZone!)} ${placeOf(e.endZone!)}`] : [])];
  return parts.length > 0 ? parts.join(", ").replace(/^./, (c) => c.toUpperCase()) : undefined;
}

// --- Chores. ----------------------------------------------------------------

type ChoreDue = { status: string; dueAt?: number; repeats: Repeats; timeZone: string };

// The Chores due on a day. One that repeats is a Chore again on its next day once
// this time is done, so it is due then too, from the first time ahead.
export function choresOn<C extends ChoreDue>(chores: readonly C[], day: number, zone: string, now: number): (C & { dueAt: number })[] {
  const [from, to] = [atMinutes(day, 0, zone), atMinutes(day + 1, 0, zone)];
  return chores
    .flatMap((c) => {
      if (c.dueAt === undefined) return [];
      if (c.status === "open" && c.dueAt >= from && c.dueAt < to) return [{ ...c, dueAt: c.dueAt }];
      if (c.repeats === "never" || to <= c.dueAt) return [];
      const dueAt = nextDue(c.dueAt, c.repeats, c.timeZone, minutesOfDay(c.dueAt, c.timeZone), Math.max(now, from - 1));
      return dueAt >= from && dueAt < to ? [{ ...c, dueAt }] : [];
    })
    .sort((a, b) => a.dueAt - b.dueAt);
}

// --- What a day may say. ----------------------------------------------------

export type Calendar = { name: string; lastReadAt?: number; freshUntil?: number; readFrom?: number; readTo?: number; trouble?: "notShared" | "notRead" };
type Week = { calendars: readonly Calendar[]; more: boolean };

// The days read whole. Those of the copy are days in the calendar's time zone, so
// on this device those at either end may have hours that were not read.
const wholeDays = (c: Calendar) => (c.trouble === "notShared" || c.readFrom === undefined || c.readTo === undefined ? undefined : { first: c.readFrom + DATES_APART, last: c.readTo - DATES_APART });
const isOld = (c: Pick<Calendar, "freshUntil" | "trouble">, now: number) => c.trouble === "notRead" || c.freshUntil === undefined || c.freshUntil < now;

// Why a day may have more than it shows: "unknown", when some of it was not read;
// "old", when it was and may have changed since. Undefined when the app has all of
// it, and only then may the day say "Nothing".
export type Gap = "unknown" | "old";
export function gapOn({ week, day, now, isLost, choresFailed }: { week: Week; day: number; now: number; isLost: boolean; choresFailed: boolean }): Gap | undefined {
  const isRead = (c: Calendar) => {
    const days = wholeDays(c);
    return days !== undefined && days.first <= day && day <= days.last;
  };
  if (week.more || choresFailed || !week.calendars.every(isRead)) return "unknown";
  return isLost || week.calendars.some((c) => isOld(c, now)) ? "old" : undefined;
}

const inQuotes = (names: string[]) => {
  const quoted = names.map((name) => `“${name}”`);
  return quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
};

// The names under each key, in the order they came in.
function named<K>(pairs: readonly (readonly [K, string])[]): [K, string[]][] {
  const names = new Map<K, string[]>();
  for (const [key, name] of pairs) names.set(key, [...(names.get(key) ?? []), name]);
  return [...names];
}

// How old what is shown of each calendar is, for those that may have changed since.
export function oldNotes(calendars: readonly Pick<Calendar, "name" | "lastReadAt" | "freshUntil" | "trouble">[], now: number): string[] {
  const old = calendars.filter((c) => isOld(c, now));
  const ago = (c: (typeof old)[number]) => (c.lastReadAt === undefined ? "some time ago" : agoText(c.lastReadAt, now));
  const [failed, late] = [true, false].map((isFailed) => named(old.filter((c) => (c.trouble === "notRead") === isFailed).map((c) => [ago(c), c.name] as const)));
  return [
    ...late.map(([when, names]) => `${inQuotes(names)} ${names.length > 1 ? "were" : "was"} last read ${when}. What changed since is missing here.`),
    ...failed.map(([when, names]) => `${inQuotes(names)} could not be read. You see ${names.length > 1 ? "them as they were" : "it as it was"} ${when}.`),
  ];
}

// The reasons for the gaps of a week, in words, but for a lost connection, which
// every page says alike (NoConnection).
export function notesOn({ week, first, now }: { week: Week; first: number; now: number }): string[] {
  const read = week.calendars.flatMap((c) => {
    const days = wholeDays(c);
    return days ? [{ c, ...days }] : [];
  });
  const today = dayOf(now, deviceTimeZone());
  return [
    ...week.calendars.filter((c) => !wholeDays(c)).map((c) => `${inQuotes([c.name])} ${c.trouble === "notShared" ? "is no longer shared with the app" : "has not been read yet"}, so its Events are missing here.`),
    ...oldNotes(read.map(({ c }) => c), now),
    ...named(read.filter((r) => first < r.first).map((r) => [r.first, r.c.name] as const)).map(([day, names]) => `The app has the Events of ${inQuotes(names)} from ${dateName(day, today)} on. Earlier ones are missing here.`),
    ...named(read.filter((r) => first + WEEK_DAYS - 1 > r.last).map((r) => [r.last, r.c.name] as const)).map(([day, names]) => `The app has the Events of ${inQuotes(names)} up to ${dateName(day, today)}. Later ones are missing here.`),
    ...(week.more ? ["This week has more Events than the app can show. Some are missing here."] : []),
  ];
}
