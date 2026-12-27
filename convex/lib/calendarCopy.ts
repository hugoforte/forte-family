// The app's copy of the Family's calendars (ADR-0013): the only code that writes
// it. It gives no Event to anyone; calendarAccess.ts does that.
// convex/calendarSync.ts reads the service and calls this, and
// calendarChanges.ts, once the app has written an Event to a calendar.
//
// One read of a calendar is the current one: the newest that began (readRun). An
// older one, or one of a calendar that was taken out, writes nothing any more.
import { ConvexError, v } from "convex/values";
import { env, type MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { enabledCalendarConnectors } from "../connectors";
import type { CalendarConnector, CalendarRefusalKind, ReadFrom } from "../connectors/types";
import type { EventChange } from "./calendarEvents";
import { CALENDAR_COLORS, MAX_CALENDARS, MAX_EVENTS, NEW_CALENDAR_SHOWN_TO, type CalendarColor, type CalendarRight } from "./calendarRules";
import { dropWishesOn, emptyWishesAbout } from "./calendarWishes";
import { requireName } from "./email";
import { guestMark } from "./guestMark";
import { waitingJob } from "./notify";
import { MAX_MEMBERS } from "../members";
import { atMinutes, dayOf, isTimeZone } from "./repeat";

export const calendarIdValidator = v.id("calendars");
export type CalendarId = Id<"calendars">;

const MINUTE = 60_000;
const DAY_MS = 24 * 60 * MINUTE;

// The days of the copy, before today and after it.
export const DAYS_BACK = 35;
export const DAYS_AHEAD = 400;
// The whole of them is read again once the copy begins this many days too early,
// so that a change the service did not tell cannot stay, and the days move on.
const WHOLE_EVERY_DAYS = 7;
// A service that says a calendar with more Events than this is empty has to say
// it twice.
export const EMPTY_BELIEVED_UP_TO = 20;
// How long the copy of a calendar that is no longer shared stays, for one that
// comes back.
const NOT_SHARED_DAYS = 7;

// Events written, and Events looked through, at once: as many as a function can
// read, with their notes.
export const KEPT_AT_ONCE = 100;
export const FORGOTTEN_AT_ONCE = 200;

// --- Calendars. -------------------------------------------------------------

export type NewCalendar = {
  connectorId: string;
  externalId: string;
  name: string;
  color: CalendarColor;
  timeZone: string;
  right: CalendarRight;
  ownerId?: Id<"members">;
  shownTo?: "everyone" | "parents" | Id<"members">[];
  addedById?: Id<"members">;
};

export const hasCalendars = async (ctx: MutationCtx): Promise<boolean> => (await ctx.db.query("calendars").first()) !== null;

// Puts a calendar in the app, and reads it at once. The app may not change it.
export async function addCalendar(ctx: MutationCtx, { shownTo = NEW_CALENDAR_SHOWN_TO, ...c }: NewCalendar): Promise<Id<"calendars">> {
  if (!isTimeZone(c.timeZone)) throw new ConvexError("That is not a time zone");
  if (!CALENDAR_COLORS.includes(c.color)) throw new ConvexError("That is not a color for a calendar");
  if ((await ctx.db.query("calendars").take(MAX_CALENDARS)).length === MAX_CALENDARS) throw new ConvexError(`The app shows at most ${MAX_CALENDARS} calendars`);
  const same = await ctx.db
    .query("calendars")
    .withIndex("by_connector_external", (q) => q.eq("connectorId", c.connectorId).eq("externalId", c.externalId))
    .first();
  if (same) throw new ConvexError("That calendar is in the app already");
  const calendarId = await ctx.db.insert("calendars", { ...c, name: requireName(c.name), shownTo, mayWrite: false });
  const readsId = await ctx.db.insert("calendarReads", { calendarId, connectorId: c.connectorId, held: 0, failures: 0, nextReadAt: Date.now() });
  const connector = connectorOf(c.connectorId);
  if (connector) await startRead(ctx, { _id: readsId, calendarId }, connector);
  return calendarId;
}

// Takes a calendar out of the app. Its Events open for nobody from here on, and
// their rows go in runs of their own, because one function cannot read those of
// every calendar. Nothing at the service changes. The job that lets the app write to
// it goes too: a restore that brings the calendar back would find it still to come.
export async function dropCalendar(ctx: MutationCtx, calendarId: Id<"calendars">): Promise<void> {
  const reads = await readsOf(ctx, calendarId);
  const job = await waitingJob(ctx, { jobId: (await ctx.db.get("calendars", calendarId))?.writeJobId });
  if (job) await ctx.scheduler.cancel(job);
  await dropWishesOn(ctx, calendarId);
  await ctx.db.delete("calendars", calendarId);
  await ctx.db.delete("calendarReads", reads._id);
  await ctx.scheduler.runAfter(0, internal.calendarSync.forget, { calendarId });
}

// Deletes the copy of a calendar that is no longer in the app, and what the app was
// asked to write to it, some at a time.
export async function forgetSomeEvents(ctx: MutationCtx, calendarId: Id<"calendars">): Promise<void> {
  if (await ctx.db.get("calendars", calendarId)) return;
  const events = await ctx.db
    .query("events")
    .withIndex("by_calendar_external", (q) => q.eq("calendarId", calendarId))
    .take(FORGOTTEN_AT_ONCE);
  for (const e of events) await ctx.db.delete("events", e._id);
  const changes = await ctx.db
    .query("eventChanges")
    .withIndex("by_calendar_external", (q) => q.eq("calendarId", calendarId))
    .take(FORGOTTEN_AT_ONCE);
  for (const change of changes) await ctx.db.delete("eventChanges", change._id);
  if (events.length === FORGOTTEN_AT_ONCE || changes.length === FORGOTTEN_AT_ONCE) await ctx.scheduler.runAfter(0, internal.calendarSync.forget, { calendarId });
}

// A Member leaving the Family takes their own calendars with them, and is named
// by no other. One shown to them alone is then shown to nobody.
export async function dropCalendarsOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  for (const c of await ctx.db.query("calendars").take(MAX_CALENDARS)) {
    if (c.ownerId === memberId) await dropCalendar(ctx, c._id);
    else if (typeof c.shownTo !== "string" && c.shownTo.includes(memberId)) {
      await ctx.db.patch("calendars", c._id, { shownTo: c.shownTo.filter((id) => id !== memberId) });
    }
  }
}

// --- When a calendar is read. -----------------------------------------------

const connectorOf = (connectorId: string): CalendarConnector | undefined => enabledCalendarConnectors(env).find((c) => c.id === connectorId);

async function readsOf(ctx: MutationCtx, calendarId: Id<"calendars">): Promise<Doc<"calendarReads">> {
  const reads = await ctx.db
    .query("calendarReads")
    .withIndex("by_calendar", (q) => q.eq("calendarId", calendarId))
    .unique();
  if (!reads) throw new Error(`Calendar ${calendarId} has no row for its reads`);
  return reads;
}

async function startRead(ctx: MutationCtx, reads: Pick<Doc<"calendarReads">, "_id" | "calendarId">, connector: CalendarConnector): Promise<void> {
  await ctx.db.patch("calendarReads", reads._id, { nextReadAt: Date.now() + connector.arrives.everyMinutes * MINUTE });
  await ctx.scheduler.runAfter(0, internal.calendarSync.read, { calendarId: reads.calendarId });
}

// Starts a read of each calendar that is due, in an action of its own. One of a
// Connector that is off here is left as it is, so a deployment without it (a
// restore drill's) asks for nothing and writes nothing.
export async function startDueReads(ctx: MutationCtx): Promise<void> {
  const now = Date.now();
  for (const connector of enabledCalendarConnectors(env)) {
    const due = await ctx.db
      .query("calendarReads")
      .withIndex("by_connector_next_read", (q) => q.eq("connectorId", connector.id).lte("nextReadAt", now))
      .take(MAX_CALENDARS);
    for (const reads of due) await startRead(ctx, reads, connector);
  }
}

export type Days = { from: number; to: number };

// What a read needs to know. It has the calendar's address, so a function that
// returns it declares no `returns`.
export type BegunRead = {
  run: number;
  connectorId: string;
  externalId: string;
  timeZone: string;
  right: string;
  // What to ask for: the changes since a token, for the days that the copy holds,
  // or the whole of `whole`, which holds good also when the token does not.
  since?: { token: string; days: Days };
  whole: Days;
};

export const timeOf = (days: Days, timeZone: string): ReadFrom => ({ startAt: atMinutes(days.from, 0, timeZone), endAt: atMinutes(days.to + 1, 0, timeZone) });

const runAfter = (last: number | undefined): number => Math.max(Date.now(), (last ?? 0) + 1);

export async function beginRead(ctx: MutationCtx, calendarId: Id<"calendars">): Promise<BegunRead | null> {
  const c = await ctx.db.get("calendars", calendarId);
  if (!c || !connectorOf(c.connectorId)) return null;
  const { _id, readRun, syncToken: token } = await readsOf(ctx, calendarId);
  const now = Date.now();
  const run = runAfter(readRun);
  await ctx.db.patch("calendarReads", _id, { readRun: run });
  const today = dayOf(now, c.timeZone);
  const whole = { from: today - DAYS_BACK, to: today + DAYS_AHEAD };
  const { connectorId, externalId, timeZone, right, readFrom: from, readTo: to } = c;
  const isWhole = token === undefined || from === undefined || to === undefined || Math.abs(whole.from - from) >= WHOLE_EVERY_DAYS;
  return { run, connectorId, externalId, timeZone, right, whole, ...(!isWhole && { since: { token, days: { from, to } } }) };
}

// The calendar and its row of reads, while this read is the current one.
async function currentRead(ctx: MutationCtx, calendarId: Id<"calendars">, run: number): Promise<{ c: Doc<"calendars">; reads: Doc<"calendarReads"> } | null> {
  const c = await ctx.db.get("calendars", calendarId);
  if (!c) return null;
  const reads = await readsOf(ctx, calendarId);
  return reads.readRun === run ? { c, reads } : null;
}

// Changes a calendar only where it is not so already: every open week reads the
// row, and would read all its Events again.
async function changeCalendar(ctx: MutationCtx, c: Doc<"calendars">, to: Partial<Pick<Doc<"calendars">, "right" | "readFrom" | "readTo" | "notSharedSince">>): Promise<void> {
  const isChanged = (Object.keys(to) as (keyof typeof to)[]).some((field) => to[field] !== c[field]);
  if (isChanged) await ctx.db.patch("calendars", c._id, to);
}

// --- What a read writes. ----------------------------------------------------

type EventFields = Omit<Doc<"events">, "_id" | "_creationTime">;

// Whom an Event is for: whom the app wrote on it, else the Members among its
// guests, else the Member whose calendar it is, else nobody, which means that
// the app cannot tell. A Busy one says no more than whose calendar it is on.
async function whoOf(ctx: MutationCtx, c: Doc<"calendars">): Promise<(change: EventChange) => Id<"members">[]> {
  const members = await ctx.db.query("members").take(MAX_MEMBERS);
  const owner = members.filter((m) => m._id === c.ownerId);
  const marks = await Promise.all(members.map((m) => guestMark(m.email)));
  return ({ isFor, guests }) => {
    if (isFor) return members.filter((m) => isFor.includes(m._id)).map((m) => m._id);
    const invited = members.filter((_, i) => guests?.includes(marks[i]));
    return (invited.length > 0 ? invited : owner).map((m) => m._id);
  };
}

function isSame(row: Doc<"events">, fields: EventFields): boolean {
  const { _id, _creationTime, ...old } = row;
  const text = (o: object) => JSON.stringify(Object.entries(o).filter(([, value]) => value !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));
  return text(old) === text(fields);
}

// "stale": this read is no longer the current one. "full": the calendar would
// hold too many. "unknown", in a read of changes alone: something went that the copy
// does not know, which can be a series that the service names by its own id and not
// by its occurrences; or an occurrence came that it does not know, which can stand
// in the place of one that is told nowhere.
export type Kept = "kept" | "stale" | "full" | "unknown";

const rowOf = async (ctx: MutationCtx, calendarId: Id<"calendars">, externalId: string): Promise<Doc<"events"> | null> =>
  await ctx.db
    .query("events")
    .withIndex("by_calendar_external", (q) => q.eq("calendarId", calendarId).eq("externalId", externalId))
    .unique();

// Writes some changes, or nothing at all when they are not "kept".
export async function keepChanges(ctx: MutationCtx, calendarId: Id<"calendars">, run: number, changes: EventChange[], isOfChanges: boolean): Promise<Kept> {
  const current = await currentRead(ctx, calendarId, run);
  if (!current) return "stale";
  const { c, reads } = current;
  const rows = await Promise.all(changes.map((change) => rowOf(ctx, calendarId, change.externalId)));
  if (isOfChanges && changes.some(({ isGone, seriesId }, i) => !rows[i] && (isGone || seriesId !== undefined))) return "unknown";
  // An older answer never replaces a newer one, but for one that shows less.
  const applies = changes.map(({ updatedAt, event }, i) => {
    const row = rows[i];
    return !row || updatedAt === undefined || updatedAt >= row.updatedAt || (event?.isBusy === true && !row.isBusy);
  });
  const held = changes.reduce((n, { event }, i) => n + (applies[i] ? Number(event !== undefined) - Number(rows[i] !== null) : 0), reads.held);
  if (held > MAX_EVENTS && held > reads.held) return "full";
  const who = await whoOf(ctx, c);
  // The Events that nobody can open from now on.
  const closed: Id<"events">[] = [];
  for (const [i, change] of changes.entries()) {
    const row = rows[i];
    if (!applies[i]) continue;
    if (row && !row.isBusy && change.event?.isBusy !== false) closed.push(row._id);
    if (!change.event) {
      if (row) await ctx.db.delete("events", row._id);
      continue;
    }
    if (change.event.isBusy && !row?.isBusy) for (const id of [change.externalId, change.seriesId ?? []].flat()) await forgetWritten(ctx, calendarId, id);
    const fields: EventFields = { calendarId, externalId: change.externalId, ...change.event, memberIds: who(change), addedBy: row?.addedBy };
    if (!row) await ctx.db.insert("events", fields);
    else if (!isSame(row, fields)) await ctx.db.replace("events", row._id, fields);
  }
  await emptyWishesAbout(ctx, closed);
  if (held !== reads.held) await ctx.db.patch("calendarReads", reads._id, { held });
  return "kept";
}

// Of an Event that is private now, nothing stays of what the app wrote to it but that
// it did. The same for the series that it is one of, which has the same words.
async function forgetWritten(ctx: MutationCtx, calendarId: Id<"calendars">, externalId: string): Promise<void> {
  const changes = await ctx.db
    .query("eventChanges")
    .withIndex("by_calendar_external", (q) => q.eq("calendarId", calendarId).eq("externalId", externalId))
    .collect();
  for (const { _id } of changes) await ctx.db.patch("eventChanges", _id, { asked: undefined, before: undefined, fields: undefined });
}

// Puts in the copy what the app itself has just put on the calendar, so that the
// week shows it at once: one Event, or the occurrences of a series, at most KEPT_AT_ONCE.
// A read that is on its way may have begun before that, and would take it out again: it
// is the current one no more, and another starts.
//
// addedById: the Member whose Event it is and stays, because nobody else had a hand in
// it. A read that was quicker than this may have brought it already.
export async function keepWritten(ctx: MutationCtx, calendarId: Id<"calendars">, changes: EventChange[], addedById?: Id<"members">): Promise<void> {
  const c = await ctx.db.get("calendars", calendarId);
  const connector = c && connectorOf(c.connectorId);
  if (!connector) return;
  const reads = await readsOf(ctx, calendarId);
  const run = runAfter(reads.readRun);
  await ctx.db.patch("calendarReads", reads._id, { readRun: run });
  // A copy that is full keeps it out. The read that starts now makes room for it.
  await keepChanges(ctx, calendarId, run, changes, false);
  for (const change of addedById ? changes : []) {
    const row = await rowOf(ctx, calendarId, change.externalId);
    if (row && row.version === change.event?.version) await ctx.db.patch("events", row._id, { addedBy: { memberId: addedById!, version: row.version } });
  }
  await startRead(ctx, reads, connector);
}

// Reads a calendar now, because its copy is known to be behind.
export async function readAgain(ctx: MutationCtx, calendarId: Id<"calendars">): Promise<void> {
  const c = await ctx.db.get("calendars", calendarId);
  const connector = c && connectorOf(c.connectorId);
  if (connector) await startRead(ctx, await readsOf(ctx, calendarId), connector);
}

// Deletes the Events that a whole read did not bring, some at a time: those after
// an id, and says after which one to go on.
export async function dropOthers(ctx: MutationCtx, calendarId: Id<"calendars">, run: number, kept: readonly string[], after: string): Promise<{ isCurrent: boolean; after?: string }> {
  const current = await currentRead(ctx, calendarId, run);
  if (!current) return { isCurrent: false };
  const rows = await ctx.db
    .query("events")
    .withIndex("by_calendar_external", (q) => q.eq("calendarId", calendarId).gt("externalId", after))
    .take(FORGOTTEN_AT_ONCE);
  const ids = new Set(kept);
  const gone = rows.filter((e) => !ids.has(e.externalId));
  for (const e of gone) await ctx.db.delete("events", e._id);
  await emptyWishesAbout(ctx, gone.map((e) => e._id));
  // From here on the copy does not hold the days it says. If this read breaks off,
  // the changes since the token would not bring back what went, so the next one is
  // whole too.
  if (gone.length > 0) await ctx.db.patch("calendarReads", current.reads._id, { held: current.reads.held - gone.length, syncToken: undefined });
  return { isCurrent: true, after: rows.length === FORGOTTEN_AT_ONCE ? rows[rows.length - 1].externalId : undefined };
}

// Whether a whole read that found no Event is to be believed. A calendar that
// held many is not emptied on one answer: the next read has to say it again. That
// one is whole too, because what made this one so holds until a read ends.
export async function believesEmpty(ctx: MutationCtx, calendarId: Id<"calendars">, run: number): Promise<boolean> {
  const reads = (await currentRead(ctx, calendarId, run))?.reads;
  if (!reads) return false;
  if (reads.held <= EMPTY_BELIEVED_UP_TO || reads.wasEmpty === true) return true;
  await ctx.db.patch("calendarReads", reads._id, { wasEmpty: true });
  return false;
}

export type ReadResult = { token?: string; right: string; days: Days };

// The end of a read, once everything it brought is written: only now does the
// next one start from its token.
export async function finishRead(ctx: MutationCtx, calendarId: Id<"calendars">, run: number, { token, right, days }: ReadResult): Promise<void> {
  const current = await currentRead(ctx, calendarId, run);
  if (!current) return;
  await changeCalendar(ctx, current.c, { right, readFrom: days.from, readTo: days.to, notSharedSince: undefined });
  await ctx.db.patch("calendarReads", current.reads._id, { syncToken: token, lastReadAt: Date.now(), failures: 0, error: undefined, wasEmpty: undefined });
}

// "fault": anything but a refusal of the service.
export type ReadFailure = Exclude<CalendarRefusalKind, "tokenEnded"> | "fault";

// A read that failed leaves the copy as it is, and the next one waits longer each
// time, up to a day. When the service does not share the calendar any more, its
// Events are shown to nobody from now on; true once their copy is to go as well.
export async function failRead(ctx: MutationCtx, calendarId: Id<"calendars">, run: number, failure: ReadFailure, waitMs = 0): Promise<boolean> {
  const current = await currentRead(ctx, calendarId, run);
  if (!current) return false;
  const { c, reads } = current;
  const now = Date.now();
  const failures = reads.failures + 1;
  const every = (connectorOf(c.connectorId)?.arrives.everyMinutes ?? 60) * MINUTE;
  const needsAPerson = failure === "notShared" || failure === "signInRefused";
  // A calendar whose next read is at no number would never be due again.
  const wait = needsAPerson ? DAY_MS : Math.min(Math.max(every * 2 ** failures, Number.isNaN(waitMs) ? 0 : waitMs), DAY_MS);
  const notSharedSince = failure === "notShared" ? (c.notSharedSince ?? now) : c.notSharedSince;
  const isForgotten = notSharedSince !== undefined && now - notSharedSince >= NOT_SHARED_DAYS * DAY_MS;
  await changeCalendar(ctx, c, { notSharedSince, ...(isForgotten && { readFrom: undefined, readTo: undefined }) });
  await ctx.db.patch("calendarReads", reads._id, {
    failures,
    error: failure,
    nextReadAt: now + wait,
    // Whatever changed while it was not shared is in no list of changes.
    ...(failure === "notShared" && { syncToken: undefined }),
  });
  return isForgotten && reads.held > 0;
}
