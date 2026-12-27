"use node";
// Reads the page behind a link once a Member presses "Read it", and gives back the
// Recipe that is on it, for the form. Nothing of it is stored: that is for Save. The way
// out is lib/readPage.ts, and what a page says is lib/recipePage.ts (ADR-0017).
//
// The link and the page go to no log. Whatever goes wrong with a page has one answer, so
// nobody learns from it what is at an address. As in recipes.ts, Convex gets nothing to
// check, because it logs the whole value that it refuses.
import { ConvexError, v, type Validator } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { MAX_LINK, parseLink, withoutTraces } from "./lib/pageLink";
import { asObject } from "./lib/parse";
import { readPage } from "./lib/readPage";
import { findRecipe, type FoundRecipe } from "./lib/recipePage";

// `title` is what a page without a Recipe calls itself, and "" when there is no page.
export type PageAnswer = { recipe: FoundRecipe & { link: string }; title?: undefined } | { recipe: null; title: string };

export const read = action({
  args: v.any() as unknown as Validator<{ link: string }, "required", string>,
  handler: async (ctx, args: unknown): Promise<PageAnswer> => {
    const link = parseLink(asObject(args).link);
    if (link === undefined) throw new ConvexError("Paste a link first");
    await ctx.runMutation(internal.recipes.countRead, {});
    try {
      const { page, html } = await readPage(link);
      const { recipe, title } = findRecipe(html);
      if (!recipe) return { recipe, title };
      // The page where the redirects ended.
      const last = withoutTraces(page);
      return { recipe: { ...recipe, link: last.length <= MAX_LINK ? last : link } };
    } catch {
      return { recipe: null, title: "" };
    }
  },
});
