import { useEffect, useReducer } from "react";
import { act } from "@testing-library/react";
import { getFunctionName, type FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import type { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { AccessLevel, Decision } from "../../convex/lib/accessRules";
import { nextDay, parseRepeats, ruleFor, type TaskRule } from "../../convex/lib/taskRepeats";
import {
  decideProject,
  decideTask,
  isSeenByNoMore,
  markOf,
  markOfWords,
  MAX_FINISHED_SHOWN,
  MAX_IN_TEMPLATE,
  MAX_OPEN_IN_PROJECT,
  MAX_OPEN_TASKS,
  mayChangeTemplate,
  mayChooseWhoSees,
  maySaveAsTemplate,
  maySeeTask,
  parseChangeTemplate,
  parseLines,
  parseMove,
  parseProject,
  parseSaveTemplate,
  parseShownTo,
  parseStartProject,
  parseTask,
  sortAtOf,
  whyNoChore,
  wordsOf,
  type ShownTask,
  type TemplateLine,
  type Viewer,
} from "../../convex/lib/taskRules";
import { onceEach } from "../../convex/lib/taskSeries";
import { afterMove, sectionsOf } from "../lib/tasks";

// The Tasks and Projects of a made-up Family in memory, for the tests of the
// pages: who sees one and what they may do with it comes from the same rules as
// in the backend, and an answer changes on the page as a live one does.

const member = (_id: string, name: string, role: "parent" | "child") => ({ _id, name, role }) as unknown as Doc<"members">;
export const dana = member("dana", "Dana Marlowe", "parent");
export const kim = member("kim", "Kim Marlowe", "parent");
export const theo = member("theo", "Theo Marlowe", "child");
export const mia = member("mia", "Mia Marlowe", "child");
const FAMILY = [dana, kim, theo, mia];

type Subtask = { id: string; title: string; done: boolean };
export type Stored = {
  _id: string;
  title: string;
  ownerId: string;
  assigneeId?: string;
  dueDay?: number;
  dueMinutes?: number;
  timeZone?: string;
  shownTo?: string;
  projectId?: string;
  sectionId?: string;
  notes?: string;
  subtasks: Subtask[];
  // How an open one repeats, and the one that came of the tick of a done one.
  repeats?: TaskRule;
  nextId?: string;
  doneAt?: number;
  doneById?: string;
  version: number;
};
export type StoredProject = { _id: string; name: string; ownerId: string; shownTo?: string; color: string; sections: { id: string; name: string }[]; orders?: { sectionId: string; taskIds: string[] }[]; finishedAt?: number; version: number };
export type StoredImport = { _id: string; key: string; ownerId: string; at: number; total: number; read: number; came: number; takenBack?: number; projectId?: string; taskIds: string[] };
export type StoredTemplate = Pick<StoredProject, "_id" | "name" | "ownerId" | "shownTo" | "sections" | "version"> & { tasks: { _id: string; sectionId?: string; title: string; notes?: string; subtasks: string[] }[] };
export type StoredChore = { taskId: string; title: string; points: number; dueAt?: number; assigneeId?: string };
type Asked = Record<string, unknown> & { taskId: string; projectId?: string | null; subtaskId?: string; done: boolean; doneAt?: number; finished: boolean; tasks: number; version: number; whose: string; limit: number; doneLimit: number };

const START = {
  signedIn: true,
  viewer: dana,
  // Each Member's Access to Tasks, "act" where it is not said.
  levels: {} as Record<string, AccessLevel>,
  tasks: [] as Stored[],
  projects: [] as StoredProject[],
  // The lists that somebody brought in, the newest first.
  imports: [] as StoredImport[],
  templates: [] as StoredTemplate[],
  // The Chores that came of a Task, until they are confirmed or deleted.
  chores: [] as StoredChore[],
  // Who does not use Chores.
  noChores: [] as string[],
  // What came of the presses that saved a template or started from one, by their key.
  presses: {} as Record<string, Result>,
  // What the viewer settled for the Reminders of Tasks.
  reminders: { morningMinutes: null, atTime: false, onGiven: true, showTitles: false, hasDevice: true } as FunctionReturnType<typeof api.taskReminders.settings>,
  // Instead of the answer to a query, by its name: "loading", or an Error.
  answers: {} as Record<string, unknown>,
  calls: [] as [string, unknown][],
  // How long the list, or the done ones of a Project, was asked for, in turn.
  limits: [] as number[],
  failure: null as Error | null,
  // The first ones go well.
  failsAfter: 0,
  // A change is made, and nobody hears of it.
  losesAnswer: false,
  // It is of the version before, whose answer does not name a tick.
  isBefore: false,
  // A change waits for this, when a test sets it.
  answer: null as Promise<void> | null,
  connection: { isWebSocketConnected: true, connectionRetries: 0 } as { isWebSocketConnected: boolean; connectionRetries: number; hasInflightRequests?: boolean },
  // The changes that a page shows before they are answered.
  ahead: [] as { shows: Shows; args: Asked }[],
};
export const backend = { ...START };
export const startBackend = (tasks: Stored[], projects: StoredProject[] = []) => Object.assign(backend, { ...START, levels: {}, answers: {}, calls: [], limits: [], tasks, projects });

export const task = (_id: string, title: string, over: Partial<Stored> = {}): Stored => ({ _id, title, ownerId: "dana", assigneeId: "dana", ...(!over.projectId && { shownTo: "everyone" }), subtasks: [], version: 1, ...over });
export const project = (_id: string, name: string, over: Partial<StoredProject> = {}): StoredProject => ({ _id, name, ownerId: "dana", shownTo: "everyone", color: "teal", sections: [], version: 1, ...over });
export const template = (_id: string, name: string, over: Partial<StoredTemplate> = {}): StoredTemplate => ({ _id, name, ownerId: "dana", shownTo: "everyone", sections: [], tasks: [], version: 1, ...over });

// Asked again by every query on the page, as live ones are.
const listeners = new Set<() => void>();
export const refresh = () => act(() => listeners.forEach((again) => again()));
function useLive() {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(again);
    return () => void listeners.delete(again);
  }, []);
}

const roleOf = (id: string) => FAMILY.find((m) => m._id === id)?.role;
const named = (id?: string) => FAMILY.filter((m) => m._id === id).map(({ _id, name }) => ({ _id, name }))[0];
const viewerNow = (): Viewer => ({ kind: "member", memberId: backend.viewer._id, role: backend.viewer.role, level: backend.levels[backend.viewer._id] ?? "act" });

const shownAs = (one: Pick<Stored, "ownerId" | "shownTo">): ShownTask => ({ ownerId: one.ownerId, ownerRole: roleOf(one.ownerId), shownTo: one.shownTo });
const projectOf = (t: Pick<Stored, "projectId">) => backend.projects.find(({ _id }) => _id === t.projectId);
const seenProjects = () => backend.projects.filter((p) => maySeeTask(viewerNow(), shownAs(p)));
// One in a Project is seen by whoever sees the Project, and by nobody once that
// is gone.
const seen = () =>
  backend.tasks.filter((t) => {
    const shown = t.projectId ? projectOf(t) : t;
    return shown !== undefined && maySeeTask(viewerNow(), shownAs(shown));
  });
const seenTemplates = () => backend.templates.filter((one) => maySeeTask(viewerNow(), shownAs(one)));
const refused = (what: "Task" | "Project" | "template") => new ConvexError(`There is no such ${what}, or you may not open it`);

function rowOf(t: Stored) {
  const { _id, title, dueDay, dueMinutes, timeZone, doneAt, sectionId } = t;
  const project = projectOf(t);
  return {
    _id,
    createdAt: backend.tasks.indexOf(t),
    title,
    owner: named(t.ownerId),
    assignee: named(t.assigneeId),
    dueDay,
    dueMinutes,
    timeZone,
    project: project && { _id: project._id, name: project.name, color: project.color, owner: named(project.ownerId) },
    sectionId,
    shownTo: (project ?? t).shownTo,
    hasNotes: t.notes !== undefined,
    subtasksTotal: t.subtasks.length,
    subtasksDone: t.subtasks.filter(({ done }) => done).length,
    repeats: doneAt === undefined ? t.repeats : undefined,
    isDone: doneAt !== undefined,
    isChore: doneAt !== undefined && isChore(t),
    doneAt,
    doneBy: named(t.doneById)?.name,
    tick: decideTask(viewerNow(), { ask: "tick", ...t }),
    mayMove: project !== undefined && decideTask(viewerNow(), { ask: "move", ...t, projectOwnerId: project.ownerId }) === "allow",
  };
}

const isChore = (t: Stored) => backend.chores.some(({ taskId }) => taskId === t._id);
const whyNoChoreOf = (t: Stored) =>
  whyNoChore({ isDone: isDone(t), assigneeRole: roleOf(t.assigneeId ?? ""), usesChores: !backend.noChores.includes(t.assigneeId ?? ""), repeats: t.repeats !== undefined, isInProject: t.projectId !== undefined, shownTo: (projectOf(t) ?? t).shownTo });

const inside = (p: StoredProject) => backend.tasks.filter((t) => t.projectId === p._id);
const inOrder = (tasks: Stored[]) => [...tasks].sort((a, b) => sortAtOf(a) - sortAtOf(b));
const isDone = (t: Stored) => t.doneAt !== undefined;

function listOf({ whose, limit }: Asked) {
  if (backend.limits.at(-1) !== limit) backend.limits.push(limit);
  const me = backend.viewer._id;
  const isMine = (t: Stored) => (t.assigneeId ?? (t.projectId ? undefined : t.ownerId)) === me;
  const isHere = (t: Stored) => (whose === "mine" ? isMine(t) : !(isMine(t) && t.ownerId === me && (projectOf(t) ?? t).shownTo === "owner")) && (isDone(t) || projectOf(t)?.finishedAt === undefined);
  const all = inOrder(seen().filter(isHere));
  const open = all.filter((t) => !isDone(t));
  return {
    tasks: open.slice(0, limit).map(rowOf),
    more: open.length > limit,
    done: all.filter(isDone).reverse().map(rowOf),
    add: decideTask(viewerNow(), { ask: "add" }),
  };
}

function nextOf(taskId: string) {
  const nextId = backend.tasks.find(({ _id }) => _id === taskId)?.nextId;
  const next = seen().find(({ _id }) => _id === nextId);
  return next && { _id: next._id, dueDay: next.dueDay, dueMinutes: next.dueMinutes, timeZone: next.timeZone };
}

function oneOf({ taskId }: Asked) {
  const t = seen().find(({ _id }) => _id === taskId);
  if (!t) return refused("Task");
  const viewer = viewerNow();
  const ownerRole = roleOf(t.ownerId);
  const project = projectOf(t);
  return {
    ...rowOf(t),
    project: project && projectRow(project),
    chore: viewer.role === "parent" && !isDone(t) && roleOf(t.assigneeId ?? "") === "child" ? { whyNot: whyNoChoreOf(t)?.data } : undefined,
    next: nextOf(t._id),
    version: t.version,
    ownerRole,
    notes: t.notes,
    subtasks: t.subtasks,
    change: decideTask(viewer, { ask: "change", ...t, newAssigneeId: t.assigneeId }),
    remove: decideTask(viewer, { ask: "delete", ...t }),
    mayChooseWhoSees: mayChooseWhoSees(viewer, { ownerId: t.ownerId, ownerRole }),
  };
}

function projectRow(p: StoredProject) {
  const { _id, name, color, sections, ownerId, shownTo, finishedAt } = p;
  const doneCount = inside(p).filter(isDone).length;
  return { _id, name, color, sections, owner: named(ownerId), ownerId, ownerRole: roleOf(ownerId), shownTo, openCount: inside(p).length - doneCount, doneCount, isFinished: finishedAt !== undefined, finishedAt };
}

const holdsOthers = (p: StoredProject) => inside(p).some((t) => t.ownerId !== p.ownerId || (t.assigneeId ?? p.ownerId) !== p.ownerId);

function oneProject({ projectId, doneLimit }: Asked) {
  const p = seenProjects().find(({ _id }) => _id === projectId);
  if (!p) return refused("Project");
  if (backend.limits.at(-1) !== doneLimit) backend.limits.push(doneLimit);
  const viewer = viewerNow();
  const { ownerId } = p;
  const all = inOrder(inside(p));
  const [openOnes, doneOnes] = [all.filter((t) => !isDone(t)), all.filter(isDone).reverse().slice(0, doneLimit)];
  const [tasks, done] = [openOnes.map(rowOf), doneOnes.map(rowOf)];
  const isShown = (id: string) => [...tasks, ...done].some(({ _id }) => _id === id);
  return {
    ...projectRow(p),
    version: p.version,
    tasks,
    done,
    ...(viewer.role === "parent" && mayChooseWhoSees(viewer, shownAs(p)) && { words: markOfWords([...openOnes, ...doneOnes]) }),
    orders: (p.orders ?? []).map((order) => ({ ...order, taskIds: order.taskIds.filter(isShown) })).filter(({ taskIds }) => taskIds.length > 0),
    add: decideTask(viewer, { ask: "add" }),
    change: decideProject(viewer, { ask: "change", ownerId }),
    show: decideProject(viewer, { ask: "show", ownerId, holdsOthers: holdsOthers(p) }),
    finish: decideProject(viewer, { ask: "finish", ownerId }),
    remove: decideProject(viewer, { ask: "delete", ownerId, holdsOthers: holdsOthers(p) }),
    mayChooseWhoSees: mayChooseWhoSees(viewer, shownAs(p)),
    maySaveAsTemplate: maySaveAsTemplate(viewer, { ...shownAs(p), holdsOthers: holdsOthers(p) }),
  };
}

// --- A Project Template. ----------------------------------------------------------

const templateRow = ({ _id, name, sections, tasks, ownerId, shownTo, version }: StoredTemplate) => ({ _id, name, sections, taskCount: tasks.length, owner: named(ownerId), ownerId, ownerRole: roleOf(ownerId), shownTo, version });

function templateAnswer(name: string, args: Asked): unknown {
  if (name === "projectTemplates:list") return seenTemplates().map(templateRow);
  if (name === "projectTemplates:kept") {
    const p = seenProjects().find(({ _id }) => _id === args.projectId);
    if (!p) return refused("Project");
    const { tasks, ...others } = goingIn(p, args.withDone === true, String(args.timeZone));
    return { ...others, tasks: tasks.map(({ _id, title, sectionId }) => ({ _id, title, sectionId })) };
  }
  const one = seenTemplates().find(({ _id }) => _id === args.templateId);
  if (!one) return refused("template");
  const viewer = viewerNow();
  return { ...templateRow(one), tasks: one.tasks, start: decideProject(viewer, { ask: "add" }), mayChange: mayChangeTemplate(viewer, one.ownerId), mayChooseWhoSees: mayChooseWhoSees(viewer, shownAs(one)) };
}

// Once for each press.
function pressed(key: string, run: () => Result): Result {
  const press = `${backend.viewer._id} ${key}`;
  const result = backend.presses[press] ?? run();
  backend.presses = { ...backend.presses, [press]: result };
  return result;
}
const requireNoMore = (shownTo: string, than: ShownTask, said: string) => {
  if (!isSeenByNoMore(FAMILY, shownAs({ ownerId: backend.viewer._id, shownTo }), than)) throw new ConvexError(said);
};

// Which Tasks go in, by the backend's rule for one that repeats.
function goingIn(p: StoredProject, withDone: boolean, timeZone: string) {
  const [open, done] = [inside(p).filter((t) => !isDone(t)), withDone ? inOrder(inside(p).filter(isDone)).reverse() : []];
  const series = done.flatMap(({ _id, nextId }) => (nextId ? [[_id, nextId]] : []));
  const once = onceEach(open as unknown as Doc<"tasks">[], done as unknown as Doc<"tasks">[], series as Doc<"tasks">["_id"][][]) as unknown as Stored[];
  const onPage = (some: Stored[]) => sectionsOf(some, p.sections, timeZone, p.orders).flatMap((part) => part.tasks.map((t) => ({ ...t, sectionId: part.id || undefined })));
  const fit = [...onPage(open), ...once].slice(0, MAX_IN_TEMPLATE);
  const tasks = onPage(fit);
  return { tasks, repeats: done.length - once.length, tooMany: open.length + once.length - fit.length };
}

function saveTemplate(args: Asked): Result {
  const { projectId, name, shownTo, withDone, timeZone } = parseSaveTemplate(args);
  const p = seenProjects().find(({ _id }) => _id === projectId);
  if (!p) throw refused("Project");
  if (!maySaveAsTemplate(viewerNow(), { ...shownAs(p), holdsOthers: holdsOthers(p) })) throw new ConvexError("Only whoever may show this Project to more people saves it as a template");
  requireNoMore(shownTo, shownAs(p), "A template is shown to nobody who does not see the Project; look at it again");
  const tasks = goingIn(p, withDone, timeZone).tasks.map(({ title, sectionId, notes, subtasks }) => ({ _id: `kept${++added}`, sectionId, title, notes, subtasks: subtasks.map((s) => s.title) }));
  backend.templates = [...backend.templates, template(`template${++added}`, name, { ownerId: backend.viewer._id, shownTo, sections: p.sections, tasks })];
  return APPLIED;
}

function startFromTemplate(one: StoredTemplate, args: Asked): Result {
  const { name, color, shownTo } = parseStartProject(args);
  requireNoMore(shownTo, shownAs(one), "A Project starts with nobody who does not see its template; look at it again");
  if (isAsked(decideProject(viewerNow(), { ask: "add" }))) return PROPOSED;
  const made = project(`project${++added}`, name, { color, shownTo, ownerId: backend.viewer._id, sections: one.sections });
  backend.projects = [...backend.projects, made];
  const tasks = one.tasks.map(({ title, notes, sectionId, subtasks }) => task(`started${++added}`, title, { notes, sectionId, projectId: made._id, ownerId: backend.viewer._id, assigneeId: undefined, subtasks: subtasks.map((title, i) => ({ id: `s${i}`, title, done: false })) }));
  backend.tasks = [...backend.tasks, ...tasks];
  return APPLIED;
}

function applyToTemplate(name: string, args: Asked): unknown {
  if (name === "projectTemplates:save") return pressed(String(args.key), () => saveTemplate(args));
  const open = (): StoredTemplate => {
    const one = seenTemplates().find(({ _id }) => _id === args.templateId);
    if (!one) throw refused("template");
    if (args.version !== one.version) throw new ConvexError("This template changed since; look at it again");
    return one;
  };
  if (name === "projectTemplates:start") return pressed(String(args.key), () => startFromTemplate(open(), args));
  const one = open();
  if (!mayChangeTemplate(viewerNow(), one.ownerId)) throw new ConvexError("Only a Parent, or whoever saved this template, does this");
  const put = (over: Partial<StoredTemplate> | null) => (backend.templates = backend.templates.flatMap((other) => (other !== one ? [other] : over ? [{ ...one, ...over }] : [])));
  if (name === "projectTemplates:remove") return void put(null);
  const typed = parseChangeTemplate(args);
  const sections = typed.sections.map(({ id, name }) => ({ id: id ?? `n${++added}`, name }));
  const kept = (lines: TemplateLine[], sectionId?: string) => lines.map(({ id, title }) => ({ subtasks: [], ...one.tasks.find(({ _id }) => _id === id), _id: id ?? `kept${++added}`, sectionId, title }));
  const tasks = [...kept(typed.tasks), ...typed.sections.flatMap((section, i) => kept(section.tasks, sections[i].id))];
  put({ name: typed.name, shownTo: typed.shownTo ?? one.shownTo, sections, tasks, version: one.version + 1 });
}

// --- A list that is brought in. -------------------------------------------------

function openThere(projectId: unknown): { titles: string[]; room: number } {
  const p = projectId === undefined ? undefined : seenProjects().find(({ _id }) => _id === projectId);
  if (projectId !== undefined && !p) throw refused("Project");
  const open = backend.tasks.filter((t) => !isDone(t) && (p ? t.projectId === p._id : !t.projectId && t.ownerId === backend.viewer._id));
  return { titles: open.map(({ title }) => title), room: Math.max(0, (p ? MAX_OPEN_IN_PROJECT : MAX_OPEN_TASKS) - open.length) };
}
const ownImport = (importId: unknown) => backend.imports.find((one) => one._id === importId && one.ownerId === backend.viewer._id)!;
const untouched = (one: StoredImport) => backend.tasks.filter((t) => one.taskIds.includes(t._id) && t.version === 1 && !isDone(t)).map(({ _id }) => _id);
const stays = (one: StoredImport) => backend.tasks.filter((t) => one.taskIds.includes(t._id)).length - untouched(one).length;

function importAnswer(name: string, args: Asked): unknown {
  if (viewerNow().role !== "parent") return new ConvexError("Only a Parent can do this");
  if (name === "taskImports:list") return backend.imports.filter(({ ownerId, came }) => ownerId === backend.viewer._id && came > 0);
  const one = ownImport(args.importId);
  if (name === "taskImports:whatGoes") return { goes: untouched(one).length, which: markOf(untouched(one)), stays: stays(one) };
  try {
    return openThere(args.projectId);
  } catch (err) {
    return err;
  }
}

function applyImport(name: string, args: Asked): unknown {
  if (name === "taskImports:takeBack") {
    const one = ownImport(args.importId);
    const ids = untouched(one);
    if (args.which !== markOf(ids) || args.stays !== stays(one)) throw new ConvexError("Some of these Tasks changed since; look at them again");
    backend.tasks = backend.tasks.filter(({ _id }) => !ids.includes(_id));
    const kept = { ...one, takenBack: (one.takenBack ?? 0) + ids.length, taskIds: one.taskIds.filter((id) => !ids.includes(id)) };
    backend.imports = backend.imports.map((other) => (other === one ? kept : other));
    return { gone: ids.length, stays: stays(kept) };
  }
  const { key, from, total, titles, again, shownTo } = parseLines(args);
  const place = args.projectId ? placeOf(args) : { shownTo };
  const before = backend.imports.find((one) => one.key === key);
  if (from > (before?.read ?? 0)) throw new ConvexError("What came in of this list so far is not known any more. Stop here and bring in the rest anew");
  const there = openThere(args.projectId);
  const words = new Set(there.titles.map(wordsOf));
  const taskIds: string[] = [];
  let read = Math.max(from, before?.read ?? 0);
  const rest = titles.slice(read - from);
  let isFull = false;
  for (const title of rest) {
    if (again || !words.has(wordsOf(title))) {
      if ((isFull = taskIds.length === there.room)) break;
      const made = task(`came${++added}`, title, { ownerId: backend.viewer._id, assigneeId: undefined, ...place });
      backend.tasks = [...backend.tasks, made];
      taskIds.push(made._id);
      words.add(wordsOf(title));
    }
    read++;
  }
  const was = before ?? { _id: `import${++added}`, key, ownerId: backend.viewer._id, at: Date.now(), total, projectId: args.projectId ?? undefined, taskIds: [], came: 0 };
  const one: StoredImport = { ...was, read, taskIds: [...was.taskIds, ...taskIds], came: was.came + taskIds.length };
  backend.imports = [one, ...backend.imports.filter((other) => other !== before)];
  return { read, came: one.came, isFull };
}

function answerOf(name: string, args: Asked): unknown {
  if (name in backend.answers) return backend.answers[name] === "loading" ? undefined : backend.answers[name];
  if (name === "members:viewer") return backend.viewer;
  if (name === "members:list") return FAMILY;
  const isOff = viewerNow().level === "off";
  if (name === "tasks:isShown") return !isOff;
  if (isOff && /^(tasks|projects|projectTemplates|taskReminders|taskImports):/.test(name)) return new ConvexError("No Access to Tasks");
  if (name.startsWith("taskImports:")) return importAnswer(name, args);
  if (name.startsWith("projectTemplates:")) return templateAnswer(name, args);
  if (name === "taskReminders:settings") return backend.reminders;
  if (name === "tasks:list") return listOf(args);
  if (name === "tasks:task") return oneOf(args);
  if (name === "projects:list") return { projects: seenProjects().filter((p) => p.finishedAt === undefined).map(projectRow), add: decideProject(viewerNow(), { ask: "add" }) };
  if (name === "projects:finished") {
    if (args.limit > MAX_FINISHED_SHOWN) return new ConvexError("That is not a length for a list");
    const finished = seenProjects().filter((p) => p.finishedAt !== undefined);
    return { projects: finished.slice(0, args.limit).map(projectRow), more: finished.length > args.limit };
  }
  if (name === "projects:project") return oneProject(args);
  if (name === "chores:list") {
    const chores = backend.chores.map(({ taskId, ...chore }) => ({ ...chore, _id: `chore-of-${taskId}`, assigneeName: named(chore.assigneeId)?.name, status: "open", repeats: "never", timeZone: "America/New_York", version: 1 }));
    return { chores, points: [], confirmed: [] };
  }
  // What the rest of the app asks for is not under test here.
  return undefined;
}

type Result = { status: "applied" | "proposed"; next?: ReturnType<typeof nextOf> };
const APPLIED: Result = { status: "applied" };
const PROPOSED: Result = { status: "proposed" };
// Whether a Parent is asked first. What is refused goes no further, as there.
function isAsked(decision: Decision): boolean {
  if (decision === "refuse") throw new ConvexError("Access to Tasks is See: no changes");
  return decision === "propose";
}
let added = 0;

// Where a Task goes, as the backend looks at it: the page told who sees it there.
function placeOf(args: Asked): Partial<Stored> {
  const p = seenProjects().find(({ _id }) => _id === args.projectId);
  if (!p) throw refused("Project");
  if (args.shownTo !== p.shownTo) throw new ConvexError("Who sees that Project changed since; look at it again");
  if (args.sectionId !== undefined && !p.sections.some(({ id }) => id === args.sectionId)) throw new ConvexError("That section is gone; pick another");
  return { projectId: p._id, sectionId: args.sectionId as string | undefined, shownTo: undefined };
}

// A place in the order of a section, or another section. Null, as the backend has it.
function applyMove(name: string, args: Asked): null {
  const viewer = viewerNow();
  const p = seenProjects().find(({ _id }) => _id === args.projectId);
  if (!p) throw refused("Project");
  if (viewer.level === "see") throw new ConvexError("Access to Tasks is See: no changes");
  const put = (orders: StoredProject["orders"]) => (backend.projects = backend.projects.map((one) => (one._id === p._id ? { ...one, orders } : one)));
  if (name === "projects:sortByDay") {
    if (decideProject(viewer, { ask: "change", ownerId: p.ownerId }) !== "allow") throw new ConvexError("Only a Parent, or whoever added this Project, does this");
    put(p.orders?.filter(({ sectionId }) => sectionId !== (args.sectionId ?? "")));
    return null;
  }
  const move = parseMove(args);
  const t = inside(p).find(({ _id }) => _id === move.taskId);
  if (!t) throw new ConvexError("This Task is not in this Project any more");
  if (decideTask(viewer, { ask: "move", ...t, projectOwnerId: p.ownerId }) !== "allow") throw new ConvexError("This Task is not yours to move");
  if (isDone(t)) throw new ConvexError("This Task is done by now. Open it again to move it");
  if (move.sectionId && !p.sections.some(({ id }) => id === move.sectionId)) throw new ConvexError("That section is gone; pick another");
  const [tasks, done] = [inside(p).filter((one) => !isDone(one)).map(rowOf), inside(p).filter(isDone).map(rowOf)];
  const before = { tasks, done, orders: p.orders ?? [] };
  const after = afterMove(before, move);
  if (after === before) throw new ConvexError("The Task beside it was moved or finished meanwhile; look at them again");
  put(after.orders);
  const sectionId = move.sectionId === undefined ? t.sectionId : (move.sectionId ?? undefined);
  if (sectionId !== t.sectionId) edit(t._id, { sectionId, version: t.version + 1 });
  return null;
}

function applyToProject(name: string, args: Asked): Result {
  const viewer = viewerNow();
  if (name === "projects:add") {
    if (isAsked(decideProject(viewer, { ask: "add" }))) return PROPOSED;
    const { sections, ...fields } = parseProject(args);
    const made = project(`project${++added}`, fields.name, { ...fields, ownerId: backend.viewer._id, shownTo: parseShownTo(args.shownTo), sections: sections.map((s, i) => ({ id: `n${i}`, name: s.name })) });
    backend.projects = [...backend.projects, made];
    return APPLIED;
  }
  const p = seenProjects().find(({ _id }) => _id === args.projectId);
  if (!p) throw refused("Project");
  const { ownerId } = p;
  const put = (over: Partial<StoredProject> | null) => (backend.projects = backend.projects.flatMap((one) => (one._id !== p._id ? [one] : over ? [{ ...one, ...over }] : [])));
  if (name === "projects:finish") {
    if (isAsked(decideProject(viewer, { ask: "finish", ownerId }))) return PROPOSED;
    put({ finishedAt: args.finished ? Date.now() : undefined });
    return APPLIED;
  }
  if (args.version !== p.version) throw new ConvexError("This Project changed since; look at it again");
  const isSame = args.tasks === inside(p).length && args.which === markOf(inside(p).map(({ _id }) => _id));
  if (name === "projects:remove") {
    if (!isSame) throw new ConvexError("This Project changed since; look at it again");
    if (isAsked(decideProject(viewer, { ask: "delete", ownerId, holdsOthers: holdsOthers(p) }))) return PROPOSED;
    put(null);
    return APPLIED;
  }
  const { sections, ...fields } = parseProject(args);
  const isShownAnew = args.shownTo !== undefined && args.shownTo !== p.shownTo;
  if (isShownAnew && !isSame) throw new ConvexError("This Project changed since; look at it again");
  if (isAsked(decideProject(viewer, isShownAnew ? { ask: "show", ownerId, holdsOthers: holdsOthers(p) } : { ask: "change", ownerId }))) return PROPOSED;
  put({ ...fields, sections: sections.map((s, i) => ({ id: s.id ?? `n${i}`, name: s.name })), ...(isShownAnew && { shownTo: parseShownTo(args.shownTo) }), version: p.version + 1 });
  return APPLIED;
}

const unticked = (t: Stored) => t.subtasks.map((s) => ({ ...s, done: false }));
const edit = (id: string, over: Partial<Stored>) => (backend.tasks = backend.tasks.map((t) => (t._id === id ? { ...t, ...over } : t)));

// The rule goes along to the next one, and back from one that nobody touched.
function addNext(t: Stored): void {
  const dueDay = t.repeats && nextDay(t.repeats, { dueDay: t.dueDay!, dueMinutes: t.dueMinutes }, Date.now(), "done");
  if (dueDay === undefined) return;
  const _id = `next${++added}`;
  edit(t._id, { repeats: undefined, nextId: _id });
  backend.tasks = [...backend.tasks, { ...t, _id, dueDay, subtasks: unticked(t), version: 1 }];
}
function takeNextBack(t: Stored): void {
  const next = backend.tasks.find(({ _id }) => _id === t.nextId);
  if (!next || next.version > 1 || isDone(next) || next.subtasks.some((s) => s.done)) return;
  edit(t._id, { repeats: next.repeats, nextId: undefined });
  backend.tasks = backend.tasks.filter((one) => one !== next);
}

function apply(name: string, args: Asked): unknown {
  if (name.startsWith("taskImports:")) return applyImport(name, args);
  if (name.startsWith("projectTemplates:")) return applyToTemplate(name, args);
  if (name === "projects:moveTask" || name === "projects:sortByDay") return applyMove(name, args);
  if (name.startsWith("projects:")) return applyToProject(name, args);
  if (name === "taskReminders:change") {
    backend.reminders = { ...backend.reminders, ...args };
    return APPLIED;
  }
  const viewer = viewerNow();
  const me = backend.viewer._id;
  if (name === "tasks:add") {
    const fields = parseTask(args);
    const place = args.projectId ? placeOf(args) : { shownTo: parseShownTo(args.shownTo) };
    if (isAsked(decideTask(viewer, { ask: "add", assigneeId: fields.assigneeId }))) return PROPOSED;
    const subtasks = fields.subtasks.map(({ title }, i) => ({ id: `s${i}`, title, done: false }));
    const repeats = args.repeats ? ruleFor(parseRepeats(args.repeats), fields) : undefined;
    backend.tasks = [...backend.tasks, { ...fields, _id: `added${++added}`, ownerId: me, ...place, subtasks, repeats, version: 1 }];
    return APPLIED;
  }
  const t = seen().find(({ _id }) => _id === args.taskId);
  if (!t) throw refused("Task");
  const put = (over: Partial<Stored> | null) => (backend.tasks = backend.tasks.flatMap((one) => (one._id !== t._id ? [one] : over ? [{ ...one, ...over }] : [])));
  if (name === "tasks:tick") {
    if (isAsked(decideTask(viewer, { ask: "tick", ...t }))) return PROPOSED;
    if (args.done && !isDone(t) && t.repeats && args.dueDay !== undefined && args.dueDay !== t.dueDay) throw new ConvexError("This Task changed since; look at it again");
    if (args.subtaskId) {
      put({ subtasks: t.subtasks.map((s) => (s.id === args.subtaskId ? { ...s, done: args.done } : s)) });
      return APPLIED;
    }
    if (!args.done && isChore(t)) throw new ConvexError("This Task is a Chore now. To have the Task back, a Parent deletes the Chore first");
    if (!args.done && isDone(t) && args.doneAt !== undefined && args.doneAt !== t.doneAt) throw new ConvexError("This Task changed since; look at it again");
    // Whoever did it first stays the one who did.
    const isNew = args.done !== isDone(t);
    if (isNew) {
      put(args.done ? { doneAt: Date.now(), doneById: me } : { doneAt: undefined, doneById: undefined });
      if (args.done) addNext(t);
      else takeNextBack(t);
    }
    return { status: "applied", next: nextOf(t._id), ...(args.done && isNew && !backend.isBefore && { doneAt: Date.now() }) };
  }
  if (name === "tasks:makeChore") {
    if (viewer.role !== "parent") throw new ConvexError("Only a Parent can do this");
    if (isChore(t)) throw new ConvexError("This Task is a Chore already. You find it under Chores");
    const whyNot = whyNoChoreOf(t);
    if (whyNot) throw whyNot;
    if (args.version !== t.version || args.shownTo !== (projectOf(t) ?? t).shownTo) throw new ConvexError("This Task changed since; look at it again");
    const { title, points, dueAt } = args as unknown as StoredChore;
    backend.chores = [...backend.chores, { taskId: t._id, title, points, dueAt, assigneeId: t.assigneeId }];
    put({ doneAt: Date.now(), doneById: me, version: t.version + 1 });
    return null;
  }
  if (args.version !== t.version) throw new ConvexError("This Task changed since; look at it again");
  if (name === "tasks:skip") {
    if (isAsked(decideTask(viewer, { ask: "change", ...t, newAssigneeId: t.assigneeId }))) return PROPOSED;
    put({ dueDay: nextDay(t.repeats!, { dueDay: t.dueDay!, dueMinutes: t.dueMinutes }, Date.now(), "skipped"), subtasks: unticked(t), version: t.version + 1 });
    return APPLIED;
  }
  if (name === "tasks:remove") {
    if (t.repeats && !isDone(t) && !args.andAllToCome) throw new ConvexError("This Task repeats. Load the page again, then say whether all to come go too");
    if (args.andAllToCome && (!t.repeats || isDone(t))) throw new ConvexError("This Task changed since; look at it again");
    if (isAsked(decideTask(viewer, { ask: "delete", ...t }))) return PROPOSED;
    put(null);
    return APPLIED;
  }
  const { subtasks, ...fields } = parseTask(args);
  if (t.projectId && args.projectId === null && args.shownTo === undefined) throw new ConvexError("Say who sees this Task outside the Project");
  const place = args.projectId ? placeOf(args) : { ...(args.projectId === null && { projectId: undefined, sectionId: undefined }), ...(args.shownTo !== undefined && { shownTo: parseShownTo(args.shownTo) }) };
  if (isAsked(decideTask(viewer, { ask: "change", ...t, newAssigneeId: fields.assigneeId }))) return PROPOSED;
  const kept = subtasks.map(({ id, title }, i) => ({ id: id ?? `n${i}`, title, done: t.subtasks.find((s) => s.id === id)?.done ?? false }));
  const asked = args.repeats === undefined ? t.repeats : args.repeats && parseRepeats(args.repeats);
  const repeats = asked ? ruleFor(asked, fields, t.repeats && { rule: t.repeats, dueDay: t.dueDay }) : undefined;
  put({ assigneeId: undefined, dueDay: undefined, dueMinutes: undefined, timeZone: undefined, notes: undefined, ...fields, subtasks: kept, ...place, repeats, version: t.version + 1 });
  return APPLIED;
}

type Query = Parameters<typeof getFunctionName>[0];
type Queries = Record<string, { query: Query; args: Asked }>;

// What the pages show of changes that are not answered yet, as Convex does: over
// each answer until then, and gone with it.
type Shows = (store: { getAllQueries: (query: Query) => { args: Asked; value: unknown }[]; setQuery: (query: Query, args: Asked, value: unknown) => void }, args: Asked) => void;
function shownNow(name: string, args: Asked): unknown {
  let value = answerOf(name, args);
  if (value === undefined || value instanceof Error) return value;
  const store: Parameters<Shows>[0] = { getAllQueries: (query) => (getFunctionName(query) === name ? [{ args, value }] : []), setQuery: (_query, _args, next) => void (value = next) };
  for (const { shows, args: sent } of backend.ahead) shows(store, sent);
  return value;
}

async function send(mutation: Query, args: Asked): Promise<unknown> {
  const name = getFunctionName(mutation);
  backend.calls.push([name, args]);
  await backend.answer;
  if (backend.failure && backend.failsAfter-- <= 0) throw backend.failure;
  return apply(name, args);
}

// What takes the place of the module convex/react.
export const convexReact = {
  useConvexAuth: () => {
    useLive();
    return { isLoading: false, isAuthenticated: backend.signedIn };
  },
  useAction: () => async () => null,
  useQuery: (query: Query, args: Asked) => {
    useLive();
    const answer = shownNow(getFunctionName(query), args);
    if (answer instanceof Error) throw answer;
    return answer;
  },
  // It hands an Error over rather than throwing it.
  useQueries: (queries: Queries) => {
    useLive();
    return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, shownNow(getFunctionName(query), args)]));
  },
  // Asks once, and throws what is refused.
  useConvex: () => ({
    query: async (query: Query, args: Asked) => {
      await backend.answer;
      const answer = answerOf(getFunctionName(query), args);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  }),
  // All of it at once, when a test sets the answer.
  usePaginatedQuery: (query: Query) => {
    useLive();
    const results = backend.answers[getFunctionName(query)];
    if (results instanceof Error) throw results;
    return { results: results ?? [], status: results ? "Exhausted" : "LoadingFirstPage", loadMore: () => {} };
  },
  useMutation: (mutation: Query) =>
    Object.assign(
      async (args: Asked) => {
        const result = await send(mutation, args);
        // The page has what changed before the change is answered.
        refresh();
        if (backend.losesAnswer) throw new Error("No answer");
        return result;
      },
      {
        withOptimisticUpdate: (shows: Shows) => async (args: Asked) => {
          const one = { shows, args };
          backend.ahead = [...backend.ahead, one];
          listeners.forEach((again) => again());
          try {
            return await send(mutation, args);
          } finally {
            backend.ahead = backend.ahead.filter((other) => other !== one);
            refresh();
          }
        },
      },
    ),
  useConvexConnectionState: () => {
    useLive();
    return backend.connection;
  },
};
