// The Chores and Rewards Area's Chores and Points, for Members in the app.
// Changes go through applyOrPropose with the kinds in lib/chores.ts; only a
// Parent's confirming and sending back are made here directly.
import { ConvexError, v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { getCaller, requireAccess, requireParent } from "./lib/access";
import { recordActivity } from "./lib/activity";
import { choreFor, MAX_OPEN_CHORES, parseFields } from "./lib/chores";
import { dropEarlierVersions } from "./lib/earlierVersions";
import { notify, syncReminder } from "./lib/notify";
import { balanceOf, changePoints } from "./lib/points";
import { applyOrPropose, MAX_WAITING_IN_ALL } from "./lib/proposals";
import { minutesOfDay, nextDue, repeatsValidator } from "./lib/repeat";
import { noteNext } from "./lib/taskChores";
import { allMembers, MAX_MEMBERS } from "./members";
import { choreStatusValidator } from "./schema";

const RECENTLY_CONFIRMED = 20;
const HISTORY = 50;

const outcome = v.union(
  v.object({ status: v.literal("applied") }),
  v.object({ status: v.literal("proposed"), proposalId: v.id("proposals") }),
);

const choreEntry = v.object({
  _id: v.id("chores"),
  title: v.string(),
  points: v.number(),
  assigneeId: v.optional(v.id("members")),
  assigneeName: v.optional(v.string()),
  dueAt: v.optional(v.number()),
  repeats: repeatsValidator,
  timeZone: v.string(),
  status: choreStatusValidator,
  version: v.number(),
  doneAt: v.optional(v.number()),
  doneByName: v.optional(v.string()),
  confirmedAt: v.optional(v.number()),
  confirmedByName: v.optional(v.string()),
});

const fields = {
  title: v.string(),
  points: v.number(),
  dueAt: v.optional(v.number()),
  repeats: repeatsValidator,
  timeZone: v.string(),
};

// The Chores to do and those waiting for a Parent (soonest due first, those
// with no due time last), the newest confirmed, and every Child's Points.
export const list = query({
  args: {},
  returns: v.object({
    chores: v.array(choreEntry),
    confirmed: v.array(choreEntry),
    points: v.array(v.object({ memberId: v.id("members"), name: v.string(), points: v.number() })),
  }),
  handler: async (ctx) => {
    await requireAccess(ctx, await getCaller(ctx), "choresAndRewards", "read");
    const members = await allMembers(ctx);
    const names = new Map(members.map((m) => [m._id as string, m.name]));
    const entry = (c: Doc<"chores">) => ({
      _id: c._id,
      title: c.title,
      points: c.points,
      assigneeId: c.assigneeId,
      assigneeName: c.assigneeId ? names.get(c.assigneeId) : undefined,
      dueAt: c.dueAt,
      repeats: c.repeats,
      timeZone: c.timeZone,
      status: c.status,
      version: c.version,
      doneAt: c.doneAt,
      doneByName: c.doneById ? names.get(c.doneById) : undefined,
      confirmedAt: c.confirmedAt,
      confirmedByName: c.confirmedByName,
    });
    const byStatus = async (status: "open" | "done") =>
      await ctx.db
        .query("chores")
        .withIndex("by_status", (q) => q.eq("status", status))
        .take(MAX_OPEN_CHORES);
    const current = [...(await byStatus("done")), ...(await byStatus("open"))].sort(
      (a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || a._creationTime - b._creationTime,
    );
    const confirmed = await ctx.db
      .query("chores")
      .withIndex("by_status_confirmed", (q) => q.eq("status", "confirmed"))
      .order("desc")
      .take(RECENTLY_CONFIRMED);
    const children = members.filter((m) => m.role === "child");
    return {
      chores: current.map(entry),
      confirmed: confirmed.map(entry),
      points: await Promise.all(children.map(async (m) => ({ memberId: m._id, name: m.name, points: await balanceOf(ctx, m._id) }))),
    };
  },
});

// One Child's newest Points changes.
export const pointsHistory = query({
  args: { memberId: v.id("members") },
  returns: v.array(v.object({ _id: v.id("pointEntries"), at: v.number(), amount: v.number(), balanceAfter: v.number(), note: v.string(), byName: v.optional(v.string()) })),
  handler: async (ctx, { memberId }) => {
    await requireAccess(ctx, await getCaller(ctx), "choresAndRewards", "read");
    const rows = await ctx.db
      .query("pointEntries")
      .withIndex("by_member", (q) => q.eq("memberId", memberId))
      .order("desc")
      .take(HISTORY);
    return rows.map((r) => ({ _id: r._id, at: r._creationTime, amount: r.amount, balanceAfter: r.balanceAfter, note: r.note, byName: r.byName }));
  },
});

export const add = mutation({
  args: { ...fields, assigneeId: v.optional(v.id("members")) },
  returns: outcome,
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "chore.add", args),
});

// Changes a Chore's details and its assignee, each only when it changed: two
// changes, so a Child's or an Agent's edit and reassignment are two
// Proposals, which a Parent may approve in either order. A reassignment
// raises no version, so a form gives the assignee it opened with
// (openedAssigneeId, null for any Child): one it left as it was keeps a
// reassignment made meanwhile, and one it changed over that is refused.
export const edit = mutation({
  args: {
    ...fields,
    choreId: v.id("chores"),
    version: v.number(),
    assigneeId: v.optional(v.id("members")),
    openedAssigneeId: v.optional(v.union(v.id("members"), v.null())),
  },
  returns: v.object({ edit: v.optional(outcome), assign: v.optional(outcome) }),
  handler: async (ctx, { assigneeId, openedAssigneeId, ...args }) => {
    const caller = await getCaller(ctx);
    await requireAccess(ctx, caller, "choresAndRewards", "read");
    const chore = await choreFor(ctx, args.choreId, args.version);
    const details = parseFields(args);
    const same =
      details.title === chore.title &&
      details.points === chore.points &&
      details.dueAt === chore.dueAt &&
      details.repeats === chore.repeats &&
      details.timeZone === chore.timeZone;
    const opened = openedAssigneeId === undefined ? chore.assigneeId : (openedAssigneeId ?? undefined);
    if (assigneeId !== opened && opened !== chore.assigneeId) {
      throw new ConvexError(`The Chore ${chore.title} changed since; look at it again`);
    }
    return {
      ...(same ? {} : { edit: await applyOrPropose(ctx, caller, "chore.edit", args) }),
      ...(assigneeId === opened || assigneeId === chore.assigneeId
        ? {}
        : { assign: await applyOrPropose(ctx, caller, "chore.assign", { choreId: args.choreId, assigneeId }) }),
    };
  },
});

export const remove = mutation({
  args: { choreId: v.id("chores"), version: v.number() },
  returns: outcome,
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "chore.delete", args),
});

export const markDone = mutation({
  args: { choreId: v.id("chores") },
  returns: outcome,
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "chore.markDone", args),
});

async function parentChore(ctx: MutationCtx, choreId: Doc<"chores">["_id"]) {
  const parent = await requireParent(ctx);
  return { parent, chore: await choreFor(ctx, choreId) };
}

// A Parent confirms a Chore was done: the Child who did it earns its Points,
// and a repeating Chore's next one is added. A Parent may confirm an assigned
// Chore its Child forgot to mark done.
const SERIES_KINDS = ["chore.edit", "chore.assign", "chore.delete"];
// Every waiting Proposal in the Family, at most: each proposer has at most
// MAX_WAITING_IN_ALL, and a Family has at most MAX_MEMBERS Members and
// as many Agents, plus the Family Agent.
const MAX_PENDING = (2 * MAX_MEMBERS + 1) * MAX_WAITING_IN_ALL;

// A Proposal to change, reassign or delete a repeating Chore means the
// series, so once one Chore is confirmed it applies to the next one instead.
async function moveProposals(ctx: MutationCtx, fromId: Id<"chores">, toId: Id<"chores">) {
  const pending = await ctx.db
    .query("proposals")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .take(MAX_PENDING);
  for (const p of pending) {
    if (!SERIES_KINDS.includes(p.kind)) continue;
    const args = JSON.parse(p.args) as { choreId?: string; version?: number };
    if (args.choreId !== fromId) continue;
    const moved = { ...args, choreId: toId, ...(args.version === undefined ? {} : { version: 1 }) };
    await ctx.db.patch("proposals", p._id, { args: JSON.stringify(moved) });
  }
}

export const confirm = mutation({
  args: { choreId: v.id("chores") },
  returns: v.null(),
  handler: async (ctx, { choreId }) => {
    const { parent, chore } = await parentChore(ctx, choreId);
    if (chore.status === "confirmed") throw new ConvexError(`The Chore ${chore.title} is already confirmed`);
    const childId = chore.doneById ?? chore.assigneeId;
    const child = childId ? await ctx.db.get("members", childId) : null;
    if (!child) throw new ConvexError(`No Child has done the Chore ${chore.title} yet; give it to one first`);
    const now = Date.now();
    await changePoints(ctx, child._id, chore.points, chore.title, { choreId: chore._id, by: parent });
    await ctx.db.patch("chores", chore._id, {
      status: "confirmed",
      doneById: child._id,
      doneAt: chore.doneAt ?? now,
      confirmedAt: now,
      confirmedById: parent._id,
      confirmedByName: parent.name,
    });
    // A confirmed Chore is the record of Points earned, so no edit of it is put back.
    await dropEarlierVersions(ctx, "chore", chore._id);
    await syncReminder(ctx, chore._id);
    if (chore.repeats !== "never" && chore.dueAt !== undefined) {
      const minutes = chore.dueMinutes ?? minutesOfDay(chore.dueAt, chore.timeZone);
      const nextId = await ctx.db.insert("chores", {
        title: chore.title,
        points: chore.points,
        assigneeId: chore.assigneeId,
        dueAt: nextDue(chore.dueAt, chore.repeats, chore.timeZone, minutes, now),
        dueMinutes: minutes,
        repeats: chore.repeats,
        timeZone: chore.timeZone,
        status: "open",
        version: 1,
      });
      await syncReminder(ctx, nextId);
      await moveProposals(ctx, chore._id, nextId);
      await noteNext(ctx, chore._id, nextId);
    }
    await recordActivity(ctx, "chore.confirmed", parent._id, child, {
      area: "choresAndRewards",
      summary: `${chore.title}: ${chore.points} ${chore.points === 1 ? "Point" : "Points"}`,
    });
    await notify(ctx, [child._id], {
      title: `You earned ${chore.points} ${chore.points === 1 ? "Point" : "Points"}`,
      body: `for ${chore.title}, confirmed by ${parent.name}.`,
      url: "/chores/rewards",
    });
    return null;
  },
});

// A Parent sends a Chore marked done back to be done again.
export const sendBack = mutation({
  args: { choreId: v.id("chores") },
  returns: v.null(),
  handler: async (ctx, { choreId }) => {
    const { parent, chore } = await parentChore(ctx, choreId);
    if (chore.status !== "done") throw new ConvexError(`The Chore ${chore.title} is not waiting for a Parent`);
    const child = chore.doneById ? await ctx.db.get("members", chore.doneById) : null;
    await dropEarlierVersions(ctx, "chore", chore._id);
    await ctx.db.patch("chores", chore._id, { status: "open", doneAt: undefined, doneById: undefined });
    await syncReminder(ctx, chore._id);
    await recordActivity(ctx, "chore.sentBack", parent._id, child, { area: "choresAndRewards", summary: chore.title });
    return null;
  },
});
