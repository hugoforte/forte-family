// What tasks.test.ts and projects.test.ts share: a made-up Family, and what it
// does with its Tasks. Convex deploys no file with two dots in its name.
import { ConvexError } from "convex/values";
import { expect } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { AccessLevel } from "./lib/accessRules";
import { markOf, sortAtOf } from "./lib/taskRules";
import type { AddTask, ChangeTask } from "./lib/tasks";
import { describeActivity } from "../src/lib/activity";
import { familyWithParentAndChild, newTest } from "./test.setup";

export type T = ReturnType<typeof newTest>;
export type As = Pick<T, "query" | "mutation" | "action">;

const DAY = 24 * 60 * 60_000;
export const NOW = Date.UTC(2027, 0, 4, 12);
export const TODAY = Math.floor(NOW / DAY);

export const PEOPLE = ["pat", "alex", "sam", "robin"] as const;
export type Person = (typeof PEOPLE)[number];
export const NOBODY = ["removedParent", "removedChild", "stranger", "signedOut"] as const;

// Pat and Alex are Parents, Sam and Robin Children; one more of each was removed.
export async function familyIn(t: T) {
  const { parentId: pat, childId: sam, asParent, asChild, asStranger } = await familyWithParentAndChild(t);
  const ids = await t.run(async (ctx) => {
    const member = async (name: string, role: "parent" | "child") =>
      await ctx.db.insert("members", { name, email: `${name.toLowerCase()}@example.org`, role, workosUserId: `user_${name.toLowerCase()}` });
    return { alex: await member("Alex", "parent"), robin: await member("Robin", "child"), max: await member("Max", "parent"), kim: await member("Kim", "child") };
  });
  await asParent.mutation(api.members.remove, { memberId: ids.max });
  await asParent.mutation(api.members.remove, { memberId: ids.kim });
  const as: Record<Person | (typeof NOBODY)[number], As> = {
    pat: asParent,
    alex: t.withIdentity({ subject: "user_alex" }),
    sam: asChild,
    robin: t.withIdentity({ subject: "user_robin" }),
    removedParent: t.withIdentity({ subject: "user_max" }),
    removedChild: t.withIdentity({ subject: "user_kim" }),
    stranger: asStranger,
    signedOut: t,
  };
  return { t, as, ids: { pat, sam, ...ids } };
}
export type Family = Awaited<ReturnType<typeof familyIn>>;
export const everybody = async () => await familyIn(newTest());

export type Row = Omit<Doc<"tasks">, "_id" | "_creationTime">;
export const words = (key: string) => ({ title: `Title-of-${key}`, notes: `Notes-of-${key}`, subtask: `Subtask-of-${key}` });

// Puts a Task there as it would be in the database, whatever the rules say of it.
// With `every`, it repeats.
export async function put({ t }: Pick<Family, "t">, key: string, fields: Partial<Row> & Pick<Row, "ownerId">, every?: string): Promise<Id<"tasks">> {
  return await t.run(async (ctx) => {
    const { title, notes, subtask } = words(key);
    const row: Row = { title, status: "open", hasNotes: true, subtasksTotal: 1, subtasksDone: 0, version: 1, ...fields, sortAt: sortAtOf(fields) };
    const taskId = await ctx.db.insert("tasks", row);
    await ctx.db.insert("taskDetails", { taskId, notes, subtasks: [{ id: "one", title: subtask, done: false }] });
    if (every) await ctx.db.insert("taskRepeats", { taskId, every, from: "due", firstDay: row.dueDay ?? 0, timeZone: "UTC", done: [] });
    const project = row.projectId && (await ctx.db.get("projects", row.projectId));
    const count = row.status === "open" ? "openCount" : "doneCount";
    if (project) await ctx.db.patch("projects", project._id, { [count]: project[count] + 1 });
    return taskId;
  });
}

export type ProjectRow = Omit<Doc<"projects">, "_id" | "_creationTime">;
// The same of a Project, with two sections.
export async function putProject({ t }: Pick<Family, "t">, key: string, fields: Partial<ProjectRow> & Pick<ProjectRow, "ownerId" | "shownTo">): Promise<Id<"projects">> {
  const sections = [{ id: "buy", name: `Buy-of-${key}` }, { id: "do", name: `Do-of-${key}` }];
  return await t.run(async (ctx) => await ctx.db.insert("projects", { name: `Name-of-${key}`, color: "teal", sections, status: "open", openCount: 0, doneCount: 0, version: 1, ...fields }));
}

export async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (err) {
    return err instanceof ConvexError ? err.data : (err as Error).message;
  }
  return "no refusal";
}

// All that a change could leave behind.
export const everything = async (t: T) =>
  JSON.stringify(
    await t.run(async (ctx) => [
      await ctx.db.query("tasks").collect(),
      await ctx.db.query("taskDetails").collect(),
      await ctx.db.query("taskRepeats").collect(),
      await ctx.db.query("taskReminders").collect(),
      await ctx.db.query("taskTaken").collect(),
      await ctx.db.query("taskImports").collect(),
      await ctx.db.query("taskImportKeys").collect(),
      await ctx.db.query("taskOrders").collect(),
      await ctx.db.query("taskSeries").collect(),
      await ctx.db.query("taskChores").collect(),
      await ctx.db.query("meetingTasks").collect(),
      await ctx.db.query("tasksOfParents").collect(),
      await ctx.db.query("chores").collect(),
      await ctx.db.query("projects").collect(),
      await ctx.db.query("projectTemplates").collect(),
      await ctx.db.query("projectTemplateTasks").collect(),
      await ctx.db.query("projectTemplateUses").collect(),
      await ctx.db.query("proposals").collect(),
      await ctx.db.query("activity").collect(),
    ]),
  );

export const setAccess = async (f: Family, who: "sam" | "robin", level: AccessLevel) =>
  await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids[who] }, area: "tasks", level });

// --- What the Family does. -----------------------------------------------------

export const MILK: AddTask = { title: "Buy milk", shownTo: "everyone", subtasks: [] };
export const all = async (t: T) => await t.run(async (ctx) => await ctx.db.query("tasks").collect());
export const rules = async (t: T) => await t.run(async (ctx) => await ctx.db.query("taskRepeats").collect());
export const newest = async (t: T) => (await all(t)).at(-1)!;
export const add = async (f: Family, as: Person, over: Partial<AddTask> = {}) => {
  expect(await f.as[as].mutation(api.tasks.add, { ...MILK, ...over })).toEqual({ status: "applied" });
  return (await newest(f.t))._id;
};
export const read = async (f: Family, taskId: string, as: Person = "pat") => await f.as[as].query(api.tasks.task, { taskId });
// What the app sends to change one: all that its form holds.
export const form = async (f: Family, taskId: string, over: Partial<ChangeTask> = {}, as: Person = "pat"): Promise<ChangeTask> => {
  const { version, title, assignee, dueDay, dueMinutes, timeZone, notes, subtasks } = await read(f, taskId, as);
  return { taskId, version, title, assigneeId: assignee?._id, dueDay, dueMinutes, timeZone, notes, subtasks: subtasks.map(({ id, title }) => ({ id, title })), ...over };
};
export const change = async (f: Family, as: Person, taskId: string, over: Partial<ChangeTask>) => await f.as[as].mutation(api.tasks.change, await form(f, taskId, over, as));
// What the app sends when it asked about all the Tasks of a Project.
export const toldOf = async (f: Pick<Family, "t">, projectId: string) => {
  const inIt = (await all(f.t)).filter((task) => task.projectId === projectId).map((task) => task._id);
  return { tasks: inIt.length, which: markOf(inIt) };
};
export const waiting = async (f: Family) => (await f.as.pat.query(api.proposals.pending, {})).entries;
export const lines = async (f: Family) => (await f.as.alex.query(api.activity.recent, {})).filter((e) => e.area === "tasks").map((e) => describeActivity(e));
export const approve = async (f: Family, approve = true) => await f.as.pat.mutation(api.proposals.decide, { proposalId: (await waiting(f))[0]._id, approve });
