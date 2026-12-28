// The Meal Plan and the Wishes (glossary, ADR-0018): the only code that reads or writes
// their tables. Everyone with Access to Food sees all of them. What a Meal may say and
// who does what with one is in mealRules.ts.
//
// A slot of a day has one Meal. Two people who plan the same one in the same second do
// not make two: Convex runs the later one again, which then finds a Meal there and says
// so. A Wish is fulfilled once its food is on the plan, whoever put it there, and is
// there again when that Meal goes from the plan.
//
// Nothing here goes to a log, and no refusal says what there is to eat: Convex logs a
// refusal.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { allMembers } from "../members";
import { levelFor, requireAccess, type Caller } from "./access";
import type { Decision } from "./accessRules";
import { isDay } from "./calendarRules";
import { addedBy, askerOf, membersByName, record, viewerOf } from "./foodCaller";
import {
  askAsMeal,
  decideMeal,
  inTurns,
  isForgotten,
  isOver,
  isSameEating,
  isSameFood,
  KEPT_DAYS,
  MAX_DAYS_AHEAD,
  MAX_TO_LIST,
  MAX_WISHES,
  parseEating,
  parseFood,
  parsePlace,
  PLAN_DAYS,
  placeInWords,
  requirePlanDay,
  scaleOf,
  servesOf,
  SLOTS,
  type Eating,
  type Food,
  type FoodKind,
  type ListedMeal,
  type MealPlace,
  type Scale,
  type ToList,
} from "./mealRules";
import { asObject, parseId, parseVersion } from "./parse";
import { applyOrPropose, type ProposalKind } from "./proposals";
import { recipeCalled, recipeNames, recipeNeeds, requireRecipe, type RecipeNeeds } from "./recipes";
import { sha256Hex } from "./sha256";
import { askAs, decideItem, mayTick } from "./shoppingRules";
import { wordsOf } from "./taskRules";

type Meal = Doc<"meals">;
type Wish = Doc<"mealWishes">;

// The caller's part of each change. `version` is that of the Meal they saw.
type SeenMeal = { mealId: string; version: number };
// `was` is the Meal that somebody took off, when this brings it back.
export type PlanMeal = MealPlace & { food: Food; who?: Eating; was?: string };
// What is left out stays as it is.
export type ChangeMeal = SeenMeal & { food?: Food; who?: Eating };
// `other` is the Meal that the caller saw there, which takes the place of this one.
export type MoveMeal = SeenMeal & MealPlace & { other?: SeenMeal };
export type TakeBackWish = { wishId: string };

export const PLANNED_SINCE = "Somebody planned something else there meanwhile. Look at it, then choose again";
export const NO_SUCH_MEAL = "This Meal is not on the plan any more";
export const MEAL_CHANGED = "This Meal changed since, or somebody else wants it too. Look at it again";
export const NO_SUCH_WISH = "This Wish is not there any more";
const NOT_A_MEMBER = "Choose Members of the Family";
const ONLY_A_MEMBER = "Only a Member has Wishes";

const MAX_MEALS = SLOTS.length * (KEPT_DAYS + MAX_DAYS_AHEAD + PLAN_DAYS);
// More than any Family has.
const MAX_ALL_WISHES = 1_000;

// --- What there is to eat. -------------------------------------------------------

type Dish = Pick<Meal, "recipeId" | "words"> & { kind: string };
type Named = Dish & { name: string };

const FIXED_NAMES: Record<Exclude<FoodKind, "recipe" | "words">, string> = { leftovers: "Leftovers", eatingOut: "Eating out" };
const isFixed = (kind: string): kind is keyof typeof FIXED_NAMES => Object.hasOwn(FIXED_NAMES, kind);

// Each with its name, a Recipe with the one that it has now. One whose Recipe older code
// deleted (a revert of the Meal Plan) has none, and breaks nothing.
async function named<D extends Dish>(ctx: QueryCtx, dishes: readonly D[]): Promise<(D & { name: string })[]> {
  const names = await recipeNames(ctx, dishes.flatMap(({ recipeId }) => recipeId ?? []));
  return dishes.map((dish) => {
    if (isFixed(dish.kind)) return { ...dish, name: FIXED_NAMES[dish.kind] };
    if (dish.recipeId === undefined) return { ...dish, name: dish.words ?? "" };
    const name = names.get(dish.recipeId);
    return name === undefined ? { ...dish, kind: "words", recipeId: undefined, name: "A deleted Recipe" } : { ...dish, name };
  });
}
const nameOf = async (ctx: QueryCtx, dish: Dish): Promise<string> => (await named(ctx, [dish]))[0].name;

// What the caller chose, as a row has it. Words that are the name of a Recipe are that
// Recipe, with its Ingredients.
async function dishOf(ctx: QueryCtx, food: Food): Promise<Named> {
  if (food.kind === "recipe") {
    const { _id: recipeId, name } = await requireRecipe(ctx, food.recipeId);
    return { kind: "recipe", recipeId, name };
  }
  if (food.kind !== "words") return { kind: food.kind, name: FIXED_NAMES[food.kind] };
  const recipe = await recipeCalled(ctx, food.words);
  return recipe ? { kind: "recipe", recipeId: recipe._id, name: recipe.name } : { kind: "words", words: food.words, name: food.words };
}
const kept = ({ kind, recipeId, words }: Dish): Dish => ({ kind, ...(recipeId !== undefined && { recipeId }), ...(words !== undefined && { words }) });

type Eaters = Pick<Meal, "eaters" | "servings">;
async function eatersOf(ctx: QueryCtx, { eaters, servings }: Eating): Promise<Eaters> {
  const ids: Id<"members">[] = [];
  for (const raw of eaters ?? []) {
    const id = ctx.db.normalizeId("members", raw);
    if (!id || !(await ctx.db.get("members", id))) throw new ConvexError(NOT_A_MEMBER);
    ids.push(id);
  }
  return { ...(ids.length > 0 && { eaters: ids }), ...(servings !== undefined && { servings }) };
}

const listOf = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// ", for Pat and Sam, 6 servings", and nothing where everyone eats.
async function eatersInWords(ctx: QueryCtx, { eaters, servings }: Eaters): Promise<string> {
  const who = await membersByName(ctx);
  const names = (eaters ?? []).flatMap((id) => who(id)?.name ?? []);
  return `${names.length > 0 ? `, for ${listOf(names)}` : ""}${servings !== undefined ? `, ${servings === 1 ? "1 serving" : `${servings} servings`}` : ""}`;
}

// --- Reading. ----------------------------------------------------------------

const mealAt = async (ctx: QueryCtx, { day, slot }: MealPlace): Promise<Meal | null> =>
  await ctx.db
    .query("meals")
    .withIndex("by_day_slot", (q) => q.eq("day", day).eq("slot", slot))
    .first();
export const isPlanned = async (ctx: QueryCtx, place: MealPlace): Promise<boolean> => (await mealAt(ctx, place)) !== null;

const mealsFrom = async (ctx: QueryCtx, first: number): Promise<Meal[]> =>
  await ctx.db
    .query("meals")
    .withIndex("by_day_slot", (q) => q.gte("day", first).lt("day", first + PLAN_DAYS))
    .take(PLAN_DAYS * SLOTS.length);

// Two weeks from this day on, and what the caller may do with a Meal: do, ask for, or
// neither.
export async function readPlan(ctx: QueryCtx, caller: Caller, first: number) {
  await requireAccess(ctx, caller, "food", "read");
  if (!isDay(first)) throw new ConvexError("A plan starts on a day, by its number");
  const rows = await mealsFrom(ctx, first);
  const marks = await allMarks(ctx);
  const viewer = await viewerOf(ctx, caller);
  const who = await membersByName(ctx);
  // Whoever left the Family is no one here.
  const members = (ids: readonly Id<"members">[] | undefined) => ids?.flatMap((id) => who(id) ?? []) ?? [];
  return {
    meals: (await named(ctx, rows)).map((meal) => ({
      _id: meal._id,
      version: meal.version,
      day: meal.day,
      slot: meal.slot,
      kind: meal.kind,
      name: meal.name,
      recipeId: meal.recipeId,
      // Nobody in it means everyone.
      eaters: members(meal.eaters),
      servings: meal.servings,
      wishedBy: members(meal.wishedBy),
      plannedBy: who(meal.plannedBy),
      byAgent: meal.byAgent ?? false,
      isListed: isOfNow(marks.get(meal._id), meal),
    })),
    plan: decideMeal(viewer, "plan"),
    change: decideMeal(viewer, "change"),
    takeOff: decideMeal(viewer, "takeOff"),
    mayList: mayTick(viewer),
  } satisfies { plan: Decision; change: Decision; takeOff: Decision } & Record<string, unknown>;
}

// The one Meal of a slot, for whoever wants to plan something there.
export async function readMeal(ctx: QueryCtx, caller: Caller, place: MealPlace): Promise<{ seen: SeenMeal; food: Food; name: string; who: Eating } | null> {
  await requireAccess(ctx, caller, "food", "read");
  const row = await mealAt(ctx, place);
  if (!row) return null;
  const { kind, recipeId, words, name } = (await named(ctx, [row]))[0];
  const food: Food = isFixed(kind) ? { kind } : recipeId ? { kind: "recipe", recipeId } : { kind: "words", words: words ?? name };
  return { seen: { mealId: row._id, version: row.version }, food, name, who: { eaters: row.eaters, servings: row.servings } };
}

// --- What the Meals need, and which of them are on the Shopping List. ------------

type Mark = Doc<"mealsListed">;
// More than there are: each press clears away what no one needs any more.
const MAX_MARKS = 500;
const allMarks = async (ctx: QueryCtx) => new Map((await ctx.db.query("mealsListed").take(MAX_MARKS)).map((mark) => [mark.mealId, mark]));
// Of a Meal that has other food since, what was put on the list was for something else.
const isOfNow = (mark: Pick<Mark, "recipeId"> | undefined, { recipeId }: Pick<Meal, "recipeId">) => mark !== undefined && mark.recipeId === recipeId;
// When Meals went on the list last. What was at home before is used up by them, until that
// is taken back: only that makes this an earlier one. So it goes by each mark there is,
// also of a Meal that is over, off the plan or another one by now, and a mark is cleared
// away only when there are two later presses.
const lastOf = (marks: Iterable<Mark>): number | undefined => [...marks].reduce<number | undefined>((last, { at }) => Math.max(last ?? at, at), undefined);
export const lastListed = async (ctx: QueryCtx) => lastOf((await allMarks(ctx)).values());

type MealNeeds = Scale & RecipeNeeds & { recipeId: Mark["recipeId"]; print: string };

// What each of these Meals needs of its Recipe: the Ingredients, and how many times of
// each. Another `print` says that this is not what it was. A Meal without a Recipe is not
// here.
async function needsOf(ctx: QueryCtx, rows: readonly Meal[]): Promise<Map<Id<"meals">, MealNeeds>> {
  const recipes = await recipeNeeds(ctx, rows.flatMap(({ recipeId }) => recipeId ?? []));
  const who = await membersByName(ctx);
  const everyone = (await allMembers(ctx)).length;
  const needs = new Map<Id<"meals">, MealNeeds>();
  for (const { _id, recipeId, eaters, servings } of rows) {
    const recipe = recipeId && recipes.get(recipeId);
    if (!recipe) continue;
    const scale = scaleOf(servesOf(recipe.servings), { eaters: eaters?.filter((id) => who(id) !== undefined), servings }, everyone);
    needs.set(_id, { ...scale, ...recipe, recipeId, print: await sha256Hex(JSON.stringify([scale.times ?? 1, recipe.ingredients])) });
  }
  return needs;
}

// Two weeks from this day on, for whoever makes the Shopping List: what each Meal needs,
// and whether that is on the list. Leftovers and eating out need nothing.
export async function readNeeds(ctx: QueryCtx, caller: Caller, first: number) {
  await requireAccess(ctx, caller, "food", "read");
  if (!isDay(first)) throw new ConvexError("A plan starts on a day, by its number");
  const rows = (await mealsFrom(ctx, first)).filter(({ kind }) => !isFixed(kind));
  const [needs, marks] = [await needsOf(ctx, rows), await allMarks(ctx)];
  return {
    meals: (await named(ctx, rows)).map(({ _id, day, slot, name }, i) => {
      const [need, mark] = [needs.get(_id), marks.get(_id)];
      const listed = mark && isOfNow(mark, rows[i]) ? { at: mark.at, isSame: mark.print === need?.print } : undefined;
      return { _id, day, slot, name, needs: need, listed };
    }),
    lastListed: lastOf(marks.values()),
    mayList: mayTick(await viewerOf(ctx, caller)),
  };
}

export const LOOK_AGAIN = "A Meal changed just now, or somebody else put it on the list. Look at it again, then press once more";
type Seen = { meal: Meal; needs: MealNeeds; mark: Mark | null };

// The Meals as the caller saw them, each once, or none of them: what they put on the list
// was worked out from that.
export async function seenMeals(ctx: QueryCtx, meals: readonly ToList[]): Promise<Seen[]> {
  const asked = new Map(meals.map((one) => [one.mealId, one]));
  const rows = await Promise.all(
    [...asked.keys()].map(async (mealId) => {
      const id = ctx.db.normalizeId("meals", mealId);
      return id && (await ctx.db.get("meals", id));
    }),
  );
  const there = rows.filter((row) => row !== null);
  const [needsNow, marks] = [await needsOf(ctx, there), await allMarks(ctx)];
  const seen = there.map((meal) => ({ meal, needs: needsNow.get(meal._id), mark: marks.get(meal._id) ?? null }));
  const isAsSeen = ({ meal, needs, mark }: (typeof seen)[number]): boolean => {
    const { print, listedAt } = asked.get(meal._id)!;
    return needs?.print === print && (mark && isOfNow(mark, meal) ? mark.at : undefined) === listedAt;
  };
  if (seen.length !== asked.size || !seen.every(isAsSeen)) throw new ConvexError(LOOK_AGAIN);
  return seen.map((one) => ({ ...one, needs: one.needs! }));
}
const markOf = async (ctx: QueryCtx, mealId: Id<"meals">): Promise<Mark | null> =>
  await ctx.db
    .query("mealsListed")
    .withIndex("by_meal", (q) => q.eq("mealId", mealId))
    .first();

const idsOf = (mark: Mark | null) => (mark?.listedAs ? { listedAs: mark.listedAs } : {});

// They are on the Shopping List now. No two presses have the same time, which tells them
// apart.
export async function markListed(ctx: MutationCtx, seen: readonly Seen[], now: number): Promise<ListedMeal[]> {
  const before = (await lastListed(ctx)) ?? 0;
  const at = Math.max(now, before + 1);
  for (const { meal, needs, mark } of seen) {
    const row = { ...idsOf(mark), mealId: meal._id, recipeId: needs.recipeId, print: needs.print, at };
    if (mark) await ctx.db.replace("mealsListed", mark._id, { ...row, was: { recipeId: mark.recipeId, print: mark.print, at: mark.at } });
    else await ctx.db.insert("mealsListed", row);
  }
  await clearMarks(ctx, now, before);
  return seen.map(({ meal }) => ({ mealId: meal._id, at }));
}

// A Meal comes back to the plan as another row. What it needed is on the list still.
async function keepListed(ctx: MutationCtx, was: string, mealId: Id<"meals">): Promise<void> {
  const id = ctx.db.normalizeId("meals", was);
  const mark = id && (await markOf(ctx, id));
  if (mark && !(await ctx.db.get("meals", id))) await ctx.db.patch("mealsListed", mark._id, { mealId, listedAs: [...(mark.listedAs ?? []), mark.mealId] });
}

// Of Meals that are over, and of those off the plan that would be: until then somebody can
// bring one back. The page puts Meals of the next PLAN_DAYS on the list.
const COMES_BACK_MS = (PLAN_DAYS + 2) * 24 * 60 * 60_000;
// Those of the press before this one stay (`before`): it is the last one again when this one
// is taken back.
async function clearMarks(ctx: MutationCtx, now: number, before: number): Promise<void> {
  for (const { _id, mealId, at } of (await allMarks(ctx)).values()) {
    if (at >= before) continue;
    const meal = await ctx.db.get("meals", mealId);
    if (meal ? isOver(meal.day, now) : at < now - COMES_BACK_MS) await ctx.db.delete("mealsListed", _id);
  }
}

// One press is taken back: its Meals are as they were before it, unless a later press put
// them on the list again. How many that is, is what this gives back. Once that one is taken
// back too, such a Meal is new: the Items of both are off the list.
export async function takeBackListed(ctx: MutationCtx, listed: readonly ListedMeal[]): Promise<number> {
  if (listed.length > MAX_TO_LIST) throw new ConvexError("Expected the ids of Meals");
  if (listed.length === 0) return 0;
  const marks = [...(await allMarks(ctx)).values()];
  let stay = 0;
  for (const { mealId, at } of listed) {
    const mark = marks.find((one) => one.mealId === mealId || one.listedAs?.some((id) => id === mealId));
    if (mark && mark.at > at) stay++;
    if (mark?.was?.at === at) await ctx.db.patch("mealsListed", mark._id, { was: undefined });
    if (mark?.at !== at) continue;
    if (mark.was) await ctx.db.replace("mealsListed", mark._id, { ...idsOf(mark), mealId: mark.mealId, ...mark.was });
    else await ctx.db.delete("mealsListed", mark._id);
  }
  return stay;
}

// How long ago the plan was used for Home to say that nothing is planned.
const LATELY_DAYS = 14;

// Dinner on one day, for Home: one line, and a document or two. Null for a Member
// without Access to Food, and for a Family that does not use the plan.
export async function readDinner(ctx: QueryCtx, caller: Caller, day: number): Promise<{ name: string | null } | null> {
  if ((await levelFor(ctx, caller, "food")) === "off") return null;
  if (!isDay(day)) throw new ConvexError("Dinner is on a day, by its number");
  const dinner = await mealAt(ctx, { day, slot: "dinner" });
  if (dinner) return { name: await nameOf(ctx, dinner) };
  return (await isUsedLately(ctx, day)) ? { name: null } : null;
}
const isUsedLately = async (ctx: QueryCtx, day: number): Promise<boolean> =>
  (await ctx.db
    .query("meals")
    .withIndex("by_day_slot", (q) => q.gte("day", day - LATELY_DAYS))
    .first()) !== null;

const allWishes = async (ctx: QueryCtx) => await ctx.db.query("mealWishes").take(MAX_ALL_WISHES);
const wishesOf = async (ctx: QueryCtx, memberId: Id<"members">) =>
  await ctx.db
    .query("mealWishes")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .take(MAX_ALL_WISHES);
// A Wish in words may be older than the Recipe of that name, and is one for it.
const isWishFor = (wish: Dish, dish: Named): boolean => isSameFood(wish, dish) || isSameFood(wish, { kind: "words", words: dish.name });
const hasWish = async (ctx: QueryCtx, memberId: Id<"members">, dish: Named) => (await wishesOf(ctx, memberId)).some((wish) => isWishFor(wish, dish));

// The oldest first.
export async function readWishes(ctx: QueryCtx, caller: Caller) {
  await requireAccess(ctx, caller, "food", "read");
  const viewer = await viewerOf(ctx, caller);
  const who = await membersByName(ctx);
  const rows = (await allWishes(ctx)).sort((a, b) => a._creationTime - b._creationTime);
  return {
    wishes: (await named(ctx, rows)).map(({ _id, memberId, kind, name, recipeId }) => ({ _id, kind, name, recipeId, by: who(memberId), takeBack: decideItem(viewer, "takeOff", { addedBy: memberId }) })),
    add: decideItem(viewer, "add"),
  };
}

// --- At the table of the Family Meeting. ----------------------------------------

export const MOST_WISHED = 5;

// The Meals from one day to another and some of the Wishes, for a page that lies on a table:
// what there is to eat, and nothing of who eats, who planned it, who wished for it, or how
// many did. Two Wishes for the same are one, and their order says nothing. Null for a Member
// without Access to Food, and for a Family that does not use the plan.
//
// `plan` and `mayList` are about the caller alone: whether they plan, ask, or neither.
export async function mealsForEveryone(ctx: QueryCtx, caller: Caller, { first, last }: { first: number; last: number }) {
  const viewer = await viewerOf(ctx, caller);
  if (viewer.level === "off") return null;
  if (!isDay(first) || !isDay(last)) throw new ConvexError("A plan starts on a day, by its number");
  const rows = await ctx.db
    .query("meals")
    .withIndex("by_day_slot", (q) => q.gte("day", first).lte("day", last))
    .take(MAX_MEALS);
  const wished = (await allWishes(ctx)).sort((a, b) => a._creationTime - b._creationTime);
  if (rows.length === 0 && wished.length === 0 && !(await isUsedLately(ctx, first))) return null;
  const wishes = new Map<string, string>();
  for (const { name } of inTurns(await named(ctx, wished), ({ memberId }) => memberId)) if (!wishes.has(wordsOf(name))) wishes.set(wordsOf(name), name);
  return {
    meals: (await named(ctx, rows)).map(({ _id, version, day, slot, name, recipeId }) => ({ _id, version, day, slot, name, hasRecipe: recipeId !== undefined })),
    wishes: [...wishes.values()].slice(0, MOST_WISHED).sort((a, b) => a.localeCompare(b)),
    moreWishes: wishes.size > MOST_WISHED,
    last,
    plan: decideMeal(viewer, "plan"),
    mayList: mayTick(viewer),
  };
}

// --- Wishes that come true, and that do not. ------------------------------------

// Whose Wish this food was. They are fulfilled with it.
async function fulfill(ctx: MutationCtx, dish: Named): Promise<Id<"members">[]> {
  const same = (await allWishes(ctx)).filter((wish) => isWishFor(wish, dish));
  for (const { _id } of same) await ctx.db.delete("mealWishes", _id);
  return [...new Set(same.map(({ memberId }) => memberId))];
}

// A Meal goes from the plan before it was eaten: whoever wished for it still does, also
// when they have as many Wishes as they may by now. The words of a Meal may be the name
// of a Recipe since.
async function wishAgain(ctx: MutationCtx, meal: Meal): Promise<void> {
  if (isOver(meal.day, Date.now())) return;
  const dish = meal.kind === "words" ? await dishOf(ctx, { kind: "words", words: meal.words ?? "" }) : { ...meal, name: await nameOf(ctx, meal) };
  for (const memberId of meal.wishedBy ?? []) {
    if (!(await hasWish(ctx, memberId, dish))) await ctx.db.insert("mealWishes", { memberId, ...kept(dish) });
  }
}

const wishers = (ids: Id<"members">[]) => (ids.length > 0 ? { wishedBy: ids } : {});
const plannedBy = (caller: Caller): Pick<Meal, "plannedBy" | "byAgent"> => {
  const { addedBy: member, ...rest } = addedBy(caller);
  return { ...(member !== undefined && { plannedBy: member }), ...rest };
};

// --- Changing the plan. ----------------------------------------------------------

async function mealOf(ctx: QueryCtx, { mealId }: SeenMeal): Promise<Meal | null> {
  const id = ctx.db.normalizeId("meals", mealId);
  return id && (await ctx.db.get("meals", id));
}
// The Meal as the caller saw it.
async function openedMeal(ctx: QueryCtx, seen: SeenMeal): Promise<Meal> {
  const row = await mealOf(ctx, seen);
  if (!row) throw new ConvexError(NO_SUCH_MEAL);
  if (row.version !== seen.version) throw new ConvexError(MEAL_CHANGED);
  return row;
}
// To change what there is to eat, or who eats, while that is still ahead. A Proposal can be
// older than the day.
async function mealAhead(ctx: QueryCtx, seen: SeenMeal): Promise<Meal> {
  const row = await openedMeal(ctx, seen);
  requirePlanDay(row.day, Date.now());
  return row;
}
const asPlace = ({ day, slot }: Meal): MealPlace => ({ day, slot: slot as MealPlace["slot"] });
const parseSeen = (raw: unknown): SeenMeal => {
  const { mealId, version } = asObject(raw);
  return { mealId: parseId(mealId, "mealId"), version: parseVersion(version) };
};

// A slot with the same food in it already has what the caller wants, unless they say who
// eats and that is not the same.
async function fitted(ctx: QueryCtx, { day, slot, food, who = {} }: PlanMeal) {
  requirePlanDay(day, Date.now());
  const [dish, eaters, there] = [await dishOf(ctx, food), await eatersOf(ctx, who), await mealAt(ctx, { day, slot })];
  if (there && !(isSameFood(there, dish) && (isSameEating(eaters, {}) || isSameEating(eaters, there)))) throw new ConvexError(PLANNED_SINCE);
  return { dish, eaters, there };
}

// Somebody wants a Meal as it is planned already. Nobody reads another plan by that, but
// the way back of whoever planned it is over, because it is for a version of the Meal.
// Whoever planned it says nothing new by it.
async function wantToo(ctx: MutationCtx, caller: Caller, row: Meal): Promise<void> {
  const by = plannedBy(caller);
  if (row.plannedBy !== by.plannedBy || row.byAgent !== by.byAgent) await ctx.db.patch("meals", row._id, { version: row.version + 1 });
}

const FORGET_AT_ONCE = 20;
async function forgetSome(ctx: MutationCtx): Promise<void> {
  const oldest = await ctx.db.query("meals").withIndex("by_day_slot").take(FORGET_AT_ONCE);
  for (const { _id, day } of oldest) if (isForgotten(day, Date.now())) await ctx.db.delete("meals", _id);
}

const planInWords = async (ctx: QueryCtx, { dish, eaters }: { dish: Named; eaters: Eaters }, place: MealPlace) => `${dish.name} for ${placeInWords(place)}${await eatersInWords(ctx, eaters)}`;

const plan: ProposalKind<PlanMeal> = {
  area: "food",
  operation: (_args, caller) => askAsMeal(caller, "plan"),
  parse: (raw) => {
    const { food, who, was } = asObject(raw);
    return { ...parsePlace(raw), food: parseFood(food), who: parseEating(who), ...(was !== undefined && { was: parseId(was, "was") }) };
  },
  check: async (ctx, args) => void (await fitted(ctx, args)),
  summarize: async (args, ctx) => `Plan ${await planInWords(ctx, await fitted(ctx, args), args)}`,
  apply: async (ctx, args, caller, proposalId) => {
    const { dish, eaters, there } = await fitted(ctx, args);
    if (there) return await wantToo(ctx, caller, there);
    await forgetSome(ctx);
    const wished = await fulfill(ctx, dish);
    const mealId = await ctx.db.insert("meals", { day: args.day, slot: args.slot, ...kept(dish), ...eaters, ...wishers(wished), ...plannedBy(caller), version: 1 });
    if (args.was !== undefined) await keepListed(ctx, args.was, mealId);
    if (caller.kind !== "member") await record(ctx, caller, `planned ${await planInWords(ctx, { dish, eaters }, args)}`, proposalId);
  },
};

async function changeInWords(ctx: QueryCtx, args: ChangeMeal, change: string): Promise<string> {
  const row = await openedMeal(ctx, args);
  const was = await nameOf(ctx, row);
  const eaters = args.who === undefined ? "" : `${(await eatersInWords(ctx, await eatersOf(ctx, args.who))) || ", for everyone"}`;
  return `${change} ${placeInWords(row)}: ${args.food === undefined ? was : `${(await dishOf(ctx, args.food)).name} and not ${was}`}${eaters}`;
}

const change: ProposalKind<ChangeMeal> = {
  area: "food",
  operation: async (args, caller, ctx) => {
    await requireAccess(ctx, caller, "food", "read");
    await openedMeal(ctx, args);
    return askAsMeal(caller, "change");
  },
  parse: (raw) => {
    const { food, who } = asObject(raw);
    if (food === undefined && who === undefined) throw new ConvexError("Say what changes: the food, or who eats");
    return { ...parseSeen(raw), ...(food !== undefined && { food: parseFood(food) }), ...(who !== undefined && { who: parseEating(who) }) };
  },
  check: async (ctx, args) => void (await mealAhead(ctx, args)),
  summarize: async (args, ctx) => await changeInWords(ctx, args, "Change"),
  // No line in the Activity: that of an Agent always has the one of its Proposal.
  apply: async (ctx, args, caller) => {
    const row = await mealAhead(ctx, args);
    const eaters = args.who === undefined ? { eaters: row.eaters, servings: row.servings } : await eatersOf(ctx, args.who);
    const dish = args.food && (await dishOf(ctx, args.food));
    const isOther = dish !== undefined && !isSameFood(row, dish);
    if (!isOther && isSameEating(row, eaters)) return dish && (await wantToo(ctx, caller, row));
    if (!isOther) return await ctx.db.patch("meals", row._id, { eaters: eaters.eaters, servings: eaters.servings, version: row.version + 1 });
    await wishAgain(ctx, row);
    const wished = await fulfill(ctx, dish);
    await ctx.db.replace("meals", row._id, { ...asPlace(row), ...kept(dish), ...eaters, ...wishers(wished), ...plannedBy(caller), version: row.version + 1 });
  },
};

// The Meal, and the one in its new place, which takes its old one: nothing is lost.
async function moving(ctx: QueryCtx, args: MoveMeal): Promise<{ row: Meal; there: Meal | null }> {
  const row = await openedMeal(ctx, args);
  requirePlanDay(args.day, Date.now());
  const there = await mealAt(ctx, args);
  if (!there || there._id === row._id) return { row, there: null };
  if (there._id !== args.other?.mealId || there.version !== args.other.version) throw new ConvexError(PLANNED_SINCE);
  requirePlanDay(row.day, Date.now());
  return { row, there };
}

const move: ProposalKind<MoveMeal> = {
  area: "food",
  operation: async (args, caller, ctx) => {
    await requireAccess(ctx, caller, "food", "read");
    await openedMeal(ctx, args);
    return askAsMeal(caller, "change");
  },
  parse: (raw) => {
    const { other } = asObject(raw);
    return { ...parseSeen(raw), ...parsePlace(raw), ...(other !== undefined && { other: parseSeen(other) }) };
  },
  check: async (ctx, args) => void (await moving(ctx, args)),
  summarize: async (args, ctx) => {
    const { row, there } = await moving(ctx, args);
    return `Move ${await nameOf(ctx, row)} from ${placeInWords(row)} to ${placeInWords(args)}${there ? `, and ${await nameOf(ctx, there)} the other way` : ""}`;
  },
  apply: async (ctx, args) => {
    const { row, there } = await moving(ctx, args);
    if (row.day === args.day && row.slot === args.slot) return;
    await ctx.db.patch("meals", row._id, { day: args.day, slot: args.slot, version: row.version + 1 });
    if (there) await ctx.db.patch("meals", there._id, { ...asPlace(row), version: there.version + 1 });
  },
};

const takeOff: ProposalKind<SeenMeal> = {
  area: "food",
  operation: async (args, caller, ctx) => {
    await requireAccess(ctx, caller, "food", "read");
    await openedMeal(ctx, args);
    return askAsMeal(caller, "takeOff");
  },
  parse: parseSeen,
  summarize: async (args, ctx) => {
    const row = await openedMeal(ctx, args);
    return `Take ${await nameOf(ctx, row)} off the Meal Plan: ${placeInWords(row)}`;
  },
  apply: async (ctx, args, caller, proposalId) => {
    const row = await openedMeal(ctx, args);
    await ctx.db.delete("meals", row._id);
    await wishAgain(ctx, row);
    await record(ctx, caller, `took ${await nameOf(ctx, row)} off the Meal Plan: ${placeInWords(row)}`, proposalId);
  },
};

// --- Changing the Wishes. ----------------------------------------------------------

function requireMember(caller: Caller): Id<"members"> {
  if (caller.kind === "familyAgent") throw new ConvexError(ONLY_A_MEMBER);
  return caller.member._id;
}

// The new Wish, or null for one that the Member has already, which needs no room.
async function newWish(ctx: QueryCtx, food: Food, caller: Caller): Promise<{ memberId: Id<"members">; dish: Named } | null> {
  const [memberId, dish] = [requireMember(caller), await dishOf(ctx, food)];
  if (await hasWish(ctx, memberId, dish)) return null;
  if ((await wishesOf(ctx, memberId)).length >= MAX_WISHES) throw new ConvexError(`A Member has at most ${MAX_WISHES} Wishes. Take one back first`);
  return { memberId, dish };
}

const wish: ProposalKind<Food> = {
  area: "food",
  operation: (_args, caller) => askAs(askerOf(caller), "add"),
  parse: parseFood,
  check: async (ctx, args, caller) => void (await newWish(ctx, args, caller)),
  summarize: async (args, ctx) => `Wish for ${(await dishOf(ctx, args)).name}`,
  apply: async (ctx, args, caller, proposalId) => {
    const wanted = await newWish(ctx, args, caller);
    if (!wanted) return;
    const { memberId, dish } = wanted;
    await ctx.db.insert("mealWishes", { memberId, ...kept(dish) });
    if (caller.kind !== "member") await record(ctx, caller, `wished for ${dish.name}`, proposalId);
  },
};

async function openedWish(ctx: QueryCtx, { wishId }: TakeBackWish): Promise<Wish> {
  const id = ctx.db.normalizeId("mealWishes", wishId);
  const row = id && (await ctx.db.get("mealWishes", id));
  if (!row) throw new ConvexError(NO_SUCH_WISH);
  return row;
}
const wishInWords = async (ctx: QueryCtx, row: Wish) => `the Wish for ${await nameOf(ctx, row)}`;

const takeBackWish: ProposalKind<TakeBackWish> = {
  area: "food",
  operation: async (args, caller, ctx) => {
    await requireAccess(ctx, caller, "food", "read");
    return askAs(askerOf(caller), "takeOff", { addedBy: (await openedWish(ctx, args)).memberId });
  },
  parse: (raw) => ({ wishId: parseId(asObject(raw).wishId, "wishId") }),
  summarize: async (args, ctx) => `Delete ${await wishInWords(ctx, await openedWish(ctx, args))}`,
  apply: async (ctx, args, caller, proposalId) => {
    const row = await openedWish(ctx, args);
    await ctx.db.delete("mealWishes", row._id);
    await record(ctx, caller, `deleted ${await wishInWords(ctx, row)}`, proposalId);
  },
};

export const MEAL_KINDS = {
  "meal.plan": plan,
  "meal.change": change,
  "meal.move": move,
  "meal.takeOff": takeOff,
  "wish.add": wish,
  "wish.takeBack": takeBackWish,
} satisfies Record<string, ProposalKind<any>>;

// With the Meal that this put there, by which the page takes it back. One that somebody
// planned before is not the caller's to take back.
export async function planMeal(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "applied" | "proposed"; meal?: SeenMeal }> {
  const wasThere = await isPlanned(ctx, parsePlace(raw));
  const { status } = await applyOrPropose(ctx, caller, "meal.plan", raw);
  const there = status === "applied" && !wasThere ? await mealAt(ctx, parsePlace(raw)) : null;
  return there ? { status, meal: { mealId: there._id, version: there.version } } : { status };
}

// With each Meal that this changed, by which the page takes it back. Without one, nothing
// changed: the next version of that Meal is somebody else's, or of who wants it too.
type Changed = { status: "applied" | "proposed"; meal?: SeenMeal; other?: SeenMeal };
async function changeMeals(ctx: MutationCtx, caller: Caller, kind: "meal.change" | "meal.move", raw: unknown, meal: SeenMeal, other?: SeenMeal): Promise<Changed> {
  const before = [await mealOf(ctx, meal), other && (await mealOf(ctx, other))];
  const { status } = await applyOrPropose(ctx, caller, kind, raw);
  const now = async (row: Meal | null | undefined): Promise<SeenMeal | undefined> => {
    const next = row && (await ctx.db.get("meals", row._id));
    const isAsItWas = !next || (next.day === row.day && next.slot === row.slot && isSameFood(next, row) && isSameEating(next, row));
    return isAsItWas ? undefined : { mealId: next._id, version: next.version };
  };
  const [changed, swapped] = [await now(before[0]), await now(before[1])];
  return { status, ...(changed && { meal: changed }), ...(swapped && { other: swapped }) };
}

export const changeMeal = async (ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Changed> => await changeMeals(ctx, caller, "meal.change", raw, change.parse(raw));

export async function moveMeal(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Changed> {
  const args = move.parse(raw);
  return await changeMeals(ctx, caller, "meal.move", raw, args, args.other);
}

// "already": the Member has this Wish, so there is nothing to ask a Parent for either.
export async function addWish(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "applied" | "proposed" | "already" }> {
  const food = parseFood(raw);
  await requireAccess(ctx, caller, "food", "doOwn");
  if (caller.kind !== "familyAgent" && (await hasWish(ctx, caller.member._id, await dishOf(ctx, food)))) return { status: "already" };
  const { status } = await applyOrPropose(ctx, caller, "wish.add", raw);
  return { status };
}

// --- The rest. -----------------------------------------------------------------

// A Recipe is deleted: its Meals and Wishes keep its name as words.
export async function leaveRecipe(ctx: MutationCtx, recipeId: NonNullable<Meal["recipeId"]>, name: string): Promise<void> {
  const words = { kind: "words", recipeId: undefined, words: name };
  const meals = await ctx.db
    .query("meals")
    .withIndex("by_recipe", (q) => q.eq("recipeId", recipeId))
    .take(MAX_MEALS);
  for (const { _id } of meals) await ctx.db.patch("meals", _id, words);
  const wishes = await ctx.db
    .query("mealWishes")
    .withIndex("by_recipe", (q) => q.eq("recipeId", recipeId))
    .take(MAX_ALL_WISHES);
  for (const { _id, memberId } of wishes) {
    // One Wish of a Member for the same food, also when they have it in words already.
    const isThere = (await wishesOf(ctx, memberId)).some((wish) => isSameFood(wish, words));
    if (isThere) await ctx.db.delete("mealWishes", _id);
    else await ctx.db.patch("mealWishes", _id, words);
  }
}

// A Member leaves the Family: their Wishes go, and the Meals stay and say nothing of them
// any more. A Meal for them alone is one for everyone then.
export async function releaseMealsOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  for (const { _id } of await wishesOf(ctx, memberId)) await ctx.db.delete("mealWishes", _id);
  const without = (ids: Id<"members">[] | undefined) => {
    const rest = ids?.filter((id) => id !== memberId) ?? [];
    return rest.length > 0 ? rest : undefined;
  };
  for (const row of await ctx.db.query("meals").take(MAX_MEALS)) {
    if (row.plannedBy !== memberId && ![...(row.eaters ?? []), ...(row.wishedBy ?? [])].includes(memberId)) continue;
    await ctx.db.patch("meals", row._id, {
      ...(row.plannedBy === memberId && { plannedBy: undefined, byAgent: undefined }),
      eaters: without(row.eaters),
      wishedBy: without(row.wishedBy),
    });
  }
}
