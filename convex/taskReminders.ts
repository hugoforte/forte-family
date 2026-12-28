// The Reminders of Tasks (lib/taskReminders.ts): what each Member settles for
// themselves, and what runs by itself. A job takes no more than ids and times,
// because Convex keeps its arguments, and what may hold a title is checked by no
// validator, because Convex logs what one refuses.
import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { lookForMeeting } from "./lib/meetingReminders";
import { taskNoticeValidator } from "./lib/pushConfig";
import { changeReminders, forgetTaken as forget, lookForDue, readReminders, tellGiven, tellNow, toSend as whatToSend } from "./lib/taskReminders";

export const settings = query({
  args: {},
  handler: async (ctx) => await readReminders(ctx, await getCaller(ctx)),
});

// What is left out stays as it is. No morning is null.
export const change = mutation({
  args: {
    morningMinutes: v.optional(v.union(v.number(), v.null())),
    // Goes with the time.
    timeZone: v.optional(v.string()),
    atTime: v.optional(v.boolean()),
    onGiven: v.optional(v.boolean()),
    showTitles: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => await changeReminders(ctx, await getCaller(ctx), args),
});

// Every quarter of an hour (crons.ts). It is the one look for all that has its time then: of
// the Family Meeting it sees only whether one is near.
export const look = internalMutation({
  args: {},
  handler: async (ctx) => {
    await lookForDue(ctx);
    await lookForMeeting(ctx);
  },
});

// At a minute at which something is due, between two looks.
export const due = internalMutation({
  args: { memberId: v.id("members") },
  handler: async (ctx, { memberId }) => await tellNow(ctx, memberId),
});

// A minute after a Task was given to the Member.
export const given = internalMutation({
  args: { memberId: v.id("members") },
  handler: async (ctx, { memberId }) => await tellGiven(ctx, memberId),
});

// A minute after a Task was taken from a Member.
export const forgetTaken = internalMutation({
  args: { takenId: v.id("taskTaken") },
  handler: async (ctx, { takenId }) => await forget(ctx, takenId),
});

// Asked by pushNode.send before each try.
export const toSend = internalQuery({
  args: { memberId: v.id("members"), tasks: taskNoticeValidator },
  handler: async (ctx, { memberId, tasks }) => await whatToSend(ctx, memberId, tasks),
});
