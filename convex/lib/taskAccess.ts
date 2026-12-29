// The only way for anyone to a Task or a Project (ADR-0014). In Tasks, Access to
// the Area is half the question: every function here also asks whether this
// Member may see this Task. lib/tasks.ts, lib/projects.ts and
// lib/projectTemplates.ts write them, and open each through here first.
// taskAccess.test.ts fails when any other file names one of the tables, but for those
// that hold no word of a Task: the settings of a Member's Reminders, the lists
// that came in, the order in a section, which done ones were one that repeated, which
// became a Chore, and which came of a Meeting, each in a file of its own
// (lib/taskReminders.ts, lib/taskImports.ts, lib/taskOrders.ts, lib/taskSeries.ts,
// lib/taskChores.ts, lib/meetingTasks.ts).
//
// A Task in a Project is seen by whoever sees the Project, and says nothing of
// its own about it.
//
// One answer for no: a Task or a Project that the caller may not see, that is
// gone or that never was gives the same refusal. A list is read from what the
// caller may see and from nothing else, so nothing about it can tell of the rest:
// not its length, its order, its "more", nor when it is read again.
import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { allMembers } from "../members";
import { levelFor, requireAccess, type Caller } from "./access";
import type { Decision } from "./accessRules";
import { namesMember } from "./namesInWords";
import { atMinutes, dayOf, isTimeZone, minutesOfDay } from "./repeat";
import { isChoreNow } from "./taskChores";
import { ordersOf } from "./taskOrders";
import { ruleOf } from "./taskRepeats";
import { addedAtATick, onceEach, seriesOf } from "./taskSeries";
import {
  decideProject,
  decideTask,
  dueIn,
  inPlace,
  markOfWords,
  MAX_FINISHED_SHOWN,
  MAX_IN_PROJECT,
  MAX_IN_TEMPLATE,
  MAX_OPEN_IN_PROJECT,
  MAX_OPEN_TASKS,
  mayChangeTemplate,
  mayChooseWhoSees,
  maySaveAsTemplate,
  maySeeTask,
  parseTimeZone,
  TASK_SHOWN_TO,
  whoSees,
  whyNoChore,
  type ShownTask,
  type Viewer,
} from "./taskRules";

// The tables of Tasks. A new one is added here, or its test fails.
export const TASK_TABLES = ["tasks", "taskDetails", "taskRepeats", "taskReminders", "taskTaken", "taskImports", "taskImportKeys", "taskOrders", "taskSeries", "taskChores", "meetingTasks", "tasksOfParents", "projects", "projectTemplates", "projectTemplateTasks", "projectTemplateUses"] as const;

export const NO_SUCH_TASK = "There is no such Task, or you may not open it";
export const NO_SUCH_PROJECT = "There is no such Project, or you may not open it";
export const NO_SUCH_TEMPLATE = "There is no such template, or you may not open it";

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

export async function requireParentViewer(ctx: QueryCtx, caller: Caller): Promise<Viewer & { member: Doc<"members"> }> {
  const viewer = await requireViewer(ctx, caller);
  if (viewer.role !== "parent") throw new ConvexError("Only a Parent can do this");
  return viewer;
}

// Whether the caller has Tasks at all, for the app to show the way to them. No,
// and no more, while their Access is Off.
export const hasTasks = async (ctx: QueryCtx, asking: Caller): Promise<boolean> => (await viewerOf(ctx, asking)).level !== "off";

export const roleOf = async (ctx: QueryCtx, memberId: Doc<"tasks">["ownerId"]) => (await ctx.db.get("members", memberId))?.role;

// A Project that the caller may see, with whom it is shown to. Every function
// that takes a Project's id begins here.
export async function openProject(ctx: QueryCtx, asking: Caller, projectId: string) {
  const viewer = await requireViewer(ctx, asking);
  const id = ctx.db.normalizeId("projects", projectId);
  const project = id ? await ctx.db.get("projects", id) : null;
  const shown = project && { ownerId: project.ownerId, ownerRole: await roleOf(ctx, project.ownerId), shownTo: project.shownTo };
  if (!project || !shown || !maySeeTask(viewer, shown)) throw new ConvexError(NO_SUCH_PROJECT);
  return { viewer, project, shown };
}

// A Task that the caller may see, with its Project, if it is in one, whom it is
// shown to, and its Owner's role. Every function that takes a Task's id begins
// here.
export async function openTask(ctx: QueryCtx, asking: Caller, taskId: string) {
  const viewer = await requireViewer(ctx, asking);
  const id = ctx.db.normalizeId("tasks", taskId);
  const found = id && (await findTask(ctx, viewer, id));
  if (!found) throw new ConvexError(NO_SUCH_TASK);
  return { viewer, ...found };
}

// The same, and null for one that they may not see or that is gone.
async function findTask(ctx: QueryCtx, viewer: Viewer, id: Doc<"tasks">["_id"]) {
  const task = await ctx.db.get("tasks", id);
  if (!task) return null;
  const project = task.projectId && (await ctx.db.get("projects", task.projectId));
  // Seen by nobody: what is left of a Project that was deleted.
  if (project === null) return null;
  const ownerRole = await roleOf(ctx, task.ownerId);
  const shown: ShownTask = project
    ? { ownerId: project.ownerId, ownerRole: await roleOf(ctx, project.ownerId), shownTo: project.shownTo }
    : { ownerId: task.ownerId, ownerRole, shownTo: task.shownTo };
  return maySeeTask(viewer, shown) ? { task, project, shown, ownerRole } : null;
}

// --- What everyone sees. --------------------------------------------------------

// Sees what a Child sees who has nothing to do with a Task.
const ANYBODY: Viewer = { kind: "member", memberId: "anybody", role: "child", level: "see" };

// A Task that every Member with Access may see, for the Family Meeting, which shows each
// of them the same (ADR-0021), and null for any other one. Whether the caller has Tasks at
// all is asked there (mayAddTasks). Without the name of who added it.
export type TaskForEveryone = Pick<Doc<"tasks">, "_id" | "title" | "assigneeId" | "dueDay" | "dueMinutes" | "timeZone"> & { who?: string; stands: "open" | "done" | "chore" };
export const taskForEveryone = async (ctx: QueryCtx, id: Doc<"tasks">["_id"]): Promise<TaskForEveryone | null> => await taskFor(ctx, ANYBODY, id);

// The same for the Parents' Meeting: one that every Parent sees.
const ANY_PARENT: Viewer = { ...ANYBODY, role: "parent" };
export const taskForParents = async (ctx: QueryCtx, id: Doc<"tasks">["_id"]): Promise<TaskForEveryone | null> => await taskFor(ctx, ANY_PARENT, id);

async function taskFor(ctx: QueryCtx, viewer: Viewer, id: Doc<"tasks">["_id"]): Promise<TaskForEveryone | null> {
  const found = await findTask(ctx, viewer, id);
  if (!found) return null;
  const { _id, title, assigneeId, dueDay, dueMinutes, timeZone, status } = found.task;
  const who = assigneeId && (await ctx.db.get("members", assigneeId))?.name;
  // Of somebody who left. Until it is Anyone's (releaseTasksOf in tasks.ts) nobody is told.
  if (assigneeId && who === undefined) return null;
  const stands = status !== "done" ? "open" : (await isChoreNow(ctx, found.task)) ? "chore" : "done";
  return { _id, title, assigneeId, dueDay, dueMinutes, timeZone, ...(who && { who }), stands };
}

// Whether there is one, whoever sees it. For what a Meeting keeps of it, and in no answer.
export const isTaskThere = async (ctx: QueryCtx, id: Doc<"tasks">["_id"]): Promise<boolean> => (await ctx.db.get("tasks", id)) !== null;

// What Access says to a Task that the caller adds, and null while their Access is Off.
export async function mayAddTasks(ctx: QueryCtx, asking: Caller): Promise<Decision | null> {
  const viewer = await viewerOf(ctx, asking);
  return viewer.level === "off" ? null : decideTask(viewer, { ask: "add" });
}

// --- One that repeats. --------------------------------------------------------

// The row with the rule of a Task, which only the open one of those that repeat
// has.
export const repeatOf = async (ctx: QueryCtx, taskId: Doc<"tasks">["_id"]) =>
  await ctx.db
    .query("taskRepeats")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .unique();
// The one in which this Task was the last to be done, so that the open one there
// came of its tick.
export const repeatAfter = async (ctx: QueryCtx, taskId: Doc<"tasks">["_id"]) =>
  await ctx.db
    .query("taskRepeats")
    .withIndex("by_last_done", (q) => q.eq("lastDoneId", taskId))
    .unique();

// The Task that came of this one's tick and is still there, for whoever may see
// it: someone may have shown it to fewer people since.
async function nextOf(ctx: QueryCtx, viewer: Viewer, task: Doc<"tasks">) {
  // Without a day it does not repeat.
  const repeat = task.dueDay === undefined ? null : await repeatAfter(ctx, task._id);
  const found = repeat && (await findTask(ctx, viewer, repeat.taskId));
  if (!found) return undefined;
  const { _id, dueDay, dueMinutes, timeZone } = found.task;
  return { _id, dueDay, dueMinutes, timeZone };
}

// What the page says after a tick: when the next one is due, or, once the tick is
// taken back, that the next one is still there.
export async function readNext(ctx: QueryCtx, asking: Caller, taskId: string) {
  const { viewer, task } = await openTask(ctx, asking, taskId);
  return await nextOf(ctx, viewer, task);
}

export const detailsOf = async (ctx: QueryCtx, taskId: Doc<"tasks">["_id"]) =>
  await ctx.db
    .query("taskDetails")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .unique();

// --- The lists. --------------------------------------------------------------

type Status = "open" | "done";
type Asking = Viewer & { member: Doc<"members"> };

// The rows of one index, in the order of a list: the open ones soonest first,
// the done ones newest first.
type Order = "asc" | "desc";
const orderOf = (status: Status): Order => (status === "open" ? "asc" : "desc");
const givenTo = (ctx: QueryCtx, assigneeId: Doc<"members">["_id"], status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_assignee_status_sort", (q) => q.eq("assigneeId", assigneeId).eq("status", status))
    .order(orderOf(status));
// An Owner's that are in no Project: those given to a Member, or for Anyone, those
// shown so, and those that are both.
const looseFor = (ctx: QueryCtx, ownerId: Doc<"members">["_id"], assigneeId: Doc<"members">["_id"] | undefined, status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_owner_project_assignee_status_sort", (q) => q.eq("ownerId", ownerId).eq("projectId", undefined).eq("assigneeId", assigneeId).eq("status", status))
    .order(orderOf(status));
const looseAndShown = (ctx: QueryCtx, ownerId: Doc<"members">["_id"], to: string, status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_owner_project_shown_status_sort", (q) => q.eq("ownerId", ownerId).eq("projectId", undefined).eq("shownTo", to).eq("status", status))
    .order(orderOf(status));
const looseForAndShown = (ctx: QueryCtx, ownerId: Doc<"members">["_id"], assigneeId: Doc<"members">["_id"], to: string | undefined, status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_owner_project_assignee_shown_status_sort", (q) =>
      q.eq("ownerId", ownerId).eq("projectId", undefined).eq("assigneeId", assigneeId).eq("shownTo", to).eq("status", status),
    )
    .order(orderOf(status));
const inProject = (ctx: QueryCtx, projectId: Doc<"projects">["_id"], status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_project_status_sort", (q) => q.eq("projectId", projectId).eq("status", status))
    .order(orderOf(status));
const inProjectFor = (ctx: QueryCtx, projectId: Doc<"projects">["_id"], assigneeId: Doc<"members">["_id"] | undefined, status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_project_assignee_status_sort", (q) => q.eq("projectId", projectId).eq("assigneeId", assigneeId).eq("status", status))
    .order(orderOf(status));
// Whoever's they are. One in a Project has no shownTo.
const shownTo = (ctx: QueryCtx, to: string, status: Status) =>
  ctx.db
    .query("tasks")
    .withIndex("by_shown_status_sort", (q) => q.eq("shownTo", to).eq("status", status))
    .order(orderOf(status));

// A part of a list: rows of one index, and which of them are on the list.
type Part = { rows: AsyncIterable<Doc<"tasks">>; keep: (task: Doc<"tasks">) => boolean | Promise<boolean> };

// The first rows of all the parts together. It reads each part only as far as
// the list goes, because every open Project is a part of its own.
async function firstOf(parts: Part[], order: Order, limit: number): Promise<Doc<"tasks">[]> {
  const heads = await Promise.all(
    parts.map(async ({ rows, keep }) => {
      const iterator = rows[Symbol.asyncIterator]();
      const next = async () => {
        for (;;) {
          const { done, value } = await iterator.next();
          if (done) return undefined;
          if (await keep(value as Doc<"tasks">)) return value as Doc<"tasks">;
        }
      };
      return { next, task: await next(), stop: async () => await iterator.return?.() };
    }),
  );
  const sign = order === "asc" ? 1 : -1;
  const isBefore = (a: Doc<"tasks">, b: Doc<"tasks">) => sign * (a.sortAt - b.sortAt || a._creationTime - b._creationTime) < 0;
  const first: Doc<"tasks">[] = [];
  while (first.length < limit) {
    let soonest: (typeof heads)[number] | undefined;
    for (const head of heads) if (head.task && (!soonest?.task || isBefore(head.task, soonest.task))) soonest = head;
    if (!soonest?.task) break;
    first.push(soonest.task);
    soonest.task = await soonest.next();
  }
  await Promise.all(heads.map(async ({ stop }) => await stop()));
  return first;
}

const isKnown = (word: string | undefined): boolean => TASK_SHOWN_TO.some((known) => known === word);

// What an Owner's Tasks in no Project say in shownTo that this code does not
// know, or undefined where it is absent: rows of a later version that was taken
// back. Reads one Task for each word there is, known or not, and not one for each
// Task.
async function unknownWordsOf(ctx: QueryCtx, ownerId: Doc<"members">["_id"]): Promise<(string | undefined)[]> {
  const words: (string | undefined)[] = [];
  const query = () => ctx.db.query("tasks");
  let task = await query()
    .withIndex("by_owner_project_shown_status_sort", (q) => q.eq("ownerId", ownerId).eq("projectId", undefined))
    .first();
  while (task) {
    const word = task.shownTo;
    if (!isKnown(word)) words.push(word);
    task = await query()
      .withIndex("by_owner_project_shown_status_sort", (q) => q.eq("ownerId", ownerId).eq("projectId", undefined).gt("shownTo", word))
      .first();
  }
  return words;
}

// The words that show something to the viewer, whoever's it is.
const shownToThem = (viewer: Asking) => (viewer.member.role === "parent" ? ["everyone", "parents"] : ["everyone"]);

// The Projects that the viewer may see, each once: those shown to them, their
// own and, for a Parent, a Child's. The newest finished ones, up to the limit, or
// all the open ones: each Owner has at most MAX_OPEN_PROJECTS.
async function projectsOf(ctx: QueryCtx, viewer: Asking, members: Doc<"members">[], status: "open" | "finished", limit = Infinity): Promise<Doc<"projects">[]> {
  const { member } = viewer;
  const roles = new Map(members.map((m) => [m._id, m.role]));
  // One that the viewer may not see counts for nothing: a Child's can say in
  // shownTo what this code does not know.
  const seenOf = async (rows: AsyncIterable<Doc<"projects">>) => {
    const first: Doc<"projects">[] = [];
    for await (const project of rows) {
      if (maySeeTask(viewer, { ...project, ownerRole: roles.get(project.ownerId) })) first.push(project);
      if (first.length >= limit) break;
    }
    return first;
  };
  const owners = [member, ...(member.role === "parent" ? members.filter((m) => m.role === "child") : [])];
  const found = await Promise.all([
    ...shownToThem(viewer).map((to) =>
      seenOf(
        ctx.db
          .query("projects")
          .withIndex("by_shown_status_finished", (q) => q.eq("shownTo", to).eq("status", status))
          .order("desc"),
      ),
    ),
    ...owners.map(({ _id }) =>
      seenOf(
        ctx.db
          .query("projects")
          .withIndex("by_owner_status_finished", (q) => q.eq("ownerId", _id).eq("status", status))
          .order("desc"),
      ),
    ),
  ]);
  return [...new Map(found.flat().map((project) => [project._id, project])).values()];
}

// A Project that a Task says it is in, for the viewer: undefined when it is gone
// or not theirs to see. Each is read once, and those that the list has already
// found not again.
function projectReader(ctx: QueryCtx, viewer: Asking, members: Doc<"members">[], found: Doc<"projects">[]) {
  const roles = new Map(members.map((m) => [m._id, m.role]));
  const read = new Map<Doc<"projects">["_id"], Doc<"projects"> | undefined>(found.map((project) => [project._id, project]));
  return async (projectId: Doc<"projects">["_id"]): Promise<Doc<"projects"> | undefined> => {
    if (!read.has(projectId)) {
      const project = await ctx.db.get("projects", projectId);
      read.set(projectId, project && maySeeTask(viewer, { ...project, ownerRole: roles.get(project.ownerId) }) ? project : undefined);
    }
    return read.get(projectId);
  };
}

// Whether one that is given to the viewer, or their own for Anyone, is on their
// own list. An open one in a finished Project is on no list, only on the
// Project's page.
function onTheirList(viewer: Asking, members: Doc<"members">[], projectOfTask: ReturnType<typeof projectReader>, status: Status) {
  const roles = new Map(members.map((m) => [m._id, m.role]));
  return async (task: Doc<"tasks">): Promise<boolean> => {
    if (task.projectId === undefined) return maySeeTask(viewer, { ...task, ownerRole: roles.get(task.ownerId) });
    const project = await projectOfTask(task.projectId);
    return project !== undefined && (status === "done" || project.status === "open");
  };
}

// The first Tasks of the viewer's own list: what is given to them, and their own
// for Anyone that is in no Project.
async function firstOfMine(ctx: QueryCtx, viewer: Asking, members: Doc<"members">[], projectOfTask: ReturnType<typeof projectReader>, status: Status, limit: number) {
  const { member } = viewer;
  const keep = onTheirList(viewer, members, projectOfTask, status);
  return await firstOf([{ rows: givenTo(ctx, member._id, status), keep }, { rows: looseFor(ctx, member._id, undefined, status), keep }], orderOf(status), limit);
}

// The first of the Tasks that the viewer may see, but for their own Private ones
// that are on their own list. Each part has an index for what is in it, so that
// it reads no more than it gives: a done Task stays for good, and every tick
// makes the open pages read their lists again.
async function firstOfEveryones(ctx: QueryCtx, viewer: Asking, members: Doc<"members">[], projects: Doc<"projects">[], status: Status, limit: number) {
  const { member } = viewer;
  const roles = new Map(members.map((m) => [m._id, m.role]));
  const maySee = (task: Doc<"tasks">) => task.projectId === undefined && maySeeTask(viewer, { ...task, ownerRole: roles.get(task.ownerId) });
  const parts: Part[] = shownToThem(viewer).map((to) => ({ rows: shownTo(ctx, to, status), keep: maySee }));
  if (member.role === "parent") {
    for (const child of members.filter((m) => m.role === "child")) parts.push({ rows: looseAndShown(ctx, child._id, "owner", status), keep: maySee });
  } else {
    // The viewer's own that not everyone sees are on their own list, but for
    // those that they gave to a Parent. Nobody else can be given one.
    for (const parent of members.filter((m) => m.role === "parent")) {
      for (const to of ["owner", "parents"]) parts.push({ rows: looseForAndShown(ctx, member._id, parent._id, to, status), keep: maySee });
    }
  }
  // One that its Owner alone sees and that is given to someone else is on no
  // other part of a list.
  const others = members.filter((m) => m._id !== member._id);
  for (const to of await unknownWordsOf(ctx, member._id)) {
    for (const other of others) parts.push({ rows: looseForAndShown(ctx, member._id, other._id, to, status), keep: maySee });
  }
  for (const project of projects) {
    const isPrivate = project.ownerId === member._id && !shownToThem(viewer).includes(project.shownTo);
    if (!isPrivate) parts.push({ rows: inProject(ctx, project._id, status), keep: () => true });
    else {
      // Those that are not given to the viewer. As above, one may be given to
      // someone who does not see it only where the word is unknown.
      const given = isKnown(project.shownTo) ? whoSees(others, { ...project, ownerRole: member.role }) : others;
      for (const id of [undefined, ...given.map((m) => m._id)]) parts.push({ rows: inProjectFor(ctx, project._id, id, status), keep: () => true });
    }
  }
  return await firstOf(parts, orderOf(status), limit);
}

export const WHOSE = ["mine", "everyone"] as const;
export type Whose = (typeof WHOSE)[number];

const named = (members: Doc<"members">[], id: Doc<"members">["_id"] | undefined) => members.filter((m) => m._id === id).map(({ _id, name }) => ({ _id, name }))[0];

// What a list and the Task's own page show of a Task. In a Project, whom that is
// shown to is whom the Task is shown to.
async function rowOf(ctx: QueryCtx, viewer: Viewer, members: Doc<"members">[], task: Doc<"tasks">, project: Doc<"projects"> | undefined) {
  // Only an open one with a day repeats, so the rest need no read for it.
  const repeat = task.status === "open" && task.dueDay !== undefined ? await repeatOf(ctx, task._id) : null;
  return {
    _id: task._id,
    // The order among those that are due alike.
    createdAt: task._creationTime,
    title: task.title,
    owner: named(members, task.ownerId),
    assignee: named(members, task.assigneeId),
    dueDay: task.dueDay,
    dueMinutes: task.dueMinutes,
    timeZone: task.timeZone,
    repeats: repeat ? ruleOf(repeat) : undefined,
    // With its Owner, because the Project is shown by them and not by whoever
    // added the Task.
    project: project && { _id: project._id, name: project.name, color: project.color, owner: named(members, project.ownerId) },
    sectionId: task.sectionId,
    shownTo: project ? project.shownTo : task.shownTo,
    hasNotes: task.hasNotes,
    subtasksTotal: task.subtasksTotal,
    subtasksDone: task.subtasksDone,
    isDone: task.status === "done",
    // A done one that became a Chore, which is still to be done or confirmed.
    isChore: await isChoreNow(ctx, task),
    doneAt: task.doneAt,
    doneBy: named(members, task.doneById)?.name,
    tick: decideTask(viewer, { ask: "tick", ...task }),
    mayMove: project !== undefined && decideTask(viewer, { ask: "move", ...task, projectOwnerId: project.ownerId }) === "allow",
  };
}

// "mine": what is given to the caller, and their own that is given to Anyone and
// in no Project. "everyone": each Task that they may see, but for those of their
// own list that are Private. The open ones, soonest due first, up to the limit,
// whether there are more, and the newest done ones.
export async function listTasks(ctx: QueryCtx, asking: Caller, args: { whose: string; limit: number }) {
  const viewer = await requireViewer(ctx, asking);
  const whose = WHOSE.find((w) => w === args.whose);
  if (!whose) throw new ConvexError("A list of Tasks is mine or everyone's");
  const { limit } = args;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SHOWN_TASKS) throw new ConvexError(`A list gives from 1 to ${MAX_SHOWN_TASKS} Tasks`);
  const members = await allMembers(ctx);
  const projects = whose === "everyone" ? await projectsOf(ctx, viewer, members, "open") : [];
  const projectOfTask = projectReader(ctx, viewer, members, projects);
  const first = async (status: Status, most: number) =>
    whose === "mine" ? await firstOfMine(ctx, viewer, members, projectOfTask, status, most) : await firstOfEveryones(ctx, viewer, members, projects, status, most);
  const [open, done] = [await first("open", limit + 1), await first("done", RECENTLY_DONE)];
  const rows = async (tasks: Doc<"tasks">[]) => await Promise.all(tasks.map(async (task) => await rowOf(ctx, viewer, members, task, task.projectId && (await projectOfTask(task.projectId)))));
  return {
    tasks: await rows(open.slice(0, limit)),
    more: open.length > limit,
    done: await rows(done),
    // What the caller may do with a new one of their own.
    add: decideTask(viewer, { ask: "add" }),
  };
}

// One Task with all that it holds, and what the caller may do with it: "allow",
// "propose" for what waits for a Parent's yes, or "refuse".
export async function readTask(ctx: QueryCtx, asking: Caller, taskId: string) {
  const { viewer, task, project, ownerRole } = await openTask(ctx, asking, taskId);
  const details = await detailsOf(ctx, task._id);
  const members = await allMembers(ctx);
  const row = await rowOf(ctx, viewer, members, task, project);
  const assignee = members.find(({ _id }) => _id === task.assigneeId);
  return {
    ...row,
    // For a Parent, about an open one that a Child has: whether it can become a
    // Chore, and why not.
    chore: viewer.role === "parent" && !row.isDone && assignee?.role === "child" ? { whyNot: (await whyNotAChore(ctx, task, assignee, project))?.data } : undefined,
    // All of it, because a finished one is not among those to choose from.
    project: project && projectOf(members, project),
    // Of a done one that repeats.
    next: await nextOf(ctx, viewer, task),
    version: task.version,
    ownerRole,
    notes: details?.notes,
    subtasks: details?.subtasks ?? [],
    change: decideTask(viewer, { ask: "change", ownerId: task.ownerId, assigneeId: task.assigneeId, newAssigneeId: task.assigneeId }),
    remove: decideTask(viewer, { ask: "delete", ...task }),
    mayChooseWhoSees: mayChooseWhoSees(viewer, { ownerId: task.ownerId, ownerRole }),
  };
}

// Why this Task cannot become a Chore, of a Task that the caller opened.
export async function whyNotAChore(ctx: QueryCtx, task: Doc<"tasks">, assignee: Doc<"members"> | null | undefined, project: Doc<"projects"> | undefined) {
  const repeat = await repeatOf(ctx, task._id);
  return whyNoChore({
    isDone: task.status === "done",
    assigneeRole: assignee?.role,
    usesChores: !!assignee && (await levelFor(ctx, { kind: "member", member: assignee }, "choresAndRewards")) !== "off",
    repeats: repeat !== null && ruleOf(repeat) !== undefined && task.dueDay !== undefined,
    isInProject: project !== undefined,
    shownTo: (project ?? task).shownTo,
  });
}

// --- For Reminders (lib/taskReminders.ts). No caller asks for these: a job does,
// about one Member. Each gives open Tasks of that Member's own list, as it is at
// this moment, and nothing once they left or their Access is Off. --------------

// More than a list of a day ever has.
export const MAX_REMINDED = 1000;

// The Members, for who asks about several of them in one go: read once, and only when
// some Task is found that needs them.
type ReadMembers = () => Promise<Doc<"members">[]>;
export function membersOnce(ctx: QueryCtx): ReadMembers {
  let members: Promise<Doc<"members">[]> | undefined;
  return () => (members ??= allMembers(ctx));
}

async function theirList(ctx: QueryCtx, memberId: Doc<"members">["_id"], readMembers: ReadMembers) {
  const member = await ctx.db.get("members", memberId);
  const viewer = member && (await viewerOf(ctx, { kind: "member", member }));
  if (!viewer || viewer.level === "off") return null;
  const members = await readMembers();
  return onTheirList(viewer, members, projectReader(ctx, viewer, members, []), "open");
}

const DAY_MINUTES = 24 * 60;
const MINUTE = 60_000;

// From one value of sortAt (sortAtOf) to another, both with them.
type Minutes = [first: number, last: number];

// The Tasks with a time that one clock shows between two instants. Where the clock was
// changed since the day before, there is as much more on each side: a time that it skips
// is later than it says, and one that it shows twice is the first. Who asks still looks
// at the moment.
function minutesOn(timeZone: string, after: number, until: number): Minutes {
  const shownAt = (at: number) => dayOf(at, timeZone) * DAY_MINUTES + minutesOfDay(at, timeZone);
  const aheadAt = (at: number) => shownAt(at) - Math.floor(at / MINUTE);
  const change = Math.abs(aheadAt(until) - aheadAt(after - DAY_MINUTES * MINUTE));
  return [shownAt(after) - change, shownAt(until) + change];
}

// The two halves of a Member's own list by the clock of the Tasks: what is given to
// them, and their own for Anyone that is in no Project.
const byClock = (ctx: QueryCtx, memberId: Doc<"members">["_id"]) => [
  {
    firstAfter: async (timeZone: string | undefined) =>
      await ctx.db
        .query("tasks")
        .withIndex("by_assignee_status_zone_sort", (q) => q.eq("assigneeId", memberId).eq("status", "open").gt("timeZone", timeZone))
        .first(),
    rows: (timeZone: string | undefined, [first, last]: Minutes) =>
      ctx.db
        .query("tasks")
        .withIndex("by_assignee_status_zone_sort", (q) => q.eq("assigneeId", memberId).eq("status", "open").eq("timeZone", timeZone).gte("sortAt", first).lte("sortAt", last)),
  },
  {
    firstAfter: async (timeZone: string | undefined) =>
      await ctx.db
        .query("tasks")
        .withIndex("by_owner_project_assignee_status_zone_sort", (q) =>
          q.eq("ownerId", memberId).eq("projectId", undefined).eq("assigneeId", undefined).eq("status", "open").gt("timeZone", timeZone),
        )
        .first(),
    rows: (timeZone: string | undefined, [first, last]: Minutes) =>
      ctx.db
        .query("tasks")
        .withIndex("by_owner_project_assignee_status_zone_sort", (q) =>
          q.eq("ownerId", memberId).eq("projectId", undefined).eq("assigneeId", undefined).eq("status", "open").eq("timeZone", timeZone).gte("sortAt", first).lte("sortAt", last),
        ),
  },
];

// Those that are wanted, of the ones without a time in `untimed`, and of the ones with
// a time in what `timed` says for their clock. It reads no others but one Task for each
// clock there is, and no done one.
async function onListIn(
  ctx: QueryCtx,
  memberId: Doc<"members">["_id"],
  { untimed, timed }: { untimed?: Minutes; timed: (timeZone: string) => Minutes },
  isWanted: (task: Doc<"tasks">) => boolean,
  readMembers: ReadMembers,
): Promise<Doc<"tasks">[]> {
  let isOnIt: ReturnType<typeof theirList> | undefined;
  // The others do not count for the limit, or late ones would hide today's.
  const keep = async (task: Doc<"tasks">) => isWanted(task) && !!(await (await (isOnIt ??= theirList(ctx, memberId, readMembers)))?.(task));
  const parts: Part[] = [];
  for (const { firstAfter, rows } of byClock(ctx, memberId)) {
    if (untimed) parts.push({ rows: rows(undefined, untimed), keep });
    for (let task = await firstAfter(undefined); task?.timeZone !== undefined; task = await firstAfter(task.timeZone)) {
      // One that nobody knows has no moments, and must not stop the look for everyone.
      if (isTimeZone(task.timeZone)) parts.push({ rows: rows(task.timeZone, timed(task.timeZone)), keep });
    }
  }
  return await firstOf(parts, orderOf("open"), MAX_REMINDED);
}

// When a Task that has a time is due.
export const momentOf = ({ dueDay, dueMinutes, timeZone }: Doc<"tasks">): number | undefined =>
  dueDay === undefined || dueMinutes === undefined || timeZone === undefined ? undefined : atMinutes(dueDay, dueMinutes, timeZone);

// Those with a time that is after one instant and not after another, soonest first.
export async function dueBetween(ctx: QueryCtx, memberId: Doc<"members">["_id"], after: number, until: number, readMembers = membersOnce(ctx)): Promise<{ task: Doc<"tasks">; at: number }[]> {
  const atOf = (task: Doc<"tasks">) => momentOf(task) ?? Infinity;
  const isWanted = (task: Doc<"tasks">) => atOf(task) > after && atOf(task) <= until;
  const tasks = await onListIn(ctx, memberId, { timed: (zone) => minutesOn(zone, after, until) }, isWanted, readMembers);
  return tasks.map((task) => ({ task, at: atOf(task) })).sort((a, b) => a.at - b.at);
}

// The day on which a Task is due by the calendar of a time zone. One with a time
// is due at one moment, which another clock may show on another day.
function dueDayIn(task: Doc<"tasks">, timeZone: string): number {
  const at = momentOf(task);
  return at === undefined ? task.dueDay! : dayOf(at, timeZone);
}

// Whether its time is over, as the page says "Late" (isLate in src/lib/tasks.ts), but
// not before its minute is: a notice of 7:30 goes out some moments after, and one of
// that time is still due.
const isOver = (task: Doc<"tasks">, now: number): boolean => (momentOf(task) ?? Infinity) + MINUTE <= now;

// Those due on a day of that calendar and not late by now.
export async function dueOnDay(ctx: QueryCtx, memberId: Doc<"members">["_id"], day: number, timeZone: string, now: number, readMembers = membersOnce(ctx)): Promise<Doc<"tasks">[]> {
  const [start, end] = [atMinutes(day, 0, timeZone), atMinutes(day + 1, 0, timeZone)];
  const isWanted = (task: Doc<"tasks">) => dueDayIn(task, timeZone) === day && !isOver(task, now);
  return await onListIn(ctx, memberId, { untimed: [day * DAY_MINUTES, (day + 1) * DAY_MINUTES - 1], timed: (zone) => minutesOn(zone, start, end) }, isWanted, readMembers);
}

// Those that are late by now, on that day: from the days before it, or because their
// time is over. It reads each open one that is late, so it is asked for a notice that
// goes out, and not at each look.
export async function lateOnDay(ctx: QueryCtx, memberId: Doc<"members">["_id"], day: number, timeZone: string, now: number): Promise<Doc<"tasks">[]> {
  const isWanted = (task: Doc<"tasks">) => dueDayIn(task, timeZone) < day || isOver(task, now);
  return await onListIn(ctx, memberId, { untimed: [0, day * DAY_MINUTES - 1], timed: (zone) => [0, minutesOn(zone, now, now)[1]] }, isWanted, membersOnce(ctx));
}

// --- For the table of the Family Meeting (lib/meetingParts.ts). ------------------
//
// Each gives open Tasks that every Member with Access sees, so a Parent gets what a Child
// gets, and null while the caller's Access is Off. No answer says whose one is, who added
// it, or how many there are. The page says which day it is where it lies: `day` by the
// calendar of `timeZone`.
export type AtTable = { day: number; timeZone: string };
export type TaskAtTable = Pick<Doc<"tasks">, "title" | "dueDay" | "dueMinutes" | "timeZone"> & { id: string };
export type TasksAtTable = { tasks: TaskAtTable[]; more: boolean };

export const DAYS_AHEAD = 7;
export const MOST_COMING = 10;
// The page shows fewer, and leaves out those that this Meeting has looked back at.
export const MOST_LATE = 12;

// Whether a title names nobody. Beside a time that is over it would say who did not do
// something.
async function namesNobody(ctx: QueryCtx): Promise<(task: Doc<"tasks">) => boolean> {
  const names = (await allMembers(ctx)).map(({ name }) => name);
  return ({ title }) => !namesMember(title, names);
}

// Those due today and in the days ahead, the soonest first. One for a time today that names
// a Member is left out, before that time too: nothing reads this again when it is over.
export async function comingForEveryone(ctx: QueryCtx, asking: Caller, { day, timeZone }: AtTable): Promise<TasksAtTable | null> {
  const isNobodys = await namesNobody(ctx);
  const mayBeOver = (task: Doc<"tasks">) => task.dueMinutes !== undefined && dueIn(task, timeZone)?.day === day;
  return await dueForEveryone(ctx, asking, timeZone, { first: day, last: day + DAYS_AHEAD, order: "asc", most: MOST_COMING }, (task) => !mayBeOver(task) || isNobodys(task));
}

// Those of the days before today, the newest first, but for each one that names a Member.
export const lateForEveryone = async (ctx: QueryCtx, asking: Caller, { day, timeZone }: AtTable): Promise<TasksAtTable | null> =>
  await dueForEveryone(ctx, asking, timeZone, { first: 0, last: day - 1, order: "desc", most: MOST_LATE }, await namesNobody(ctx));

type Due = { first: number; last: number; order: Order; most: number };
async function dueForEveryone(ctx: QueryCtx, asking: Caller, timeZone: string, { first, last, order, most }: Due, isWanted: (task: Doc<"tasks">) => boolean): Promise<TasksAtTable | null> {
  if ((await viewerOf(ctx, asking)).level === "off") return null;
  // Another clock can show one with a time a day earlier or later than its own does.
  const [from, until] = [(first - 1) * DAY_MINUTES, (last + 2) * DAY_MINUTES - 1];
  const keep = async (task: Doc<"tasks">) => {
    const due = dueIn(task, timeZone)?.day;
    return due !== undefined && due >= first && due <= last && isWanted(task) && (await taskForEveryone(ctx, task._id)) !== null;
  };
  const loose = ctx.db
    .query("tasks")
    .withIndex("by_shown_status_sort", (q) => q.eq("shownTo", "everyone").eq("status", "open").gte("sortAt", from).lte("sortAt", until))
    .order(order);
  const parts: Part[] = [{ rows: loose, keep }];
  for await (const { _id } of ctx.db.query("projects").withIndex("by_shown_status_finished", (q) => q.eq("shownTo", "everyone").eq("status", "open"))) {
    const inIt = ctx.db
      .query("tasks")
      .withIndex("by_project_status_sort", (q) => q.eq("projectId", _id).eq("status", "open").gte("sortAt", from).lte("sortAt", until))
      .order(order);
    parts.push({ rows: inIt, keep });
  }
  const found = await firstOf(parts, order, most + 1);
  return { tasks: found.slice(0, most).map(({ _id, title, dueDay, dueMinutes, timeZone }) => ({ id: _id as string, title, dueDay, dueMinutes, timeZone })), more: found.length > most };
}

// Which of these Tasks are given to them.
export async function stillGivenTo(ctx: QueryCtx, memberId: Doc<"members">["_id"], taskIds: readonly Doc<"tasks">["_id"][]): Promise<Doc<"tasks">[]> {
  const keep = await theirList(ctx, memberId, membersOnce(ctx));
  if (!keep) return [];
  const still: Doc<"tasks">[] = [];
  for (const id of taskIds) {
    const task = await ctx.db.get("tasks", id);
    if (task?.assigneeId === memberId && task.status === "open" && (await keep(task))) still.push(task);
  }
  return still;
}

// --- Projects. ----------------------------------------------------------------

// What a list and the Project's own page show of it. The counts tell nothing
// new: whoever sees the Project sees each Task in it.
function projectOf(members: Doc<"members">[], project: Doc<"projects">) {
  return {
    _id: project._id,
    name: project.name,
    color: project.color,
    sections: project.sections,
    owner: named(members, project.ownerId),
    // With shownTo, who sees it: the app names them before a Task goes in.
    ownerId: project.ownerId,
    ownerRole: members.find((m) => m._id === project.ownerId)?.role,
    shownTo: project.shownTo,
    openCount: project.openCount,
    doneCount: project.doneCount,
    isFinished: project.status === "finished",
    finishedAt: project.finishedAt,
  };
}

// The open Projects that the caller may see, by name.
export async function listProjects(ctx: QueryCtx, asking: Caller) {
  const viewer = await requireViewer(ctx, asking);
  const members = await allMembers(ctx);
  const projects = await projectsOf(ctx, viewer, members, "open");
  return {
    projects: projects.map((project) => projectOf(members, project)).sort((a, b) => a.name.localeCompare(b.name, "en-US")),
    add: decideProject(viewer, { ask: "add" }),
  };
}

// The finished ones, the newest first.
export async function listFinished(ctx: QueryCtx, asking: Caller, limit: number) {
  const viewer = await requireViewer(ctx, asking);
  requireLimit(limit, MAX_FINISHED_SHOWN);
  const members = await allMembers(ctx);
  const projects = (await projectsOf(ctx, viewer, members, "finished", limit + 1)).sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  return { projects: projects.slice(0, limit).map((project) => projectOf(members, project)), more: projects.length > limit };
}

function requireLimit(limit: number, most: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > most) throw new ConvexError("That is not a length for a list");
}

// Whether a Task in the Project is someone else's: added by them, or given to
// them. It is asked of the caller's own only, because what they may do with any
// other does not hang on it. It looks for the first Task of each Member, because
// to go through all of them would read each done one again after every tick.
export async function holdsOthers(ctx: QueryCtx, viewer: Viewer, project: Doc<"projects">): Promise<boolean> {
  if (viewer.memberId !== project.ownerId) return false;
  const tasks = () => ctx.db.query("tasks");
  for (const { _id } of await allMembers(ctx)) {
    if (_id === project.ownerId) continue;
    const added = await tasks()
      .withIndex("by_owner_project_status_sort", (q) => q.eq("ownerId", _id).eq("projectId", project._id))
      .first();
    const given = await tasks()
      .withIndex("by_project_assignee_status_sort", (q) => q.eq("projectId", project._id).eq("assigneeId", _id))
      .first();
    if (added || given) return true;
  }
  return false;
}

// The Tasks that go out of a Project once only these Members see it: what each of
// the others added who sees it now. Nobody loses what they wrote (projects.ts).
// The role is that of its Owner, who may be gone from the Family by now.
export async function leavingFrom(ctx: QueryCtx, project: Doc<"projects">, ownerRole: Doc<"members">["role"] | undefined, stay: readonly Doc<"members">["_id"][]): Promise<{ author: Doc<"members">; tasks: Doc<"tasks">[] }[]> {
  const authors = whoSees(await allMembers(ctx), { ...project, ownerRole }).filter((m) => !stay.includes(m._id));
  const each = await Promise.all(
    authors.map(async (author) => ({
      author,
      tasks: await ctx.db
        .query("tasks")
        .withIndex("by_owner_project_status_sort", (q) => q.eq("ownerId", author._id).eq("projectId", project._id))
        .collect(),
    })),
  );
  return each.filter(({ tasks }) => tasks.length > 0);
}

// Those who are gone from the Family and still own Tasks, because what a Member leaves
// is given away some at a time (releaseAllOf in projects.ts). Reads one Task for each
// Owner there is.
export async function goneOwners(ctx: QueryCtx): Promise<Doc<"members">["_id"][]> {
  const gone: Doc<"members">["_id"][] = [];
  const next = async (after?: Doc<"members">["_id"]) => (await ctx.db.query("tasks").withIndex("by_owner_project_status_sort", (q) => (after ? q.gt("ownerId", after) : q)).first())?.ownerId;
  for (let id = await next(); id; id = await next(id)) if (!(await ctx.db.get("members", id))) gone.push(id);
  return gone;
}

// The Tasks that can stand on a page in one section, or in none: the open ones, and
// those of the newest done ones that are from there. Such a one is still in its
// place on the page where it was just ticked, and is back in it when that is taken
// back. In the order in which they were added, as a page has those that are due
// alike.
export const PLACED_DONE = 50;
export async function standingIn(ctx: QueryCtx, projectId: Doc<"projects">["_id"], sectionId: string | undefined): Promise<Doc<"tasks">[]> {
  const all = [...(await inProject(ctx, projectId, "open").take(MAX_SHOWN_TASKS)), ...(await inProject(ctx, projectId, "done").take(PLACED_DONE))];
  return all.filter((task) => task.sectionId === sectionId).sort((a, b) => a._creationTime - b._creationTime);
}

// One Project with all its open Tasks, soonest due first, its newest done ones up
// to the limit, the order that somebody gave to those of a section, and what the
// caller may do with it.
export async function readProject(ctx: QueryCtx, asking: Caller, projectId: string, doneLimit: number) {
  const { viewer, project, shown } = await openProject(ctx, asking, projectId);
  requireLimit(doneLimit, MAX_SHOWN_TASKS);
  const members = await allMembers(ctx);
  const rows = async (tasks: Doc<"tasks">[]) => await Promise.all(tasks.map(async (task) => await rowOf(ctx, viewer, members, task, project)));
  const others = await holdsOthers(ctx, viewer, project);
  const { ownerId } = project;
  const [openOnes, doneOnes] = [await inProject(ctx, project._id, "open").take(MAX_SHOWN_TASKS), await inProject(ctx, project._id, "done").take(doneLimit)];
  const [tasks, done] = [await rows(openOnes), await rows(doneOnes)];
  return {
    ...projectOf(members, project),
    version: project.version,
    tasks,
    done,
    // For a Parent who says that they read them (requireToldOf in tasks.ts).
    ...(viewer.role === "parent" && mayChooseWhoSees(viewer, shown) && { words: markOfWords([...openOnes, ...doneOnes]) }),
    orders: await ordersOf(ctx, project._id, [...tasks, ...done].map(({ _id }) => _id)),
    add: decideTask(viewer, { ask: "add" }),
    change: decideProject(viewer, { ask: "change", ownerId }),
    show: decideProject(viewer, { ask: "show", ownerId, holdsOthers: others }),
    finish: decideProject(viewer, { ask: "finish", ownerId }),
    remove: decideProject(viewer, { ask: "delete", ownerId, holdsOthers: others }),
    mayChooseWhoSees: mayChooseWhoSees(viewer, shown),
    maySaveAsTemplate: maySaveAsTemplate(viewer, { ...shown, holdsOthers: others }),
  };
}

// --- Project Templates (lib/projectTemplates.ts). -------------------------------

// A template that the caller may see, by the same rule as a Project. Every function
// that takes a template's id begins here.
export async function openTemplate(ctx: QueryCtx, asking: Caller, templateId: string) {
  const viewer = await requireViewer(ctx, asking);
  const id = ctx.db.normalizeId("projectTemplates", templateId);
  const template = id ? await ctx.db.get("projectTemplates", id) : null;
  const shown = template && { ownerId: template.ownerId, ownerRole: await roleOf(ctx, template.ownerId), shownTo: template.shownTo };
  if (!template || !shown || !maySeeTask(viewer, shown)) throw new ConvexError(NO_SUCH_TEMPLATE);
  return { viewer, template, shown };
}

// Its Tasks, in their order. Only for whoever may see the template.
export const tasksOfTemplate = (ctx: QueryCtx, templateId: Doc<"projectTemplates">["_id"]) =>
  ctx.db.query("projectTemplateTasks").withIndex("by_template_place", (q) => q.eq("templateId", templateId));

function templateOf(members: Doc<"members">[], template: Doc<"projectTemplates">) {
  const { _id, name, sections, taskCount, ownerId, shownTo, version } = template;
  return { _id, name, sections, taskCount, owner: named(members, ownerId), ownerId, ownerRole: members.find((m) => m._id === ownerId)?.role, shownTo, version };
}

// Those that the caller may see, by name.
export async function listTemplates(ctx: QueryCtx, asking: Caller) {
  const viewer = await requireViewer(ctx, asking);
  const members = await allMembers(ctx);
  const owners = [viewer.member, ...(viewer.role === "parent" ? members.filter((m) => m.role === "child") : [])];
  const table = () => ctx.db.query("projectTemplates");
  const found = await Promise.all([
    ...shownToThem(viewer).map(async (to) => await table().withIndex("by_shown", (q) => q.eq("shownTo", to)).collect()),
    ...owners.map(async ({ _id }) => await table().withIndex("by_owner", (q) => q.eq("ownerId", _id)).collect()),
  ]);
  const roles = new Map(members.map((m) => [m._id, m.role]));
  const seen = new Map(found.flat().filter((one) => maySeeTask(viewer, { ...one, ownerRole: roles.get(one.ownerId) })).map((one) => [one._id, one]));
  return [...seen.values()].map((one) => templateOf(members, one)).sort((a, b) => a.name.localeCompare(b.name, "en-US"));
}

export async function readTemplate(ctx: QueryCtx, asking: Caller, templateId: string) {
  const { viewer, template, shown } = await openTemplate(ctx, asking, templateId);
  const tasks = await tasksOfTemplate(ctx, template._id).collect();
  return {
    ...templateOf(await allMembers(ctx), template),
    tasks: tasks.map(({ _id, sectionId, title, notes, subtasks }) => ({ _id, sectionId, title, notes, subtasks })),
    // To start a Project from it.
    start: decideProject(viewer, { ask: "add" }),
    mayChange: mayChangeTemplate(viewer, template.ownerId),
    mayChooseWhoSees: mayChooseWhoSees(viewer, shown),
  };
}

// Which Tasks of a Project that the caller may see go into a template: the open ones,
// and the done ones if they are wanted too, one that repeats once, as many as a
// template can hold. The open ones have the first places, and then the newest done
// ones. They stand as on the page of whoever saves it, those in no section first.
export async function goingIn(ctx: QueryCtx, project: Doc<"projects">, { withDone, timeZone }: { withDone: boolean; timeZone: string }) {
  const [open, done] = [await inProject(ctx, project._id, "open").take(MAX_SHOWN_TASKS), withDone ? await inProject(ctx, project._id, "done").take(MAX_SHOWN_TASKS) : []];
  const once = done.length === 0 ? [] : onceEach(open, done, [...(await seriesOf(ctx, project._id)), ...(await goingOnIn(ctx, open)), ...addedAtATick([...open, ...done])]);
  const orders = await ordersOf(ctx, project._id, [...open, ...once].map(({ _id }) => _id));
  const sectionOf = (task: Doc<"tasks">) => project.sections.find(({ id }) => id === task.sectionId)?.id;
  const inOrder = (tasks: Doc<"tasks">[]) => {
    const added = [...tasks].sort((a, b) => a._creationTime - b._creationTime);
    return [undefined, ...project.sections.map(({ id }) => id)].flatMap((sectionId) => {
      const there = added.filter((task) => sectionOf(task) === sectionId);
      return inPlace(there, timeZone, orders.find((order) => order.sectionId === (sectionId ?? ""))?.taskIds).map((task) => ({ task, sectionId }));
    });
  };
  const fit = [...inOrder(open).map(({ task }) => task), ...once].slice(0, MAX_IN_TEMPLATE);
  return { tasks: inOrder(fit), repeats: done.length - once.length, tooMany: open.length + once.length - fit.length };
}

// Each open one that repeats, with the done ones before it.
async function goingOnIn(ctx: QueryCtx, open: readonly Doc<"tasks">[]): Promise<Doc<"tasks">["_id"][][]> {
  const rows = await Promise.all(open.filter(({ dueDay }) => dueDay !== undefined).map(async ({ _id }) => await repeatOf(ctx, _id)));
  return rows.flatMap((row) => (row ? [[row.taskId, ...row.done.map(({ taskId }) => taskId)]] : []));
}

// What the form says of it before it is saved, and how many do not go in: done ones of
// a Task that repeats, and those that have no room.
export async function readKept(ctx: QueryCtx, asking: Caller, { projectId, withDone, timeZone }: { projectId: string; withDone: boolean; timeZone: string }) {
  const { project } = await openProject(ctx, asking, projectId);
  const { tasks, ...others } = await goingIn(ctx, project, { withDone, timeZone: parseTimeZone(timeZone) });
  return { tasks: tasks.map(({ task: { _id, title }, sectionId }) => ({ _id, title, sectionId })), ...others };
}

// What a template keeps of them: their notes, and what their subtasks are called.
export const wordsIn = async (ctx: QueryCtx, tasks: Awaited<ReturnType<typeof goingIn>>["tasks"]) =>
  await Promise.all(
    tasks.map(async ({ task, sectionId }) => {
      const details = task.hasNotes || task.subtasksTotal > 0 ? await detailsOf(ctx, task._id) : null;
      return { sectionId, title: task.title, notes: details?.notes, subtasks: (details?.subtasks ?? []).map(({ title }) => title) };
    }),
  );

// --- A list that a Parent brings in (lib/taskImports.ts). -----------------------

// What is open already where it goes, and how many more fit there: in a Project that
// the caller may see, or among their own that are in none.
export async function openWhereItGoes(ctx: QueryCtx, member: Doc<"members">, project: Doc<"projects"> | undefined): Promise<{ titles: string[]; room: number }> {
  const there = project
    ? await inProject(ctx, project._id, "open").take(MAX_SHOWN_TASKS)
    : await ctx.db
        .query("tasks")
        .withIndex("by_owner_project_status_sort", (q) => q.eq("ownerId", member._id).eq("projectId", undefined).eq("status", "open"))
        .take(MAX_OPEN_TASKS);
  const room = project ? Math.min(MAX_OPEN_IN_PROJECT - project.openCount, MAX_IN_PROJECT - project.openCount - project.doneCount) : MAX_OPEN_TASKS - there.length;
  return { titles: there.map(({ title }) => title), room: Math.max(0, room) };
}

// What is left of the Tasks that came in together: those that nobody did anything
// with, and how many others are still there. A word that was changed, another place,
// day, person or repeat makes a new version of a Task, for good. A tick does not,
// so the list knows which ones were `openedAgain`, and neither does a question to a
// Parent about it, which waits. One of a Project that is gone is gone too.
export async function untouchedOf(ctx: QueryCtx, { taskIds, openedAgain = [] }: Pick<Doc<"taskImports">, "taskIds" | "openedAgain">): Promise<{ untouched: Doc<"tasks">[]; others: number }> {
  const isThere = new Map<Doc<"projects">["_id"] | undefined, boolean>([[undefined, true]]);
  const isTouched = new Set<unknown>([...openedAgain, ...(await askedAbout(ctx))]);
  const untouched: Doc<"tasks">[] = [];
  let others = 0;
  for (const id of taskIds) {
    const task = await ctx.db.get("tasks", id);
    if (!task) continue;
    if (!isThere.has(task.projectId)) isThere.set(task.projectId, (await ctx.db.get("projects", task.projectId!)) !== null);
    if (!isThere.get(task.projectId)) continue;
    if (task.version === 1 && task.status === "open" && !isTouched.has(id)) untouched.push(task);
    else others++;
  }
  return { untouched, others };
}

// The ids of the Tasks that a Proposal waits on.
async function askedAbout(ctx: QueryCtx): Promise<Set<unknown>> {
  const waiting = await ctx.db
    .query("proposals")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .collect();
  return new Set(waiting.filter(({ area }) => area === "tasks").map(({ args }) => (JSON.parse(args) as { taskId?: unknown }).taskId));
}

// --- A Member who leaves. -----------------------------------------------------

// A Task or a Project that others see stays for them when its Owner leaves, and
// each other one goes with its Owner.
export const SHOWN_TO_OTHERS = ["parents", "everyone"] as const;
export const goesWithItsOwner = (owned: { shownTo?: string }): boolean => !SHOWN_TO_OTHERS.some((to) => to === owned.shownTo);

// How many Private Projects and templates go when a Child is removed, and how many
// Private Tasks, those in the Projects too, for the Parent who is about to do it. Of
// anybody else there is no number: what is Private to a Parent is nobody's to
// count, nor whether there is any.
export async function tasksThatGo(ctx: QueryCtx, asking: Caller, memberId: string): Promise<Record<"privateTasks" | "privateProjects" | "privateTemplates", number | null>> {
  await requireParentViewer(ctx, asking);
  const id = ctx.db.normalizeId("members", memberId);
  if (!id || (await roleOf(ctx, id)) !== "child") return { privateTasks: null, privateProjects: null, privateTemplates: null };
  let [privateTasks, privateProjects] = [0, 0];
  const loose = ctx.db.query("tasks").withIndex("by_owner_project_shown_status_sort", (q) => q.eq("ownerId", id).eq("projectId", undefined));
  for await (const task of loose) if (goesWithItsOwner(task)) privateTasks++;
  for await (const project of ctx.db.query("projects").withIndex("by_owner_status_finished", (q) => q.eq("ownerId", id))) {
    if (!goesWithItsOwner(project)) continue;
    privateProjects++;
    // What the others added there stays theirs.
    const kept = (await leavingFrom(ctx, project, "child", [id])).reduce((sum, { tasks }) => sum + tasks.length, 0);
    privateTasks += project.openCount + project.doneCount - kept;
  }
  const templates = await ctx.db.query("projectTemplates").withIndex("by_owner", (q) => q.eq("ownerId", id)).collect();
  return { privateTasks, privateProjects, privateTemplates: templates.filter(goesWithItsOwner).length };
}
