// The only way for anyone to an Event (ADR-0013). In the Calendar, Access to the
// Area is half the question: every function here also asks which calendars this
// Member may see, before it reads an Event. lib/calendarCopy.ts writes the copy
// and gives nothing out. calendarAccess.test.ts fails when any other file names
// one of its tables.
//
// One answer for no: an Event on a calendar that the caller may not see, that is
// gone or that never was gives the same refusal. A list leaves such a calendar
// out and says nothing of it: not its name, its color, when it was read, nor
// that Events were left out.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { MAX_MEMBERS } from "../members";
import { levelFor, requireAccess, type Caller } from "./access";
import { daysOfWeek, groupSameEvents, isDay, LONG_EVENT_DAYS, MAX_CALENDARS, maySeeCalendar, type Viewer } from "./calendarRules";

// The tables of the Calendar. A new one is added here, or its test fails.
export const CALENDAR_TABLES = ["calendars", "calendarReads", "events"] as const;

export const NO_SUCH_EVENT = "There is no such Event, or you may not open it";

// Rows read for one week, over all calendars: each holds up to some 17 KB, and a
// function may read 16 MiB.
export const MAX_WEEK_ROWS = 800;

// The caller, once their Access lets them read the Calendar. No Agent's does:
// what one reads leaves the Family for good.
async function requireViewer(ctx: QueryCtx | MutationCtx, caller: Caller): Promise<Viewer> {
  if (caller.kind !== "member") throw new ConvexError("No Agent has Access to the Calendar yet");
  await requireAccess(ctx, caller, "calendar", "read");
  return { kind: caller.kind, memberId: caller.member._id, role: caller.member.role, level: await levelFor(ctx, caller, "calendar") };
}

const calendarsSeenBy = async (ctx: QueryCtx, viewer: Viewer): Promise<Doc<"calendars">[]> =>
  (await ctx.db.query("calendars").take(MAX_CALENDARS)).filter((c) => maySeeCalendar(viewer, c.shownTo));

// How old the copy of each calendar is that the caller may see, and why its
// Events are old or missing, in one of two words: the service no longer shares it
// with the app, or the last read failed. Apart from the week, because this
// changes with every read of a calendar, and the week with its Events.
export async function readCopies(ctx: QueryCtx, asking: Caller) {
  const calendars = await calendarsSeenBy(ctx, await requireViewer(ctx, asking));
  return await Promise.all(
    calendars.map(async ({ _id, notSharedSince }) => {
      const reads = await ctx.db
        .query("calendarReads")
        .withIndex("by_calendar", (q) => q.eq("calendarId", _id))
        .unique();
      const trouble = notSharedSince !== undefined ? ("notShared" as const) : reads?.error !== undefined ? ("notRead" as const) : undefined;
      return { _id, lastReadAt: reads?.lastReadAt, trouble };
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
async function namesOf(ctx: QueryCtx): Promise<(ids: readonly Id<"members">[]) => { _id: Id<"members">; name: string }[]> {
  const members = await ctx.db.query("members").take(MAX_MEMBERS);
  return (ids) => members.filter((m) => ids.includes(m._id)).map(({ _id, name }) => ({ _id, name }));
}

// The week that starts on a day, by its number (repeat.ts): the calendars that
// the caller may see, and their Events from the day before it to the day after,
// for the device to sort into its own days. `more` when it stopped at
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

// One Event, with its calendar and who sees that.
export async function openEvent(ctx: QueryCtx, asking: Caller, eventId: string) {
  const viewer = await requireViewer(ctx, asking);
  const id = ctx.db.normalizeId("events", eventId);
  const event = id ? await ctx.db.get("events", id) : null;
  const calendar = event ? await ctx.db.get("calendars", event.calendarId) : null;
  if (!event || !calendar || calendar.notSharedSince !== undefined || !maySeeCalendar(viewer, calendar.shownTo)) throw new ConvexError(NO_SUCH_EVENT);
  const names = await namesOf(ctx);
  return {
    ...shownEvent(event),
    place: event.place,
    notes: event.notes,
    isCut: event.isCut === true,
    link: event.link,
    who: names(event.memberIds),
    calendar: shownCalendar(calendar),
    // "everyone", "parents", or the Members by name.
    seenBy: typeof calendar.shownTo === "string" ? calendar.shownTo : names(calendar.shownTo),
  };
}
