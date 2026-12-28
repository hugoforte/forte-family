// Connections (ADR-0011): a Member's sign-in to an outside service through a
// Connector (convex/connectors/). The core keeps the sign-in sealed, polls
// each Connection on its Connector's timer from one cron, and writes what
// comes in as the Member's own Workouts, so Access holds. A Connector that
// fails fails alone: its Connection shows the error and backs off. A Workout
// the Training rules refuse is kept on the Connection until the Member brings
// it in again or dismisses it. Parents see a Child's Connections and can
// disconnect one. Polling needs the Member's consent, held as a pending
// scheduled job, so a Connection a restore brings back without it waits for
// its Member to resume it.
import { ConvexError, v } from "convex/values";
import { action, env, internalAction, internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { ALL_CONNECTORS, enabledConnectors } from "./connectors";
import { ConnectorRefusal, type Connector } from "./connectors/types";
import { requireAccess, requireMember, requireParent } from "./lib/access";
import { recordChangeIn } from "./lib/activity";
import { startDueReads } from "./lib/calendarCopy";
import { ExerciseFinder, type OutsideExercise } from "./lib/exercises";
import { bringInWorkouts, type Refusal } from "./lib/outsideWorkouts";
import { checkSealingKey, seal, unseal } from "./lib/sealing";
import { MAX_WORKOUT_BYTES } from "./lib/workouts";
import { MAX_MEMBERS } from "./members";

// Connections polled each run of the cron, at most, so one run stays small.
const POLL_BATCH = 20;
// Workouts brought in per poll, at most; the rest come on the next.
export const MAX_IMPORT = 100;
// After failures in a row, a Connection waits its interval times this, up to a day.
const MAX_BACKOFF_MS = 24 * 60 * 60 * 1000;
const MAX_ERROR = 300;
// A Connection keeps every refused Workout, each up to MAX_WORKOUT_BYTES. Its
// Member is shown this many, the oldest, and as many are deleted at once, so
// neither reads much of the 16 MiB a function may.
export const REFUSED_SHOWN = 20;
// A consent job runs this long after it is given, and gives the next. Kept
// under the 24.8 days a JavaScript timer can wait, which convex-test uses.
const CONSENT_MS = 20 * 24 * 60 * 60 * 1000;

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

// The Member's consent to polling a Connection, while it holds: its job,
// still pending. A restored row's job is cancelled (the Member disconnected
// after the Backup), has run (it gave a newer one after the Backup), or is
// not here at all (another deployment, or a Connection from before consent
// was kept).
async function consentOf(ctx: QueryCtx | MutationCtx, c: Doc<"connections">) {
  const id = c.consentJobId ? ctx.db.system.normalizeId("_scheduled_functions", c.consentJobId) : null;
  const job = id ? await ctx.db.system.get(id) : null;
  return job && job.state.kind === "pending" ? job : null;
}

// due names the job, so a job can tell whether it is the one its Connection holds.
async function giveConsent(ctx: MutationCtx, connectionId: Id<"connections">): Promise<void> {
  const consentJobId = await ctx.scheduler.runAfter(CONSENT_MS, internal.connections.renewConsent, { connectionId, due: Date.now() + CONSENT_MS });
  await ctx.db.patch("connections", connectionId, { consentJobId });
}

// The consent holds until it is withdrawn: each job gives the next. Only the
// job the Connection holds renews it. Any other ends its chain: one a restore
// left behind (the row came back naming an older job) or one the Member's
// Resume replaced. A running mutation sees its own job as pending, so it
// tells itself apart by due, not by state.
export const renewConsent = internalMutation({
  args: { connectionId: v.id("connections"), due: v.number() },
  returns: v.null(),
  handler: async (ctx, { connectionId, due }) => {
    const c = await ctx.db.get("connections", connectionId);
    const id = c?.consentJobId ? ctx.db.system.normalizeId("_scheduled_functions", c.consentJobId) : null;
    const held = id ? await ctx.db.system.get(id) : null;
    if (c && (held?.args[0] as { due?: number } | undefined)?.due === due) await giveConsent(ctx, connectionId);
    return null;
  },
});

// The Workouts a Connection could not bring in, in the order they were refused.
const refusedOf = (ctx: QueryCtx | MutationCtx, connectionId: Id<"connections">, limit: number) =>
  ctx.db
    .query("refusedWorkouts")
    .withIndex("by_connection_oldest", (q) => q.eq("connectionId", connectionId))
    .take(limit);

// Forgets a Connection: its sign-in, its consent and its refused Workouts.
async function dropConnection(ctx: MutationCtx, c: Doc<"connections">): Promise<void> {
  const consent = await consentOf(ctx, c);
  if (consent) await ctx.scheduler.cancel(consent._id);
  await ctx.db.delete("connections", c._id);
  await forgetSomeRefused(ctx, c._id);
}

// Deletes a gone Connection's refused Workouts, the rest in runs of their own.
async function forgetSomeRefused(ctx: MutationCtx, connectionId: Id<"connections">): Promise<void> {
  const refused = await refusedOf(ctx, connectionId, REFUSED_SHOWN);
  for (const r of refused) await ctx.db.delete("refusedWorkouts", r._id);
  if (refused.length === REFUSED_SHOWN) await ctx.scheduler.runAfter(0, internal.connections.forgetRefused, { connectionId });
}

export const forgetRefused = internalMutation({
  args: { connectionId: v.id("connections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    await forgetSomeRefused(ctx, connectionId);
    return null;
  },
});

// A Member leaving the Family takes their Connections, and their sign-ins, with them.
export async function dropConnectionsOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const rows = await ctx.db
    .query("connections")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .take(50);
  for (const row of rows) await dropConnection(ctx, row);
}

export const available = query({
  args: {},
  returns: v.array(v.object({ id: v.string(), name: v.string(), fields: v.array(v.object({ name: v.string(), label: v.string(), secret: v.boolean() })) })),
  handler: async (ctx) => {
    await requireMember(ctx);
    return enabledConnectors(env.CONNECTORS).map((c) => ({ id: c.id, name: c.name, fields: c.signIn.fields }));
  },
});

const connectionFields = {
  _id: v.id("connections"),
  connectorId: v.string(),
  name: v.string(),
  account: v.string(),
  lastPolledAt: v.optional(v.number()),
  error: v.optional(v.string()),
  // No poll runs until the Member resumes it (consentOf).
  paused: v.boolean(),
};

const connectionsOf = (ctx: QueryCtx, memberId: Id<"members">) =>
  ctx.db
    .query("connections")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .take(50);

async function describeConnection(ctx: QueryCtx, c: Doc<"connections">) {
  return {
    _id: c._id,
    connectorId: c.connectorId,
    name: ALL_CONNECTORS[c.connectorId]?.name ?? c.connectorId,
    account: c.account,
    lastPolledAt: c.lastPolledAt,
    error: c.error,
    paused: (await consentOf(ctx, c)) === null,
  };
}

// The signed-in Member's own Connections, with the Workouts each could not
// bring in, the oldest REFUSED_SHOWN of them; a sign-in is no one else's to
// use.
export const mine = query({
  args: {},
  returns: v.array(
    v.object({
      ...connectionFields,
      refused: v.array(v.object({ _id: v.id("refusedWorkouts"), title: v.string(), reason: v.string(), canRetry: v.boolean() })),
      // More wait than are shown.
      moreRefused: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    const member = await requireMember(ctx);
    // Refused Workouts are Training records: shown only with Access to it.
    const mayRead = await requireAccess(ctx, { kind: "member", member }, "training", "read").then(
      () => true,
      () => false,
    );
    return await Promise.all(
      (await connectionsOf(ctx, member._id)).map(async (c) => {
        const refused = mayRead ? await refusedOf(ctx, c._id, REFUSED_SHOWN + 1) : [];
        return {
          ...(await describeConnection(ctx, c)),
          refused: refused.slice(0, REFUSED_SHOWN).map((r) => ({ _id: r._id, title: r.title, reason: r.reason, canRetry: r.workout !== undefined })),
          moreRefused: refused.length > REFUSED_SHOWN,
        };
      }),
    );
  },
});

// Each Child's Connections, for a Parent, who sees and manages their
// Children's records: never the sealed sign-in. notBroughtIn is the oldest
// Workout that waits for the Child to settle it, and whether more do; one
// each, since a Family may have MAX_MEMBERS of them to read.
export const children = query({
  args: {},
  returns: v.array(
    v.object({
      ...connectionFields,
      memberId: v.id("members"),
      memberName: v.string(),
      notBroughtIn: v.optional(v.object({ title: v.string(), reason: v.string(), more: v.boolean() })),
    }),
  ),
  handler: async (ctx) => {
    await requireParent(ctx);
    const kids = (await ctx.db.query("members").take(MAX_MEMBERS)).filter((m) => m.role === "child");
    const out = [];
    for (const kid of kids) {
      for (const c of await connectionsOf(ctx, kid._id)) {
        const [first, second] = await refusedOf(ctx, c._id, 2);
        out.push({
          ...(await describeConnection(ctx, c)),
          memberId: kid._id,
          memberName: kid.name,
          ...(first ? { notBroughtIn: { title: first.title, reason: first.reason, more: second !== undefined } } : {}),
        });
      }
    }
    return out;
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
    await giveConsent(ctx, await ctx.db.insert("connections", { memberId: member._id, ...args, failures: 0, nextPollAt: Date.now() }));
    await recordChangeIn(ctx, "training", "connection.added", { kind: "member", member }, member._id, `${connector.name} (${args.account})`);
    return null;
  },
});

// The Member's own Connection; for a Parent, a Child's too.
async function connectionManagedBy(ctx: MutationCtx, member: Doc<"members">, connectionId: Id<"connections">): Promise<Doc<"connections">> {
  const connection = await ctx.db.get("connections", connectionId);
  if (connection && connection.memberId !== member._id && member.role === "parent") {
    const owner = await ctx.db.get("members", connection.memberId);
    if (owner?.role === "child") return connection;
  }
  if (!connection || connection.memberId !== member._id) throw new ConvexError("That Connection is gone");
  return connection;
}

// Disconnecting forgets the sign-in and withdraws the consent; the Workouts
// brought in stay. The Member does it, or a Parent for a Child.
export const disconnect = mutation({
  args: { connectionId: v.id("connections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const member = await requireMember(ctx);
    const connection = await connectionManagedBy(ctx, member, connectionId);
    await dropConnection(ctx, connection);
    const name = ALL_CONNECTORS[connection.connectorId]?.name ?? connection.connectorId;
    await recordChangeIn(ctx, "training", "connection.removed", { kind: "member", member }, connection.memberId, `${name} (${connection.account})`);
    return null;
  },
});

// The Member's own Connection: consent is theirs alone to give.
async function ownConnection(ctx: MutationCtx, member: Doc<"members">, connectionId: Id<"connections">): Promise<Doc<"connections">> {
  const connection = await ctx.db.get("connections", connectionId);
  if (!connection || connection.memberId !== member._id) throw new ConvexError("That Connection is gone");
  return connection;
}

// The Member consents again to a paused Connection, which polls at once.
export const resume = mutation({
  args: { connectionId: v.id("connections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const member = await requireMember(ctx);
    const connection = await ownConnection(ctx, member, connectionId);
    await requireOwnTraining(ctx, member);
    if (await consentOf(ctx, connection)) return null;
    await giveConsent(ctx, connection._id);
    await ctx.db.patch("connections", connection._id, { nextPollAt: Date.now() });
    return null;
  },
});

// The Member's own refused Workout.
async function ownRefused(ctx: MutationCtx, member: Doc<"members">, refusedId: Id<"refusedWorkouts">): Promise<Doc<"refusedWorkouts">> {
  const row = await ctx.db.get("refusedWorkouts", refusedId);
  if (!row || row.memberId !== member._id) throw new ConvexError("That Workout is gone");
  return row;
}

// The Member brings a refused Workout in again, once its cause is fixed (a
// date the service got wrong has come, an Exercise the Family now has).
export const retryRefused = mutation({
  args: { refusedId: v.id("refusedWorkouts") },
  returns: v.union(v.object({ status: v.literal("added") }), v.object({ status: v.literal("refused"), reason: v.string() })),
  handler: async (ctx, { refusedId }) => {
    const member = await requireMember(ctx);
    const row = await ownRefused(ctx, member, refusedId);
    await requireOwnTraining(ctx, member);
    if (row.workout === undefined) throw new ConvexError(`${row.title} cannot be brought in again: ${row.reason}`);
    const connection = await ctx.db.get("connections", row.connectionId);
    if (!connection) throw new ConvexError("That Workout is gone");
    // A deployment without the Connector (a restore drill's) writes nothing.
    connectorFor(connection.connectorId);
    const { refusals } = await bringInFrom(ctx, connection, member, [JSON.parse(row.workout)]);
    if (refusals.length > 0) {
      await ctx.db.patch("refusedWorkouts", row._id, { reason: refusals[0].reason });
      return { status: "refused" as const, reason: refusals[0].reason };
    }
    // Brought in now, or already by a poll since.
    await ctx.db.delete("refusedWorkouts", row._id);
    return { status: "added" as const };
  },
});

// The Member lets a refused Workout go.
export const dismissRefused = mutation({
  args: { refusedId: v.id("refusedWorkouts") },
  returns: v.null(),
  handler: async (ctx, { refusedId }) => {
    const member = await requireMember(ctx);
    const row = await ownRefused(ctx, member, refusedId);
    await requireOwnTraining(ctx, member);
    await ctx.db.delete("refusedWorkouts", row._id);
    return null;
  },
});

// The cron's run: each Connection due is polled in its own action, and its
// next poll set now, so a slow or failing one never holds up the rest or
// runs twice at once. A Connection of a Connector turned off is left as it
// is, so a deployment without CONNECTORS (a restore drill's) writes nothing.
// One without its Member's consent is not polled. The Family's calendars that are
// due are read on the same run (lib/calendarCopy.ts).
export const pollDue = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    for (const connector of enabledConnectors(env.CONNECTORS)) {
      const due = await ctx.db
        .query("connections")
        .withIndex("by_connector_next_poll", (q) => q.eq("connectorId", connector.id).lte("nextPollAt", now))
        .take(POLL_BATCH);
      for (const c of due) {
        await ctx.db.patch("connections", c._id, { nextPollAt: now + connector.arrives.everyMinutes * 60_000 });
        if (await consentOf(ctx, c)) await ctx.scheduler.runAfter(0, internal.connections.pollOne, { connectionId: c._id });
      }
    }
    await startDueReads(ctx);
    return null;
  },
});

export const load = internalQuery({
  args: { connectionId: v.id("connections") },
  returns: v.union(v.null(), v.object({ memberId: v.id("members"), connectorId: v.string(), sealed: v.string(), cursor: v.optional(v.string()), refusal: v.optional(v.string()) })),
  handler: async (ctx, { connectionId }) => {
    const c = await ctx.db.get("connections", connectionId);
    // Paused since it was scheduled: nothing to do until the Member resumes it.
    if (!c || !(await consentOf(ctx, c))) return null;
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
      // One Workout too large to pass on is refused alone, not the whole poll;
      // what tells it from another, with or without an id, is passed on.
      const workouts = polled.workouts.map((w) => (bytes(w) > MAX_WORKOUT_BYTES ? { externalId: w.externalId, title: w.title, at: w.at, tooLarge: true } : w));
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

// Brings Workouts in for a Connection as its Member's own (lib/outsideWorkouts.ts)
// and records what came in.
async function bringInFrom(ctx: MutationCtx, c: Doc<"connections">, member: Doc<"members">, workouts: unknown[]) {
  const name = ALL_CONNECTORS[c.connectorId]?.name ?? c.connectorId;
  const connector = { id: c.connectorId, name };
  const finder = await ExerciseFinder.load(ctx, member._id);
  const batch = { member, sourceId: c.connectorId, from: name, exerciseOf: (ref: unknown) => ({ service: connector, ref: ref as OutsideExercise }), programTags: "ignore" as const };
  const result = await bringInWorkouts(ctx, finder, batch, workouts);
  await finder.recordAdded({ kind: "member", member }, name);
  if (result.added > 0) {
    await recordChangeIn(ctx, "training", "workout.imported", { kind: "member", member }, member._id, `${result.added} Workout${result.added === 1 ? "" : "s"} from ${name}`);
  }
  return result;
}

// Keeps each refused Workout on the Connection, and drops those now brought in.
async function keepRefused(ctx: MutationCtx, c: Doc<"connections">, refusals: Refusal[], addedIds: string[]): Promise<void> {
  const rowFor = (externalId: string) =>
    ctx.db
      .query("refusedWorkouts")
      .withIndex("by_connection", (q) => q.eq("connectionId", c._id).eq("externalId", externalId))
      .unique();
  for (const id of addedIds) {
    const row = await rowFor(id);
    if (row) await ctx.db.delete("refusedWorkouts", row._id);
  }
  for (const { externalId, title, reason, workout } of refusals) {
    const row = await rowFor(externalId);
    if (row) await ctx.db.patch("refusedWorkouts", row._id, { reason });
    else await ctx.db.insert("refusedWorkouts", { connectionId: c._id, memberId: c.memberId, externalId, title, reason, workout: workout && JSON.stringify(workout) });
  }
}

// Writes what a poll brought in as the Member's own Workouts, each once,
// and keeps the Connector's cursor. A Workout the Training rules refuse is
// kept on the Connection (keepRefused), since the cursor moves past it. When
// the service has more, the Connection is due again at once.
export const bringIn = internalMutation({
  args: { connectionId: v.id("connections"), workouts: v.array(v.any()), cursor: v.optional(v.string()), more: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { connectionId, workouts, cursor, more }) => {
    const c = await ctx.db.get("connections", connectionId);
    if (!c) return null;
    const member = await ctx.db.get("members", c.memberId);
    if (!member) {
      await dropConnection(ctx, c);
      return null;
    }
    // Paused while the poll ran (a restore): nothing comes in, and the cursor
    // stays, so the Member's Resume fetches the same Workouts again.
    if (!(await consentOf(ctx, c))) return null;
    await requireOwnTraining(ctx, member);
    const { refusals, addedIds } = await bringInFrom(ctx, c, member, workouts);
    await keepRefused(ctx, c, refusals, addedIds);
    await ctx.db.patch("connections", c._id, {
      ...(cursor === undefined ? {} : { cursor }),
      lastPolledAt: Date.now(),
      ...(more ? { nextPollAt: Date.now() } : {}),
      failures: 0,
      error: undefined,
    });
    return null;
  },
});

export const failed = internalMutation({
  args: { connectionId: v.id("connections"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, { connectionId, error }) => {
    const c = await ctx.db.get("connections", connectionId);
    if (!c) return null;
    if (!(await ctx.db.get("members", c.memberId))) {
      await dropConnection(ctx, c);
      return null;
    }
    const connector = enabledConnectors(env.CONNECTORS).find((x) => x.id === c.connectorId);
    const every = (connector?.arrives.everyMinutes ?? 60) * 60_000;
    const failures = c.failures + 1;
    await ctx.db.patch("connections", c._id, { error, failures, nextPollAt: Date.now() + Math.min(every * 2 ** failures, MAX_BACKOFF_MS) });
    return null;
  },
});
