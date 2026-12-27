// Projects (glossary): the only code that writes them. As in tasks.ts, every
// change is a kind of change for applyOrPropose and opens its Project through
// taskAccess.ts first, as whoever asks for it.
//
// Who sees a Project sees each Task in it, so a change of one is a change of the
// other. Nothing here is said to those who cannot see the Project: no line in
// the Activity, and no refusal of its own.
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { allMembers } from "../members";
import type { Caller } from "./access";
import { recordChangeIn } from "./activity";
import { asObject, parseId, parseVersion } from "./parse";
import type { ProposalKind } from "./proposals";
import { goesWithItsOwner, holdsOthers, openProject, requireViewer } from "./taskAccess";
import { askAsProject, isOwnersAlone, MAX_OPEN_PROJECTS, mayChooseWhoSees, parseProject, parseShownTo, whoSees, type ProjectFields, type SectionInput, type ShownTask, type TaskShownTo } from "./taskRules";
import { declineAsksOn, deleteSome, memberOf, shownToWords } from "./tasks";

// The caller's part of each change. shownTo is absent in a change by someone who
// does not say who sees the Project.
export type AddProject = ProjectFields & { shownTo: TaskShownTo };
// With another shownTo, tasks is how many Tasks the caller was told that others
// see from then on, or no longer: a Task that came in since is in no version.
export type ChangeProject = ProjectFields & { projectId: string; version: number; shownTo?: TaskShownTo; tasks?: number };
export type FinishProject = { projectId: string; finished: boolean };
// How many Tasks the caller was told that go with it.
export type DeleteProject = { projectId: string; version: number; tasks: number };

const CHANGED = "This Project changed since; look at it again";
const sectionsWords = (sections: readonly { name: string }[]) => (sections.length === 0 ? "no sections" : `sections “${sections.map((s) => s.name).join(", ")}”`);
const countOf = (project: Doc<"projects">) => project.openCount + project.doneCount;
function parseCount(raw: unknown): number {
  if (!Number.isInteger(raw)) throw new ConvexError("tasks is a number");
  return raw as number;
}
const withTasks = (count: number) => (count === 0 ? "" : ` with its ${count === 1 ? "1 Task" : `${count} Tasks`}`);

// A line in the Activity, which both Parents read, so there is none about a
// Project that its Owner alone sees.
async function record(ctx: MutationCtx, caller: Caller, shown: ShownTask, summary: string): Promise<void> {
  if (!isOwnersAlone(shown)) await recordChangeIn(ctx, "tasks", "project.changed", caller, undefined, summary);
}

// Room for one more open Project of this Owner.
async function requireRoom(ctx: MutationCtx, ownerId: Id<"members">): Promise<void> {
  const open = await ctx.db
    .query("projects")
    .withIndex("by_owner_status_finished", (q) => q.eq("ownerId", ownerId).eq("status", "open"))
    .take(MAX_OPEN_PROJECTS);
  if (open.length >= MAX_OPEN_PROJECTS) throw new ConvexError(`One Member has at most ${MAX_OPEN_PROJECTS} open Projects. Finish or delete some first`);
}

// A section that was there keeps its id, by which its Tasks know it.
function sectionsFrom(typed: readonly SectionInput[], before: Doc<"projects">["sections"]): Doc<"projects">["sections"] {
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
async function openToChange(ctx: MutationCtx, args: ChangeProject, caller: Caller) {
  const opened = await openProject(ctx, caller, args.projectId);
  const { viewer, project, shown: was } = opened;
  if (project.version !== args.version) throw new ConvexError(CHANGED);
  const shown = { ...was, shownTo: args.shownTo ?? project.shownTo };
  if (shown.shownTo !== project.shownTo) {
    if (!mayChooseWhoSees(viewer, was)) throw new ConvexError("Only the Owner says who sees this Project");
    if (countOf(project) !== args.tasks) throw new ConvexError(CHANGED);
  }
  return { ...opened, was, shown };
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
    const tasks = o.tasks === undefined || o.tasks === null ? undefined : parseCount(o.tasks);
    return { ...parseProject(o), projectId: parseId(o.projectId, "projectId"), version: parseVersion(o.version), ...(shownTo && { shownTo }), ...(tasks !== undefined && { tasks }) };
  },
  check: async (ctx, args, caller) => void (await openToChange(ctx, args, caller)),
  // It says each thing that changes, because the Parent reads nothing else.
  summarize: async (args, ctx, caller) => {
    const { project, shown } = await openToChange(ctx, args, caller);
    const { sections } = project;
    const parts = [
      ...(args.name === project.name ? [] : [`name ${args.name}`]),
      ...(args.color === project.color ? [] : [`color ${args.color}`]),
      ...(args.sections.length === sections.length && args.sections.every((s, i) => s.id === sections[i].id && s.name === sections[i].name) ? [] : [sectionsWords(args.sections)]),
      ...(shown.shownTo === project.shownTo ? [] : [`${shownToWords(shown.shownTo)}${withTasks(countOf(project))}`]),
    ];
    return `Change the Project ${project.name}: ${parts.join(", ") || "nothing new"}`;
  },
  apply: async (ctx, args, proposer, deciding) => {
    const { project, shown } = await openToChange(ctx, args, proposer);
    const sections = sectionsFrom(args.sections, project.sections);
    await ctx.db.patch("projects", project._id, { name: args.name, color: args.color, sections, shownTo: shown.shownTo, version: project.version + 1 });
    const isShownAnew = shown.shownTo !== project.shownTo;
    if (isShownAnew || project.sections.some((s) => !sections.some(({ id }) => id === s.id))) await settleTasksIn(ctx, project, sections, shown);
    if (isShownAnew) await declineAsksOn(ctx, { projectId: project._id }, shown, memberOf(proposer).member, deciding);
  },
};

// What a change of the Project does to the Tasks in it. One of a section that is
// gone is in none. What was given to someone who does not see the Project any
// more is Anyone's, and what they added becomes its Owner's. The version of a
// Task counts only the second: a form that is open on one of a section that went
// is told so when it is saved.
async function settleTasksIn(ctx: MutationCtx, project: Doc<"projects">, sections: Doc<"projects">["sections"], shown: ShownTask): Promise<void> {
  const seenBy = new Set(whoSees(await allMembers(ctx), shown).map((m) => m._id));
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_project_status_sort", (q) => q.eq("projectId", project._id))
    .collect();
  for (const task of tasks) {
    const isTaken = task.assigneeId !== undefined && !seenBy.has(task.assigneeId);
    const isLeft = !seenBy.has(task.ownerId);
    const isOutOfSection = task.sectionId !== undefined && !sections.some((s) => s.id === task.sectionId);
    if (!isTaken && !isLeft && !isOutOfSection) continue;
    await ctx.db.patch("tasks", task._id, {
      ...(isTaken && { assigneeId: undefined }),
      ...(isLeft && { ownerId: project.ownerId }),
      ...(isOutOfSection && { sectionId: undefined }),
      version: task.version + (isTaken || isLeft ? 1 : 0),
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

// The caller agreed to delete so many Tasks, and no others.
async function openToDelete(ctx: MutationCtx, args: DeleteProject, caller: Caller) {
  const opened = await openProject(ctx, caller, args.projectId);
  if (opened.project.version !== args.version || countOf(opened.project) !== args.tasks) throw new ConvexError(CHANGED);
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
    return { projectId: parseId(o.projectId, "projectId"), version: parseVersion(o.version), tasks: parseCount(o.tasks) };
  },
  check: async (ctx, args, caller) => void (await openToDelete(ctx, args, caller)),
  summarize: async (args, ctx, caller) => `Delete the Project ${(await openToDelete(ctx, args, caller)).project.name}${withTasks(args.tasks)}`,
  apply: async (ctx, args, proposer, deciding) => {
    const { project, shown } = await openToDelete(ctx, args, proposer);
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

// A Member leaves: their Private Projects go with them, with every Task in them,
// and what they shared becomes the Projects of the Parent who removes them.
export async function releaseProjectsOf(ctx: MutationCtx, member: Doc<"members">, parent: Doc<"members">): Promise<void> {
  const owned = await ctx.db
    .query("projects")
    .withIndex("by_owner_status_finished", (q) => q.eq("ownerId", member._id))
    .collect();
  for (const project of owned) {
    if (goesWithItsOwner(project)) await deleteProject(ctx, project._id);
    else await ctx.db.patch("projects", project._id, { ownerId: parent._id, version: project.version + 1 });
  }
}
