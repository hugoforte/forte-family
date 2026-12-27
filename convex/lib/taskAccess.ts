// The only way for anyone to a Task (ADR-0014). In Tasks, Access to the Area is
// half the question: every function here also asks whether this Member may see
// this Task. lib/tasks.ts writes them, and opens each through here first.
// taskAccess.test.ts fails when any other file names one of the tables.
//
// One answer for no: a Task that the caller may not see, that is gone or that
// never was gives the same refusal. A list is read from the Tasks that the
// caller may see and from no others, so nothing about it can tell of the rest:
// not its length, its order, its "more", nor when it is read again.
import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { allMembers } from "../members";
import { levelFor, requireAccess, type Caller } from "./access";
import { decideTask, mayChooseWhoSees, maySeeTask, TASK_SHOWN_TO, type Viewer } from "./taskRules";

// The tables of Tasks. A new one is added here, or its test fails.
export const TASK_TABLES = ["tasks", "taskDetails"] as const;

export const NO_SUCH_TASK = "There is no such Task, or you may not open it";

// What one read of a list gives at most, and the done ones that it ends with.
export const MAX_SHOWN_TASKS = 2000;
export const RECENTLY_DONE = 20;

// The caller, with their Access to Tasks. No Agent has any: what one reads leaves
// the Family for good.
async function viewerOf(ctx: QueryCtx, caller: Caller): Promise<Viewer & { member: Doc<"members"> }> {
  if (caller.kind !== "member") throw new ConvexError("No Agent has Access to Tasks yet");
  const { member } = caller;
  return { kind: caller.kind, memberId: member._id, role: member.role, level: await levelFor(ctx, caller, "tasks"), member };
}

export async function requireViewer(ctx: QueryCtx, caller: Caller): Promise<Viewer & { member: Doc<"members"> }> {
  const viewer = await viewerOf(ctx, caller);
  await requireAccess(ctx, caller, "tasks", "read");
  return viewer;
}

// Whether the caller has Tasks at all, for the app to show the way to them. No,
// and no more, while their Access is Off.
export const hasTasks = async (ctx: QueryCtx, asking: Caller): Promise<boolean> => (await viewerOf(ctx, asking)).level !== "off";

export const roleOf = async (ctx: QueryCtx, memberId: Doc<"tasks">["ownerId"]) => (await ctx.db.get("members", memberId))?.role;

// A Task that the caller may see, with its Owner's role. Every function that
// takes a Task's id begins here.
export async function openTask(ctx: QueryCtx, asking: Caller, taskId: string) {
  const viewer = await requireViewer(ctx, asking);
  const id = ctx.db.normalizeId("tasks", taskId);
  const task = id ? await ctx.db.get("tasks", id) : null;
  const ownerRole = task ? await roleOf(ctx, task.ownerId) : undefined;
  if (!task || !maySeeTask(viewer, { ...task, ownerRole })) throw new ConvexError(NO_SUCH_TASK);
  return { viewer, task, ownerRole };
}

export const detailsOf = async (ctx: QueryCtx, taskId: Doc<"tasks">["_id"]) =>
  await ctx.db
    .query("taskDetails")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .unique();

// --- The lists. --------------------------------------------------------------

type Status = "open" | "done";

// The rows of one index, in the order of a list: the open ones soonest first,
// the done ones newest first.
const orderOf = (status: Status) => (status === "open" ? "asc" : "desc");
const givenTo = (ctx: QueryCtx, assigneeId: Doc<"members">["_id"], status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_assignee_status_sort", (q) => q.eq("assigneeId", assigneeId).eq("status", status))
    .order(orderOf(status));
const ownedBy = (ctx: QueryCtx, ownerId: Doc<"members">["_id"], status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_owner_status_sort", (q) => q.eq("ownerId", ownerId).eq("status", status))
    .order(orderOf(status));
const ownedAndGiven = (ctx: QueryCtx, ownerId: Doc<"members">["_id"], assigneeId: Doc<"members">["_id"] | undefined, status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_owner_assignee_status_sort", (q) => q.eq("ownerId", ownerId).eq("assigneeId", assigneeId).eq("status", status))
    .order(orderOf(status));
const ownedGivenAndShown = (ctx: QueryCtx, ownerId: Doc<"members">["_id"], assigneeId: Doc<"members">["_id"], to: string | undefined, status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_owner_assignee_shown_status_sort", (q) => q.eq("ownerId", ownerId).eq("assigneeId", assigneeId).eq("shownTo", to).eq("status", status))
    .order(orderOf(status));
const ownedAndShown = (ctx: QueryCtx, ownerId: Doc<"members">["_id"], to: string, status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_owner_shown_status_sort", (q) => q.eq("ownerId", ownerId).eq("shownTo", to).eq("status", status))
    .order(orderOf(status));
const shownTo = (ctx: QueryCtx, to: string, status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_shown_status_sort", (q) => q.eq("shownTo", to).eq("status", status))
    .order(orderOf(status));

async function firstOf(rows: AsyncIterable<Doc<"tasks">>, limit: number, keep: (task: Doc<"tasks">) => boolean): Promise<Doc<"tasks">[]> {
  const kept: Doc<"tasks">[] = [];
  for await (const task of rows) {
    if (keep(task)) kept.push(task);
    if (kept.length === limit) break;
  }
  return kept;
}

// What an Owner's Tasks say in shownTo that this code does not know, or undefined
// where it is absent: rows of a later version that was taken back. Reads one Task
// for each word there is, known or not, and not one for each Task.
async function unknownWordsOf(ctx: QueryCtx, ownerId: Doc<"members">["_id"]): Promise<(string | undefined)[]> {
  const words: (string | undefined)[] = [];
  const query = () => ctx.db.query("tasks");
  let task = await query()
    .withIndex("by_owner_shown_status_sort", (q) => q.eq("ownerId", ownerId))
    .first();
  while (task) {
    const word = task.shownTo;
    if (!TASK_SHOWN_TO.some((known) => known === word)) words.push(word);
    task = await query()
      .withIndex("by_owner_shown_status_sort", (q) => q.eq("ownerId", ownerId).gt("shownTo", word))
      .first();
  }
  return words;
}

// The first Tasks of a list. Each part of it reads only Tasks that the viewer
// may see: those given to them, their own, a Child's for a Parent, and those
// shown to them. maySeeTask is asked of each all the same. Each part has an index
// for what is in it, so that it reads no more than it gives: a done Task stays
// for good, and every tick makes the open pages read their lists again.
async function firstTasks(ctx: QueryCtx, viewer: Viewer & { member: Doc<"members"> }, members: Doc<"members">[], whose: Whose, status: Status, limit: number) {
  const { member } = viewer;
  const roles = new Map(members.map((m) => [m._id, m.role]));
  const maySee = (task: Doc<"tasks">) => maySeeTask(viewer, { ...task, ownerRole: roles.get(task.ownerId) });
  const lists = [];
  if (whose === "mine") {
    lists.push(firstOf(givenTo(ctx, member._id, status), limit, maySee));
    lists.push(firstOf(ownedAndGiven(ctx, member._id, undefined, status), limit, maySee));
  } else if (member.role === "parent") {
    for (const to of ["everyone", "parents"]) lists.push(firstOf(shownTo(ctx, to, status), limit, maySee));
    for (const child of members.filter((m) => m.role === "child")) lists.push(firstOf(ownedAndShown(ctx, child._id, "owner", status), limit, maySee));
  } else {
    lists.push(firstOf(shownTo(ctx, "everyone", status), limit, maySee));
    // The viewer's own that not everyone sees are on their own list, but for
    // those that they gave to a Parent. Nobody else can be given one.
    for (const parent of members.filter((m) => m.role === "parent")) {
      for (const to of ["owner", "parents"]) lists.push(firstOf(ownedGivenAndShown(ctx, member._id, parent._id, to, status), limit, maySee));
    }
  }
  if (whose === "everyone") {
    // One that its Owner alone sees and that is given to someone else is on no
    // other part of a list.
    const others = members.filter((m) => m._id !== member._id);
    for (const to of await unknownWordsOf(ctx, member._id)) {
      for (const other of others) lists.push(firstOf(ownedGivenAndShown(ctx, member._id, other._id, to, status), limit, maySee));
    }
  }
  const sign = status === "open" ? 1 : -1;
  return (await Promise.all(lists))
    .flat()
    .sort((a, b) => sign * (a.sortAt - b.sortAt || a._creationTime - b._creationTime))
    .slice(0, limit);
}

export const WHOSE = ["mine", "everyone"] as const;
export type Whose = (typeof WHOSE)[number];

// What a list and the Task's own page show of a Task.
function rowOf(viewer: Viewer, members: Doc<"members">[], task: Doc<"tasks">) {
  const named = (id: Doc<"members">["_id"] | undefined) => members.filter((m) => m._id === id).map(({ _id, name }) => ({ _id, name }))[0];
  return {
    _id: task._id,
    // The order among those that are due alike.
    createdAt: task._creationTime,
    title: task.title,
    owner: named(task.ownerId),
    assignee: named(task.assigneeId),
    dueDay: task.dueDay,
    dueMinutes: task.dueMinutes,
    timeZone: task.timeZone,
    shownTo: task.shownTo,
    hasNotes: task.hasNotes,
    subtasksTotal: task.subtasksTotal,
    subtasksDone: task.subtasksDone,
    isDone: task.status === "done",
    doneAt: task.doneAt,
    doneBy: named(task.doneById)?.name,
    tick: decideTask(viewer, { ask: "tick", ...task }),
  };
}

// "mine": what is given to the caller, and their own that is given to Anyone.
// "everyone": each Task that they may see, but for those of their own list that
// are Private. The open ones, soonest due first, up to the limit, whether there
// are more, and the newest done ones.
export async function listTasks(ctx: QueryCtx, asking: Caller, args: { whose: string; limit: number }) {
  const viewer = await requireViewer(ctx, asking);
  const whose = WHOSE.find((w) => w === args.whose);
  if (!whose) throw new ConvexError("A list of Tasks is mine or everyone's");
  const { limit } = args;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SHOWN_TASKS) throw new ConvexError(`A list gives from 1 to ${MAX_SHOWN_TASKS} Tasks`);
  const members = await allMembers(ctx);
  const open = await firstTasks(ctx, viewer, members, whose, "open", limit + 1);
  const done = await firstTasks(ctx, viewer, members, whose, "done", RECENTLY_DONE);
  return {
    tasks: open.slice(0, limit).map((task) => rowOf(viewer, members, task)),
    more: open.length > limit,
    done: done.map((task) => rowOf(viewer, members, task)),
    // What the caller may do with a new one of their own.
    add: decideTask(viewer, { ask: "add" }),
  };
}

// One Task with all that it holds, and what the caller may do with it: "allow",
// "propose" for what waits for a Parent's yes, or "refuse".
export async function readTask(ctx: QueryCtx, asking: Caller, taskId: string) {
  const { viewer, task, ownerRole } = await openTask(ctx, asking, taskId);
  const details = await detailsOf(ctx, task._id);
  return {
    ...rowOf(viewer, await allMembers(ctx), task),
    version: task.version,
    ownerRole,
    notes: details?.notes,
    subtasks: details?.subtasks ?? [],
    change: decideTask(viewer, { ask: "change", ownerId: task.ownerId, assigneeId: task.assigneeId, newAssigneeId: task.assigneeId }),
    remove: decideTask(viewer, { ask: "delete", ...task }),
    mayChooseWhoSees: mayChooseWhoSees(viewer, { ...task, ownerRole }),
  };
}

// --- A Member who leaves. -----------------------------------------------------

// A Task that others see stays for them when its Owner leaves, and each other
// one goes with its Owner.
export const SHOWN_TO_OTHERS = ["parents", "everyone"] as const;
const goesWithItsOwner = (task: { shownTo?: string }): boolean => !SHOWN_TO_OTHERS.some((to) => to === task.shownTo);

// How many Private Tasks go when a Child is removed, for the Parent who is about
// to do it. Of anybody else there is no number: a Parent's Private Tasks are
// nobody's to count, nor whether there are any.
export async function tasksThatGo(ctx: QueryCtx, asking: Caller, memberId: string): Promise<{ privateTasks: number | null }> {
  const viewer = await requireViewer(ctx, asking);
  if (viewer.role !== "parent") throw new ConvexError("Only a Parent can do this");
  const id = ctx.db.normalizeId("members", memberId);
  if (!id || (await roleOf(ctx, id)) !== "child") return { privateTasks: null };
  let privateTasks = 0;
  for (const status of ["open", "done"] as const) {
    for await (const task of ownedBy(ctx, id, status)) if (goesWithItsOwner(task)) privateTasks++;
  }
  return { privateTasks };
}
