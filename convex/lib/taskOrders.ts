// The order that people gave the Tasks in a section of a Project: one row for the
// section, with the ids in their order. A move writes that row and none of the
// Tasks, so nothing is ever numbered, and nobody's list of Tasks is read again.
// This is the only file that reaches these rows.
//
// The row says how Tasks stand to each other, and not which are in the section:
// that is the Task's own word. An id in it whose Task is elsewhere, done or gone
// counts for nothing (inPlace in taskRules.ts). A section without a row stands by
// due day, as every one did before there was a board.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { putBeside, type Beside } from "./taskRules";

// Which section, by its id, and "" for none.
type Section = { projectId: Id<"projects">; sectionId: string };
type Placed = { _id: Id<"tasks">; projectId?: Id<"projects">; sectionId?: string };

const rowOf = async (ctx: QueryCtx, { projectId, sectionId }: Section) =>
  await ctx.db
    .query("taskOrders")
    .withIndex("by_project_section", (q) => q.eq("projectId", projectId).eq("sectionId", sectionId))
    .unique();
const rowsOf = async (ctx: QueryCtx, projectId: Id<"projects">) =>
  await ctx.db
    .query("taskOrders")
    .withIndex("by_project_section", (q) => q.eq("projectId", projectId))
    .collect();

// The orders of a Project for its page, with no id that the page does not have.
export async function ordersOf(ctx: QueryCtx, projectId: Id<"projects">, shown: readonly Id<"tasks">[]): Promise<{ sectionId: string; taskIds: Id<"tasks">[] }[]> {
  const isShown = new Set(shown);
  const orders = (await rowsOf(ctx, projectId)).map(({ sectionId, taskIds }) => ({ sectionId, taskIds: taskIds.filter((id) => isShown.has(id)) }));
  return orders.filter(({ taskIds }) => taskIds.length > 0);
}

// Gives a Task its place beside another one, among all those that are `there`.
// With the first move in a section each of them gets the place that it had on the
// page of whoever moves, so that no other one jumps.
export async function giveOrder(ctx: MutationCtx, section: Section, there: Doc<"tasks">[], taskId: Id<"tasks">, beside: Beside, timeZone: string): Promise<{ isNew: boolean }> {
  const row = await rowOf(ctx, section);
  const taskIds = putBeside(there, timeZone, row?.taskIds, taskId, beside) as Id<"tasks">[] | null | undefined;
  if (taskIds === undefined) throw new ConvexError("The Task beside it was moved or finished meanwhile; look at them again");
  if (taskIds === null) return { isNew: false };
  if (row) await ctx.db.patch("taskOrders", row._id, { taskIds });
  else await ctx.db.insert("taskOrders", { ...section, taskIds });
  return { isNew: true };
}

// The Task leaves its section, and its place there: when it comes back it stands
// where any other does that came since.
export async function leavePlace(ctx: MutationCtx, { _id, projectId, sectionId = "" }: Placed): Promise<void> {
  const row = projectId && (await rowOf(ctx, { projectId, sectionId }));
  if (row?.taskIds.includes(_id)) await ctx.db.patch("taskOrders", row._id, { taskIds: row.taskIds.filter((id) => id !== _id) });
}

// The same for those that leave the Project together.
export async function leavePlaces(ctx: MutationCtx, projectId: Id<"projects">, left: ReadonlySet<string>): Promise<void> {
  for (const { _id, taskIds } of await rowsOf(ctx, projectId)) {
    const rest = taskIds.filter((id) => !left.has(id));
    if (rest.length < taskIds.length) await ctx.db.patch("taskOrders", _id, { taskIds: rest });
  }
}

// The next one of a Task that repeats stands where that one stood, which keeps its
// own place, for a tick that is taken back. The done ones before it lose theirs, or
// the row would grow with every tick.
export async function followInPlace(ctx: MutationCtx, { _id, projectId, sectionId = "" }: Placed, nextId: Id<"tasks">, doneBefore: readonly Id<"tasks">[]): Promise<void> {
  const row = projectId && (await rowOf(ctx, { projectId, sectionId }));
  if (!row?.taskIds.includes(_id)) return;
  const taskIds = row.taskIds.flatMap((id) => (id === _id ? [id, nextId] : doneBefore.includes(id) ? [] : [id]));
  await ctx.db.patch("taskOrders", row._id, { taskIds });
}

// One section stands by due day again, or each one that is gone, or all of a
// Project that is.
export async function forgetOrders(ctx: MutationCtx, projectId: Id<"projects">, isGone: (sectionId: string) => boolean = () => true): Promise<void> {
  for (const row of await rowsOf(ctx, projectId)) if (isGone(row.sectionId)) await ctx.db.delete("taskOrders", row._id);
}
