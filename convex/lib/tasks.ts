// Tasks (glossary): the only code that writes them. Every change is a kind of
// change for applyOrPropose, and each opens its Task through taskAccess.ts
// first, as whoever asks for it: when it is made, and again when a Parent says
// yes to it. A change that a Child may not make alone waits as a Proposal
// (askAs in taskRules.ts).
//
// What others read holds no word of a Task that its Owner alone sees: record
// leaves such a one out of the Activity, and only a Child asks for a change, who
// sees no Task that the Parents do not. No refusal here names a title.
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { levelFor, type Caller } from "./access";
import { recordChangeIn } from "./activity";
import { asObject, optionalId, parseId, parseVersion } from "./parse";
import { markDecided, type ProposalKind } from "./proposals";
import { detailsOf, openTask, requireViewer, roleOf, SHOWN_TO_OTHERS } from "./taskAccess";
import {
  askAs,
  isOwnersAlone,
  MAX_OPEN_TASKS,
  mayChooseWhoSees,
  maySeeTask,
  parseShownTo,
  parseTask,
  sortAtOf,
  type ShownTask,
  type SubtaskInput,
  type TaskFields,
  type TaskShownTo,
} from "./taskRules";

// The caller's part of each change. shownTo is absent in a change by someone who
// does not say who sees the Task.
export type AddTask = TaskFields & { shownTo: TaskShownTo };
export type ChangeTask = TaskFields & { taskId: string; version: number; shownTo?: TaskShownTo };
// With a subtaskId, the tick of that one.
export type TickTask = { taskId: string; subtaskId?: string; done: boolean };
export type DeleteTask = { taskId: string; version: number };

// --- In words, for the Parent who says yes or no. ----------------------------

const DAY_MS = 24 * 60 * 60_000;
const dayFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });

const MOST_WORDS = 300;
// Never through an emoji: Convex takes no text with half a sign in it.
const inShort = (text: string) => (text.length > MOST_WORDS ? `${text.slice(0, MOST_WORDS).replace(/[\uD800-\uDBFF]$/, "")}…` : text);

const dueWords = ({ dueDay, dueMinutes, timeZone }: Pick<TaskFields, "dueDay" | "dueMinutes" | "timeZone">): string => {
  if (dueDay === undefined) return "no due day";
  const day = `due ${dayFormat.format(new Date(dueDay * DAY_MS))}`;
  return dueMinutes === undefined ? day : `${day}, ${timeFormat.format(new Date(dueMinutes * 60_000))} (${timeZone})`;
};
const notesWords = (notes: string | undefined) => (notes === undefined ? "no notes" : `notes “${inShort(notes)}”`);
const subtasksWords = (subtasks: readonly { title: string }[]) => (subtasks.length === 0 ? "no subtasks" : `subtasks “${inShort(subtasks.map((s) => s.title).join(", "))}”`);
const shownToWords = (shownTo: string | undefined) => (shownTo === "everyone" ? "shown to everyone" : "shown to the Parents only");

// --- Writing one. ------------------------------------------------------------

// Whom a Task is given to: someone who can see it. Their Access is looked at
// when it is given to them, and not again with each later change.
async function assigneeOf(ctx: MutationCtx, raw: string | undefined, task: ShownTask, was?: Id<"members">): Promise<Doc<"members"> | undefined> {
  if (raw === undefined) return undefined;
  const id = ctx.db.normalizeId("members", raw);
  const member = id ? await ctx.db.get("members", id) : null;
  if (!member) throw new ConvexError("That Member is no longer in the Family");
  if (!maySeeTask({ kind: "member", memberId: member._id, role: member.role, level: "see" }, task)) {
    throw new ConvexError(`${member.name} could not see this Task. Show it to more people, or give it to someone else`);
  }
  if (member._id !== was && (await levelFor(ctx, { kind: "member", member }, "tasks")) === "off") {
    throw new ConvexError(`${member.name} does not use Tasks: their Access is Off. Give it to someone else`);
  }
  return member;
}

async function requireRoom(ctx: MutationCtx, owner: Doc<"members">): Promise<void> {
  const open = await ctx.db
    .query("tasks")
    .withIndex("by_owner_status_sort", (q) => q.eq("ownerId", owner._id).eq("status", "open"))
    .take(MAX_OPEN_TASKS);
  if (open.length >= MAX_OPEN_TASKS) throw new ConvexError(`${owner.name} has ${MAX_OPEN_TASKS} open Tasks, which is the most. Finish or delete some first`);
}

const dueFields = ({ dueDay, dueMinutes, timeZone }: TaskFields) => ({ dueDay, dueMinutes, timeZone });

// Keeps the notes and subtasks, and gives what the Task's row says of them. A
// subtask that was there keeps its tick, which someone may have set since.
async function putDetails(ctx: MutationCtx, taskId: Id<"tasks">, notes: string | undefined, typed: readonly SubtaskInput[]) {
  const before = await detailsOf(ctx, taskId);
  const left = new Map(before?.subtasks.map((s) => [s.id, s]));
  const subtasks = typed.map(({ id, title }) => {
    const was = id === undefined ? undefined : left.get(id);
    if (!was) return { id: Math.random().toString(36).slice(2, 12), title, done: false };
    left.delete(was.id);
    return { ...was, title };
  });
  if (notes === undefined && subtasks.length === 0) {
    if (before) await ctx.db.delete("taskDetails", before._id);
  } else if (before) await ctx.db.patch("taskDetails", before._id, { notes, subtasks });
  else await ctx.db.insert("taskDetails", { taskId, notes, subtasks });
  return { hasNotes: notes !== undefined, subtasksTotal: subtasks.length, subtasksDone: subtasks.filter((s) => s.done).length };
}

export async function insertTask(ctx: MutationCtx, owner: Doc<"members">, { shownTo, ...fields }: AddTask): Promise<Doc<"tasks">> {
  await requireRoom(ctx, owner);
  const assignee = await assigneeOf(ctx, fields.assigneeId, { ownerId: owner._id, ownerRole: owner.role, shownTo });
  const due = dueFields(fields);
  const taskId = await ctx.db.insert("tasks", {
    title: fields.title,
    ownerId: owner._id,
    assigneeId: assignee?._id,
    status: "open",
    ...due,
    shownTo,
    hasNotes: false,
    subtasksTotal: 0,
    subtasksDone: 0,
    sortAt: sortAtOf(due),
    version: 1,
  });
  await ctx.db.patch("tasks", taskId, await putDetails(ctx, taskId, fields.notes, fields.subtasks));
  return (await ctx.db.get("tasks", taskId))!;
}

// Whether there is any at all, for the made-up Family (seed.ts), and nobody else.
export const areThereTasks = async (ctx: MutationCtx): Promise<boolean> => (await ctx.db.query("tasks").first()) !== null;

async function deleteTask(ctx: MutationCtx, task: Doc<"tasks">): Promise<void> {
  // Most have none, and a Member who leaves may take thousands along: one change
  // may ask the database 4,096 times at most.
  const details = task.hasNotes || task.subtasksTotal > 0 ? await detailsOf(ctx, task._id) : null;
  if (details) await ctx.db.delete("taskDetails", details._id);
  await ctx.db.delete("tasks", task._id);
}

// A line in the Activity, which both Parents read, so there is none about a Task
// that its Owner alone sees.
async function record(ctx: MutationCtx, caller: Caller, task: ShownTask, subjectId: Id<"members"> | undefined, summary: string): Promise<void> {
  if (!isOwnersAlone(task)) await recordChangeIn(ctx, "tasks", "task.changed", caller, subjectId, summary);
}

async function recordGiven(ctx: MutationCtx, caller: Caller & { member: Doc<"members"> }, task: Doc<"tasks">, ownerRole: ShownTask["ownerRole"]): Promise<void> {
  if (task.assigneeId === undefined || task.assigneeId === caller.member._id) return;
  const assignee = await ctx.db.get("members", task.assigneeId);
  await record(ctx, caller, { ...task, ownerRole }, task.assigneeId, `gave ${assignee?.name ?? "someone"} the Task ${task.title}`);
}

// Declines what waits on a Task for those who no longer see it, or for all once
// it is gone: a yes could not be carried out any more, and would tell the Parent
// who gives it that the Task is there. `by` is whose change it was.
async function declineAsksOn(ctx: MutationCtx, task: Doc<"tasks">, now: ShownTask | "gone", by: Doc<"members">, deciding?: Id<"proposals">): Promise<void> {
  const waiting = await ctx.db
    .query("proposals")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .collect();
  for (const proposal of waiting) {
    if (proposal.area !== "tasks" || proposal._id === deciding) continue;
    const { taskId } = asObject(JSON.parse(proposal.args));
    if (typeof taskId !== "string" || ctx.db.normalizeId("tasks", taskId) !== task._id) continue;
    const role = proposal.proposerId && (await roleOf(ctx, proposal.proposerId));
    const seesIt = now !== "gone" && maySeeTask({ kind: proposal.proposerKind, memberId: proposal.proposerId, role, level: "see" }, now);
    if (!seesIt) await markDecided(ctx, proposal, false, by);
  }
}

// --- The kinds of change. -----------------------------------------------------

// The Member who asks. The door has refused everybody else by then.
function memberOf(caller: Caller): Caller & { member: Doc<"members"> } {
  if (caller.kind === "familyAgent") throw new Error("The Family Agent has no Tasks");
  return caller;
}

const add: ProposalKind<AddTask> = {
  area: "tasks",
  operation: async (args, caller, ctx) => askAs(await requireViewer(ctx, caller), { ask: "add", assigneeId: args.assigneeId }),
  parse: (raw) => {
    const o = asObject(raw);
    return { ...parseTask(o), shownTo: parseShownTo(o.shownTo) };
  },
  check: async (ctx, args, caller) => {
    const { member } = memberOf(caller);
    await requireRoom(ctx, member);
    await assigneeOf(ctx, args.assigneeId, { ownerId: member._id, ownerRole: member.role, shownTo: args.shownTo });
  },
  summarize: async (args, ctx, caller) => {
    const { member } = memberOf(caller);
    const assignee = await assigneeOf(ctx, args.assigneeId, { ownerId: member._id, ownerRole: member.role, shownTo: args.shownTo });
    const parts = [
      `for ${assignee?.name ?? "Anyone"}`,
      ...(args.dueDay === undefined ? [] : [dueWords(args)]),
      ...(args.notes === undefined ? [] : [notesWords(args.notes)]),
      ...(args.subtasks.length === 0 ? [] : [subtasksWords(args.subtasks)]),
      ...(args.shownTo === "everyone" ? [] : [shownToWords(args.shownTo)]),
    ];
    return `Add the Task ${args.title} (${parts.join(", ")})`;
  },
  apply: async (ctx, args, proposer) => {
    const caller = memberOf(proposer);
    await recordGiven(ctx, caller, await insertTask(ctx, caller.member, args), caller.member.role);
  },
};

// The Task as the caller saw it when they gave its version, and what it becomes.
async function openToChange(ctx: MutationCtx, args: ChangeTask, caller: Caller) {
  const { viewer, task, ownerRole } = await openTask(ctx, caller, args.taskId);
  if (task.version !== args.version) throw new ConvexError("This Task changed since; look at it again");
  const shownTo = args.shownTo ?? task.shownTo;
  if (shownTo !== task.shownTo && !mayChooseWhoSees(viewer, { ...task, ownerRole })) throw new ConvexError("Only the Owner says who sees this Task");
  const shown = { ownerId: task.ownerId, ownerRole, shownTo };
  return { task, shown, assignee: await assigneeOf(ctx, args.assigneeId, shown, task.assigneeId) };
}

const change: ProposalKind<ChangeTask> = {
  area: "tasks",
  operation: async (args, caller, ctx) => {
    const { viewer, task } = await openTask(ctx, caller, args.taskId);
    return askAs(viewer, { ask: "change", ownerId: task.ownerId, assigneeId: task.assigneeId, newAssigneeId: args.assigneeId });
  },
  parse: (raw) => {
    const o = asObject(raw);
    const shownTo = o.shownTo === undefined || o.shownTo === null ? undefined : parseShownTo(o.shownTo);
    return { ...parseTask(o), taskId: parseId(o.taskId, "taskId"), version: parseVersion(o.version), ...(shownTo && { shownTo }) };
  },
  check: async (ctx, args, caller) => void (await openToChange(ctx, args, caller)),
  // It says each thing that changes, because the Parent reads nothing else.
  summarize: async (args, ctx, caller) => {
    const { task, shown, assignee } = await openToChange(ctx, args, caller);
    const details = await detailsOf(ctx, task._id);
    const before = details?.subtasks ?? [];
    const parts = [
      ...(args.title === task.title ? [] : [`title ${args.title}`]),
      ...(assignee?._id === task.assigneeId ? [] : [`for ${assignee?.name ?? "Anyone"}`]),
      ...(sortAtOf(args) === sortAtOf({ ...task, doneAt: undefined }) && args.dueMinutes === task.dueMinutes && args.timeZone === task.timeZone ? [] : [dueWords(args)]),
      ...(args.notes === details?.notes ? [] : [notesWords(args.notes)]),
      ...(args.subtasks.length === before.length && args.subtasks.every((s, i) => s.id === before[i].id && s.title === before[i].title) ? [] : [subtasksWords(args.subtasks)]),
      ...(shown.shownTo === task.shownTo ? [] : [shownToWords(shown.shownTo)]),
    ];
    return `Change the Task ${task.title}: ${parts.join(", ") || "nothing new"}`;
  },
  apply: async (ctx, args, proposer, deciding) => {
    const caller = memberOf(proposer);
    const { task, shown, assignee } = await openToChange(ctx, args, caller);
    const due = dueFields(args);
    await ctx.db.patch("tasks", task._id, {
      title: args.title,
      assigneeId: assignee?._id,
      ...due,
      shownTo: shown.shownTo,
      ...(await putDetails(ctx, task._id, args.notes, args.subtasks)),
      sortAt: sortAtOf({ ...due, doneAt: task.doneAt }),
      version: task.version + 1,
    });
    if (shown.shownTo !== task.shownTo) await declineAsksOn(ctx, task, shown, caller.member, deciding);
    if (assignee?._id !== task.assigneeId) await recordGiven(ctx, caller, (await ctx.db.get("tasks", task._id))!, shown.ownerRole);
  },
};

// On or off as asked, whatever it is now: of two people who tick at once, and of
// a tap that arrives twice, the second changes nothing. It leaves the version as
// it is, because an open form says nothing about ticks.
const tick: ProposalKind<TickTask> = {
  area: "tasks",
  operation: async (args, caller, ctx) => {
    const { viewer, task } = await openTask(ctx, caller, args.taskId);
    return askAs(viewer, { ask: "tick", ownerId: task.ownerId, assigneeId: task.assigneeId });
  },
  parse: (raw) => {
    const o = asObject(raw);
    const subtaskId = optionalId(o.subtaskId, "subtaskId");
    if (typeof o.done !== "boolean") throw new ConvexError("done is yes or no");
    return { taskId: parseId(o.taskId, "taskId"), ...(subtaskId && { subtaskId }), done: o.done };
  },
  check: async (ctx, args, caller) => void (await openSubtask(ctx, args, caller)),
  summarize: async (args, ctx, caller) => {
    const { task, subtask } = await openSubtask(ctx, args, caller);
    if (subtask) return `${args.done ? "Tick" : "Untick"} “${subtask.title}” in the Task ${task.title}`;
    return args.done ? `Finish the Task ${task.title}` : `Open the Task ${task.title} again`;
  },
  apply: async (ctx, args, proposer) => {
    const { task, details, subtask } = await openSubtask(ctx, args, proposer);
    if (details && subtask) {
      if (subtask.done === args.done) return;
      const subtasks = details.subtasks.map((s) => (s.id === subtask.id ? { ...s, done: args.done } : s));
      await ctx.db.patch("taskDetails", details._id, { subtasks });
      await ctx.db.patch("tasks", task._id, { subtasksDone: subtasks.filter((s) => s.done).length });
      return;
    }
    if ((task.status === "done") === args.done) return;
    const done = args.done ? { doneAt: Date.now(), doneById: memberOf(proposer).member._id } : { doneAt: undefined, doneById: undefined };
    await ctx.db.patch("tasks", task._id, { status: args.done ? "done" : "open", ...done, sortAt: sortAtOf({ ...task, ...done }) });
  },
};

async function openSubtask(ctx: MutationCtx, args: TickTask, caller: Caller) {
  const { task } = await openTask(ctx, caller, args.taskId);
  if (args.subtaskId === undefined) return { task };
  const details = await detailsOf(ctx, task._id);
  const subtask = details?.subtasks.find((s) => s.id === args.subtaskId);
  if (!details || !subtask) throw new ConvexError("That subtask is gone");
  return { task, details, subtask };
}

async function openToDelete(ctx: MutationCtx, args: DeleteTask, caller: Caller) {
  const opened = await openTask(ctx, caller, args.taskId);
  if (opened.task.version !== args.version) throw new ConvexError("This Task changed since; look at it again");
  return opened;
}

const remove: ProposalKind<DeleteTask> = {
  area: "tasks",
  operation: async (args, caller, ctx) => {
    const { viewer, task } = await openTask(ctx, caller, args.taskId);
    return askAs(viewer, { ask: "delete", ownerId: task.ownerId, assigneeId: task.assigneeId });
  },
  parse: (raw) => {
    const o = asObject(raw);
    return { taskId: parseId(o.taskId, "taskId"), version: parseVersion(o.version) };
  },
  check: async (ctx, args, caller) => void (await openToDelete(ctx, args, caller)),
  summarize: async (args, ctx, caller) => `Delete the Task ${(await openToDelete(ctx, args, caller)).task.title}`,
  apply: async (ctx, args, proposer, deciding) => {
    const { task, ownerRole } = await openToDelete(ctx, args, proposer);
    await deleteTask(ctx, task);
    await declineAsksOn(ctx, task, "gone", memberOf(proposer).member, deciding);
    await record(ctx, proposer, { ...task, ownerRole }, task.assigneeId, `deleted the Task ${task.title}`);
  },
};

export const TASK_KINDS = {
  "task.add": add,
  "task.change": change,
  "task.tick": tick,
  "task.delete": remove,
} satisfies Record<string, ProposalKind<any>>;

// Private Tasks deleted at once: well below what one function may read, with
// the longest notes and subtasks on each.
export const PRIVATE_TASKS_AT_ONCE = 200;

// A Member leaves: their Private Tasks go with them, and what they shared
// becomes the Tasks of the Parent who removes them. What was given to them is
// Anyone's. Nothing here says that there were Private ones.
export async function releaseTasksOf(ctx: MutationCtx, member: Doc<"members">, parent: Doc<"members">): Promise<void> {
  for (const to of SHOWN_TO_OTHERS) {
    const shared = await ctx.db
      .query("tasks")
      .withIndex("by_owner_shown_status_sort", (q) => q.eq("ownerId", member._id).eq("shownTo", to))
      .collect();
    for (const task of shared) await ctx.db.patch("tasks", task._id, { ownerId: parent._id, version: task.version + 1 });
  }
  const given = await ctx.db
    .query("tasks")
    .withIndex("by_assignee_status_sort", (q) => q.eq("assigneeId", member._id))
    .collect();
  // Their own that are left here are Private, and go.
  for (const task of given) if (task.ownerId !== member._id) await ctx.db.patch("tasks", task._id, { assigneeId: undefined, version: task.version + 1 });
  await forgetSomeTasks(ctx, member._id);
}

// Deletes what a Member who leaves still owns, some at a time: one function
// cannot read the notes of thousands. Nobody sees the rest from the moment that
// the Member is gone (maySeeTask).
export async function forgetSomeTasks(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_owner_status_sort", (q) => q.eq("ownerId", memberId))
    .take(PRIVATE_TASKS_AT_ONCE);
  for (const task of tasks) await deleteTask(ctx, task);
  if (tasks.length === PRIVATE_TASKS_AT_ONCE) await ctx.scheduler.runAfter(0, internal.members.forgetTasks, { memberId });
}
