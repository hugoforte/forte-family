// The only way for anyone to an Event (ADR-0013). In the Calendar, Access to the
// Area is half the question: every function here also asks which calendars this
// Member may see, before it reads an Event. lib/calendarCopy.ts writes the copy
// and gives nothing out; lib/calendarChanges.ts keeps what people ask the app to
// write, and lib/calendarHistory.ts shows that to the Parents that this file lets.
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
import { daysOfWeek, groupSameEvents, isDay, LONG_EVENT_DAYS, MAX_CALENDARS, mayAddEvent, mayChangeEvent, maySeeCalendar, type Viewer } from "./calendarRules";

// The tables of the Calendar. A new one is added here, or its test fails.
export const CALENDAR_TABLES = ["calendars", "calendarReads", "events", "eventChanges"] as const;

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

async function requireViewer(ctx: QueryCtx | MutationCtx, caller: Caller): Promise<Viewer> {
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

// Until when a copy can be taken for what the service has: it has missed three
// reads by then, or an hour of them. A failed read says so before that; this is
// for when none is tried, or none comes to its end.
const OLD_AFTER_READS = 3;
const OLD_AFTER_MS = 60 * 60_000;
function freshUntil(connectorId: string, lastReadAt: number | undefined): number | undefined {
  const every = enabledCalendarConnectors(env).find((connector) => connector.id === connectorId)?.arrives.everyMinutes ?? 0;
  return lastReadAt && lastReadAt + Math.max(OLD_AFTER_MS, OLD_AFTER_READS * every * 60_000);
}

// How far the copy of each calendar can be trusted that the caller may see: how
// old it is, and why its Events are old or missing, in one of two words: the
// service no longer shares it with the app, or the last read failed. Apart from
// the week, because this changes with every read of a calendar, and the week with
// its Events.
export async function readCopies(ctx: QueryCtx, asking: Caller) {
  const calendars = await calendarsSeenBy(ctx, await requireViewer(ctx, asking));
  return await Promise.all(
    calendars.map(async ({ _id, connectorId, notSharedSince }) => {
      const reads = await ctx.db
        .query("calendarReads")
        .withIndex("by_calendar", (q) => q.eq("calendarId", _id))
        .unique();
      const trouble = notSharedSince !== undefined ? ("notShared" as const) : reads?.error !== undefined ? ("notRead" as const) : undefined;
      return { _id, lastReadAt: reads?.lastReadAt, freshUntil: freshUntil(connectorId, reads?.lastReadAt), trouble };
    }),
  );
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

// --- Calendars that the app may write to. -----------------------------------

// Whether a Parent's yes to writing holds: its job is still to come. A Backup holds
// no jobs, so a restore turns no calendar on.
export async function isWritingOn(ctx: QueryCtx, c: Doc<"calendars">): Promise<boolean> {
  const id = c.mayWrite && c.writeJobId ? ctx.db.system.normalizeId("_scheduled_functions", c.writeJobId) : null;
  return id !== null && (await ctx.db.system.get(id))?.state.kind === "pending";
}

export type OpenCalendar = Doc<"calendars"> & { readFrom: number; readTo: number };

// One that the app writes to for this viewer: they may add to it, the service still
// shares it, and the copy has days for an Event to show on.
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
const calendarForForm = (c: Doc<"calendars">, names: Names) => ({ ...shownCalendar(c), seenBy: namesSeeing(c, names), readFrom: c.readFrom, readTo: c.readTo });

// The calendars that the caller may add an Event to, with who sees each, and the
// days that it can be on. Empty for whoever may add to none.
export async function readAddTo(ctx: QueryCtx, asking: Caller) {
  const viewer = await viewerOf(ctx, asking);
  const names = await namesOf(ctx);
  const seen = await calendarsSeenBy(ctx, viewer);
  const open = await Promise.all(seen.map((c) => isOpenTo(ctx, viewer, c)));
  return seen.filter((_, i) => open[i]).map((c) => calendarForForm(c, names));
}

// Whether the viewer may change or delete an Event that is on a calendar of theirs.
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
    // What it takes to change or delete it, for whoever may, and nothing for the rest.
    // Of one that has more text than the copy keeps, none of it can be changed here.
    edit: (await isOpenForEdit(ctx, viewer, own, event))
      ? { version: event.version, mayChange: event.isCut !== true, isOccurrence: event.seriesId !== undefined, memberIds: event.memberIds, timeZone: own.timeZone, calendar: calendarForForm(own, names) }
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
