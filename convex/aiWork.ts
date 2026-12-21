// AI Work (ADR-0006): the backend never calls a model. It queues AI Work here;
// the Worker takes each piece through worker.ts, runs it and writes the
// result back.
import { ConvexError, v, type Infer } from "convex/values";
import { env, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { requireParent } from "./lib/access";
import { MAX_AI_WORK_COUNTED } from "./lib/aiWorkRules";
import type { aiWorkKindValidator } from "./schema";

// A piece the Worker took but has not finished in this long is handed out
// again (expire, scheduled by take); after this many tries it fails.
export const STALE_AFTER_MS = 10 * 60 * 1000;
export const MAX_ATTEMPTS = 3;
// The Worker asks every few seconds; noting each ask would rewrite the
// Family's document, which every open page reads, that often.
export const SEEN_WRITE_EVERY_MS = 60 * 1000;
const MAX_COUNTED = MAX_AI_WORK_COUNTED;

type Kind = Infer<typeof aiWorkKindValidator>;

const checkResult = v.object({ model: v.string(), reply: v.string(), ms: v.number() });
type CheckResult = Infer<typeof checkResult>;

// Each kind's result, as the Worker must send it; anything else is refused,
// so a broken or hostile Worker cannot store what the app cannot read.
const RESULTS: Record<Kind, (r: unknown) => CheckResult | null> = {
  checkWorker: (r) => {
    if (typeof r !== "object" || r === null) return null;
    const { model, reply, ms } = r as Record<string, unknown>;
    return typeof model === "string" && model && typeof reply === "string" && reply && typeof ms === "number"
      ? { model: model.slice(0, 200), reply: reply.slice(0, 200), ms }
      : null;
  },
};

function readResult(kind: Kind, json: string): CheckResult | null {
  try {
    return RESULTS[kind](JSON.parse(json));
  } catch {
    return null;
  }
}

// Whether a Worker can connect: worker.ts lets one in only with this set.
const workerSetUp = () => Boolean(env.WORKER_TOKEN_SHA256?.trim());

async function latestOf(ctx: QueryCtx | MutationCtx, kind: Kind) {
  return await ctx.db
    .query("aiWork")
    .withIndex("by_kind", (q) => q.eq("kind", kind))
    .order("desc")
    .first();
}

// A Parent asks the Worker to show it runs and reaches its model. While one
// check waits or runs, asking again gives that one. Refused while no Worker
// can connect, since nothing would ever take the check.
export const checkWorker = mutation({
  args: {},
  returns: v.id("aiWork"),
  handler: async (ctx) => {
    const parent = await requireParent(ctx);
    if (!workerSetUp()) throw new ConvexError("No Worker is set up for this Family yet: docs/guides/worker.md says how");
    const latest = await latestOf(ctx, "checkWorker");
    if (latest && (latest.status === "waiting" || latest.status === "running")) return latest._id;
    return await ctx.db.insert("aiWork", {
      kind: "checkWorker",
      actsFor: "familyAgent",
      input: "{}",
      status: "waiting",
      attempts: 0,
      requestedById: parent._id,
    });
  },
});

// For Parents: whether a Worker can connect, how much AI Work waits, when the
// Worker was last seen, and how the newest check went. The count stops at
// MAX_AI_WORK_COUNTED. Nothing here depends on the time: a query is re-run
// when data changes, not as time passes, so expire turns a try that ran out
// of time into a change.
export const status = query({
  args: {},
  returns: v.object({
    workerSetUp: v.boolean(),
    waiting: v.number(),
    workerSeenAt: v.union(v.null(), v.number()),
    lastCheck: v.union(
      v.null(),
      v.object({
        status: v.union(v.literal("waiting"), v.literal("running"), v.literal("done"), v.literal("failed")),
        at: v.number(),
        result: v.optional(checkResult),
        error: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx) => {
    await requireParent(ctx);
    const waiting = await ctx.db
      .query("aiWork")
      .withIndex("by_status", (q) => q.eq("status", "waiting"))
      .take(MAX_COUNTED);
    const family = await ctx.db.query("family").first();
    const check = await latestOf(ctx, "checkWorker");
    return {
      workerSetUp: workerSetUp(),
      waiting: waiting.length,
      workerSeenAt: family?.workerSeenAt ?? null,
      lastCheck: check
        ? {
            status: check.status,
            at: check.finishedAt ?? check._creationTime,
            result: check.status === "done" && check.result ? (readResult("checkWorker", check.result) ?? undefined) : undefined,
            error: check.error,
          }
        : null,
    };
  },
});

// --- For the Worker only, through worker.ts. -------------------------------

async function noteWorkerSeen(ctx: MutationCtx) {
  const family = await ctx.db.query("family").first();
  if (family && Date.now() - (family.workerSeenAt ?? 0) >= SEEN_WRITE_EVERY_MS) {
    await ctx.db.patch("family", family._id, { workerSeenAt: Date.now() });
  }
}

// The oldest waiting piece, with the try it is: only that try's result is
// kept, and if the try has not finished in STALE_AFTER_MS, expire ends it.
export const take = internalMutation({
  args: {},
  returns: v.union(v.null(), v.object({ id: v.id("aiWork"), kind: v.string(), input: v.any(), attempt: v.number() })),
  handler: async (ctx) => {
    await noteWorkerSeen(ctx);
    const piece = await ctx.db
      .query("aiWork")
      .withIndex("by_status", (q) => q.eq("status", "waiting"))
      .first();
    if (!piece) return null;
    const attempt = piece.attempts + 1;
    await ctx.db.patch("aiWork", piece._id, { status: "running", attempts: attempt, takenAt: Date.now() });
    await ctx.scheduler.runAfter(STALE_AFTER_MS, internal.aiWork.expire, { id: piece._id, attempt });
    return { id: piece._id, kind: piece.kind, input: JSON.parse(piece.input), attempt };
  },
});

// A try the Worker went quiet on: the piece waits again, or fails after the
// last try. Nothing when the piece was finished or another try holds it.
export const expire = internalMutation({
  args: { id: v.id("aiWork"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { id, attempt }) => {
    const piece = await ctx.db.get("aiWork", id);
    if (!piece || piece.status !== "running" || piece.attempts !== attempt) return null;
    await ctx.db.patch(
      "aiWork",
      id,
      attempt < MAX_ATTEMPTS
        ? { status: "waiting", takenAt: undefined }
        : { status: "failed", error: `The Worker did not finish it in ${MAX_ATTEMPTS} tries`, finishedAt: Date.now() },
    );
    return null;
  },
});

// The AI Work of a Member a Parent removes: it acts for someone no longer in
// the Family, so it must never reach a model or be recorded.
export async function dropAiWorkOf(ctx: MutationCtx, member: Doc<"members">) {
  for (const status of ["waiting", "running"] as const) {
    const pieces = await ctx.db
      .query("aiWork")
      .withIndex("by_member_status", (q) => q.eq("memberId", member._id).eq("status", status))
      .collect();
    for (const piece of pieces) {
      await ctx.db.patch("aiWork", piece._id, {
        status: "failed",
        error: `${member.name} was removed from the Family`,
        finishedAt: Date.now(),
      });
    }
  }
}

// Records a try's result (JSON text) or error. "notHeld" when there is no
// such piece, it is finished, or another try holds it now.
export const finish = internalMutation({
  args: { id: v.string(), attempt: v.number(), result: v.optional(v.string()), error: v.optional(v.string()) },
  returns: v.union(v.literal("recorded"), v.literal("notHeld"), v.literal("badResult")),
  handler: async (ctx, { id, attempt, result, error }) => {
    const pieceId = ctx.db.normalizeId("aiWork", id);
    const piece = pieceId ? await ctx.db.get("aiWork", pieceId) : null;
    if (!piece || piece.status !== "running" || piece.attempts !== attempt) return "notHeld";
    if (error === undefined) {
      const read = result === undefined ? null : readResult(piece.kind, result);
      if (!read) return "badResult";
      await ctx.db.patch("aiWork", piece._id, { status: "done", result: JSON.stringify(read), finishedAt: Date.now() });
    } else {
      await ctx.db.patch("aiWork", piece._id, { status: "failed", error: error.slice(0, 1000), finishedAt: Date.now() });
    }
    return "recorded";
  },
});
