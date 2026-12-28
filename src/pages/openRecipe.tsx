import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { isSameThing } from "../../convex/lib/aisleWords";
import { inTime } from "../../convex/lib/inTime";
import { siteOf } from "../../convex/lib/pageLink";
import { NOT_READ } from "../../convex/lib/recipeRules";
import type { Message } from "../design/changedSince";
import { isEnough } from "../lib/amounts";
import { userMessage } from "../lib/errors";
import type { Thing } from "../lib/recipeLines";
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
// And how long it takes.
export const cookingText = ({ servings, time }: { servings?: string; time?: string }) => [servings && servingsText(servings), time].filter(Boolean).join(" · ");

// --- The form. -------------------------------------------------------------------

export type TypedRecipe = { name: string; servings: string; time: string; link: string; ingredients: string; steps: string };
const eachPart = (text: (part: keyof TypedRecipe) => string): TypedRecipe => ({
  ...{ name: text("name"), servings: text("servings"), time: text("time"), link: text("link") },
  ...{ ingredients: text("ingredients"), steps: text("steps") },
});
const typedOf = (recipe: Partial<TypedRecipe> | null) => eachPart((part) => recipe?.[part] ?? "");
const asText = (typed: TypedRecipe) => JSON.stringify(eachPart((part) => typed[part].trim()));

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
  return eachPart((part) => (before[part] === after[part] ? typed[part] : after[part]));
}

// Where the form of another Recipe holds something, one form at a time.
export function useOtherRecipe(whose: string): string | null {
  const { form, unsaved } = useOpenRecipe();
  return form !== null && unsaved && form.whose !== whose ? form.whose : null;
}

// --- What the pages remember. ----------------------------------------------------

// `news` is what came of a change, and `at` the address of the page that says it.
// `atHome` has the things of one Recipe, or of the Meals on their way to the Shopping List
// (`whose`), as they were when somebody ticked them, and which of those Meals somebody
// took in or left out. What was at home is used up once Meals went on the list, these or
// somebody else's: `batch` is the last such press that there was at the tick (lastListed in
// convex/lib/meals.ts), and with another one the tick does not count. When that press is
// taken back it is the one before again, and so the ticks of before count.
type Ticked = Pick<Thing, "name" | "amount" | "wants"> & { batch?: number };
type State = { search: string; atHome: { whose: string; things: readonly Ticked[]; picked: Readonly<Record<string, boolean>> } | null; news: { at: string; message: Message } | null };
// What became of "Read it" in the form of a new Recipe: under way, the site that the
// form was filled from, or why it was not.
type PageRead = "reading" | { site: string } | { lost: string } | null;
type Pages = State & {
  page: PageRead;
  // Fills the form with the Recipe behind its link. It goes on when the Member looks at
  // another page meanwhile.
  readPage: (typed: TypedRecipe) => Promise<void>;
  // Also when it is still under way: what comes then fills nothing.
  forgetPage: () => void;
  look: (search: string) => void;
  tickAtHome: (whose: string, thing: Ticked) => void;
  pickMeal: (whose: string, key: string, isIn: boolean) => void;
  forgetAtHome: () => void;
  say: (at: string, message: Message | null) => void;
};
const Context = createContext<Pages | null>(null);

export function useRecipePages(): Pages {
  const pages = useContext(Context);
  if (!pages) throw new Error("The pages of the Recipes need their provider above them");
  return pages;
}

const homeOf = ({ atHome }: State, whose: string) => (atHome?.whose === whose ? atHome : { whose, things: [], picked: {} });
type Which = Pick<Ticked, "name" | "batch">;
const isSameTick = (one: Which, other: Which) => one.batch === other.batch && isSameThing(one.name, other.name);
const tickedOf = (state: State, whose: string, thing: Which) => homeOf(state, whose).things.find((one) => isSameTick(one, thing));
export const wasAtHome = (state: State, whose: string, thing: Which): boolean => tickedOf(state, whose, thing) !== undefined;

// Four onions at home are not the six that it takes once another Meal wants some. A thing
// without any amount is at home however many want it.
export function isAtHome(state: State, whose: string, thing: Ticked): boolean {
  const had = tickedOf(state, whose, thing);
  return had !== undefined && (thing.amount === undefined || isEnough(had.wants, thing.wants));
}
export const pickedOf = (state: State, whose: string): Readonly<Record<string, boolean>> => homeOf(state, whose).picked;

// How long the form waits for a page: the time that the backend gives one
// (convex/lib/readPage.ts), and as much again for the way there. Without a connection
// the question waits for one, and the form does not wait with it.
export const READ_WITHIN_MS = 20_000;

function usePageRead():Pick<Pages, "page" | "readPage" | "forgetPage"> {
  const read = useAction(api.recipePages.read);
  const { change } = useOpenRecipe();
  const [page, setPage] = useState<PageRead>(null);
  // Counts the pages, so that a late one is known.
  const last = useRef(0);
  const ways = useRef({ read, change });
  useEffect(() => {
    ways.current = { read, change };
  });

  const readPage = useCallback(async (typed: TypedRecipe) => {
    const mine = ++last.current;
    setPage("reading");
    let [next, came]: [TypedRecipe, PageRead] = [typed, { lost: NOT_READ }];
    try {
      const { recipe, title } = await inTime(READ_WITHIN_MS, () => new Error("No answer about a page"), () => ways.current.read({ link: typed.link }));
      next = recipe ? typedOf(recipe) : { ...typed, name: typed.name.trim() === "" ? title : typed.name };
      if (recipe) came = { site: siteOf(recipe.link) };
    } catch (err) {
      // Such as a day with too many, which is for the Member to know.
      if (err instanceof ConvexError) came = { lost: userMessage(err) };
    }
    if (mine !== last.current) return;
    ways.current.change({ typed: next });
    setPage(came);
  }, []);
  const forgetPage = useCallback(() => {
    last.current++;
    setPage(null);
  }, []);
  return { page, readPage, forgetPage };
}

export function RecipePagesProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ search: "", atHome: null, news: null });
  const ways = useMemo(
    () => ({
      look: (search: string) => setState((now) => ({ ...now, search })),
      tickAtHome: (whose: string, { name, amount, wants, batch }: Ticked) =>
        setState((now) => {
          const home = homeOf(now, whose);
          const thing = { name, amount, wants, batch };
          const others = home.things.filter((one) => !isSameTick(one, thing));
          return { ...now, atHome: { ...home, things: isAtHome(now, whose, thing) ? others : [...others, thing] } };
        }),
      pickMeal: (whose: string, key: string, isIn: boolean) =>
        setState((now) => {
          const home = homeOf(now, whose);
          return { ...now, atHome: { ...home, picked: { ...home.picked, [key]: isIn } } };
        }),
      forgetAtHome: () => setState((now) => ({ ...now, atHome: null })),
      say: (at: string, message: Message | null) => setState((now) => (message === null && now.news?.at !== at ? now : { ...now, news: message === null ? null : { at, message } })),
    }),
    [],
  );
  const { page, readPage, forgetPage } = usePageRead();
  const value = useMemo(() => ({ ...state, ...ways, page, readPage, forgetPage }), [state, ways, page, readPage, forgetPage]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
