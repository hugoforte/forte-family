// The public functions of the Family Meeting itself, for Members in the app. What they do
// is in lib/familyMeeting.ts, and familyMeeting.test.ts calls every function here as every
// kind of caller, and looks at the whole answer.
//
// As in meetings.ts, Convex gets nothing of what somebody wrote to check, because it logs
// the whole value that it refuses.
import { v, type Validator } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import {
  addLine as addOneLine,
  bringBack as bringItemBack,
  changeLine as changeOneLine,
  deleteLine as deleteOneLine,
  deleteMeeting,
  endMeeting,
  goOn as goOnTo,
  keepNoWords as keepNoWordsOf,
  leadMeeting,
  readLast,
  readLines,
  readNow,
  readPast,
  readRecord,
  startMeeting,
  type AddLine,
  type ChangeLine,
  type DeleteMeeting,
  type Go,
  type OfItem,
  type OfLine,
  type OfMeeting,
} from "./lib/familyMeeting";

// Arguments that the app's code sees as T and Convex does not check.
const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

// The Meeting that is under way, or null.
export const now = query({
  args: {},
  handler: async (ctx) => await readNow(ctx, await getCaller(ctx)),
});

export const lines = query({
  args: unchecked<OfMeeting & { place: string }>(),
  handler: async (ctx, args: unknown) => await readLines(ctx, await getCaller(ctx), args),
});

export const record = query({
  args: unchecked<OfMeeting>(),
  handler: async (ctx, args: unknown) => await readRecord(ctx, await getCaller(ctx), args),
});

export const last = query({
  args: {},
  handler: async (ctx) => await readLast(ctx, await getCaller(ctx)),
});

export const past = query({
  args: {},
  handler: async (ctx) => await readPast(ctx, await getCaller(ctx)),
});

export const start = mutation({
  args: {},
  handler: async (ctx) => await startMeeting(ctx, await getCaller(ctx)),
});

export const lead = mutation({
  args: unchecked<OfMeeting>(),
  handler: async (ctx, args: unknown) => await leadMeeting(ctx, await getCaller(ctx), args),
});

export const goOn = mutation({
  args: unchecked<Go>(),
  handler: async (ctx, args: unknown) => await goOnTo(ctx, await getCaller(ctx), args),
});

export const end = mutation({
  args: unchecked<OfMeeting>(),
  handler: async (ctx, args: unknown) => await endMeeting(ctx, await getCaller(ctx), args),
});

export const addLine = mutation({
  args: unchecked<AddLine>(),
  handler: async (ctx, args: unknown) => await addOneLine(ctx, await getCaller(ctx), args),
});

export const changeLine = mutation({
  args: unchecked<ChangeLine>(),
  handler: async (ctx, args: unknown) => await changeOneLine(ctx, await getCaller(ctx), args),
});

export const deleteLine = mutation({
  args: unchecked<OfLine>(),
  handler: async (ctx, args: unknown) => await deleteOneLine(ctx, await getCaller(ctx), args),
});

export const keepNoWords = mutation({
  args: unchecked<OfItem>(),
  handler: async (ctx, args: unknown) => await keepNoWordsOf(ctx, await getCaller(ctx), args),
});

export const bringBack = mutation({
  args: unchecked<OfItem>(),
  handler: async (ctx, args: unknown) => await bringItemBack(ctx, await getCaller(ctx), args),
});

// All of a past Meeting, for good. Parents only.
export const remove = mutation({
  args: unchecked<DeleteMeeting>(),
  handler: async (ctx, args: unknown) => await deleteMeeting(ctx, await getCaller(ctx), args),
});
