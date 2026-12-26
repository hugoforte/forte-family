// What the app writes to the Family's calendars (ADR-0013), and the only way for it
// to do so. A person's tap makes one row of eventChanges, and one job sends it once
// (convex/calendarWrites.ts). Nothing goes to a calendar whose switch is off, and no
// more in an hour and a day than the limits here.
//
// Two things hold only while a job of theirs is still to come: a Parent's yes to
// writing, and a row that waits. A Backup holds no jobs, so a restore turns no
// calendar on and sends no old row.
import { ConvexError, v } from "convex/values";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { enabledCalendarConnectors } from "../connectors";
import type { AddRefusalKind, NewEvent } from "../connectors/types";
import { levelFor, type Caller } from "./access";
import { recordActivity, recordChangeIn } from "./activity";
import { calendarToAddTo, isWritingOn, NO_SUCH_CALENDAR } from "./calendarAccess";
import { daysAsked, parseAsked, type AskedEvent } from "./calendarAsks";
import { keepWritten, type Days } from "./calendarCopy";
import type { EventChange } from "./calendarEvents";
import { parentIds, sendTo } from "./notify";

export const changeIdValidator = v.id("eventChanges");
export type ChangeId = Id<"eventChanges">;

const DAY_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;

// Of the whole Family together. Each try counts, also one that came to nothing, so
// that a fault that writes again and again ends here.
export const MAX_AN_HOUR = 20;
export const MAX_A_DAY = 50;
// How long a row stays: what the app was asked to write, and what became of it.
export const KEPT_FOR_DAYS = 30;
const FORGOTTEN_AT_ONCE = 100;
// The job of the switch runs this long after it is made, and makes the next. Under
// the 24.8 days a JavaScript timer can wait, which convex-test uses.
const SWITCH_JOB_MS = 20 * DAY_MS;

// The Activity names a change to a calendar only where every Parent sees that
// calendar, because every Parent reads the Activity.
const isKnownToParents = (c: Doc<"calendars">) => c.shownTo === "everyone" || c.shownTo === "parents";

// --- The switch "may change this calendar". ---------------------------------

const jobOf = async (ctx: QueryCtx, jobId: string | undefined) => {
  const id = jobId === undefined ? null : ctx.db.system.normalizeId("_scheduled_functions", jobId);
  return id && (await ctx.db.system.get(id));
};

// due names the job, so that it can tell whether it is the one its calendar holds.
async function holdSwitch(ctx: MutationCtx, calendarId: Id<"calendars">): Promise<void> {
  const writeJobId = await ctx.scheduler.runAfter(SWITCH_JOB_MS, internal.calendarWrites.renewSwitch, { calendarId, due: Date.now() + SWITCH_JOB_MS });
  await ctx.db.patch("calendars", calendarId, { mayWrite: true, writeJobId });
}

// Lets the app write to a calendar, or no longer. Only a pretend one can be let. It
// does not ask who may: only the seed calls it, and no one who uses the app can.
export async function setMayWrite(ctx: MutationCtx, by: Doc<"members">, calendarId: Id<"calendars">, isOn: boolean): Promise<void> {
  const c = await ctx.db.get("calendars", calendarId);
  if (!c) throw new Error(`There is no calendar ${calendarId}`);
  const connector = enabledCalendarConnectors(env).find(({ id }) => id === c.connectorId);
  if (isOn && (connector?.isPretend !== true || !connector.add)) throw new ConvexError("The app only reads that calendar");
  if (isOn === (isOn ? await isWritingOn(ctx, c) : c.mayWrite)) return;
  const job = await jobOf(ctx, c.writeJobId);
  if (job?.state.kind === "pending") await ctx.scheduler.cancel(job._id);
  if (isOn) await holdSwitch(ctx, calendarId);
  else await ctx.db.patch("calendars", calendarId, { mayWrite: false, writeJobId: undefined });
  if (isKnownToParents(c)) await recordChangeIn(ctx, "calendar", "calendar.changed", { kind: "member", member: by }, undefined, isOn ? "let the app add Events to a calendar" : "stopped the app from adding Events to a calendar");
}

// Only the job that its calendar holds makes the next. A running mutation sees its
// own job as pending, so it is told by when it was due.
export async function renewSwitch(ctx: MutationCtx, calendarId: Id<"calendars">, due: number): Promise<void> {
  const c = await ctx.db.get("calendars", calendarId);
  const job = c?.mayWrite ? await jobOf(ctx, c.writeJobId) : null;
  if ((job?.args[0] as { due?: number } | undefined)?.due === due) await holdSwitch(ctx, calendarId);
}

// --- What a person asks for. ------------------------------------------------

// Why a write went wrong, in one word.
export type ChangeReason = Exclude<AddRefusalKind, "notKnown">;

const countSince = async (ctx: MutationCtx, since: number, limit: number) =>
  await ctx.db
    .query("eventChanges")
    .withIndex("by_at", (q) => q.gt("at", since))
    .take(limit);

export const TOO_MANY = `The app has added as many Events as it may for now: at most ${MAX_AN_HOUR} in an hour and ${MAX_A_DAY} in a day, for all of you together. Try again later.`;

// Keeps what was asked, with a job that sends it, and tells the Parents when it is
// the last that a limit lets through.
async function putChange(ctx: MutationCtx, by: Doc<"members">, change: Pick<Doc<"eventChanges">, "calendarId" | "externalId" | "asked">): Promise<ChangeId> {
  const now = Date.now();
  const today = await countSince(ctx, now - DAY_MS, MAX_A_DAY);
  const thisHour = today.filter((row) => row.at > now - HOUR_MS);
  if (today.length >= MAX_A_DAY || thisHour.length >= MAX_AN_HOUR) throw new ConvexError(TOO_MANY);
  const isLast = today.length + 1 === MAX_A_DAY || thisHour.length + 1 === MAX_AN_HOUR;
  const toldParents = isLast && !thisHour.some((row) => row.toldParents) ? true : undefined;
  const changeId = await ctx.db.insert("eventChanges", { ...change, kind: "add", status: "waiting", byId: by._id, at: now, toldParents });
  const jobId = await ctx.scheduler.runAfter(0, internal.calendarWrites.send, { changeId });
  await ctx.db.patch("eventChanges", changeId, { jobId });
  if (toldParents) {
    const c = await ctx.db.get("calendars", change.calendarId);
    await recordActivity(ctx, "calendar.changed", c && isKnownToParents(c) ? by._id : undefined, null, { proposer: "member", area: "calendar", summary: `reached the limit of ${MAX_AN_HOUR} Events in an hour and ${MAX_A_DAY} in a day that the app adds to calendars` });
    await sendTo(ctx, await parentIds(ctx), { title: "Calendar", body: "The app has added as many Events as it may for now, so it has stopped. If that was not you, look at the Activity.", url: "/activity" });
  }
  return changeId;
}

const memberOf = (asking: Caller): Doc<"members"> => {
  if (asking.kind !== "member") throw new Error("Only a Member asks the app to write to a calendar");
  return asking.member;
};

// What the app sends to add an Event. Nothing has checked it when it comes.
export type AddArgs = { calendarId: string; event: AskedEvent };

// Puts a new Event on its way to a calendar.
export async function addEvent(ctx: MutationCtx, asking: Caller, args: unknown): Promise<ChangeId> {
  const { calendarId, event: raw } = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;
  const c = await calendarToAddTo(ctx, asking, typeof calendarId === "string" ? calendarId : "");
  const { memberIds, ...event }: AskedEvent = parseAsked(raw);
  const { firstDay, lastDay } = daysAsked(event.when, c.timeZone);
  // The copy could not show it, so nobody here would see that it was added.
  if (firstDay < c.readFrom || lastDay > c.readTo) throw new ConvexError("That day is too far away for the app to show. Add the Event in the calendar itself.");
  const members = memberIds.map((id) => ctx.db.normalizeId("members", id));
  for (const id of members) if (!id || !(await ctx.db.get("members", id))) throw new ConvexError("An Event is for Members of this Family");
  // The app chooses the id before it sends anything. So another try, after an answer
  // was lost, finds the Event that is there and makes no second one.
  const externalId = crypto.randomUUID().replaceAll("-", "");
  return await putChange(ctx, memberOf(asking), { calendarId: c._id, externalId, asked: { ...event, memberIds: members as Id<"members">[] } });
}

const NO_SUCH_CHANGE = "There is no such change, or it is not yours";

// What a person asked for themselves, and nobody else's.
async function ownChange(ctx: QueryCtx, asking: Caller, changeId: string): Promise<Doc<"eventChanges">> {
  if (asking.kind !== "member") throw new ConvexError("No Agent has Access to the Calendar yet");
  if ((await levelFor(ctx, asking, "calendar")) === "off") throw new ConvexError("No Access to Calendar");
  const id = ctx.db.normalizeId("eventChanges", changeId);
  const change = id && (await ctx.db.get("eventChanges", id));
  if (!change || change.byId !== asking.member._id) throw new ConvexError(NO_SUCH_CHANGE);
  return change;
}

// "waiting" while its job is still to come or runs. One whose job is gone or broke
// off may have been sent, or not.
async function statusOf(ctx: QueryCtx, change: Doc<"eventChanges">): Promise<"waiting" | "sent" | "failed" | "notKnown"> {
  if (change.status === "sent" || change.status === "failed") return change.status;
  const state = change.status === "waiting" ? (await jobOf(ctx, change.jobId))?.state.kind : undefined;
  return state === "pending" || state === "inProgress" ? "waiting" : "notKnown";
}

// What became of it, and for one that failed why.
export async function readChange(ctx: QueryCtx, asking: Caller, changeId: string): Promise<{ status: "waiting" | "sent" | "failed" | "notKnown"; reason?: string }> {
  const change = await ownChange(ctx, asking, changeId);
  return { status: await statusOf(ctx, change), reason: change.reason };
}

// Every time that the app was asked to add one Event, the first one first.
const triesOf = (ctx: QueryCtx, { calendarId, externalId }: Doc<"eventChanges">) =>
  ctx.db.query("eventChanges").withIndex("by_calendar_external", (q) => q.eq("calendarId", calendarId).eq("externalId", externalId));

// Sends the same Event again, with the same id, when nobody knows whether it
// arrived. Gives the last try as it is when that one is on its way or is settled: a
// service may miss that two requests at one moment have the same id.
export async function addAgain(ctx: MutationCtx, asking: Caller, changeId: string): Promise<ChangeId> {
  const last = (await triesOf(ctx, await ownChange(ctx, asking, changeId)).order("desc").first())!;
  if ((await statusOf(ctx, last)) !== "notKnown") return last._id;
  const { calendarId, externalId, asked } = last;
  await calendarToAddTo(ctx, asking, calendarId);
  return await putChange(ctx, memberOf(asking), { calendarId, externalId, asked });
}

// --- One write, by its job. -------------------------------------------------

// What the job needs. It has the calendar's address and the Event, so a function
// that returns it declares no `returns`.
export type BegunWrite = { calendarId: Id<"calendars">; connectorId: string; externalId: string; timeZone: string; days: Days; event: NewEvent };

// The write of a job, or null for one that is not to be sent: a row that does not
// wait for this job, or that whoever asked for it may not write any more.
export async function beginWrite(ctx: MutationCtx, changeId: ChangeId): Promise<BegunWrite | null> {
  const change = await ctx.db.get("eventChanges", changeId);
  if (!change || (await statusOf(ctx, change)) !== "waiting") return null;
  const member = await ctx.db.get("members", change.byId);
  try {
    if (!member) throw new ConvexError(NO_SUCH_CALENDAR);
    const c = await calendarToAddTo(ctx, { kind: "member", member }, change.calendarId);
    const { memberIds, ...event } = change.asked;
    const { connectorId, externalId, timeZone, readFrom: from, readTo: to } = c;
    return { calendarId: c._id, connectorId, externalId, timeZone, days: { from, to }, event: { ...event, id: change.externalId, isFor: memberIds } };
  } catch (err) {
    if (!(err instanceof ConvexError)) throw err;
    await keepFailure(ctx, change, "notAllowed");
    return null;
  }
}

export type WriteResult = { status: "sent"; change: EventChange } | { status: "failed"; reason: ChangeReason } | { status: "notKnown" };

// This try added nothing. One before it, of which nobody knows, may have: then
// nobody knows still, unless the service says that the Event was there.
async function keepFailure(ctx: MutationCtx, change: Doc<"eventChanges">, reason: ChangeReason): Promise<void> {
  const isFirst = (await triesOf(ctx, change).first())?._id === change._id;
  await ctx.db.patch("eventChanges", change._id, isFirst || reason === "gone" ? { status: "failed", reason } : { status: "notKnown" });
}

// Keeps what became of a write. One that arrived is in the copy from now on, and in
// the Activity, which says whom it is for and nothing else.
export async function settleWrite(ctx: MutationCtx, changeId: ChangeId, result: WriteResult): Promise<void> {
  const change = await ctx.db.get("eventChanges", changeId);
  if (change?.status !== "waiting") return;
  if (result.status === "failed") return await keepFailure(ctx, change, result.reason);
  await ctx.db.patch("eventChanges", changeId, { status: result.status });
  if (result.status !== "sent") return;
  await keepWritten(ctx, change.calendarId, result.change);
  const [c, member] = [await ctx.db.get("calendars", change.calendarId), await ctx.db.get("members", change.byId)];
  if (!c || !member || !isKnownToParents(c)) return;
  const isFor = (await Promise.all(change.asked.memberIds.map((id) => ctx.db.get("members", id)))).flatMap((m) => m ?? []);
  const names = new Intl.ListFormat("en-US").format(isFor.map((m) => m.name));
  await recordChangeIn(ctx, "calendar", "event.changed", { kind: "member", member }, isFor.length === 1 ? isFor[0]._id : undefined, `added an Event${names && ` for ${names}`}`);
}

// Deletes the rows that are older than KEPT_FOR_DAYS, some at a time.
export async function forgetOldChanges(ctx: MutationCtx): Promise<void> {
  const old = await ctx.db
    .query("eventChanges")
    .withIndex("by_at", (q) => q.lt("at", Date.now() - KEPT_FOR_DAYS * DAY_MS))
    .take(FORGOTTEN_AT_ONCE);
  for (const change of old) await ctx.db.delete("eventChanges", change._id);
  if (old.length === FORGOTTEN_AT_ONCE) await ctx.scheduler.runAfter(0, internal.calendarWrites.forgetOld, {});
}
