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

// Of a change that goes on after its line was written.
export async function changeSummary(ctx: MutationCtx, activityId: Id<"activity">, summary: string): Promise<void> {
  if (await ctx.db.get("activity", activityId)) await ctx.db.patch("activity", activityId, { summary });
}

// So many lines of the Activity are looked at in one change.
const MOST = 1000;
// Of the lines in an Area since then, those that `to` gives other words.
export async function changeSummariesSince(ctx: MutationCtx, area: Area, since: number, to: (summary: string) => string): Promise<void> {
  const lines = await ctx.db
    .query("activity")
    .withIndex("by_creation_time", (q) => q.gte("_creationTime", since))
    .take(MOST);
  for (const line of lines) {
    if (line.area !== area || line.summary === undefined) continue;
    const summary = to(line.summary);
    if (summary !== line.summary) await ctx.db.patch("activity", line._id, { summary });
  }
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
