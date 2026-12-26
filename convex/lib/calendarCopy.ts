// The app's copy of the Family's calendars (ADR-0013): the only code that writes
// the tables of the Calendar. It gives no Event to anyone; calendarAccess.ts
// does that.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { MAX_CALENDARS } from "./calendarRules";

export const calendarIdValidator = v.id("calendars");

// Events deleted at once: as many as a function can read, with their notes.
export const FORGOTTEN_AT_ONCE = 200;

// Takes a calendar out of the app. Its Events open for nobody from here on, and
// their rows go in runs of their own, because one function cannot read those of
// every calendar. Nothing at the service changes.
export async function dropCalendar(ctx: MutationCtx, calendarId: Id<"calendars">): Promise<void> {
  await ctx.db.delete("calendars", calendarId);
  await ctx.scheduler.runAfter(0, internal.calendarSync.forget, { calendarId });
}

// Deletes the copy of a calendar that is no longer in the app, some at a time.
export async function forgetSomeEvents(ctx: MutationCtx, calendarId: Id<"calendars">): Promise<void> {
  if (await ctx.db.get("calendars", calendarId)) return;
  const events = await ctx.db
    .query("events")
    .withIndex("by_calendar_external", (q) => q.eq("calendarId", calendarId))
    .take(FORGOTTEN_AT_ONCE);
  for (const e of events) await ctx.db.delete("events", e._id);
  if (events.length === FORGOTTEN_AT_ONCE) await ctx.scheduler.runAfter(0, internal.calendarSync.forget, { calendarId });
}

// A Member leaving the Family takes their own calendars with them, and is named
// by no other. One shown to them alone is then shown to nobody.
export async function dropCalendarsOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  for (const c of await ctx.db.query("calendars").take(MAX_CALENDARS)) {
    if (c.ownerId === memberId) await dropCalendar(ctx, c._id);
    else if (typeof c.shownTo !== "string" && c.shownTo.includes(memberId)) {
      await ctx.db.patch("calendars", c._id, { shownTo: c.shownTo.filter((id) => id !== memberId) });
    }
  }
}
