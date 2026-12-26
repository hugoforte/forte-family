// The Calendar's public functions, for Members in the app. Which calendars a
// caller may see is decided in lib/calendarAccess.ts, and calendar.test.ts calls
// every function here as every kind of caller.
//
// Convex logs the whole value when a validator refuses it, so none here gets a
// title, a place or notes to check: a read takes an id or the number of a day, what
// adds an Event takes its arguments unchecked and parses them first
// (lib/calendarAsks.ts), and none declares `returns` (ADR-0013). An id is any string,
// so that no id gets another refusal than the rest.
import { v, type Validator } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { hasCalendar, openEvent, readAddTo, readCopies, readWeek } from "./lib/calendarAccess";
import { addAgain, addEvent, readChange, type AddArgs } from "./lib/calendarChanges";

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

// The calendars that the caller may add an Event to.
export const addTo = query({
  args: {},
  handler: async (ctx) => await readAddTo(ctx, await getCaller(ctx)),
});

// Puts a new Event on its way to a calendar. `change` says what becomes of it.
export const add = mutation({
  args: v.any() as unknown as Validator<AddArgs, "required", string>,
  handler: async (ctx, args: unknown) => ({ changeId: await addEvent(ctx, await getCaller(ctx), args) }),
});

export const change = query({
  args: { changeId: v.string() },
  handler: async (ctx, { changeId }) => await readChange(ctx, await getCaller(ctx), changeId),
});

// Tries once more to add an Event of which nobody knows whether it was added.
export const tryAgain = mutation({
  args: { changeId: v.string() },
  handler: async (ctx, { changeId }) => ({ changeId: await addAgain(ctx, await getCaller(ctx), changeId) }),
});
