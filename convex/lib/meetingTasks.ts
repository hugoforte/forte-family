// Which Tasks came of a Family Meeting (glossary, Action Item), each of one line there.
// This is the only file that reaches these rows, and they hold no word of either. The Task
// knows nothing of the Meeting, and no answer says who made it.
//
// A Meeting shows what every Member may see (ADR-0021), so a Task counts here only while
// everyone sees it. One that is Private now is as one that is gone: no answer, no refusal
// and no limit in words tells of it.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { MAX_ACTION_ITEMS } from "./familyMeetingRules";
import { taskForEveryone, type TaskForEveryone } from "./taskAccess";

type Row = Doc<"meetingTasks">;
type Came = Pick<Row, "line" | "place"> & { task: TaskForEveryone | null };

// No Meeting has more, but for those of which the Task is gone.
const rowsOf = async (ctx: QueryCtx, meetingId: Id<"meetings">): Promise<Row[]> =>
  await ctx.db
    .query("meetingTasks")
    .withIndex("by_meeting_line", (q) => q.eq("meetingId", meetingId))
    .collect();
const byAge = (a: Row, b: Row) => a._creationTime - b._creationTime;

// What came of a line: the Task, or nothing yet while a Parent is asked. Undefined when
// that is no more, or not for everyone.
async function cameOf(ctx: QueryCtx, { line, place, taskId, proposalId }: Row): Promise<Came | undefined> {
  if (taskId) {
    const task = await taskForEveryone(ctx, taskId);
    return task ? { line, place, task } : undefined;
  }
  const isAsked = proposalId !== undefined && (await ctx.db.get("proposals", proposalId))?.status === "pending";
  return isAsked ? { line, place, task: null } : undefined;
}

// Of one Meeting, in the order in which the Family made them.
export async function tasksOfMeeting(ctx: QueryCtx, meetingId: Id<"meetings">): Promise<Came[]> {
  const came = await Promise.all((await rowsOf(ctx, meetingId)).sort(byAge).map(async (row) => await cameOf(ctx, row)));
  return came.filter((one) => one !== undefined);
}

export async function hasTaskOf(ctx: QueryCtx, meetingId: Id<"meetings">, line: string): Promise<boolean> {
  const rows = await ctx.db
    .query("meetingTasks")
    .withIndex("by_meeting_line", (q) => q.eq("meetingId", meetingId).eq("line", line))
    .collect();
  for (const row of rows) if (await cameOf(ctx, row)) return true;
  return false;
}

export async function requireRoomForTask(ctx: MutationCtx, meetingId: Id<"meetings">): Promise<void> {
  const rows = await rowsOf(ctx, meetingId);
  if (rows.length < MAX_ACTION_ITEMS) return;
  // What is gone makes room, and what is Private does so too, so that nothing tells of it.
  let left = 0;
  for (const row of rows) {
    if (await cameOf(ctx, row)) left++;
    else await ctx.db.delete("meetingTasks", row._id);
  }
  if (left >= MAX_ACTION_ITEMS) throw new ConvexError(`At most ${MAX_ACTION_ITEMS} Tasks come of one Meeting. Add this one under Tasks`);
}

type Made = { taskId: Id<"tasks"> } | { proposalId: Id<"proposals"> };
export async function noteTaskOf(ctx: MutationCtx, { meetingId, key, place }: { meetingId: Id<"meetings">; key: string; place: string }, made: Made): Promise<void> {
  await ctx.db.insert("meetingTasks", { meetingId, line: key, place, ...made });
}

// A Parent said yes, and the Task is there. Most Proposals for a Task came of no Meeting,
// and the Meeting can be deleted by now.
export async function noteTaskOfAsk(ctx: MutationCtx, proposalId: Id<"proposals">, taskId: Id<"tasks">): Promise<void> {
  const row = await ctx.db
    .query("meetingTasks")
    .withIndex("by_proposal", (q) => q.eq("proposalId", proposalId))
    .unique();
  if (row) await ctx.db.patch("meetingTasks", row._id, { taskId });
}

// What came of the lines at a place, but for those of the lines that stay: the Tasks that
// everyone sees, and each Proposal for one, also one that is decided. Without a Task that is
// Private now, of which nobody is told. `isThere` while the Meeting says something of it.
export type CameAt = Pick<Row, "_id" | "taskId" | "proposalId"> & { isThere: boolean };
export async function tasksAt(ctx: QueryCtx, meetingId: Id<"meetings">, place: string, staying: ReadonlySet<string>): Promise<CameAt[]> {
  const rows = (await rowsOf(ctx, meetingId)).filter((row) => row.place === place && !staying.has(row.line));
  return await Promise.all(
    rows.map(async (row) => {
      const came = await cameOf(ctx, row);
      return { _id: row._id, taskId: came?.task?._id, proposalId: row.proposalId, isThere: came !== undefined };
    }),
  );
}
// The Meeting knows nothing of these from then on.
export async function forgetCame(ctx: MutationCtx, came: readonly CameAt[]): Promise<void> {
  for (const { _id } of came) await ctx.db.delete("meetingTasks", _id);
}

export async function isTaskOf(ctx: QueryCtx, meetingId: Id<"meetings">, taskId: string): Promise<boolean> {
  return (await rowsOf(ctx, meetingId)).some((row) => row.taskId === taskId);
}

// The Meeting is deleted. The Tasks stay.
export async function forgetTasksOfMeeting(ctx: MutationCtx, meetingId: Id<"meetings">): Promise<void> {
  for (const { _id } of await rowsOf(ctx, meetingId)) await ctx.db.delete("meetingTasks", _id);
}

// Those of the last weeks, and not all of them: to remove a Member is one change, and one
// change may ask the database only so often.
const NEWEST = 4 * MAX_ACTION_ITEMS;
// A Member is about to leave. What was theirs to do is for Anyone from then on, and in the
// Meeting that would be the trace of them: so it is not there any more.
export async function forgetTasksGivenTo(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  for (const { _id, taskId } of await ctx.db.query("meetingTasks").order("desc").take(NEWEST)) {
    const task = taskId && (await taskForEveryone(ctx, taskId));
    if (task && task.assigneeId === memberId) await ctx.db.delete("meetingTasks", _id);
  }
}
