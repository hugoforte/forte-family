// What a share of Health holds by (lib/healthAccess.ts): a scheduled job that
// gives the next one, for as long as nobody stops it. It takes an id and a time,
// which do not say what is shared: Convex keeps a job's arguments.
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { holdShareOn, shareIdValidator } from "./lib/healthAccess";

export const hold = internalMutation({
  args: { shareId: shareIdValidator, due: v.number() },
  returns: v.null(),
  handler: async (ctx, { shareId, due }) => {
    await holdShareOn(ctx, shareId, due);
    return null;
  },
});
