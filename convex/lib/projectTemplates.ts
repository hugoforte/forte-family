// Project Templates (glossary): the only code that writes them. A template is a copy
// of the Tasks of a Project, for the next one like it: the open ones, and the done
// ones if they are wanted. It keeps what they say and in which order they stand, and
// not whose they are, when they are due, how they repeat or what of them is ticked.
//
// A copy goes on its own way: no change of a template, of a Project that it came
// from, or of one that came of it, changes another. So who sees each is looked at
// when it is copied. A template starts with no more people than see its Project, and
// a Project with no more than see its template.
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { allMembers } from "../members";
import { requireAccess, type Caller } from "./access";
import { asObject, parseId, parseVersion } from "./parse";
import { insertProject, record, requireRoom, sectionsFrom, sectionsWords, tasksWords } from "./projects";
import { applyOrPropose, type ProposalKind } from "./proposals";
import { goesWithItsOwner, goingIn, holdsOthers, openProject, openTemplate, requireViewer, tasksOfTemplate, wordsIn } from "./taskAccess";
import {
  askAsProject,
  isSeenByNoMore,
  MAX_TEMPLATES,
  mayChangeTemplate,
  mayChooseWhoSees,
  maySaveAsTemplate,
  parseChangeTemplate,
  parseSaveTemplate,
  parseStartProject,
  type ChangeTemplate,
  type ShownTask,
  type StartProject,
} from "./taskRules";
import { declineAsksOn, insertTemplateTasks, KEYS_AT_ONCE, memberOf, shownToWords, TASKS_AT_ONCE } from "./tasks";

const CHANGED = "This template changed since; look at it again";
const NOT_THEIRS = "Only a Parent, or whoever saved this template, does this";

// --- Once for each press of a button. ------------------------------------------

type Status = { status: "applied" | "proposed" };

// Does it, and writes the key down in the same change, so that the same press that
// is sent again gives the same answer and does nothing: a second tap, or one whose
// answer got lost. Also when what it was about is gone by then, and however late it
// is: the key stays as long as the Member does.
async function once(ctx: MutationCtx, asking: Caller, raw: unknown, run: (member: Doc<"members">) => Promise<Status>): Promise<Status> {
  const { member } = await requireViewer(ctx, asking);
  const key = parseId(asObject(raw).key, "key");
  const before = await ctx.db
    .query("projectTemplateUses")
    .withIndex("by_member_key", (q) => q.eq("memberId", member._id).eq("key", key))
    .first();
  if (before) return { status: before.status === "proposed" ? "proposed" : "applied" };
  const { status } = await run(member);
  await ctx.db.insert("projectTemplateUses", { memberId: member._id, key, status });
  return { status };
}

// --- Saving one. ----------------------------------------------------------------

async function requireRoomForOne(ctx: MutationCtx, ownerId: Id<"members">): Promise<void> {
  const own = await ctx.db
    .query("projectTemplates")
    .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
    .take(MAX_TEMPLATES);
  if (own.length >= MAX_TEMPLATES) throw new ConvexError(`One Member has at most ${MAX_TEMPLATES} templates. Delete some first`);
}

// It is no Proposal for anybody: it shows nothing to anybody new.
export async function saveAsTemplate(ctx: MutationCtx, asking: Caller, raw: unknown): Promise<Status> {
  return await once(ctx, asking, raw, async (member) => {
    const args = parseSaveTemplate(raw);
    const { viewer, project, shown } = await openProject(ctx, asking, args.projectId);
    await requireAccess(ctx, asking, "tasks", "doOwn");
    if (!maySaveAsTemplate(viewer, { ...shown, holdsOthers: await holdsOthers(ctx, viewer, project) })) {
      throw new ConvexError("Only whoever may show this Project to more people saves it as a template");
    }
    const will: ShownTask = { ownerId: member._id, ownerRole: member.role, shownTo: args.shownTo };
    if (!isSeenByNoMore(await allMembers(ctx), will, shown)) throw new ConvexError("A template is shown to nobody who does not see the Project; look at it again");
    await requireRoomForOne(ctx, member._id);
    const { tasks } = await goingIn(ctx, project, args);
    if (tasks.length === 0 && project.sections.length === 0) throw new ConvexError("This Project has no section, and no Task goes in, so a template would keep nothing");
    const { name, shownTo } = args;
    const templateId = await ctx.db.insert("projectTemplates", { name, ownerId: member._id, shownTo, sections: project.sections, taskCount: tasks.length, version: 1 });
    for (const [place, task] of (await wordsIn(ctx, tasks)).entries()) await ctx.db.insert("projectTemplateTasks", { templateId, place, ...task });
    await record(ctx, asking, will, `saved the template ${name}`);
    return { status: "applied" };
  });
}

// --- A Project that starts from one. --------------------------------------------

// The Parent who is `deciding` a Proposal cannot make it right by a second look: it
// says for good which version it was asked for.
async function openToStart(ctx: MutationCtx, args: StartProject, caller: Caller, deciding?: Id<"proposals">) {
  const { member } = memberOf(caller);
  const { template, shown } = await openTemplate(ctx, caller, args.templateId);
  const isAnother = template.version !== args.version;
  if (isAnother && deciding) throw new ConvexError("This template changed since this was asked; decline it instead, and it can be asked again");
  if (isAnother) throw new ConvexError(CHANGED);
  const will: ShownTask = { ownerId: member._id, ownerRole: member.role, shownTo: args.shownTo };
  if (!isSeenByNoMore(await allMembers(ctx), will, shown)) throw new ConvexError("A Project starts with nobody who does not see its template; look at it again");
  await requireRoom(ctx, member._id);
  return { member, template, will };
}

const start: ProposalKind<StartProject> = {
  area: "tasks",
  operation: async (args, caller, ctx) => askAsProject((await openTemplate(ctx, caller, args.templateId)).viewer, { ask: "add" }),
  parse: parseStartProject,
  check: async (ctx, args, caller) => void (await openToStart(ctx, args, caller)),
  summarize: async (args, ctx, caller) => {
    const { template } = await openToStart(ctx, args, caller);
    const { sections, taskCount } = template;
    return `Add the Project ${args.name} from the template ${template.name} (${[tasksWords(taskCount), sectionsWords(sections), shownToWords(args.shownTo)].join(", ")})`;
  },
  apply: async (ctx, args, proposer, deciding) => {
    const { member, template, will } = await openToStart(ctx, args, proposer, deciding);
    const { name, color, shownTo } = args;
    const project = await insertProject(ctx, member, { name, color, shownTo, sections: template.sections.map(({ name }) => ({ name })) });
    // The Project has sections of its own, in the same order.
    const sectionOf = new Map(template.sections.map(({ id }, i) => [id, project.sections[i].id]));
    const tasks = await tasksOfTemplate(ctx, template._id).collect();
    await insertTemplateTasks(ctx, project, tasks.map((task) => ({ ...task, sectionId: task.sectionId && sectionOf.get(task.sectionId) })));
    await record(ctx, proposer, will, `added the Project ${name} from the template ${template.name}`);
  },
};

export const TEMPLATE_KINDS = { "project.start": start } satisfies Record<string, ProposalKind<any>>;

export const startProject = async (ctx: MutationCtx, asking: Caller, raw: unknown): Promise<Status> =>
  await once(ctx, asking, raw, async () => {
    const { status } = await applyOrPropose(ctx, asking, "project.start", raw);
    return { status };
  });

// --- Changing and deleting one. -------------------------------------------------

// The template as the caller saw it when they gave its version.
async function openToChange(ctx: MutationCtx, asking: Caller, { templateId, version }: { templateId: string; version: number }) {
  const opened = await openTemplate(ctx, asking, templateId);
  await requireAccess(ctx, asking, "tasks", "doOwn");
  if (!mayChangeTemplate(opened.viewer, opened.template.ownerId)) throw new ConvexError(NOT_THEIRS);
  if (opened.template.version !== version) throw new ConvexError(CHANGED);
  return opened;
}

export async function changeTemplate(ctx: MutationCtx, asking: Caller, raw: unknown): Promise<void> {
  const args = parseChangeTemplate(raw);
  const { viewer, template, shown } = await openToChange(ctx, asking, args);
  const shownTo = args.shownTo ?? template.shownTo;
  if (shownTo !== template.shownTo && !mayChooseWhoSees(viewer, shown)) throw new ConvexError("Only the Owner says who sees this template");
  const sections = sectionsFrom(args.sections, template.sections);
  const taskCount = await putTasks(ctx, template._id, args, sections);
  await ctx.db.patch("projectTemplates", template._id, { name: args.name, shownTo, sections, taskCount, version: template.version + 1 });
  if (shownTo !== template.shownTo) await declineAsksOn(ctx, { templateId: template._id }, { ...shown, shownTo }, memberOf(asking).member);
}

// Writes the rows that say something else by now. A place only has to be behind the
// one before it, so to take a Task out changes no other.
async function putTasks(ctx: MutationCtx, templateId: Id<"projectTemplates">, args: ChangeTemplate, sections: Doc<"projectTemplates">["sections"]): Promise<number> {
  const left = new Map<string, Doc<"projectTemplateTasks">>((await tasksOfTemplate(ctx, templateId).collect()).map((row) => [row._id, row]));
  const typed = [...args.tasks.map((task) => ({ ...task, sectionId: undefined })), ...args.sections.flatMap(({ tasks }, i) => tasks.map((task) => ({ ...task, sectionId: sections[i].id })))];
  let last = -1;
  for (const { id, title, sectionId } of typed) {
    const row = id === undefined ? undefined : left.get(id);
    const place = row && row.place > last ? row.place : last + 1;
    last = place;
    if (!row) {
      await ctx.db.insert("projectTemplateTasks", { templateId, sectionId, place, title, subtasks: [] });
      continue;
    }
    left.delete(row._id);
    if (row.title !== title || row.sectionId !== sectionId || row.place !== place) await ctx.db.patch("projectTemplateTasks", row._id, { title, sectionId, place });
  }
  for (const row of left.values()) await ctx.db.delete("projectTemplateTasks", row._id);
  return typed.length;
}

export async function deleteTemplate(ctx: MutationCtx, asking: Caller, raw: unknown): Promise<void> {
  const o = asObject(raw);
  const { template, shown } = await openToChange(ctx, asking, { templateId: parseId(o.templateId, "templateId"), version: parseVersion(o.version) });
  await declineAsksOn(ctx, { templateId: template._id }, "gone", memberOf(asking).member);
  await dropTemplate(ctx, template._id);
  await record(ctx, asking, shown, `deleted the template ${template.name}`);
}

// The template goes at once, and with it every Task in it from everyone's sight. The
// Tasks themselves are deleted right after, some at a time, as those of a Project.
async function dropTemplate(ctx: MutationCtx, templateId: Id<"projectTemplates">): Promise<void> {
  await ctx.db.delete("projectTemplates", templateId);
  await ctx.scheduler.runAfter(0, internal.projectTemplates.sweep, { templateId });
}

export async function sweepTemplate(ctx: MutationCtx, templateId: Id<"projectTemplates">): Promise<void> {
  if (await ctx.db.get("projectTemplates", templateId)) throw new Error("This template is still there: its Tasks stay");
  const some = await tasksOfTemplate(ctx, templateId).take(TASKS_AT_ONCE);
  for (const { _id } of some) await ctx.db.delete("projectTemplateTasks", _id);
  if (some.length === TASKS_AT_ONCE) await ctx.scheduler.runAfter(0, internal.projectTemplates.sweep, { templateId });
}

// A Member leaves: their Private templates go with them, and what they shared becomes
// the templates of the Parent who removes them, however many those have by then.
export async function releaseTemplatesOf(ctx: MutationCtx, member: Doc<"members">, parent: Doc<"members">): Promise<void> {
  const owned = await ctx.db
    .query("projectTemplates")
    .withIndex("by_owner", (q) => q.eq("ownerId", member._id))
    .collect();
  for (const template of owned) {
    if (goesWithItsOwner(template)) await dropTemplate(ctx, template._id);
    // It says what it said, so a start that waits is still about this version.
    else await ctx.db.patch("projectTemplates", template._id, { ownerId: parent._id });
  }
}

// Some of the keys of a Member who is gone, and whether there may be more.
export async function forgetSomeTemplateKeys(ctx: MutationCtx, memberId: Id<"members">): Promise<boolean> {
  const some = await ctx.db
    .query("projectTemplateUses")
    .withIndex("by_member_key", (q) => q.eq("memberId", memberId))
    .take(KEYS_AT_ONCE);
  for (const { _id } of some) await ctx.db.delete("projectTemplateUses", _id);
  return some.length === KEYS_AT_ONCE;
}
