import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server";
import { requireMember } from "./lib/access";
import { recordActivity } from "./lib/activity";
import { requireName } from "./lib/email";
import { insertMember } from "./members";
import { startSignInSetup } from "./signInSetup";

// The Family's name, for every Member.
export const get = query({
  args: {},
  returns: v.union(v.null(), v.object({ name: v.string() })),
  handler: async (ctx) => {
    await requireMember(ctx);
    const family = await ctx.db.query("family").first();
    return family ? { name: family.name } : null;
  },
});

// CLI only, once per deployment: names the Family and adds its first Parent,
// who then signs in with that email address. See docs/guides/ci-and-deploy.md.
export const start = internalMutation({
  args: { familyName: v.string(), parentName: v.string(), parentEmail: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (await ctx.db.query("family").first()) {
      throw new Error("This deployment's Family has already started; refusing to run again.");
    }
    await ctx.db.insert("family", { name: requireName(args.familyName) });
    const parent = await insertMember(ctx, { name: args.parentName, email: args.parentEmail, role: "parent" });
    await recordActivity(ctx, "family.started", undefined, parent);
    await startSignInSetup(ctx, parent);
    return null;
  },
});
