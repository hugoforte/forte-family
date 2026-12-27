import { useEffect, useReducer } from "react";
import { act } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import type { AccessLevel } from "../../convex/lib/accessRules";
import { moved, orderFrom, parseMove } from "../../convex/lib/aisles";
import { aisleOf } from "../../convex/lib/aisleWords";
import { again, decideItem, isGotLately, MAX_OPEN_ITEMS, mayTick, parseItem, parseItems, putOn, takenOff, takesAmount, ticked, type Item, type Viewer } from "../../convex/lib/shoppingRules";
import { wordsOf } from "../../convex/lib/taskRules";
import type { ShoppingList } from "../pages/shoppingChanges";
import { dana, kim, mia, theo } from "./taskBackend";

// The Shopping List of a made-up Family in memory, for the tests of its page: what a
// change does and who may make it comes from the same rules as in the backend. As
// Convex does, it takes the changes of the page one after the other, and holds them
// back while there is no connection.

export type StoredItem = Item & { _id: string };
const FAMILY = [dana, kim, theo, mia];

const START = {
  viewer: dana,
  signedIn: true,
  level: "act" as AccessLevel,
  items: [] as StoredItem[],
  // The order of the Aisles, once somebody changed it.
  order: undefined as string[] | undefined,
  calls: [] as [string, unknown][],
  // Instead of the answer to a query, by its name: "loading", or an Error.
  answers: {} as Record<string, unknown>,
  // What the next change fails with.
  failure: null as Error | null,
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
  // A change waits for this.
  line: Promise.resolve() as Promise<void>,
};
export const shop = { ...START };
let made = 0;
// The change sent last, which the next one waits for.
let last: Promise<unknown> = Promise.resolve();
export function startShop(items: StoredItem[]) {
  made = 0;
  last = Promise.resolve();
  Object.assign(shop, { ...START, answers: {}, calls: [], items, line: Promise.resolve() });
}

export const item = (_id: string, name: string, over: Partial<Item> = {}): StoredItem => ({ _id, name, words: wordsOf(name), status: "open", listedAt: made++, addedBy: "dana", timesBought: 0, version: 1, ...over });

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

const viewerNow = (): Viewer => ({ kind: "member", memberId: shop.viewer._id, role: shop.viewer.role, level: shop.viewer.role === "parent" ? "act" : shop.level });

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

function answerOf(name: string): unknown {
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
  // What the rest of the app asks for is not under test here.
  return undefined;
}

type Asked = { itemId: string; version: number; got: boolean; itemIds: string[]; name: string; amount?: string; aisle?: string; isLeftOut: boolean; came: { itemId: string; version: number }[] };
function apply(name: string, args: Asked): unknown {
  const by = shop.viewer._id;
  const was = shop.items.find((one) => one._id === args.itemId);
  const put = (_id: string | undefined, next: Item | null) => {
    const rest = shop.items.filter((one) => one._id !== _id);
    shop.items = next ? [...rest, { ...next, _id: _id ?? `new${++made}` }] : rest;
  };
  const withoutId = ({ _id, ...one }: StoredItem): Item => one;
  if (name === "shopping:tick") {
    const { status, row } = ticked(was ? withoutId(was) : null, args, by, Date.now());
    if (row) put(args.itemId, row);
    return { status };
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
      if (!takesAmount(there, fields) || decideItem(viewerNow(), "change", there) !== "allow") return { status: "already" };
      put(there._id, putOn(withoutId(there), { ...fields, name: there.name }, { addedBy: there.addedBy }, there.listedAt));
      return { status: "amended" };
    }
    if (decideItem(viewerNow(), "add") === "propose") return { status: "proposed" };
    const item = putOn(there ? withoutId(there) : null, fields, { addedBy: by }, Date.now());
    put(there?._id, item);
    return { status: "applied", aisle: aisleOf(item) };
  }
  if (name === "shopping:bringIn") {
    const came: { itemId: string; version: number }[] = [];
    let [there, amended, over] = [0, 0, 0];
    for (const fields of parseItems(args)) {
      const same = shop.items.find((one) => one.words === wordsOf(fields.name));
      if (same?.status === "open" && takesAmount(same, fields) && decideItem(viewerNow(), "change", same) === "allow") {
        put(same._id, putOn(withoutId(same), { ...fields, name: same.name }, { addedBy: same.addedBy }, same.listedAt));
        amended++;
      } else if (same?.status === "open") there++;
      else if (shop.items.filter(({ status }) => status === "open").length >= MAX_OPEN_ITEMS) over++;
      else {
        const item = putOn(same ? withoutId(same) : null, fields, { addedBy: by }, Date.now() + came.length / 100);
        put(same?._id, item);
        came.push({ itemId: shop.items.at(-1)!._id, version: item.version });
      }
    }
    return { came, there, amended, over };
  }
  if (name === "shopping:takeBack") {
    const gone = args.came.flatMap(({ itemId, version }) => shop.items.filter((one) => one._id === itemId && one.version === version && one.status === "open" && one.addedBy === by));
    for (const one of gone) put(one._id, takenOff(withoutId(one)));
    return { gone: gone.length, stays: args.came.length - gone.length };
  }
  if (name === "shopping:leaveOut") {
    put(args.itemId, { ...withoutId(was!), isLeftOut: args.isLeftOut || undefined });
    return { status: "applied" };
  }
  if (name === "shopping:orderAisles") {
    shop.order = moved(orderFrom(shop.order), parseMove(args));
    return { status: "applied" };
  }
  if (was?.status !== "open") throw new ConvexError("This Item is not on the Shopping List any more");
  if (was.version !== args.version) throw new ConvexError("This Item changed since. Look at it again");
  if (name === "shopping:takeOff") put(was._id, takenOff(withoutId(was)));
  else if (args.aisle && was.name === args.name && was.amount === args.amount) put(was._id, { ...withoutId(was), aisle: args.aisle });
  else put(was._id, putOn(withoutId(was), { ...parseItem(args), aisle: args.aisle }, { addedBy: was.addedBy }, was.listedAt));
  return { status: "applied" };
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
  useAction: () => async () => null,
  useConvex: () => client,
  useQuery: (query: Query) => {
    useLive();
    const answer = answerOf(getFunctionName(query));
    if (answer instanceof Error) throw answer;
    return answer;
  },
  useQueries: (queries: Record<string, { query: Query }>) => {
    useLive();
    return Object.fromEntries(Object.entries(queries).map(([key, { query }]) => [key, answerOf(getFunctionName(query))]));
  },
  useMutation: (mutation: Query) => (args: Asked) => send(mutation, args),
  usePaginatedQuery: () => ({ results: [], status: "LoadingFirstPage", loadMore: () => {} }),
  useConvexConnectionState: () => {
    useLive();
    return shop.connection;
  },
};
