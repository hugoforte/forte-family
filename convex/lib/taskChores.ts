// Which done Tasks were made a Chore (makeChore in tasks.ts), so that such a Task is
// not opened again while its Chore is still to be done, and the Family does it twice.
// The Chore itself knows nothing of it. This is the only file that reaches these rows,
// and they hold no word of the Task or the Chore.
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { isToBeEarned } from "./chores";

const madeOf = async (ctx: QueryCtx, taskId: Id<"tasks">) =>
  await ctx.db
    .query("taskChores")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .unique();

// Whether its Chore still waits to be done or confirmed. Only a done Task can be one,
// so the others need no read.
export async function isChoreNow(ctx: QueryCtx, task: Pick<Doc<"tasks">, "_id" | "status">): Promise<boolean> {
  const row = task.status === "done" ? await madeOf(ctx, task._id) : null;
  return row !== null && (await isToBeEarned(ctx, row.choreId));
}

// There can be a row from before: a version that does not know this table opens a Task
// again and leaves it.
export async function noteMade(ctx: MutationCtx, taskId: Id<"tasks">, choreId: Id<"chores">): Promise<void> {
  const row = await madeOf(ctx, taskId);
  if (row) await ctx.db.patch("taskChores", row._id, { choreId });
  else await ctx.db.insert("taskChores", { taskId, choreId });
}

// A Parent made its Chore one that repeats, and confirmed this one: the next one is
// what is still to be done.
export async function noteNext(ctx: MutationCtx, choreId: Id<"chores">, nextId: Id<"chores">): Promise<void> {
  const row = await ctx.db
    .query("taskChores")
    .withIndex("by_chore", (q) => q.eq("choreId", choreId))
    .unique();
  if (row) await ctx.db.patch("taskChores", row._id, { choreId: nextId });
}

// The Task is opened again, or deleted.
export async function forgetMade(ctx: MutationCtx, task: Pick<Doc<"tasks">, "_id" | "status">): Promise<void> {
  const row = task.status === "done" ? await madeOf(ctx, task._id) : null;
  if (row) await ctx.db.delete("taskChores", row._id);
}
