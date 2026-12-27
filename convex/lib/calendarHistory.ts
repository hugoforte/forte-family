// What the app wrote to the Family's calendars in the last days (ADR-0013), for a
// Parent to look at and to take back. calendarAccess.ts says which calendars a Parent
// sees the writes of; one that is hidden from them is left out, and nothing says so.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import type { ChangedFields } from "../connectors/types";
import type { Caller } from "./access";
import { calendarsWithHistory, CHANGED_SINCE, eventInCopy, namesOf, seriesInCopy } from "./calendarAccess";
import { fieldsBefore, knownFrom } from "./calendarAsks";
import { beforeAndAfter, beforeOf, isForgotten, newMark, NO_SUCH_CHANGE, putChange, statusOf, writesTo, type ChangeId, type EventChangeRow, type Told, type Write } from "./calendarChanges";
import { isWholeSeries, SERIES_CHANGED } from "./calendarRepeats";
import { dayOf } from "./repeat";

// Rows read at once, of each calendar: each holds up to some 20 KB, and a function may
// read 16 MiB.
export const CHANGES_A_PAGE = 25;

type Names = Awaited<ReturnType<typeof namesOf>>;
export function shown({ title, place, notes, when, isFor, repeats }: Told, c: Doc<"calendars">, names: Names) {
  const times = "firstDay" in when ? { allDay: true, ...when } : { allDay: false, ...when, firstDay: dayOf(when.startAt, c.timeZone), lastDay: dayOf(Math.max(when.startAt, when.endAt - 1), c.timeZone) };
  return { title, place, notes, ...times, repeats, who: names(isFor as Doc<"members">["_id"][]) };
}

// Whether the copy has a series as it was asked for: every occurrence on its day, and none
// of them other than the rest. The service is asked again before anything goes.
async function isSeriesAsAdded(ctx: QueryCtx, { calendarId, externalId, asked }: EventChangeRow, c: Doc<"calendars">): Promise<boolean> {
  if (!asked?.repeats || c.readFrom === undefined || c.readTo === undefined) return false;
  const rows = await seriesInCopy(ctx, calendarId, externalId);
  return rows.every((e) => e.changeable) && isWholeSeries({ ...asked, repeats: asked.repeats }, rows, { from: c.readFrom, to: c.readTo }, c.timeZone);
}

// The write that takes this one back, or undefined when there is none any more: it was
// not done, it takes one back itself, it is taken back, or somebody changed the Event
// since. `others` are all the writes to its Event. Of a whole series it does not look at
// each occurrence for a list, because a page of them would be more than a function may
// read: takeBack does.
async function takingBack(ctx: QueryCtx, change: EventChangeRow, others: readonly EventChangeRow[], c: Doc<"calendars">): Promise<Omit<Write, "mark"> | undefined> {
  const { _id: takesBackId, calendarId, externalId, kind, before, fields, newVersion } = change;
  if ((await statusOf(ctx, change)) !== "sent" || change.takesBackId || (!change.asked && !before)) return undefined;
  for (const other of others) {
    if (other.takesBackId === takesBackId && ["waiting", "sent"].includes(await statusOf(ctx, other))) return undefined;
  }
  // The copy could not show an Event that comes back on other days than it holds.
  if (before && (c.readFrom === undefined || c.readTo === undefined || before.lastDay < c.readFrom || before.firstDay > c.readTo)) return undefined;
  const write = { calendarId, externalId, takesBackId };
  if (change.asked?.repeats) return newVersion === undefined ? undefined : { ...write, kind: "delete", version: newVersion, asked: change.asked };
  const event = await eventInCopy(ctx, calendarId, externalId);
  if (kind === "delete") return event ? undefined : { ...write, kind: "restore", version: change.version, before };
  if (!event?.changeable || newVersion === undefined || event.version !== newVersion) return undefined;
  const asItIs = { ...write, version: event.version, before: beforeOf(event) };
  if (kind === "add") return { ...asItIs, kind: "delete" };
  const back: ChangedFields = fieldsBefore(knownFrom(externalId, newVersion, before!), fields!);
  return { ...asItIs, kind: "change", fields: back as EventChangeRow["fields"] };
}

// The newest writes of all the calendars that this Parent sees, or those before a
// time, with the Event before and after each. A write that was tried more than once is
// one row, with what became of the last try.
export async function readChanges(ctx: QueryCtx, asking: Caller, before?: number) {
  const calendars = await calendarsWithHistory(ctx, asking);
  const rows = (
    await Promise.all(
      calendars.map(async ({ c, isOpen }) => {
        const found = await ctx.db
          .query("eventChanges")
          .withIndex("by_calendar", (q) => (before === undefined ? q.eq("calendarId", c._id) : q.eq("calendarId", c._id).lt("_creationTime", before)))
          .order("desc")
          .take(CHANGES_A_PAGE + 1);
        return found.map((change) => ({ change, c, isOpen }));
      }),
    )
  )
    .flat()
    .sort((a, b) => b.change._creationTime - a.change._creationTime);
  const page = rows.slice(0, CHANGES_A_PAGE);
  // Each Event's writes are read once, however many of them are on the page.
  const ofEvent = new Map<string, Promise<EventChangeRow[]>>();
  const names = await namesOf(ctx);
  const changes = await Promise.all(
    page.map(async ({ change, c, isOpen }) => {
      const key = `${c._id} ${change.externalId}`;
      if (!ofEvent.has(key)) ofEvent.set(key, writesTo(ctx, change));
      const others = await ofEvent.get(key)!;
      if (others.some((other) => other.mark === change.mark && other._creationTime > change._creationTime)) return [];
      const status = await statusOf(ctx, change);
      // Of a calendar that the app may see only the times of, no Event has words here,
      // also not one that was deleted before, which no read makes Busy.
      const { was, now } = c.right === "busy" ? {} : beforeAndAfter(change);
      const back = others.filter(({ takesBackId }) => takesBackId === change._id);
      const isSeries = change.asked?.repeats !== undefined;
      const [event] = isSeries ? await seriesInCopy(ctx, c._id, change.externalId, 1) : [await eventInCopy(ctx, c._id, change.externalId)];
      return [
        {
          _id: change._id,
          at: change.at,
          kind: change.kind,
          takesBack: change.takesBackId !== undefined,
          by: names([change.byId])[0]?.name,
          // The Parent who said yes, for one that a Child asked for.
          approvedBy: change.proposalId && (await ctx.db.get("proposals", change.proposalId))?.decidedByName,
          calendar: { _id: c._id, name: c.name, color: c.color },
          status,
          reason: change.reason,
          isOccurrence: change.before?.seriesId !== undefined,
          was: was && shown(was, c, names),
          now: now && shown(now, c, names),
          eventId: event?._id,
          isTakenBack: back.some(({ status }) => status === "sent"),
          // Of a series that has no Event left in the copy, nothing is there to take back.
          mayTakeBack: isOpen && !(isSeries && !event) && (await takingBack(ctx, change, others, c)) !== undefined,
          // As askAgain has it.
          mayTryAgain: isOpen && status === "notKnown" && asking.kind === "member" && change.byId === asking.member._id && !isForgotten(change),
        },
      ];
    }),
  );
  return { changes: changes.flat(), older: rows.length > page.length ? page[page.length - 1].change._creationTime : undefined };
}

// Puts the opposite of a write on its way, as a write of its own: under the same limits,
// in a job like the rest. Any Parent who sees the calendar may, whoever wrote it.
export async function takeBack(ctx: MutationCtx, asking: Caller, changeId: string): Promise<ChangeId> {
  const calendars = await calendarsWithHistory(ctx, asking);
  const id = ctx.db.normalizeId("eventChanges", changeId);
  const change = id && (await ctx.db.get("eventChanges", id));
  const own = change && calendars.find(({ c, isOpen }) => isOpen && c._id === change.calendarId);
  if (!change || !own) throw new ConvexError(NO_SUCH_CHANGE);
  const write = await takingBack(ctx, change, await writesTo(ctx, change), own.c);
  if (!write) throw new ConvexError(CHANGED_SINCE);
  if (write.asked && !(await isSeriesAsAdded(ctx, change, own.c))) throw new ConvexError(SERIES_CHANGED);
  return await putChange(ctx, asking, { ...write, mark: newMark() });
}
