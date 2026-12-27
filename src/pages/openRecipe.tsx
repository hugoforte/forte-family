import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { isSameThing } from "../../convex/lib/aisleWords";
import type { Message } from "../design/changedSince";
import { openForm } from "./openForm";

// What the pages of the Recipes share, above them: the form of a Recipe that is open,
// and what a Member looked for and ticked as at home. `whose` is the Recipe, or "new".

export const RECIPES_PATH = "/food/recipes";
export const pathOfRecipe = (recipeId: string) => `/food/recipe/${recipeId}`;
export const pathToList = (recipeId: string) => `${pathOfRecipe(recipeId)}/list`;
export const pathOfRecipeForm = (whose: string) => (whose === "new" ? RECIPES_PATH : pathOfRecipe(whose));

export type Recipe = FunctionReturnType<typeof api.recipes.recipe>;
export type RecipeRow = FunctionReturnType<typeof api.recipes.list>["recipes"][number];

// "For 4 people", and "makes 12" as it stands.
export const servingsText = (servings: string) => (/^\d/.test(servings) ? `For ${servings}` : servings);

// --- The form. -------------------------------------------------------------------

export type TypedRecipe = { name: string; servings: string; ingredients: string; steps: string };
const typedOf = (recipe: Recipe | null): TypedRecipe => ({ name: recipe?.name ?? "", servings: recipe?.servings ?? "", ingredients: recipe?.ingredients ?? "", steps: recipe?.steps ?? "" });
const asText = ({ name, servings, ingredients, steps }: TypedRecipe) => JSON.stringify([name, servings, ingredients, steps].map((text) => text.trim()));

export const {
  Provider: OpenRecipeProvider,
  useOpen: useOpenRecipe,
  useUnsaved: useUnsavedRecipe,
} = openForm<Recipe, TypedRecipe>({
  typedOf,
  isSame: (a, b) => asText(a) === asText(b),
});

// What is typed, on top of what somebody else saved meanwhile: a part that they changed
// becomes theirs, and the rest stays. One corrects the steps while another adds an
// Ingredient.
export function mergeTyped(typed: TypedRecipe, was: Recipe, now: Recipe): TypedRecipe {
  const [before, after] = [typedOf(was), typedOf(now)];
  const merge = (part: keyof TypedRecipe) => (before[part] === after[part] ? typed[part] : after[part]);
  return { name: merge("name"), servings: merge("servings"), ingredients: merge("ingredients"), steps: merge("steps") };
}

// Where the form of another Recipe holds something, one form at a time.
export function useOtherRecipe(whose: string): string | null {
  const { form, unsaved } = useOpenRecipe();
  return form !== null && unsaved && form.whose !== whose ? form.whose : null;
}

// --- What the pages remember. ----------------------------------------------------

// `news` is what came of a change, and `at` the address of the page that says it.
// `atHome` has the names of the things of one Recipe.
type State = { search: string; atHome: { recipeId: string; names: readonly string[] } | null; news: { at: string; message: Message } | null };
type Pages = State & {
  look: (search: string) => void;
  tickAtHome: (recipeId: string, name: string) => void;
  forgetAtHome: () => void;
  say: (at: string, message: Message | null) => void;
};
const Context = createContext<Pages | null>(null);

export function useRecipePages(): Pages {
  const pages = useContext(Context);
  if (!pages) throw new Error("The pages of the Recipes need their provider above them");
  return pages;
}

export const isAtHome = ({ atHome }: State, recipeId: string, name: string) => atHome?.recipeId === recipeId && atHome.names.some((one) => isSameThing(one, name));

export function RecipePagesProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ search: "", atHome: null, news: null });
  const ways = useMemo(
    () => ({
      look: (search: string) => setState((now) => ({ ...now, search })),
      tickAtHome: (recipeId: string, name: string) =>
        setState((now) => {
          const names = now.atHome?.recipeId === recipeId ? now.atHome.names : [];
          return { ...now, atHome: { recipeId, names: isAtHome(now, recipeId, name) ? names.filter((one) => !isSameThing(one, name)) : [...names, name] } };
        }),
      forgetAtHome: () => setState((now) => ({ ...now, atHome: null })),
      say: (at: string, message: Message | null) => setState((now) => (message === null && now.news?.at !== at ? now : { ...now, news: message === null ? null : { at, message } })),
    }),
    [],
  );
  const value = useMemo(() => ({ ...state, ...ways }), [state, ways]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
