import type { Infer } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { activityActionValidator } from "../schema";
import type { Caller } from "./access";
import type { Area } from "./accessRules";

// Records a change in an Area by whoever made it: a Member, a Member's Agent
// or the Family Agent. subjectId is the Member the change is about.
export async function recordChangeIn(
  ctx: MutationCtx,
  area: Area,
  action: Infer<typeof activityActionValidator>,
  caller: Caller,
  subjectId: Id<"members"> | undefined,
  summary: string,
): Promise<Id<"activity">> {
  const subject = subjectId ? await ctx.db.get("members", subjectId) : null;
  const actorId = caller.kind === "familyAgent" ? undefined : caller.member._id;
  return await recordActivity(ctx, action, actorId, subject, { proposer: caller.kind, area, summary });
}

export async function recordActivity(
  ctx: MutationCtx,
  action: Infer<typeof activityActionValidator>,
  actorId: Id<"members"> | undefined,
  subject?: Doc<"members"> | null,
  detail: Partial<Pick<Doc<"activity">, "accessSubject" | "area" | "level" | "proposer" | "summary">> = {},
): Promise<Id<"activity">> {
  const actor = actorId ? await ctx.db.get("members", actorId) : null;
  return await ctx.db.insert("activity", {
    action,
    actorId,
    actorName: actor?.name,
    subjectId: subject?._id,
    subjectName: subject?.name,
    ...detail,
  });
}
