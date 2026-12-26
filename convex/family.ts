import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { requireMember, requireParent } from "./lib/access";
import { recordActivity } from "./lib/activity";
import { requireName } from "./lib/email";
import { themeIdValidator } from "./lib/themes";
import { insertMember } from "./members";
import { startSignInSetup } from "./signInSetup";

// The Family's name and theme, for every Member.
export const get = query({
  args: {},
  returns: v.union(v.null(), v.object({ name: v.string(), theme: v.optional(v.string()) })),
  handler: async (ctx) => {
    await requireMember(ctx);
    const family = await ctx.db.query("family").first();
    return family ? { name: family.name, theme: family.theme } : null;
  },
});

// A Parent sets the theme that Members have until they pick their own.
export const setTheme = mutation({
  args: { theme: themeIdValidator },
  returns: v.null(),
  handler: async (ctx, { theme }) => {
    await requireParent(ctx);
    const family = await ctx.db.query("family").first();
    if (!family) throw new Error("This deployment's Family has not started; run family:start first.");
    await ctx.db.patch("family", family._id, { theme });
    return null;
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
