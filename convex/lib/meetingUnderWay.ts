// The newest Family Meeting, for familyMeeting.ts and for the agenda, which must know
// whether the Family sits at the table now.
import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { isUnderWay } from "./familyMeetingRules";

export const FAMILY_KIND = "family";

export const newestMeeting = async (ctx: QueryCtx): Promise<Doc<"meetings"> | null> =>
  await ctx.db
    .query("meetings")
    .withIndex("by_kind_startedAt", (q) => q.eq("kind", FAMILY_KIND))
    .order("desc")
    .first();

export async function isFamilyAtTheTable(ctx: QueryCtx): Promise<boolean> {
  const newest = await newestMeeting(ctx);
  return newest !== null && isUnderWay(newest, Date.now());
}
