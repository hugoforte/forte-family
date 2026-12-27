// What runs by itself for the Reminders before an Event (lib/eventReminders.ts).
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { eventToTell, remindOfEvents } from "./lib/eventReminders";

// Every five minutes (crons.ts).
export const remind = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await remindOfEvents(ctx);
    return null;
  },
});

// Asked by pushNode.send before each try. What it gives can hold the title of an
// Event, so it declares no `returns` (ADR-0013).
export const toTell = internalQuery({
  args: { eventReminderId: v.id("eventReminders") },
  handler: async (ctx, { eventReminderId }) => await eventToTell(ctx, eventReminderId),
});
