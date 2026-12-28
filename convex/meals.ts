// The public functions of the Meal Plan and the Wishes, for Members in the app. What
// they do is in lib/meals.ts, and meals.test.ts calls every function here as every kind
// of caller.
//
// As in shopping.ts, Convex gets nothing of a Meal to check, because it logs the whole
// value that it refuses: a change takes its arguments unchecked, an id is any string,
// and no function declares `returns`.
import { v, type Validator } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import type { Food } from "./lib/mealRules";
import { addWish, changeMeal, moveMeal, planMeal, readDinner, readNeeds, readPlan, readWishes, type ChangeMeal, type MoveMeal, type PlanMeal } from "./lib/meals";
import { applyOrPropose } from "./lib/proposals";

// Arguments that the app's code sees as T and Convex does not check. A handler takes
// them as unknown, so the compiler lets it do nothing but parse them.
const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

// Two weeks of the plan.
export const days = query({
  args: { first: v.number() },
  handler: async (ctx, { first }) => await readPlan(ctx, await getCaller(ctx), first),
});

// What the Meals of two weeks need, for the page that puts it on the Shopping List.
export const needs = query({
  args: { first: v.number() },
  handler: async (ctx, { first }) => await readNeeds(ctx, await getCaller(ctx), first),
});

// For Home's line.
export const dinner = query({
  args: { day: v.number() },
  handler: async (ctx, { day }) => await readDinner(ctx, await getCaller(ctx), day),
});

export const plan = mutation({
  args: unchecked<PlanMeal>(),
  handler: async (ctx, args: unknown) => await planMeal(ctx, await getCaller(ctx), args),
});

export const change = mutation({
  args: unchecked<ChangeMeal>(),
  handler: async (ctx, args: unknown) => await changeMeal(ctx, await getCaller(ctx), args),
});

export const move = mutation({
  args: unchecked<MoveMeal>(),
  handler: async (ctx, args: unknown) => await moveMeal(ctx, await getCaller(ctx), args),
});

export const takeOff = mutation({
  args: { mealId: v.string(), version: v.number() },
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "meal.takeOff", args),
});

export const wishes = query({
  args: {},
  handler: async (ctx) => await readWishes(ctx, await getCaller(ctx)),
});

export const wish = mutation({
  args: unchecked<Food>(),
  handler: async (ctx, args: unknown) => await addWish(ctx, await getCaller(ctx), args),
});

export const takeBackWish = mutation({
  args: { wishId: v.string() },
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "wish.takeBack", args),
});
