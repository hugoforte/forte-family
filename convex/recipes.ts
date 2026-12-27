// The public functions of the Recipes, for Members in the app. What they do is in
// lib/recipes.ts, and recipes.test.ts calls every function here as every kind of
// caller.
//
// As in shopping.ts, Convex gets nothing of a Recipe to check, because it logs the
// whole value that it refuses: a change takes its arguments unchecked, an id is any
// string, and no function declares `returns`.
import { v, type Validator } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { applyOrPropose } from "./lib/proposals";
import { addRecipe, countRead as countOne, readAsked, readRecipe, readRecipes, type AddRecipe, type ChangeRecipe } from "./lib/recipes";

// Arguments that the app's code sees as T and Convex does not check. A handler takes
// them as unknown, so the compiler lets it do nothing but parse them.
const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

export const list = query({
  args: {},
  handler: async (ctx) => await readRecipes(ctx, await getCaller(ctx)),
});

export const recipe = query({
  args: { recipeId: v.string() },
  handler: async (ctx, { recipeId }) => await readRecipe(ctx, await getCaller(ctx), recipeId),
});

export const add = mutation({
  args: unchecked<AddRecipe>(),
  handler: async (ctx, args: unknown) => await addRecipe(ctx, await getCaller(ctx), args),
});

export const change = mutation({
  args: unchecked<ChangeRecipe>(),
  handler: async (ctx, args: unknown) => await applyOrPropose(ctx, await getCaller(ctx), "recipe.change", args),
});

export const remove = mutation({
  args: { recipeId: v.string(), version: v.number() },
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "recipe.delete", args),
});

// Before a page is read (recipePages.ts), for whoever asked for that.
export const countRead = internalMutation({
  args: {},
  handler: async (ctx) => await countOne(ctx, await getCaller(ctx)),
});

// What a waiting Proposal would write. Parents only.
export const asked = query({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await readAsked(ctx, await getCaller(ctx), proposalId),
});
