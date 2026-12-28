import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { aisleName, OTHER } from "../../convex/lib/aisles";
import type { ToList } from "../../convex/lib/mealRules";
import type { BringIn, Kept } from "../../convex/lib/shopping";
import { parseItem, takesAmount, type ItemFields } from "../../convex/lib/shoppingRules";
import { wordsOf } from "../../convex/lib/taskRules";
import type { Go } from "../lib/agentsGo";
import { userMessage } from "../lib/errors";
import { PLAN_LIST_PATH } from "../lib/mealPlan";
import type { Unsaved } from "./openForm";
import { UNDO_MS } from "./taskTicks";

// What a Member does on the Shopping List, shown at once and saved behind it: a
// shop often has no good connection. A tick shows before it is saved, and its Item
// stays where it was, with "Undo", for a few seconds: nothing moves under a thumb.
// A new Item is in the list before it is saved, and stays there with its reason
// when it could not be.
//
// The Convex client keeps a change that has no connection, and sends each once, in
// order, as soon as there is one. It keeps them in the memory of this page alone,
// as this does, above the pages: so a look at another page loses nothing, and
// whoever closes this one or signs out is asked first.

export const SHOPPING_PATH = "/food/shopping";
export const SHOPPING_PASTE_PATH = "/food/paste";

export type ShoppingList = FunctionReturnType<typeof api.shopping.list>;
export type OpenItem = ShoppingList["open"][number];
export type GotItem = ShoppingList["got"][number];
export type AnyItem = OpenItem | GotItem;

// The second tap of two in a hurry is not meant to take the first one back.
const DOUBLE_TAP_MS = 700;
// A change that takes longer than this says that it is not sent yet.
export const LATE_MS = 1_500;

// `item` is the Item as it was when it was ticked, and `stoodIn` the part of the
// page it was in. `gotBy` when it was somebody else. `isOver` once shopping is done but
// it is not saved yet. `gotAt` names the tick once it is saved, and only with it there
// is an Undo: without it somebody else got the Item first, and to take that back would
// undo what they did.
export type Held = { item: AnyItem; stoodIn: "open" | "got"; got: boolean; gotAt?: number; gotBy?: string; isRunning: boolean; isLate: boolean; at: number; isOver: boolean };
// `asks` when a Parent has to say yes. `error` once it could not be added.
export type NewItem = { key: string; name: string; amount?: string; asks: boolean; isTyped: boolean; isLate: boolean; error: string | null };
type Typed = { name: string; amount: string };
// The Items that a list put there, and the Meals that they are for, by which it can be
// taken back.
type Came = Pick<FunctionReturnType<typeof api.shopping.bringIn>, "came" | "meals">;
// Of the Ingredients of a Recipe or of Meals. `meals` are those of the Meal Plan that they
// are for, `onList` the Items there that these count on, and `listedLast` is there when they
// count on something at home (BringIn). `notAdded` has the amounts that the page saw the
// list would not take, where it does not send them, and `cut` the things whose amount an
// Item does not hold all of. `asked` is what is there already (askedOf), where these are
// for no Meals: the answer says which of its amounts the list did not take.
type About = { asked?: readonly ItemFields[]; meals?: readonly ToList[]; onList?: BringIn["onList"]; listedLast?: number; notAdded?: readonly Kept[]; cut?: readonly string[] };

type State = {
  held: ReadonlyMap<string, Held>;
  added: readonly NewItem[];
  typed: Typed;
  // Until a moment after the last word typed or Item added: the next one often follows.
  isAdding: boolean;
  // Whether "Done shopping" is on its way.
  isFinishing: boolean;
  // A pasted list that is not on the Shopping List yet.
  pasted: string;
  // The page whose list, pasted, of a Recipe or of Meals, is on its way there or back,
  // and what came of the last one.
  bringing: string | null;
  arrived: (Came & { from: string }) | null;
  // The Agent (Go in agentsGo.ts) whose Items are on their way off the list.
  taking: string | null;
  // What came of the last thing done, and what did not come of it.
  news: string | null;
  problem: string | null;
  // What the last tick did, for a screen reader.
  said: string;
};
const NOTHING: Typed = { name: "", amount: "" };
const NONE: State = { held: new Map(), added: [], typed: NOTHING, isAdding: false, isFinishing: false, pasted: "", bringing: null, arrived: null, taking: null, news: null, problem: null, said: "" };

type Ways = {
  // With hasMoved, the row came under the finger that moment, and the tap does not
  // count.
  tick: (item: AnyItem, stoodIn: "open" | "got", hasMoved?: boolean) => void;
  undo: (itemId: string) => void;
  // What somebody else just got stays in its place for a while too.
  sawGot: (item: AnyItem, gotBy: string | undefined) => void;
  type: (typed: Partial<Typed>) => void;
  // What is typed, or `given`, which leaves what is typed as it is. Whether it was
  // taken.
  add: (on: { asks: boolean; open: readonly OpenItem[] }, given?: ItemFields) => boolean;
  retry: (key: string) => void;
  discard: (key: string) => void;
  finish: (itemIds: string[]) => void;
  paste: (text: string) => void;
  // `over` is for how many lines the page saw no room, and `from` is its address.
  bringIn: (items: ItemFields[], over: number, from: string, about?: About) => void;
  takeBack: () => void;
  // Off the list with what an Agent put there in one go. `whose` is for what is said of it.
  takeOff: (go: Go<OpenItem>, whose: string) => void;
  say: (said: { news: string } | { problem: string } | null) => void;
};
// `isSending` while a change waits to be saved, which what is only typed does not.
type Changes = State & Ways & Unsaved & { hasNew: boolean; hasTicks: boolean; hasPasted: boolean; isBringing: boolean; isSending: boolean };

const Context = createContext<Changes | null>(null);

export function useShoppingChanges(): Changes {
  const changes = useContext(Context);
  if (!changes) throw new Error("Changes of the Shopping List need their provider above them");
  return changes;
}
export const useUnsavedShopping = (): Pick<Changes, "unsaved" | "close" | "hasNew" | "hasTicks" | "hasPasted" | "bringing" | "taking"> | null => useContext(Context);

// Whether the keyboard is on the row of an Item, which must not go from under it.
const isInUse = (itemId: string) => {
  const at = document.activeElement;
  return at instanceof HTMLElement && at.closest<HTMLElement>("[data-item]")?.dataset.item === itemId && at.matches(":focus-visible");
};

const isOnAlready = (name: string, amount: string | undefined, isAdded = false) => `“${name}” is on the list already.${amount === undefined ? "" : ` The amount “${amount}” was ${isAdded ? "" : "not "}added to it.`}`;

export const itemsText = (count: number) => (count === 1 ? "1 Item" : `${count} Items`);
const isPasted = (from: string) => from === SHOPPING_PASTE_PATH;
// The same amount is that of this Recipe, and for Meals it is one for something else, as
// on their page (AtHome.tsx).
const keptText = (all: readonly Kept[], isForMeals: boolean) =>
  all
    .filter(({ there, amount }) => isForMeals || there !== amount)
    .map(({ name, there = "no amount", amount }) => `${name} (${there} there, ${amount} here)`)
    .join(", ");
const arrivedText = ({ came, there, amended, over, kept, meals }: FunctionReturnType<typeof api.shopping.bringIn>, from: string, { notAdded = [], cut = [] }: About) => {
  // What the page saw, and what came there while this was on its way.
  const stays = isPasted(from) ? "" : keptText([...notAdded, ...kept], from === PLAN_LIST_PATH);
  return [
    ...(meals.length > 0 ? [`${meals.length === 1 ? "That Meal is" : `These ${meals.length} Meals are`} done.`] : []),
    came.length === 0 ? "No Item came on the list." : `${itemsText(came.length)} came on the list.`,
    ...(amended > 0 ? [`${amended} that ${amended === 1 ? "was there got its amount" : "were there got their amounts"}.`] : []),
    ...(there > 0 ? [`${there} ${there === 1 ? "was" : "were"} there already.`] : []),
    // Whoever shops sees only what the list has, so this is the last time that it is said.
    // Why not is one of two: it has an amount, or this Member may not give it one.
    ...(stays !== "" ? [`Not added to what the list has already: ${stays}. Change it there if that is too little.`] : []),
    ...(cut.length > 0 ? [`Not all of the amount fits for ${cut.join(", ")}: add the rest there yourself${from === PLAN_LIST_PATH ? ", then press once more. The Meals stay here until then" : ""}.`] : []),
    ...(over > 0 ? [`For ${over} there was no room.${isPasted(from) ? " Your list is still here." : from === PLAN_LIST_PATH && cut.length === 0 ? " The Meals stay here until all of it is on the list." : ""}`] : []),
  ].join(" ");
};
// Of the Meals of a press that is taken back, those that somebody put on the list since.
function mealsStayText(stay: number, all: number): string {
  if (stay === 0) return "";
  const which = stay < all ? `${stay} of these Meals ${stay === 1 ? "stays" : "stay"}` : all === 1 ? "That Meal stays" : "These Meals stay";
  return `${which} on the list: somebody put ${stay === 1 ? "it" : "them"} there again since.`;
}

// Of the Items that somebody takes back, those that are not theirs alone any more.
const itemsStayText = (stay: number) => (stay === 0 ? "" : ` Somebody got, changed or took off the other ${stay} since, or asked for ${stay === 1 ? "it" : "them"} too.`);

// What is to buy as this page has it: without what was ticked here, which the list
// has until that is saved.
export const withoutTicked = (open: readonly OpenItem[], held: State["held"]) =>
  open.filter(({ _id, version }) => {
    const change = held.get(_id);
    return !(change?.got && change.item.version === version);
  });

// What is on the list already of what somebody brings to it, but for what gets its amount.
// It is sent all the same, as from the field to add with: whoever put it there could take
// it back from under them, or somebody has got it by now, and then it comes on the list
// anew. So it goes with the amount that they bring, the first where they bring two.
export function askedOf(open: readonly OpenItem[], { same, gets }: { same: readonly ItemFields[]; gets: readonly ItemFields[] }): ItemFields[] {
  const given = new Set(gets.map(({ name }) => wordsOf(name)));
  const asked = new Map<string, ItemFields>();
  for (const { name, amount } of same) {
    const words = wordsOf(name);
    if (!given.has(words) && asked.get(words)?.amount === undefined) asked.set(words, { name, amount });
  }
  return open.flatMap(({ name }) => {
    const line = asked.get(wordsOf(name));
    return line ? [{ name, ...(line.amount !== undefined && { amount: line.amount }) }] : [];
  });
}

export function ShoppingChangesProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(NONE);
  // The state as it is this moment, also for a tap before the next render.
  const now = useRef(NONE);
  const mutations = { tick: useMutation(api.shopping.tick), add: useMutation(api.shopping.add), done: useMutation(api.shopping.done), bringIn: useMutation(api.shopping.bringIn), takeBack: useMutation(api.shopping.takeBack) };
  const send = useRef(mutations);
  send.current = mutations;

  const ways = useMemo((): Ways & Pick<Unsaved, "close"> => {
    const put = (change: Partial<State>) => {
      now.current = { ...now.current, ...change };
      setState(now.current);
    };

    // --- Ticks. ---

    const hold = (itemId: string, held: Held | null) => {
      const next = new Map(now.current.held);
      if (held) next.set(itemId, held);
      else next.delete(itemId);
      put({ held: next });
    };
    // Nothing leaves while anyone goes on ticking. The last tap, or the last tick that
    // was saved: its time for Undo begins when there is one, however slow the line is.
    let lastTick = 0;
    // The one of this change, unless a later tap on the same Item took its place.
    const still = (itemId: string, { at }: { at: number }) => {
      const held = now.current.held.get(itemId);
      return held?.at === at ? held : undefined;
    };
    // Two changes of one Item never have the same time, which tells them apart.
    const timeAfter = (was: { at: number } | undefined) => Math.max(Date.now(), (was?.at ?? 0) + 1);

    // What is not saved yet stays, and comes here again once it is.
    function lapse(itemId: string, change: Held) {
      const held = still(itemId, change);
      if (!held) return;
      const rest = lastTick + (change.got ? UNDO_MS : DOUBLE_TAP_MS) - Date.now();
      if (rest > 0) setTimeout(() => lapse(itemId, change), rest);
      else if (isInUse(itemId)) setTimeout(() => lapse(itemId, change), 1000);
      else if (!held.isRunning) hold(itemId, null);
    }
    // One that is to buy again stays for a moment too: the row that took its place
    // would get the second tap.
    const holdFor = (change: Held) => {
      lastTick = Date.now();
      hold(change.item._id, change);
      setTimeout(() => lapse(change.item._id, change), change.got ? UNDO_MS : DOUBLE_TAP_MS);
    };

    // `takesBack` names the tick that an Undo is for.
    async function set(change: Held, takesBack?: number) {
      const { _id: itemId, name, version } = change.item;
      holdFor(change);
      put({ news: null, problem: null, said: `${name}: ${change.got ? "Got" : "to buy again"}.` });
      setTimeout(() => {
        const held = still(itemId, change);
        if (held?.isRunning) hold(itemId, { ...held, isLate: true });
      }, LATE_MS);
      try {
        const { status, gotAt } = await send.current.tick({ itemId, version, got: change.got, ...(takesBack !== undefined && { gotAt: takesBack }) });
        // What came of a change whose place a later one took is no news.
        const held = still(itemId, change);
        if (!held) return;
        if (status === "applied") {
          hold(itemId, held.isOver ? null : { ...held, isRunning: false, isLate: false, gotAt });
          if (gotAt !== undefined) lastTick = Date.now();
          return lapse(itemId, change);
        }
        hold(itemId, null);
        if (status === "changed" && !change.got) put({ said: "", problem: `“${name}” stays Got: somebody else got it since.` });
        else if (status === "changed") put({ said: "", problem: `“${name}” is still to buy: somebody changed it or put it on the list again since. Look at it, then tick it.` });
        else put({ said: "", problem: `“${name}” is not on the list any more: somebody took it off${change.got ? "" : " or put it on again since"}.` });
      } catch (err) {
        if (!still(itemId, change)) return;
        hold(itemId, null);
        put({ said: "", problem: `“${name}” is not saved as ${change.got ? "Got" : "to buy"}. ${userMessage(err)}` });
      }
    }

    // --- New Items. ---

    let keys = 0;
    const patch = (key: string, change: Partial<NewItem>) => put({ added: now.current.added.map((one) => (one.key === key ? { ...one, ...change } : one)) });
    const drop = (key: string) => put({ added: now.current.added.filter((one) => one.key !== key) });
    let lull: ReturnType<typeof setTimeout> | undefined;
    const goOnAdding = () => {
      clearTimeout(lull);
      lull = setTimeout(() => put({ isAdding: false }), UNDO_MS);
      return { isAdding: true };
    };

    async function run({ key, name, amount }: NewItem) {
      setTimeout(() => patch(key, { isLate: true }), LATE_MS);
      try {
        const { status, aisle } = await send.current.add({ name, amount });
        drop(key);
        const isOnIt = `“${name}” is on the list${aisle && aisle !== OTHER ? `, under ${aisleName(aisle)}` : ""}.`;
        put({ ...goOnAdding(), news: status === "proposed" ? `“${name}” waits for a Parent's yes, as a Proposal.` : status !== "applied" ? isOnAlready(name, amount, status === "amended") : isOnIt });
      } catch (err) {
        // Convex says in the log which function failed, and nothing here names an Item.
        if (!(err instanceof ConvexError)) console.error("An Item could not be added");
        patch(key, { error: userMessage(err) });
        put({ news: null, problem: `“${name}” was not added. ${userMessage(err)}` });
      }
    }

    return {
      tick: (item, stoodIn, hasMoved = false) => {
        const was = now.current.held.get(item._id);
        if (was && Date.now() - was.at < DOUBLE_TAP_MS) return;
        if (hasMoved) {
          put({ said: "", news: null, problem: "The list changed just as you tapped, so that tap did not count. Look at it, then tap again." });
          return;
        }
        void set({ item, stoodIn, got: !(was ? was.got : stoodIn === "got"), isRunning: true, isLate: false, at: timeAfter(was), isOver: false });
      },
      undo: (itemId) => {
        const was = now.current.held.get(itemId);
        if (was?.gotAt !== undefined) void set({ item: was.item, stoodIn: was.stoodIn, got: false, isRunning: true, isLate: false, at: timeAfter(was), isOver: false }, was.gotAt);
      },
      sawGot: (item, gotBy) => {
        if (!now.current.held.has(item._id)) holdFor({ item, stoodIn: "open", got: true, gotBy, isRunning: false, isLate: false, at: Date.now(), isOver: false });
      },
      type: (typed) => put({ ...goOnAdding(), typed: { ...now.current.typed, ...typed } }),
      add: ({ asks, open }, given) => {
        const { typed, added } = now.current;
        if (!given && typed.name.trim() === "") return false;
        let fields;
        try {
          fields = parseItem(given ?? typed);
        } catch (err) {
          put({ news: null, problem: userMessage(err) });
          return false;
        }
        const { name, amount } = fields;
        const isSame = (one: { name: string }) => wordsOf(one.name) === wordsOf(name);
        const isOnItsWay = added.some((one) => isSame(one) && one.error === null);
        const there = withoutTicked(open, now.current.held).find(isSame);
        // Whether it gets the amount is said once it did.
        const isTaken = !isOnItsWay && there?.mayChange && takesAmount(there, fields);
        // It is sent all the same when the list on this page has it: somebody may
        // have got it by now, and this page does not know yet.
        put({ ...(!given && { typed: NOTHING }), problem: null, news: isOnItsWay || there ? isOnAlready(name, isTaken ? undefined : amount) : null });
        if (isOnItsWay) return true;
        const one: NewItem = { key: `new-${++keys}`, name, amount, asks, isTyped: !given, isLate: false, error: null };
        put({ added: [...added.filter((other) => !isSame(other)), one] });
        void run(one);
        return true;
      },
      retry: (key) => {
        const one = now.current.added.find((other) => other.key === key && other.error !== null);
        if (!one) return;
        patch(key, { error: null, isLate: false });
        put({ news: null, problem: null });
        void run(one);
      },
      discard: (key) => {
        drop(key);
        put({ news: null, problem: null });
      },
      finish: (itemIds) => {
        if (now.current.isFinishing) return;
        // What is ticked leaves its place at once.
        const held = new Map([...now.current.held].flatMap(([id, one]) => (!one.got ? [[id, one] as const] : one.isRunning ? [[id, { ...one, isOver: true }] as const] : [])));
        put({ isFinishing: true, held, news: null, problem: null, said: "" });
        send.current.done({ itemIds }).then(
          ({ left }) => put({ isFinishing: false, news: `${itemsText(left)} left the list.` }),
          (err: unknown) => put({ isFinishing: false, problem: `What is Got did not leave the list. ${userMessage(err)}` }),
        );
      },
      paste: (pasted) => put({ pasted }),
      bringIn: (items, over, from, about = {}) => {
        if (now.current.bringing !== null) return;
        put({ bringing: from, arrived: null, news: null, problem: null });
        // Sent twice it would put nothing there twice: the server knows an Item by its
        // words, and takes all of the list at once.
        const { asked = [], meals, onList, listedLast } = about;
        send.current.bringIn({ items: [...items, ...asked], ...(meals && { meals: [...meals] }), ...(onList && { onList }), ...(listedLast !== undefined && { listedLast }) }).then(
          (answer) => put({ bringing: null, arrived: { came: answer.came, meals: answer.meals, from }, news: arrivedText({ ...answer, over: over + answer.over }, from, about), ...(isPasted(from) && over + answer.over === 0 && { pasted: "" }) }),
          (err: unknown) => put({ bringing: null, problem: `${isPasted(from) ? "Your list is" : "The Ingredients are"} not on the Shopping List. ${userMessage(err)}` }),
        );
      },
      takeBack: () => {
        const { arrived, bringing } = now.current;
        if (!arrived || bringing !== null) return;
        const { came, meals, from } = arrived;
        // Without one, these are Meals of which not everything came on the list.
        const whose = isPasted(from) ? "your list" : from !== PLAN_LIST_PATH ? "the Recipe" : meals.length === 1 ? "that Meal" : "these Meals";
        put({ bringing: from, news: null, problem: null });
        send.current.takeBack({ came, ...(meals.length > 0 && { meals }) }).then(
          ({ gone, stays, mealsStay }) => {
            const items = `${itemsText(gone)} of ${whose} ${gone === 1 ? "is" : "are"} off the Shopping List again.${itemsStayText(stays)}`;
            const isNothing = came.length === 0 && mealsStay > 0 && mealsStay === meals.length;
            const news = [came.length > 0 ? items : isNothing ? "" : "Taken back.", mealsStayText(mealsStay, meals.length)].filter(Boolean).join(" ");
            put({ bringing: null, arrived: null, news });
          },
          (err: unknown) => put({ bringing: null, problem: `${isPasted(from) ? "Your list is" : "The Ingredients are"} not taken back. ${userMessage(err)}` }),
        );
      },
      takeOff: ({ key, items }, whose) => {
        if (now.current.taking !== null) return;
        put({ taking: key, news: null, problem: null });
        send.current.takeBack({ came: items.map(({ _id, version, listedAt }) => ({ itemId: _id, version, listedAt })) }).then(
          ({ gone, stays }) => put({ taking: null, news: `${itemsText(gone)} of ${whose} left the list.${itemsStayText(stays)}` }),
          (err: unknown) => put({ taking: null, problem: `The Items of ${whose} are still on the list. ${userMessage(err)}` }),
        );
      },
      say: (said) => put({ news: null, problem: null, ...said }),
      close: () => put(NONE),
    };
  }, []);

  const value = useMemo((): Changes => {
    const hasTicks = state.isFinishing || [...state.held.values()].some(({ isRunning }) => isRunning);
    const hasNew = state.added.length > 0 || state.typed.name.trim() !== "";
    const isBringing = state.bringing !== null;
    const hasPasted = state.pasted.trim() !== "";
    const isTaking = state.taking !== null;
    const isSending = hasTicks || isBringing || isTaking || state.added.some(({ error }) => error === null);
    return { ...state, ...ways, hasTicks, hasNew, hasPasted, isBringing, isSending, unsaved: hasTicks || hasNew || hasPasted || isBringing || isTaking };
  }, [state, ways]);
  const { unsaved } = value;
  useEffect(() => {
    if (!unsaved) return;
    // Closing the tab or loading it anew: the browser asks in its own words.
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [unsaved]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
