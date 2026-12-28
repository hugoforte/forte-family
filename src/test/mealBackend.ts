import { ConvexError } from "convex/values";
import { decideMeal, isOver, isSameEating, isSameFood, parseEating, parseFood, parsePlace, PLAN_DAYS, requirePlanDay, scaleOf, servesOf, SLOTS, type Eating, type Food, type ListedMeal, type MealPlace, type ToList } from "../../convex/lib/mealRules";
import { decideItem, mayTick } from "../../convex/lib/shoppingRules";
import { wordsOf } from "../../convex/lib/taskRules";
import { mealPart, recipeElsewhere, refresh, shop, startShop, viewerNow, type StoredItem, type StoredRecipe } from "./shoppingBackend";
import { dana, kim, mia, theo } from "./taskBackend";

// The Meal Plan and the Wishes of the same made-up Family, beside its Shopping List and
// Recipes (shoppingBackend.ts). Who may do what comes from the rules of the backend.

type Dish = { kind: string; recipeId?: string; words?: string };
export type StoredMeal = MealPlace & Dish & Eating & { _id: string; version: number; plannedBy?: string; byAgent?: boolean; wishedBy?: string[] };
export type StoredWish = Dish & { _id: string; memberId: string };
// What was put on the Shopping List for a Meal, by the id of the Meal, with the time before.
export type StoredMark = { recipeId: string; print: string; at: number; listedAs?: string[]; was?: StoredMark };
export const kitchen = { meals: [] as StoredMeal[], wishes: [] as StoredWish[], marks: {} as Record<string, StoredMark> };
export const FAMILY = [dana, kim, theo, mia];

const DAY_MS = 86_400_000;
export const day = (date: string) => Date.parse(`${date}T00:00Z`) / DAY_MS;
export const meal = (_id: string, date: string, words: string, over: Partial<StoredMeal> = {}): StoredMeal => ({ _id, version: 1, day: day(date), slot: "dinner", kind: "words", words, plannedBy: "dana", ...over });
export const recipeMeal = (_id: string, date: string, recipeId: string, over: Partial<StoredMeal> = {}) => meal(_id, date, "", { kind: "recipe", words: undefined, recipeId, ...over });

let made = 0;
export function startKitchen({ meals = [], wishes = [], recipes = [], items = [] }: { meals?: StoredMeal[]; wishes?: StoredWish[]; recipes?: StoredRecipe[]; items?: StoredItem[] } = {}) {
  startShop(items, recipes);
  made = 0;
  Object.assign(kitchen, { meals, wishes, marks: {} });
  shop.answers["members:list"] = FAMILY.map(({ _id, name, role }) => ({ _id, name, role }));
  Object.assign(mealPart, { answer, apply, list, unlist, last: lastListed });
}

// --- On the Shopping List. -------------------------------------------------------

const markOf = ({ _id, recipeId }: StoredMeal) => (recipeId !== undefined && kitchen.marks[_id]?.recipeId === recipeId ? kitchen.marks[_id] : undefined);
function needsOf({ recipeId, eaters, servings }: StoredMeal) {
  const recipe = shop.recipes.find(({ _id }) => _id === recipeId);
  if (!recipe) return undefined;
  const scale = scaleOf(servesOf(recipe.servings), { eaters, servings }, FAMILY.length);
  return { ...scale, servings: recipe.servings, ingredients: recipe.ingredients, recipeId: recipe._id, print: `${scale.times ?? 1} of ${recipe.ingredients}` };
}
const needsNow = (first: number) =>
  kitchen.meals
    .filter((one) => one.day >= first && one.day < first + PLAN_DAYS && !(one.kind in FIXED))
    .sort((a, b) => a.day - b.day || SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot))
    .map((one) => {
      const [needs, mark] = [needsOf(one), markOf(one)];
      return { _id: one._id, day: one.day, slot: one.slot, name: nameOf(one), needs, listed: mark && { at: mark.at, isSame: mark.print === needs?.print } };
    });

// The last press, also when its Meals are off the plan by now.
const lastListed = () => Object.values(kitchen.marks).reduce<number | undefined>((last, { at }) => Math.max(last ?? at, at), undefined);

// The Meals as the page saw them, or none of them; what this gives back marks them.
function list(meals: readonly ToList[], now: number): () => ListedMeal[] {
  const at = Math.max(now, (lastListed() ?? 0) + 1);
  const seen = meals.map(({ mealId, print, listedAt }) => {
    const one = kitchen.meals.find(({ _id }) => _id === mealId);
    if (!one || needsOf(one)?.print !== print || markOf(one)?.at !== listedAt) throw new ConvexError(LOOK_AGAIN);
    return one;
  });
  return () =>
    seen.map(({ _id, recipeId }, i) => {
      const before: StoredMark | undefined = kitchen.marks[_id];
      kitchen.marks = { ...kitchen.marks, [_id]: { listedAs: before?.listedAs, recipeId: recipeId!, print: meals[i].print, at, was: before && { ...before, was: undefined } } };
      return { mealId: _id, at };
    });
}
const LOOK_AGAIN = "A Meal changed just now, or somebody else put it on the list. Look at it again, then press once more";
// As they were before that press, but for those that a later one put there again.
function unlist(meals: readonly ListedMeal[]): number {
  const pressOf = ([id, { listedAs }]: [string, StoredMark]) => meals.find(({ mealId }) => mealId === id || listedAs?.includes(mealId))?.at;
  const marks = Object.entries(kitchen.marks);
  const left = ([id, mark]: [string, StoredMark]): [string, StoredMark][] => {
    const at = pressOf([id, mark]);
    if (at !== mark.at) return [[id, at !== undefined && mark.was?.at === at ? { ...mark, was: undefined } : mark]];
    return mark.was ? [[id, mark.was]] : [];
  };
  kitchen.marks = Object.fromEntries(marks.flatMap(left));
  return marks.filter((mark) => mark[1].at > (pressOf(mark) ?? Infinity)).length;
}

// What another Member does meanwhile, on their own phone.
export function planElsewhere(change: (meals: StoredMeal[]) => StoredMeal[]) {
  kitchen.meals = change(kitchen.meals);
  refresh();
}
export const mealElsewhere = (_id: string, over: Partial<StoredMeal>) => planElsewhere((meals) => meals.map((one) => (one._id === _id ? { ...one, version: one.version + 1, ...over } : one)));

const FIXED: Record<string, string> = { leftovers: "Leftovers", eatingOut: "Eating out" };
const nameOf = ({ kind, recipeId, words }: Dish) => FIXED[kind] ?? (recipeId ? (shop.recipes.find(({ _id }) => _id === recipeId)?.name ?? "A deleted Recipe") : words);
const people = (ids: readonly string[] = []) => FAMILY.filter(({ _id }) => ids.includes(_id)).map(({ _id, name }) => ({ _id, name }));

function answer(name: string, args: Record<string, unknown>, isOff: boolean): unknown {
  const viewer = viewerNow();
  if (name === "meals:dinner") {
    if (isOff) return null;
    const dinner = kitchen.meals.find((one) => one.day === args.day && one.slot === "dinner");
    // As LATELY_DAYS in convex/lib/meals.ts.
    const isUsed = kitchen.meals.some((one) => one.day >= (args.day as number) - 14);
    return dinner ? { name: nameOf(dinner) } : isUsed ? { name: null } : null;
  }
  if (isOff) return new ConvexError("No Access to Food");
  if (name === "meals:wishes") {
    const wishes = kitchen.wishes.map((one) => ({ _id: one._id, kind: one.kind, recipeId: one.recipeId, name: nameOf(one), by: people([one.memberId])[0], takeBack: decideItem(viewer, "takeOff", { addedBy: one.memberId as never }) }));
    return { wishes, add: decideItem(viewer, "add") };
  }
  const first = args.first as number;
  if (name === "meals:needs") return { meals: needsNow(first), lastListed: lastListed(), mayList: mayTick(viewer) };
  const meals = kitchen.meals
    .filter((one) => one.day >= first && one.day < first + PLAN_DAYS)
    .map(({ eaters, wishedBy, plannedBy, byAgent = false, ...one }) => ({ ...one, words: undefined, name: nameOf(one), eaters: people(eaters), wishedBy: people(wishedBy), plannedBy: people(plannedBy ? [plannedBy] : [])[0], byAgent, isListed: markOf(one) !== undefined }));
  return { meals, plan: decideMeal(viewer, "plan"), change: decideMeal(viewer, "change"), takeOff: decideMeal(viewer, "takeOff"), mayList: mayTick(viewer) };
}

const dishOf = (food: Food): Dish => {
  const recipe = food.kind === "words" ? shop.recipes.find((one) => wordsOf(one.name) === wordsOf(food.words)) : undefined;
  return recipe ? { kind: "recipe", recipeId: recipe._id } : food;
};
const words = (dish: Dish): Dish => ({ kind: "words", words: nameOf(dish) });
const isWishFor = (wish: Dish, dish: Dish) => isSameFood(wish, dish) || isSameFood(wish, words(dish));
function fulfill(dish: Dish): string[] {
  const wishedBy = kitchen.wishes.filter((wish) => isWishFor(wish, dish)).map(({ memberId }) => memberId);
  kitchen.wishes = kitchen.wishes.filter((wish) => !isWishFor(wish, dish));
  return [...new Set(wishedBy)];
}
function wishAgain({ day, kind, recipeId, words, wishedBy = [] }: StoredMeal) {
  if (isOver(day, Date.now())) return;
  const dish = kind === "words" ? dishOf({ kind, words: words ?? "" }) : { kind, recipeId, words };
  for (const memberId of wishedBy) {
    if (!kitchen.wishes.some((wish) => wish.memberId === memberId && isWishFor(wish, dish))) kitchen.wishes = [...kitchen.wishes, { ...dish, _id: `wish${++made}`, memberId }];
  }
}
// What another Member does with a Recipe: its Meals and Wishes keep its name as words.
export function recipeDeletedElsewhere(recipeId: string) {
  const left = <D extends Dish>(one: D): D => (one.recipeId === recipeId ? { ...one, recipeId: undefined, ...words(one) } : one);
  kitchen.meals = kitchen.meals.map(left);
  kitchen.wishes = kitchen.wishes.map(left).filter((wish, i, all) => all.findIndex((one) => one.memberId === wish.memberId && isSameFood(one, wish)) === i);
  recipeElsewhere(recipeId, null);
}
const at = ({ day, slot }: MealPlace) => kitchen.meals.find((one) => one.day === day && one.slot === slot);
const put = (_id: string, next: StoredMeal | null) => void (kitchen.meals = kitchen.meals.flatMap((one) => (one._id !== _id ? [one] : next ? [{ ...next, version: one.version + 1 }] : [])));
const next = ({ _id, version }: StoredMeal) => ({ mealId: _id, version: version + 1 });
function opened({ mealId, version }: { mealId: string; version: number }): StoredMeal {
  const row = kitchen.meals.find(({ _id }) => _id === mealId);
  if (!row) throw new ConvexError("This Meal is not on the plan any more");
  if (row.version !== version) throw new ConvexError("This Meal changed since, or somebody else wants it too. Look at it again");
  return row;
}
// As in the backend: with the next version, whoever planned it takes it back no more.
function wantToo(row: StoredMeal): { status: string } {
  if (row.plannedBy !== viewerNow().memberId || row.byAgent) put(row._id, row);
  return { status: "applied" };
}
// What another Member does on the Meal Plan meanwhile, with a mutation of their own.
export function wantedBy(member: typeof shop.viewer, name: "plan" | "change", args: object): void {
  const { viewer } = shop;
  shop.viewer = member;
  apply(`meals:${name}`, args);
  shop.viewer = viewer;
  refresh();
}
const PLANNED_SINCE = "Somebody planned something else there meanwhile. Look at it, then choose again";

function apply(name: string, raw: unknown): unknown {
  const args = raw as { mealId: string; version: number; food?: unknown; who?: unknown; other?: { mealId: string; version: number }; wishId: string; was?: string };
  const viewer = viewerNow();
  if (name === "meals:plan") {
    const [place, dish, who] = [parsePlace(raw), dishOf(parseFood(args.food)), parseEating(args.who)];
    const there = at(place);
    if (there && !(isSameFood(there, dish) && (isSameEating(who, {}) || isSameEating(who, there)))) throw new ConvexError(PLANNED_SINCE);
    if (decideMeal(viewer, "plan") === "propose") return { status: "proposed" };
    requirePlanDay(place.day, Date.now());
    if (there) return wantToo(there);
    const _id = `meal${++made}`;
    kitchen.meals = [...kitchen.meals, { ...place, ...dish, ...who, _id, version: 1, plannedBy: viewer.memberId, wishedBy: fulfill(dish) }];
    if (args.was && kitchen.marks[args.was] && !kitchen.meals.some((one) => one._id === args.was)) {
      const { [args.was]: mark, ...others } = kitchen.marks;
      kitchen.marks = { ...others, [_id]: { ...mark, listedAs: [...(mark.listedAs ?? []), args.was] } };
    }
    return { status: "applied", meal: { mealId: _id, version: 1 } };
  }
  if (name === "meals:change") {
    const row = opened(args);
    if (decideMeal(viewer, "change") === "propose") return { status: "proposed" };
    const dish = args.food === undefined ? row : dishOf(parseFood(args.food));
    const who = args.who === undefined ? { eaters: row.eaters, servings: row.servings } : { eaters: undefined, servings: undefined, ...parseEating(args.who) };
    const isOther = !isSameFood(row, dish);
    if (!isOther && isSameEating(row, who)) return args.food === undefined ? { status: "applied" } : wantToo(row);
    if (isOther) wishAgain(row);
    put(row._id, { ...row, ...who, ...(isOther && { kind: dish.kind, recipeId: dish.recipeId, words: dish.words, plannedBy: viewer.memberId, byAgent: undefined, wishedBy: fulfill(dish) }) });
    return { status: "applied", meal: next(row) };
  }
  if (name === "meals:move") {
    const [row, place] = [opened(args), parsePlace(raw)];
    const there = at(place);
    if (there && (there._id !== args.other?.mealId || there.version !== args.other.version)) throw new ConvexError(PLANNED_SINCE);
    if (decideMeal(viewer, "change") === "propose") return { status: "proposed" };
    put(row._id, { ...row, ...place });
    if (there) put(there._id, { ...there, day: row.day, slot: row.slot });
    return { status: "applied", meal: next(row), ...(there && { other: next(there) }) };
  }
  if (name === "meals:takeOff") {
    const row = opened(args);
    if (decideMeal(viewer, "takeOff") === "propose") return { status: "proposed" };
    put(row._id, null);
    wishAgain(row);
    return { status: "applied" };
  }
  if (name === "meals:wish") {
    const dish = dishOf(parseFood(raw));
    if (kitchen.wishes.some((one) => one.memberId === viewer.memberId && isWishFor(one, dish))) return { status: "already" };
    if (decideItem(viewer, "add") === "propose") return { status: "proposed" };
    kitchen.wishes = [...kitchen.wishes, { ...dish, _id: `wish${++made}`, memberId: viewer.memberId as string }];
    return { status: "applied" };
  }
  if (!kitchen.wishes.some(({ _id }) => _id === args.wishId)) throw new ConvexError("This Wish is not there any more");
  kitchen.wishes = kitchen.wishes.filter(({ _id }) => _id !== args.wishId);
  return { status: "applied" };
}
