// Which Tasks came of a Family Meeting (glossary, Action Item), each of one line there, and
// which have words that were written for the Parents. This is the only file that reaches
// these rows, and they hold no word of either. The Task knows nothing of the Meeting, and no
// answer says who made it.
//
// A Meeting shows what every Member may see (ADR-0021), so a Task counts here only while
// everyone sees it. One that is Private now is as one that is gone: no answer, no refusal
// and no limit in words tells of it. In the Parents' Meeting (ADR-0023) a Task counts while
// every Parent sees it.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { CAME_OF_PARENTS, MAX_ACTION_ITEMS } from "./familyMeetingRules";
import { isOfParents } from "./meetingUnderWay";
import { isTaskThere, taskForEveryone, taskForParents, type TaskForEveryone } from "./taskAccess";

type Row = Doc<"meetingTasks">;
type Came = Pick<Row, "line" | "place"> & { task: TaskForEveryone | null };

// No Meeting has more, but for those of which the Task is gone.
const rowsOf = async (ctx: QueryCtx, meetingId: Id<"meetings">): Promise<Row[]> =>
  await ctx.db
    .query("meetingTasks")
    .withIndex("by_meeting_line", (q) => q.eq("meetingId", meetingId))
    .collect();
const byAge = (a: Row, b: Row) => a._creationTime - b._creationTime;

// A Task as all who see this Meeting see it. It is asked once for all Tasks of a Meeting:
// the look back reads so many that one more question for each would be too much.
type Look = typeof taskForEveryone;
const lookOf = async (ctx: QueryCtx, meetingId: Id<"meetings">): Promise<Look> => ((await isOfParents(ctx, meetingId)) ? taskForParents : taskForEveryone);

// What came of a line: the Task, or nothing yet while a Parent is asked. Undefined when
// that is no more, or not for all who see the Meeting.
async function cameOf(ctx: QueryCtx, look: Look, { line, place, taskId, proposalId }: Row): Promise<Came | undefined> {
  if (taskId) {
    const task = await look(ctx, taskId);
    return task ? { line, place, task } : undefined;
  }
  const isAsked = proposalId !== undefined && (await ctx.db.get("proposals", proposalId))?.status === "pending";
  return isAsked ? { line, place, task: null } : undefined;
}

// Of one Meeting, in the order in which the Family made them.
export async function tasksOfMeeting(ctx: QueryCtx, meetingId: Id<"meetings">): Promise<Came[]> {
  const rows = await rowsOf(ctx, meetingId);
  if (rows.length === 0) return [];
  const look = await lookOf(ctx, meetingId);
  const came = await Promise.all(rows.sort(byAge).map(async (row) => await cameOf(ctx, look, row)));
  return came.filter((one) => one !== undefined);
}

export async function hasTaskOf(ctx: QueryCtx, meetingId: Id<"meetings">, line: string): Promise<boolean> {
  const rows = await ctx.db
    .query("meetingTasks")
    .withIndex("by_meeting_line", (q) => q.eq("meetingId", meetingId).eq("line", line))
    .collect();
  if (rows.length === 0) return false;
  const look = await lookOf(ctx, meetingId);
  for (const row of rows) if (await cameOf(ctx, look, row)) return true;
  return false;
}

// What is gone does not count, and what is Private does not either, so that nothing tells of
// it. Their rows still say where the words of them are, for when the Family keeps none. That
// of a Private one always stays: once it is shown again, the Meeting has it again.
// Each is read with every look at the Meeting, so a full one has so many of what is gone.
export const MAX_GONE = 10;
// Gives back what the Meeting knows nothing of from then on: its words have to go, because
// nobody could find them later.
export async function makeRoomForTask(ctx: MutationCtx, meetingId: Id<"meetings">): Promise<Pick<Row, "proposalId" | "said" | "asks">[]> {
  const rows = (await rowsOf(ctx, meetingId)).sort(byAge);
  if (rows.length < MAX_ACTION_ITEMS) return [];
  const look = await lookOf(ctx, meetingId);
  const gone: Row[] = [];
  let count = 0;
  for (const row of rows) {
    if (await cameOf(ctx, look, row)) count++;
    else if (!row.taskId || !(await isTaskThere(ctx, row.taskId))) gone.push(row);
  }
  if (count >= MAX_ACTION_ITEMS) throw new ConvexError(`At most ${MAX_ACTION_ITEMS} Tasks come of one Meeting. Add this one under Tasks`);
  const oldest = gone.slice(0, -MAX_GONE);
  for (const { _id } of oldest) await ctx.db.delete("meetingTasks", _id);
  return oldest.map(({ proposalId, said, asks }) => ({ proposalId, said, asks }));
}

// The Task, or the Proposal for it, with what the Activity `said` of that.
export type Made = ({ taskId: Id<"tasks"> } | { proposalId: Id<"proposals"> }) & { said: Id<"activity">[] };
export async function noteTaskOf(ctx: MutationCtx, { meetingId, key, place }: { meetingId: Id<"meetings">; key: string; place: string }, made: Made): Promise<void> {
  await ctx.db.insert("meetingTasks", { meetingId, line: key, place, ...made });
  // In a Parents' Meeting nobody asks a Parent for one, so the Task is there at once.
  if ("taskId" in made && (await isOfParents(ctx, meetingId))) await ctx.db.insert("tasksOfParents", { taskId: made.taskId });
}

// --- What Tasks tells of one. ------------------------------------------------------------
//
// Most Tasks came of no Meeting, and then there is nothing to note.

const rowOfTask = async (ctx: QueryCtx, taskId: Id<"tasks">): Promise<Row | null> =>
  await ctx.db
    .query("meetingTasks")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .unique();
const rowOfAsk = async (ctx: QueryCtx, proposalId: Id<"proposals">): Promise<Row | null> =>
  await ctx.db
    .query("meetingTasks")
    .withIndex("by_proposal", (q) => q.eq("proposalId", proposalId))
    .unique();

// A Parent said yes, and the Task is there. The Meeting can be deleted by now.
export async function noteTaskOfAsk(ctx: MutationCtx, proposalId: Id<"proposals">, taskId: Id<"tasks">): Promise<void> {
  const row = await rowOfAsk(ctx, proposalId);
  if (row) await ctx.db.patch("meetingTasks", row._id, { taskId });
}

// The Activity says something of the Task, by its title.
export async function noteSaid(ctx: MutationCtx, taskId: Id<"tasks">, activityId: Id<"activity">): Promise<void> {
  const row = await rowOfTask(ctx, taskId);
  if (row) await ctx.db.patch("meetingTasks", row._id, { said: [...(row.said ?? []), activityId] });
}

// The same of a Proposal: the one for the Task, or one about it.
export async function noteAsk(ctx: MutationCtx, proposalId: Id<"proposals">, taskId: Id<"tasks"> | null, activityId: Id<"activity">): Promise<void> {
  const row = taskId ? await rowOfTask(ctx, taskId) : await rowOfAsk(ctx, proposalId);
  if (row) await ctx.db.patch("meetingTasks", row._id, { said: [...(row.said ?? []), activityId], asks: [...new Set([...(row.asks ?? []), proposalId])] });
}

// Somebody did something with it that makes no version, so whoever made it does not take it
// back any more.
export async function noteWantedOf(ctx: MutationCtx, taskId: Id<"tasks">): Promise<void> {
  const row = await rowOfTask(ctx, taskId);
  if (row) await ctx.db.patch("meetingTasks", row._id, { isWanted: true });
}
export const isWanted = async (ctx: QueryCtx, taskId: Id<"tasks">): Promise<boolean> => (await rowOfTask(ctx, taskId))?.isWanted === true;

// Whoever had to do it left, and it is for Anyone from then on. In the Meeting that would be
// the trace of them, so it is not there any more.
export async function forgetTask(ctx: MutationCtx, taskId: Id<"tasks">): Promise<void> {
  const row = await rowOfTask(ctx, taskId);
  if (row) await ctx.db.delete("meetingTasks", row._id);
}

// --- When its words go. ------------------------------------------------------------------

// What came of the lines at a place, but for those of the lines that stay. `taskId` is a
// Task that everyone sees, and one that is Private now is absent there, because nobody is
// told of it. `isThere` while the Meeting says something of it, and `isAsked` when that is
// only that a Parent is asked. The rest is all that has a title of it.
export type CameAt = Pick<Row, "_id" | "line" | "taskId" | "proposalId" | "said" | "asks"> & { isThere: boolean; isAsked: boolean };
export async function tasksAt(ctx: QueryCtx, meetingId: Id<"meetings">, place: string, staying: ReadonlySet<string>): Promise<CameAt[]> {
  const rows = (await rowsOf(ctx, meetingId)).filter((row) => row.place === place && !staying.has(row.line));
  if (rows.length === 0) return [];
  const look = await lookOf(ctx, meetingId);
  return await Promise.all(
    rows.map(async (row) => {
      const came = await cameOf(ctx, look, row);
      return { ...row, taskId: came?.task?._id, isThere: came !== undefined, isAsked: came?.task === null };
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

// --- Whose words were written for the Parents. -------------------------------------------
//
// All of the above goes for good reasons while the Task stays. That its words were for the
// Parents stays true, so it is noted apart, and goes with the Task alone.

const noteOfParents = async (ctx: QueryCtx, taskId: Id<"tasks">) =>
  await ctx.db
    .query("tasksOfParents")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .unique();

// The next one of a Task that repeats has its words.
export async function copyOfParents(ctx: MutationCtx, from: Id<"tasks">, to: Id<"tasks">): Promise<void> {
  if (await noteOfParents(ctx, from)) await ctx.db.insert("tasksOfParents", { taskId: to });
}

export async function forgetOfParents(ctx: MutationCtx, taskId: Id<"tasks">): Promise<void> {
  const note = await noteOfParents(ctx, taskId);
  if (note) await ctx.db.delete("tasksOfParents", note._id);
}

// Before a Child sees one of these Tasks: whoever shows it said that they know where it came
// from.
export async function requireTold(ctx: MutationCtx, taskIds: readonly Id<"tasks">[]): Promise<void> {
  for (const taskId of taskIds) if (await noteOfParents(ctx, taskId)) throw new ConvexError(CAME_OF_PARENTS);
}
