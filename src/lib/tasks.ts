// A Task on this device: when it is late, the group it stands in, and the words
// for its day and for who sees it. A day is a number (convex/lib/repeat.ts), the
// same on every device. One with a time is due at one moment, which another
// clock may show on another day. The time zone is the device's, handed in.
import { ConvexError } from "convex/values";
import { CAME_OF_PARENTS } from "../../convex/lib/familyMeetingRules";
import { dayOf, minutesOfDay } from "../../convex/lib/repeat";
import { EVERY_NAMES, nextDay, type TaskRule } from "../../convex/lib/taskRepeats";
import { dueIn, inPlace, putBeside, soonestFirst, whoSees, type Due, type MoveTask, type ProjectColor, type ShownTask, type TaskShownTo } from "../../convex/lib/taskRules";
import { agoText, fromDateInput, toDateInput } from "./time";

const DAY_MS = 24 * 60 * 60_000;

export type { Due };

export function isLate(task: Due, now: number, zone: string): boolean {
  const due = dueIn(task, zone);
  if (!due) return false;
  return due.at === undefined ? due.day < dayOf(now, zone) : due.at < now;
}

// --- The groups of a list. ----------------------------------------------------

// Not "This week": on a Sunday that would be over, and Monday's Tasks later.
const NEAR_DAYS = 7;
const GROUPS = ["Late", "Today", "Next 7 days", "Later", "No date"] as const;
export type GroupName = (typeof GROUPS)[number];

function groupOf(task: Due, now: number, zone: string): GroupName {
  const due = dueIn(task, zone);
  if (!due) return "No date";
  if (isLate(task, now, zone)) return "Late";
  const days = due.day - dayOf(now, zone);
  return days === 0 ? "Today" : days <= NEAR_DAYS ? "Next 7 days" : "Later";
}

// The groups that hold something, each with the soonest first. What has no time
// is due at the end of its day.
export function groupsOf<T extends Due>(tasks: readonly T[], now: number, zone: string): { name: GroupName; tasks: T[] }[] {
  const inOrder = soonestFirst(tasks, zone);
  return GROUPS.map((name) => ({ name, tasks: inOrder.filter((task) => groupOf(task, now, zone) === name) })).filter(({ tasks }) => tasks.length > 0);
}

export type Orders = readonly { sectionId: string; taskIds: readonly string[] }[];

// The parts of a Project: first the Tasks in no section, when there are any, or
// when it has no sections at all, then each section in the order of the Project,
// also one that holds nothing. One whose section is gone is in none. The Tasks of
// each stand in the order that somebody gave them there, or by due day.
export function sectionsOf<T extends Due & { _id: string; sectionId?: string }>(
  tasks: readonly T[],
  sections: readonly { id: string; name: string }[],
  zone: string,
  orders: Orders = [],
): { id: string; name: string; tasks: T[] }[] {
  const standing = (id: string, those: T[]) => inPlace(those, zone, orders.find(({ sectionId }) => sectionId === id)?.taskIds);
  const loose = tasks.filter((task) => !sections.some(({ id }) => id === task.sectionId));
  return [
    ...(loose.length > 0 || sections.length === 0 ? [{ id: "", name: sections.length === 0 ? "To do" : NO_SECTION, tasks: standing("", loose) }] : []),
    ...sections.map(({ id, name }) => ({ id, name, tasks: standing(id, tasks.filter((task) => task.sectionId === id)) })),
  ];
}
export const NO_SECTION = "In no section";

// A Project as it is once a move is made, by the same rules as the backend has: the
// page shows that at once, before it is saved. One that cannot be made, because the
// Task is not here or the one beside it is not, changes nothing.
type Movable = Due & { _id: string; sectionId?: string; createdAt: number };
type OnBoard = { tasks: Movable[]; done: Movable[]; orders: { sectionId: string; taskIds: string[] }[] };
export function afterMove<P extends OnBoard>(project: P, { taskId, sectionId, beside, timeZone }: Omit<MoveTask, "projectId">): P {
  const task = project.tasks.find(({ _id }) => _id === taskId);
  if (!task) return project;
  const from = task.sectionId ?? "";
  const to = sectionId === undefined ? from : (sectionId ?? "");
  const tasks = project.tasks.map((one) => (one === task ? { ...one, sectionId: to || undefined } : one));
  const left = project.orders.map((order) => (to !== from && order.sectionId === from ? { ...order, taskIds: order.taskIds.filter((id) => id !== taskId) } : order));
  const there = asAdded([...tasks, ...project.done].filter((one) => (one.sectionId ?? "") === to));
  const taskIds = beside ? putBeside(there, timeZone, left.find((order) => order.sectionId === to)?.taskIds, taskId, beside) : null;
  if (taskIds === undefined) return project;
  return { ...project, tasks, orders: taskIds ? [...left.filter((order) => order.sectionId !== to), { sectionId: to, taskIds }] : left };
}

// Those that are due alike stand in the order in which they were added.
export const asAdded = <T extends { createdAt: number }>(tasks: readonly T[]): T[] => [...tasks].sort((a, b) => a.createdAt - b.createdAt);

// --- Words. -------------------------------------------------------------------

const yearOf = (day: number) => new Date(day * DAY_MS).getUTCFullYear();
// Made once: a page with 500 Tasks asks for one for each of them.
const inYear = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const withYear = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function dayWords(day: number, today: number): string {
  const near = { [-1]: "Yesterday", 0: "Today", 1: "Tomorrow" }[day - today];
  if (near) return near;
  return (yearOf(day) === yearOf(today) ? inYear : withYear).format(day * DAY_MS);
}

// "Tomorrow, 4:00 PM", and nothing for a Task without a day.
export function dueText(task: Due, now: number, zone: string): string {
  const due = dueIn(task, zone);
  if (!due) return "";
  const day = dayWords(due.day, dayOf(now, zone));
  return due.at === undefined ? day : `${day}, ${new Date(due.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone: zone })}`;
}

export function doneText({ doneBy, doneAt }: { doneBy?: string; doneAt?: number }, now: number): string {
  const when = doneAt === undefined ? "" : agoText(doneAt, now);
  return `Done${doneBy ? ` by ${doneBy}` : ""}${doneBy && when ? "," : ""}${when && ` ${when}`}`;
}

// --- Words of one that repeats. -------------------------------------------------

export const everyText = ({ every }: Pick<TaskRule, "every">): string => (every === "weekday" ? "Every weekday" : EVERY_NAMES[every]);
export const repeatsText = (rule: Pick<TaskRule, "every" | "from">): string => `${everyText(rule)}${rule.from === "done" ? ", counted from the day it is done" : ""}`;

// As dueText, in the middle of a sentence.
export const dueInSentence = (task: Due, now: number, zone: string): string => dueText(task, now, zone).replace(/^(Today|Tomorrow|Yesterday)/, (word) => word.toLowerCase());

// When the next one is due if this one is done or skipped now, by the same rule
// as in the backend; undefined when there is no later day.
export function nextDue(rule: TaskRule, { dueDay, dueMinutes, timeZone }: Due, now: number, how: "done" | "skipped"): Due | undefined {
  const next = dueDay === undefined ? undefined : nextDay(rule, { dueDay, dueMinutes }, now, how);
  return next === undefined ? undefined : { dueDay: next, dueMinutes, timeZone };
}

// What a form says before it is saved: the two that come after this one.
export function comingText(rule: TaskRule, due: Due, now: number, zone: string): string {
  const days = [due.dueDay];
  for (let i = 0; i < 2; i++) {
    const last = days.at(-1);
    days.push(last === undefined ? undefined : nextDay(rule, { ...due, dueDay: last }, now, "done"));
  }
  const [first, second] = days.slice(1).map((dueDay) => (dueDay === undefined ? "" : dueInSentence({ ...due, dueDay }, now, zone)));
  if (!first) return "It is the last one: there is no later day.";
  if (rule.from === "done") return `If it is done today, the next one is due ${first}. If it is done later, the next one is counted from that day.`;
  return `Once it is done, the next one is due ${first}${second && `, then ${second}`}. If it is done late, the days that passed are left out.`;
}

// --- The fields of a form. ------------------------------------------------------

export type TypedDue = { day: string; time: string };

const pad = (n: number) => String(n).padStart(2, "0");

// By this device's clock.
export function typedDue(task: Due, zone: string): TypedDue {
  const due = dueIn(task, zone);
  if (!due) return { day: "", time: "" };
  if (due.at === undefined) return { day: toDateInput(due.day), time: "" };
  const minutes = minutesOfDay(due.at, zone);
  return { day: toDateInput(due.day), time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}` };
}

// What the fields say. When nobody touched them, that is what the Task `had`, in
// the time zone it was set in.
export function dueOf(typed: TypedDue, zone: string, had?: Due): Due {
  if (had) {
    const before = typedDue(had, zone);
    if (before.day === typed.day && before.time === typed.time) return { dueDay: had.dueDay, dueMinutes: had.dueMinutes, timeZone: had.timeZone };
  }
  const dueDay = fromDateInput(typed.day);
  if (dueDay === undefined) {
    if (typed.time) throw new ConvexError("Say on which day, too");
    return {};
  }
  if (!typed.time) return { dueDay };
  const [hours, minutes] = typed.time.split(":").map(Number);
  return { dueDay, dueMinutes: hours * 60 + minutes, timeZone: zone };
}

// --- Who sees it. ---------------------------------------------------------------

type Role = "parent" | "child";

// The choices that the Owner has. `name` is the Child's, for a Parent who
// chooses for them. The Parents see a Child's Private Task, and the words say so.
export function seenChoices(ownerRole: Role, name?: string): [TaskShownTo, string][] {
  if (ownerRole === "child") {
    return [
      ["everyone", "Everyone"],
      ["owner", name ? `${name} and the Parents` : "Only me and my Parents"],
    ];
  }
  return [
    ["everyone", "Everyone"],
    ["parents", "The Parents"],
    ["owner", "Only me"],
  ];
}

type Named = { _id: string; name: string };

// Of a Task or a Project. A Task in a Project is shown by the Project's Owner.
export function seenText({ owner: addedBy, shownTo, project }: { owner?: Named; shownTo?: string; project?: { owner?: Named } }, viewer: { _id: string; role: Role }): string {
  const owner = project ? project.owner : addedBy;
  if (shownTo === "everyone") return "Everyone";
  if (owner?._id === viewer._id) return viewer.role === "child" ? "Only you and your Parents" : shownTo === "parents" ? "The Parents" : "Only you";
  return shownTo === "parents" || !owner ? "The Parents" : `${owner.name} and the Parents`;
}

// "Theo and Mia"
export const inWords = (parts: string[]) => new Intl.ListFormat("en-US").format(parts);
const names = (who: readonly Named[]) => inWords(who.map(({ name }) => name));

// What is asked before something is shown in another way, by name: who will see it
// and who will not any more. Nothing when that is nobody. `what` is the Task, or
// the Project with its Tasks, and `after` what else comes of it for those who no
// longer see it. Whoever sees it already, but did not when somebody began to
// type, will see what is typed: `begun` is who saw it then.
export function askBeforeShowing(members: readonly (Named & { role: Role })[], what: string, was: ShownTask, will: ShownTask, after = "", begun = was): string | null {
  const [saw, sees, knew] = [was, will, begun].map((shown) => whoSees(members, shown));
  const [more, fewer] = [sees.filter((m) => !saw.includes(m) || !knew.includes(m)), saw.filter((m) => !sees.includes(m))];
  if (more.length === 0 && fewer.length === 0) return null;
  return [
    ...(more.length > 0 ? [`${names(more)} will see ${what}.`] : []),
    ...(fewer.length > 0 ? [`${names(fewer)} will no longer see ${what}.${after}`] : []),
    "Go on?",
  ].join(" ");
}

const OF_PARENTS =
  "Some of this came of a Parents' Meeting, so its words were written for the Parents. A Child will read the title, the notes and each part of it from now on. Nothing says where it came from. Did you read it once more, and is it right that a Child sees it?";
// Sends a change of who sees something. When any of it came of a Parents' Meeting the server
// says so and saves nothing, and then this asks. Null after a no, and when `page` is not
// shown any more by then: whoever signed out may have given the phone to a Child.
export async function sendTold<T>(page: { readonly current: Element | null }, send: (told: { isTold?: true }) => Promise<T>): Promise<T | null> {
  try {
    return await send({});
  } catch (err) {
    if (!(err instanceof ConvexError) || err.data !== CAME_OF_PARENTS) throw err;
    const isShown = page.current !== null && page.current.closest("[hidden]") === null;
    return isShown && window.confirm(OF_PARENTS) ? await send({ isTold: true }) : null;
  }
}

// What comes of the Tasks in a Project for those who will no longer see it: what
// they added goes out with them (convex/lib/projects.ts), and the rest stays.
export function leavingText(members: readonly (Named & { role: Role })[], tasks: readonly { owner?: Named }[], was: ShownTask, will: ShownTask): string {
  if (tasks.length === 0) return "";
  const sees = whoSees(members, will);
  const theirs = whoSees(members, was)
    .filter((m) => !sees.includes(m))
    .map(({ _id, name }) => ({ name, count: tasks.filter(({ owner }) => owner?._id === _id).length }))
    .filter(({ count }) => count > 0);
  if (theirs.length === 0) return " What was given to them there is for Anyone then.";
  const isOne = theirs.length === 1 && theirs[0].count === 1;
  const what = inWords(theirs.map(({ name, count }) => `${tasksText(count)} that ${name} added`));
  return ` But ${what} ${isOne ? "leaves it and stays" : "leave it and stay"} theirs, seen by them and the Parents. What else was given to them there is for Anyone then.`;
}

// --- Words of a Project. ---------------------------------------------------------

type Counted = { openCount: number; doneCount: number };

export function countText({ openCount, doneCount }: Counted): string {
  const all = openCount + doneCount;
  return all === 0 ? "No Tasks yet" : `${doneCount} of ${all} done`;
}

export const tasksText = (count: number): string => (count === 1 ? "1 Task" : `${count} Tasks`);

// The colors by name, as the page offers them.
export const COLOR_NAMES: Record<ProjectColor, string> = { teal: "Teal", blue: "Blue", purple: "Purple", pink: "Pink", red: "Red", orange: "Orange", yellow: "Yellow", green: "Green" };
