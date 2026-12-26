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
import type { ChangedFields, KnownEvent, NewEvent, WriteRefusalKind } from "../connectors/types";
import { levelFor, type Caller } from "./access";
import { recordActivity, recordChangeIn } from "./activity";
import { calendarToAddTo, CHANGED_SINCE, eventToEdit, isWritingOn, NO_SUCH_CALENDAR, NOT_TO_CHANGE } from "./calendarAccess";
import { daysAsked, knownFrom, momentOf, parseAsked, parseChange, withFields, type AskedEvent } from "./calendarAsks";
import { keepWritten, readAgain, type Days } from "./calendarCopy";
import type { EventChange } from "./calendarEvents";
import { KEPT_FOR_DAYS } from "./calendarRules";
import { parentIds, sendTo } from "./notify";

export const changeIdValidator = v.id("eventChanges");
export type ChangeId = Id<"eventChanges">;

const DAY_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;

// Of the whole Family together. Each try counts, also one that came to nothing, so
// that a fault that writes again and again ends here.
export const MAX_AN_HOUR = 20;
export const MAX_A_DAY = 50;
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
  if (isOn && (connector?.isPretend !== true || !connector.writes)) throw new ConvexError("The app only reads that calendar");
  if (isOn === (isOn ? await isWritingOn(ctx, c) : c.mayWrite)) return;
  const job = await jobOf(ctx, c.writeJobId);
  if (job?.state.kind === "pending") await ctx.scheduler.cancel(job._id);
  if (isOn) await holdSwitch(ctx, calendarId);
  else await ctx.db.patch("calendars", calendarId, { mayWrite: false, writeJobId: undefined });
  if (isKnownToParents(c)) await recordChangeIn(ctx, "calendar", "calendar.changed", { kind: "member", member: by }, undefined, isOn ? "let the app change a calendar" : "stopped the app from changing a calendar");
}

// Only the job that its calendar holds makes the next. A running mutation sees its
// own job as pending, so it is told by when it was due.
export async function renewSwitch(ctx: MutationCtx, calendarId: Id<"calendars">, due: number): Promise<void> {
  const c = await ctx.db.get("calendars", calendarId);
  const job = c?.mayWrite ? await jobOf(ctx, c.writeJobId) : null;
  if ((job?.args[0] as { due?: number } | undefined)?.due === due) await holdSwitch(ctx, calendarId);
}

// --- What a person asks for. ------------------------------------------------

// Why a write went wrong, in one word. "changed": somebody else was first, and the
// Event is another one than the person saw.
export type ChangeReason = Exclude<WriteRefusalKind, "notKnown"> | "changed";

const countSince = async (ctx: MutationCtx, since: number, limit: number) =>
  await ctx.db
    .query("eventChanges")
    .withIndex("by_at", (q) => q.gt("at", since))
    .take(limit);

export const TOO_MANY = `The app has changed the calendars as often as it may for now: at most ${MAX_AN_HOUR} times in an hour and ${MAX_A_DAY} in a day, for all of you together. Try again later.`;

export type EventChangeRow = Doc<"eventChanges">;
type Write = Pick<EventChangeRow, "calendarId" | "externalId" | "kind" | "takesBackId" | "mark" | "asked" | "version" | "before" | "fields">;

// Keeps what was asked, with a job that sends it, and tells the Parents when it is
// the last that a limit lets through.
export async function putChange(ctx: MutationCtx, asking: Caller, change: Write): Promise<ChangeId> {
  const by = memberOf(asking);
  const now = Date.now();
  const today = await countSince(ctx, now - DAY_MS, MAX_A_DAY);
  const thisHour = today.filter((row) => row.at > now - HOUR_MS);
  if (today.length >= MAX_A_DAY || thisHour.length >= MAX_AN_HOUR) throw new ConvexError(TOO_MANY);
  const isLast = today.length + 1 === MAX_A_DAY || thisHour.length + 1 === MAX_AN_HOUR;
  const toldParents = isLast && !thisHour.some((row) => row.toldParents) ? true : undefined;
  const changeId = await ctx.db.insert("eventChanges", { ...change, status: "waiting", byId: by._id, at: now, toldParents });
  const jobId = await ctx.scheduler.runAfter(0, internal.calendarWrites.send, { changeId });
  await ctx.db.patch("eventChanges", changeId, { jobId });
  if (toldParents) {
    const c = await ctx.db.get("calendars", change.calendarId);
    await recordActivity(ctx, "calendar.changed", c && isKnownToParents(c) ? by._id : undefined, null, { proposer: "member", area: "calendar", summary: `reached the limit of ${MAX_AN_HOUR} changes to calendars in an hour and ${MAX_A_DAY} in a day` });
    await sendTo(ctx, await parentIds(ctx), { title: "Calendar", body: "The app has changed the calendars as often as it may for now, so it has stopped. If that was not you, look at the Activity.", url: "/activity" });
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
  const { calendarId, event: raw } = partsOf(args);
  const c = await calendarToAddTo(ctx, asking, textOf(calendarId));
  const { memberIds, ...event }: AskedEvent = parseAsked(raw);
  requireShown(daysAsked(event.when, c.timeZone), c, "Add the Event in the calendar itself.");
  // The app chooses the id before it sends anything. So another try, after an answer
  // was lost, finds the Event that is there and makes no second one.
  const externalId = newMark();
  return await putChange(ctx, asking, { calendarId: c._id, externalId, kind: "add", mark: externalId, asked: { ...event, memberIds: await membersIn(ctx, memberIds) } });
}

const partsOf = (raw: unknown) => (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
const textOf = (raw: unknown): string => (typeof raw === "string" ? raw : "");
export const newMark = (): string => crypto.randomUUID().replaceAll("-", "");

// The copy could not show an Event on other days, so nobody here would see what became
// of it.
function requireShown(days: { firstDay: number; lastDay: number }, c: { readFrom: number; readTo: number }, instead: string): void {
  if (days.firstDay < c.readFrom || days.lastDay > c.readTo) throw new ConvexError(`That day is too far away for the app to show. ${instead}`);
}

async function membersIn(ctx: MutationCtx, ids: readonly string[]): Promise<Id<"members">[]> {
  const members = ids.map((id) => ctx.db.normalizeId("members", id));
  for (const id of members) if (!id || !(await ctx.db.get("members", id))) throw new ConvexError("An Event is for Members of this Family");
  return members as Id<"members">[];
}

// The Event as the copy has it, to keep beside what is done to it.
export function beforeOf(e: Doc<"events">): NonNullable<EventChangeRow["before"]> {
  const { uid, seriesId, originalStart, allDay, firstDay, lastDay, startAt, endAt, startZone, endZone, title, place, notes, isCut, link, memberIds } = e;
  return { uid, seriesId, originalStart, allDay, firstDay, lastDay, startAt, endAt, startZone, endZone, title, place, notes, isCut, link, memberIds };
}

// What the app sends to change an Event: the version that the person saw, and the Event
// as they want it, without `when` where its times are to stay. Nothing has checked it
// when it comes.
export type ChangeArgs = { eventId: string; version: string; event: Omit<AskedEvent, "when"> & Partial<Pick<AskedEvent, "when">> };

// Puts a change to an Event, or to one occurrence, on its way: only the fields that are
// other than in the version that the person saw.
export async function changeEvent(ctx: MutationCtx, asking: Caller, args: unknown): Promise<ChangeId> {
  const { eventId, version, event: raw } = partsOf(args);
  const { event, c } = await eventToEdit(ctx, asking, textOf(eventId), textOf(version));
  if (event.isCut) throw new ConvexError(NOT_TO_CHANGE);
  const { fields, days } = parseChange(raw, event, c.timeZone);
  if (Object.keys(fields).length === 0) throw new ConvexError("Nothing in the Event is different");
  if (days) requireShown(days, c, "Change the Event in the calendar itself.");
  const { isFor, ...rest } = fields;
  const kept = { ...rest, ...(isFor && { isFor: await membersIn(ctx, isFor) }) };
  return await putChange(ctx, asking, { calendarId: c._id, externalId: event.externalId, kind: "change", mark: newMark(), version: event.version, before: beforeOf(event), fields: kept });
}

// Puts the deletion of an Event, or of one occurrence, on its way.
export async function deleteEvent(ctx: MutationCtx, asking: Caller, eventId: string, version: string): Promise<ChangeId> {
  const { event, c } = await eventToEdit(ctx, asking, eventId, version);
  return await putChange(ctx, asking, { calendarId: c._id, externalId: event.externalId, kind: "delete", mark: newMark(), version: event.version, before: beforeOf(event) });
}

export const NO_SUCH_CHANGE = "There is no such change, or it is not yours";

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
export async function statusOf(ctx: QueryCtx, change: EventChangeRow): Promise<"waiting" | "sent" | "failed" | "notKnown"> {
  if (change.status === "sent" || change.status === "failed") return change.status;
  const state = change.status === "waiting" ? (await jobOf(ctx, change.jobId))?.state.kind : undefined;
  return state === "pending" || state === "inProgress" ? "waiting" : "notKnown";
}

// What became of it, and for one that failed why.
export async function readChange(ctx: QueryCtx, asking: Caller, changeId: string): Promise<{ status: "waiting" | "sent" | "failed" | "notKnown"; reason?: string }> {
  const change = await ownChange(ctx, asking, changeId);
  return { status: await statusOf(ctx, change), reason: change.reason };
}

// What the app was asked to do with one Event, the first one first.
export const writesTo = async (ctx: QueryCtx, { calendarId, externalId }: Pick<EventChangeRow, "calendarId" | "externalId">): Promise<EventChangeRow[]> =>
  await ctx.db
    .query("eventChanges")
    .withIndex("by_calendar_external", (q) => q.eq("calendarId", calendarId).eq("externalId", externalId))
    .collect();
const triesOf = async (ctx: QueryCtx, change: EventChangeRow): Promise<EventChangeRow[]> => (await writesTo(ctx, change)).filter(({ mark }) => mark === change.mark);

// Whether the Event is private now, and what was asked is gone (calendarCopy.ts).
export const isForgotten = ({ asked, before }: EventChangeRow): boolean => !asked && !before;

export type Told = Pick<KnownEvent, "title" | "place" | "notes" | "when" | "isFor">;

// The Event before a write and after it, as far as it was there. Nothing for one whose
// words are gone (isForgotten).
export function beforeAndAfter({ kind, externalId, version, asked, before, fields }: EventChangeRow): { was?: Told; now?: Told } {
  if (asked) {
    const { memberIds: isFor, when, ...texts } = asked;
    const times = "firstDay" in when ? when : { startAt: momentOf(when.start, when.timeZone), endAt: momentOf(when.end, when.timeZone), startZone: when.timeZone, endZone: when.timeZone };
    return { now: { ...texts, isFor, when: times } };
  }
  if (!before) return {};
  const known = knownFrom(externalId, version ?? "", before);
  if (kind === "restore") return { now: known };
  return { was: known, now: kind === "change" ? withFields(known, fields ?? {}) : undefined };
}

// Asks for the same write again, with the same id, version and mark, when nobody knows
// whether it arrived. Gives the last try as it is when that one is on its way or is
// settled: a service may miss that two requests at one moment are the same.
export async function askAgain(ctx: MutationCtx, asking: Caller, changeId: string): Promise<ChangeId> {
  const last = (await triesOf(ctx, await ownChange(ctx, asking, changeId))).at(-1)!;
  if ((await statusOf(ctx, last)) !== "notKnown") return last._id;
  const { calendarId, externalId, kind, takesBackId, mark, asked, version, before, fields } = last;
  await calendarToAddTo(ctx, asking, calendarId);
  if (isForgotten(last)) throw new ConvexError(CHANGED_SINCE);
  return await putChange(ctx, asking, { calendarId, externalId, kind, takesBackId, mark, asked, version, before, fields });
}

// --- One write, by its job. -------------------------------------------------

// What the job needs. It has the calendar's address and the Event, so a function
// that returns it declares no `returns`.
export type BegunWrite = {
  calendarId: Id<"calendars">;
  connectorId: string;
  externalId: string;
  timeZone: string;
  days: Days;
  write: { kind: "add"; event: NewEvent } | { kind: "change"; was: KnownEvent; mark: string; fields: ChangedFields } | { kind: "delete" | "restore"; was: KnownEvent; mark: string };
};

function writeOf({ _id, kind, externalId: id, mark, asked, version, before, fields }: EventChangeRow): BegunWrite["write"] {
  if (kind === "add" && asked) {
    const { memberIds, ...event } = asked;
    return { kind, event: { ...event, id, isFor: memberIds } };
  }
  if (version !== undefined && before) {
    const edit = { was: knownFrom(id, version, before), mark };
    if (kind === "change" && fields) return { kind, ...edit, fields };
    if (kind === "delete" || kind === "restore") return { kind, ...edit };
  }
  throw new Error(`Change ${_id} is no whole ${kind}`);
}

// The write of a job, or null for one that is not to be sent: a row that does not
// wait for this job, or that whoever asked for it may not write any more.
export async function beginWrite(ctx: MutationCtx, changeId: ChangeId): Promise<BegunWrite | null> {
  const change = await ctx.db.get("eventChanges", changeId);
  if (!change || (await statusOf(ctx, change)) !== "waiting") return null;
  if (isForgotten(change)) {
    await keepFailure(ctx, change, "changed");
    return null;
  }
  const member = await ctx.db.get("members", change.byId);
  try {
    if (!member) throw new ConvexError(NO_SUCH_CALENDAR);
    const c = await calendarToAddTo(ctx, { kind: "member", member }, change.calendarId);
    const { connectorId, externalId, timeZone, readFrom: from, readTo: to } = c;
    return { calendarId: c._id, connectorId, externalId, timeZone, days: { from, to }, write: writeOf(change) };
  } catch (err) {
    if (!(err instanceof ConvexError)) throw err;
    await keepFailure(ctx, change, "notAllowed");
    return null;
  }
}

// `change` is the Event as the service has it now. For a write that failed it is there
// where somebody else was first and the service gave it. isLater: Written in
// connectors/types.ts.
export type WriteResult = { status: "sent"; change: EventChange; isLater?: boolean } | { status: "failed"; reason: ChangeReason; change?: EventChange } | { status: "notKnown" };

// This try did nothing. One before it, of which nobody knows, may have: then nobody
// knows still, unless the service said what became of the Event. That the Event has
// another version does not say it: the try before may have made that one.
async function keepFailure(ctx: MutationCtx, change: EventChangeRow, reason: ChangeReason, isEventKnown = false): Promise<void> {
  const isFirst = (await triesOf(ctx, change))[0]._id === change._id;
  await ctx.db.patch("eventChanges", change._id, isFirst || reason === "gone" || isEventKnown ? { status: "failed", reason } : { status: "notKnown" });
}

// Whether an Event that a later look found is what this write left. If not, somebody
// changed it in between, and taking the write back would undo that too.
function isAsAsked(change: EventChangeRow, { event, isFor }: EventChange): boolean {
  const { now } = beforeAndAfter(change);
  const forIds = change.asked?.memberIds ?? change.fields?.isFor;
  if (!now || !event || (forIds && JSON.stringify([...forIds].sort()) !== JSON.stringify([...(isFor ?? [])].sort()))) return false;
  const factsOf = ({ title, place, notes, when }: Told) => JSON.stringify([title, place, notes, "firstDay" in when ? [when.firstDay, when.lastDay] : [when.startAt, when.endAt]].map((fact) => fact ?? null));
  return factsOf(now) === factsOf(knownFrom(change.externalId, event.version, { ...event, memberIds: [] }));
}

const DONE: Record<string, string> = { add: "added an Event", change: "changed an Event", delete: "deleted an Event", restore: "brought back an Event" };
const TAKEN_BACK: Record<string, string> = { change: "took back a change to an Event", delete: "took back an Event that the app had added" };
const wordsFor = ({ kind, takesBackId }: EventChangeRow): string => (takesBackId && TAKEN_BACK[kind]) || DONE[kind];

// Keeps what became of a write. One that arrived is in the copy from now on, and in
// the Activity, which says whom the Event is for and nothing else. One that somebody
// else was before is not done, and the copy then has theirs.
export async function settleWrite(ctx: MutationCtx, changeId: ChangeId, result: WriteResult): Promise<void> {
  const change = await ctx.db.get("eventChanges", changeId);
  if (change?.status !== "waiting") return;
  const { calendarId } = change;
  if (result.status !== "sent") {
    if (result.status === "failed") await keepFailure(ctx, change, result.reason, result.change !== undefined);
    else await ctx.db.patch("eventChanges", changeId, { status: "notKnown" });
    if (result.status === "failed" && result.change) await keepWritten(ctx, calendarId, result.change);
    // The copy has the Event as it was before somebody changed it, or as it may be no
    // more. Of one that the app was to add it has nothing, and the next read brings it.
    else if (change.kind !== "add" && (result.status === "notKnown" || result.reason === "changed" || result.reason === "gone")) await readAgain(ctx, calendarId);
    return;
  }
  const isOwn = !result.isLater || isAsAsked(change, result.change);
  await ctx.db.patch("eventChanges", changeId, { status: "sent", newVersion: isOwn ? result.change.event?.version : undefined });
  await keepWritten(ctx, calendarId, result.change);
  const [c, member] = [await ctx.db.get("calendars", calendarId), await ctx.db.get("members", change.byId)];
  if (!c || !member || !isKnownToParents(c)) return;
  const memberIds = change.fields?.isFor ?? change.before?.memberIds ?? change.asked?.memberIds ?? [];
  const isFor = (await Promise.all(memberIds.map((id) => ctx.db.get("members", id)))).flatMap((m) => m ?? []);
  const names = new Intl.ListFormat("en-US").format(isFor.map((m) => m.name));
  await recordChangeIn(ctx, "calendar", "event.changed", { kind: "member", member }, isFor.length === 1 ? isFor[0]._id : undefined, `${wordsFor(change)}${names && ` for ${names}`}`);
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
