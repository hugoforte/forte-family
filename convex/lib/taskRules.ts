// The rules of Tasks (ADR-0014): who sees which Task, what is a Child's own to
// do, and what a Task may hold. Free of the database, so each rule is tested as
// a table (taskRules.test.ts); taskAccess.ts and tasks.ts apply them.
import { ConvexError } from "convex/values";
import { decide, type AccessLevel, type CallerKind, type Change, type Decision } from "./accessRules";
import { isDay } from "./calendarRules";
import { asObject, optionalId, parseTitle } from "./parse";
import { isTimeZone } from "./repeat";

// For each Owner, so that nobody learns from a limit how many Tasks others keep.
export const MAX_OPEN_TASKS = 500;
export const MAX_TASK_TITLE = 250;
export const MAX_TASK_NOTES = 4000;
export const MAX_SUBTASKS = 30;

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

// Only the Owner says who sees a Task, and a Parent for a Child's.
export const mayChooseWhoSees = (viewer: Viewer, task: ShownTask): boolean =>
  maySeeTask(viewer, task) && (viewer.memberId === task.ownerId || (viewer.role === "parent" && task.ownerRole === "child"));

// Whose list a Task is on: the Member's it is given to, or else its Owner's.
export const isMine = (memberId: string | undefined, task: { ownerId: string; assigneeId?: string }): boolean =>
  memberId !== undefined && (task.assigneeId ?? task.ownerId) === memberId;

// What someone asks to do with a Task. Given to nobody means that anyone may do it.
type Given = { ownerId: string; assigneeId?: string };
export type TaskAsk =
  | { ask: "add"; assigneeId?: string }
  | ({ ask: "change"; newAssigneeId?: string } & Given)
  // Its tick, and those of its subtasks, on or off.
  | ({ ask: "tick" } & Given)
  | ({ ask: "delete" } & Given);

// The operation Access judges it as. A Member's own part (doOwn), which is all
// that a Child does without a Parent's yes, is to add a Task for themselves or
// for Anyone, to change or delete one that they added and that is given to
// nobody else, and to tick one given to them or to Anyone. Once a Parent said
// yes to give theirs to someone else, a change to it needs a yes too. An Agent's
// delete is a delete, whoever's Task it is (ADR-0005).
export function askAs(caller: { kind: CallerKind; memberId?: string }, t: TaskAsk): Change {
  const isForOthers = (assigneeId: string | undefined) => assigneeId !== undefined && assigneeId !== caller.memberId;
  if (t.ask === "add") return isForOthers(t.assigneeId) ? "assignTaskToSomeoneElse" : "doOwn";
  if (t.ask === "tick") return isForOthers(t.assigneeId) ? "edit" : "doOwn";
  const isOwn = caller.memberId !== undefined && t.ownerId === caller.memberId && !isForOthers(t.assigneeId);
  if (t.ask === "delete") return isOwn && caller.kind === "member" ? "doOwn" : "delete";
  if (t.newAssigneeId !== t.assigneeId && isForOthers(t.newAssigneeId)) return "assignTaskToSomeoneElse";
  return isOwn ? "doOwn" : "edit";
}

// What Access says to it, for the app to offer it, to offer to ask for it, or
// neither.
export const decideTask = (viewer: Viewer, ask: TaskAsk): Decision =>
  decide(viewer.kind, viewer.level, askAs(viewer, ask), { area: "tasks", child: viewer.role === "child" });

// --- What the lists sort by. ------------------------------------------------

const DAY_MINUTES = 24 * 60;

// One number, so that one index gives a list in its order: for an open Task its
// due day and minute, one without a time at the end of its day and one without a
// day after all others; for a done one, when it was done.
export const sortAtOf = (task: { dueDay?: number; dueMinutes?: number; doneAt?: number }): number =>
  task.doneAt ?? (task.dueDay === undefined ? Number.MAX_SAFE_INTEGER : task.dueDay * DAY_MINUTES + (task.dueMinutes ?? DAY_MINUTES - 1));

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

export function parseShownTo(raw: unknown): TaskShownTo {
  const known = TASK_SHOWN_TO.find((to) => to === raw);
  if (!known) throw new ConvexError("A Task is shown to its Owner, the Parents or everyone");
  return known;
}
