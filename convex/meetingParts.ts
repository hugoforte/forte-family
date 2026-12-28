// The public functions of the Standing Items of the Family Meeting, for Members in the app.
// What they do is in lib/meetingParts.ts. Each part is a question of its own: one that fails
// takes no other with it, and a change in one Area sends that part alone to the phones.
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { readChores, readComing, readLate, readMeals, readParts, readShopping, setPart } from "./lib/meetingParts";

// The day where the phone is, by its number (lib/repeat.ts), and its time zone.
const atTable = { day: v.number(), timeZone: v.string() };

export const coming = query({
  args: atTable,
  handler: async (ctx, args) => await readComing(ctx, await getCaller(ctx), args),
});

export const late = query({
  args: atTable,
  handler: async (ctx, args) => await readLate(ctx, await getCaller(ctx), args),
});

export const chores = query({
  args: {},
  handler: async (ctx) => await readChores(ctx, await getCaller(ctx)),
});

export const meals = query({
  args: { day: v.number() },
  handler: async (ctx, args) => await readMeals(ctx, await getCaller(ctx), args),
});

export const shopping = query({
  args: {},
  handler: async (ctx) => await readShopping(ctx, await getCaller(ctx)),
});

// Which are off. Parents only, as is to change one.
export const settings = query({
  args: {},
  handler: async (ctx) => await readParts(ctx, await getCaller(ctx)),
});

export const change = mutation({
  args: { part: v.string(), isOn: v.boolean() },
  handler: async (ctx, args) => await setPart(ctx, await getCaller(ctx), args),
});
