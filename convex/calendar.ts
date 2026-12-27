// The Calendar's public functions, for Members in the app. Which calendars a
// caller may see is decided in lib/calendarAccess.ts, and calendar.test.ts calls
// every function here as every kind of caller.
//
// Convex logs the whole value when a validator refuses it, so none here gets a
// title, a place or notes to check: a read takes an id, a number or a version, what
// adds or changes an Event takes its arguments unchecked and parses them first
// (lib/calendarAsks.ts), and none declares `returns` (ADR-0013). An id is any string,
// so that no id gets another refusal than the rest.
import { v, type Validator } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { hasCalendar, openEvent, readAddTo, readCopies, readWeek } from "./lib/calendarAccess";
import { askAgain, readChange } from "./lib/calendarChanges";
import { readChanges, takeBack as takeItBack } from "./lib/calendarHistory";
import { addEvent, changeEvent, deleteEvent, readProposed, readWishes, takeWishBack, type AddArgs, type ChangeArgs } from "./lib/calendarWishes";
import { chooseReminder, readReminder } from "./lib/eventReminders";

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

// The Reminder that the caller has before an Event, if any.
export const reminder = query({
  args: {},
  handler: async (ctx) => await readReminder(ctx, await getCaller(ctx)),
});

export const setReminder = mutation({
  args: { minutes: v.optional(v.union(v.number(), v.null())), titles: v.optional(v.boolean()) },
  handler: async (ctx, choice) => await chooseReminder(ctx, await getCaller(ctx), choice),
});

// The calendars that the caller may add an Event to, or ask for one on, with what of it
// waits for a Parent.
export const addTo = query({
  args: {},
  handler: async (ctx) => await readAddTo(ctx, await getCaller(ctx)),
});

// Puts a new Event on its way to a calendar, and `change` says what becomes of it; or
// asks a Parent for it, and `wishes` says what becomes of that.
export const add = mutation({
  args: v.any() as unknown as Validator<AddArgs, "required", string>,
  handler: async (ctx, args: unknown) => await addEvent(ctx, await getCaller(ctx), args),
});

export const change = query({
  args: { changeId: v.string() },
  handler: async (ctx, { changeId }) => await readChange(ctx, await getCaller(ctx), changeId),
});

// The same for a change to an Event, or its deletion: of the version that the caller saw,
// and of an occurrence of a series that one alone.
export const edit = mutation({
  args: v.any() as unknown as Validator<ChangeArgs, "required", string>,
  handler: async (ctx, args: unknown) => await changeEvent(ctx, await getCaller(ctx), args),
});

export const remove = mutation({
  args: { eventId: v.string(), version: v.string(), ask: v.optional(v.boolean()) },
  handler: async (ctx, args) => await deleteEvent(ctx, await getCaller(ctx), args),
});

// What the caller asked a Parent for, and what came of it.
export const wishes = query({
  args: {},
  handler: async (ctx) => await readWishes(ctx, await getCaller(ctx)),
});

export const takeWish = mutation({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await takeWishBack(ctx, await getCaller(ctx), proposalId),
});

// What a Proposal is about, for the Parent who decides it (convex/proposals.ts).
export const proposed = query({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await readProposed(ctx, await getCaller(ctx), proposalId),
});

// Asks once more for a write of which nobody knows whether it was done.
export const tryAgain = mutation({
  args: { changeId: v.string() },
  handler: async (ctx, { changeId }) => ({ changeId: await askAgain(ctx, await getCaller(ctx), changeId) }),
});

// What the app wrote to the calendars that this Parent sees, the newest first, or
// from before a time.
export const changes = query({
  args: { before: v.optional(v.number()) },
  handler: async (ctx, { before }) => await readChanges(ctx, await getCaller(ctx), before),
});

export const takeBack = mutation({
  args: { changeId: v.string() },
  handler: async (ctx, { changeId }) => ({ changeId: await takeItBack(ctx, await getCaller(ctx), changeId) }),
});
