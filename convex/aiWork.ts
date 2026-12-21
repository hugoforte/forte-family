// AI Work (ADR-0006): the backend never calls a model. It queues AI Work here;
// the Worker takes each piece through worker.ts, runs it and writes the
// result back.
import { v, type Infer } from "convex/values";
import { internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireParent } from "./lib/access";
import type { aiWorkKindValidator } from "./schema";

// A piece the Worker took but has not finished in this long is handed out
// again; after this many tries it fails.
export const STALE_AFTER_MS = 10 * 60 * 1000;
export const MAX_ATTEMPTS = 3;
// What one read counts at most.
const MAX_COUNTED = 100;

type Kind = Infer<typeof aiWorkKindValidator>;

const checkResult = v.object({ model: v.string(), reply: v.string(), ms: v.number() });

async function noteWorkerSeen(ctx: MutationCtx) {
  const family = await ctx.db.query("family").first();
  if (family) await ctx.db.patch("family", family._id, { workerSeenAt: Date.now() });
}

async function latestOf(ctx: MutationCtx | Parameters<typeof requireParent>[0], kind: Kind) {
  return await ctx.db
    .query("aiWork")
    .withIndex("by_kind", (q) => q.eq("kind", kind))
    .order("desc")
    .first();
}

// A Parent asks the Worker to show it runs and reaches its model. While one
// check waits or runs, asking again gives that one.
export const checkWorker = mutation({
  args: {},
  returns: v.id("aiWork"),
  handler: async (ctx) => {
    const parent = await requireParent(ctx);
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

// For Parents: how much AI Work waits, when the Worker was last seen, and how
// the newest check went.
export const status = query({
  args: {},
  returns: v.object({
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
      waiting: waiting.length,
      workerSeenAt: family?.workerSeenAt ?? null,
      lastCheck: check
        ? {
            status: check.status,
            at: check.finishedAt ?? check._creationTime,
            result: check.status === "done" && check.result ? parseCheckResult(check.result) : undefined,
            error: check.error,
          }
        : null,
    };
  },
});

function parseCheckResult(json: string): Infer<typeof checkResult> | undefined {
  const r = JSON.parse(json) as Record<string, unknown>;
  return typeof r.model === "string" && typeof r.reply === "string" && typeof r.ms === "number"
    ? { model: r.model, reply: r.reply, ms: r.ms }
    : undefined;
}

// --- For the Worker only, through worker.ts. -------------------------------

async function nextPiece(ctx: MutationCtx): Promise<Doc<"aiWork"> | null> {
  // A piece the Worker went quiet on comes first: it is the oldest.
  const running = await ctx.db
    .query("aiWork")
    .withIndex("by_status", (q) => q.eq("status", "running"))
    .take(MAX_COUNTED);
  for (const piece of running) {
    if (Date.now() - (piece.takenAt ?? 0) <= STALE_AFTER_MS) continue;
    if (piece.attempts < MAX_ATTEMPTS) return piece;
    await ctx.db.patch("aiWork", piece._id, {
      status: "failed",
      error: `The Worker did not finish it in ${MAX_ATTEMPTS} tries`,
      finishedAt: Date.now(),
    });
  }
  return await ctx.db
    .query("aiWork")
    .withIndex("by_status", (q) => q.eq("status", "waiting"))
    .first();
}

export const take = internalMutation({
  args: {},
  returns: v.union(v.null(), v.object({ id: v.id("aiWork"), kind: v.string(), input: v.any() })),
  handler: async (ctx) => {
    await noteWorkerSeen(ctx);
    const piece = await nextPiece(ctx);
    if (!piece) return null;
    await ctx.db.patch("aiWork", piece._id, { status: "running", attempts: piece.attempts + 1, takenAt: Date.now() });
    return { id: piece._id, kind: piece.kind, input: JSON.parse(piece.input) };
  },
});

// Records a result or an error for a piece being run. False when there is no
// such piece, or it is not being run (finished, or handed out again).
export const finish = internalMutation({
  args: { id: v.string(), result: v.optional(v.any()), error: v.optional(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { id, result, error }) => {
    const pieceId = ctx.db.normalizeId("aiWork", id);
    const piece = pieceId ? await ctx.db.get("aiWork", pieceId) : null;
    if (!piece || piece.status !== "running") return false;
    await ctx.db.patch("aiWork", piece._id, {
      status: error === undefined ? "done" : "failed",
      result: error === undefined ? JSON.stringify(result ?? null) : undefined,
      error,
      finishedAt: Date.now(),
    });
    return true;
  },
});
