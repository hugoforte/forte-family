import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { env, internalMutation, type MutationCtx } from "./_generated/server";
import { recordActivity } from "./lib/activity";
import { healthPeople, insertObservation, insertVisit, readObservations, readVisitsSince } from "./lib/healthAccess";
import { parseObservation } from "./lib/observationRules";
import { parseVisit } from "./lib/visitRules";
import { insertMember } from "./members";
import { DEMO_FAMILY_NAME, DEMO_MEMBERS, demoObservations, demoVisits } from "./seedData";

// Run by `convex deploy --preview-run seed:preview` whenever Vercel builds a
// branch's preview (scripts/ci/deploy.mjs): a made-up Family, with made-up
// Observations and Visits, whose test accounts the end-to-end tests sign in
// as. Refuses to run unless the deployment's ALLOW_DEMO_SEED is "true", which
// only previews and dev have. On a deployment whose Family has started it only
// gives the made-up Members the Observations and the Visits they lack.
export const preview = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (env.ALLOW_DEMO_SEED !== "true") {
      throw new Error('seed:preview runs only where ALLOW_DEMO_SEED is "true" (previews and dev), never on production');
    }
    const started = (await ctx.db.query("family").first()) !== null;
    if (!started) await ctx.db.insert("family", { name: DEMO_FAMILY_NAME });
    for (const [i, fields] of DEMO_MEMBERS.entries()) {
      if (started) {
        const member = await ctx.db
          .query("members")
          .withIndex("by_email", (q) => q.eq("email", fields.email))
          .unique();
        if (member) await seedHealth(ctx, member, fields.email);
      } else {
        const member = await insertMember(ctx, fields);
        await recordActivity(ctx, i === 0 ? "family.started" : "member.added", undefined, member);
        await seedHealth(ctx, member, fields.email);
      }
    }
    return null;
  },
});

// A made-up Member's Observations and Visits, each as if they had added it
// themselves. No Observation for one who has some, no Visit for one who has
// some, and neither for one whose Access to Health was turned Off.
async function seedHealth(ctx: MutationCtx, member: Doc<"members">, email: (typeof DEMO_MEMBERS)[number]["email"]): Promise<void> {
  const caller = { kind: "member", member } as const;
  if ((await healthPeople(ctx, caller)).length === 0) return;
  const now = Date.now();
  const { page } = await readObservations(ctx, caller, member._id, undefined, { numItems: 1, cursor: null });
  if (page.length === 0) {
    for (const { kind, ...typed } of demoObservations(email, now)) {
      await insertObservation(ctx, caller, member._id, { kind, ...parseObservation(kind, typed) });
    }
  }
  if ((await readVisitsSince(ctx, caller, member._id, 0, 1)).length === 0) {
    for (const typed of demoVisits(email, now)) await insertVisit(ctx, caller, member._id, parseVisit(typed));
  }
}
