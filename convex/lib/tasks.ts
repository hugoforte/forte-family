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
import { levelFor, requireAccess, requireParent, type Caller } from "./access";
import { recordChangeIn, rewordSummary } from "./activity";
import { addChore, parseFields } from "./chores";
import { asObject, optionalId, parseId, parseVersion } from "./parse";
import { copyOfParents, forgetOfParents, forgetTask, isWanted, noteAsk, noteSaid, noteTaskOfAsk, noteWantedOf, requireTold, type CameAt, type Made } from "./meetingTasks";
import { applyOrPropose, EMPTIED_ARGS, markDecided, type ProposalKind } from "./proposals";
import { detailsOf, NO_SUCH_TASK, openProject, openTask, openWhereItGoes, readNext, repeatAfter, repeatOf, requireParentViewer, requireViewer, roleOf, SHOWN_TO_OTHERS, standingIn, untouchedOf, whyNotAChore } from "./taskAccess";
import { forgetMade, isChoreNow, noteMade } from "./taskChores";
import { noteWanted } from "./taskImports";
import { followInPlace, giveOrder, leavePlace } from "./taskOrders";
import { noteDue, noteGiven, noteTaken } from "./taskReminders";
import { EVERY_NAMES, KEPT_DONE, nextDay, parseRepeats, ruleFor, ruleOf, type TaskRepeats } from "./taskRepeats";
import { noteSeries } from "./taskSeries";
import {
  askAs,
  decideTask,
  isNewToAChild,
  isOwnersAlone,
  MAX_IN_PROJECT,
  MAX_OPEN_IN_PROJECT,
  MAX_OPEN_TASKS,
  mayChooseWhoSees,
  maySeeTask,
  parseMakeChore,
  parseMove,
  parseShownTo,
  parseTask,
  sameAudience,
  sortAtOf,
  wordsOf,
  type Lines,
  type ShownTask,
  type SubtaskInput,
  type TaskFields,
  type TaskShownTo,
} from "./taskRules";

// The caller's part of each change. shownTo is absent in a change by someone who
// does not say who sees the Task. For a Task that goes into a Project it is
// whom the caller read that the Project is shown to, so that nobody shows a Task
// to more people than they were told.
export type AddTask = TaskFields & { shownTo: TaskShownTo; projectId?: string; sectionId?: string; repeats?: TaskRepeats };
// Without a projectId the Task stays where it is; null takes it out of its
// Project. Without repeats it repeats as it did, or not; null ends that. With isTold the
// caller knows that it came of a Parents' Meeting (requireToldOf below).
export type ChangeTask = TaskFields & { taskId: string; version: number; shownTo?: TaskShownTo; projectId?: string | null; sectionId?: string; repeats?: TaskRepeats | null; isTold?: boolean };
// With a subtaskId, the tick of that one. dueDay is the day on which the caller
// saw the Task due: once somebody skipped one that repeats, it is the next one.
// doneAt names the tick to take back, and no other one is taken back then.
export type TickTask = { taskId: string; subtaskId?: string; done: boolean; dueDay?: number; doneAt?: number };
export type SkipTask = { taskId: string; version: number };
// Of one that repeats, the caller says that they know that none comes after it.
export type DeleteTask = { taskId: string; version: number; andAllToCome?: boolean };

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
const repeatsWords = (rule: TaskRepeats | undefined) =>
  rule ? `repeats ${EVERY_NAMES[rule.every].replace("Every", "every")}${rule.from === "done" ? ", counted from the day it is done" : ""}` : "does not repeat";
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

type InProject = { projectId: string; sectionId?: string; shownTo?: string };

// The Project that something goes into.
async function openToGoInto(ctx: MutationCtx, caller: Caller, place: InProject) {
  const { project, shown } = await openProject(ctx, caller, place.projectId);
  if (place.shownTo !== project.shownTo) throw new ConvexError(SHOWN_CHANGED);
  if (project.status === "finished") throw new ConvexError("This Project is finished. Open it again first");
  requireSection(project, place.sectionId);
  return { project, shown };
}

// The same for one Task, for which there has to be room.
async function openToFill(ctx: MutationCtx, caller: Caller, place: InProject, status: string) {
  const { project, shown } = await openToGoInto(ctx, caller, place);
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

// Where a new Task goes, who sees it there, whom it is given to, and how it
// repeats.
async function openToAdd(ctx: MutationCtx, args: AddTask, owner: Doc<"members">) {
  const { projectId, sectionId, shownTo } = args;
  const rule = args.repeats && ruleFor(args.repeats, args);
  const filled = projectId === undefined ? undefined : await openToFill(ctx, { kind: "member", member: owner }, { projectId, sectionId, shownTo }, "open");
  if (!filled) await requireRoom(ctx, owner);
  const shown: ShownTask = filled?.shown ?? { ownerId: owner._id, ownerRole: owner.role, shownTo };
  return { project: filled?.project, shown, assignee: await assigneeOf(ctx, args.assigneeId, shown), rule };
}

type NewRow = Pick<Doc<"tasks">, "title" | "ownerId" | "projectId" | "sectionId" | "shownTo" | "assigneeId" | "dueDay" | "dueMinutes" | "timeZone">;

// Puts an open Task there, with its notes and with subtasks that nobody ticked.
async function insertOpen(ctx: MutationCtx, row: NewRow, notes: string | undefined, subtasks: readonly SubtaskInput[]): Promise<Doc<"tasks">> {
  const taskId = await ctx.db.insert("tasks", { ...row, status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: sortAtOf(row), version: 1 });
  await ctx.db.patch("tasks", taskId, await putDetails(ctx, taskId, notes, subtasks));
  const task = (await ctx.db.get("tasks", taskId))!;
  await recount(ctx, undefined, task);
  await noteDue(ctx, task);
  return task;
}

export async function insertTask(ctx: MutationCtx, owner: Doc<"members">, args: AddTask) {
  const { project, shown, assignee, rule } = await openToAdd(ctx, args, owner);
  const place = project ? { projectId: project._id, sectionId: args.sectionId } : { shownTo: args.shownTo };
  const task = await insertOpen(ctx, { title: args.title, ownerId: owner._id, ...place, assigneeId: assignee?._id, ...dueFields(args) }, args.notes, args.subtasks);
  if (rule) await ctx.db.insert("taskRepeats", { taskId: task._id, ...rule, done: [] });
  return { task, shown };
}

// --- What a template holds (projectTemplates.ts). ---------------------------------

// Adds the Tasks to a Project that was just made from the template, each for Anyone
// and without a day. So they stand there in the order in which they are added, and
// nobody is told of one.
type OfTemplate = { sectionId?: string; title: string; notes?: string; subtasks: readonly string[] };
export async function insertTemplateTasks(ctx: MutationCtx, { _id: projectId, ownerId }: Doc<"projects">, tasks: readonly OfTemplate[]): Promise<void> {
  for (const { sectionId, title, notes, subtasks } of tasks) await insertOpen(ctx, { title, ownerId, projectId, sectionId }, notes, subtasks.map((title) => ({ title })));
}

// --- A list that a Parent brings in (taskImports.ts). -----------------------------

// Adds a Task for each line, for Anyone and without a day, up to the most that may
// be there, and says how many lines it read until then. A line whose words are there
// already, in an open Task or further up, adds none, unless they are wanted `again`.
// It tells nobody: a list would be a burst of notices.
export async function insertLines(ctx: MutationCtx, member: Doc<"members">, { titles, again, shownTo, projectId, sectionId }: Lines) {
  const into = projectId === undefined ? undefined : await openToGoInto(ctx, { kind: "member", member }, { projectId, sectionId, shownTo });
  const there = await openWhereItGoes(ctx, member, into?.project);
  const words = new Set(there.titles.map(wordsOf));
  const place = into ? { projectId: into.project._id, sectionId } : { shownTo };
  const taskIds: Id<"tasks">[] = [];
  let read = 0;
  for (const title of titles) {
    if (again || !words.has(wordsOf(title))) {
      if (taskIds.length === there.room) break;
      taskIds.push((await insertOpen(ctx, { title, ownerId: member._id, ...place }, undefined, []))._id);
      words.add(wordsOf(title));
    }
    read++;
  }
  const shown: ShownTask = into?.shown ?? { ownerId: member._id, ownerRole: member.role, shownTo };
  return { taskIds, read, isFull: read < titles.length, isSeen: !isOwnersAlone(shown), projectId: into?.project._id };
}

// Deletes those that nobody did anything with, so that nothing waits on one. Tells
// whether anybody else saw any of them.
export async function deleteUntouched(ctx: MutationCtx, tasks: readonly Doc<"tasks">[]): Promise<{ isSeen: boolean }> {
  const seen = new Map<string, boolean>();
  for (const task of tasks) {
    const { projectId, ownerId, shownTo } = task;
    const where = projectId ?? `${shownTo}`;
    if (!seen.has(where)) {
      const shown = (projectId && (await ctx.db.get("projects", projectId))) || { ownerId, shownTo };
      seen.set(where, !isOwnersAlone({ ...shown, ownerRole: await roleOf(ctx, shown.ownerId) }));
    }
    await deleteTask(ctx, task);
  }
  return { isSeen: [...seen.values()].some(Boolean) };
}

// --- One that repeats. --------------------------------------------------------
//
// One Task is open at a time, and the row in taskRepeats goes along from each to
// the next. So whatever happens twice, a tick, an answer that got lost, or a tick
// after its undo, finds the row on the next one, or back where it was, and adds
// no second one.

// The Task was just done: the next one, as this one is now, takes its rule. It
// has the same Owner, and is given and shown to the same people, wherever this
// one is, also in a finished Project, so that nothing ends without a word.
async function addNext(ctx: MutationCtx, done: Doc<"tasks">, doneAt: number, by: Doc<"members">): Promise<void> {
  const repeat = await repeatOf(ctx, done._id);
  const rule = repeat && ruleOf(repeat);
  // With no next one the row stays with this one, which somebody did.
  if (!rule || done.dueDay === undefined) return await touch(ctx, repeat);
  const { title, ownerId, projectId, sectionId, shownTo, assigneeId, dueMinutes, timeZone } = done;
  const dueDay = nextDay(rule, { dueDay: done.dueDay, dueMinutes }, doneAt, "done");
  if (dueDay === undefined) return await touch(ctx, repeat);
  const details = await detailsOf(ctx, done._id);
  const next = await insertOpen(ctx, { title, ownerId, projectId, sectionId, shownTo, assigneeId, dueDay, dueMinutes, timeZone }, details?.notes, details?.subtasks ?? []);
  await copyOfParents(ctx, done._id, next._id);
  await followInPlace(ctx, done, next._id, repeat.done.map(({ taskId }) => taskId));
  const all = [...repeat.done, { taskId: done._id, doneAt }];
  await ctx.db.patch("taskRepeats", repeat._id, { taskId: next._id, done: await dropOldest(ctx, all, done, by), lastDoneId: done._id, isTouched: undefined });
}

type DoneOnes = Doc<"taskRepeats">["done"];

// The Task as the tick that counts in its series left it. Not when somebody
// opened it again since, also when it is done again by now.
async function stillDone(ctx: MutationCtx, { taskId, doneAt }: DoneOnes[number]): Promise<Doc<"tasks"> | undefined> {
  const task = await ctx.db.get("tasks", taskId);
  return task?.status === "done" && task.doneAt === doneAt ? task : undefined;
}

// Deletes the oldest done ones that are too many: over KEPT_DONE, or over what
// their Project holds, which refuses no tick. One that somebody opened again is
// a Task like any other, and stays, also once it is done again. So does one that
// is in another place than the one `done` now, or shown in another way: whoever
// ticks may not see it, and the count of another Project does not go down by a
// tick that is not in it.
async function dropOldest(ctx: MutationCtx, all: DoneOnes, done: Doc<"tasks">, by: Doc<"members">): Promise<DoneOnes> {
  const project = done.projectId && (await ctx.db.get("projects", done.projectId));
  const isFull = project && project.openCount + project.doneCount > MAX_IN_PROJECT;
  const tooMany = Math.max(all.length - KEPT_DONE, isFull && all.length > 1 ? 1 : 0);
  for (const one of all.slice(0, tooMany)) {
    const old = await stillDone(ctx, one);
    if (!old || old.projectId !== done.projectId || old.shownTo !== done.shownTo) continue;
    await deleteTask(ctx, old);
    await declineAsksOn(ctx, { taskId: old._id }, "gone", by);
  }
  return all.slice(tooMany);
}

// Somebody did something with the open one of a series, of which its own row
// would say nothing once it is set back.
async function touch(ctx: MutationCtx, repeat: Doc<"taskRepeats"> | null): Promise<void> {
  if (repeat && !repeat.isTouched) await ctx.db.patch("taskRepeats", repeat._id, { isTouched: true });
}

// The Task was just opened again: the next one goes, and the rule is back here.
// Not when somebody ever did something with the next one, or asks to, or when
// either of the two was moved or is shown in another way since: then both stay,
// for good, because the page says so.
async function takeNextBack(ctx: MutationCtx, opened: Doc<"tasks">): Promise<void> {
  const repeat = await repeatAfter(ctx, opened._id);
  const next = repeat && (await ctx.db.get("tasks", repeat.taskId));
  if (!next) return;
  // The subtasks and the status too, for what a version from before repeats did.
  const isTouched = repeat.isTouched || next.version > 1 || next.status !== "open" || next.subtasksDone > 0;
  // One without a day cannot have the rule back.
  const isElsewhere = opened.dueDay === undefined || next.projectId !== opened.projectId || next.shownTo !== opened.shownTo;
  if (isTouched || isElsewhere || (await asksOn(ctx, { taskId: next._id })).length > 0) return await touch(ctx, repeat);
  const done = repeat.done.slice(0, -1);
  const last = done.at(-1);
  const before = last && (await stillDone(ctx, last));
  // Two series never have the same last one: that has a rule of its own by now.
  const lastDoneId = before && !(await repeatAfter(ctx, before._id)) ? before._id : undefined;
  // This one was done and opened again, so it stays when the one before it is
  // opened. With none before it, nothing asks.
  await ctx.db.patch("taskRepeats", repeat._id, { taskId: opened._id, done, lastDoneId, isTouched: lastDoneId && true });
  await leavePlace(ctx, next);
  await deleteTask(ctx, next);
}

// How the Task repeats once it is changed so: `row` is what there is of it now.
async function ruleAfter(ctx: MutationCtx, args: ChangeTask, task: Doc<"tasks">) {
  const row = await repeatOf(ctx, task._id);
  // A version from before repeats leaves the row when it takes the day away.
  const was = row && task.dueDay !== undefined ? ruleOf(row) : undefined;
  if (args.repeats && task.status === "done") throw new ConvexError("This Task is done. Open it again to let it repeat");
  // Somebody finished it meanwhile, and the rule went on to the next one.
  if (args.repeats === null && task.status === "done") throw new ConvexError("This Task is done. To end the repeat, change the next one");
  const asked = args.repeats === undefined ? was : args.repeats;
  // A rule that is left where there was no day would be back with the next day.
  const ends = was !== undefined || task.dueDay === undefined;
  return { row, was, ends, rule: asked ? ruleFor(asked, args, was && { rule: was, dueDay: task.dueDay }) : undefined };
}

async function putRule(ctx: MutationCtx, taskId: Id<"tasks">, { row, ends, rule }: Awaited<ReturnType<typeof ruleAfter>>): Promise<void> {
  if (rule && row) await ctx.db.patch("taskRepeats", row._id, rule);
  else if (rule) {
    // One that was opened again, and whose next one stayed, begins anew: its
    // tick is not that of the other any more.
    const other = await repeatAfter(ctx, taskId);
    if (other) await ctx.db.patch("taskRepeats", other._id, { done: other.done.slice(0, -1), lastDoneId: undefined });
    await ctx.db.insert("taskRepeats", { taskId, ...rule, done: [] });
  } else if (row && ends) await ctx.db.delete("taskRepeats", row._id);
}

// Whether there is any at all, for the made-up Family (seed.ts), and nobody else.
export const areThereTasks = async (ctx: MutationCtx): Promise<boolean> => (await ctx.db.query("tasks").first()) !== null;

async function deleteTask(ctx: MutationCtx, task: Doc<"tasks">): Promise<void> {
  // Most have none, and one change may ask the database 4,096 times at most.
  const details = task.hasNotes || task.subtasksTotal > 0 ? await detailsOf(ctx, task._id) : null;
  if (details) await ctx.db.delete("taskDetails", details._id);
  // Looked for on each, also on one without a day: a version from before repeats
  // takes the day away and leaves the rule.
  const repeat = await repeatOf(ctx, task._id);
  if (repeat) await ctx.db.delete("taskRepeats", repeat._id);
  await forgetMade(ctx, task);
  await forgetOfParents(ctx, task._id);
  await ctx.db.delete("tasks", task._id);
  if (repeat) await noteDone(ctx, task, repeat);
  await recount(ctx, task, undefined);
}

// The Task was just deleted, moved, or does not repeat any more, and its Project keeps
// which of the Tasks that are still there were the same one. Not one that is gone,
// whose Tasks are being deleted: nothing would take the row away again.
async function noteDone(ctx: MutationCtx, { _id, projectId }: Doc<"tasks">, repeat: Doc<"taskRepeats">): Promise<void> {
  if (!projectId || !(await ctx.db.get("projects", projectId))) return;
  const all = await Promise.all([...repeat.done.map(({ taskId }) => taskId), _id].map(async (id) => await ctx.db.get("tasks", id)));
  await noteSeries(ctx, projectId, all.flatMap((one) => (one?.projectId === projectId ? [one._id] : [])));
}

// A line in the Activity, which both Parents read, so there is none about a Task
// that its Owner alone sees. Each summary with the title of a Task has its form in
// withoutWords below. Gives back the line.
async function record(ctx: MutationCtx, caller: Caller, { _id }: Pick<Doc<"tasks">, "_id">, shown: ShownTask, subjectId: Id<"members"> | undefined, summary: string): Promise<Id<"activity">[]> {
  if (isOwnersAlone(shown)) return [];
  const said = await recordChangeIn(ctx, "tasks", "task.changed", caller, subjectId, summary);
  await noteSaid(ctx, _id, said);
  return [said];
}

// The Task was just given to someone, who hears of it on their devices. With
// `deciding`, a Parent said yes to it now.
async function recordGiven(ctx: MutationCtx, caller: Caller & { member: Doc<"members"> }, task: Doc<"tasks">, shown: ShownTask, deciding?: Id<"proposals">): Promise<Id<"activity">[]> {
  if (task.assigneeId === undefined || task.assigneeId === caller.member._id) return [];
  const assignee = await ctx.db.get("members", task.assigneeId);
  const said = await record(ctx, caller, task, shown, task.assigneeId, `gave ${assignee?.name ?? "someone"} the Task ${task.title}`);
  await noteGiven(ctx, task, [caller.member._id, deciding && (await requireParent(ctx))._id]);
  return said;
}

type About = { taskId: Id<"tasks"> } | { templateId: Id<"projectTemplates"> } | { projectId: Id<"projects">; left?: ReadonlySet<string> };

// What waits on a Task, on a template that somebody asks to start from, or on a
// Project, each Task in it and each that just `left` it. The rows are read as they
// are now, so a Task that is deleted or moved is named itself.
async function asksOn(ctx: MutationCtx, about: About): Promise<{ proposal: Doc<"proposals">; hasLeft: boolean }[]> {
  const isAbout = async (args: Record<string, unknown>): Promise<boolean> => {
    if ("templateId" in about) return typeof args.templateId === "string" && ctx.db.normalizeId("projectTemplates", args.templateId) === about.templateId;
    const taskId = typeof args.taskId === "string" ? ctx.db.normalizeId("tasks", args.taskId) : null;
    if ("taskId" in about) return taskId === about.taskId;
    if (typeof args.projectId === "string" && ctx.db.normalizeId("projects", args.projectId) === about.projectId) return true;
    return taskId !== null && (await ctx.db.get("tasks", taskId))?.projectId === about.projectId;
  };
  const waiting = await ctx.db
    .query("proposals")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .collect();
  const found: { proposal: Doc<"proposals">; hasLeft: boolean }[] = [];
  for (const proposal of waiting) {
    if (proposal.area !== "tasks") continue;
    const args = asObject(JSON.parse(proposal.args));
    const hasLeft = "left" in about && about.left !== undefined && about.left.has(String(args.taskId));
    if (hasLeft || (await isAbout(args))) found.push({ proposal, hasLeft });
  }
  return found;
}

// Declines it for those who no longer see the Task, or for all once it is gone:
// a yes could not be carried out any more, and would tell the Parent who gives it
// that the Task is there. `by` is whose change it was. On one that just left the
// Project, nobody's stays: it was asked of a Task in there.
export async function declineAsksOn(ctx: MutationCtx, about: About, now: ShownTask | "gone", by: Doc<"members">, deciding?: Id<"proposals">): Promise<void> {
  for (const { proposal, hasLeft } of await asksOn(ctx, about)) {
    if (proposal._id === deciding) continue;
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

// Each kind below has it: what the Activity says of a Proposal is noted for the Family
// Meeting that the Task came of.
const noted: NonNullable<ProposalKind["noted"]> = async (ctx, { _id, args }, activityId) => {
  const { taskId } = asObject(JSON.parse(args));
  await noteAsk(ctx, _id, typeof taskId === "string" ? ctx.db.normalizeId("tasks", taskId) : null, activityId);
};

const add: ProposalKind<AddTask> = {
  area: "tasks",
  noted,
  operation: async (args, caller, ctx) => askAs(await requireViewer(ctx, caller), { ask: "add", assigneeId: args.assigneeId }),
  parse: (raw) => {
    const o = asObject(raw);
    const repeats = o.repeats === undefined || o.repeats === null ? undefined : parseRepeats(o.repeats);
    return { ...parseTask(o), shownTo: parseShownTo(o.shownTo), ...parsePlace(o), ...(repeats && { repeats }) };
  },
  check: async (ctx, args, caller) => void (await openToAdd(ctx, args, memberOf(caller).member)),
  summarize: async (args, ctx, caller) => {
    const { project, assignee } = await openToAdd(ctx, args, memberOf(caller).member);
    const parts = [
      `for ${assignee?.name ?? "Anyone"}`,
      ...(project ? [placeWords(project, args.sectionId)] : []),
      ...(args.dueDay === undefined ? [] : [dueWords(args)]),
      ...(args.repeats === undefined ? [] : [repeatsWords(args.repeats)]),
      ...(args.notes === undefined ? [] : [notesWords(args.notes)]),
      ...(args.subtasks.length === 0 ? [] : [subtasksWords(args.subtasks)]),
      ...(args.shownTo === "everyone" ? [] : [shownToWords(args.shownTo)]),
    ];
    return `Add the Task ${args.title} (${parts.join(", ")})`;
  },
  apply: async (ctx, args, proposer, deciding) => void (await addTask(ctx, args, proposer, deciding)),
};

async function addTask(ctx: MutationCtx, args: AddTask, proposer: Caller, deciding?: Id<"proposals">): Promise<Made> {
  const caller = memberOf(proposer);
  const { task, shown } = await insertTask(ctx, caller.member, args);
  // First, so that what is said of it next is noted there.
  if (deciding) await noteTaskOfAsk(ctx, deciding, task._id);
  return { taskId: task._id, said: await recordGiven(ctx, caller, task, shown, deciding) };
}

// The change "task.add", for the Family Meeting, which keeps what came of a line there: the
// Task, or the Proposal that waits for a Parent. No rule of it is another one.
export async function addForMeeting(ctx: MutationCtx, caller: Caller, args: unknown): Promise<Made> {
  let made: Made | undefined;
  const kept: ProposalKind<AddTask> = {
    ...add,
    apply: async (ctx, args, proposer) => void (made = await addTask(ctx, args, proposer)),
    noted: async (_, { _id }, activityId) => void (made = { proposalId: _id, said: [activityId] }),
  };
  await applyOrPropose(ctx, caller, "task.add", args, { "task.add": kept });
  return made!;
}

export const TOUCHED = "Somebody did something with this Task since, so it stays. You find it under Tasks";
export const ASK_FIRST = "A Parent has to say yes to this, so the Task stays. You can ask for it under Tasks";

// The Undo of whoever just added a Task: it goes if nobody did anything with it, a tick or
// a question to a Parent too, which make no version.
export async function takeBackAdded(ctx: MutationCtx, caller: Caller, taskId: string): Promise<void> {
  const { viewer, task } = await openTask(ctx, caller, taskId);
  if (task.ownerId !== viewer.memberId) throw new ConvexError(NO_SUCH_TASK);
  const openedAgain = (await isWanted(ctx, task._id)) ? [task._id] : [];
  if ((await untouchedOf(ctx, { taskIds: [task._id], openedAgain })).untouched.length === 0) throw new ConvexError(TOUCHED);
  const { status } = await applyOrPropose(ctx, caller, "task.delete", { taskId, version: task.version }, TASK_KINDS);
  // Whoever pressed reads that it is gone. With this nobody is asked either.
  if (status === "proposed") throw new ConvexError(ASK_FIRST);
}

// These Tasks become ones that a Child sees who did not. One that came of a Parents' Meeting
// has words that were written for the Parents, and so has the next one of it when it repeats:
// a Parent who shows it is told so first (meetingTasks.ts). A Child who shows what they see
// already hears nothing of it, and neither does the Parent who says yes to that.
//
// A Project has up to MAX_IN_PROJECT Tasks, and one change may ask the database 4,096 times
// at most: so each is asked about once.
export async function requireToldOf(ctx: MutationCtx, caller: Caller & { member: Doc<"members"> }, tasks: readonly Pick<Doc<"tasks">, "_id">[], was: ShownTask, shown: ShownTask, isTold = false): Promise<void> {
  if (isTold || caller.member.role !== "parent" || !isNewToAChild(await allMembers(ctx), was, shown)) return;
  await requireTold(ctx, tasks.map(({ _id }) => _id));
}

const CHANGED = "This Task changed since; look at it again";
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
  if (task.version !== args.version) throw new ConvexError(CHANGED);
  const projectId = args.projectId === undefined ? task.projectId : args.projectId;
  const place = projectId ? await placeInside(ctx, args, caller, opened, projectId) : await placeOutside(ctx, args, opened);
  return { ...opened, place, assignee: await assigneeOf(ctx, args.assigneeId, place.shown, task.assigneeId), repeats: await ruleAfter(ctx, args, task) };
}

const change: ProposalKind<ChangeTask> = {
  area: "tasks",
  noted,
  operation: async (args, caller, ctx) => {
    const { viewer, task } = await openTask(ctx, caller, args.taskId);
    return askAs(viewer, { ask: "change", ownerId: task.ownerId, assigneeId: task.assigneeId, newAssigneeId: args.assigneeId });
  },
  parse: (raw) => {
    const o = asObject(raw);
    const shownTo = o.shownTo === undefined || o.shownTo === null ? undefined : parseShownTo(o.shownTo);
    const place = o.projectId === null ? { projectId: null } : parsePlace(o);
    const repeats = o.repeats === undefined ? {} : { repeats: o.repeats === null ? null : parseRepeats(o.repeats) };
    return { ...parseTask(o), taskId: parseId(o.taskId, "taskId"), version: parseVersion(o.version), ...(shownTo && { shownTo }), ...place, ...repeats, ...(o.isTold === true && { isTold: true }) };
  },
  check: async (ctx, args, caller) => void (await openToChange(ctx, args, caller)),
  // It says each thing that changes, because the Parent reads nothing else.
  summarize: async (args, ctx, caller) => {
    const { task, shown: was, place, assignee, repeats } = await openToChange(ctx, args, caller);
    const { project, sectionId, shown } = place;
    const details = await detailsOf(ctx, task._id);
    const before = details?.subtasks ?? [];
    const parts = [
      ...(args.title === task.title ? [] : [`title ${args.title}`]),
      ...(assignee?._id === task.assigneeId ? [] : [`for ${assignee?.name ?? "Anyone"}`]),
      ...(sortAtOf(args) === sortAtOf({ ...task, doneAt: undefined }) && args.dueMinutes === task.dueMinutes && args.timeZone === task.timeZone ? [] : [dueWords(args)]),
      ...(repeats.rule?.every === repeats.was?.every && repeats.rule?.from === repeats.was?.from ? [] : [repeatsWords(repeats.rule)]),
      ...(args.notes === details?.notes ? [] : [notesWords(args.notes)]),
      ...(args.subtasks.length === before.length && args.subtasks.every((s, i) => s.id === before[i].id && s.title === before[i].title) ? [] : [subtasksWords(args.subtasks)]),
      ...(project?._id === task.projectId && sectionId === task.sectionId ? [] : [placeWords(project, sectionId)]),
      ...(shown.shownTo === was.shownTo ? [] : [shownToWords(shown.shownTo)]),
    ];
    return `Change the Task ${task.title}: ${parts.join(", ") || "nothing new"}`;
  },
  apply: async (ctx, args, proposer, deciding) => {
    const caller = memberOf(proposer);
    const { task, shown: was, place, assignee, repeats } = await openToChange(ctx, args, caller);
    const { project, sectionId, shown } = place;
    await requireToldOf(ctx, caller, [task], was, shown, args.isTold);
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
    await putRule(ctx, task._id, repeats);
    if (repeats.row && (!repeats.rule || project?._id !== task.projectId)) await noteDone(ctx, task, repeats.row);
    if (project?._id !== task.projectId || sectionId !== task.sectionId) await leavePlace(ctx, task);
    const now = (await ctx.db.get("tasks", task._id))!;
    if (project?._id !== task.projectId) await recount(ctx, task, now);
    if (project?._id !== task.projectId || shown.shownTo !== was.shownTo) await declineAsksOn(ctx, { taskId: task._id }, shown, caller.member, deciding);
    if (assignee?._id !== task.assigneeId) {
      await noteTaken(ctx, task);
      await recordGiven(ctx, caller, now, shown, deciding);
    }
    await noteDue(ctx, now);
  },
};

// On or off as asked, whatever it is now: of two people who tick at once, and of
// a tap that arrives twice, the second changes nothing. It leaves the version as
// it is, because an open form says nothing about ticks.
const tick: ProposalKind<TickTask> = {
  area: "tasks",
  noted,
  operation: async (args, caller, ctx) => {
    const { viewer, task } = await openTask(ctx, caller, args.taskId);
    return askAs(viewer, { ask: "tick", ownerId: task.ownerId, assigneeId: task.assigneeId });
  },
  parse: (raw) => {
    const o = asObject(raw);
    const subtaskId = optionalId(o.subtaskId, "subtaskId");
    if (typeof o.done !== "boolean") throw new ConvexError("done is yes or no");
    return { taskId: parseId(o.taskId, "taskId"), ...(subtaskId && { subtaskId }), done: o.done, ...(typeof o.dueDay === "number" && { dueDay: o.dueDay }), ...(typeof o.doneAt === "number" && { doneAt: o.doneAt }) };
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
      await touch(ctx, await repeatOf(ctx, task._id));
      return;
    }
    if ((task.status === "done") === args.done) return;
    const { member } = memberOf(proposer);
    if (args.done) return await finish(ctx, task, member);
    await forgetMade(ctx, task);
    await ctx.db.patch("tasks", task._id, { status: "open", doneAt: undefined, doneById: undefined, sortAt: sortAtOf({ ...task, doneAt: undefined }) });
    await recount(ctx, task, { projectId: task.projectId, status: "open" });
    await takeNextBack(ctx, task);
    await noteWanted(ctx, task);
    await noteWantedOf(ctx, task._id);
    await noteDue(ctx, { ...task, status: "open" });
  },
};

// With the next one of a Task that repeats, and with doneAt of the tick that this
// set, by which the page takes it back. Without it nothing changed: the tick is
// somebody else's.
export async function tickTask(ctx: MutationCtx, caller: Caller, raw: TickTask) {
  const { task: was } = await openTask(ctx, caller, raw.taskId);
  const { status } = await applyOrPropose(ctx, caller, "task.tick", raw);
  const { doneAt } = (await openTask(ctx, caller, raw.taskId)).task;
  return { status, next: await readNext(ctx, caller, raw.taskId), ...(doneAt !== undefined && doneAt !== was.doneAt && { doneAt }) };
}

async function finish(ctx: MutationCtx, task: Doc<"tasks">, by: Doc<"members">): Promise<void> {
  const doneAt = Date.now();
  await ctx.db.patch("tasks", task._id, { status: "done", doneAt, doneById: by._id, sortAt: sortAtOf({ ...task, doneAt }) });
  await recount(ctx, task, { projectId: task.projectId, status: "done" });
  await addNext(ctx, task, doneAt, by);
}

async function openSubtask(ctx: MutationCtx, args: TickTask, caller: Caller) {
  const { task } = await openTask(ctx, caller, args.taskId);
  const isAnotherDay = args.done && args.dueDay !== undefined && args.dueDay !== task.dueDay;
  // One that does not repeat, or is done, is the same one on any day.
  if (isAnotherDay && (await repeatOf(ctx, task._id))) throw new ConvexError(CHANGED);
  if (args.subtaskId === undefined) {
    if (!args.done && args.doneAt !== undefined && task.status === "done" && args.doneAt !== task.doneAt) throw new ConvexError(CHANGED);
    if (!args.done && (await isChoreNow(ctx, task))) throw new ConvexError("This Task is a Chore now. To have the Task back, a Parent deletes the Chore first");
    return { task };
  }
  const details = await detailsOf(ctx, task._id);
  const subtask = details?.subtasks.find((s) => s.id === args.subtaskId);
  if (!details || !subtask) throw new ConvexError("That subtask is gone");
  return { task, details, subtask };
}

// The Task that repeats, and the day on which it is due once it is skipped.
async function openToSkip(ctx: MutationCtx, args: SkipTask, caller: Caller) {
  const { task } = await openTask(ctx, caller, args.taskId);
  if (task.version !== args.version) throw new ConvexError(CHANGED);
  const repeat = await repeatOf(ctx, task._id);
  const rule = repeat && ruleOf(repeat);
  if (!rule || task.dueDay === undefined || task.status === "done") throw new ConvexError("This Task does not repeat, or it is done already");
  const dueDay = nextDay(rule, { dueDay: task.dueDay, dueMinutes: task.dueMinutes }, Date.now(), "skipped");
  if (dueDay === undefined) throw new ConvexError("There is no later day for this Task");
  return { task, dueDay };
}

// Leaves one out: the Task itself is the next one from then on, with no subtask
// ticked, and nothing counts as done. To delete only this one is the same.
const skip: ProposalKind<SkipTask> = {
  area: "tasks",
  noted,
  // Whoever may change it. One who only has to do it does not say that it is not
  // to be done this time.
  operation: async (args, caller, ctx) => {
    const { viewer, task } = await openTask(ctx, caller, args.taskId);
    return askAs(viewer, { ask: "change", ownerId: task.ownerId, assigneeId: task.assigneeId, newAssigneeId: task.assigneeId });
  },
  parse: (raw) => {
    const o = asObject(raw);
    return { taskId: parseId(o.taskId, "taskId"), version: parseVersion(o.version) };
  },
  check: async (ctx, args, caller) => void (await openToSkip(ctx, args, caller)),
  summarize: async (args, ctx, caller) => {
    const { task } = await openToSkip(ctx, args, caller);
    return `Skip the Task ${task.title} this time (${dueWords(task)})`;
  },
  apply: async (ctx, args, proposer, deciding) => {
    const { task, dueDay } = await openToSkip(ctx, args, proposer);
    // Above all a tick that waits: a yes to it would finish the next one.
    await declineAsksOn(ctx, { taskId: task._id }, "gone", memberOf(proposer).member, deciding);
    const details = task.subtasksDone > 0 ? await detailsOf(ctx, task._id) : null;
    if (details) await ctx.db.patch("taskDetails", details._id, { subtasks: details.subtasks.map((s) => ({ ...s, done: false })) });
    await ctx.db.patch("tasks", task._id, { dueDay, subtasksDone: 0, sortAt: sortAtOf({ dueDay, dueMinutes: task.dueMinutes }), version: task.version + 1 });
    await noteDue(ctx, { ...task, dueDay });
  },
};

async function openToDelete(ctx: MutationCtx, args: DeleteTask, caller: Caller) {
  const opened = await openTask(ctx, caller, args.taskId);
  const { task } = opened;
  if (task.version !== args.version) throw new ConvexError(CHANGED);
  const repeat = await repeatOf(ctx, task._id);
  const endsRepeat = task.status === "open" && repeat !== null && ruleOf(repeat) !== undefined;
  if (endsRepeat && !args.andAllToCome) throw new ConvexError("This Task repeats. Load the page again, then say whether all to come go too");
  // Somebody finished it meanwhile: this would delete the done one, and all to
  // come would stay.
  if (args.andAllToCome && !endsRepeat) throw new ConvexError(CHANGED);
  return { ...opened, what: `the Task ${task.title}${endsRepeat ? " and all to come" : ""}` };
}

const remove: ProposalKind<DeleteTask> = {
  area: "tasks",
  noted,
  operation: async (args, caller, ctx) => {
    const { viewer, task } = await openTask(ctx, caller, args.taskId);
    return askAs(viewer, { ask: "delete", ownerId: task.ownerId, assigneeId: task.assigneeId });
  },
  parse: (raw) => {
    const o = asObject(raw);
    return { taskId: parseId(o.taskId, "taskId"), version: parseVersion(o.version), ...(o.andAllToCome === true && { andAllToCome: true }) };
  },
  check: async (ctx, args, caller) => void (await openToDelete(ctx, args, caller)),
  summarize: async (args, ctx, caller) => `Delete ${(await openToDelete(ctx, args, caller)).what}`,
  apply: async (ctx, args, proposer, deciding) => {
    const { task, shown, what } = await openToDelete(ctx, args, proposer);
    await deleteTask(ctx, task);
    await declineAsksOn(ctx, { taskId: task._id }, "gone", memberOf(proposer).member, deciding);
    await record(ctx, proposer, task, shown, task.assigneeId, `deleted ${what}`);
  },
};

export const TASK_KINDS = {
  "task.add": add,
  "task.change": change,
  "task.tick": tick,
  "task.skip": skip,
  "task.delete": remove,
} satisfies Record<string, ProposalKind<any>>;

// What the Activity says of a Task, without its title and without any other word that
// somebody wrote about it: each form that a change above is summed up in.
const FORMS: [RegExp, string][] = [
  [/^(gave .+?|Add|Change|Finish|Delete|deleted) the Task .*$/s, "$1 a Task"],
  [/^Open the Task .*$/s, "Open a Task again"],
  [/^Skip the Task .*$/s, "Skip a Task this time"],
  [/^(Tick|Untick) “.*$/s, "$1 a part of a Task"],
];
const withoutWords = (summary: string): string => FORMS.reduce((said, [form, plain]) => said.replace(form, plain), summary);

// The Family keeps no words of what these came of. So each Task goes, by the rule of
// "task.delete", and so does whatever has its title: each Proposal for it or about it, and
// its name in the Activity. Of one that was deleted before, or that is Private now and stays,
// the same goes but for a question that still waits for a Parent.
export async function forgetForMeeting(ctx: MutationCtx, caller: Caller, made: readonly Partial<Pick<CameAt, "taskId" | "proposalId" | "said" | "asks">>[]): Promise<void> {
  const quietly: ProposalKind<DeleteTask> = {
    ...remove,
    apply: async (ctx, args, proposer) => {
      const { task, shown } = await openToDelete(ctx, args, proposer);
      for (const { proposal } of await asksOn(ctx, { taskId: task._id })) await ctx.db.delete("proposals", proposal._id);
      await deleteTask(ctx, task);
      await record(ctx, proposer, task, shown, undefined, "deleted a Task of which the Family keeps no words");
    },
  };
  for (const { taskId, proposalId, said = [], asks = [] } of made) {
    const task = taskId && (await ctx.db.get("tasks", taskId));
    const repeat = task && task.status === "open" ? await repeatOf(ctx, task._id) : null;
    if (task) await applyOrPropose(ctx, caller, "task.delete", { taskId, version: task.version, ...(repeat && ruleOf(repeat) && { andAllToCome: true }) }, { "task.delete": quietly });
    if (proposalId && (await ctx.db.get("proposals", proposalId))) await ctx.db.delete("proposals", proposalId);
    for (const id of asks) {
      const ask = await ctx.db.get("proposals", id);
      if (ask && ask.status !== "pending") await ctx.db.delete("proposals", id);
    }
    for (const id of said) await rewordSummary(ctx, id, withoutWords);
  }
}

// What a full Meeting knows nothing of any more (makeRoomForTask): the words go, as nobody
// could find them later. Whoever asked a Parent keeps the answer, as the Activity does.
export async function forgetWordsOf(ctx: MutationCtx, made: readonly Partial<Pick<CameAt, "proposalId" | "said" | "asks">>[]): Promise<void> {
  for (const { proposalId, said = [], asks = [] } of made) {
    for (const id of new Set([...(proposalId ? [proposalId] : []), ...asks])) {
      const ask = await ctx.db.get("proposals", id);
      if (ask && ask.status !== "pending") await ctx.db.patch("proposals", id, { args: EMPTIED_ARGS, summary: withoutWords(ask.summary) });
    }
    for (const id of said) await rewordSummary(ctx, id, withoutWords);
  }
}

// --- A move on the board. -----------------------------------------------------
//
// To another section of its Project, to a place beside another Task, or both. The
// same people see the Task before and after. It is no kind of change for a
// Proposal: a question about a place is an old one by the time that a Parent reads
// it, and each would be a notice. Whoever may not move a Task can still ask for
// another section with its form. Nobody is told of a move, and the Activity has
// none, as it has none of a change to a Task.

export async function moveTaskIn(ctx: MutationCtx, asking: Caller, raw: unknown): Promise<void> {
  const args = parseMove(raw);
  const { viewer, project } = await openProject(ctx, asking, args.projectId);
  await requireAccess(ctx, asking, "tasks", "doOwn");
  const id = ctx.db.normalizeId("tasks", args.taskId);
  const task = id && (await ctx.db.get("tasks", id));
  if (!task || task.projectId !== project._id) throw new ConvexError("This Task is not in this Project any more");
  if (decideTask(viewer, { ask: "move", ...task, projectOwnerId: project.ownerId }) !== "allow") throw new ConvexError("This Task is not yours to move");
  if (task.status !== "open") throw new ConvexError("This Task is done by now. Open it again to move it");
  const sectionId = args.sectionId === undefined ? task.sectionId : (args.sectionId ?? undefined);
  requireSection(project, sectionId);
  const isElsewhere = sectionId !== task.sectionId;
  if (isElsewhere) {
    await leavePlace(ctx, task);
    // A form that is open on it says the section, and would put it back.
    await ctx.db.patch("tasks", task._id, { sectionId, version: task.version + 1 });
  }
  if (!args.beside) return;
  const there = await standingIn(ctx, project._id, sectionId);
  const { isNew } = await giveOrder(ctx, { projectId: project._id, sectionId: sectionId ?? "" }, there, task._id, args.beside, args.timeZone);
  // A new place is no word of the Task, so its version stays, and no form is told
  // of it. But somebody did something with it, so it stays when a list is taken
  // back, or the tick that it came of. Any other change makes a second version.
  if (isElsewhere || !isNew || task.version > 1) return;
  await touch(ctx, await repeatOf(ctx, task._id));
  await noteWanted(ctx, task);
}

// --- A Task that becomes a Chore. -----------------------------------------------
//
// A Parent's alone, so it is no kind of change for a Proposal. The Chore is there and
// the Task is done, in one change, or neither, so whoever presses twice or second
// finds no open Task. The Chore is open: its Points are earned when a Parent confirms
// it, as with every other one, and never by this.

export async function makeChore(ctx: MutationCtx, asking: Caller, raw: unknown): Promise<void> {
  const { member } = await requireParentViewer(ctx, asking);
  const { taskId, version, shownTo } = parseMakeChore(raw);
  const { task, project, shown } = await openTask(ctx, asking, taskId);
  if (await isChoreNow(ctx, task)) throw new ConvexError("This Task is a Chore already. You find it under Chores");
  const assignee = task.assigneeId && (await ctx.db.get("members", task.assigneeId));
  const whyNot = await whyNotAChore(ctx, task, assignee, project);
  if (whyNot) throw whyNot;
  // The Parent was asked about whoever sees the Chore and did not see the Task.
  if (task.version !== version || shown.shownTo !== shownTo) throw new ConvexError(CHANGED);
  const choreId = await addChore(ctx, { ...parseFields({ ...asObject(raw), repeats: "never" }), assigneeId: task.assigneeId }, asking);
  await finish(ctx, task, member);
  // Once the Task is open again, a press from before this makes no second Chore.
  await ctx.db.patch("tasks", task._id, { version: task.version + 1 });
  await noteMade(ctx, task._id, choreId);
  // Above all a tick that waits: the Child did the Task before it was a Chore.
  await declineAsksOn(ctx, { taskId: task._id }, "gone", member);
}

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

// How many of the keys that are kept as long as a Member stays go in one run, of each
// kind: such a row is short, and one run may read 32,000 and write 16,000.
export const KEYS_AT_ONCE = 1000;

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
  // `each` counts for how much one of them asks the database.
  const some = async (tasks: { take: (n: number) => Promise<Doc<"tasks">[]> }, what: Partial<Doc<"tasks">>, each = 1) => {
    if (room <= 0) return [];
    const found = await tasks.take(Math.ceil(room / each));
    for (const task of found) await ctx.db.patch("tasks", task._id, { ...what, version: task.version + 1 });
    await noteDue(ctx, ...found.map((task) => ({ ...task, ...what })));
    room -= found.length * each;
    return found;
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
  const given = await some(
    owned().withIndex("by_assignee_status_sort", (q) => q.eq("assigneeId", member._id)),
    { assigneeId: undefined },
    2,
  );
  for (const { _id } of given) await forgetTask(ctx, _id);
  if (room > 0) await forgetSomeTasks(ctx, member._id);
  return room;
}

// Deletes what a Member who leaves still owns in no Project, some at a time.
// Nobody sees the rest from the moment that the Member is gone (maySeeTask).
export async function forgetSomeTasks(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const tasks = ctx.db.query("tasks").withIndex("by_owner_project_shown_status_sort", (q) => q.eq("ownerId", memberId).eq("projectId", undefined));
  if (await deleteSome(ctx, tasks)) await ctx.scheduler.runAfter(0, internal.members.forgetTasks, { memberId });
}
