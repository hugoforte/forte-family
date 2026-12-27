// Sends one change to the Family's calendars (ADR-0013), in a job of its own that
// runs once. lib/calendarChanges.ts decides whether it may go and keeps what became
// of it; a Connector (convex/connectors/) asks the service.
//
// As in calendarSync.ts, a job takes ids only, and what holds an Event or an address
// passes as v.any(), because Convex logs a value that a validator refuses. A log gets
// the calendar's id here and one word for why.
import { v } from "convex/values";
import { env, internalAction, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { enabledCalendarConnectors } from "./connectors";
import { WriteRefusal, type CalendarWrites, type OneCalendar, type WriteRefusalKind, type Written } from "./connectors/types";
import { beginWrite, changeIdValidator, forgetOldChanges, renewSwitch as renew, settleWrite, type BegunWrite, type WriteResult } from "./lib/calendarChanges";
import { calendarIdValidator, KEPT_AT_ONCE } from "./lib/calendarCopy";
import { changeOf } from "./lib/calendarEvents";
import { inTime } from "./lib/inTime";

// Somebody waits for it. A Connector asks more than once within this.
const SENT_WITHIN_MS = 2.5 * 60_000;

export const begin = internalMutation({
  args: { changeId: changeIdValidator },
  handler: async (ctx, { changeId }) => await beginWrite(ctx, changeId),
});

export const settle = internalMutation({
  args: { changeId: changeIdValidator, result: v.any() },
  returns: v.null(),
  handler: async (ctx, { changeId, result }) => {
    await settleWrite(ctx, changeId, result);
    return null;
  },
});

type SeriesWrite = Extract<BegunWrite["write"], { kind: "addSeries" | "removeSeries" }>;

const isOfSeries = (write: BegunWrite["write"]): write is SeriesWrite => write.kind === "addSeries" || write.kind === "removeSeries";

// A whole series, in one write. The copy takes the occurrences that are on its days.
async function askForSeries(writes: CalendarWrites, calendar: OneCalendar, write: SeriesWrite, days: BegunWrite["days"]): Promise<WriteResult> {
  if (write.kind === "removeSeries") return (await writes.removeSeries(calendar, write)).isDone ? { status: "sent", series: [] } : { status: "failed", reason: "changed" };
  const { version, occurrences, isLater } = await writes.addSeries(calendar, write.event);
  const series = occurrences.slice(0, KEPT_AT_ONCE).flatMap((raw) => changeOf(raw, { timeZone: calendar.timeZone, right: "write" }, days, Date.now()) ?? []);
  if (series.some(({ seriesId }) => seriesId !== write.event.id)) throw new Error("The service gave Events of another series than the one that was asked for");
  return { status: "sent", series: series.filter(({ event }) => event), version: version || undefined, isLater };
}

async function ask(writes: CalendarWrites, calendar: OneCalendar, write: Exclude<BegunWrite["write"], SeriesWrite>): Promise<Written> {
  switch (write.kind) {
    case "add":
      return await writes.add(calendar, write.event);
    case "change":
      return await writes.change(calendar, write);
    case "delete":
      return await writes.remove(calendar, write);
    case "restore":
      return await writes.restore(calendar, write);
  }
}

async function carryOut({ connectorId, externalId, timeZone, days, write }: BegunWrite): Promise<WriteResult> {
  const writes = enabledCalendarConnectors(env).find((c) => c.id === connectorId)?.writes;
  if (!writes) return { status: "failed", reason: "notAllowed" };
  const calendar = { externalId, timeZone };
  const answered = async <Answer>(asks: () => Promise<Answer>): Promise<Answer> => await inTime(SENT_WITHIN_MS, () => new WriteRefusal("notKnown"), asks);
  if (isOfSeries(write)) return await answered(() => askForSeries(writes, calendar, write, days));
  const written = await answered(() => ask(writes, calendar, write));
  const change = changeOf(written.now, { timeZone, right: "write" }, days, Date.now()) ?? undefined;
  const id = write.kind === "add" ? write.event.id : write.was.id;
  if (change && change.externalId !== id) throw new Error("The service gave another Event than the one that was asked for");
  const isGone = change?.isGone === true;
  // Also of one that arrived, when somebody has deleted the Event since.
  if (isGone && write.kind !== "delete") return { status: "failed", reason: "gone", change };
  if (!written.isDone) return { status: "failed", reason: "changed", change };
  if (!change || (write.kind === "delete" && !isGone)) throw new Error(`The service did not do what was asked: ${write.kind}`);
  return { status: "sent", change, isLater: written.isLater };
}

// An error of the service or of a Connector may hold an address or a title, so none
// is thrown on and none is logged. Whatever is no refusal leaves it open whether it
// was done.
export const send = internalAction({
  args: { changeId: changeIdValidator },
  returns: v.null(),
  handler: async (ctx, { changeId }) => {
    const begun: BegunWrite | null = await ctx.runMutation(internal.calendarWrites.begin, { changeId });
    if (!begun) return null;
    let result: WriteResult;
    try {
      result = await carryOut(begun);
    } catch (err) {
      const kind: WriteRefusalKind = err instanceof WriteRefusal ? err.kind : "notKnown";
      console.error(`Calendar ${begun.calendarId} could not be changed (${begun.write.kind}): ${kind}`);
      result = kind === "notKnown" ? { status: "notKnown" } : { status: "failed", reason: kind };
    }
    await ctx.runMutation(internal.calendarWrites.settle, { changeId, result });
    return null;
  },
});

export const renewSwitch = internalMutation({
  args: { calendarId: calendarIdValidator, due: v.number() },
  returns: v.null(),
  handler: async (ctx, { calendarId, due }) => {
    await renew(ctx, calendarId, due);
    return null;
  },
});

export const forgetOld = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await forgetOldChanges(ctx);
    return null;
  },
});
