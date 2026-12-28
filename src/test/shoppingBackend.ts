import { useEffect, useReducer } from "react";
import { act } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import type { AccessLevel } from "../../convex/lib/accessRules";
import { moved, orderFrom, parseMove } from "../../convex/lib/aisles";
import { aisleOf } from "../../convex/lib/aisleWords";
import type { ListedMeal, ToList } from "../../convex/lib/mealRules";
import { findsOf, isSameRecipe, parseRecipe, type RecipeFields } from "../../convex/lib/recipeRules";
import type { Kept } from "../../convex/lib/shopping";
import { again, askedAgain, decideItem, isGotLately, MAX_OPEN_ITEMS, mayTick, parseItem, parseItems, putOn, takenOff, takesAmount, ticked, type Item, type Viewer } from "../../convex/lib/shoppingRules";
import { wordsOf } from "../../convex/lib/taskRules";
import type { PageAnswer } from "../../convex/recipePages";
import type { ShoppingList } from "../pages/shoppingChanges";
import { dana, kim, mia, theo } from "./taskBackend";

// The Shopping List and the Recipes of a made-up Family in memory, for the tests of
// their pages: what a change does and who may make it comes from the same rules as in
// the backend. As Convex does, it takes the changes of the page one after the other,
// and holds them back while there is no connection.

export type StoredItem = Item & { _id: string };
export type StoredRecipe = RecipeFields & { _id: string; version: number; addedBy?: string; byAgent?: boolean };
const FAMILY = [dana, kim, theo, mia];

const START = {
  viewer: dana,
  signedIn: true,
  level: "act" as AccessLevel,
  items: [] as StoredItem[],
  recipes: [] as StoredRecipe[],
  // The order of the Aisles, once somebody changed it.
  order: undefined as string[] | undefined,
  calls: [] as [string, unknown][],
  // Instead of the answer to a query, by its name: "loading", or an Error.
  answers: {} as Record<string, unknown>,
  // What a page says when the app reads one, or what that fails with.
  page: { recipe: null, title: "" } as PageAnswer | Error,
  // What the next change fails with.
  failure: null as Error | null,
  // It is of the version before, whose answer does not name a tick.
  isBefore: false,
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
  // A change waits for this.
  line: Promise.resolve() as Promise<void>,
};
export const shop = { ...START };
let made = 0;
// The change sent last, which the next one waits for.
let last: Promise<unknown> = Promise.resolve();
export function startShop(items: StoredItem[], recipes: StoredRecipe[] = []) {
  made = 0;
  last = Promise.resolve();
  Object.assign(shop, { ...START, answers: {}, calls: [], items, recipes, line: Promise.resolve() });
}

export const item = (_id: string, name: string, over: Partial<Item> = {}): StoredItem => ({ _id, name, words: wordsOf(name), status: "open", listedAt: made++, addedBy: "dana", timesBought: 0, version: 1, ...over });

export const recipe = (_id: string, name: string, over: Partial<StoredRecipe> = {}): StoredRecipe => ({ _id, version: 1, name, ingredients: "", steps: "", addedBy: "dana", ...over });

const listeners = new Set<() => void>();
export const refresh = () => act(() => listeners.forEach((again) => again()));
function useLive() {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(again);
    return () => void listeners.delete(again);
  }, []);
}

// The change sent last on each line.
const lastOn = new WeakMap<Promise<void>, Promise<unknown>>();
// Holds every change back from now on, until what it gives back is called. Then it
// answers those of its time, and a later line holds the rest.
export function holdLine(isLost = false): () => Promise<void> {
  let go = () => {};
  const line = new Promise<void>((resolve) => (go = resolve));
  shop.line = line;
  if (isLost) shop.connection = { isWebSocketConnected: false, connectionRetries: 2 };
  refresh();
  return async () => {
    shop.connection = START.connection;
    refresh();
    await act(async () => {
      go();
      await lastOn.get(line);
    });
  };
}

// What another Member does meanwhile, on their own phone.
export function elsewhere(change: (items: StoredItem[]) => StoredItem[]) {
  shop.items = change(shop.items);
  refresh();
}
export const edited = (_id: string, over: Partial<Item>) => elsewhere((items) => items.map((one) => (one._id === _id ? { ...one, ...over } : one)));

// The Meal Plan, which mealBackend.ts puts here for the tests that need it.
export const mealPart: {
  answer?: (name: string, args: Record<string, unknown>, isOff: boolean) => unknown;
  apply?: (name: string, args: unknown) => unknown;
  list?: (meals: readonly ToList[], at: number) => () => ListedMeal[];
  unlist?: (meals: readonly ListedMeal[]) => number;
  last?: () => number | undefined;
} = {};

export const viewerNow = (): Viewer => ({ kind: "member", memberId: shop.viewer._id, role: shop.viewer.role, level: shop.viewer.role === "parent" ? "act" : shop.level });

export function listNow(): ShoppingList {
  const viewer = viewerNow();
  const who = (id?: string) => FAMILY.filter((m) => m._id === id).map(({ _id, name }) => ({ _id, name }))[0];
  const shown = ({ byAgent = false, ...one }: StoredItem) => ({ _id: one._id, version: one.version, name: one.name, amount: one.amount, aisle: aisleOf(one), listedAt: one.listedAt, addedBy: who(one.addedBy), byAgent });
  return {
    open: shop.items.filter((one) => one.status === "open").sort((a, b) => a.listedAt - b.listedAt).map((one) => ({ ...shown(one), mayChange: decideItem(viewer, "change", one) === "allow" })),
    got: shop.items.filter((one) => isGotLately(one, Date.now())).sort((a, b) => b.gotAt! - a.gotAt!).map((one) => ({ ...shown(one), gotAt: one.gotAt, gotBy: who(one.gotBy) })),
    add: decideItem(viewer, "add"),
    mayTick: mayTick(viewer),
  } as unknown as ShoppingList;
}

function answerOf(name: string, args: Record<string, unknown> = {}): unknown {
  if (name in shop.answers) return shop.answers[name] === "loading" ? undefined : shop.answers[name];
  if (name === "members:viewer") return shop.viewer;
  const isOff = viewerNow().level === "off";
  if (name === "shopping:isShown") return !isOff;
  if (name === "shopping:list") return isOff ? new ConvexError("No Access to Food") : listNow();
  if (name === "shopping:aisles") return isOff ? new ConvexError("No Access to Food") : { order: orderFrom(shop.order), mayOrder: decideItem(viewerNow(), "change") === "allow" };
  if (name === "shopping:again") {
    const shown = (one: StoredItem) => ({ _id: one._id, name: one.name, amount: one.amount, mayLeaveOut: decideItem(viewerNow(), "change", one) === "allow" });
    return { often: again(shop.items, Date.now()).map(shown), leftOut: shop.items.filter((one) => one.isLeftOut && one.status !== "open").map(shown).filter((one) => one.mayLeaveOut) };
  }
  if (name.startsWith("recipes:")) return isOff ? new ConvexError("No Access to Food") : recipesNow(name, args);
  // What the rest of the app asks for is not under test here.
  return name.startsWith("meals:") ? mealPart.answer?.(name, args, isOff) : undefined;
}

// --- The Recipes. ----------------------------------------------------------------

const mayWith = (operation: "change" | "takeOff", recipe: StoredRecipe) => decideItem(viewerNow(), operation, { addedBy: recipe.addedBy } as Item);

function recipesNow(name: string, { recipeId }: Record<string, unknown>): unknown {
  if (name === "recipes:list")
    return {
      recipes: [...shop.recipes].sort((a, b) => (wordsOf(a.name) < wordsOf(b.name) ? -1 : 1)).map(({ _id, name, ingredients, servings }) => ({ _id, name, finds: findsOf(ingredients), servings })),
      add: decideItem(viewerNow(), "add"),
    };
  const recipe = shop.recipes.find(({ _id }) => _id === recipeId);
  if (!recipe) return new ConvexError("This Recipe is not there any more");
  const { addedBy, byAgent = false, ...rest } = recipe;
  return { ...rest, addedBy: FAMILY.filter((m) => m._id === addedBy).map(({ _id, name }) => ({ _id, name }))[0], byAgent, change: mayWith("change", recipe), remove: mayWith("takeOff", recipe), mayList: mayTick(viewerNow()) };
}

function applyToRecipe(name: string, args: Record<string, unknown>): unknown {
  if (name === "recipes:add") {
    const fields = parseRecipe(args);
    const there = shop.recipes.find((one) => wordsOf(one.name) === wordsOf(fields.name));
    if (there && there.addedBy === shop.viewer._id && isSameRecipe(there, fields)) return { status: "applied", recipeId: there._id };
    if (there) throw new ConvexError("A Recipe has that name already. Give this one another name");
    if (decideItem(viewerNow(), "add") === "propose") return { status: "proposed" };
    const recipeId = `recipe${++made}`;
    shop.recipes = [...shop.recipes, { _id: recipeId, version: 1, addedBy: shop.viewer._id, ...fields }];
    return { status: "applied", recipeId };
  }
  const was = shop.recipes.find(({ _id }) => _id === args.recipeId);
  if (!was) throw new ConvexError("This Recipe is not there any more");
  if (was.version !== args.version) throw new ConvexError("This Recipe changed since. Look at it again");
  if (mayWith(name === "recipes:remove" ? "takeOff" : "change", was) === "propose") return { status: "proposed" };
  const next = name === "recipes:remove" ? [] : [{ ...was, servings: undefined, time: undefined, link: undefined, ...parseRecipe(args), version: was.version + 1 }];
  shop.recipes = shop.recipes.flatMap((one) => (one === was ? next : [one]));
  return { status: "applied" };
}

// What another Member does to a Recipe meanwhile.
export function recipeElsewhere(_id: string, over: Partial<StoredRecipe> | null) {
  shop.recipes = shop.recipes.flatMap((one) => (one._id !== _id ? [one] : over ? [{ ...one, ...over, version: one.version + 1 }] : []));
  refresh();
}

type Seen = { itemId: string; version: number };
type Came = Seen & { listedAt: number };
type Asked = Seen & { listedAt?: number; got: boolean; gotAt?: number; itemIds: string[]; name: string; amount?: string; aisle?: string; isLeftOut: boolean; came: Came[]; meals?: unknown[]; onList?: Seen[]; listedLast?: number };
function apply(name: string, args: Asked): unknown {
  if (name.startsWith("recipes:")) return applyToRecipe(name, args);
  if (name.startsWith("meals:")) return mealPart.apply?.(name, args);
  const by = shop.viewer._id;
  const was = shop.items.find((one) => one._id === args.itemId);
  const put = (_id: string | undefined, next: Item | null) => {
    const rest = shop.items.filter((one) => one._id !== _id);
    shop.items = next ? [...rest, { ...next, _id: _id ?? `new${++made}` }] : rest;
  };
  const withoutId = ({ _id, ...one }: StoredItem): Item => one;
  if (name === "shopping:tick") {
    const { row, ...answer } = ticked(was ? withoutId(was) : null, args, by, Date.now());
    if (row) put(args.itemId, row);
    return shop.isBefore ? { status: answer.status } : answer;
  }
  if (name === "shopping:done") {
    const gone = shop.items.filter((one) => one.status === "got" && args.itemIds.includes(one._id));
    shop.items = shop.items.map((one) => (gone.includes(one) ? { ...one, status: "away" } : one));
    return { left: gone.length };
  }
  if (name === "shopping:add") {
    const fields = parseItem(args);
    const there = shop.items.find((one) => one.words === wordsOf(fields.name));
    if (there?.status === "open") {
      if (!takesAmount(there, fields) || decideItem(viewerNow(), "change", there) !== "allow") {
        if (decideItem(viewerNow(), "add") === "allow") put(there._id, { ...withoutId(there), ...askedAgain(there) });
        return { status: "already" };
      }
      put(there._id, putOn(withoutId(there), { ...fields, name: there.name }, { addedBy: there.addedBy }, there.listedAt));
      return { status: "amended" };
    }
    if (decideItem(viewerNow(), "add") === "propose") return { status: "proposed" };
    const item = putOn(there ? withoutId(there) : null, fields, { addedBy: by }, Date.now());
    put(there?._id, item);
    return { status: "applied", aisle: aisleOf(item) };
  }
  if (name === "shopping:bringIn") {
    const came: Came[] = [];
    const kept: Kept[] = [];
    let [there, amended, over] = [0, 0, 0];
    const mark = args.meals && mealPart.list!(args.meals as ToList[], Date.now());
    const isThere = ({ itemId, version }: Seen) => shop.items.some((one) => one._id === itemId && one.version === version && one.status === "open");
    if (!(args.onList ?? []).every(isThere)) throw new ConvexError("Something that these Meals need left the Shopping List or changed there just now. Look at it again, then press once more");
    if ((mealPart.last?.() ?? 0) > (args.listedLast ?? Infinity)) throw new ConvexError("Somebody put other Meals on the list just now, which may need what is at home too. Look at it again, then press once more");
    const asked = new Set<string>();
    const were = shop.items;
    for (const fields of parseItems(args, args.meals ? 0 : 1)) {
      const same = shop.items.find((one) => one.words === wordsOf(fields.name));
      if (same?.status === "open" && takesAmount(same, fields) && decideItem(viewerNow(), "change", same) === "allow") {
        put(same._id, putOn(withoutId(same), { ...fields, name: same.name }, { addedBy: same.addedBy }, same.listedAt));
        amended++;
      } else if (same?.status === "open") {
        there++;
        asked.add(same._id);
        if (fields.amount !== undefined) kept.push({ name: same.name, there: same.amount, amount: fields.amount });
      } else if (shop.items.filter(({ status }) => status === "open").length >= MAX_OPEN_ITEMS) over++;
      else {
        const item = putOn(same ? withoutId(same) : null, fields, { addedBy: by }, Date.now() + came.length / 100);
        put(same?._id, item);
        came.push({ itemId: shop.items.at(-1)!._id, version: item.version, listedAt: item.listedAt });
      }
    }
    const meals = over > 0 ? [] : (mark?.() ?? []);
    // What these Meals count on is asked for too, and one that got its amount has another version.
    if (meals.length > 0) for (const { itemId } of args.onList ?? []) asked.add(itemId);
    shop.items = shop.items.map((one) => (asked.has(one._id) && were.includes(one) ? { ...one, ...askedAgain(one) } : one));
    return { came, there, amended, over, kept, meals };
  }
  if (name === "shopping:takeBack") {
    const gone = args.came.flatMap(({ itemId, version, listedAt }) => shop.items.filter((one) => one._id === itemId && one.version === version && one.listedAt === listedAt && one.status === "open" && (one.addedBy === by || (one.byAgent && decideItem(viewerNow(), "takeOff", one) === "allow"))));
    for (const one of gone) put(one._id, takenOff(withoutId(one)));
    const mealsStay = args.meals ? mealPart.unlist!(args.meals as ListedMeal[]) : 0;
    return { gone: gone.length, stays: args.came.length - gone.length, mealsStay };
  }
  if (name === "shopping:leaveOut") {
    if ((was!.isLeftOut ?? false) === args.isLeftOut) return { status: "already" };
    put(args.itemId, { ...withoutId(was!), isLeftOut: args.isLeftOut || undefined });
    return { status: "applied" };
  }
  if (name === "shopping:orderAisles") {
    shop.order = moved(orderFrom(shop.order), parseMove(args));
    return { status: "applied" };
  }
  if (was?.status !== "open") throw new ConvexError("This Item is not on the Shopping List any more");
  if (was.version !== args.version) throw new ConvexError("This Item changed since. Look at it again");
  if (name === "shopping:takeOff" && args.listedAt !== was.listedAt) throw new ConvexError("Somebody asked for this Item since, so it stays on the list. Look at it again");
  if (name === "shopping:takeOff") put(was._id, takenOff(withoutId(was)));
  else if (args.aisle && was.name === args.name && was.amount === args.amount) put(was._id, { ...withoutId(was), aisle: args.aisle });
  else put(was._id, putOn(withoutId(was), { ...parseItem(args), aisle: args.aisle }, { addedBy: was.addedBy }, was.listedAt));
  return { status: "applied" };
}

// What another Member does on the Shopping List meanwhile, on their own device.
export function doneBy(member: typeof shop.viewer, name: "add" | "bringIn" | "leaveOut", args: object): void {
  const { viewer } = shop;
  shop.viewer = member;
  apply(`shopping:${name}`, args as Asked);
  shop.viewer = viewer;
  refresh();
}

type Query = Parameters<typeof getFunctionName>[0];
function send(mutation: Query, args: Asked): Promise<unknown> {
  const name = getFunctionName(mutation);
  shop.calls.push([name, args]);
  const run = Promise.all([last, shop.line]).then(() => {
    const { failure } = shop;
    shop.failure = null;
    if (failure) throw failure;
    const answer = apply(name, args);
    // The page has what changed before the change is answered.
    refresh();
    return answer;
  });
  last = run.catch(() => {});
  lastOn.set(shop.line, last);
  return run;
}

// For a query that is asked once: it waits for the line, as a change does.
const client = {
  query: async (query: Query) => {
    await shop.line;
    const answer = answerOf(getFunctionName(query));
    if (answer instanceof Error) throw answer;
    return answer;
  },
};

// What takes the place of the module convex/react.
export const convexReact = {
  useConvexAuth: () => {
    useLive();
    return { isLoading: false, isAuthenticated: shop.signedIn };
  },
  useAction: (action: Query) => async (args: { link: string }) => {
    if (getFunctionName(action) !== "recipePages:read") return null;
    shop.calls.push(["recipePages:read", args]);
    await shop.line;
    if (shop.page instanceof Error) throw shop.page;
    return shop.page;
  },
  useConvex: () => client,
  useQuery: (query: Query, args?: Record<string, unknown>) => {
    useLive();
    const answer = answerOf(getFunctionName(query), args);
    if (answer instanceof Error) throw answer;
    return answer;
  },
  useQueries: (queries: Record<string, { query: Query; args: Record<string, unknown> }>) => {
    useLive();
    return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, answerOf(getFunctionName(query), args)]));
  },
  useMutation: (mutation: Query) => (args: Asked) => send(mutation, args),
  usePaginatedQuery: () => ({ results: [], status: "LoadingFirstPage", loadMore: () => {} }),
  useConvexConnectionState: () => {
    useLive();
    return shop.connection;
  },
};
