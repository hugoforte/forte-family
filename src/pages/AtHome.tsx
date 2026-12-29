import { useEffect, useMemo, useRef, type FormEvent, type ReactNode } from "react";
import type { ToList } from "../../convex/lib/mealRules";
import type { Kept } from "../../convex/lib/shopping";
import { MAX_OPEN_ITEMS, type ItemFields } from "../../convex/lib/shoppingRules";
import { wordsOf } from "../../convex/lib/taskRules";
import { PageMessage } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { Icon } from "../design/Icon";
import { ShowErrorMessage } from "../design/notices";
import { withAmounts } from "../lib/itemLines";
import { choose } from "../lib/pastedLines";
import { thingsOf, withoutComma, type Source, type Thing } from "../lib/recipeLines";
import { Arrived } from "./Arrived";
import { LoadAgain } from "./LoadAgain";
import { SubmitButton } from "./openForm";
import { isAtHome, useRecipePages, wasAtHome } from "./openRecipe";
import { askedOf, itemsText, useShoppingChanges, withoutTicked, type ShoppingList } from "./shoppingChanges";

// Ingredients on their way to the Shopping List, of one Recipe (RecipeToList.tsx) or of
// the Meals of a week (PlanToList.tsx): a Member goes along the cupboards, ticks what is
// at home, and puts the rest on the list at once.
export function AtHomePage({ from, children }: { from: string; children: ReactNode }) {
  return (
    <section className="page">
      <div className="page-head">
        <h1 tabIndex={-1}>What is at home?</h1>
      </div>
      <Content key={from} from={from}>
        {children}
      </Content>
    </section>
  );
}

// `from` is the address of the page.
function Content({ from, children }: { from: string; children: ReactNode }) {
  const { news, problem, isBringing, arrived } = useShoppingChanges();
  const { forgetAtHome } = useRecipePages();
  // The next time that somebody cooks this, other things are at home.
  const isDone = useRef(false);
  useEffect(() => {
    isDone.current = arrived?.from === from;
  });
  useEffect(() => () => void (isDone.current && forgetAtHome()), []);
  // It comes below the button, where the tab bar of a phone would cover it.
  const refusal = useRef<HTMLParagraphElement>(null);
  useEffect(() => void (problem && refusal.current?.scrollIntoView?.({ block: "nearest" })), [problem]);
  return (
    <>
      <ShowErrorMessage>{children}</ShowErrorMessage>
      <NoConnection saving={isBringing && "No connection. The Ingredients go on the Shopping List as soon as there is one: keep this page open."} />
      {problem && (
        <p ref={refusal} role="alert" className="form-msg alert-msg">
          {problem}
        </p>
      )}
      <LoadAgain said={problem} />
      <PageMessage message={news} takesFocus />
      <Arrived from={from} />
    </>
  );
}

export const ONLY_AT_ACT = <p className="meta">Only a Member with Act in Food puts the Ingredients on the list.</p>;

type Line = Thing & { title: string; batch?: number };
type Props = {
  // Under which this page remembers what is at home, and its address.
  whose: string;
  from: string;
  sources: readonly Source[];
  list: ShoppingList;
  // The Meals that these are for, which are on the list from then on.
  meals?: readonly ToList[];
  // When Meals went on the list last, whoever put them there. These used up what was at
  // home, so a tick counts for as long as this is what it was then.
  batch?: number;
  // Which of them want a thing, once somebody asks.
  wantsOf?: (thing: Thing) => string;
  children: ReactNode;
};

export function AtHome({ whose, from, sources, list, meals = [], batch, wantsOf, children }: Props) {
  const { bringIn, isBringing, held } = useShoppingChanges();
  const pages = useRecipePages();
  const open = useMemo(() => withoutTicked(list.open, held), [list, held]);
  const things = useMemo(
    () =>
      thingsOf(
        sources,
        open.map(({ name }) => name),
      ).map((one): Line => ({ ...one, title: one.name, batch })),
    [sources, open, batch],
  );
  const { comes, gets, same } = useMemo(() => withAmounts(choose(things, { titles: open.map(({ name }) => name), room: Infinity }, false), open), [things, open]);
  const isHome = (line: Line) => isAtHome(pages, whose, line);
  const wanted = comes.filter((line) => !isHome(line));
  const room = Math.max(0, MAX_OPEN_ITEMS - open.length);
  const [coming, over] = [wanted.slice(0, room), wanted.slice(room)];
  const getting = gets.filter((line) => !isHome(line));
  const isNothing = coming.length + getting.length === 0;
  // With nothing left to add, the Meals are done all the same.
  const isDone = isNothing && over.length === 0 && meals.length > 0;

  const has = (lines: Line[], { number }: Line) => lines.some((line) => line.number === number);
  const itemThere = (line: Line) => open.find((item) => wordsOf(item.name) === wordsOf(line.name));
  const amountThere = (line: Line) => itemThere(line)?.amount;
  // It stays there with the amount it has, which can be less than is needed. The same
  // amount is that of this Recipe, put there before. These Meals were not there yet, so
  // for them it is one for something else.
  const isNotAdded = (line: Line) => line.amount !== undefined && (meals.length > 0 || amountThere(line) !== line.amount);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (isNothing && !isDone) return;
    const sent = [...coming, ...getting];
    const notAdded = same.filter(isNotAdded).map((line): Kept => ({ name: line.name, there: amountThere(line), amount: line.amount! }));
    const cut = sent.filter(({ isCut }) => isCut).map(({ name }) => name);
    // Where something has no room, or not all of its amount, the Meals stay here until
    // somebody presses once more.
    const isAll = over.length + cut.length === 0 && meals.length > 0;
    // They count on what is there: once they are on the list, nobody looks again.
    const onList = same.flatMap((line) => itemThere(line) ?? []).map(({ _id, version }) => ({ itemId: _id, version }));
    // Somebody else may use up what is at home while this is on its way.
    const countsOnHome = things.some((line) => !has(same, line) && isHome(line));
    bringIn(sent.map(({ name, amount }): ItemFields => ({ name, ...(amount !== undefined && { amount }) })), over.length, from, { cut, ...(isAll ? { notAdded, meals, onList, ...(countsOnHome && { listedLast: batch }) } : { asked: askedOf(open, { same, gets }) }) });
  }

  function noteOf(line: Line): string {
    if (has(same, line)) {
      const there = amountThere(line);
      if (line.amount !== undefined && !isNotAdded(line)) return "On the list already";
      return `On the list already${there === undefined ? "" : `: ${there}`}${line.amount === undefined ? "" : ". This amount is not added"}`;
    }
    if (isHome(line)) return "At home";
    const onList = has(gets, line) ? "On the list already, gets this amount" : has(over, line) ? "No room on the list" : "";
    return [wasAtHome(pages, whose, line) && "More than when you ticked it", onList, line.isCut && "Not all of it fits here: add the rest to the list yourself"].filter(Boolean).join(". ");
  }

  return (
    <form onSubmit={submit} aria-label="Put the Ingredients on the Shopping List" className="contents">
      {children}
      <ul aria-label="Ingredients" className="list">
        {things.map((line) => (
          <li key={line.number} className="item-row">
            <Row line={line} note={noteOf(line)} wants={wantsOf?.(line)} isHome={isHome(line)} mayTick={!has(same, line)} onTick={() => !isBringing && pages.tickAtHome(whose, line)} />
          </li>
        ))}
      </ul>
      {over.length > 0 && <p className="meta">The Shopping List has at most {MAX_OPEN_ITEMS} Items: {over.length} of these do not fit.</p>}
      <SubmitButton saving={isBringing} disabled={isNothing && !isDone}>
        {coming.length > 0
          ? `Put ${itemsText(coming.length)} on the list`
          : getting.length > 0
            ? `Put the ${getting.length === 1 ? "amount" : "amounts"} on the list`
            : isDone
              ? `Nothing to add: ${meals.length === 1 ? "this Meal is" : "these Meals are"} done`
              : "Nothing to put on the list"}
      </SubmitButton>
    </form>
  );
}

// As a row of the Shopping List: a tick anywhere on it says that nobody has to buy it.
function Row({ line: { number, name, amount, work }, note, wants, isHome, mayTick, onTick }: { line: Line; note: string; wants?: string; isHome: boolean; mayTick: boolean; onTick: () => void }) {
  const without = withoutComma(work);
  const details: ReactNode[] = [amount && <span dir="auto" className="amount">{amount}</span>, note, without && <>Without “<bdi>{without}</bdi>”</>].filter(Boolean);
  const isStruck = mayTick && isHome;
  const text = (
    <>
      <span dir="auto" className={`row-title ${isStruck ? "done-text" : ""}`}>
        {name}
      </span>
      {(details.length > 0 || wants) && (
        <span id={`about-${number}`} className="meta subline">
          {details.map((one, i) => (
            <span key={i}>
              {i > 0 && " · "}
              {one}
            </span>
          ))}
          {wants && (
            <span dir="auto" className="subline">
              {wants}
            </span>
          )}
        </span>
      )}
    </>
  );
  if (!mayTick) return <div className="item-text coming">{text}</div>;
  return (
    <button type="button" role="checkbox" aria-checked={isHome} aria-label={`At home: ${name}`} aria-describedby={details.length > 0 || wants ? `about-${number}` : undefined} onClick={onTick} className="tick item-tick">
      <span className="tick-mark">{isHome && <Icon name="check" />}</span>
      <span className="item-text">{text}</span>
    </button>
  );
}
