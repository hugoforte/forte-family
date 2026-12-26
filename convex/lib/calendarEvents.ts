// What a calendar Connector brings, made into what the copy keeps: reduced to
// Busy where it is private, cut at the limits, and with its days worked out.
// Free of the database, and run before an Event is passed on to any other
// function. Nothing here repeats what it could not read, in an error or a log.
import { isDay, isLongEvent, isPlainEvent } from "./calendarRules";
import { dayOf, isTimeZone } from "./repeat";

export const MAX_EVENT_TITLE = 300;
export const MAX_EVENT_PLACE = 300;
export const MAX_EVENT_NOTES = 4000;
const MAX_ID = 1024;
const MAX_LINK = 2000;
// Guests looked at for Members among them.
const MAX_GUESTS = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

// An Event as the copy keeps it, but for its calendar and whom it is for.
export type CopiedEvent = {
  version: string;
  updatedAt: number;
  isBusy: boolean;
  uid?: string;
  seriesId?: string;
  originalStart?: string;
  allDay: boolean;
  firstDay: number;
  lastDay: number;
  isLong: boolean;
  startAt?: number;
  endAt?: number;
  startZone?: string;
  endZone?: string;
  title?: string;
  place?: string;
  notes?: string;
  isCut?: boolean;
  link?: string;
  changeable: boolean;
};

// One change to the copy: the Event as it is now, or none for one that the copy
// is not to hold. What says whom it is for goes along, and is not kept, and so do
// its series, which a Busy one keeps nothing of, and whether the service has it no
// more.
export type EventChange = {
  externalId: string;
  // Absent for one that is gone when the service does not say since when.
  updatedAt?: number;
  event?: CopiedEvent;
  isGone?: true;
  seriesId?: string;
  isFor?: string[];
  guests?: string[];
};

type Days = { from: number; to: number };

// Plain text, whatever it looks like: a tag stays the letters it is made of.
// Goes without what no text needs and Convex refuses (half a character).
export function plainText(raw: unknown, max: number, lines: boolean): { text?: string; isCut: boolean } {
  if (typeof raw !== "string") return { isCut: false };
  const clean = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\p{Surrogate}/gu, "")
    .replace(lines ? /[^\P{Cc}\n\t]/gu : /\p{Cc}+/gu, lines ? "" : " ")
    .trim();
  const text = clean.slice(0, max).replace(/\p{Surrogate}/gu, "");
  return { text: text || undefined, isCut: clean.length > max };
}

const idOf = (raw: unknown, max = MAX_ID): string | undefined => {
  const { text, isCut } = plainText(raw, max, false);
  return isCut || text !== raw ? undefined : text;
};

const zoneOf = (raw: unknown): string | undefined => (typeof raw === "string" && raw.length <= 64 && isTimeZone(raw) ? raw : undefined);

// An address to open in a browser, with no name or password in it.
function linkOf(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > MAX_LINK) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password && url.href.length <= MAX_LINK ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const idsOf = (raw: unknown): string[] | undefined => (Array.isArray(raw) ? raw.slice(0, MAX_GUESTS).flatMap((x) => idOf(x, 320) ?? []) : undefined);

type Times = Pick<CopiedEvent, "allDay" | "firstDay" | "lastDay" | "startAt" | "endAt" | "startZone" | "endZone">;

// The days of one with times are days in the calendar's time zone. One that
// ends at midnight has no part in the day that begins then.
function timesOf(raw: unknown, timeZone: string): Times | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { firstDay, lastDay, startAt, endAt, startZone, endZone } = raw as Record<string, unknown>;
  if (firstDay !== undefined || lastDay !== undefined) {
    return typeof firstDay === "number" && typeof lastDay === "number" && isDay(firstDay) && isDay(lastDay) && firstDay <= lastDay ? { allDay: true, firstDay, lastDay } : null;
  }
  const isMoment = (at: unknown): at is number => typeof at === "number" && Number.isInteger(at) && isDay(Math.floor(at / DAY_MS));
  if (!isMoment(startAt) || !isMoment(endAt) || endAt < startAt) return null;
  const days = { firstDay: dayOf(startAt, timeZone), lastDay: dayOf(Math.max(startAt, endAt - 1), timeZone) };
  return isDay(days.firstDay) ? { allDay: false, ...days, startAt, endAt, startZone: zoneOf(startZone), endZone: zoneOf(endZone) } : null;
}

// What a change from the service means for the copy; null for one without an id,
// which nothing can be done with. One that cannot be read, or that is not in the
// days the copy holds, is one that the copy is not to hold. Whatever does not say
// that it is public is private.
export function changeOf(raw: unknown, calendar: { timeZone: string; right: string }, days: Days, now: number): EventChange | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const externalId = idOf(r.id);
  if (externalId === undefined) return null;
  // A time still to come would keep every later change out.
  const said = typeof r.updatedAt === "number" && Number.isFinite(r.updatedAt) ? Math.min(r.updatedAt, now) : undefined;
  if (r.isGone !== undefined) return { externalId, updatedAt: said, isGone: true };
  const times = timesOf(r.when, calendar.timeZone);
  const seriesId = idOf(r.seriesId);
  if (!times || times.firstDay > days.to || times.lastDay < days.from) return { externalId, updatedAt: said, seriesId };
  const updatedAt = said ?? now;
  const kept = { version: idOf(r.version) ?? "", updatedAt, isLong: isLongEvent(times.firstDay, times.lastDay) };
  const maySeeMore = calendar.right === "read" || calendar.right === "write";
  if (r.isPrivate !== false || !maySeeMore) {
    // Not its time zones either: they say where somebody is.
    const { allDay, firstDay, lastDay, startAt, endAt } = times;
    return { externalId, updatedAt, seriesId, event: { ...kept, isBusy: true, allDay, firstDay, lastDay, startAt, endAt, changeable: false } };
  }
  const [title, place, notes] = [plainText(r.title, MAX_EVENT_TITLE, false), plainText(r.place, MAX_EVENT_PLACE, false), plainText(r.notes, MAX_EVENT_NOTES, true)];
  const traits = (typeof r.traits === "object" && r.traits !== null ? r.traits : {}) as Record<string, unknown>;
  const event: CopiedEvent = {
    ...kept,
    ...times,
    isBusy: false,
    uid: idOf(r.uid),
    seriesId,
    originalStart: idOf(r.originalStart, 64),
    title: title.text,
    place: place.text,
    notes: notes.text,
    isCut: title.isCut || place.isCut || notes.isCut ? true : undefined,
    link: linkOf(r.link),
    changeable: isPlainEvent({
      isBusy: false,
      isInvitation: traits.isInvitation !== false,
      hasGuests: traits.hasGuests !== false,
      isMadeByService: traits.isMadeByService !== false,
      isLocked: traits.isLocked !== false,
    }),
  };
  return { externalId, updatedAt, event, seriesId, isFor: idsOf(r.isFor), guests: idsOf(r.guests) };
}

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

// The changes in batches, each of at most so many, and of so many bytes unless
// one change alone has more.
export function batchesOf(changes: readonly EventChange[], maxCount: number, maxBytes: number): { batch: EventChange[]; bytes: number }[] {
  const batches: { batch: EventChange[]; bytes: number }[] = [];
  for (const change of changes) {
    const bytes = bytesOf(change);
    const last = batches[batches.length - 1];
    if (last && last.batch.length < maxCount && last.bytes + bytes <= maxBytes) {
      last.batch.push(change);
      last.bytes += bytes;
    } else batches.push({ batch: [change], bytes });
  }
  return batches;
}

// The Events that a whole read keeps, the earliest first, and the last day it
// then holds: at most `max` of them. Past that it holds fewer days and some room
// to spare, so that the next Event does not make it read everything again.
export function fitting(changes: readonly EventChange[], days: Days, max: number): { kept: EventChange[]; to: number } {
  const events = changes.flatMap((c) => (c.event ? [{ change: c, firstDay: c.event.firstDay }] : [])).sort((a, b) => a.firstDay - b.firstDay);
  if (events.length <= max) return { kept: events.map((e) => e.change), to: days.to };
  const to = Math.max(days.from, events[Math.floor(max * 0.9)].firstDay) - 1;
  return { kept: events.filter((e) => e.firstDay <= to).map((e) => e.change), to };
}
