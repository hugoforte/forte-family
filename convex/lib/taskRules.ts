// The rules of Tasks (ADR-0014): who sees which Task, what is a Child's own to
// do, and what a Task may hold. Free of the database, so each rule is tested as
// a table (taskRules.test.ts); taskAccess.ts and tasks.ts apply them.
import { ConvexError } from "convex/values";
import { decide, type AccessLevel, type CallerKind, type Change, type Decision } from "./accessRules";
import { CALENDAR_COLORS, isDay } from "./calendarRules";
import { asObject, optionalId, parseId, parseTitle, parseVersion } from "./parse";
import { atMinutes, dayOf, isTimeZone } from "./repeat";

// For each Owner, so that nobody learns from a limit how many Tasks others keep.
export const MAX_OPEN_TASKS = 500;
export const MAX_TASK_TITLE = 250;
export const MAX_TASK_NOTES = 4000;
export const MAX_SUBTASKS = 30;
// Open ones of each Owner.
export const MAX_OPEN_PROJECTS = 50;
export const MAX_SECTIONS = 12;
// The open Tasks of one Project, which are not among the Owner's
// MAX_OPEN_TASKS, and all of them with the done ones: one change to a Project
// can write each of its Tasks, and Convex allows 16,000 writes.
export const MAX_OPEN_IN_PROJECT = 200;
export const MAX_IN_PROJECT = 2000;
// The finished Projects that a list gives at most: they stay for good.
export const MAX_FINISHED_SHOWN = 500;
// Of a Project and of a section.
export const MAX_NAME = 80;
// Of each Owner, and the Tasks in one: as many as may be open in a Project, so that
// every start has room for all of them.
export const MAX_TEMPLATES = 30;
export const MAX_IN_TEMPLATE = MAX_OPEN_IN_PROJECT;
export const PROJECT_COLORS = CALENDAR_COLORS;
export type ProjectColor = (typeof PROJECT_COLORS)[number];

// Who a Task is shown to: its Owner alone, the Parents, or everyone. A Child's
// own is seen by the Parents too. The database holds a string, so one that this
// code does not know, or none, shows the Task to its Owner alone.
export const TASK_SHOWN_TO = ["owner", "parents", "everyone"] as const;
export type TaskShownTo = (typeof TASK_SHOWN_TO)[number];

type Role = "parent" | "child";

// Who asks: the Member, or the Member whose Agent it is, and their Access to
// Tasks.
export type Viewer = { kind: CallerKind; memberId?: string; role?: Role; level: AccessLevel };

// ownerRole is absent when the Owner is no longer in the Family.
export type ShownTask = { ownerId: string; ownerRole?: Role; shownTo?: string };

export function maySeeTask(viewer: Viewer, task: ShownTask): boolean {
  // No Agent sees any (ADR-0014).
  if (viewer.kind !== "member" || viewer.memberId === undefined || viewer.level === "off") return false;
  if (viewer.memberId === task.ownerId || task.shownTo === "everyone") return true;
  if (viewer.role !== "parent") return false;
  return task.shownTo === "parents" || (task.shownTo === "owner" && task.ownerRole === "child");
}

// Whether nobody but its Owner sees a Task. No word of one goes anywhere that
// others read: not into the Activity, and not into a Proposal.
export const isOwnersAlone = (task: ShownTask): boolean =>
  task.shownTo !== "everyone" && task.shownTo !== "parents" && !(task.shownTo === "owner" && task.ownerRole === "child");

// Only the Owner says who sees a Task or a Project, and a Parent for a Child's.
// Whether the viewer sees it is asked before this.
export const mayChooseWhoSees = (viewer: Viewer, owned: { ownerId: string; ownerRole?: Role }): boolean =>
  viewer.memberId === owned.ownerId || (viewer.role === "parent" && owned.ownerRole === "child");

// Who of the Family sees what is shown so. Whose Access is Off is among them,
// since a Parent can turn it on again.
export const whoSees = <M extends { _id: string; role: Role }>(members: readonly M[], shown: ShownTask): M[] =>
  members.filter((m) => maySeeTask({ kind: "member", memberId: m._id, role: m.role, level: "see" }, shown));

// Whether everyone who sees the first sees the second too, also when a Parent or a
// Child joins the Family.
type Family = readonly { _id: string; role: Role }[];
export function isSeenByNoMore(members: Family, a: ShownTask, than: ShownTask): boolean {
  const all = [...members, { _id: "a new Parent", role: "parent" as const }, { _id: "a new Child", role: "child" as const }];
  const see = whoSees(all, than);
  return whoSees(all, a).every((m) => see.includes(m));
}
export const sameAudience = (members: Family, a: ShownTask, b: ShownTask): boolean => isSeenByNoMore(members, a, b) && isSeenByNoMore(members, b, a);
// Whether a Child sees it so who did not before, also one who joins the Family. That is not
// only what is shown to everyone: a Child sees their own Project whoever else does.
export function isNewToAChild(members: Family, was: ShownTask, now: ShownTask): boolean {
  const children = [...members.filter(({ role }) => role === "child"), { _id: "a new Child", role: "child" as const }];
  const saw = whoSees(children, was);
  return whoSees(children, now).some((child) => !saw.includes(child));
}

// What someone asks to do with a Task. Given to nobody means that anyone may do it.
type Given = { ownerId: string; assigneeId?: string };
export type TaskAsk =
  | { ask: "add"; assigneeId?: string }
  | ({ ask: "change"; newAssigneeId?: string } & Given)
  // Its tick, and those of its subtasks, on or off.
  | ({ ask: "tick" } & Given)
  // Its section and its place there, in the Project of projectOwnerId.
  | ({ ask: "move"; projectOwnerId: string } & Given)
  | ({ ask: "delete" } & Given);

// The operation Access judges it as. A Member's own part (doOwn), which is all
// that a Child does without a Parent's yes, is to add a Task for themselves or
// for Anyone, to change or delete one that they added and that is given to
// nobody else, and to tick one given to them or to Anyone. Once a Parent said
// yes to give theirs to someone else, a change to it needs a yes too. An Agent's
// delete is a delete, whoever's Task it is (ADR-0005).
//
// To move one on the board is part of the work, as a tick is: it says how far the
// Task is, shows it to nobody new, and the next move takes it back. So it is free
// with each one that they may tick or that they added, and in a Project of their
// own with every one.
export function askAs(caller: { kind: CallerKind; memberId?: string }, t: TaskAsk): Change {
  const isForOthers = (assigneeId: string | undefined) => assigneeId !== undefined && assigneeId !== caller.memberId;
  if (t.ask === "add") return isForOthers(t.assigneeId) ? "assignTaskToSomeoneElse" : "doOwn";
  if (t.ask === "tick") return isForOthers(t.assigneeId) ? "edit" : "doOwn";
  if (t.ask === "move") return isForOthers(t.assigneeId) && ![t.ownerId, t.projectOwnerId].some((id) => id === caller.memberId) ? "edit" : "doOwn";
  const isOwn = caller.memberId !== undefined && t.ownerId === caller.memberId && !isForOthers(t.assigneeId);
  if (t.ask === "delete") return isOwn && caller.kind === "member" ? "doOwn" : "delete";
  if (t.newAssigneeId !== t.assigneeId && isForOthers(t.newAssigneeId)) return "assignTaskToSomeoneElse";
  return isOwn ? "doOwn" : "edit";
}

// What Access says to it, for the app to offer it, to offer to ask for it, or
// neither.
export const decideTask = (viewer: Viewer, ask: TaskAsk): Decision =>
  decide(viewer.kind, viewer.level, askAs(viewer, ask), { area: "tasks", child: viewer.role === "child" });

// What someone asks to do with a Project: its name, color and sections, who sees
// it, whether it is finished, or to delete it with its Tasks. holdsOthers: a
// Task in it was added by someone else than its Owner, or given to them.
export type ProjectAsk =
  | { ask: "add" }
  | { ask: "change" | "finish"; ownerId: string }
  | { ask: "show" | "delete"; ownerId: string; holdsOthers: boolean };

// A Child's own part is a Project of their own. Who sees it, and whether it is
// there, is that of each Task in it too, so a Child settles these alone only as
// long as no Task in it is someone else's.
export function askAsProject(caller: { kind: CallerKind; memberId?: string }, p: ProjectAsk): Change {
  if (p.ask === "add") return "doOwn";
  const isOwn = caller.memberId !== undefined && p.ownerId === caller.memberId && !("holdsOthers" in p && p.holdsOthers);
  if (p.ask === "delete") return isOwn && caller.kind === "member" ? "doOwn" : "delete";
  return isOwn ? "doOwn" : "edit";
}

export const decideProject = (viewer: Viewer, ask: ProjectAsk): Decision =>
  decide(viewer.kind, viewer.level, askAsProject(viewer, ask), { area: "tasks", child: viewer.role === "child" });

// Whether the viewer may save a Project that they see as a template. That gives
// them a copy of each Task in it, which they can show to others from then on. So
// where not everyone sees the Project, it is for whoever could show the Project
// itself to others, and alone.
export const maySaveAsTemplate = (viewer: Viewer, project: ShownTask & { holdsOthers: boolean }): boolean =>
  decideProject(viewer, { ask: "add" }) === "allow" &&
  (project.shownTo === "everyone" || (mayChooseWhoSees(viewer, project) && decideProject(viewer, { ask: "show", ...project }) === "allow"));

// A template is a copy, which changes no Project. So to change or delete one is a
// Parent's, or its Owner's, and nobody asks for it: whoever wants it another way
// starts from it and saves their own.
export const mayChangeTemplate = (viewer: Viewer, ownerId: string): boolean => decideProject(viewer, { ask: "change", ownerId }) === "allow";

// --- What the lists sort by. ------------------------------------------------

const DAY_MINUTES = 24 * 60;

// One number, so that one index gives a list in its order: for an open Task its
// due day and minute, one without a time at the end of its day and one without a
// day after all others; for a done one, when it was done.
export const sortAtOf = (task: { dueDay?: number; dueMinutes?: number; doneAt?: number }): number =>
  task.doneAt ?? (task.dueDay === undefined ? Number.MAX_SAFE_INTEGER : task.dueDay * DAY_MINUTES + (task.dueMinutes ?? DAY_MINUTES - 1));

// --- The order in a section of a Project. ---------------------------------------

export type Due = { dueDay?: number; dueMinutes?: number; timeZone?: string };

// The day it is due by the calendar of a time zone, and the moment when it has
// one: another clock may show that on another day.
export function dueIn({ dueDay, dueMinutes, timeZone }: Due, zone: string): { day: number; at?: number } | undefined {
  if (dueDay === undefined) return undefined;
  if (dueMinutes === undefined || timeZone === undefined || !isTimeZone(timeZone)) return { day: dueDay };
  const at = atMinutes(dueDay, dueMinutes, timeZone);
  return { day: dayOf(at, zone), at };
}

// What has no time is due at the end of its day, and what has no day comes last.
export function soonestFirst<T extends Due>(tasks: readonly T[], zone: string): T[] {
  const never = Number.MAX_SAFE_INTEGER;
  const place = (task: T) => {
    const due = dueIn(task, zone);
    return due ? [due.day, due.at ?? never] : [never, never];
  };
  return tasks
    .map((task) => ({ task, place: place(task) }))
    .sort((a, b) => a.place[0] - b.place[0] || a.place[1] - b.place[1])
    .map(({ task }) => task);
}

// The Tasks of one section as they stand there, on its Project's page and for the
// server alike. `placed` is the order that people gave it: with none they stand by
// due day, and whatever came since is behind those that have a place, by due day.
export function inPlace<T extends Due & { _id: string }>(tasks: readonly T[], zone: string, placed: readonly string[] = []): T[] {
  const places = new Map(placed.map((id, i) => [id, i]));
  const placeOf = ({ _id }: T) => places.get(_id) ?? placed.length;
  return soonestFirst(tasks, zone).sort((a, b) => placeOf(a) - placeOf(b));
}

// Right above or right below another Task, which is how a person sees a place. So
// two people who move at once both get what they asked for.
export const SIDES = ["before", "after"] as const;
export type Beside = { taskId: string; side: (typeof SIDES)[number] };

// The order of a section with the Task in that place, where each of the others has
// the one that it stands in now, so that none of them jumps. Undefined when the
// other one is not among them, and null when it stands there already: only in a
// section with an order does it get a place by that, before whatever comes later.
export function putBeside<T extends Due & { _id: string }>(tasks: readonly T[], zone: string, placed: readonly string[] | undefined, taskId: string, { taskId: other, side }: Beside): string[] | null | undefined {
  const order = inPlace(tasks, zone, placed).map(({ _id }) => _id);
  const rest = order.filter((id) => id !== taskId);
  if (!rest.includes(other)) return undefined;
  const at = rest.indexOf(other) + (side === "before" ? 0 : 1);
  const next = [...rest.slice(0, at), taskId, ...rest.slice(at)];
  const isSame = next.every((id, i) => id === order[i]) && (!placed || placed.includes(taskId));
  return isSame ? null : next;
}

// That of the page, by which its Tasks stand.
export function parseTimeZone(raw: unknown): string {
  if (typeof raw !== "string" || !isTimeZone(raw)) throw new ConvexError("That is not a time zone");
  return raw;
}

// A move in a Project. Without a sectionId the Task stays in its section, and null
// is for none; without `beside` it has no place of its own there.
export type MoveTask = { projectId: string; taskId: string; sectionId?: string | null; beside?: Beside; timeZone: string };

export function parseMove(raw: unknown): MoveTask {
  const o = asObject(raw);
  const beside = given(o.beside) ? asObject(o.beside) : undefined;
  const side = SIDES.find((one) => one === beside?.side);
  if (beside && !side) throw new ConvexError("A Task goes before or after another one");
  const timeZone = parseTimeZone(o.timeZone);
  return {
    projectId: parseId(o.projectId, "projectId"),
    taskId: parseId(o.taskId, "taskId"),
    ...(o.sectionId !== undefined && { sectionId: o.sectionId === null ? null : parseId(o.sectionId, "sectionId") }),
    ...(beside && side && { beside: { taskId: parseId(beside.taskId, "beside"), side } }),
    timeZone,
  };
}

// --- What a Task holds, parsed from what any caller sent. No refusal here
// repeats a word of it. --------------------------------------------------------

export type SubtaskInput = { id?: string; title: string };
export type TaskFields = {
  title: string;
  // Absent: Anyone.
  assigneeId?: string;
  // A calendar day by its number (repeat.ts), the same on every device.
  dueDay?: number;
  // The time of that day, on the wall clock of the time zone.
  dueMinutes?: number;
  timeZone?: string;
  notes?: string;
  subtasks: SubtaskInput[];
};

const given = (raw: unknown): boolean => raw !== undefined && raw !== null;

function parseDue(o: Record<string, unknown>): Pick<TaskFields, "dueDay" | "dueMinutes" | "timeZone"> {
  if (!given(o.dueDay)) {
    if (given(o.dueMinutes)) throw new ConvexError("A time needs a day");
    return {};
  }
  const { dueDay, dueMinutes, timeZone } = o;
  if (typeof dueDay !== "number" || !isDay(dueDay)) throw new ConvexError("That is not a day");
  if (!given(dueMinutes)) return { dueDay };
  if (!Number.isInteger(dueMinutes) || (dueMinutes as number) < 0 || (dueMinutes as number) >= DAY_MINUTES) throw new ConvexError("That is not a time of day");
  if (typeof timeZone !== "string" || !isTimeZone(timeZone)) throw new ConvexError("That is not a time zone");
  return { dueDay, dueMinutes: dueMinutes as number, timeZone };
}

function parseSubtasks(raw: unknown): SubtaskInput[] {
  if (!given(raw)) return [];
  if (!Array.isArray(raw)) throw new ConvexError("Subtasks are a list");
  if (raw.length > MAX_SUBTASKS) throw new ConvexError(`A Task has at most ${MAX_SUBTASKS} subtasks`);
  return raw.map((one) => {
    const o = asObject(one);
    const id = optionalId(o.id, "A subtask's id");
    return { ...(id && { id }), title: parseTitle(o.title, "A subtask", MAX_TASK_TITLE) };
  });
}

export function parseTask(o: Record<string, unknown>): TaskFields {
  const title = parseTitle(o.title, "A Task", MAX_TASK_TITLE);
  const assigneeId = optionalId(o.assigneeId, "assigneeId");
  if (given(o.notes) && typeof o.notes !== "string") throw new ConvexError("Notes are text");
  const notes = given(o.notes) ? (o.notes as string).trim() : "";
  if (notes.length > MAX_TASK_NOTES) throw new ConvexError(`A Task's notes are at most ${MAX_TASK_NOTES} characters`);
  return { title, ...(assigneeId && { assigneeId }), ...parseDue(o), ...(notes && { notes }), subtasks: parseSubtasks(o.subtasks) };
}

// --- A Task that becomes a Chore. --------------------------------------------------

// What a Parent sends for it: the Task as they saw it, whom it was shown to then, and
// what the Chore holds, which lib/chores.ts parses.
export type MakeChore = { taskId: string; version: number; shownTo?: string; title: string; points: number; dueAt?: number; timeZone: string };

export function parseMakeChore(raw: unknown): Pick<MakeChore, "taskId" | "version" | "shownTo"> {
  const o = asObject(raw);
  return { taskId: parseId(o.taskId, "taskId"), version: parseVersion(o.version), ...(typeof o.shownTo === "string" && { shownTo: o.shownTo }) };
}

// Why a Task cannot be made a Chore, in words for the Parent: a Chore is one Child's
// to do, comes again in ways of its own, and is seen by everyone. Undefined for one
// that can. In a Project, shownTo is that of the Project.
export function whyNoChore(task: { isDone: boolean; assigneeRole?: Role; usesChores: boolean; repeats: boolean; isInProject: boolean; shownTo?: string }): ConvexError<string> | undefined {
  if (task.isDone) return new ConvexError("This Task is done by now. Open it again to make it a Chore");
  if (task.assigneeRole !== "child") return new ConvexError("Only a Child does Chores. Give the Task to one first");
  // They would lose the Task and find no Chore.
  if (!task.usesChores) return new ConvexError("The Child who has this Task does not use Chores: their Access is Off");
  if (task.repeats) return new ConvexError("This Task repeats, so it cannot become a Chore. Add a new Chore, which can repeat every day or every week, then delete this Task");
  if (task.shownTo === "everyone" || task.shownTo === "parents") return undefined;
  if (task.isInProject) return new ConvexError("This Task is in a Private Project, and everyone sees a Chore. Take it out of the Project and show it to everyone first");
  return new ConvexError("This Task is Private, and everyone sees a Chore. Show it to everyone first");
}

export function parseShownTo(raw: unknown): TaskShownTo {
  const known = TASK_SHOWN_TO.find((to) => to === raw);
  if (!known) throw new ConvexError("A Task is shown to its Owner, the Parents or everyone");
  return known;
}

// --- A list that somebody pastes, one Task a line. --------------------------------

// The most lines that one call brings in.
export const MAX_LINES_AT_ONCE = 50;
// How many of their last lists a Member can still look at and take back.
export const KEPT_IMPORTS = 20;

// What two Tasks share that say the same: capitals, the ways to write an accent, and
// how many spaces there are between two words do not count.
export const wordsOf = (title: string): string => title.normalize("NFC").replace(/\s+/g, " ").toLowerCase();

// The lines from the place `from` on, of `total` that are to come in. `key` is made
// up by the page for the whole list, so that each line comes in once, however
// often its batch is sent.
export type Lines = { key: string; from: number; total: number; titles: string[]; again: boolean; shownTo: TaskShownTo; projectId?: string; sectionId?: string };

export function parseLines(raw: unknown): Lines {
  const o = asObject(raw);
  const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= MAX_OPEN_TASKS;
  if (!Array.isArray(o.titles) || o.titles.length === 0) throw new ConvexError("Lines are a list");
  if (o.titles.length > MAX_LINES_AT_ONCE) throw new ConvexError(`Send at most ${MAX_LINES_AT_ONCE} lines at a time`);
  if (!isCount(o.from) || !isCount(o.total) || o.from + o.titles.length > o.total) throw new ConvexError(`A list has at most ${MAX_OPEN_TASKS} lines`);
  const projectId = optionalId(o.projectId, "projectId");
  const sectionId = projectId && optionalId(o.sectionId, "sectionId");
  return {
    key: parseId(o.key, "key"),
    from: o.from,
    total: o.total,
    titles: o.titles.map((title) => parseTitle(title, "A Task", MAX_TASK_TITLE)),
    again: o.again === true,
    shownTo: parseShownTo(o.shownTo),
    ...(projectId && { projectId }),
    ...(sectionId && { sectionId }),
  };
}

// --- What a Project holds. ------------------------------------------------------

export type SectionInput = { id?: string; name: string };
export type ProjectFields = { name: string; color: ProjectColor; sections: SectionInput[] };

// Which Tasks these are, in one word: the same for the same ones in any order, and
// another one as soon as one of them is another. A page sends it for the Tasks
// that its question was about, and the server makes it of those that are there.
export function markOf(taskIds: readonly string[]): string {
  let [a, b] = [0, 0];
  for (const char of [...taskIds].sort().join()) {
    a = Math.imul(a ^ char.charCodeAt(0), 0x9e3779b1) + 1;
    b = Math.imul(b ^ char.charCodeAt(0), 0x5f356495) + (a >>> 15);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}
// The same of what these Tasks say: another one also when the words of one changed.
export const markOfWords = (tasks: readonly { _id: string; version: number }[]): string => markOf(tasks.map(({ _id, version }) => `${_id}:${version}`));

function parseSections(raw: unknown): SectionInput[] {
  if (!given(raw)) return [];
  if (!Array.isArray(raw)) throw new ConvexError("Sections are a list");
  if (raw.length > MAX_SECTIONS) throw new ConvexError(`A Project has at most ${MAX_SECTIONS} sections`);
  return raw.map((one) => {
    const o = asObject(one);
    const id = optionalId(o.id, "A section's id");
    return { ...(id && { id }), name: parseTitle(o.name, "A section", MAX_NAME, "name") };
  });
}

export function parseProject(o: Record<string, unknown>): ProjectFields {
  const name = parseTitle(o.name, "A Project", MAX_NAME, "name");
  const color = PROJECT_COLORS.find((c) => c === o.color);
  if (!color) throw new ConvexError("That is not a color for a Project");
  return { name, color, sections: parseSections(o.sections) };
}

// --- A Project Template. --------------------------------------------------------

// `key` is made up by the page for one press of its button, so that what is sent
// twice is done once. `withDone`: the done Tasks go in too.
export type SaveTemplate = { projectId: string; key: string; name: string; shownTo: TaskShownTo; withDone: boolean; timeZone: string };
export type StartProject = Omit<ProjectFields, "sections"> & { templateId: string; version: number; key: string; shownTo: TaskShownTo };
// All that its form holds: the Tasks in no section, and each section with its own.
// One that was there already has its id, and keeps its notes and subtasks.
export type TemplateLine = { id?: string; title: string };
export type ChangeTemplate = { templateId: string; version: number; name: string; shownTo?: TaskShownTo; tasks: TemplateLine[]; sections: (SectionInput & { tasks: TemplateLine[] })[] };

const templateName = (raw: unknown): string => parseTitle(raw, "A template", MAX_NAME, "name");

export function parseSaveTemplate(raw: unknown): SaveTemplate {
  const o = asObject(raw);
  const timeZone = parseTimeZone(o.timeZone);
  return { projectId: parseId(o.projectId, "projectId"), key: parseId(o.key, "key"), name: templateName(o.name), shownTo: parseShownTo(o.shownTo), withDone: o.withDone === true, timeZone };
}

export function parseStartProject(raw: unknown): StartProject {
  const o = asObject(raw);
  const { name, color } = parseProject({ ...o, sections: undefined });
  return { name, color, templateId: parseId(o.templateId, "templateId"), version: parseVersion(o.version), key: parseId(o.key, "key"), shownTo: parseShownTo(o.shownTo) };
}

function parseTemplateLines(raw: unknown): TemplateLine[] {
  if (!Array.isArray(raw)) throw new ConvexError("Tasks are a list");
  return raw.map((one) => {
    const o = asObject(one);
    const id = optionalId(o.id, "A Task's id");
    return { ...(id && { id }), title: parseTitle(o.title, "A Task", MAX_TASK_TITLE) };
  });
}

export function parseChangeTemplate(raw: unknown): ChangeTemplate {
  const o = asObject(raw);
  const typed = Array.isArray(o.sections) ? o.sections : [];
  const sections = parseSections(o.sections).map((section, i) => ({ ...section, tasks: parseTemplateLines(asObject(typed[i]).tasks) }));
  const tasks = parseTemplateLines(o.tasks);
  if (sections.reduce((sum, section) => sum + section.tasks.length, tasks.length) > MAX_IN_TEMPLATE) throw new ConvexError(`A template has at most ${MAX_IN_TEMPLATE} Tasks`);
  return { templateId: parseId(o.templateId, "templateId"), version: parseVersion(o.version), name: templateName(o.name), ...(given(o.shownTo) && { shownTo: parseShownTo(o.shownTo) }), tasks, sections };
}
