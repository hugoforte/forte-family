import { v } from "convex/values";
import { query } from "./_generated/server";
import { requireParent } from "./lib/access";
import { activityActionValidator } from "./schema";

const RECENT = 100;

// The newest changes first, with the acting Member's name. Parents only.
export const recent = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("activity"),
      at: v.number(),
      action: activityActionValidator,
      actorName: v.optional(v.string()),
      subjectName: v.optional(v.string()),
    }),
  ),
  handler: async (ctx) => {
    await requireParent(ctx);
    const entries = await ctx.db.query("activity").order("desc").take(RECENT);
    return await Promise.all(
      entries.map(async (e) => ({
        _id: e._id,
        at: e._creationTime,
        action: e.action,
        actorName: e.actorName ?? (e.actorId ? (await ctx.db.get("members", e.actorId))?.name : undefined),
        subjectName: e.subjectName,
      })),
    );
  },
});
