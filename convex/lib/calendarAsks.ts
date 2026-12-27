// What a person asks the app to put on a calendar, free of the database, so the
// form and the backend judge it alike. No message here repeats what was typed: a
// refusal is logged, and an Event never is (ADR-0013).
import { ConvexError } from "convex/values";
import type { ChangedFields, KnownEvent, TimeAsked } from "../connectors/types";
import { MAX_EVENT_NOTES, MAX_EVENT_PLACE, MAX_EVENT_TITLE, plainText, type CopiedEvent } from "./calendarEvents";
import { parseRepeats, type EventRepeats } from "./calendarRepeats";
import { isDay } from "./calendarRules";
import { dayOf, isTimeZone, minutesOfDay, momentsAt } from "./repeat";

// Whom an Event is for, by name. More than these are the whole Family.
export const MAX_FOR = 20;

// A time as a clock on the wall shows it, on a day by its number (repeat.ts).
export type WallTime = { day: number; minutes: number };
// The first and the last day of one that lasts all day, both days of the Event; or
// two times by the clocks of one time zone, which goes with them by its name.
export type AskedTimes = { firstDay: number; lastDay: number } | { start: WallTime; end: WallTime; timeZone: string };
// `when` is that of the first one, for an Event that repeats.
export type AskedEvent = { title: string; place?: string; notes?: string; when: AskedTimes; repeats?: EventRepeats; memberIds: string[] };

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

const NO_TITLE = "Give the Event a title";

function wordsFrom({ title, place, notes, memberIds }: Parts) {
  if (!Array.isArray(memberIds) || memberIds.length > MAX_FOR || memberIds.some((id) => typeof id !== "string")) {
    throw new ConvexError(`An Event is for the whole Family, or for up to ${MAX_FOR} of you by name`);
  }
  return {
    title: textFrom(title, "A title", MAX_EVENT_TITLE),
    place: textFrom(place, "A place", MAX_EVENT_PLACE),
    notes: textFrom(notes, "A note", MAX_EVENT_NOTES, true),
    memberIds: [...new Set(memberIds as string[])],
  };
}

// An Event as it was asked for, or a refusal that says what to change.
export function parseAsked(raw: unknown): AskedEvent {
  const { title: rawTitle, when: rawWhen, repeats } = partsOf(raw);
  if (textFrom(rawTitle, "A title", MAX_EVENT_TITLE) === undefined) throw new ConvexError(NO_TITLE);
  const { title, ...rest } = wordsFrom(partsOf(raw));
  const when = timesFrom(rawWhen);
  return { title: title!, ...rest, when, ...(repeats !== undefined && { repeats: parseRepeats(repeats, when) }) };
}

// How an Event with these times repeats, as it was typed. For the words in the form, which
// tell what comes of it before anything else of the Event is there.
export const parseRepeating = (when: unknown, repeats: unknown): { when: AskedTimes; repeats: EventRepeats } => {
  const times = timesFrom(when);
  return { when: times, repeats: parseRepeats(repeats, times) };
};

// An Event as somebody wants it who saw one that is there. Without `when` its times stay
// as they are. parseChange says what is different in it.
export type WantedEvent = Omit<AskedEvent, "when" | "title" | "repeats"> & Partial<Pick<AskedEvent, "when" | "title">>;
export function parseWanted(raw: unknown): WantedEvent {
  const { when } = partsOf(raw);
  return { ...wordsFrom(partsOf(raw)), ...(when !== undefined && { when: timesFrom(when) }) };
}

// --- An Event that is there, and what somebody changes of it. ---------------

// What the copy knows of an Event that people can read and change.
export type EventBefore = Pick<CopiedEvent, "uid" | "seriesId" | "originalStart" | "allDay" | "firstDay" | "lastDay" | "startAt" | "endAt" | "startZone" | "endZone" | "title" | "place" | "notes" | "isCut" | "link"> & { memberIds: string[] };

const timesOf = ({ startAt, endAt, startZone, endZone, firstDay, lastDay }: EventBefore): KnownEvent["when"] =>
  startAt === undefined || endAt === undefined ? { firstDay, lastDay } : { startAt, endAt, startZone, endZone };

// The Event as a Connector takes it.
export function knownFrom(id: string, version: string, was: EventBefore): KnownEvent {
  const { uid, seriesId, originalStart, title, place, notes, isCut, link, memberIds } = was;
  return { id, version, uid, seriesId, originalStart, when: timesOf(was), title, place, notes, isCut, link, isFor: memberIds };
}

// Its fields as they are, to put them back. A text that was cut is left out, because
// what is here is not all of it.
export function fieldsOf({ when, title, place, notes, isCut, isFor }: KnownEvent): ChangedFields {
  const [start, end]: TimeAsked[] = "firstDay" in when ? [{ day: when.firstDay }, { day: when.lastDay }] : [{ at: when.startAt, timeZone: when.startZone }, { at: when.endAt, timeZone: when.endZone }];
  return { ...(!isCut && { title: title ?? null, place: place ?? null, notes: notes ?? null }), start, end, isFor };
}

// The same fields as in a change, as they were before it.
export function fieldsBefore(was: KnownEvent, changed: ChangedFields): ChangedFields {
  const all = fieldsOf(was);
  return Object.fromEntries((Object.keys(changed) as (keyof ChangedFields)[]).map((field) => [field, all[field]]));
}

// The Event as it is once those fields are changed.
export function withFields(was: KnownEvent, changed: ChangedFields): KnownEvent {
  const { start, end } = { ...fieldsOf(was), ...changed } as { start: TimeAsked; end: TimeAsked };
  const momentIn = (time: TimeAsked) => ("at" in time ? time : "minutes" in time ? { at: momentOf(time, time.timeZone), timeZone: time.timeZone } : undefined);
  const [from, to] = [momentIn(start), momentIn(end)];
  const text = (now: string | null | undefined, before: string | undefined) => (now === undefined ? before : (now ?? undefined));
  return {
    ...was,
    title: text(changed.title, was.title),
    place: text(changed.place, was.place),
    notes: text(changed.notes, was.notes),
    isFor: changed.isFor ?? was.isFor,
    when: from && to ? { startAt: from.at, endAt: to.at, startZone: from.timeZone, endZone: to.timeZone } : { firstDay: (start as { day: number }).day, lastDay: (end as { day: number }).day },
  };
}

const wallAt = (at: number, timeZone: string): TimeAsked => ({ day: dayOf(at, timeZone), minutes: minutesOfDay(at, timeZone), timeZone });
const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const sorted = (ids: readonly string[]): string[] => [...ids].sort();

// The fields that a person changed in an Event, and the days that it then has where
// its calendar is, if those may be others. Each end of it is looked at by itself, by
// what the clock there shows: one that was not touched is not written again, because
// in the hour that comes twice the clock does not say which of the two it is. Without
// `when` its times stay.
export function parseChange(raw: unknown, was: EventBefore, calendarZone: string): { fields: ChangedFields; days?: { firstDay: number; lastDay: number } } {
  const { title, place, notes, memberIds } = wordsFrom(partsOf(raw));
  if (title === undefined && was.title !== undefined) throw new ConvexError(NO_TITLE);
  const { when: rawWhen } = partsOf(raw);
  const when = rawWhen === undefined ? undefined : timesFrom(rawWhen);
  let ends: { start?: TimeAsked; end?: TimeAsked } = {};
  if (when) {
    const times = timesOf(was);
    const [start, end]: TimeAsked[] =
      "firstDay" in times ? [{ day: times.firstDay }, { day: times.lastDay }] : [wallAt(times.startAt, times.startZone ?? calendarZone), wallAt(times.endAt, times.endZone ?? calendarZone)];
    const [newStart, newEnd]: TimeAsked[] =
      "firstDay" in when ? [{ day: when.firstDay }, { day: when.lastDay }] : [when.start, when.end].map(({ day, minutes }) => ({ day, minutes, timeZone: when.timeZone }));
    ends = { ...(!isSame(start, newStart) && { start: newStart }), ...(!isSame(end, newEnd) && { end: newEnd }) };
  }
  return {
    fields: {
      ...(title !== was.title && { title: title ?? null }),
      ...(place !== was.place && { place: place ?? null }),
      ...(notes !== was.notes && { notes: notes ?? null }),
      ...ends,
      ...(!isSame(sorted(memberIds), sorted(was.memberIds)) && { isFor: memberIds }),
    },
    days: when && (ends.start || ends.end) ? daysAsked(when, calendarZone) : undefined,
  };
}

// The days that it takes in a calendar's time zone, as the copy counts them.
export function daysAsked(when: AskedTimes, calendarZone: string): { firstDay: number; lastDay: number } {
  if ("firstDay" in when) return when;
  const [startAt, endAt] = [when.start, when.end].map((time) => momentOf(time, when.timeZone));
  return { firstDay: dayOf(startAt, calendarZone), lastDay: dayOf(endAt - 1, calendarZone) };
}
