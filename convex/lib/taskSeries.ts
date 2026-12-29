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

// A Task that repeats is added in the change that ticks the one before it, so that tick
// and its beginning are the same moment. This tells the series of which nothing is written
// down: its repeat ended before these rows were there, or its done ones went to another
// Project one by one. Nobody ticks a Task and adds one with the same words that fast, but a
// phone that had no connection sends both at once: so only those with a day count, as each
// one that repeats has. One twice in a template is seen there, and one that is missing is not.
const SAME_MOMENT_MS = 1000;
type Timed = { _id: Id<"tasks">; _creationTime: number; title: string; dueDay?: number; doneAt?: number };
export function addedAtATick(all: readonly Timed[]): Id<"tasks">[][] {
  const tasks = all.filter(({ dueDay }) => dueDay !== undefined);
  // A Project can hold thousands, so none is compared with every other.
  const keyOf = (title: string, at: number) => `${Math.floor(at / SAME_MOMENT_MS)} ${title}`;
  const ticked = new Map(tasks.flatMap((task) => (task.doneAt === undefined ? [] : [[keyOf(task.title, task.doneAt), { ...task, doneAt: task.doneAt }]])));
  const seriesAt = new Map<Id<"tasks">, Id<"tasks">[]>();
  for (const { _id, _creationTime, title } of [...tasks].sort((a, b) => a._creationTime - b._creationTime)) {
    const before = [-1, 0, 1].map((step) => ticked.get(keyOf(title, _creationTime + step * SAME_MOMENT_MS))).find((one) => one && one._id !== _id && Math.abs(_creationTime - one.doneAt) < SAME_MOMENT_MS);
    if (!before) continue;
    const series = seriesAt.get(before._id) ?? [before._id];
    series.push(_id);
    for (const id of [before._id, _id]) seriesAt.set(id, series);
  }
  return [...new Set(seriesAt.values())];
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
