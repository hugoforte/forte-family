import type { Infer } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { activityActionValidator } from "../schema";

export async function recordActivity(
  ctx: MutationCtx,
  action: Infer<typeof activityActionValidator>,
  actorId: Id<"members"> | undefined,
  subject?: Doc<"members">,
): Promise<void> {
  await ctx.db.insert("activity", {
    action,
    actorId,
    subjectId: subject?._id,
    subjectName: subject?.name,
  });
}
