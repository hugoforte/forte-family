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
import { AddRefusal, type AddRefusalKind } from "./connectors/types";
import { beginWrite, changeIdValidator, forgetOldChanges, renewSwitch as renew, settleWrite, type BegunWrite, type WriteResult } from "./lib/calendarChanges";
import { calendarIdValidator } from "./lib/calendarCopy";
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

async function write({ connectorId, externalId, timeZone, days, event }: BegunWrite): Promise<WriteResult> {
  const add = enabledCalendarConnectors(env).find((c) => c.id === connectorId)?.add;
  if (!add) return { status: "failed", reason: "notAllowed" };
  const added = await inTime(
    SENT_WITHIN_MS,
    () => new AddRefusal("notKnown"),
    () => add({ externalId, timeZone }, event),
  );
  const change = changeOf(added, { timeZone, right: "write" }, days, Date.now());
  if (change?.externalId !== event.id) throw new Error("The service gave another Event than the one that was added");
  return { status: "sent", change };
}

// An error of the service or of a Connector may hold an address or a title, so none
// is thrown on and none is logged. Whatever is no refusal leaves it open whether the
// Event is there.
export const send = internalAction({
  args: { changeId: changeIdValidator },
  returns: v.null(),
  handler: async (ctx, { changeId }) => {
    const begun: BegunWrite | null = await ctx.runMutation(internal.calendarWrites.begin, { changeId });
    if (!begun) return null;
    let result: WriteResult;
    try {
      result = await write(begun);
    } catch (err) {
      const kind: AddRefusalKind = err instanceof AddRefusal ? err.kind : "notKnown";
      console.error(`An Event could not be added to calendar ${begun.calendarId}: ${kind}`);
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
