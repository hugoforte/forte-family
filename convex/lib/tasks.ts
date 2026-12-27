// Tasks (glossary): the only code that writes them. Every change is a kind of
// change for applyOrPropose, and each opens its Task through taskAccess.ts
// first, as whoever asks for it: when it is made, and again when a Parent says
// yes to it. A change that a Child may not make alone waits as a Proposal
// (askAs in taskRules.ts).
//
// What others read holds no word of a Task that its Owner alone sees: record
// leaves such a one out of the Activity, and only a Child asks for a change, who
// sees no Task that the Parents do not. No refusal here names a title.
//
// Whoever has a Task can see it: its Owner, and the Member it is given to. No
// change here leaves one of them without it.
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { allMembers } from "../members";
import { levelFor, type Caller } from "./access";
import { recordChangeIn } from "./activity";
import { asObject, optionalId, parseId, parseVersion } from "./parse";
import { markDecided, type ProposalKind } from "./proposals";
import { detailsOf, openProject, openTask, requireViewer, roleOf, SHOWN_TO_OTHERS } from "./taskAccess";
import {
  askAs,
  isOwnersAlone,
  MAX_IN_PROJECT,
  MAX_OPEN_IN_PROJECT,
  MAX_OPEN_TASKS,
  mayChooseWhoSees,
  maySeeTask,
  parseShownTo,
  parseTask,
  sameAudience,
  sortAtOf,
  type ShownTask,
  type SubtaskInput,
  type TaskFields,
  type TaskShownTo,
} from "./taskRules";

// The caller's part of each change. shownTo is absent in a change by someone who
// does not say who sees the Task. For a Task that goes into a Project it is
// whom the caller read that the Project is shown to, so that nobody shows a Task
// to more people than they were told.
export type AddTask = TaskFields & { shownTo: TaskShownTo; projectId?: string; sectionId?: string };
// Without a projectId the Task stays where it is; null takes it out of its
// Project.
export type ChangeTask = TaskFields & { taskId: string; version: number; shownTo?: TaskShownTo; projectId?: string | null; sectionId?: string };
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
export const shownToWords = (shownTo: string | undefined) => (shownTo === "everyone" ? "shown to everyone" : "shown to the Parents only");
const placeWords = (project: Doc<"projects"> | undefined, sectionId: string | undefined) => {
  if (!project) return "in no Project";
  const section = project.sections.find((s) => s.id === sectionId);
  return `in the Project ${project.name}${section ? `, under ${section.name}` : ""}`;
};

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

// Room for one more open Task that is in no Project. Only the Owner is told that
// there is none, or a Parent about a Child, who sees each of them anyway.
async function requireRoom(ctx: MutationCtx, owner: Doc<"members">): Promise<void> {
  const open = await ctx.db
    .query("tasks")
    .withIndex("by_owner_project_status_sort", (q) => q.eq("ownerId", owner._id).eq("projectId", undefined).eq("status", "open"))
    .take(MAX_OPEN_TASKS);
  if (open.length >= MAX_OPEN_TASKS) throw new ConvexError(`${owner.name} has ${MAX_OPEN_TASKS} open Tasks, which is the most. Finish or delete some first`);
}

// --- In a Project. -----------------------------------------------------------

const SHOWN_CHANGED = "Who sees that Project changed since; look at it again";

function requireSection(project: Doc<"projects">, sectionId: string | undefined): void {
  if (sectionId !== undefined && !project.sections.some((s) => s.id === sectionId)) throw new ConvexError("That section is gone; pick another");
}

// The Project that a Task goes into.
async function openToFill(ctx: MutationCtx, caller: Caller, place: { projectId: string; sectionId?: string; shownTo?: string }, status: string) {
  const { project, shown } = await openProject(ctx, caller, place.projectId);
  if (place.shownTo !== project.shownTo) throw new ConvexError(SHOWN_CHANGED);
  if (project.status === "finished") throw new ConvexError("This Project is finished. Open it again first");
  requireSection(project, place.sectionId);
  if (status === "open" && project.openCount >= MAX_OPEN_IN_PROJECT) {
    throw new ConvexError(`This Project has ${MAX_OPEN_IN_PROJECT} open Tasks, which is the most. Finish or delete some first`);
  }
  if (project.openCount + project.doneCount >= MAX_IN_PROJECT) throw new ConvexError(`This Project has ${MAX_IN_PROJECT} Tasks, which is the most. Start another one`);
  return { project, shown };
}

// Where a Task is counted.
type Counted = { projectId?: Id<"projects">; status: string };

// Keeps the counts of the Projects right when a Task comes (no `was`), goes (no
// `now`), moves or is ticked. Whatever changes one of these calls it in the same
// mutation.
async function recount(ctx: MutationCtx, was: Counted | undefined, now: Counted | undefined): Promise<void> {
  for (const [task, one] of [[was, -1], [now, 1]] as const) {
    const project = task?.projectId && (await ctx.db.get("projects", task.projectId));
    if (!project) continue;
    await ctx.db.patch("projects", project._id, task.status === "open" ? { openCount: project.openCount + one } : { doneCount: project.doneCount + one });
  }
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

// Where a new Task goes, who sees it there, and whom it is given to.
async function openToAdd(ctx: MutationCtx, args: AddTask, owner: Doc<"members">) {
  const { projectId, sectionId, shownTo } = args;
  const filled = projectId === undefined ? undefined : await openToFill(ctx, { kind: "member", member: owner }, { projectId, sectionId, shownTo }, "open");
  if (!filled) await requireRoom(ctx, owner);
  const shown: ShownTask = filled?.shown ?? { ownerId: owner._id, ownerRole: owner.role, shownTo };
  return { project: filled?.project, shown, assignee: await assigneeOf(ctx, args.assigneeId, shown) };
}

export async function insertTask(ctx: MutationCtx, owner: Doc<"members">, args: AddTask) {
  const { project, shown, assignee } = await openToAdd(ctx, args, owner);
  const { shownTo, projectId: _, sectionId, ...fields } = args;
  const due = dueFields(fields);
  const taskId = await ctx.db.insert("tasks", {
    title: fields.title,
    ownerId: owner._id,
    ...(project ? { projectId: project._id, sectionId } : { shownTo }),
    assigneeId: assignee?._id,
    status: "open",
    ...due,
    hasNotes: false,
    subtasksTotal: 0,
    subtasksDone: 0,
    sortAt: sortAtOf(due),
    version: 1,
  });
  await ctx.db.patch("tasks", taskId, await putDetails(ctx, taskId, fields.notes, fields.subtasks));
  const task = (await ctx.db.get("tasks", taskId))!;
  await recount(ctx, undefined, task);
  return { task, shown };
}

// Whether there is any at all, for the made-up Family (seed.ts), and nobody else.
export const areThereTasks = async (ctx: MutationCtx): Promise<boolean> => (await ctx.db.query("tasks").first()) !== null;

async function deleteTask(ctx: MutationCtx, task: Doc<"tasks">): Promise<void> {
  // Most have none, and one change may ask the database 4,096 times at most.
  const details = task.hasNotes || task.subtasksTotal > 0 ? await detailsOf(ctx, task._id) : null;
  if (details) await ctx.db.delete("taskDetails", details._id);
  await ctx.db.delete("tasks", task._id);
  await recount(ctx, task, undefined);
}

// A line in the Activity, which both Parents read, so there is none about a Task
// that its Owner alone sees.
async function record(ctx: MutationCtx, caller: Caller, task: ShownTask, subjectId: Id<"members"> | undefined, summary: string): Promise<void> {
  if (!isOwnersAlone(task)) await recordChangeIn(ctx, "tasks", "task.changed", caller, subjectId, summary);
}

async function recordGiven(ctx: MutationCtx, caller: Caller & { member: Doc<"members"> }, task: Doc<"tasks">, shown: ShownTask): Promise<void> {
  if (task.assigneeId === undefined || task.assigneeId === caller.member._id) return;
  const assignee = await ctx.db.get("members", task.assigneeId);
  await record(ctx, caller, shown, task.assigneeId, `gave ${assignee?.name ?? "someone"} the Task ${task.title}`);
}

// Declines what waits on a Task, or on a Project and each Task in it, for those
// who no longer see it, or for all once it is gone: a yes could not be carried
// out any more, and would tell the Parent who gives it that the Task is there.
// `by` is whose change it was. The rows are read as they are now, so a Task that
// is deleted or moved is named itself. On one that just `left` the Project,
// nobody's stays: it was asked of a Task in there.
export async function declineAsksOn(ctx: MutationCtx, about: { taskId: Id<"tasks"> } | { projectId: Id<"projects">; left?: ReadonlySet<string> }, now: ShownTask | "gone", by: Doc<"members">, deciding?: Id<"proposals">): Promise<void> {
  const isAbout = async (args: Record<string, unknown>): Promise<boolean> => {
    const taskId = typeof args.taskId === "string" ? ctx.db.normalizeId("tasks", args.taskId) : null;
    if ("taskId" in about) return taskId === about.taskId;
    if (typeof args.projectId === "string" && ctx.db.normalizeId("projects", args.projectId) === about.projectId) return true;
    return taskId !== null && (await ctx.db.get("tasks", taskId))?.projectId === about.projectId;
  };
  const waiting = await ctx.db
    .query("proposals")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .collect();
  for (const proposal of waiting) {
    if (proposal.area !== "tasks" || proposal._id === deciding) continue;
    const args = asObject(JSON.parse(proposal.args));
    const hasLeft = "left" in about && about.left?.has(String(args.taskId));
    if (!hasLeft && !(await isAbout(args))) continue;
    const role = proposal.proposerId && (await roleOf(ctx, proposal.proposerId));
    const seesIt = !hasLeft && now !== "gone" && maySeeTask({ kind: proposal.proposerKind, memberId: proposal.proposerId, role, level: "see" }, now);
    if (!seesIt) await markDecided(ctx, proposal, false, by);
  }
}

// --- The kinds of change. -----------------------------------------------------

// The Member who asks. The door has refused everybody else by then.
export function memberOf(caller: Caller): Caller & { member: Doc<"members"> } {
  if (caller.kind === "familyAgent") throw new Error("The Family Agent has no Tasks");
  return caller;
}

// A section says nothing without its Project.
function parsePlace(o: Record<string, unknown>): { projectId?: string; sectionId?: string } {
  const projectId = optionalId(o.projectId, "projectId");
  const sectionId = projectId && optionalId(o.sectionId, "sectionId");
  return { ...(projectId && { projectId }), ...(sectionId && { sectionId }) };
}

const add: ProposalKind<AddTask> = {
  area: "tasks",
  operation: async (args, caller, ctx) => askAs(await requireViewer(ctx, caller), { ask: "add", assigneeId: args.assigneeId }),
  parse: (raw) => {
    const o = asObject(raw);
    return { ...parseTask(o), shownTo: parseShownTo(o.shownTo), ...parsePlace(o) };
  },
  check: async (ctx, args, caller) => void (await openToAdd(ctx, args, memberOf(caller).member)),
  summarize: async (args, ctx, caller) => {
    const { project, assignee } = await openToAdd(ctx, args, memberOf(caller).member);
    const parts = [
      `for ${assignee?.name ?? "Anyone"}`,
      ...(project ? [placeWords(project, args.sectionId)] : []),
      ...(args.dueDay === undefined ? [] : [dueWords(args)]),
      ...(args.notes === undefined ? [] : [notesWords(args.notes)]),
      ...(args.subtasks.length === 0 ? [] : [subtasksWords(args.subtasks)]),
      ...(args.shownTo === "everyone" ? [] : [shownToWords(args.shownTo)]),
    ];
    return `Add the Task ${args.title} (${parts.join(", ")})`;
  },
  apply: async (ctx, args, proposer) => {
    const caller = memberOf(proposer);
    const { task, shown } = await insertTask(ctx, caller.member, args);
    await recordGiven(ctx, caller, task, shown);
  },
};

const NOT_YOURS_TO_SHOW = "Only the Owner says who sees this Task";

type Opened = Awaited<ReturnType<typeof openTask>>;
// What a Task becomes: where it is, and who sees it there.
type Place = { project?: Doc<"projects">; sectionId?: string; shown: ShownTask };

// Out of a Project, or in none before and after. Whoever says who sees the Task
// takes it out, because from then on it has a word of its own for that.
async function placeOutside(ctx: MutationCtx, args: ChangeTask, { viewer, task, project, ownerRole }: Opened): Promise<Place> {
  const mayShow = mayChooseWhoSees(viewer, { ownerId: task.ownerId, ownerRole });
  if (project && args.shownTo === undefined) throw new ConvexError("Say who sees this Task outside the Project");
  const shownTo = args.shownTo ?? task.shownTo;
  if (shownTo !== task.shownTo && !mayShow) throw new ConvexError(NOT_YOURS_TO_SHOW);
  if (project && task.status === "open") await requireRoom(ctx, (await ctx.db.get("members", task.ownerId))!);
  return { shown: { ownerId: task.ownerId, ownerRole, shownTo } };
}

// In a Project: the one that it is in, or another. Anyone who may change the Task
// may move it to where the same people see it.
async function placeInside(ctx: MutationCtx, args: ChangeTask, caller: Caller, { viewer, task, shown: was, ownerRole }: Opened, projectId: string): Promise<Place> {
  const { project, shown } = await openProject(ctx, caller, projectId);
  if (project._id === task.projectId) {
    if (args.shownTo !== undefined && args.shownTo !== project.shownTo) throw new ConvexError(SHOWN_CHANGED);
    const sectionId = args.projectId === undefined ? task.sectionId : args.sectionId;
    requireSection(project, sectionId);
    return { project, sectionId, shown };
  }
  await openToFill(ctx, caller, { projectId, sectionId: args.sectionId, shownTo: args.shownTo }, task.status);
  const members = await allMembers(ctx);
  if (!sameAudience(members, was, shown) && !mayChooseWhoSees(viewer, { ownerId: task.ownerId, ownerRole })) throw new ConvexError(NOT_YOURS_TO_SHOW);
  const owner = members.find((m) => m._id === task.ownerId);
  if (owner && !maySeeTask({ kind: "member", memberId: owner._id, role: owner.role, level: "see" }, shown)) {
    throw new ConvexError(`${owner.name} added this Task and could not see it in that Project`);
  }
  return { project, sectionId: args.sectionId, shown };
}

// The Task as the caller saw it when they gave its version, and what it becomes.
async function openToChange(ctx: MutationCtx, args: ChangeTask, caller: Caller) {
  const opened = await openTask(ctx, caller, args.taskId);
  const { task } = opened;
  if (task.version !== args.version) throw new ConvexError("This Task changed since; look at it again");
  const projectId = args.projectId === undefined ? task.projectId : args.projectId;
  const place = projectId ? await placeInside(ctx, args, caller, opened, projectId) : await placeOutside(ctx, args, opened);
  return { ...opened, place, assignee: await assigneeOf(ctx, args.assigneeId, place.shown, task.assigneeId) };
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
    const place = o.projectId === null ? { projectId: null } : parsePlace(o);
    return { ...parseTask(o), taskId: parseId(o.taskId, "taskId"), version: parseVersion(o.version), ...(shownTo && { shownTo }), ...place };
  },
  check: async (ctx, args, caller) => void (await openToChange(ctx, args, caller)),
  // It says each thing that changes, because the Parent reads nothing else.
  summarize: async (args, ctx, caller) => {
    const { task, shown: was, place, assignee } = await openToChange(ctx, args, caller);
    const { project, sectionId, shown } = place;
    const details = await detailsOf(ctx, task._id);
    const before = details?.subtasks ?? [];
    const parts = [
      ...(args.title === task.title ? [] : [`title ${args.title}`]),
      ...(assignee?._id === task.assigneeId ? [] : [`for ${assignee?.name ?? "Anyone"}`]),
      ...(sortAtOf(args) === sortAtOf({ ...task, doneAt: undefined }) && args.dueMinutes === task.dueMinutes && args.timeZone === task.timeZone ? [] : [dueWords(args)]),
      ...(args.notes === details?.notes ? [] : [notesWords(args.notes)]),
      ...(args.subtasks.length === before.length && args.subtasks.every((s, i) => s.id === before[i].id && s.title === before[i].title) ? [] : [subtasksWords(args.subtasks)]),
      ...(project?._id === task.projectId && sectionId === task.sectionId ? [] : [placeWords(project, sectionId)]),
      ...(shown.shownTo === was.shownTo ? [] : [shownToWords(shown.shownTo)]),
    ];
    return `Change the Task ${task.title}: ${parts.join(", ") || "nothing new"}`;
  },
  apply: async (ctx, args, proposer, deciding) => {
    const caller = memberOf(proposer);
    const { task, shown: was, place, assignee } = await openToChange(ctx, args, caller);
    const { project, sectionId, shown } = place;
    const due = dueFields(args);
    await ctx.db.patch("tasks", task._id, {
      title: args.title,
      assigneeId: assignee?._id,
      ...due,
      projectId: project?._id,
      sectionId,
      shownTo: project ? undefined : shown.shownTo,
      ...(await putDetails(ctx, task._id, args.notes, args.subtasks)),
      sortAt: sortAtOf({ ...due, doneAt: task.doneAt }),
      version: task.version + 1,
    });
    const now = (await ctx.db.get("tasks", task._id))!;
    if (project?._id !== task.projectId) await recount(ctx, task, now);
    if (project?._id !== task.projectId || shown.shownTo !== was.shownTo) await declineAsksOn(ctx, { taskId: task._id }, shown, caller.member, deciding);
    if (assignee?._id !== task.assigneeId) await recordGiven(ctx, caller, now, shown);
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
    const status = args.done ? "done" : "open";
    await ctx.db.patch("tasks", task._id, { status, ...done, sortAt: sortAtOf({ ...task, ...done }) });
    await recount(ctx, task, { projectId: task.projectId, status });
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
    const { task, shown } = await openToDelete(ctx, args, proposer);
    await deleteTask(ctx, task);
    await declineAsksOn(ctx, { taskId: task._id }, "gone", memberOf(proposer).member, deciding);
    await record(ctx, proposer, shown, task.assigneeId, `deleted the Task ${task.title}`);
  },
};

export const TASK_KINDS = {
  "task.add": add,
  "task.change": change,
  "task.tick": tick,
  "task.delete": remove,
} satisfies Record<string, ProposalKind<any>>;

// Deletes some of what is left of a Member or a Project that is gone, and says
// whether there may be more: one function cannot read the notes of thousands.
// This many, with the longest notes and subtasks on each, are half of the 16 MB
// that one may read.
export const TASKS_AT_ONCE = 100;
export async function deleteSome(ctx: MutationCtx, tasks: { take: (n: number) => Promise<Doc<"tasks">[]> }): Promise<boolean> {
  const some = await tasks.take(TASKS_AT_ONCE);
  for (const task of some) await deleteTask(ctx, task);
  return some.length === TASKS_AT_ONCE;
}

// Who leaves, also once they are gone from the Family.
export type Leaver = Pick<Doc<"members">, "_id" | "role">;
// How many Tasks one run changes for that before the rest waits for another: as
// many as a change of one Project can. It ends with the Project at hand, so it
// may change twice as many. A Project counts for some, for what it takes to read.
export const RELEASED_AT_ONCE = MAX_IN_PROJECT;
export const PROJECT_AS_TASKS = 10;

// A Member leaves: their Private Tasks go with them, and what they shared
// becomes the Tasks of the Parent who removes them, as what they added to a
// Project does. What was given to them is Anyone's. Nothing here says that there
// were Private ones. Their Projects are settled before this (releaseProjectsOf
// in projects.ts): what is left of one that went is deleted there. Gives back
// what is left of the room: with none there may be more to do, in another run.
export async function releaseTasksOf(ctx: MutationCtx, member: Leaver, parent: Doc<"members">, room = RELEASED_AT_ONCE): Promise<number> {
  const some = async (tasks: { take: (n: number) => Promise<Doc<"tasks">[]> }, what: Partial<Doc<"tasks">>) => {
    if (room <= 0) return;
    const found = await tasks.take(room);
    for (const task of found) await ctx.db.patch("tasks", task._id, { ...what, version: task.version + 1 });
    room -= found.length;
  };
  const toParent = { ownerId: parent._id };
  const owned = () => ctx.db.query("tasks");
  for (const to of SHOWN_TO_OTHERS) {
    await some(
      owned().withIndex("by_owner_project_shown_status_sort", (q) => q.eq("ownerId", member._id).eq("projectId", undefined).eq("shownTo", to)),
      toParent,
    );
  }
  // From one Project to the next, so that nothing is read of what is in one that
  // is gone, but its first Task. Its sweep is asked for again, because a Backup
  // from the middle of one brings back Tasks and no sweep.
  const nextIn = async (after: Id<"projects"> | undefined) =>
    (
      await owned()
        .withIndex("by_owner_project_shown_status_sort", (q) => q.eq("ownerId", member._id).gt("projectId", after))
        .first()
    )?.projectId;
  for (let projectId = await nextIn(undefined); projectId && room > 0; projectId = await nextIn(projectId)) {
    room -= PROJECT_AS_TASKS;
    if (await ctx.db.get("projects", projectId)) {
      await some(
        owned().withIndex("by_owner_project_shown_status_sort", (q) => q.eq("ownerId", member._id).eq("projectId", projectId)),
        toParent,
      );
    } else await ctx.scheduler.runAfter(0, internal.projects.sweep, { projectId });
  }
  // Their own that are left here are Private, and go. They are for nobody too, so
  // that none of them is found here again.
  await some(
    owned().withIndex("by_assignee_status_sort", (q) => q.eq("assigneeId", member._id)),
    { assigneeId: undefined },
  );
  if (room > 0) await forgetSomeTasks(ctx, member._id);
  return room;
}

// Deletes what a Member who leaves still owns in no Project, some at a time.
// Nobody sees the rest from the moment that the Member is gone (maySeeTask).
export async function forgetSomeTasks(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const tasks = ctx.db.query("tasks").withIndex("by_owner_project_shown_status_sort", (q) => q.eq("ownerId", memberId).eq("projectId", undefined));
  if (await deleteSome(ctx, tasks)) await ctx.scheduler.runAfter(0, internal.members.forgetTasks, { memberId });
}
