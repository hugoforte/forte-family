import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { matchPath, useLocation } from "react-router-dom";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Decision } from "../../convex/lib/accessRules";
import type { Eating, Food, MealPlace } from "../../convex/lib/mealRules";
import { dayOf } from "../../convex/lib/repeat";
import { userMessage } from "../lib/errors";
import { foodOf, PLAN_PATH, type OnItsWay, type ShownMeal, type Wishes } from "../lib/mealPlan";
import { deviceTimeZone } from "../lib/time";
import { fullDayName } from "../lib/week";
import { MEETING_NOW_PATH, ROOMS } from "./meetingRoom";
import type { Unsaved } from "./openForm";
import { LATE_MS } from "./shoppingChanges";

// What a Member does on the Meal Plan, shown at once and saved behind it: whoever plans
// seven dinners waits for none of them. The last change can be taken back, and one that
// did not come off says so on whichever page of the plan is open by then.
//
// It is kept above the pages, as the changes of the Shopping List are, and in the memory
// of this page alone.

type Change = OnItsWay | { kind: "other" };
type Running = { key: number; isLate: boolean; change: Change };
// `place` is the day that is empty again once this is taken back, and `change` shows that
// at once.
type Undo = { place?: MealPlace; change?: OnItsWay; run: () => Promise<unknown> };
type News = { key: number; text: string; undo: Undo | null };
export type Failure = { key: number; text: string };

type State = {
  running: readonly Running[];
  news: News | null;
  failures: readonly Failure[];
  // What is written and not sent, by the address of the page it is on.
  typed: Readonly<Record<string, string>>;
};
const NONE: State = { running: [], news: null, failures: [], typed: {} };

export type NamedFood = { food: Food; name: string };
type SavedMeal = ShownMeal & { _id: NonNullable<ShownMeal["_id"]> };
// With a change on its way it is not: the version that comes next is not known yet, so
// nothing can be done with it until the answer is there.
export const isSaved = (meal: ShownMeal): meal is SavedMeal => meal._id !== undefined && meal.isLate === undefined;

// `may` is "propose" where a Parent has to say yes first.
type Ways = {
  plan: (place: MealPlace, dish: NamedFood, may: Decision) => void;
  changeFood: (meal: SavedMeal, dish: NamedFood, may: Decision) => void;
  changeWho: (meal: SavedMeal, who: Eating, eaters: ShownMeal["eaters"], may: Decision) => void;
  move: (meal: SavedMeal, to: MealPlace, other: SavedMeal | undefined, may: Decision) => void;
  takeOff: (meal: SavedMeal, may: Decision) => void;
  wish: (dish: NamedFood) => void;
  // `isOwn` one can be wished for again.
  takeBackWish: (wish: Wishes[number], isOwn: boolean) => void;
  undo: () => void;
  type: (at: string, text: string) => void;
  // A Meeting goes on to the next thing. What did not come off stays until somebody read it.
  goOn: () => void;
  tidy: () => void;
};
type Changes = State & Ways & Unsaved & { onItsWay: (OnItsWay & { isLate: boolean })[]; writtenAt: string[] };

const Context = createContext<Changes | null>(null);
export function usePlanChanges(): Changes {
  const changes = useContext(Context);
  if (!changes) throw new Error("Changes of the Meal Plan need their provider above them");
  return changes;
}
export const useUnsavedPlan = (): Pick<Changes, "unsaved" | "close" | "running" | "writtenAt"> | null => useContext(Context);

const placeOf = ({ day, slot }: ShownMeal): MealPlace => ({ day, slot: slot as MealPlace["slot"] });
const seen = ({ _id, version }: SavedMeal) => ({ mealId: _id as string, version });
const asSeen = ({ mealId, version }: ReturnType<typeof seen>) => ({ _id: mealId as SavedMeal["_id"], version });
const shownFood = ({ food, name }: NamedFood) => ({ kind: food.kind, name, recipeId: food.kind === "recipe" ? (food.recipeId as ShownMeal["recipeId"]) : undefined });
const whoOf = ({ eaters, servings }: ShownMeal): Eating => ({ ...(eaters.length > 0 && { eaters: eaters.map(({ _id }) => _id as string) }), ...(servings !== undefined && { servings }) });
const atText = ({ day, slot }: MealPlace) => `${slot} on ${fullDayName(day)}`;
const capital = (text: string) => text.replace(/^./, (c) => c.toUpperCase());
const ASKED = "waits for a Parent's yes, as a Proposal.";
// The pages of the Family Meeting that have the Meals of the next days.
export const AT_A_MEETING = [ROOMS.family.home.pathname, MEETING_NOW_PATH];
// Nothing takes that off the list by itself: another Meal can need it too. Whether it is
// there still, bought by now, or was at home all the time, this does not know.
const listText = ({ isListed }: ShownMeal) => (isListed ? " This changes nothing on the Shopping List: look whether that still fits." : "");

export function PlanChangesProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(NONE);
  // The state as it is this moment, also for a press before the next render.
  const now = useRef(NONE);
  const mutations = {
    plan: useMutation(api.meals.plan),
    change: useMutation(api.meals.change),
    move: useMutation(api.meals.move),
    takeOff: useMutation(api.meals.takeOff),
    wish: useMutation(api.meals.wish),
    takeBackWish: useMutation(api.meals.takeBackWish),
  };
  const send = useRef(mutations);
  send.current = mutations;

  const ways = useMemo((): Ways & Pick<Unsaved, "close"> => {
    const put = (change: Partial<State>) => {
      now.current = { ...now.current, ...change };
      setState(now.current);
    };
    let keys = 0;

    // `text` is what the page says at once, unless a Parent has to say yes, and `lost`
    // what it says when that did not come off. `done` has what the answer adds, and an
    // Undo is for the versions in it: without one nothing changed, and to take that back
    // could undo what somebody else did since.
    type Run<A> = { change: Change; text: string | null; lost: string; call: () => Promise<A>; done: (answer: A) => { text?: string; undo?: Undo }; onLost?: () => void };
    async function run<A>({ change, text, lost, call, done, onLost }: Run<A>) {
      const key = ++keys;
      put({ running: [...now.current.running, { key, isLate: false, change }], news: text === null ? null : { key, text, undo: null } });
      setTimeout(() => put({ running: now.current.running.map((one) => (one.key === key ? { ...one, isLate: true } : one)) }), LATE_MS);
      const isOver = () => ({ running: now.current.running.filter((one) => one.key !== key) });
      try {
        const answer = await call();
        const { text: said = text, undo = null } = done(answer);
        // Not over the news of a later change.
        const isLast = now.current.news === null || now.current.news.key <= key;
        put({ ...isOver(), ...(isLast && said !== null && { news: { key, text: said, undo } }) });
      } catch (err) {
        // Convex says in the log which function failed, and nothing here names a Meal.
        if (!(err instanceof ConvexError)) console.error("A change of the Meal Plan was not saved");
        put({ ...isOver(), failures: [...now.current.failures, { key, text: `${lost} ${userMessage(err)}` }], ...(now.current.news?.key === key && { news: null }) });
        onLost?.();
      }
    }
    const type = (at: string, text: string) => {
      const { [at]: _, ...rest } = now.current.typed;
      put({ typed: text === "" ? rest : { ...rest, [at]: text } });
    };

    // A day that is over cannot be planned again, so what was there does not come back.
    const isAhead = ({ day }: MealPlace) => day >= dayOf(Date.now(), deviceTimeZone());

    return {
      plan: (place, dish, may) => {
        const asks = may === "propose";
        const { food, name } = dish;
        void run({
          change: asks ? { kind: "other" } : { kind: "plan", meal: { ...place, version: 0, ...shownFood(dish), eaters: [], servings: undefined } },
          text: asks ? null : `${capital(atText(place))}: ${name}.`,
          lost: `“${name}” is not planned for ${atText(place)}.`,
          call: () => send.current.plan({ ...place, food }),
          done: ({ status, meal }) => (status === "proposed" ? { text: `“${name}” for ${atText(place)} ${ASKED}` } : { undo: meal && { place, change: { kind: "takeOff", seen: asSeen(meal) }, run: () => send.current.takeOff(meal) } }),
        });
      },
      changeFood: (meal, dish, may) => {
        const asks = may === "propose";
        const { food, name } = dish;
        const was = { kind: meal.kind, name: meal.name, recipeId: meal.recipeId, isListed: meal.isListed };
        void run({
          change: asks ? { kind: "other" } : { kind: "change", seen: meal, to: { ...shownFood(dish), isListed: false } },
          text: asks ? null : `${capital(atText(placeOf(meal)))}: ${name}, and not ${meal.name}.${listText(meal)}`,
          lost: `${capital(atText(placeOf(meal)))} is still ${meal.name}.`,
          call: () => send.current.change({ ...seen(meal), food }),
          done: ({ status, meal: saved }) => {
            if (status === "proposed") return { text: `“${name}” for ${atText(placeOf(meal))} ${ASKED}` };
            if (!saved) return { text: `${capital(atText(placeOf(meal)))} is ${meal.name} already.` };
            return { undo: { change: { kind: "change", seen: asSeen(saved), to: was }, run: () => send.current.change({ ...saved, food: foodOf(meal) }) } };
          },
        });
      },
      changeWho: (meal, who, eaters, may) => {
        const asks = may === "propose";
        const was = { eaters: meal.eaters, servings: meal.servings };
        void run({
          change: asks ? { kind: "other" } : { kind: "change", seen: meal, to: { eaters, servings: who.servings } },
          text: asks ? null : `Who eats ${meal.name} is saved.${listText(meal)}`,
          lost: `Who eats ${meal.name} is not saved.`,
          call: () => send.current.change({ ...seen(meal), who }),
          done: ({ status, meal: saved }) => {
            if (status === "proposed") return { text: `Who eats ${meal.name} ${ASKED}` };
            if (!saved) return { text: `Who eats ${meal.name} is as it was.` };
            return { undo: { change: { kind: "change", seen: asSeen(saved), to: was }, run: () => send.current.change({ ...saved, who: whoOf(meal) }) } };
          },
        });
      },
      move: (meal, to, other, may) => {
        const asks = may === "propose";
        const from = placeOf(meal);
        void run({
          change: asks ? { kind: "other" } : { kind: "move", seen: meal, to, from, other },
          text: asks ? null : `${meal.name} moved to ${fullDayName(to.day)}${other ? `, and ${other.name} to ${fullDayName(from.day)}` : ""}.`,
          lost: `${meal.name} is still on ${fullDayName(from.day)}.`,
          call: () => send.current.move({ ...seen(meal), ...to, ...(other && { other: seen(other) }) }),
          done: ({ status, meal: saved, other: swapped }) => {
            if (status === "proposed") return { text: `The move of ${meal.name} to ${fullDayName(to.day)} ${ASKED}` };
            if (!saved || !isAhead(from)) return {};
            const change: OnItsWay = { kind: "move", seen: asSeen(saved), to: from, from: to, other: swapped && asSeen(swapped) };
            return { undo: { change, run: () => send.current.move({ ...saved, ...from, ...(swapped && { other: swapped }) }) } };
          },
        });
      },
      takeOff: (meal, may) => {
        const asks = may === "propose";
        const place = placeOf(meal);
        void run({
          change: asks ? { kind: "other" } : { kind: "takeOff", seen: meal },
          text: asks ? null : `${meal.name} is off the plan: ${atText(place)}.${listText(meal)}`,
          lost: `${meal.name} is still on the plan: ${atText(place)}.`,
          call: () => send.current.takeOff(seen(meal)),
          done: ({ status }) => {
            if (status === "proposed") return { text: `To take ${meal.name} off the plan ${ASKED}` };
            if (!isAhead(place)) return {};
            const again: ShownMeal = { ...meal, _id: undefined, version: 0 };
            return { undo: { change: { kind: "plan", meal: again }, run: () => send.current.plan({ ...place, food: foodOf(meal), who: whoOf(meal), was: meal._id }) } };
          },
        });
      },
      wish: ({ food, name }) =>
        void run({
          change: { kind: "other" },
          text: null,
          lost: `Your Wish for “${name}” is not saved.`,
          // The words are in the field again, unless the next ones are there by now.
          onLost: () => {
            if (food.kind === "words" && now.current.typed[PLAN_PATH] === undefined) type(PLAN_PATH, name);
          },
          call: () => send.current.wish(food),
          done: ({ status }) => ({ text: status === "proposed" ? `Your Wish for “${name}” ${ASKED}` : status === "already" ? `“${name}” is among your Wishes already.` : `“${name}” is among the Wishes now.` }),
        }),
      takeBackWish: ({ _id, name, kind, recipeId }, isOwn) =>
        void run({
          change: { kind: "other" },
          text: null,
          lost: `The Wish for “${name}” is still there.`,
          call: () => send.current.takeBackWish({ wishId: _id }),
          done: () => ({ text: `The Wish for “${name}” is gone.`, ...(isOwn && { undo: { run: () => send.current.wish(foodOf({ kind, name, recipeId })) } }) }),
        }),
      undo: () => {
        const { news } = now.current;
        if (!news?.undo) return;
        const { run: back, change = { kind: "other" } } = news.undo;
        void run({ change, text: "Taking it back…", lost: "That is not taken back.", call: back, done: () => ({ text: "Taken back." }) });
      },
      type,
      goOn: () => put({ news: null }),
      tidy: () => put({ news: null, failures: [] }),
      close: () => put(NONE),
    };
  }, []);

  // Whoever leaves the pages that say what came of a change has read it. So has whoever
  // leaves the plan for a day of it: each change of a day is told on the plan, or on the
  // page of the Meeting that the day was opened from. What comes later waits for them on
  // the next one.
  const { pathname } = useLocation();
  const wasAt = useRef(pathname);
  useEffect(() => {
    const from = wasAt.current;
    wasAt.current = pathname;
    if (from === pathname) return;
    const isTold = from === PLAN_PATH || AT_A_MEETING.includes(from);
    const isLeft = (from.startsWith(PLAN_PATH) || matchPath("/food/recipe/:id", from)) && !pathname.startsWith(PLAN_PATH) && !AT_A_MEETING.includes(pathname);
    if (isTold || isLeft) ways.tidy();
  }, [pathname, ways]);

  const value = useMemo((): Changes => {
    const writtenAt = Object.entries(state.typed).flatMap(([at, text]) => (text.trim() === "" ? [] : [at]));
    const onItsWay = state.running.flatMap(({ change, isLate }) => (change.kind === "other" ? [] : [{ ...change, isLate }]));
    return { ...state, ...ways, writtenAt, onItsWay, unsaved: state.running.length > 0 || writtenAt.length > 0 };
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
