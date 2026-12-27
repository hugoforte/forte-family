// Reminders (glossary) of Tasks: one in the morning with how many are due today
// and how many are late (late ones alone send none), one at the time of a Task
// that has one, and one when somebody gives a Member a Task. Each Member settles
// their own. The first two are off until they turn them on, and each goes to them
// alone, about the Tasks on their own list.
//
// Every quarter of an hour the deployment looks at what is due (crons.ts). What a
// Member was told is written down in the same mutation that hands a notice to
// pushNode.send, so a job that runs twice, or two at once, tells nothing twice.
// pushNode.send asks once more before each try what is still true (toSend): a
// Task that is done, moved, deleted, hidden or given to someone else meanwhile is
// in no notice, and nobody gets one about nothing.
//
// Of a notice that might get lost and one that might come twice, the second is
// the smaller fault only at the time of a Task, as for a Dose. For the others the
// list says the same.
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { Caller } from "./access";
import { hasDevice } from "./notify";
import { vapid, type PushMessage, type TaskNotice } from "./pushConfig";
import { atMinutes, dayOf, isTimeZone } from "./repeat";
import { dueBetween, dueOnDay, lateOnDay, membersOnce, momentOf, requireViewer, stillGivenTo } from "./taskAccess";
import { LOOKS_EVERY, MORNINGS, noticeOf } from "./taskNotices";

type Row = Doc<"taskReminders">;
type MemberId = Id<"members">;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// How late a notice may still go out, after an hour without service or a restore.
// Later than that the list says better what is due.
export const TOLD_WITHIN = HOUR;
// How long after its moment each may still arrive, on a phone that was off.
export const WORTH_FOR = { morning: 3 * HOUR, due: HOUR, given: 12 * HOUR } as const;
// Who gives a Member a Task may think again, or give them more: they hear of all
// of it once, a minute after the first.
export const GIVEN_AFTER = MINUTE;
// What still waits by then has lost its job: a restore brings back the row alone.
const GIVEN_IS_LOST = 5 * MINUTE;

const rowOf = async (ctx: QueryCtx, memberId: MemberId): Promise<Row | null> =>
  await ctx.db
    .query("taskReminders")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .unique();

const allRows = async (ctx: QueryCtx): Promise<Row[]> => await ctx.db.query("taskReminders").collect();

// --- What a Member settles for themselves. -----------------------------------

const UNSET = { atTime: false, onGiven: true, showTitles: false };

export type ReminderSettings = {
  // Null: not in the morning.
  morningMinutes: number | null;
  timeZone?: string;
  atTime: boolean;
  onGiven: boolean;
  showTitles: boolean;
};

// The caller's own, and whether any device of theirs can show one.
export async function readReminders(ctx: QueryCtx, asking: Caller): Promise<ReminderSettings & { hasDevice: boolean }> {
  const { member } = await requireViewer(ctx, asking);
  const { morningMinutes = null, timeZone, atTime, onGiven, showTitles } = (await rowOf(ctx, member._id)) ?? { ...UNSET, morningMinutes: undefined, timeZone: undefined };
  return { morningMinutes, timeZone, atTime, onGiven, showTitles, hasDevice: await hasDevice(ctx, member._id) };
}

function parseMorning({ morningMinutes, timeZone }: Partial<ReminderSettings>): { morningMinutes: number; timeZone: string } | undefined {
  if (morningMinutes === null || morningMinutes === undefined) return undefined;
  if (!MORNINGS.includes(morningMinutes)) throw new ConvexError("That is not a time in the morning");
  if (timeZone === undefined || !isTimeZone(timeZone)) throw new ConvexError("That is not a time zone");
  return { morningMinutes, timeZone };
}

// The last day whose morning is over at this instant.
function lastMorning({ morningMinutes, timeZone }: { morningMinutes: number; timeZone: string }, now: number): number {
  const day = dayOf(now, timeZone);
  return atMinutes(day, morningMinutes, timeZone) <= now ? day : day - 1;
}

// Changes what the caller says of it and leaves the rest, so that two devices do
// not undo each other. From here on: nothing that was due before is told now.
export async function changeReminders(ctx: MutationCtx, asking: Caller, asked: Partial<ReminderSettings>): Promise<ReminderSettings & { hasDevice: boolean }> {
  const { member } = await requireViewer(ctx, asking);
  const now = Date.now();
  const row = await rowOf(ctx, member._id);
  const morning = parseMorning(asked);
  const what: Partial<Omit<Row, "_id" | "_creationTime">> = {
    ...(asked.morningMinutes === null && { morningMinutes: undefined, timeZone: undefined, morningDay: undefined }),
    ...(morning && { ...morning, morningDay: lastMorning(morning, now) }),
    ...(asked.atTime !== undefined && { atTime: asked.atTime }),
    ...(asked.atTime && !row?.atTime && { toldUntil: now }),
    ...(asked.onGiven !== undefined && { onGiven: asked.onGiven }),
    ...(asked.showTitles !== undefined && { showTitles: asked.showTitles }),
  };
  if (row) await ctx.db.patch("taskReminders", row._id, what);
  else await ctx.db.insert("taskReminders", { memberId: member._id, ...UNSET, ...what });
  // What is due before the next look is told on time too.
  if (what.toldUntil !== undefined && sendsAny()) await tellDue(ctx, (await rowOf(ctx, member._id))!, LOOKS_EVERY);
  return await readReminders(ctx, asking);
}

export async function forgetRemindersOf(ctx: MutationCtx, memberId: MemberId): Promise<void> {
  const row = await rowOf(ctx, memberId);
  if (row) await ctx.db.delete("taskReminders", row._id);
}

// --- What is due. -------------------------------------------------------------

const send = async (ctx: MutationCtx, memberId: MemberId, tasks: TaskNotice) =>
  await ctx.scheduler.runAfter(0, internal.pushNode.send, { memberIds: [memberId], tasks });

// Not where made-up data is allowed: a restore drill puts the Family's data there
// for a while, and none of it may send a push.
const sendsAny = (): boolean => env.ALLOW_DEMO_SEED !== "true" && vapid() !== null;

// Every quarter of an hour.
export async function lookForDue(ctx: MutationCtx): Promise<void> {
  if (!sendsAny()) return;
  const members = membersOnce(ctx);
  for (const row of await allRows(ctx)) {
    await tellMorning(ctx, row, members);
    await tellDue(ctx, row, LOOKS_EVERY, members);
  }
}

async function tellMorning(ctx: MutationCtx, row: Row, members: ReturnType<typeof membersOnce>): Promise<void> {
  const { memberId, morningMinutes, timeZone, morningDay = -Infinity } = row;
  if (morningMinutes === undefined || timeZone === undefined) return;
  const now = Date.now();
  const day = lastMorning({ morningMinutes, timeZone }, now);
  if (morningDay >= day) return;
  await ctx.db.patch("taskReminders", row._id, { morningDay: day });
  if (now - atMinutes(day, morningMinutes, timeZone) >= TOLD_WITHIN || !(await hasDevice(ctx, memberId))) return;
  if ((await dueOnDay(ctx, memberId, day, timeZone, now, members)).length > 0) await send(ctx, memberId, { kind: "morning", day });
}

// Tells of what came due since they were told last, and sets a job at each minute
// `ahead` at which something is due, so that it is told on time. What comes to be
// due before the next look, and after this one, gets its job from noteDue.
async function tellDue(ctx: MutationCtx, row: Row, ahead: number, members = membersOnce(ctx)): Promise<void> {
  const { memberId, atTime } = row;
  if (!atTime) return;
  const now = Date.now();
  const after = Math.max(row.toldUntil ?? now, now - TOLD_WITHIN);
  await ctx.db.patch("taskReminders", row._id, { toldUntil: Math.max(row.toldUntil ?? now, now) });
  if (!(await hasDevice(ctx, memberId))) return;
  const moments = (await dueBetween(ctx, memberId, after, now + ahead, members)).map(({ at }) => at);
  if (moments.some((at) => at <= now)) await send(ctx, memberId, { kind: "due", after, until: now });
  for (const at of new Set(moments.filter((one) => one > now))) await ctx.scheduler.runAt(at, internal.taskReminders.due, { memberId });
}

// The job at such a minute.
export async function tellNow(ctx: MutationCtx, memberId: MemberId): Promise<void> {
  const row = await rowOf(ctx, memberId);
  if (row) await tellDue(ctx, row, 0);
}

// These Tasks, as they are now, were just added, changed, opened again or passed on:
// the look that would set a job for their time may be over. A job too many finds
// nothing to tell. One job does for all of a Member's that are due at one minute, so
// whoever changes many hands them over together.
export async function noteDue(ctx: MutationCtx, ...tasks: readonly Doc<"tasks">[]): Promise<void> {
  if (!sendsAny()) return;
  const now = Date.now();
  const minutes = new Map<MemberId, Set<number>>();
  for (const task of tasks) {
    const at = momentOf(task);
    if (task.status !== "open" || at === undefined || at <= now || at > now + LOOKS_EVERY) continue;
    // Whose list it is on. One for Anyone in a Project is on nobody's.
    const memberId = task.assigneeId ?? (task.projectId === undefined ? task.ownerId : undefined);
    if (memberId) minutes.set(memberId, (minutes.get(memberId) ?? new Set()).add(at));
  }
  for (const [memberId, ats] of minutes) {
    if (!(await rowOf(ctx, memberId))?.atTime || !(await hasDevice(ctx, memberId))) continue;
    for (const at of ats) await ctx.scheduler.runAt(at, internal.taskReminders.due, { memberId });
  }
}

// --- What is given to someone. ------------------------------------------------

// Somebody just took the Task from a Member, who may have it back in a moment, when it
// was a mistake. One who was not told of it yet is told then.
export async function noteTaken(ctx: MutationCtx, { _id: taskId, assigneeId: memberId }: Doc<"tasks">): Promise<void> {
  if (memberId === undefined || !vapid() || !(await hasDevice(ctx, memberId))) return;
  if ((await rowOf(ctx, memberId))?.given?.taskIds.includes(taskId)) return;
  const takenId = await ctx.db.insert("taskTaken", { taskId, memberId });
  await ctx.scheduler.runAfter(GIVEN_AFTER, internal.taskReminders.forgetTaken, { takenId });
}

// The job a minute later.
export async function forgetTaken(ctx: MutationCtx, takenId: Id<"taskTaken">): Promise<void> {
  if (await ctx.db.get("taskTaken", takenId)) await ctx.db.delete("taskTaken", takenId);
}

async function hadItJustNow(ctx: MutationCtx, taskId: Id<"tasks">, memberId: MemberId): Promise<boolean> {
  const taken = await ctx.db
    .query("taskTaken")
    .withIndex("by_task_member", (q) => q.eq("taskId", taskId).eq("memberId", memberId))
    .collect();
  for (const { _id } of taken) await ctx.db.delete("taskTaken", _id);
  // An older one has lost its job, as after a restore.
  return taken.some(({ _creationTime }) => _creationTime > Date.now() - GIVEN_AFTER);
}

// Somebody just gave the Task to a Member. Not told to whoever did it: the one
// who asked, and the Parent who said yes to it.
export async function noteGiven(ctx: MutationCtx, { _id, assigneeId }: Doc<"tasks">, doneBy: (MemberId | undefined)[]): Promise<void> {
  if (assigneeId === undefined || doneBy.includes(assigneeId) || !vapid() || !(await hasDevice(ctx, assigneeId))) return;
  if (await hadItJustNow(ctx, _id, assigneeId)) return;
  const row = await rowOf(ctx, assigneeId);
  if (row && !row.onGiven) return;
  const at = Date.now();
  const waiting = row?.given && row.given.at > at - GIVEN_IS_LOST ? row.given : undefined;
  const given = waiting ? { at: waiting.at, taskIds: [...new Set([...waiting.taskIds, _id])] } : { at, taskIds: [_id] };
  if (row) await ctx.db.patch("taskReminders", row._id, { given });
  else await ctx.db.insert("taskReminders", { memberId: assigneeId, ...UNSET, given });
  if (!waiting) await ctx.scheduler.runAfter(GIVEN_AFTER, internal.taskReminders.given, { memberId: assigneeId });
}

// The job a minute later.
export async function tellGiven(ctx: MutationCtx, memberId: MemberId): Promise<void> {
  const row = await rowOf(ctx, memberId);
  if (!row?.given) return;
  const { at, taskIds } = row.given;
  await ctx.db.patch("taskReminders", row._id, { given: undefined });
  if ((await stillGivenTo(ctx, memberId, taskIds)).length > 0) await send(ctx, memberId, { kind: "given", at, taskIds });
}

// --- Before each try to send one. ----------------------------------------------

// What a notice says now, and until when it is worth to arrive; null when there
// is nothing left to say, or the Member turned it off.
export async function toSend(ctx: QueryCtx, memberId: MemberId, notice: TaskNotice): Promise<{ message: PushMessage; until: number } | null> {
  const row = await rowOf(ctx, memberId);
  const found = row && (await stillTrue(ctx, row, notice));
  if (!found || found.tasks.length === 0) return null;
  const late = notice.kind === "morning" ? (await lateOnDay(ctx, memberId, notice.day, row.timeZone!, Date.now())).length : 0;
  return { message: noticeOf(notice, found.tasks, row.showTitles, late), until: found.since + WORTH_FOR[notice.kind] };
}

async function stillTrue(ctx: QueryCtx, row: Row, notice: TaskNotice): Promise<{ tasks: Doc<"tasks">[]; since: number } | null> {
  const { memberId, morningMinutes, timeZone } = row;
  if (notice.kind === "given") return row.onGiven ? { tasks: await stillGivenTo(ctx, memberId, notice.taskIds), since: notice.at } : null;
  if (notice.kind === "due") {
    const due = row.atTime ? await dueBetween(ctx, memberId, notice.after, notice.until) : [];
    return due.length > 0 ? { tasks: due.map(({ task }) => task), since: due.at(-1)!.at } : null;
  }
  if (morningMinutes === undefined || timeZone === undefined) return null;
  return { tasks: await dueOnDay(ctx, memberId, notice.day, timeZone, Date.now()), since: atMinutes(notice.day, morningMinutes, timeZone) };
}

// --- After a restore. -----------------------------------------------------------

// A Backup says of a time ago what the Members were told. From here on, as if they
// were told all that was due until now: none hears of it a second time.
export async function beginAgain(ctx: MutationCtx): Promise<void> {
  const now = Date.now();
  for (const row of await allRows(ctx)) {
    const { morningMinutes, timeZone } = row;
    const morning = morningMinutes !== undefined && timeZone !== undefined ? { morningDay: lastMorning({ morningMinutes, timeZone }, now) } : {};
    await ctx.db.patch("taskReminders", row._id, { ...morning, toldUntil: now });
  }
}
