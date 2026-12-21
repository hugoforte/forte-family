import type { Infer } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { activityActionValidator } from "../schema";

export async function recordActivity(
  ctx: MutationCtx,
  action: Infer<typeof activityActionValidator>,
  actorId: Id<"members"> | undefined,
  subject?: Doc<"members"> | null,
  detail: Partial<Pick<Doc<"activity">, "accessSubject" | "area" | "level" | "proposer" | "summary">> = {},
): Promise<void> {
  const actor = actorId ? await ctx.db.get("members", actorId) : null;
  await ctx.db.insert("activity", {
    action,
    actorId,
    actorName: actor?.name,
    subjectId: subject?._id,
    subjectName: subject?.name,
    ...detail,
  });
}
