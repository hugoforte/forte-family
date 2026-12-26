// What a person asks the app to put on a calendar, free of the database, so the
// form and the backend judge it alike. No message here repeats what was typed: a
// refusal is logged, and an Event never is (ADR-0013).
import { ConvexError } from "convex/values";
import { MAX_EVENT_NOTES, MAX_EVENT_PLACE, MAX_EVENT_TITLE, plainText } from "./calendarEvents";
import { isDay } from "./calendarRules";
import { dayOf, isTimeZone, momentsAt } from "./repeat";

// Whom an Event is for, by name. More than these are the whole Family.
export const MAX_FOR = 20;

// A time as a clock on the wall shows it, on a day by its number (repeat.ts).
export type WallTime = { day: number; minutes: number };
// The first and the last day of one that lasts all day, both days of the Event; or
// two times by the clocks of one time zone, which goes with them by its name.
export type AskedTimes = { firstDay: number; lastDay: number } | { start: WallTime; end: WallTime; timeZone: string };
export type AskedEvent = { title: string; place?: string; notes?: string; when: AskedTimes; memberIds: string[] };

type Parts = Record<string, unknown>;
const partsOf = (raw: unknown): Parts => (typeof raw === "object" && raw !== null ? (raw as Parts) : {});

function textFrom(raw: unknown, what: string, max: number, lines = false): string | undefined {
  const { text, isCut } = plainText(raw, max, lines);
  if (isCut) throw new ConvexError(`${what} is at most ${max.toLocaleString("en-US")} characters`);
  return text;
}

const NO_TIMES = "Say when the Event starts and ends";
const NOT_AFTER = "An Event has to end after it starts";

function wallTimeFrom(raw: unknown): WallTime {
  const { day, minutes } = partsOf(raw);
  if (typeof day !== "number" || !isDay(day) || typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 0 || minutes >= 24 * 60) throw new ConvexError(NO_TIMES);
  return { day, minutes };
}

// The moment that a time on the wall stands for. Of the two in the hour that
// comes again, the first.
export function momentOf({ day, minutes }: WallTime, timeZone: string): number {
  const [at] = momentsAt(day, minutes, timeZone);
  if (at === undefined) throw new ConvexError("The clocks go forward over that time, so that day does not have it. Pick another time.");
  return at;
}

function timesFrom(raw: unknown): AskedTimes {
  const { firstDay, lastDay, start, end, timeZone } = partsOf(raw);
  if (firstDay !== undefined || lastDay !== undefined) {
    if (typeof firstDay !== "number" || typeof lastDay !== "number" || !isDay(firstDay) || !isDay(lastDay)) throw new ConvexError(NO_TIMES);
    if (lastDay < firstDay) throw new ConvexError("The last day comes before the first");
    return { firstDay, lastDay };
  }
  const times = { start: wallTimeFrom(start), end: wallTimeFrom(end) };
  if (typeof timeZone !== "string" || timeZone.length > 64 || !isTimeZone(timeZone)) throw new ConvexError("That is not a time zone");
  if (momentOf(times.end, timeZone) <= momentOf(times.start, timeZone)) throw new ConvexError(NOT_AFTER);
  return { ...times, timeZone };
}

// An Event as it was asked for, or a refusal that says what to change.
export function parseAsked(raw: unknown): AskedEvent {
  const { title: rawTitle, place, notes, when, memberIds } = partsOf(raw);
  const title = textFrom(rawTitle, "A title", MAX_EVENT_TITLE);
  if (title === undefined) throw new ConvexError("Give the Event a title");
  if (!Array.isArray(memberIds) || memberIds.length > MAX_FOR || memberIds.some((id) => typeof id !== "string")) {
    throw new ConvexError(`An Event is for the whole Family, or for up to ${MAX_FOR} of you by name`);
  }
  return {
    title,
    place: textFrom(place, "A place", MAX_EVENT_PLACE),
    notes: textFrom(notes, "A note", MAX_EVENT_NOTES, true),
    when: timesFrom(when),
    memberIds: [...new Set(memberIds as string[])],
  };
}

// The days that it takes in a calendar's time zone, as the copy counts them.
export function daysAsked(when: AskedTimes, calendarZone: string): { firstDay: number; lastDay: number } {
  if ("firstDay" in when) return when;
  const [startAt, endAt] = [when.start, when.end].map((time) => momentOf(time, when.timeZone));
  return { firstDay: dayOf(startAt, calendarZone), lastDay: dayOf(endAt - 1, calendarZone) };
}
