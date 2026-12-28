// A list of Tasks that a Parent brings in, a part at a time, and takes back when it
// was wrong. Each part that came in is written down in the same mutation as its
// Tasks, so one that is sent twice, or whose answer got lost, adds nothing the second
// time. What a Parent can take back is what is in that row, and nobody did anything
// with since.
//
// Only the one who brought a list in knows of it. The row holds no word of a Task.
// This file and lib/tasks.ts import each other: a tick is written down here.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { Caller } from "./access";
import { changeSummary, recordChangeIn } from "./activity";
import { asObject, parseId } from "./parse";
import { openProject, openWhereItGoes, requireParentViewer, untouchedOf } from "./taskAccess";
import { KEPT_IMPORTS, markOf, parseLines } from "./taskRules";
import { deleteUntouched, insertLines, KEYS_AT_ONCE } from "./tasks";

const rowsOf = (ctx: QueryCtx, ownerId: Id<"members">) =>
  ctx.db
    .query("taskImports")
    .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
    .order("desc");

// Of those that are not kept any more, the keys alone.
const isPast = async (ctx: QueryCtx, ownerId: Id<"members">, key: string): Promise<boolean> =>
  (await ctx.db
    .query("taskImportKeys")
    .withIndex("by_owner_key", (q) => q.eq("ownerId", ownerId).eq("key", key))
    .first()) !== null;

const tasksWords = (count: number) => (count === 1 ? "1 Task" : `${count} Tasks`);

// What the preview needs: the words that are there already, and how many fit.
export async function whereItGoes(ctx: QueryCtx, asking: Caller, projectId: string | undefined) {
  const { member } = await requireParentViewer(ctx, asking);
  const project = projectId === undefined ? undefined : (await openProject(ctx, asking, projectId)).project;
  return await openWhereItGoes(ctx, member, project);
}

// Brings in the next part, and says how many lines of the list are read by now, how
// many Tasks came of them, and whether there is no room for the next line.
export async function bringIn(ctx: MutationCtx, asking: Caller, raw: unknown): Promise<{ read: number; came: number; isFull: boolean }> {
  const { member } = await requireParentViewer(ctx, asking);
  const lines = parseLines(raw);
  const rows = await rowsOf(ctx, member._id).collect();
  const row = rows.find(({ key }) => key === lines.key);
  if (row?.takenBack !== undefined) throw new ConvexError("You took this list back meanwhile, so no more of it comes in");
  // What an earlier call read of it already. Without its row, or with an older one from
  // a Backup, the rest would be kept as the whole list.
  const skip = (row?.read ?? 0) - lines.from;
  if (skip < 0 || (!row && (await isPast(ctx, member._id, lines.key)))) throw new ConvexError("What came in of this list so far is not known any more. Stop here and bring in the rest anew");
  if (row && skip >= lines.titles.length) return { read: row.read, came: row.came, isFull: false };

  const { taskIds, isFull, isSeen, projectId, ...found } = await insertLines(ctx, member, { ...lines, titles: lines.titles.slice(skip) });
  const read = lines.from + skip + found.read;
  const came = (row?.came ?? 0) + taskIds.length;
  // One line for the whole list, which counts on with each part.
  const activityId =
    row?.activityId ?? (isSeen && taskIds.length > 0 ? await recordChangeIn(ctx, "tasks", "task.imported", asking, undefined, tasksWords(came)) : undefined);
  // A list of which nothing came yet is written down too: a line whose Task is done by
  // the time that its part is sent again would come in. Those are kept apart, so that
  // they push out none that can be taken back.
  if (!row || (row.came === 0 && came > 0)) {
    const alike = rows.filter((other) => (other.came > 0) === (came > 0));
    for (const old of alike.slice(KEPT_IMPORTS - 1)) {
      await ctx.db.insert("taskImportKeys", { ownerId: member._id, key: old.key });
      await ctx.db.delete("taskImports", old._id);
    }
  }
  if (row) {
    if (row.activityId && taskIds.length > 0) await changeSummary(ctx, row.activityId, tasksWords(came));
    await ctx.db.patch("taskImports", row._id, { read, came, taskIds: [...row.taskIds, ...taskIds], activityId });
  } else {
    const { key, total } = lines;
    await ctx.db.insert("taskImports", { ownerId: member._id, key, total, read, came, taskIds, projectId, activityId });
  }
  return { read, came, isFull };
}

// The caller's own of which something came, the newest first.
export async function listImports(ctx: QueryCtx, asking: Caller) {
  const { member } = await requireParentViewer(ctx, asking);
  const rows = (await rowsOf(ctx, member._id).collect()).filter(({ came }) => came > 0);
  return rows.map(({ _id, _creationTime, key, total, read, came, takenBack, projectId }) => ({ _id, key, at: _creationTime, total, read, came, takenBack, projectId }));
}

async function openImport(ctx: QueryCtx, asking: Caller, importId: string): Promise<Doc<"taskImports">> {
  const { member } = await requireParentViewer(ctx, asking);
  const id = ctx.db.normalizeId("taskImports", importId);
  const row = id && (await ctx.db.get("taskImports", id));
  if (!row || row.ownerId !== member._id) throw new ConvexError("There is no such list, or it is not yours");
  return row;
}

// What goes when it is taken back now, how many and which ones (markOf), and how
// many stay.
export async function whatGoes(ctx: QueryCtx, asking: Caller, importId: string): Promise<{ goes: number; which: string; stays: number }> {
  const { untouched, others } = await untouchedOf(ctx, await openImport(ctx, asking, importId));
  return { goes: untouched.length, which: markOf(untouched.map(({ _id }) => _id)), stays: others };
}

// All at once, and only as the caller was told: when others go meanwhile, or another
// number stays, they look again.
export async function takeBack(ctx: MutationCtx, asking: Caller, raw: unknown): Promise<{ gone: number; stays: number }> {
  const o = asObject(raw);
  const row = await openImport(ctx, asking, parseId(o.importId, "importId"));
  const { untouched, others } = await untouchedOf(ctx, row);
  if (o.which !== markOf(untouched.map(({ _id }) => _id)) || o.stays !== others) throw new ConvexError("Some of these Tasks changed since; look at them again");
  const { isSeen } = await deleteUntouched(ctx, untouched);
  const gone = untouched.length;
  await ctx.db.patch("taskImports", row._id, { takenBack: (row.takenBack ?? 0) + gone });
  if (isSeen) await recordChangeIn(ctx, "tasks", "task.changed", asking, undefined, `took back ${tasksWords(gone)} from a list`);
  return { gone, stays: others };
}

// The Task was done and is open again, or somebody gave it another place on the
// board, so somebody wants it: it stays when its list is taken back.
export async function noteWanted(ctx: MutationCtx, { _id, ownerId }: Doc<"tasks">): Promise<void> {
  const row = (await rowsOf(ctx, ownerId).collect()).find(({ taskIds }) => taskIds.includes(_id));
  if (row && !row.openedAgain?.includes(_id)) await ctx.db.patch("taskImports", row._id, { openedAgain: [...(row.openedAgain ?? []), _id] });
}

// Of a Member who leaves. Their Tasks go another way (releaseTasksOf in tasks.ts).
export async function forgetImportsOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  for (const { _id } of await rowsOf(ctx, memberId).collect()) await ctx.db.delete("taskImports", _id);
}

// Some of the keys of a Member who is gone, and whether there may be more.
export async function forgetSomeImportKeys(ctx: MutationCtx, memberId: Id<"members">): Promise<boolean> {
  const some = await ctx.db
    .query("taskImportKeys")
    .withIndex("by_owner_key", (q) => q.eq("ownerId", memberId))
    .take(KEYS_AT_ONCE);
  for (const { _id } of some) await ctx.db.delete("taskImportKeys", _id);
  return some.length === KEYS_AT_ONCE;
}
