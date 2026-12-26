import { v } from "convex/values";
import { env, internalMutation } from "./_generated/server";
import { recordActivity } from "./lib/activity";
import { insertObservation } from "./lib/healthAccess";
import { parseObservation } from "./lib/observationRules";
import { insertMember } from "./members";
import { DEMO_FAMILY_NAME, DEMO_MEMBERS, demoObservations } from "./seedData";

// Run by `convex deploy --preview-run seed:preview` when Vercel builds a
// branch's preview (see vercel.json): a made-up Family, with made-up
// Observations, whose test accounts the end-to-end tests sign in as. Refuses
// to run unless the deployment's ALLOW_DEMO_SEED is "true", which only
// previews and dev have, and does nothing on a deployment whose Family has
// started.
export const preview = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (env.ALLOW_DEMO_SEED !== "true") {
      throw new Error('seed:preview runs only where ALLOW_DEMO_SEED is "true" (previews and dev), never on production');
    }
    if (await ctx.db.query("family").first()) return null;
    await ctx.db.insert("family", { name: DEMO_FAMILY_NAME });
    for (const [i, fields] of DEMO_MEMBERS.entries()) {
      const member = await insertMember(ctx, fields);
      await recordActivity(ctx, i === 0 ? "family.started" : "member.added", undefined, member);
      // Each as if the Member had added it themselves.
      for (const { kind, ...typed } of demoObservations(fields.email, Date.now())) {
        await insertObservation(ctx, { kind: "member", member }, member._id, { kind, ...parseObservation(kind, typed) });
      }
    }
    return null;
  },
});
