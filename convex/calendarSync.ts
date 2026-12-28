// Reads the Family's calendars into the app's copy (ADR-0013), each in a run of
// its own that connections.ts starts when it is due. A Connector asks the service
// (convex/connectors/); lib/calendarEvents.ts parses what comes and reduces it;
// lib/calendarCopy.ts writes it. Nothing here names a service, and nothing ever
// goes from the copy to one.
//
// Nothing is written before every page has come, and the token that the next read
// starts from is kept last. So a read that breaks off is done again.
//
// A job takes ids only: Convex keeps a job's arguments, and logs a value that a
// validator refuses. So what holds an Event, an address or a token passes as
// v.any(), and a function that gives such a thing back declares no `returns`. A
// log gets the calendar's id here and one word for why.
import { v } from "convex/values";
import { env, internalAction, internalMutation, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { enabledCalendarConnectors } from "./connectors";
import { CalendarRefusal, type CalendarConnector, type ReadFrom } from "./connectors/types";
import {
  beginRead,
  believesEmpty,
  calendarIdValidator,
  dropOthers,
  failRead,
  finishRead,
  forgetSomeEvents,
  keepChanges,
  KEPT_AT_ONCE,
  timeOf,
  type BegunRead,
  type CalendarId,
  type Days,
  type Kept,
  type ReadFailure,
} from "./lib/calendarCopy";
import { batchesOf, changeOf, fitting, type EventChange } from "./lib/calendarEvents";
import { CALENDAR_RIGHTS, MAX_EVENTS } from "./lib/calendarRules";
import { inTime } from "./lib/inTime";

// Pages asked for at most, and for how long in one read, changes and everything
// together: an action is stopped at 10 minutes, and a stopped one shows no error.
export const MAX_PAGES = 200;
const PAGES_FOR_MS = 5 * 60_000;
// Convex refuses more than 4 MiB written in a second, over the whole deployment
// and with its indexes. The longest calendar has some 34 MiB, so this one keeps
// well below, for the Family to go on using the app.
export const BYTES_A_SECOND = 1024 * 1024;

const readArgs = { calendarId: calendarIdValidator, run: v.number() };

// The rest of the Events of a calendar that was taken out of the app.
export const forget = internalMutation({
  args: { calendarId: calendarIdValidator },
  returns: v.null(),
  handler: async (ctx, { calendarId }) => {
    await forgetSomeEvents(ctx, calendarId);
    return null;
  },
});

export const begin = internalMutation({
  args: { calendarId: calendarIdValidator },
  handler: async (ctx, { calendarId }) => await beginRead(ctx, calendarId),
});

export const keep = internalMutation({
  args: { ...readArgs, changes: v.any(), isOfChanges: v.boolean() },
  returns: v.union(v.literal("kept"), v.literal("stale"), v.literal("full"), v.literal("unknown")),
  handler: async (ctx, { calendarId, run, changes, isOfChanges }) => await keepChanges(ctx, calendarId, run, changes, isOfChanges),
});

export const drop = internalMutation({
  args: { ...readArgs, kept: v.any(), after: v.any() },
  handler: async (ctx, { calendarId, run, kept, after }) => await dropOthers(ctx, calendarId, run, kept, after),
});

export const believe = internalMutation({
  args: readArgs,
  returns: v.boolean(),
  handler: async (ctx, { calendarId, run }) => await believesEmpty(ctx, calendarId, run),
});

export const finish = internalMutation({
  args: { ...readArgs, result: v.any() },
  returns: v.null(),
  handler: async (ctx, { calendarId, run, result }) => {
    await finishRead(ctx, calendarId, run, result);
    return null;
  },
});

export const fail = internalMutation({
  args: { ...readArgs, failure: v.union(v.literal("notShared"), v.literal("signInRefused"), v.literal("unavailable"), v.literal("fault")), waitMs: v.optional(v.number()) },
  returns: v.boolean(),
  handler: async (ctx, { calendarId, run, failure, waitMs }) => await failRead(ctx, calendarId, run, failure, waitMs),
});

type Answer = { changes: EventChange[]; right: string; token?: string };

// Every page there is. Of an Event that comes twice, because it changed while
// the pages were read, the newer counts. "readAll" when only changes were asked
// for and they do not do:
// - The service lets the app see less, or more, than when the copy was made.
// - There are more than the copy can hold. They may be of days that it does not
//   hold, without an end.
// - More than one occurrence of a series is among them: someone changed the
//   series, and a service may not tell which occurrences it no longer has.
async function answerOf(connector: CalendarConnector, begun: BegunRead, from: ReadFrom, days: Days, until: number): Promise<Answer | "readAll"> {
  const isOfChanges = "token" in from;
  const changes = new Map<string, EventChange>();
  const asked = new Set<string>();
  let right = begun.right;
  let page: string | undefined;
  for (;;) {
    const asks = page;
    const got = await inTime(
      until - Date.now(),
      () => new Error("The service took too long"),
      () => connector.read({ externalId: begun.externalId, timeZone: begun.timeZone }, from, asks),
    );
    // Refused here, before anything is written for it: the schema would refuse it
    // at the end of the read, and Convex logs what a schema refuses.
    if (got.token !== undefined && typeof got.token !== "string") throw new Error("A token is text");
    if (got.right !== undefined && !CALENDAR_RIGHTS.includes(got.right)) throw new Error("There is no such right");
    if (got.right !== undefined && got.right !== right) {
      if (isOfChanges) return "readAll";
      if (asked.size > 0) throw new Error("What the app may see changed between two pages");
      right = got.right;
    }
    const read = got.changes.map((raw) => changeOf(raw, { timeZone: begun.timeZone, right }, days, Date.now()));
    // An answer in another form is no reason to take a calendar for empty.
    if (read.length > 0 && read.every((change) => change === null)) throw new Error("No Event of a page could be read");
    for (const change of read) {
      if (!change) continue;
      const before = changes.get(change.externalId);
      if (!before || change.updatedAt === undefined || before.updatedAt === undefined || change.updatedAt >= before.updatedAt) changes.set(change.externalId, change);
    }
    if (isOfChanges && changes.size > MAX_EVENTS) return "readAll";
    page = got.nextPage;
    if (page === undefined) {
      const series = [...changes.values()].flatMap((change) => change.seriesId ?? []);
      if (isOfChanges && new Set(series).size < series.length) return "readAll";
      return { changes: [...changes.values()], right, token: got.token };
    }
    if (asked.has(page) || asked.size === MAX_PAGES - 1 || Date.now() > until) throw new Error("The pages do not end");
    asked.add(page);
  }
}

// Writes the changes, some at a time, and waits in between when there is much to
// write.
async function keepAll(ctx: ActionCtx, calendarId: CalendarId, run: number, changes: EventChange[], isOfChanges: boolean): Promise<Kept> {
  let written = 0;
  for (const { batch, bytes } of batchesOf(changes, KEPT_AT_ONCE, BYTES_A_SECOND)) {
    if (written + bytes > BYTES_A_SECOND) {
      await new Promise((resolve) => setTimeout(resolve, Math.ceil((written / BYTES_A_SECOND) * 1000)));
      written = 0;
    }
    const outcome = await ctx.runMutation(internal.calendarSync.keep, { calendarId, run, changes: batch, isOfChanges });
    if (outcome !== "kept") return outcome;
    written += bytes;
  }
  return "kept";
}

// Deletes the Events but those with these ids; false when another read began.
async function dropAllBut(ctx: ActionCtx, calendarId: CalendarId, run: number, kept: string[]): Promise<boolean> {
  let after: string | undefined = "";
  while (after !== undefined) {
    const dropped: { isCurrent: boolean; after?: string } = await ctx.runMutation(internal.calendarSync.drop, { calendarId, run, kept, after });
    if (!dropped.isCurrent) return false;
    after = dropped.after;
  }
  return true;
}

// Brings in what changed since the last read; false when the whole calendar has
// to be read for it.
async function readChanges(ctx: ActionCtx, calendarId: CalendarId, connector: CalendarConnector, begun: BegunRead, since: { token: string; days: Days }, until: number): Promise<boolean> {
  let answer;
  try {
    answer = await answerOf(connector, begun, { token: since.token }, since.days, until);
  } catch (err) {
    if (err instanceof CalendarRefusal && err.kind === "tokenEnded") return false;
    throw err;
  }
  if (answer === "readAll") return false;
  // Those that go come first, to make room.
  const changes = [...answer.changes.filter((c) => !c.event), ...answer.changes.filter((c) => c.event)];
  const outcome = await keepAll(ctx, calendarId, begun.run, changes, true);
  if (outcome === "full" || outcome === "unknown") return false;
  if (outcome === "kept") await ctx.runMutation(internal.calendarSync.finish, { calendarId, run: begun.run, result: { token: answer.token, right: answer.right, days: since.days } });
  return true;
}

async function readWhole(ctx: ActionCtx, calendarId: CalendarId, connector: CalendarConnector, begun: BegunRead, until: number): Promise<void> {
  const { run, whole, timeZone } = begun;
  const answer = await answerOf(connector, begun, timeOf(whole, timeZone), whole, until);
  if (answer === "readAll") throw new Error("Only a read of changes ends this way");
  const { kept, to } = fitting(answer.changes, whole, MAX_EVENTS);
  if (kept.length === 0 && !(await ctx.runMutation(internal.calendarSync.believe, { calendarId, run }))) return;
  if (!(await dropAllBut(ctx, calendarId, run, kept.map((c) => c.externalId)))) return;
  const outcome = await keepAll(ctx, calendarId, run, kept, false);
  if (outcome === "full" || outcome === "unknown") throw new Error("A whole read is all there is, and never too much");
  if (outcome === "kept") await ctx.runMutation(internal.calendarSync.finish, { calendarId, run, result: { token: answer.token, right: answer.right, days: { from: whole.from, to } } });
}

// One read of one calendar. Whatever goes wrong ends here: an error of the
// service or of a Connector may hold an address or a title, so none is thrown on
// and none is logged.
export const read = internalAction({
  args: { calendarId: calendarIdValidator },
  returns: v.null(),
  handler: async (ctx, { calendarId }) => {
    const begun: BegunRead | null = await ctx.runMutation(internal.calendarSync.begin, { calendarId });
    const connector = enabledCalendarConnectors(env).find((c) => c.id === begun?.connectorId);
    if (!begun || !connector) return null;
    const { run } = begun;
    const until = Date.now() + PAGES_FOR_MS;
    try {
      if (!begun.since || !(await readChanges(ctx, calendarId, connector, begun, begun.since, until))) await readWhole(ctx, calendarId, connector, begun, until);
    } catch (err) {
      const refusal = err instanceof CalendarRefusal && err.kind !== "tokenEnded" ? { failure: err.kind, waitMs: err.waitMs } : { failure: "fault" as const };
      const failure: ReadFailure = refusal.failure;
      console.error(`Calendar ${calendarId} could not be read: ${failure}`);
      if (await ctx.runMutation(internal.calendarSync.fail, { calendarId, run, ...refusal })) await dropAllBut(ctx, calendarId, run, []);
    }
    return null;
  },
});
