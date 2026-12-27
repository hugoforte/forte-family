// Google's page of Events made into the core's
// (https://developers.google.com/workspace/calendar/api/v3/reference/events). Every
// field is a guest: what an Event needs to be shown right, its id and its times,
// has to be there, and a page with one that lacks them is no page at all, because
// the app would say that nothing is on. Any other part that has a wrong form is
// left out, or taken in the more private way. No error here repeats what it found.
// At the end, what the core writes made into Google's.
import { guestMark } from "../../lib/guestMark";
import { fieldsOf, type WallTime } from "../../lib/calendarAsks";
import type { CalendarRight } from "../../lib/calendarRules";
import { atMinutes, isTimeZone, momentsAt } from "../../lib/repeat";
import {
  CalendarRefusal,
  WriteRefusal,
  type CalendarPage,
  type ChangedFields,
  type GoneEvent,
  type ImportedEvent,
  type KnownEvent,
  type NewEvent,
  type NewSeries,
  type TimeAsked,
  type Written,
} from "../types";

type Parts = Record<string, unknown>;

const DAY_MS = 24 * 60 * 60 * 1000;

const isObject = (raw: unknown): raw is Parts => typeof raw === "object" && raw !== null && !Array.isArray(raw);
const textOf = (raw: unknown): string | undefined => (typeof raw === "string" && raw !== "" ? raw : undefined);

// The moment that a date and a time, 2027-02-02T16:00:00, are in UTC. None for
// February 30, which Date takes for March 2.
function utcOf(wall: string): number | undefined {
  const at = Date.parse(`${wall}Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(wall) ? at : undefined;
}

function dayFrom(raw: unknown): number | undefined {
  if (typeof raw !== "string" || !/^\d{4}-\d\d-\d\d$/.test(raw)) return undefined;
  const at = utcOf(`${raw}T00:00:00`);
  return at === undefined ? undefined : at / DAY_MS;
}

// An RFC 3339 time. Without an offset it is on the wall of `zone`: "a time zone
// offset is required unless a time zone is explicitly specified in timeZone".
function momentFrom(raw: unknown, zone: unknown): number | undefined {
  const parts = typeof raw === "string" ? /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(?:\.(\d+))?(?:Z|([+-])([01]\d|2[0-3]):?([0-5]\d))?$/i.exec(raw) : null;
  if (!parts) return undefined;
  const [text, date, time, fraction = "", sign, hours, minutes] = parts;
  const wall = utcOf(`${date}T${time}`);
  if (wall === undefined) return undefined;
  const ms = Number(fraction.slice(0, 3).padEnd(3, "0"));
  if (sign) return wall + ms - (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) * 60_000;
  if (/z$/i.test(text)) return wall + ms;
  if (typeof zone !== "string" || !isTimeZone(zone)) return undefined;
  const day = Math.floor(wall / DAY_MS);
  const minute = Math.floor((wall - day * DAY_MS) / 60_000);
  return atMinutes(day, minute, zone) + (wall % 60_000) + ms;
}

// One of Google's times: a day, or a moment with the zone it was written in.
function timeFrom(raw: unknown, timeZone: string): { day: number } | { at: number; zone?: string } | undefined {
  if (!isObject(raw) || (raw.date !== undefined) === (raw.dateTime !== undefined)) return undefined;
  if (raw.date !== undefined) {
    const day = dayFrom(raw.date);
    return day === undefined ? undefined : { day };
  }
  const at = momentFrom(raw.dateTime, raw.timeZone === undefined ? timeZone : raw.timeZone);
  return at === undefined ? undefined : { at, zone: textOf(raw.timeZone) };
}

function whenOf(raw: Parts, timeZone: string): ImportedEvent["when"] {
  const [start, end] = [timeFrom(raw.start, timeZone), timeFrom(raw.end, timeZone)];
  // Google's end is "exclusive": the day after the last one.
  if (start && end && "day" in start && "day" in end) return { firstDay: start.day, lastDay: Math.max(start.day, end.day - 1) };
  if (start && end && "at" in start && "at" in end) return { startAt: start.at, endAt: Math.max(start.at, end.at), startZone: start.zone, endZone: end.zone };
  throw new Error("Google Calendar gave an Event with no time that can be read");
}

// Written the same for the same occurrence on two calendars in two time zones.
function originalStartOf(raw: unknown, timeZone: string): string | undefined {
  const time = timeFrom(raw, timeZone);
  if (!time) return undefined;
  return "day" in time ? new Date(time.day * DAY_MS).toISOString().slice(0, 10) : new Date(time.at).toISOString();
}

// "An absolute link to this event in the Google Calendar Web UI", and to nowhere
// else: the app opens it for whoever may see the Event.
function linkOf(raw: unknown): string | undefined {
  try {
    const { protocol, host, pathname, href } = new URL(textOf(raw) ?? "");
    const isCalendar = host === "calendar.google.com" || (host === "www.google.com" && pathname.startsWith("/calendar/"));
    return protocol === "https:" && isCalendar ? href : undefined;
  } catch {
    return undefined;
  }
}

// Neither a room, nor a guest who does not come.
const guestsOf = (raw: unknown): string[] =>
  (Array.isArray(raw) ? raw : []).flatMap((guest) => (isObject(guest) && guest.resource !== true && guest.responseStatus !== "declined" ? (textOf(guest.email) ?? []) : []));

const isAbsentOr = (raw: unknown, no: unknown) => raw === undefined || raw === no;

// Whom an Event is for that the app made: a private property of it, which Google
// shows to no person
// (https://developers.google.com/workspace/calendar/api/guides/extended-properties).
// Empty for the whole Family, and absent on any other Event.
const IS_FOR = "forteFamilyFor";
// The last edit of the app's that arrived, in another one.
const MARK = "forteFamilyChange";
const ownProperty = (raw: unknown, key: string): unknown => (isObject(raw) && isObject(raw.private) ? raw.private[key] : undefined);

function isForOf(raw: unknown): string[] | undefined {
  const own = ownProperty(raw, IS_FOR);
  return typeof own === "string" ? own.split(",").filter(Boolean) : undefined;
}

export const isDeleted = (event: unknown): boolean => isObject(event) && event.status === "cancelled";
export const isSeries = (event: unknown): boolean => isObject(event) && event.recurrence !== undefined;
export const hasRule = (event: unknown, rules: readonly string[]): boolean => isObject(event) && JSON.stringify(event.recurrence) === JSON.stringify(rules);
// Whether an edit arrived, and the Event is there.
export const hasMark = (event: unknown, mark: string): boolean => isObject(event) && !isDeleted(event) && ownProperty(event.extendedProperties, MARK) === mark;

async function changesFrom(raw: unknown, timeZone: string, ofChanges: boolean): Promise<(ImportedEvent | GoneEvent)[]> {
  const id = isObject(raw) ? textOf(raw.id) : undefined;
  if (!isObject(raw) || id === undefined) throw new Error("Google Calendar gave an Event without an id");
  const updatedAt = momentFrom(raw.updated, undefined);
  if (raw.status === "cancelled") return [{ id, isGone: true, updatedAt }];
  if (raw.recurrence !== undefined) {
    // A series, though only occurrences were asked for: what became of them is not told.
    if (ofChanges) throw new CalendarRefusal("tokenEnded");
    throw new Error("Google Calendar gave a series in place of its occurrences");
  }
  // Where somebody works that day, which Google shows beside the days.
  if (raw.eventType === "workingLocation") return [];
  const { attendees } = raw;
  return [
    {
      id,
      version: textOf(raw.etag) ?? "",
      updatedAt,
      uid: textOf(raw.iCalUID),
      seriesId: textOf(raw.recurringEventId),
      originalStart: originalStartOf(raw.originalStartTime, timeZone),
      when: whenOf(raw, timeZone),
      // Google leaves the field out for "default".
      isPrivate: !isAbsentOr(raw.visibility, "default") && raw.visibility !== "public",
      title: textOf(raw.summary),
      place: textOf(raw.location),
      notes: textOf(raw.description),
      link: linkOf(raw.htmlLink),
      guests: await Promise.all(guestsOf(attendees).map(guestMark)),
      isFor: isForOf(raw.extendedProperties),
      traits: {
        isInvitation: !isObject(raw.organizer) || raw.organizer.self !== true,
        hasGuests: !(attendees === undefined || (Array.isArray(attendees) && attendees.length === 0)) || !isAbsentOr(raw.attendeesOmitted, false),
        isMadeByService: raw.eventType !== "default",
        isLocked: !isAbsentOr(raw.locked, false),
      },
    },
  ];
}

// https://developers.google.com/workspace/calendar/api/concepts/sharing. A role
// that is not known shows no more than times.
const RIGHTS = new Map<string, CalendarRight>([
  ["reader", "read"],
  ["writerWithoutPrivateAccess", "write"],
  ["writer", "write"],
  ["owner", "write"],
]);

export async function pageFrom(body: unknown, timeZone: string, ofChanges: boolean): Promise<CalendarPage> {
  if (!isObject(body) || body.kind !== "calendar#events") throw new Error("Google Calendar gave something else than Events");
  const { accessRole, nextPageToken, nextSyncToken, items = [] } = body;
  if (typeof accessRole !== "string") throw new Error("Google Calendar did not say what the app may see");
  if (accessRole === "none") throw new CalendarRefusal("notShared");
  if (!Array.isArray(items)) throw new Error("Google Calendar gave Events that are no list");
  // "Omitted if no further results are available, in which case nextSyncToken is
  // provided."
  const [nextPage, token] = [textOf(nextPageToken), textOf(nextSyncToken)];
  if (nextPageToken !== undefined ? nextPage === undefined : token === undefined) throw new Error("Google Calendar gave a page that does not say how to go on");
  const changes = await Promise.all(items.map((item) => changesFrom(item, timeZone, ofChanges)));
  return { changes: changes.flat(), right: RIGHTS.get(accessRole) ?? "busy", ...(nextPage === undefined ? { token } : { nextPage }) };
}

// --- A new Event. -----------------------------------------------------------

const dateOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

// The time that a clock on the wall shows, and the name of its time zone. In the
// hour that comes twice, Google does not say which of the two it takes, so there
// the offset of the first goes along.
function wallTimeOf({ day, minutes }: WallTime, timeZone: string) {
  const wall = day * DAY_MS + minutes * 60_000;
  const moments = momentsAt(day, minutes, timeZone);
  const ahead = (wall - moments[0]) / 60_000;
  const two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  const offset = moments.length > 1 ? `${ahead < 0 ? "-" : "+"}${two(Math.abs(ahead) / 60)}:${two(Math.abs(ahead) % 60)}` : "";
  return { dateTime: `${new Date(wall).toISOString().slice(0, 19)}${offset}`, timeZone };
}

// These fields and no others. No guest, no place to call in, nothing attached and no
// reminder can leave the app, because there is no line here that would write one.
export function eventFor({ id, title, place, notes, when, isFor }: NewEvent) {
  return {
    id,
    summary: title,
    ...(place !== undefined && { location: place }),
    ...(notes !== undefined && { description: notes }),
    ...("firstDay" in when
      ? // Google's end is "exclusive": the day after the last one.
        { start: { date: dateOf(when.firstDay) }, end: { date: dateOf(when.lastDay + 1) } }
      : { start: wallTimeOf(when.start, when.timeZone), end: wallTimeOf(when.end, when.timeZone) }),
    extendedProperties: { private: { [IS_FOR]: isFor.join(",") } },
  };
}

const FREQUENCIES = { day: "DAILY", week: "WEEKLY", month: "MONTHLY", year: "YEARLY" } as const;

// The rule of a series, for its field `recurrence`
// (https://developers.google.com/workspace/calendar/api/concepts/events-calendars). The day
// of the week, the month or the year is that of the first one (RFC 5545, 3.3.10).
//
// It names the last day and never a number of times: whether Google counts a month without
// a 31st, its pages do not say. The value of UNTIL "MUST have the same value type as the
// DTSTART property": a day for one that lasts all day. For one with times it "MUST be
// specified as a date with UTC time" (the same), and here it is the last second of that day
// by the clocks of the time zone.
function ruleFor(when: NewSeries["when"], { every, until }: NewSeries["repeats"]): string {
  const written = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d+/g, "");
  const last = "firstDay" in when ? written(until * DAY_MS).slice(0, 8) : written(atMinutes(until + 1, 0, when.timeZone) - 1000);
  return `RRULE:FREQ=${FREQUENCIES[every]};UNTIL=${last}`;
}

// A new series: the first Event with the rule beside it. The name of its time zone goes
// with whole days too: "for recurring events this field is required and specifies the time
// zone in which the recurrence is expanded" (Events, start.timeZone).
export function seriesFor({ repeats, ...first }: NewSeries, calendarZone: string) {
  const { start, end, ...rest } = eventFor(first);
  return { ...rest, start: { timeZone: calendarZone, ...start }, end: { timeZone: calendarZone, ...end }, recurrence: [ruleFor(first.when, repeats)] };
}

// The occurrences that a series has, without those that are deleted by now.
export async function occurrencesFrom(items: readonly unknown[], timeZone: string): Promise<ImportedEvent[]> {
  const changes = (await Promise.all(items.map((item) => changesFrom(item, timeZone, false)))).flat();
  return changes.flatMap((change) => ("isGone" in change ? [] : [change]));
}

// The new Event as Google has it.
export async function addedFrom(body: unknown, timeZone: string): Promise<ImportedEvent> {
  const [added] = await changesFrom(body, timeZone, false);
  if (!added) throw new Error("Google Calendar gave another Event than the one that was added");
  if ("isGone" in added) throw new WriteRefusal("gone");
  return added;
}

// --- An Event that is there. ------------------------------------------------

// Google merges a time with the one that it has, so whatever the new one does not have
// is named as null, which "deletes the field"
// (https://developers.google.com/workspace/calendar/api/guides/performance).
function timeFor(time: TimeAsked, isEnd: boolean) {
  if ("minutes" in time) return { date: null, ...wallTimeOf(time, time.timeZone) };
  if ("at" in time) return { date: null, dateTime: new Date(time.at).toISOString(), timeZone: time.timeZone ?? null };
  return { date: dateOf(isEnd ? time.day + 1 : time.day), dateTime: null, timeZone: null };
}

// What a PATCH names: the fields that change and the app's own mark. As above, no line
// here writes a guest, a file or a reminder.
export function patchFor({ title, place, notes, start, end, isFor }: ChangedFields, mark: string) {
  return {
    ...(title !== undefined && { summary: title }),
    ...(place !== undefined && { location: place }),
    ...(notes !== undefined && { description: notes }),
    ...(start && { start: timeFor(start, false) }),
    ...(end && { end: timeFor(end, true) }),
    extendedProperties: { private: { ...(isFor && { [IS_FOR]: isFor.join(",") }), [MARK]: mark } },
  };
}

// Brings back a deleted Event: Google keeps its details "so that they can be restored
// (undeleted)" (Events, status). Of an occurrence it guarantees no more than its id, its
// series and its first start (the same), so what the app knows of that one goes along.
export const restoreFor = (was: KnownEvent, mark: string) => ({ status: "confirmed", ...patchFor(was.seriesId === undefined ? {} : fieldsOf(was), mark) });

// What came of an edit, with the Event as Google has it now.
export async function writtenFrom({ isDone, now, isLater }: { isDone: boolean; now?: unknown; isLater?: boolean }, id: string, timeZone: string): Promise<Written> {
  if (!isDone) {
    // An Event that cannot be read, such as one that has become a series, is left out:
    // that nothing was done is sure without it.
    const [event] = now === undefined ? [] : await changesFrom(now, timeZone, false).catch(() => []);
    return { isDone, now: event };
  }
  const [event] = now === undefined ? [{ id, isGone: true as const }] : await changesFrom(now, timeZone, false);
  if (!event) throw new Error("Google Calendar gave another Event than the one that was changed");
  return { isDone, now: event, isLater };
}
