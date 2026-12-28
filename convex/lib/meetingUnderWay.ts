// The kinds of a Meeting, and the newest one of a kind, for familyMeeting.ts and for the
// agenda, which must know whether the Family sits at the table now.
import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { isUnderWay } from "./familyMeetingRules";

export const FAMILY_KIND = "family";
// The Parents' Meeting, which is there for the Parents alone (ADR-0023).
export const PARENTS_KIND = "parents";
export type MeetingKind = typeof FAMILY_KIND | typeof PARENTS_KIND;

// Whoever names no kind gets the Family Meeting.
export const newestMeeting = async (ctx: QueryCtx, kind: MeetingKind = FAMILY_KIND): Promise<Doc<"meetings"> | null> =>
  await ctx.db
    .query("meetings")
    .withIndex("by_kind_startedAt", (q) => q.eq("kind", kind))
    .order("desc")
    .first();

export const isOfParents = async (ctx: QueryCtx, meetingId: Id<"meetings">): Promise<boolean> => (await ctx.db.get("meetings", meetingId))?.kind === PARENTS_KIND;

export async function isFamilyAtTheTable(ctx: QueryCtx): Promise<boolean> {
  const newest = await newestMeeting(ctx);
  return newest !== null && isUnderWay(newest, Date.now());
}
