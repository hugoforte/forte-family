// Projects (glossary): the only code that writes them. As in tasks.ts, every
// change is a kind of change for applyOrPropose and opens its Project through
// taskAccess.ts first, as whoever asks for it.
//
// Who sees a Project sees each Task in it, so a change of one is a change of the
// other. Nothing here is said of a Project to those who cannot see it: no line in
// the Activity that names it, and no refusal of its own.
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { allMembers } from "../members";
import { requireAccess, type Caller } from "./access";
import { recordChangeIn } from "./activity";
import { asObject, optionalId, parseId, parseVersion } from "./parse";
import type { ProposalKind } from "./proposals";
import { goesWithItsOwner, goneOwners, holdsOthers, leavingFrom, openProject, requireViewer } from "./taskAccess";
import { forgetOrders, leavePlaces } from "./taskOrders";
import { noteDue } from "./taskReminders";
import { askAsProject, decideProject, isOwnersAlone, markOf, markOfWords, MAX_OPEN_PROJECTS, mayChooseWhoSees, parseProject, parseShownTo, whoSees, type ProjectFields, type SectionInput, type ShownTask, type TaskShownTo } from "./taskRules";
import { forgetSeries } from "./taskSeries";
import { declineAsksOn, deleteSome, memberOf, PROJECT_AS_TASKS, RELEASED_AT_ONCE, releaseTasksOf, requireToldOf, shownToWords, type Leaver } from "./tasks";

// The caller's part of each change. shownTo is absent in a change by someone who
// does not say who sees the Project.
export type AddProject = ProjectFields & { shownTo: TaskShownTo };
// The Tasks that a question to the caller was about: how many, and which ones
// (markOf). One that came in since is in no version of the Project, and when
// another one went meanwhile, the number is still the same.
type Told = { tasks: number; which?: string };
// With another shownTo, those that others see from then on, or no longer. With isTold the
// caller knows that some came of a Parents' Meeting (requireToldOf in tasks.ts), and read
// them when `words` was the mark of what they all said (markOfWords).
export type ChangeProject = ProjectFields & { projectId: string; version: number; shownTo?: TaskShownTo; isTold?: boolean; words?: string } & Partial<Told>;
export type FinishProject = { projectId: string; finished: boolean };
// Those that go with it.
export type DeleteProject = { projectId: string; version: number } & Told;

const CHANGED = "This Project changed since; look at it again";
export const sectionsWords = (sections: readonly { name: string }[]) => (sections.length === 0 ? "no sections" : `sections “${sections.map((s) => s.name).join(", ")}”`);
const countOf = (project: Doc<"projects">) => project.openCount + project.doneCount;
function parseTold({ tasks, which }: Record<string, unknown>): Told {
  if (!Number.isInteger(tasks)) throw new ConvexError("tasks is a number");
  return { tasks: tasks as number, ...(typeof which === "string" && { which }) };
}

const tasksIn = async (ctx: MutationCtx, { _id }: Doc<"projects">): Promise<Doc<"tasks">[]> =>
  await ctx.db
    .query("tasks")
    .withIndex("by_project_status_sort", (q) => q.eq("projectId", _id))
    .collect();

// Refuses a change that was agreed to for other Tasks than those that are there.
// The Parent who is `deciding` a Proposal cannot make it right by a second look:
// it says for good which Tasks it was asked for.
async function requireSameTasks(ctx: MutationCtx, project: Doc<"projects">, { tasks, which }: Partial<Told>, deciding?: Id<"proposals">): Promise<void> {
  const isCount = countOf(project) === tasks;
  if (isCount && tasks === 0) return;
  if (isCount && which !== undefined) {
    const there = await tasksIn(ctx, project);
    if (which === markOf(there.map((task) => task._id))) return;
  }
  if (deciding) throw new ConvexError("There are other Tasks in this Project than when this was asked; decline it instead, and it can be asked again");
  // From a page of a version that said only how many.
  if (isCount && which === undefined) throw new ConvexError("The app was updated since. Load the page again, then ask for it once more");
  throw new ConvexError(CHANGED);
}
export const tasksWords = (count: number) => (count === 1 ? "1 Task" : `${count} Tasks`);
const withTasks = (count: number) => (count === 0 ? "" : ` with its ${tasksWords(count)}`);

// A line in the Activity, which both Parents read, so there is none about a
// Project that its Owner alone sees.
export async function record(ctx: MutationCtx, caller: Caller, shown: ShownTask, summary: string): Promise<void> {
  if (!isOwnersAlone(shown)) await recordChangeIn(ctx, "tasks", "project.changed", caller, undefined, summary);
}

// Room for one more open Project of this Owner.
export async function requireRoom(ctx: MutationCtx, ownerId: Id<"members">): Promise<void> {
  const open = await ctx.db
    .query("projects")
    .withIndex("by_owner_status_finished", (q) => q.eq("ownerId", ownerId).eq("status", "open"))
    .take(MAX_OPEN_PROJECTS);
  if (open.length >= MAX_OPEN_PROJECTS) throw new ConvexError(`One Member has at most ${MAX_OPEN_PROJECTS} open Projects. Finish or delete some first`);
}

// A section that was there keeps its id, by which its Tasks know it.
export function sectionsFrom(typed: readonly SectionInput[], before: Doc<"projects">["sections"]): Doc<"projects">["sections"] {
  const left = new Set(before.map((s) => s.id));
  return typed.map(({ id, name }) => ({ id: id !== undefined && left.delete(id) ? id : Math.random().toString(36).slice(2, 12), name }));
}

export async function insertProject(ctx: MutationCtx, owner: Doc<"members">, { name, color, sections, shownTo }: AddProject): Promise<Doc<"projects">> {
  await requireRoom(ctx, owner._id);
  const projectId = await ctx.db.insert("projects", {
    name,
    ownerId: owner._id,
    shownTo,
    color,
    sections: sectionsFrom(sections, []),
    status: "open",
    openCount: 0,
    doneCount: 0,
    version: 1,
  });
  return (await ctx.db.get("projects", projectId))!;
}

// Whether there is any at all, for the made-up Family (seed.ts), and nobody else.
export const areThereProjects = async (ctx: MutationCtx): Promise<boolean> => (await ctx.db.query("projects").first()) !== null;

// The Project goes at once, and with it every Task in it from everyone's sight.
// The Tasks themselves are deleted right after, some at a time.
async function deleteProject(ctx: MutationCtx, projectId: Id<"projects">): Promise<void> {
  await ctx.db.delete("projects", projectId);
  await forgetOrders(ctx, projectId);
  await forgetSeries(ctx, projectId);
  await ctx.scheduler.runAfter(0, internal.projects.sweep, { projectId });
}

export async function sweepProject(ctx: MutationCtx, projectId: Id<"projects">): Promise<void> {
  if (await ctx.db.get("projects", projectId)) throw new Error("This Project is still there: its Tasks stay");
  const tasks = ctx.db.query("tasks").withIndex("by_project_status_sort", (q) => q.eq("projectId", projectId));
  if (await deleteSome(ctx, tasks)) await ctx.scheduler.runAfter(0, internal.projects.sweep, { projectId });
}

// --- The kinds of change. -----------------------------------------------------

const add: ProposalKind<AddProject> = {
  area: "tasks",
  operation: async (_, caller, ctx) => askAsProject(await requireViewer(ctx, caller), { ask: "add" }),
  parse: (raw) => {
    const o = asObject(raw);
    return { ...parseProject(o), shownTo: parseShownTo(o.shownTo) };
  },
  check: async (ctx, _, caller) => await requireRoom(ctx, memberOf(caller).member._id),
  summarize: (args) => `Add the Project ${args.name} (${[...(args.sections.length === 0 ? [] : [sectionsWords(args.sections)]), shownToWords(args.shownTo)].join(", ")})`,
  apply: async (ctx, args, proposer) => {
    const { member } = memberOf(proposer);
    const project = await insertProject(ctx, member, args);
    await record(ctx, proposer, { ...project, ownerRole: member.role }, `added the Project ${project.name}`);
  },
};

// The Project as the caller saw it when they gave its version, and who sees it
// after the change.
async function openToChange(ctx: MutationCtx, args: ChangeProject, caller: Caller, deciding?: Id<"proposals">) {
  const opened = await openProject(ctx, caller, args.projectId);
  const { viewer, project, shown: was } = opened;
  if (project.version !== args.version) throw new ConvexError(CHANGED);
  const shown = { ...was, shownTo: args.shownTo ?? project.shownTo };
  if (shown.shownTo !== project.shownTo) {
    if (!mayChooseWhoSees(viewer, was)) throw new ConvexError("Only the Owner says who sees this Project");
    await requireSameTasks(ctx, project, args, deciding);
  }
  const seenBy = whoSees(await allMembers(ctx), shown).map((m) => m._id);
  return { ...opened, was, shown, seenBy, leaving: shown.shownTo === project.shownTo ? [] : await leavingFrom(ctx, project, was.ownerRole, seenBy) };
}

type Leaving = Awaited<ReturnType<typeof leavingFrom>>;

// Whoever added a Task keeps it when they no longer see the Project: it goes out
// and is a Task of its own, with all but its section. Its author and the Parents
// see it from then on. None of them is new, because a Project that somebody can
// lose was seen by the Parents, and no other Child sees it, from whom the Project
// was just taken. Whom it was given to keeps it only if they see it so.
//
// A Parent reads in the Activity that theirs left, which their own list says too.
// The line does not name the Project, or say that it is still there. A Child
// reads no Activity, so of a Child's there is no line.
async function takeOut(ctx: MutationCtx, caller: Caller & { member: Doc<"members"> }, project: Doc<"projects">, leaving: Leaving): Promise<ReadonlySet<string>> {
  const members = await allMembers(ctx);
  const left = leaving.flatMap(({ tasks }) => tasks);
  for (const { author, tasks } of leaving) {
    const shownTo = author.role === "child" ? "owner" : "parents";
    const seenBy = whoSees(members, { ownerId: author._id, ownerRole: author.role, shownTo }).map((m) => m._id);
    const now = tasks.map((task) => ({
      ...task,
      projectId: undefined,
      sectionId: undefined,
      shownTo,
      assigneeId: task.assigneeId && seenBy.includes(task.assigneeId) ? task.assigneeId : undefined,
      version: task.version + 1,
    }));
    for (const { _id, projectId, sectionId, assigneeId, version } of now) await ctx.db.patch("tasks", _id, { projectId, sectionId, shownTo, assigneeId, version });
    await noteDue(ctx, ...now);
    if (author.role === "parent" && author._id !== caller.member._id) {
      await recordChangeIn(ctx, "tasks", "project.changed", caller, author._id, `took ${tasksWords(tasks.length)} that ${author.name} added out of a Project. ${author.name} still has ${tasks.length === 1 ? "it" : "them"}`);
    }
  }
  const open = left.filter((task) => task.status === "open").length;
  const ids = new Set(left.map((task) => task._id));
  if (left.length > 0) {
    await ctx.db.patch("projects", project._id, { openCount: project.openCount - open, doneCount: project.doneCount - (left.length - open) });
    await leavePlaces(ctx, project._id, ids);
  }
  return ids;
}

const change: ProposalKind<ChangeProject> = {
  area: "tasks",
  operation: async (args, caller, ctx) => {
    const { viewer, project } = await openProject(ctx, caller, args.projectId);
    const { ownerId, shownTo } = project;
    if (args.shownTo === undefined || args.shownTo === shownTo) return askAsProject(viewer, { ask: "change", ownerId });
    return askAsProject(viewer, { ask: "show", ownerId, holdsOthers: await holdsOthers(ctx, viewer, project) });
  },
  parse: (raw) => {
    const o = asObject(raw);
    const shownTo = o.shownTo === undefined || o.shownTo === null ? undefined : parseShownTo(o.shownTo);
    const told = o.tasks === undefined || o.tasks === null ? {} : parseTold(o);
    return { ...parseProject(o), projectId: parseId(o.projectId, "projectId"), version: parseVersion(o.version), ...(shownTo && { shownTo }), ...told, ...(o.isTold === true && { isTold: true }), ...(typeof o.words === "string" && { words: o.words }) };
  },
  check: async (ctx, args, caller) => void (await openToChange(ctx, args, caller)),
  // It says each thing that changes, because the Parent reads nothing else.
  summarize: async (args, ctx, caller) => {
    const { project, shown, leaving } = await openToChange(ctx, args, caller);
    const { sections } = project;
    const stay = countOf(project) - leaving.flatMap(({ tasks }) => tasks).length;
    const parts = [
      ...(args.name === project.name ? [] : [`name ${args.name}`]),
      ...(args.color === project.color ? [] : [`color ${args.color}`]),
      ...(args.sections.length === sections.length && args.sections.every((s, i) => s.id === sections[i].id && s.name === sections[i].name) ? [] : [sectionsWords(args.sections)]),
      ...(shown.shownTo === project.shownTo ? [] : [`${shownToWords(shown.shownTo)}${withTasks(stay)}`]),
      ...leaving.map(({ author, tasks }) => `without ${tasksWords(tasks.length)} that ${author.name} added and keeps`),
    ];
    return `Change the Project ${project.name}: ${parts.join(", ") || "nothing new"}`;
  },
  apply: async (ctx, args, proposer, deciding) => {
    const { project, was, shown, seenBy, leaving } = await openToChange(ctx, args, proposer, deciding);
    const caller = memberOf(proposer);
    const sections = sectionsFrom(args.sections, project.sections);
    const isShownAnew = shown.shownTo !== project.shownTo;
    if (isShownAnew) {
      const tasks = await tasksIn(ctx, project);
      // A yes to other words than those that are there is none: a change to a Task makes no
      // version of its Project.
      await requireToldOf(ctx, caller, tasks, was, shown, args.isTold && args.words === markOfWords(tasks));
    }
    await ctx.db.patch("projects", project._id, { name: args.name, color: args.color, sections, shownTo: shown.shownTo, version: project.version + 1 });
    const left = await takeOut(ctx, caller, project, leaving);
    const isGone = (sectionId: string) => sectionId !== "" && !sections.some(({ id }) => id === sectionId);
    if (isShownAnew || project.sections.some(({ id }) => isGone(id))) {
      await settleTasksIn(ctx, project, sections, seenBy);
      await forgetOrders(ctx, project._id, isGone);
    }
    if (isShownAnew) await declineAsksOn(ctx, { projectId: project._id, left }, shown, caller.member, deciding);
  },
};

// What a change of the Project does to the Tasks that stay in it. One of a
// section that is gone is in none, and what was given to someone who does not see
// the Project any more is Anyone's. The version of a Task counts only the second:
// a form that is open on one of a section that went is told so when it is saved.
async function settleTasksIn(ctx: MutationCtx, project: Doc<"projects">, sections: Doc<"projects">["sections"], seenBy: readonly Id<"members">[]): Promise<void> {
  for (const task of await tasksIn(ctx, project)) {
    const isTaken = task.assigneeId !== undefined && !seenBy.includes(task.assigneeId);
    const isOutOfSection = task.sectionId !== undefined && !sections.some((s) => s.id === task.sectionId);
    if (!isTaken && !isOutOfSection) continue;
    await ctx.db.patch("tasks", task._id, {
      ...(isTaken && { assigneeId: undefined, version: task.version + 1 }),
      ...(isOutOfSection && { sectionId: undefined }),
    });
  }
}

// Finished or open as asked, whatever it is now, as a tick is.
async function openToFinish(ctx: MutationCtx, args: FinishProject, caller: Caller) {
  const opened = await openProject(ctx, caller, args.projectId);
  const { viewer, project, shown } = opened;
  const isNew = (project.status === "finished") !== args.finished;
  // Anyone else is not told that there is no room: it would say how many
  // Projects the Owner keeps.
  if (isNew && !args.finished && mayChooseWhoSees(viewer, shown)) await requireRoom(ctx, project.ownerId);
  return { ...opened, isNew };
}

const finish: ProposalKind<FinishProject> = {
  area: "tasks",
  operation: async (args, caller, ctx) => {
    const { viewer, project } = await openProject(ctx, caller, args.projectId);
    return askAsProject(viewer, { ask: "finish", ownerId: project.ownerId });
  },
  parse: (raw) => {
    const o = asObject(raw);
    if (typeof o.finished !== "boolean") throw new ConvexError("finished is yes or no");
    return { projectId: parseId(o.projectId, "projectId"), finished: o.finished };
  },
  check: async (ctx, args, caller) => void (await openToFinish(ctx, args, caller)),
  summarize: async (args, ctx, caller) => {
    const { project } = await openToFinish(ctx, args, caller);
    return args.finished ? `Finish the Project ${project.name}` : `Open the Project ${project.name} again`;
  },
  apply: async (ctx, args, proposer) => {
    const { project, shown, isNew } = await openToFinish(ctx, args, proposer);
    if (!isNew) return;
    await ctx.db.patch("projects", project._id, args.finished ? { status: "finished", finishedAt: Date.now() } : { status: "open", finishedAt: undefined });
    await record(ctx, proposer, shown, args.finished ? `finished the Project ${project.name}` : `opened the Project ${project.name} again`);
  },
};

// The caller agreed to delete these Tasks, and no others.
async function openToDelete(ctx: MutationCtx, args: DeleteProject, caller: Caller, deciding?: Id<"proposals">) {
  const opened = await openProject(ctx, caller, args.projectId);
  if (opened.project.version !== args.version) throw new ConvexError(CHANGED);
  await requireSameTasks(ctx, opened.project, args, deciding);
  return opened;
}

const remove: ProposalKind<DeleteProject> = {
  area: "tasks",
  operation: async (args, caller, ctx) => {
    const { viewer, project } = await openProject(ctx, caller, args.projectId);
    return askAsProject(viewer, { ask: "delete", ownerId: project.ownerId, holdsOthers: await holdsOthers(ctx, viewer, project) });
  },
  parse: (raw) => {
    const o = asObject(raw);
    return { projectId: parseId(o.projectId, "projectId"), version: parseVersion(o.version), ...parseTold(o) };
  },
  check: async (ctx, args, caller) => void (await openToDelete(ctx, args, caller)),
  summarize: async (args, ctx, caller) => `Delete the Project ${(await openToDelete(ctx, args, caller)).project.name}${withTasks(args.tasks)}`,
  apply: async (ctx, args, proposer, deciding) => {
    const { project, shown } = await openToDelete(ctx, args, proposer, deciding);
    // While its Tasks still say which Project they are in.
    await declineAsksOn(ctx, { projectId: project._id }, "gone", memberOf(proposer).member, deciding);
    await deleteProject(ctx, project._id);
    await record(ctx, proposer, shown, `deleted the Project ${project.name}${withTasks(args.tasks)}`);
  },
};

export const PROJECT_KINDS = {
  "project.add": add,
  "project.change": change,
  "project.finish": finish,
  "project.delete": remove,
} satisfies Record<string, ProposalKind<any>>;

// A section stands by due day again: the order that the Family gave it is gone for
// good. That is more than a move, so it is for whoever may change the Project, and
// it is no Proposal either.
export async function sortSectionByDay(ctx: MutationCtx, asking: Caller, raw: unknown): Promise<void> {
  const o = asObject(raw);
  const { viewer, project } = await openProject(ctx, asking, parseId(o.projectId, "projectId"));
  await requireAccess(ctx, asking, "tasks", "doOwn");
  if (decideProject(viewer, { ask: "change", ownerId: project.ownerId }) !== "allow") throw new ConvexError("Only a Parent, or whoever added this Project, does this");
  const asked = optionalId(o.sectionId, "sectionId") ?? "";
  await forgetOrders(ctx, project._id, (sectionId) => sectionId === asked);
}

// What Members who are gone too added to a Project that goes, and what was not given away
// yet, is this Parent's, who sees that Project. So it stays (leavingFrom).
async function takeOver(ctx: MutationCtx, projectId: Id<"projects">, gone: readonly Id<"members">[], parent: Doc<"members">): Promise<void> {
  for (const ownerId of gone) {
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_owner_project_status_sort", (q) => q.eq("ownerId", ownerId).eq("projectId", projectId))
      .collect();
    for (const { _id } of tasks) await ctx.db.patch("tasks", _id, { ownerId: parent._id });
  }
}

// A Member leaves: their Private Projects go with them, with their Tasks in them,
// and what they shared becomes the Projects of the Parent who removes them. Gives
// back what is left of the room, as releaseTasksOf in tasks.ts does.
export async function releaseProjectsOf(ctx: MutationCtx, member: Leaver, parent: Doc<"members">, room = RELEASED_AT_ONCE): Promise<number> {
  const owned = await ctx.db
    .query("projects")
    .withIndex("by_owner_status_finished", (q) => q.eq("ownerId", member._id))
    .take(Math.ceil(room / PROJECT_AS_TASKS));
  const others = owned.length > 0 ? (await goneOwners(ctx)).filter((id) => id !== member._id) : [];
  for (const project of owned) {
    if (room <= 0) break;
    room -= PROJECT_AS_TASKS;
    if (goesWithItsOwner(project)) {
      // One that this Parent never saw goes with all that is in it.
      if (whoSees([parent], { ...project, ownerRole: member.role }).length > 0) await takeOver(ctx, project._id, others, parent);
      // What the Parents added to a Child's stays theirs.
      const leaving = await leavingFrom(ctx, project, member.role, [member._id]);
      const left = await takeOut(ctx, { kind: "member", member: parent }, project, leaving);
      room -= left.size;
      await deleteProject(ctx, project._id);
    } else await ctx.db.patch("projects", project._id, { ownerId: parent._id, version: project.version + 1 });
  }
  return room;
}

// All that a Member leaves behind, some at a time: Convex stops a run that
// changes too much, and nobody may have too much to be removed. Until the rest is
// done it is seen by no more people than before, and has no Owner.
export async function releaseAllOf(ctx: MutationCtx, member: Leaver, parent: Doc<"members">): Promise<void> {
  const room = await releaseTasksOf(ctx, member, parent, await releaseProjectsOf(ctx, member, parent));
  if (room <= 0) await ctx.scheduler.runAfter(0, internal.members.releaseRest, { memberId: member._id, role: member.role, parentId: parent._id });
}
