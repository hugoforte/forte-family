// Chores (glossary): Tasks that earn Points when a Parent confirms them. Every
// change but a Parent's confirming or sending back is a kind of change for
// applyOrPropose, so Access and Proposals judge it the same way for a Member
// and for an Agent. A Child marks their own Chore done (doOwn); adding,
// editing, assigning and deleting wait as a Proposal for a Child
// (CHILD_MAY_ONLY) and, for assigning and deleting, for every Agent
// (ALWAYS_PROPOSALS).
import { ConvexError, type Infer } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { levelFor, type Caller } from "./access";
import { recordChangeIn } from "./activity";
import { dropEarlierVersions, keepEarlierVersion } from "./earlierVersions";
import { notify, parentIds, syncReminder } from "./notify";
import type { ProposalKind } from "./proposals";
import { asObject, optionalId, parseId, parseTitle, parseVersion } from "./parse";
import { isTimeZone, minutesOfDay, REPEATS, type Repeats } from "./repeat";
import type { activityActionValidator } from "../schema";

// The most Chores open or waiting for a Parent at once, so every read of
// them stays small. Only adding counts against it: confirming makes at most
// one new Chore for the one it takes off, and nothing else adds one.
export const MAX_OPEN_CHORES = 200;
export const MAX_POINTS = 1000;
const MAX_TITLE = 100;

export type ChoreFields = { title: string; points: number; dueAt?: number; repeats: Repeats; timeZone: string };

export function parseFields(o: Record<string, unknown>): ChoreFields {
  const title = parseTitle(o.title, "A Chore", MAX_TITLE);
  const points = o.points;
  if (!Number.isInteger(points) || (points as number) < 1 || (points as number) > MAX_POINTS) {
    throw new ConvexError(`A Chore earns from 1 to ${MAX_POINTS} Points`);
  }
  let dueAt: number | undefined;
  if (o.dueAt !== undefined && o.dueAt !== null) {
    // Between 2000 and 2200, so a mistyped date is caught.
    if (typeof o.dueAt !== "number" || !Number.isFinite(o.dueAt) || o.dueAt < 946684800000 || o.dueAt > 7258118400000) {
      throw new ConvexError("That is not a due time");
    }
    // To the minute, as the app shows and edits it, so saving a Chore
    // unchanged in the app is not a change.
    dueAt = Math.floor(o.dueAt / 60_000) * 60_000;
  }
  const repeats = o.repeats ?? "never";
  if (typeof repeats !== "string" || !(REPEATS as readonly string[]).includes(repeats)) {
    throw new ConvexError("A Chore repeats never, daily or weekly");
  }
  if (repeats !== "never" && dueAt === undefined) throw new ConvexError("A repeating Chore needs a due time");
  if (typeof o.timeZone !== "string" || !isTimeZone(o.timeZone)) throw new ConvexError("That is not a time zone");
  return { title, points: points as number, ...(dueAt === undefined ? {} : { dueAt }), repeats: repeats as Repeats, timeZone: o.timeZone };
}

// The Child a Chore can be given to.
export async function childFor(ctx: MutationCtx, raw: string | undefined): Promise<Doc<"members"> | undefined> {
  if (raw === undefined) return undefined;
  const id = ctx.db.normalizeId("members", raw);
  const member = id ? await ctx.db.get("members", id) : null;
  if (!member) throw new ConvexError("That Member is no longer in the Family");
  if (member.role !== "child") throw new ConvexError("Only a Child does Chores");
  return member;
}

// The Chore, as the caller saw it when they gave its version.
export async function choreFor(ctx: MutationCtx, raw: string, version?: number): Promise<Doc<"chores">> {
  const id = ctx.db.normalizeId("chores", raw);
  const chore = id ? await ctx.db.get("chores", id) : null;
  if (!chore) throw new ConvexError("That Chore is gone");
  if (version !== undefined && chore.version !== version) {
    throw new ConvexError(`The Chore ${chore.title} changed since; look at it again`);
  }
  return chore;
}

// Whether some Chore waits for a Parent, for the Family Meeting. Not how many: a Child would
// take off their own, and know the number of the others. No, while their Access is Off.
export async function waitsToConfirm(ctx: QueryCtx, caller: Caller): Promise<boolean> {
  if ((await levelFor(ctx, caller, "choresAndRewards")) === "off") return false;
  const one = await ctx.db
    .query("chores")
    .withIndex("by_status", (q) => q.eq("status", "done"))
    .first();
  return one !== null;
}

function requireNotConfirmed(chore: Doc<"chores">) {
  if (chore.status === "confirmed") throw new ConvexError(`The Chore ${chore.title} is already confirmed`);
}

async function memberName(ctx: MutationCtx, id: Id<"members"> | undefined): Promise<string | undefined> {
  return id ? (await ctx.db.get("members", id))?.name : undefined;
}

const dueFormat = (timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const REPEAT_WORDS: Record<Repeats, string> = { never: "", daily: "every day", weekly: "every week" };

// "Feed the cat (5 Points, for Sam, due Mon, Jan 5, 6:00 PM, every day)".
export function describeChore(fields: ChoreFields, assigneeName: string | undefined): string {
  const parts = [
    `${fields.points} ${fields.points === 1 ? "Point" : "Points"}`,
    assigneeName ? `for ${assigneeName}` : "for any Child",
    ...(fields.dueAt === undefined ? [] : [`due ${dueFormat(fields.timeZone).format(new Date(fields.dueAt))}`]),
    ...(fields.repeats === "never" ? [] : [REPEAT_WORDS[fields.repeats]]),
  ];
  return `${fields.title} (${parts.join(", ")})`;
}

// Records a change in Chores and Rewards in the Activity.
export async function recordChange(
  ctx: MutationCtx,
  action: Infer<typeof activityActionValidator>,
  caller: Caller,
  subjectId: Id<"members"> | undefined,
  summary: string,
): Promise<Id<"activity">> {
  return await recordChangeIn(ctx, "choresAndRewards", action, caller, subjectId, summary);
}

// The fields a Chore's edit changes, as an Agent's edit keeps them to put back.
export function editedChoreFields(chore: Doc<"chores">) {
  return { title: chore.title, points: chore.points, dueAt: chore.dueAt, dueMinutes: chore.dueMinutes, repeats: chore.repeats, timeZone: chore.timeZone };
}

// --- The kinds of change. -----------------------------------------------------

type AddArgs = ChoreFields & { assigneeId?: string };
type EditArgs = ChoreFields & { choreId: string; version: number };
// No version: who does a Chore does not depend on its other fields, so an
// edit approved first does not stop a reassignment proposed with it.
type AssignArgs = { choreId: string; assigneeId?: string };
type DeleteArgs = { choreId: string; version: number };
type DoneArgs = { choreId: string };

// What a Chore keeps of its due time: when, and the time of day it repeats at.
export function dueFields(fields: ChoreFields): Pick<Doc<"chores">, "dueAt" | "dueMinutes"> {
  return fields.dueAt === undefined
    ? { dueAt: undefined, dueMinutes: undefined }
    : { dueAt: fields.dueAt, dueMinutes: minutesOfDay(fields.dueAt, fields.timeZone) };
}

async function checkAdd(ctx: MutationCtx, args: AddArgs) {
  await childFor(ctx, args.assigneeId);
  let count = 0;
  for (const status of ["open", "done"] as const) {
    count += (
      await ctx.db
        .query("chores")
        .withIndex("by_status", (q) => q.eq("status", status))
        .take(MAX_OPEN_CHORES)
    ).length;
  }
  if (count >= MAX_OPEN_CHORES) throw new ConvexError(`A Family has at most ${MAX_OPEN_CHORES} Chores to do at once`);
}

const add: ProposalKind<AddArgs> = {
  area: "choresAndRewards",
  operation: (args) => (args.assigneeId ? "assignChore" : "add"),
  parse: (raw) => {
    const o = asObject(raw);
    const assigneeId = optionalId(o.assigneeId, "assigneeId");
    return { ...parseFields(o), ...(assigneeId ? { assigneeId } : {}) };
  },
  check: checkAdd,
  summarize: async (args, ctx) => `Add the Chore ${describeChore(args, (await childFor(ctx, args.assigneeId))?.name)}`,
  apply: async (ctx, args, proposer) => void (await addChore(ctx, args, proposer)),
};

// Whoever calls it has asked whether the caller may.
export async function addChore(ctx: MutationCtx, args: AddArgs, caller: Caller): Promise<Id<"chores">> {
  await checkAdd(ctx, args);
  const assignee = await childFor(ctx, args.assigneeId);
  const { assigneeId: _, ...fields } = args;
  const choreId = await ctx.db.insert("chores", { ...fields, ...dueFields(fields), assigneeId: assignee?._id, status: "open", version: 1 });
  await syncReminder(ctx, choreId);
  await recordChange(ctx, "chore.added", caller, assignee?._id, describeChore(args, assignee?.name));
  return choreId;
}

// Whether a Chore is there and nobody has earned its Points yet.
export async function isToBeEarned(ctx: QueryCtx, choreId: Id<"chores">): Promise<boolean> {
  const chore = await ctx.db.get("chores", choreId);
  return chore !== null && chore.status !== "confirmed";
}

async function checkEdit(ctx: MutationCtx, args: EditArgs) {
  requireNotConfirmed(await choreFor(ctx, args.choreId, args.version));
}

const edit: ProposalKind<EditArgs> = {
  area: "choresAndRewards",
  operation: "edit",
  parse: (raw) => {
    const o = asObject(raw);
    return { ...parseFields(o), choreId: parseId(o.choreId, "choreId"), version: parseVersion(o.version) };
  },
  check: checkEdit,
  summarize: async (args, ctx) => {
    const chore = await choreFor(ctx, args.choreId);
    return `Change the Chore ${chore.title} to ${describeChore(args, await memberName(ctx, chore.assigneeId))}`;
  },
  apply: async (ctx, args, proposer) => {
    await checkEdit(ctx, args);
    const chore = await choreFor(ctx, args.choreId);
    const { choreId: _, version: __, ...fields } = args;
    await ctx.db.patch("chores", chore._id, { ...fields, ...dueFields(fields), version: chore.version + 1 });
    await syncReminder(ctx, chore._id);
    const activityId = await recordChange(ctx, "chore.changed", proposer, chore.assigneeId, describeChore(fields, await memberName(ctx, chore.assigneeId)));
    await keepEarlierVersion(ctx, proposer, activityId, "chore", chore._id, chore.version + 1, editedChoreFields(chore));
  },
};

async function checkAssign(ctx: MutationCtx, args: AssignArgs) {
  requireNotConfirmed(await choreFor(ctx, args.choreId));
  await childFor(ctx, args.assigneeId);
}

const assign: ProposalKind<AssignArgs> = {
  area: "choresAndRewards",
  operation: "assignChore",
  parse: (raw) => {
    const o = asObject(raw);
    const assigneeId = optionalId(o.assigneeId, "assigneeId");
    return { choreId: parseId(o.choreId, "choreId"), ...(assigneeId ? { assigneeId } : {}) };
  },
  check: checkAssign,
  summarize: async (args, ctx) => {
    const chore = await choreFor(ctx, args.choreId);
    const child = await childFor(ctx, args.assigneeId);
    return child ? `Give the Chore ${chore.title} to ${child.name}` : `Open the Chore ${chore.title} to any Child`;
  },
  apply: async (ctx, args, proposer) => {
    await checkAssign(ctx, args);
    const chore = await choreFor(ctx, args.choreId);
    const child = await childFor(ctx, args.assigneeId);
    // A Chore done by someone else goes back to be done again.
    const keepsDone = chore.status === "done" && (child === undefined || chore.doneById === child._id);
    await dropEarlierVersions(ctx, "chore", chore._id);
    await ctx.db.patch("chores", chore._id, {
      assigneeId: child?._id,
      ...(keepsDone ? {} : { status: "open" as const, doneAt: undefined, doneById: undefined }),
    });
    await syncReminder(ctx, chore._id);
    await recordChange(ctx, "chore.changed", proposer, child?._id, child ? `${chore.title}, now for ${child.name}` : `${chore.title}, now for any Child`);
  },
};

// A confirmed Chore is the record of Points earned, so it stays.
async function checkDelete(ctx: MutationCtx, args: DeleteArgs) {
  requireNotConfirmed(await choreFor(ctx, args.choreId, args.version));
}

const remove: ProposalKind<DeleteArgs> = {
  area: "choresAndRewards",
  operation: "delete",
  parse: (raw) => {
    const o = asObject(raw);
    return { choreId: parseId(o.choreId, "choreId"), version: parseVersion(o.version) };
  },
  check: checkDelete,
  summarize: async (args, ctx) => `Delete the Chore ${(await choreFor(ctx, args.choreId)).title}`,
  apply: async (ctx, args, proposer) => {
    await checkDelete(ctx, args);
    const chore = await choreFor(ctx, args.choreId);
    await ctx.db.delete("chores", chore._id);
    await dropEarlierVersions(ctx, "chore", chore._id);
    await syncReminder(ctx, chore._id);
    await recordChange(ctx, "chore.deleted", proposer, chore.assigneeId, chore.title);
  },
};

// The Child who marks a Chore done: the caller, or the Child whose Agent it is.
async function checkDone(ctx: MutationCtx, args: DoneArgs, caller: Caller): Promise<{ chore: Doc<"chores">; child: Doc<"members"> }> {
  if (caller.kind === "familyAgent" || caller.member.role !== "child") {
    throw new ConvexError("Only the Child who does a Chore marks it done; a Parent confirms it");
  }
  const chore = await choreFor(ctx, args.choreId);
  if (chore.status !== "open") throw new ConvexError(`The Chore ${chore.title} is already done`);
  if (chore.assigneeId !== undefined && chore.assigneeId !== caller.member._id) {
    throw new ConvexError(`The Chore ${chore.title} is someone else's`);
  }
  return { chore, child: caller.member };
}

const markDone: ProposalKind<DoneArgs> = {
  area: "choresAndRewards",
  operation: "doOwn",
  parse: (raw) => ({ choreId: parseId(asObject(raw).choreId, "choreId") }),
  check: async (ctx, args, caller) => {
    await checkDone(ctx, args, caller);
  },
  summarize: async (args, ctx) => `Mark the Chore ${(await choreFor(ctx, args.choreId)).title} done`,
  apply: async (ctx, args, proposer) => {
    const { chore, child } = await checkDone(ctx, args, proposer);
    await dropEarlierVersions(ctx, "chore", chore._id);
    await ctx.db.patch("chores", chore._id, { status: "done", doneAt: Date.now(), doneById: child._id });
    await syncReminder(ctx, chore._id);
    await recordChange(ctx, "chore.done", proposer, child._id, chore.title);
    await notify(ctx, await parentIds(ctx), {
      title: `${child.name} did ${chore.title}`,
      body: `Confirm it to give ${chore.points} ${chore.points === 1 ? "Point" : "Points"}.`,
      url: "/chores",
    });
  },
};

export const CHORE_KINDS = {
  "chore.add": add,
  "chore.edit": edit,
  "chore.assign": assign,
  "chore.delete": remove,
  "chore.markDone": markDone,
} satisfies Record<string, ProposalKind<any>>;

// A Member leaves: their Chores are open to any Child again, and one they
// marked done goes back to be done. Their Points rows stay, as the record of
// what was earned, and confirmed Chores keep their name as history.
export async function releaseChoresOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const found: Doc<"chores">[] = [];
  for (const status of ["open", "done"] as const) {
    found.push(
      ...(await ctx.db
        .query("chores")
        .withIndex("by_assignee", (q) => q.eq("assigneeId", memberId).eq("status", status))
        .take(MAX_OPEN_CHORES)),
      ...(await ctx.db
        .query("chores")
        .withIndex("by_doneBy", (q) => q.eq("doneById", memberId).eq("status", status))
        .take(MAX_OPEN_CHORES)),
    );
  }
  const seen = new Set<Id<"chores">>();
  for (const chore of found) {
    if (seen.has(chore._id)) continue;
    seen.add(chore._id);
    const current = (await ctx.db.get("chores", chore._id))!;
    await dropEarlierVersions(ctx, "chore", current._id);
    await ctx.db.patch("chores", current._id, {
      assigneeId: current.assigneeId === memberId ? undefined : current.assigneeId,
      ...(current.doneById === memberId ? { status: "open" as const, doneAt: undefined, doneById: undefined } : {}),
    });
    await syncReminder(ctx, current._id);
  }
}
