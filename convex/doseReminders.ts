// What runs by itself for the Reminders of Doses (lib/doseReminders.ts). Both
// take an id and times and nothing that says what they are about: Convex keeps
// a job's arguments, and logs them when a validator refuses them.
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { remindOfDoses, worthUntil } from "./lib/doseReminders";
import { medicationIdValidator } from "./lib/healthAccess";

// The job of one Reminder, at its time.
export const remind = internalMutation({
  args: { medicationId: medicationIdValidator, at: v.number() },
  returns: v.null(),
  handler: async (ctx, { medicationId, at }) => {
    await remindOfDoses(ctx, medicationId, at);
    return null;
  },
});

// Asked by pushNode.send before each try.
export const sendUntil = internalQuery({
  args: { memberId: v.id("members"), from: v.number(), until: v.number() },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, { memberId, ...doses }) => await worthUntil(ctx, memberId, doses),
});
