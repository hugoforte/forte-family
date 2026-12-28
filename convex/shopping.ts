// The Shopping List's public functions, for Members in the app. What they do is in
// lib/shopping.ts, and shopping.test.ts calls every function here as every kind of
// caller.
//
// Convex logs the whole value when a validator refuses it (ADR-0012), so no
// validator here ever gets the name of an Item: a change takes its arguments
// unchecked and lib/shoppingRules.ts parses them, with refusals that never repeat
// what was sent, and no function declares `returns`. An id is any string, so that
// no id gets another refusal than the rest.
import { v, type Validator } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { applyOrPropose } from "./lib/proposals";
import { addItem, bringIn as bringInItems, finishShopping, hasFood, leaveOut as leaveOutItem, readAgain, readAisles, readList, takeBack as takeBackItems, tickItem, type AddItem, type BringIn, type ChangeItem } from "./lib/shopping";

// Arguments that the app's code sees as T and Convex does not check. A handler
// takes them as unknown, so the compiler lets it do nothing but parse them.
const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

// Whether to show the way to Food.
export const isShown = query({
  args: {},
  handler: async (ctx) => await hasFood(ctx, await getCaller(ctx)),
});

export const list = query({
  args: {},
  handler: async (ctx) => await readList(ctx, await getCaller(ctx)),
});

export const add = mutation({
  args: unchecked<AddItem>(),
  handler: async (ctx, args: unknown) => await addItem(ctx, await getCaller(ctx), args),
});

export const change = mutation({
  args: unchecked<ChangeItem>(),
  handler: async (ctx, args: unknown) => await applyOrPropose(ctx, await getCaller(ctx), "item.change", args),
});

export const takeOff = mutation({
  args: { itemId: v.string(), version: v.number(), listedAt: v.optional(v.number()) },
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "item.takeOff", args),
});

// Got, or to buy again. A tick that comes late says so in its
// answer, and is no error: the list says how it is. The answer has gotAt when this call
// got it, and with it a take-back leaves alone what somebody else got again since.
export const tick = mutation({
  args: { itemId: v.string(), version: v.number(), got: v.boolean(), gotAt: v.optional(v.number()) },
  handler: async (ctx, args) => await tickItem(ctx, await getCaller(ctx), args),
});

// "Done shopping", with the Got Items that the page showed.
export const done = mutation({
  args: { itemIds: v.array(v.string()) },
  handler: async (ctx, { itemIds }) => await finishShopping(ctx, await getCaller(ctx), itemIds),
});

// The order of the Aisles. Apart from the list, so that no phone reads it again at
// each tick.
export const aisles = query({
  args: {},
  handler: async (ctx) => await readAisles(ctx, await getCaller(ctx)),
});

export const orderAisles = mutation({
  args: { aisle: v.string(), before: v.optional(v.string()) },
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "aisles.order", args),
});

// What the Family buys often. The page asks once when it opens: a live answer would
// be worked out again at every tick.
export const again = query({
  args: {},
  handler: async (ctx) => await readAgain(ctx, await getCaller(ctx)),
});

// Not offered any more, or offered again.
export const leaveOut = mutation({
  args: { itemId: v.string(), isLeftOut: v.boolean() },
  handler: async (ctx, args) => await leaveOutItem(ctx, await getCaller(ctx), args),
});

export const bringIn = mutation({
  args: unchecked<BringIn>(),
  handler: async (ctx, args: unknown) => await bringInItems(ctx, await getCaller(ctx), args),
});

export const takeBack = mutation({
  args: { came: v.array(v.object({ itemId: v.string(), version: v.number(), listedAt: v.optional(v.number()) })), meals: v.optional(v.array(v.object({ mealId: v.string(), at: v.number() }))) },
  handler: async (ctx, { came, meals }) => await takeBackItems(ctx, await getCaller(ctx), came, meals),
});
