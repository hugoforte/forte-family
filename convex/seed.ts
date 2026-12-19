import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { recordActivity } from "./lib/activity";
import { insertMember } from "./members";
import { DEMO_FAMILY_NAME, DEMO_MEMBERS } from "./seedData";

// Run by `convex deploy --preview-run seed:preview` when Vercel builds a
// branch's preview (see vercel.json): a made-up Family whose test accounts
// the end-to-end tests sign in as. Does nothing on a deployment whose Family
// has started, so it never touches real data.
export const preview = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (await ctx.db.query("family").first()) return null;
    await ctx.db.insert("family", { name: DEMO_FAMILY_NAME });
    for (const [i, fields] of DEMO_MEMBERS.entries()) {
      const member = await insertMember(ctx, fields);
      await recordActivity(ctx, i === 0 ? "family.started" : "member.added", undefined, member);
    }
    return null;
  },
});
