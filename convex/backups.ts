import { v } from "convex/values";
import { env, internalMutation, query } from "./_generated/server";
import { requireParent } from "./lib/access";

// CLI only: scripts/backup/backup.mjs runs it once a Backup is uploaded and
// checked whole, before old ones are pruned. The time is the deployment's own
// clock, so the backup machine's clock does not matter; the Parent's device
// judges how old it is. See docs/guides/backup-and-restore.md.
export const record = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const family = await ctx.db.query("family").first();
    if (!family) return null;
    await ctx.db.patch("family", family._id, { lastBackupAt: Date.now() });
    return null;
  },
});

// When the newest Backup was taken, for the Parents' warning when Backups
// stop. Null on dev and preview deployments (ALLOW_DEMO_SEED is "true"),
// which are not backed up, and before the Family has started.
export const status = query({
  args: {},
  returns: v.union(v.null(), v.object({ lastBackupAt: v.union(v.null(), v.number()) })),
  handler: async (ctx) => {
    await requireParent(ctx);
    if (env.ALLOW_DEMO_SEED === "true") return null;
    const family = await ctx.db.query("family").first();
    return family ? { lastBackupAt: family.lastBackupAt ?? null } : null;
  },
});
