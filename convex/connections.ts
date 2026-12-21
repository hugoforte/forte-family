// Connections (ADR-0011): a Member's sign-in to an outside service through a
// Connector (convex/connectors/). The core keeps the sign-in sealed, polls
// each Connection on its Connector's timer from one cron, and writes what
// comes in as the Member's own Workouts, so Access holds. A Connector that
// fails fails alone: its Connection shows the error and backs off.
import { ConvexError, v } from "convex/values";
import { action, env, internalAction, internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { ALL_CONNECTORS, enabledConnectors } from "./connectors";
import { ConnectorRefusal, type Connector, type ImportedExercise, type ImportedWorkout } from "./connectors/types";
import { requireAccess, requireMember } from "./lib/access";
import { recordChangeIn } from "./lib/activity";
import { ExerciseFinder } from "./lib/exercises";
import { checkSealingKey, seal, unseal } from "./lib/sealing";
import { MAX_EXERCISES, MAX_SETS, MAX_WORKOUT_BYTES, parseWorkoutFields } from "./lib/workouts";

// Connections polled each run of the cron, at most, so one run stays small.
const POLL_BATCH = 20;
// Workouts brought in per poll, at most; the rest come on the next.
export const MAX_IMPORT = 100;
// After failures in a row, a Connection waits its interval times this, up to a day.
const MAX_BACKOFF_MS = 24 * 60 * 60 * 1000;
const MAX_ERROR = 300;

function connectorFor(id: string): Connector {
  const connector = enabledConnectors(env.CONNECTORS).find((c) => c.id === id);
  if (!connector) throw new ConvexError(`${ALL_CONNECTORS[id]?.name ?? id} is not turned on for this Family`);
  return connector;
}

// The sealed sign-in is bound to its Member and Connector.
const sealContext = (memberId: Id<"members">, connectorId: string) => `connection:${memberId}:${connectorId}`;

// A Connection writes the Member's Workouts as their own, so it needs what
// logging one's own Workout needs, without a Proposal.
const NEEDS_ACT = "A Connection logs Workouts as yours, so it needs Act in Training";

async function requireOwnTraining(ctx: QueryCtx | MutationCtx, member: Doc<"members">) {
  const decision = await requireAccess(ctx, { kind: "member", member }, "training", "doOwn");
  if (decision !== "allow") throw new ConvexError(NEEDS_ACT);
}

// A Member leaving the Family takes their Connections, and their sign-ins, with them.
export async function dropConnectionsOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const rows = await ctx.db
    .query("connections")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .take(50);
  for (const row of rows) await ctx.db.delete("connections", row._id);
}

export const available = query({
  args: {},
  returns: v.array(v.object({ id: v.string(), name: v.string(), fields: v.array(v.object({ name: v.string(), label: v.string(), secret: v.boolean() })) })),
  handler: async (ctx) => {
    await requireMember(ctx);
    return enabledConnectors(env.CONNECTORS).map((c) => ({ id: c.id, name: c.name, fields: c.signIn.fields }));
  },
});

const connectionEntry = v.object({
  _id: v.id("connections"),
  connectorId: v.string(),
  name: v.string(),
  account: v.string(),
  lastPolledAt: v.optional(v.number()),
  error: v.optional(v.string()),
});

// The signed-in Member's own Connections; a sign-in is no one else's.
export const mine = query({
  args: {},
  returns: v.array(connectionEntry),
  handler: async (ctx) => {
    const member = await requireMember(ctx);
    const rows = await ctx.db
      .query("connections")
      .withIndex("by_member", (q) => q.eq("memberId", member._id))
      .take(50);
    return rows.map((c) => ({
      _id: c._id,
      connectorId: c.connectorId,
      name: ALL_CONNECTORS[c.connectorId]?.name ?? c.connectorId,
      account: c.account,
      lastPolledAt: c.lastPolledAt,
      error: c.error,
    }));
  },
});

export const checkConnect = internalQuery({
  args: { connectorId: v.string() },
  returns: v.id("members"),
  handler: async (ctx, { connectorId }) => {
    const member = await requireMember(ctx);
    connectorFor(connectorId);
    await requireOwnTraining(ctx, member);
    try {
      await checkSealingKey(env.CONNECTOR_SEALING_KEY);
    } catch (err) {
      console.error("Connect refused before signing in", err);
      throw new ConvexError("Connectors are not set up on this deployment yet: CONNECTOR_SEALING_KEY is missing or wrong (docs/guides/connectors.md)");
    }
    const existing = await ctx.db
      .query("connections")
      .withIndex("by_member", (q) => q.eq("memberId", member._id))
      .take(50);
    if (existing.some((c) => c.connectorId === connectorId)) throw new ConvexError(`You are already connected to ${connectorFor(connectorId).name}; disconnect first`);
    return member._id;
  },
});

// Signs the Member in to the service and keeps the Connection. The fields
// (such as a password) go to the Connector once and are never stored.
export const connect = action({
  args: { connectorId: v.string(), fields: v.record(v.string(), v.string()) },
  returns: v.null(),
  handler: async (ctx, { connectorId, fields }) => {
    const memberId: Id<"members"> = await ctx.runQuery(internal.connections.checkConnect, { connectorId });
    const connector = connectorFor(connectorId);
    const missing = connector.signIn.fields.find((f) => !fields[f.name]?.trim());
    if (missing) throw new ConvexError(`${missing.label} is needed`);
    let connected;
    try {
      connected = await connector.connect(fields);
    } catch (err) {
      if (err instanceof ConnectorRefusal) throw new ConvexError(err.message);
      throw err;
    }
    const sealed = await seal(connected.secret, sealContext(memberId, connectorId), env.CONNECTOR_SEALING_KEY);
    await ctx.runMutation(internal.connections.save, { connectorId, account: connected.account.slice(0, 200), sealed, cursor: connected.cursor });
    return null;
  },
});

export const save = internalMutation({
  args: { connectorId: v.string(), account: v.string(), sealed: v.string(), cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const member = await requireMember(ctx);
    const connector = connectorFor(args.connectorId);
    await requireOwnTraining(ctx, member);
    const existing = await ctx.db
      .query("connections")
      .withIndex("by_member", (q) => q.eq("memberId", member._id))
      .take(50);
    if (existing.some((c) => c.connectorId === args.connectorId)) throw new ConvexError(`You are already connected to ${connector.name}; disconnect first`);
    await ctx.db.insert("connections", { memberId: member._id, ...args, failures: 0, nextPollAt: Date.now() });
    await recordChangeIn(ctx, "training", "connection.added", { kind: "member", member }, member._id, `${connector.name} (${args.account})`);
    return null;
  },
});

// Disconnecting forgets the sign-in; the Workouts brought in stay.
export const disconnect = mutation({
  args: { connectionId: v.id("connections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const member = await requireMember(ctx);
    const connection = await ctx.db.get("connections", connectionId);
    if (!connection || connection.memberId !== member._id) throw new ConvexError("That Connection is gone");
    await ctx.db.delete("connections", connection._id);
    const name = ALL_CONNECTORS[connection.connectorId]?.name ?? connection.connectorId;
    await recordChangeIn(ctx, "training", "connection.removed", { kind: "member", member }, member._id, `${name} (${connection.account})`);
    return null;
  },
});

// The cron's run: each Connection due is polled in its own action, and its
// next poll set now, so a slow or failing one never holds up the rest or
// runs twice at once.
export const pollDue = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query("connections")
      .withIndex("by_next_poll", (q) => q.lte("nextPollAt", now))
      .take(POLL_BATCH);
    for (const c of due) {
      const connector = enabledConnectors(env.CONNECTORS).find((x) => x.id === c.connectorId);
      // A Connector turned off is not polled, but its Connection stays.
      const every = (connector?.arrives.everyMinutes ?? 60) * 60_000;
      await ctx.db.patch("connections", c._id, { nextPollAt: now + every });
      if (connector) await ctx.scheduler.runAfter(0, internal.connections.pollOne, { connectionId: c._id });
    }
    return null;
  },
});

export const load = internalQuery({
  args: { connectionId: v.id("connections") },
  returns: v.union(v.null(), v.object({ memberId: v.id("members"), connectorId: v.string(), sealed: v.string(), cursor: v.optional(v.string()), refusal: v.optional(v.string()) })),
  handler: async (ctx, { connectionId }) => {
    const c = await ctx.db.get("connections", connectionId);
    if (!c) return null;
    // A Member who left, or lost Act in Training, is not polled for: the
    // service is not called with their sign-in.
    const member = await ctx.db.get("members", c.memberId);
    const allowed = member !== null && (await requireAccess(ctx, { kind: "member", member }, "training", "doOwn").catch(() => "refuse")) === "allow";
    return { memberId: c.memberId, connectorId: c.connectorId, sealed: c.sealed, cursor: c.cursor, ...(allowed ? {} : { refusal: NEEDS_ACT }) };
  },
});

export const pollOne = internalAction({
  args: { connectionId: v.id("connections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const c = await ctx.runQuery(internal.connections.load, { connectionId });
    if (!c) return null;
    if (c.refusal) {
      await ctx.runMutation(internal.connections.failed, { connectionId, error: c.refusal });
      return null;
    }
    const context = sealContext(c.memberId, c.connectorId);
    try {
      const connector = connectorFor(c.connectorId);
      let secret;
      try {
        secret = await unseal(c.sealed, context, env.CONNECTOR_SEALING_KEY);
      } catch {
        throw new ConnectorRefusal(`Connect to ${connector.name} again: disconnect, then connect, since its kept sign-in no longer opens`);
      }
      // A rotated secret is kept the moment the Connector has it: the old one
      // may be spent, whatever happens later in the poll.
      const keep = async (rotated: string) => {
        await ctx.runMutation(internal.connections.keepSecret, { connectionId, sealed: await seal(rotated, context, env.CONNECTOR_SEALING_KEY) });
      };
      const polled = await connector.poll(secret, c.cursor, MAX_IMPORT, keep);
      // More would be dropped while the cursor moves past them.
      if (polled.workouts.length > MAX_IMPORT) throw new Error(`${connector.name} returned ${polled.workouts.length} Workouts; a poll returns at most ${MAX_IMPORT}`);
      // One Workout too large to pass on is refused alone, not the whole poll.
      const workouts = polled.workouts.map((w) => (bytes(w) > MAX_WORKOUT_BYTES ? { externalId: w.externalId, title: w.title, tooLarge: true } : w));
      await ctx.runMutation(internal.connections.bringIn, { connectionId, workouts, cursor: polled.cursor, more: polled.more === true });
    } catch (err) {
      // Shown on the Connection. A refusal is in the Member's words; anything
      // else is a fault, logged in full for whoever runs the deployment.
      const message = err instanceof ConnectorRefusal || err instanceof ConvexError ? String(err instanceof ConvexError ? err.data : err.message) : "The Connector failed; it will try again later";
      if (!(err instanceof ConnectorRefusal)) console.error(`Connection ${connectionId} (${c.connectorId}) failed`, err);
      await ctx.runMutation(internal.connections.failed, { connectionId, error: message.slice(0, MAX_ERROR) });
    }
    return null;
  },
});

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

export const keepSecret = internalMutation({
  args: { connectionId: v.id("connections"), sealed: v.string() },
  returns: v.null(),
  handler: async (ctx, { connectionId, sealed }) => {
    const c = await ctx.db.get("connections", connectionId);
    if (c) await ctx.db.patch("connections", c._id, { sealed });
    return null;
  },
});

// Writes what a poll brought in as the Member's own Workouts, each once, and
// keeps the Connector's cursor. Each Workout is checked here, alone: one the
// Training rules refuse is skipped and counted, not written half, though an
// Exercise added for it stays, ready for the next. When the service has
// more, the Connection is due again at once.
export const bringIn = internalMutation({
  args: { connectionId: v.id("connections"), workouts: v.array(v.any()), cursor: v.optional(v.string()), more: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { connectionId, workouts, cursor, more }) => {
    const c = await ctx.db.get("connections", connectionId);
    if (!c) return null;
    const member = await ctx.db.get("members", c.memberId);
    if (!member) {
      await ctx.db.delete("connections", c._id);
      return null;
    }
    const name = ALL_CONNECTORS[c.connectorId]?.name ?? c.connectorId;
    const connector = { id: c.connectorId, name };
    await requireOwnTraining(ctx, member);
    const finder = await ExerciseFinder.load(ctx, member._id);
    let added = 0;
    const refused: string[] = [];
    for (const w of workouts as (ImportedWorkout & { tooLarge?: boolean })[]) {
      const title = typeof w?.title === "string" ? w.title.slice(0, 60) : "A Workout";
      if (typeof w?.externalId !== "string" || w.externalId.length === 0) {
        refused.push(`${title}: it has no id at ${name}`);
        continue;
      }
      const source = { connectorId: c.connectorId, externalId: w.externalId.slice(0, 200) };
      const seen = await ctx.db
        .query("workouts")
        .withIndex("by_source", (q) => q.eq("memberId", member._id).eq("source.connectorId", source.connectorId).eq("source.externalId", source.externalId))
        .first();
      if (seen) continue;
      if (w.tooLarge) {
        refused.push(`${title}: it is more than ${MAX_WORKOUT_BYTES / 1024} KB`);
        continue;
      }
      try {
        const { externalId: _, exercises: imported, ...rest } = w;
        const exercises = [];
        checkSizes(imported);
        for (const { exercise, ...entry } of imported) exercises.push({ ...entry, exerciseId: await finder.find(connector, exercise) });
        const fields = parseWorkoutFields({ ...rest, exercises });
        await ctx.db.insert("workouts", { ...fields, memberId: member._id, exercises: fields.exercises.map((e) => ({ ...e, name: finder.nameOf(e.exerciseId) })), source, version: 1 });
        added += 1;
      } catch (err) {
        if (!(err instanceof ConvexError)) throw err;
        refused.push(`${title}: ${String(err.data)}`);
      }
    }
    await ctx.db.patch("connections", c._id, {
      ...(cursor === undefined ? {} : { cursor }),
      lastPolledAt: Date.now(),
      ...(more ? { nextPollAt: Date.now() } : {}),
      failures: 0,
      error: refused.length ? `${refused.length} Workout${refused.length === 1 ? "" : "s"} not brought in: ${refused[0]}`.slice(0, MAX_ERROR) : undefined,
    });
    await finder.recordAdded({ kind: "member", member }, name);
    if (added > 0) {
      await recordChangeIn(ctx, "training", "workout.imported", { kind: "member", member }, member._id, `${added} Workout${added === 1 ? "" : "s"} from ${name}`);
    }
    return null;
  },
});

// A Workout's Exercises are checked for shape and count before any is looked
// up, so a Workout the rules refuse adds no Exercise.
export function checkSizes(imported: unknown): asserts imported is ImportedExercise[] {
  if (!Array.isArray(imported)) throw new ConvexError("A Workout's Exercises are a list");
  if (imported.length > MAX_EXERCISES) throw new ConvexError(`A Workout has at most ${MAX_EXERCISES} Exercises`);
  for (const item of imported) {
    if (!item || typeof item !== "object") throw new ConvexError("Each of a Workout's Exercises is an object");
    if (Array.isArray(item.sets) && item.sets.length > MAX_SETS) throw new ConvexError(`An Exercise has at most ${MAX_SETS} Sets`);
  }
}

export const failed = internalMutation({
  args: { connectionId: v.id("connections"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, { connectionId, error }) => {
    const c = await ctx.db.get("connections", connectionId);
    if (!c) return null;
    if (!(await ctx.db.get("members", c.memberId))) {
      await ctx.db.delete("connections", c._id);
      return null;
    }
    const connector = enabledConnectors(env.CONNECTORS).find((x) => x.id === c.connectorId);
    const every = (connector?.arrives.everyMinutes ?? 60) * 60_000;
    const failures = c.failures + 1;
    await ctx.db.patch("connections", c._id, { error, failures, nextPollAt: Date.now() + Math.min(every * 2 ** failures, MAX_BACKOFF_MS) });
    return null;
  },
});
