// The Calendar's public functions, for Members in the app. Which calendars a
// caller may see is decided in lib/calendarAccess.ts, and calendar.test.ts calls
// every function here as every kind of caller.
//
// Convex logs the whole value when a validator refuses it, so none here ever
// gets a title, a place or notes: a read takes an id or the number of a day, and
// declares no `returns` (ADR-0013). An id is any string, so that no id gets
// another refusal than the rest.
import { v } from "convex/values";
import { query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { hasCalendar, openEvent, readCopies, readWeek } from "./lib/calendarAccess";

// Whether the caller has a calendar to see. The app shows the Calendar only then.
export const isShown = query({
  args: {},
  handler: async (ctx) => await hasCalendar(ctx, await getCaller(ctx)),
});

// The calendars that the caller may see, with their Events of the seven days
// from `first`, a day by its number (lib/repeat.ts).
export const week = query({
  args: { first: v.number() },
  handler: async (ctx, { first }) => await readWeek(ctx, await getCaller(ctx), first),
});

// When each of these calendars was last read, and what is wrong with it.
export const copies = query({
  args: {},
  handler: async (ctx) => await readCopies(ctx, await getCaller(ctx)),
});

export const event = query({
  args: { eventId: v.string() },
  handler: async (ctx, { eventId }) => await openEvent(ctx, await getCaller(ctx), eventId),
});
