// What runs by itself for the copy of the Family's calendars
// (lib/calendarCopy.ts). A job takes ids only: Convex keeps a job's arguments,
// and logs them when a validator refuses them.
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { calendarIdValidator, forgetSomeEvents } from "./lib/calendarCopy";

// The rest of the Events of a calendar that was taken out of the app.
export const forget = internalMutation({
  args: { calendarId: calendarIdValidator },
  returns: v.null(),
  handler: async (ctx, { calendarId }) => {
    await forgetSomeEvents(ctx, calendarId);
    return null;
  },
});
