// The only way for anyone to an Event (ADR-0013). In the Calendar, Access to the
// Area is half the question: every function here also asks which calendars this
// Member may see, before it reads an Event. lib/calendarCopy.ts writes the copy
// and gives nothing out; lib/calendarChanges.ts keeps what people ask the app to
// write, and lib/calendarHistory.ts shows that to the Parents that this file lets;
// lib/eventReminders.ts keeps who wants a Reminder and who was given one.
// calendarAccess.test.ts fails when any other file names one of its tables.
//
// One answer for no: an Event on a calendar that the caller may not see, that is
// gone or that never was gives the same refusal. A list leaves such a calendar
// out and says nothing of it: not its name, its color, when it was read, nor
// that Events were left out.
import { ConvexError } from "convex/values";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { enabledCalendarConnectors } from "../connectors";
import { MAX_MEMBERS } from "../members";
import { levelFor, requireAccess, type Caller } from "./access";
import { decide } from "./accessRules";
import { askAs, daysOfWeek, groupSameEvents, isDay, LONG_EVENT_DAYS, MAX_CALENDARS, mayAddEvent, mayChangeEvent, maySeeCalendar, type EventAsk, type Viewer, type Waits } from "./calendarRules";
import { sha256Hex } from "./sha256";

// The tables of the Calendar. A new one is added here, or its test fails.
export const CALENDAR_TABLES = ["calendars", "calendarReads", "events", "eventChanges", "calendarSettings", "eventReminders"] as const;

export const NO_SUCH_EVENT = "There is no such Event, or you may not open it";

// Rows read for one week, over all calendars: each holds up to some 17 KB, and a
// function may read 16 MiB.
export const MAX_WEEK_ROWS = 800;

// The caller, with their Access to the Calendar. No Agent has any: what one reads
// leaves the Family for good.
async function viewerOf(ctx: QueryCtx | MutationCtx, caller: Caller): Promise<Viewer> {
  if (caller.kind !== "member") throw new ConvexError("No Agent has Access to the Calendar yet");
  return { kind: caller.kind, memberId: caller.member._id, role: caller.member.role, level: await levelFor(ctx, caller, "calendar") };
}

export async function requireViewer(ctx: QueryCtx | MutationCtx, caller: Caller): Promise<Viewer> {
  const viewer = await viewerOf(ctx, caller);
  await requireAccess(ctx, caller, "calendar", "read");
  return viewer;
}

const calendarsSeenBy = async (ctx: QueryCtx, viewer: Viewer): Promise<Doc<"calendars">[]> =>
  (await ctx.db.query("calendars").take(MAX_CALENDARS)).filter((c) => maySeeCalendar(viewer, c.shownTo));

// Whether there is a calendar that the caller may see, for the app to show the
// way to it. No, and no more, also while their Access is Off.
export async function hasCalendar(ctx: QueryCtx, asking: Caller): Promise<boolean> {
  return (await calendarsSeenBy(ctx, await viewerOf(ctx, asking))).length > 0;
}

// The calendars that a Member sees, by their ids, for what is about one of them and is
// kept elsewhere: a Proposal about a calendar that is not among them is left out.
export async function calendarsOf(ctx: QueryCtx, member: Doc<"members">): Promise<Set<Id<"calendars">>> {
  return new Set((await calendarsSeenBy(ctx, await viewerOf(ctx, { kind: "member", member }))).map((c) => c._id));
}

// Whether there is a Parent who sees a calendar, and so could answer a wish about it.
export async function isSeenByAParent(ctx: QueryCtx, calendarId: Id<"calendars">): Promise<boolean> {
  const parents = (await ctx.db.query("members").take(MAX_MEMBERS)).filter((m) => m.role === "parent");
  return (await Promise.all(parents.map((parent) => calendarsOf(ctx, parent)))).some((seen) => seen.has(calendarId));
}

// Until when a copy can be taken for what the service has: it has missed three
// reads by then, or an hour of them. A failed read says so before that; this is
// for when none is tried, or none comes to its end.
const OLD_AFTER_READS = 3;
const OLD_AFTER_MS = 60 * 60_000;
function freshUntil(connectorId: string, lastReadAt: number | undefined): number | undefined {
  const every = enabledCalendarConnectors(env).find((connector) => connector.id === connectorId)?.arrives.everyMinutes ?? 0;
  return lastReadAt && lastReadAt + Math.max(OLD_AFTER_MS, OLD_AFTER_READS * every * 60_000);
}

// How far the copy of a calendar can be trusted: how old it is, and why its Events
// are old or missing, in one of two words: the service no longer shares it with the
// app, or the last read failed.
async function copyOf(ctx: QueryCtx, { _id, connectorId, notSharedSince }: Doc<"calendars">) {
  const reads = await ctx.db
    .query("calendarReads")
    .withIndex("by_calendar", (q) => q.eq("calendarId", _id))
    .unique();
  const trouble = notSharedSince !== undefined ? ("notShared" as const) : reads?.error !== undefined ? ("notRead" as const) : undefined;
  return { _id, lastReadAt: reads?.lastReadAt, freshUntil: freshUntil(connectorId, reads?.lastReadAt), trouble };
}

// The same for each that the caller may see. Apart from the week, because this
// changes with every read of a calendar, and the week with its Events.
export async function readCopies(ctx: QueryCtx, asking: Caller) {
  const calendars = await calendarsSeenBy(ctx, await requireViewer(ctx, asking));
  return await Promise.all(calendars.map(async (c) => await copyOf(ctx, c)));
}

const shownCalendar = (c: Doc<"calendars">) => ({ _id: c._id, name: c.name, color: c.color });

// What the week shows of an Event, and its own page too.
const shownEvent = (e: Doc<"events">) => ({
  _id: e._id,
  isBusy: e.isBusy,
  title: e.title,
  allDay: e.allDay,
  firstDay: e.firstDay,
  lastDay: e.lastDay,
  startAt: e.startAt,
  endAt: e.endAt,
  startZone: e.startZone,
  endZone: e.endZone,
});

// Names for those of these ids who are in the Family still.
export async function namesOf(ctx: QueryCtx): Promise<(ids: readonly Id<"members">[]) => { _id: Id<"members">; name: string }[]> {
  const members = await ctx.db.query("members").take(MAX_MEMBERS);
  return (ids) => members.filter((m) => ids.includes(m._id)).map(({ _id, name }) => ({ _id, name }));
}

// The week that starts on a day, by its number (repeat.ts): the calendars that
// the caller may see, and their Events of these days and some around them
// (daysOfWeek), for the device to sort into its own days. `more` when it stopped at
// MAX_WEEK_ROWS: some Events of these days may be missing, or none, because a row
// counts before its days are looked at. Nobody hears that there are calendars
// they may not see, so with none to see this is what it is without any.
export async function readWeek(ctx: QueryCtx, asking: Caller, first: number) {
  const viewer = await requireViewer(ctx, asking);
  if (!isDay(first)) throw new ConvexError("A week starts on a day, by its number");
  const calendars = await calendarsSeenBy(ctx, viewer);
  const { from, to } = daysOfWeek(first);
  const rows: Doc<"events">[] = [];
  let left = MAX_WEEK_ROWS;
  let more = false;
  const take = async (read: (limit: number) => Promise<Doc<"events">[]>) => {
    const found = await read(left + 1);
    if (found.length > left) more = true;
    const kept = found.slice(0, left);
    left -= kept.length;
    rows.push(...kept.filter((e) => e.firstDay <= to && e.lastDay >= from));
  };
  for (const { _id: calendarId, notSharedSince } of calendars) {
    if (notSharedSince !== undefined) continue;
    await take((limit) =>
      ctx.db
        .query("events")
        .withIndex("by_calendar_long_first", (q) => q.eq("calendarId", calendarId).eq("isLong", false).gt("firstDay", from - LONG_EVENT_DAYS).lte("firstDay", to))
        .take(limit),
    );
    await take((limit) =>
      ctx.db
        .query("events")
        .withIndex("by_calendar_long_last", (q) => q.eq("calendarId", calendarId).eq("isLong", true).gte("lastDay", from))
        .take(limit),
    );
  }
  const names = await namesOf(ctx);
  const events = groupSameEvents(rows).map((same) => ({
    ...shownEvent(same[0]),
    calendarIds: same.map((e) => e.calendarId),
    who: names(same.flatMap((e) => e.memberIds)),
  }));
  events.sort((a, b) => a.firstDay - b.firstDay || Number(b.allDay) - Number(a.allDay) || (a.startAt ?? 0) - (b.startAt ?? 0));
  return {
    calendars: calendars.map((c) => ({ ...shownCalendar(c), readFrom: c.readFrom, readTo: c.readTo })),
    events,
    more,
  };
}

// --- What starts soon, for a Reminder. --------------------------------------

export type StartingEvent = {
  // A row of it in the copy as that is now.
  eventId: Id<"events">;
  mark: string;
  startAt: number;
  title?: string;
  // No calendar that has it was read lately, so it may be at another time by now.
  isOld: boolean;
};

// The same for one Event, on whichever calendar it is, whenever its row was made and
// wherever it moved, and for no other. It names nothing.
const markOf = async ({ calendarId, externalId, uid, originalStart }: Doc<"events">): Promise<string> =>
  await sha256Hex(JSON.stringify(uid === undefined ? [calendarId, externalId] : [uid, originalStart ?? null]));

// The Events that start after one moment and until another, for each of these Members,
// the nearest first: those that they may open, and that are for them or for nobody by
// name, which is the whole Family. Whom one is for is what the week says to them. A
// Busy one is none of these, nor is one that lasts all day, which has no moment, nor
// one of a calendar that this deployment does not read.
export async function startingFor(ctx: QueryCtx | MutationCtx, members: readonly Doc<"members">[], { after, until }: { after: number; until: number }): Promise<{ member: Doc<"members">; events: StartingEvent[] }[]> {
  const inTime = await ctx.db
    .query("events")
    .withIndex("by_startAt", (q) => q.gt("startAt", after).lte("startAt", until))
    .take(MAX_WEEK_ROWS);
  const rows = await Promise.all(inTime.filter((e) => !e.isBusy).map(async (e) => ({ e, mark: await markOf(e) })));
  if (rows.length === 0) return [];
  const isRead = (c: Doc<"calendars">) => c.notSharedSince === undefined && enabledCalendarConnectors(env).some(({ id }) => id === c.connectorId);
  const calendars = (await ctx.db.query("calendars").take(MAX_CALENDARS)).filter(isRead);
  const now = Date.now();
  const copies = await Promise.all(calendars.map(async (c) => await copyOf(ctx, c)));
  const fresh = new Set(copies.filter((copy) => copy.trouble === undefined && copy.freshUntil !== undefined && copy.freshUntil >= now).map((copy) => copy._id));
  return await Promise.all(
    members.map(async (member) => {
      const viewer = await viewerOf(ctx, { kind: "member", member });
      const seen = new Set(calendars.filter((c) => maySeeCalendar(viewer, c.shownTo)).map((c) => c._id));
      const alike = new Map<string, { mark: string; same: Doc<"events">[] }>();
      for (const { e, mark } of rows) {
        if (!seen.has(e.calendarId)) continue;
        const key = `${mark} ${e.startAt}`;
        alike.set(key, { mark, same: [...(alike.get(key)?.same ?? []), e] });
      }
      const isForThem = (same: Doc<"events">[]) => same.every((e) => e.memberIds.length === 0) || same.some((e) => e.memberIds.includes(member._id));
      const events = [...alike.values()].filter(({ same }) => isForThem(same)).map(({ mark, same }) => ({ eventId: same[0]._id, mark, startAt: same[0].startAt!, title: same[0].title, isOld: !same.some((e) => fresh.has(e.calendarId)) }));
      return { member, events };
    }),
  );
}

// --- Calendars that the app may write to. -----------------------------------

// Whether a Parent's yes to writing holds: its job is still to come. A Backup holds
// no jobs, so a restore turns no calendar on.
export async function isWritingOn(ctx: QueryCtx, c: Doc<"calendars">): Promise<boolean> {
  const id = c.mayWrite && c.writeJobId ? ctx.db.system.normalizeId("_scheduled_functions", c.writeJobId) : null;
  return id !== null && (await ctx.db.system.get(id))?.state.kind === "pending";
}

export type OpenCalendar = Doc<"calendars"> & { readFrom: number; readTo: number };

// One that the app writes to for this viewer: they may add to it or ask to, the service
// still shares it, and the copy has days for an Event to show on.
async function isOpenTo(ctx: QueryCtx, viewer: Viewer, c: Doc<"calendars">): Promise<boolean> {
  const connector = enabledCalendarConnectors(env).find(({ id }) => id === c.connectorId);
  return connector?.writes !== undefined && c.notSharedSince === undefined && c.readFrom !== undefined && c.readTo !== undefined && mayAddEvent(viewer, c) && (await isWritingOn(ctx, c));
}

export const NO_SUCH_CALENDAR = "There is no such calendar, or you may not add to it";

// The calendar for a new Event of the caller's, or a refusal that is the same for
// one they may not see.
export async function calendarToAddTo(ctx: QueryCtx, asking: Caller, calendarId: string): Promise<OpenCalendar> {
  const viewer = await requireViewer(ctx, asking);
  const id = ctx.db.normalizeId("calendars", calendarId);
  const c = id && (await ctx.db.get("calendars", id));
  if (!c || !(await isOpenTo(ctx, viewer, c))) throw new ConvexError(NO_SUCH_CALENDAR);
  return c as OpenCalendar;
}

type Names = Awaited<ReturnType<typeof namesOf>>;
const namesSeeing = (c: Doc<"calendars">, names: Names) => (typeof c.shownTo === "string" ? c.shownTo : names(c.shownTo));
// What the form of an Event needs to know of a calendar that it can go to.
const calendarForForm = (c: Doc<"calendars">, names: Names, waits: Waits) => ({ ...shownCalendar(c), seenBy: namesSeeing(c, names), readFrom: c.readFrom, readTo: c.readTo, waits });

// The Member who added an Event here, while it is as they left it. Whoever changed it
// since, here or at the service, gave it another version.
export const adderOf = ({ addedBy, version }: Doc<"events">): Id<"members"> | undefined => (addedBy?.version === version ? addedBy.memberId : undefined);

// What of an Event, or of a new one, waits for a Parent when this viewer asks for it.
function waitsOf(viewer: Viewer, event?: Doc<"events">): Waits {
  const waits = (e: EventAsk) => decide(viewer.kind, viewer.level, askAs(viewer, e), { area: "calendar", child: viewer.role === "child" }) !== "allow";
  if (waits(event ? { ask: "delete", wasFor: event.memberIds, addedById: adderOf(event) } : { ask: "add", isFor: [viewer.memberId!] })) return "everything";
  return waits({ ask: "add", isFor: [] }) ? "forOthers" : "nothing";
}

// The calendars that the caller may add an Event to, or ask for one on, with who sees
// each, and the days that it can be on. Empty for whoever may do neither.
export async function readAddTo(ctx: QueryCtx, asking: Caller) {
  const viewer = await viewerOf(ctx, asking);
  const names = await namesOf(ctx);
  const seen = await calendarsSeenBy(ctx, viewer);
  const open = await Promise.all(seen.map((c) => isOpenTo(ctx, viewer, c)));
  return seen.filter((_, i) => open[i]).map((c) => calendarForForm(c, names, waitsOf(viewer)));
}

// Whether the viewer may change or delete an Event that is on a calendar of theirs, or
// ask to.
const isOpenForEdit = async (ctx: QueryCtx, viewer: Viewer, c: Doc<"calendars">, event: Doc<"events">): Promise<boolean> =>
  event.version !== "" && mayChangeEvent(viewer, c, event) && (await isOpenTo(ctx, viewer, c));

export const NOT_TO_CHANGE = "There is no such Event, or you may not change it";
export const CHANGED_SINCE = "The Event was changed in the meantime, so nothing was done. Look at it as it is now.";

// The Event that the caller wants to change or delete, in the version that they saw,
// and its calendar. One answer for each reason to refuse, but for another version:
// whoever hears that may open the Event.
export async function eventToEdit(ctx: QueryCtx, asking: Caller, eventId: string, version: string): Promise<{ event: Doc<"events">; c: OpenCalendar }> {
  const viewer = await requireViewer(ctx, asking);
  const id = ctx.db.normalizeId("events", eventId);
  const event = id && (await ctx.db.get("events", id));
  const c = event && (await ctx.db.get("calendars", event.calendarId));
  if (!event || !c || !(await isOpenForEdit(ctx, viewer, c, event))) throw new ConvexError(NOT_TO_CHANGE);
  if (event.version !== version) throw new ConvexError(CHANGED_SINCE);
  return { event, c: c as OpenCalendar };
}

// A calendar that a Member sees, with an Event on it if one is named, as they are now:
// for a Parent who decides about a Child's wish, and for the Child. Null for whoever
// does not see that calendar. No `event` for one that is gone or private by now, and
// hasWords is false where the app may show the words of no Event any more.
export async function openForWish(ctx: QueryCtx, asking: Caller, calendarId: Id<"calendars">, eventId?: string) {
  const viewer = await requireViewer(ctx, asking);
  const c = (await calendarsSeenBy(ctx, viewer)).find(({ _id }) => _id === calendarId);
  if (!c) return null;
  const hasWords = c.right !== "busy" && c.notSharedSince === undefined;
  const id = eventId === undefined ? null : ctx.db.normalizeId("events", eventId);
  const event = id && (await ctx.db.get("events", id));
  const names = await namesOf(ctx);
  return { c, names, calendar: { ...shownCalendar(c), seenBy: namesSeeing(c, names) }, hasWords, event: (hasWords && event) || undefined };
}

// The calendars whose writes a Parent may look at, each with whether the app may write
// to it for them now. A calendar that they do not see is not among them, and nothing
// says so. As everywhere, one that the service no longer shares shows no Event.
export async function calendarsWithHistory(ctx: QueryCtx, asking: Caller): Promise<{ c: Doc<"calendars">; isOpen: boolean }[]> {
  const viewer = await requireViewer(ctx, asking);
  if (viewer.role !== "parent") throw new ConvexError("Only a Parent sees what the app changed");
  const seen = (await calendarsSeenBy(ctx, viewer)).filter((c) => c.notSharedSince === undefined);
  return await Promise.all(seen.map(async (c) => ({ c, isOpen: await isOpenTo(ctx, viewer, c) })));
}

// An Event of a calendar as the copy has it now, for code that has asked before
// whether the caller may see that calendar.
export const eventInCopy = async (ctx: QueryCtx, calendarId: Id<"calendars">, externalId: string): Promise<Doc<"events"> | null> =>
  await ctx.db
    .query("events")
    .withIndex("by_calendar_external", (q) => q.eq("calendarId", calendarId).eq("externalId", externalId))
    .unique();

// The same for the occurrences of a series, the first one first. The app asks for those of
// a series that it added, which has a few at most (MAX_TIMES in calendarRepeats.ts).
export const seriesInCopy = async (ctx: QueryCtx, calendarId: Id<"calendars">, seriesId: string, most = MAX_WEEK_ROWS): Promise<Doc<"events">[]> =>
  await ctx.db
    .query("events")
    .withIndex("by_calendar_series", (q) => q.eq("calendarId", calendarId).eq("seriesId", seriesId))
    .take(most);

// --- One Event. -------------------------------------------------------------

// One Event, with each calendar it is on that the caller may see, and who sees
// that one. The Event of the week that is on two calendars opens as one here too.
export async function openEvent(ctx: QueryCtx, asking: Caller, eventId: string) {
  const viewer = await requireViewer(ctx, asking);
  const id = ctx.db.normalizeId("events", eventId);
  const event = id ? await ctx.db.get("events", id) : null;
  const calendars = (await calendarsSeenBy(ctx, viewer)).filter((c) => c.notSharedSince === undefined);
  if (!event || !calendars.some((c) => c._id === event.calendarId)) throw new ConvexError(NO_SUCH_EVENT);
  const others = event.isBusy || event.uid === undefined ? [] : calendars.filter((c) => c._id !== event.calendarId);
  const alike = await Promise.all(
    others.map((c) =>
      ctx.db
        .query("events")
        .withIndex("by_calendar_uid_start", (q) => {
          const ofUid = q.eq("calendarId", c._id).eq("uid", event.uid).eq("startAt", event.startAt);
          // The first day of one with a moment is another in another time zone.
          return event.startAt === undefined ? ofUid.eq("firstDay", event.firstDay) : ofUid;
        })
        .take(MAX_WEEK_ROWS / MAX_CALENDARS),
    ),
  );
  const [same] = groupSameEvents([event, ...alike.flat()]);
  const names = await namesOf(ctx);
  const own = calendars.find((c) => c._id === event.calendarId)!;
  return {
    ...shownEvent(event),
    // What it takes to change or delete it, for whoever may or may ask to, and nothing
    // for the rest.
    // Of one that has more text than the copy keeps, none of it can be changed here.
    edit: (await isOpenForEdit(ctx, viewer, own, event))
      ? { version: event.version, mayChange: event.isCut !== true, isOccurrence: event.seriesId !== undefined, memberIds: event.memberIds, timeZone: own.timeZone, calendar: calendarForForm(own, names, waitsOf(viewer, event)) }
      : undefined,
    place: event.place,
    notes: event.notes,
    isCut: event.isCut === true,
    link: event.link,
    who: names(same.flatMap((e) => e.memberIds)),
    // Seen by "everyone", "parents", or the Members by name.
    calendars: calendars
      .filter((c) => same.some((e) => e.calendarId === c._id))
      .map((c) => ({ ...shownCalendar(c), seenBy: namesSeeing(c, names) })),
  };
}
