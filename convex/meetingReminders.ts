// The Reminder of the Family Meeting (lib/meetingReminders.ts): what each Member settles for
// themselves, and what runs by itself. None of it knows a word of the agenda.
import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { changeMeetingReminder, readMeetingReminder, tellOfMeeting, toSend as whatToSend } from "./lib/meetingReminders";
import { meetingNoticeValidator } from "./lib/pushConfig";

export const settings = query({
  args: {},
  handler: async (ctx) => await readMeetingReminder(ctx, await getCaller(ctx)),
});

export const change = mutation({
  args: { isOn: v.boolean() },
  handler: async (ctx, { isOn }) => await changeMeetingReminder(ctx, await getCaller(ctx), isOn),
});

// While a Meeting is near, at each quarter of an hour (taskReminders.ts).
export const tell = internalMutation({
  args: {},
  handler: async (ctx) => await tellOfMeeting(ctx),
});

// Asked by pushNode.send before each try.
export const toSend = internalQuery({
  args: { memberId: v.id("members"), meeting: meetingNoticeValidator },
  handler: async (ctx, { memberId, meeting }) => await whatToSend(ctx, memberId, meeting),
});
