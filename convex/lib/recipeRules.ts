// The rules of a Recipe (ADR-0016): what it may say, who does what with one, and how
// one is found. Free of the database, so each rule is tested as a table
// (recipeRules.test.ts, and recipes.test.ts for who does what); recipes.ts applies them.
import { ConvexError } from "convex/values";
import { decide, type Change, type Decision } from "./accessRules";
import { parseLink } from "./pageLink";
import { asObject } from "./parse";
import { askAs, type Ask, type Asker, type Item, type Viewer } from "./shoppingRules";

export const MAX_RECIPES = 500;
export const MAX_RECIPE_NAME = 120;
export const MAX_SERVINGS = 40;
export const MAX_TIME = 40;
export const MAX_INGREDIENTS = 8_000;
export const MAX_STEPS = 30_000;
// Of the words by which a Recipe is found, which every look at the list reads.
export const MAX_FINDS = 2_000;

// The Ingredients and the steps are the text as somebody typed it, one a line. What a
// line means is worked out when it is read (src/lib/recipeLines.ts), so a better
// reading later is one for every Recipe there is.
// How long it takes is as typed too ("1 h 30 min"), and the link is to the page that it
// is from (pageLink.ts).
export type RecipeFields = { name: string; servings?: string; time?: string; link?: string; ingredients: string; steps: string };

const LINE_ENDS = /\r\n|[\r\v\f\u0085\u2028\u2029]/g;
export const oneLine = (raw: string) => raw.normalize("NFC").replace(/\s+/g, " ").trim();

export const typedText = (raw: string) => raw.normalize("NFC").replace(LINE_ENDS, "\n").replace(/^\s*\n/, "").trimEnd();

export function parseRecipe(raw: unknown): RecipeFields {
  const args = asObject(raw);
  const name = typeof args.name === "string" ? oneLine(args.name) : "";
  if (name === "") throw new ConvexError("A Recipe needs a name");
  if (name.length > MAX_RECIPE_NAME) throw new ConvexError(`A Recipe's name is at most ${MAX_RECIPE_NAME} characters`);
  const servings = args.servings ?? "";
  if (typeof servings !== "string") throw new ConvexError("How many a Recipe serves must be text");
  const serves = oneLine(servings);
  if (serves.length > MAX_SERVINGS) throw new ConvexError(`How many a Recipe serves is at most ${MAX_SERVINGS} characters`);
  const rawTime = args.time ?? "";
  if (typeof rawTime !== "string") throw new ConvexError("How long a Recipe takes must be text");
  const time = oneLine(rawTime);
  if (time.length > MAX_TIME) throw new ConvexError(`How long a Recipe takes is at most ${MAX_TIME} characters`);
  const link = parseLink(args.link);
  const [rawIngredients, rawSteps] = [args.ingredients ?? "", args.steps ?? ""];
  if (typeof rawIngredients !== "string") throw new ConvexError("The Ingredients must be text");
  if (typeof rawSteps !== "string") throw new ConvexError("The steps must be text");
  const [ingredients, steps] = [typedText(rawIngredients), typedText(rawSteps)];
  if (ingredients.length > MAX_INGREDIENTS) throw new ConvexError(`The Ingredients are at most ${MAX_INGREDIENTS} characters`);
  if (steps.length > MAX_STEPS) throw new ConvexError(`The steps are at most ${MAX_STEPS} characters`);
  return { name, ...(serves !== "" && { servings: serves }), ...(time !== "" && { time }), ...(link !== undefined && { link }), ingredients, steps };
}

const PARTS = ["name", "servings", "time", "link", "ingredients", "steps"] as const satisfies (keyof RecipeFields)[];
export const isSameRecipe = (a: RecipeFields, b: RecipeFields): boolean => PARTS.every((part) => a[part] === b[part]);

// --- To read one from a page. ------------------------------------------------------

// How many pages the app reads for one Member on one day (UTC), found or not.
export const MAX_READS = 20;
// The one answer, whatever the reason.
export const NOT_READ = "This page could not be read. Paste the Recipe instead.";

// --- Who does what. ----------------------------------------------------------------

// As with an Item, where to take off is to delete. But a change by an Agent waits as a
// delete does: it writes over what a person typed, and nothing brings that back.
export const askAsRecipe = (asker: Asker, ask: Ask, recipe?: Pick<Item, "addedBy">): Change => (ask === "change" && asker.kind !== "member" ? "delete" : askAs(asker, ask, recipe));

export const decideRecipe = (viewer: Viewer, ask: Ask, recipe?: Pick<Item, "addedBy">): Decision =>
  decide(viewer.kind, viewer.level, askAsRecipe(viewer, ask, recipe), { area: "food", child: viewer.role === "child" });

// --- To find one. ----------------------------------------------------------------

// The words of a text without capitals and accents: "Crème fraîche" is found by
// "creme".
const ACCENTS = /\p{M}/gu;
const searchWords = (text: string): string[] => text.normalize("NFD").replace(ACCENTS, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// The words of the Ingredients, each once and without the numbers, as many as there is
// room for. They are kept beside the name, so that a search reads no whole Recipe.
export function findsOf(ingredients: string, max = MAX_FINDS): string {
  let finds = "";
  for (const word of new Set(searchWords(ingredients).filter((word) => /\p{L}/u.test(word)))) {
    const longer = finds === "" ? word : `${finds} ${word}`;
    if (longer.length > max) break;
    finds = longer;
  }
  return finds;
}

// "onions" finds an onion too, and "tomatoes" a tomato.
const stemOf = (word: string) => (/..oes$/.test(word) ? word.slice(0, -2) : /..[^s]s$/.test(word) ? word.slice(0, -1) : word);

// The Recipes with all of the typed words, each at the beginning of a word: those with
// them in the name first, then those that have one among the Ingredients alone.
export function findRecipes<R extends { name: string; finds: string }>(recipes: readonly R[], typed: string): { recipe: R; inName: boolean }[] {
  const wanted = searchWords(typed).map(stemOf);
  const has = (words: readonly string[], want: string) => words.some((word) => word.startsWith(want));
  const found = recipes.flatMap((recipe) => {
    const name = searchWords(recipe.name);
    const inName = wanted.every((want) => has(name, want));
    const all = inName ? name : [...name, ...recipe.finds.split(" ")];
    return inName || wanted.every((want) => has(all, want)) ? [{ recipe, inName }] : [];
  });
  return [...found.filter(({ inName }) => inName), ...found.filter(({ inName }) => !inName)];
}
