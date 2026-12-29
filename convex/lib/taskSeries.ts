// Which done Tasks of a Project were one that repeated. While it repeats, its rule
// says so (taskRepeats). Once that ends, or goes on in another Project, nothing on
// the done ones tells it any more, so it is written down here, for a template that is
// made of the Project afterwards: it keeps such a Task once. This is the only file
// that reaches these rows.
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

const rowsOf = async (ctx: QueryCtx, projectId: Id<"projects">) =>
  await ctx.db
    .query("taskSeries")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .collect();

export const seriesOf = async (ctx: QueryCtx, projectId: Id<"projects">): Promise<Id<"tasks">[][]> => (await rowsOf(ctx, projectId)).map(({ taskIds }) => taskIds);

// These belong together. One that ended before, went on and ended again is still one.
export async function noteSeries(ctx: MutationCtx, projectId: Id<"projects">, taskIds: readonly Id<"tasks">[]): Promise<void> {
  if (taskIds.length < 2) return;
  const row = (await rowsOf(ctx, projectId)).find((row) => row.taskIds.some((id) => taskIds.includes(id)));
  if (row) await ctx.db.patch("taskSeries", row._id, { taskIds: [...new Set([...row.taskIds, ...taskIds])] });
  else await ctx.db.insert("taskSeries", { projectId, taskIds: [...taskIds] });
}

export async function forgetSeries(ctx: MutationCtx, projectId: Id<"projects">): Promise<void> {
  for (const { _id } of await rowsOf(ctx, projectId)) await ctx.db.delete("taskSeries", _id);
}

type One = { _id: Id<"tasks"> };
// Of the done ones, newest first, those that stand for themselves: of each series the
// newest, and none where an open one says it already.
export function onceEach<T extends One>(open: readonly One[], done: readonly T[], series: readonly (readonly Id<"tasks">[])[]): T[] {
  const together = new Map<Id<"tasks">, Set<Id<"tasks">>>();
  for (const ids of series) {
    // Two that have one in common are one.
    const all = new Set(ids.flatMap((id) => [id, ...(together.get(id) ?? [])]));
    for (const id of all) together.set(id, all);
  }
  const said = new Set(open.map(({ _id }) => together.get(_id)));
  return done.filter(({ _id }) => {
    const its = together.get(_id);
    if (!its) return true;
    if (said.has(its)) return false;
    said.add(its);
    return true;
  });
}
