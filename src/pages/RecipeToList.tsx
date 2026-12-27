import { useEffect, useMemo, useRef, type FormEvent, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { MAX_OPEN_ITEMS, type ItemFields } from "../../convex/lib/shoppingRules";
import { wordsOf } from "../../convex/lib/taskRules";
import { PageMessage } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { Icon } from "../design/Icon";
import { ShowErrorMessage } from "../design/notices";
import { withAmounts } from "../lib/itemLines";
import { choose } from "../lib/pastedLines";
import { thingsToBuy, withoutComma, type ToBuy } from "../lib/recipeLines";
import { Arrived } from "./Arrived";
import { SubmitButton } from "./openForm";
import { isAtHome, pathToList, useRecipePages, type Recipe } from "./openRecipe";
import { itemsText, useShoppingChanges, withoutTicked, type ShoppingList } from "./shoppingChanges";

// The Ingredients of a Recipe on their way to the Shopping List: a Member goes along
// the cupboards, ticks what is at home, and puts the rest on the list at once.
export function RecipeToList() {
  const { id = "" } = useParams();
  return (
    <section className="page">
      <div className="page-head">
        <h1 tabIndex={-1}>What is at home?</h1>
      </div>
      <Content key={id} id={id} />
    </section>
  );
}

function Content({ id }: { id: string }) {
  const { news, problem, isBringing, arrived } = useShoppingChanges();
  const { forgetAtHome } = useRecipePages();
  const from = pathToList(id);
  // The next time that somebody cooks this, other things are at home.
  const isDone = useRef(false);
  useEffect(() => {
    isDone.current = arrived?.from === from;
  });
  useEffect(() => () => void (isDone.current && forgetAtHome()), []);
  return (
    <>
      <ShowErrorMessage>
        <Things id={id} />
      </ShowErrorMessage>
      <NoConnection saving={isBringing && "No connection. The Ingredients go on the Shopping List as soon as there is one: keep this page open."} />
      {problem && <p role="alert" className="form-msg alert-msg">{problem}</p>}
      <PageMessage message={news} takesFocus />
      <Arrived from={from} />
    </>
  );
}

function Things({ id }: { id: string }) {
  const recipe = useQuery(api.recipes.recipe, { recipeId: id });
  const list = useQuery(api.shopping.list, {});
  if (!recipe || !list) return <p role="status" className="meta">Loading…</p>;
  if (!recipe.mayList) return <p className="meta">Only a Member with Act in Food puts the Ingredients on the list.</p>;
  return <Choice recipe={recipe} list={list} />;
}

type Line = ToBuy & { number: number; title: string };

function Choice({ recipe: { _id, name, ingredients }, list }: { recipe: Recipe; list: ShoppingList }) {
  const { bringIn, isBringing, held } = useShoppingChanges();
  const pages = useRecipePages();
  const open = useMemo(() => withoutTicked(list.open, held), [list, held]);
  const things = useMemo(
    () =>
      thingsToBuy(
        ingredients,
        open.map(({ name }) => name),
      ).map((one): Line => ({ ...one, title: one.name })),
    [ingredients, open],
  );
  const { comes, gets, same } = useMemo(() => withAmounts(choose(things, { titles: open.map(({ name }) => name), room: Infinity }, false), open), [things, open]);
  const isHome = (line: Line) => isAtHome(pages, _id, line.name);
  const wanted = comes.filter((line) => !isHome(line));
  const room = Math.max(0, MAX_OPEN_ITEMS - open.length);
  const [coming, over] = [wanted.slice(0, room), wanted.slice(room)];
  const getting = gets.filter((line) => !isHome(line));
  const isNothing = coming.length + getting.length === 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (isNothing) return;
    bringIn([...coming, ...getting].map(({ name, amount }): ItemFields => ({ name, ...(amount !== undefined && { amount }) })), over.length, pathToList(_id));
  }

  const has = (lines: Line[], { number }: Line) => lines.some((line) => line.number === number);
  const amountThere = (line: Line) => open.find((item) => wordsOf(item.name) === wordsOf(line.name))?.amount;
  function noteOf(line: Line): string {
    if (has(same, line)) {
      const there = amountThere(line);
      if (there === line.amount) return "On the list already";
      // It stays there with the amount it has, which can be less than this Recipe needs.
      return `On the list already${there === undefined ? "" : `: ${there}`}${line.amount === undefined ? "" : ". This amount is not added"}`;
    }
    if (isHome(line)) return "At home";
    if (has(gets, line)) return "On the list already, gets this amount";
    return has(over, line) ? "No room on the list" : "";
  }

  if (things.length === 0) return <p className="meta">This Recipe has no Ingredients yet.</p>;
  return (
    <form onSubmit={submit} aria-label="Put the Ingredients on the Shopping List" className="contents">
      <p className="meta">
        Tick what is at home. The rest of “<bdi>{name}</bdi>” goes on the Shopping List.
      </p>
      <ul aria-label="Ingredients" className="list">
        {things.map((line) => (
          <li key={line.number} className="item-row">
            <Row line={line} note={noteOf(line)} isHome={isHome(line)} mayTick={!has(same, line)} onTick={() => !isBringing && pages.tickAtHome(_id, line.name)} />
          </li>
        ))}
      </ul>
      {over.length > 0 && <p className="meta">The Shopping List has at most {MAX_OPEN_ITEMS} Items: {over.length} of these do not fit.</p>}
      <SubmitButton saving={isBringing} disabled={isNothing}>
        {coming.length > 0 ? `Put ${itemsText(coming.length)} on the list` : getting.length > 0 ? `Put the ${getting.length === 1 ? "amount" : "amounts"} on the list` : "Nothing to put on the list"}
      </SubmitButton>
    </form>
  );
}

// As a row of the Shopping List: a tick anywhere on it says that nobody has to buy it.
function Row({ line: { number, name, amount, work }, note, isHome, mayTick, onTick }: { line: Line; note: string; isHome: boolean; mayTick: boolean; onTick: () => void }) {
  const without = withoutComma(work);
  const details: ReactNode[] = [amount && <span dir="auto" className="amount">{amount}</span>, note, without && <>Without “<bdi>{without}</bdi>”</>].filter(Boolean);
  const isStruck = mayTick && isHome;
  const text = (
    <>
      <span dir="auto" className={`row-title ${isStruck ? "done-text" : ""}`}>
        {name}
      </span>
      {details.length > 0 && (
        <span id={`about-${number}`} className="meta subline">
          {details.map((one, i) => (
            <span key={i}>
              {i > 0 && " · "}
              {one}
            </span>
          ))}
        </span>
      )}
    </>
  );
  if (!mayTick) return <div className="item-text coming">{text}</div>;
  return (
    <button type="button" role="checkbox" aria-checked={isHome} aria-label={`At home: ${name}`} aria-describedby={details.length > 0 ? `about-${number}` : undefined} onClick={onTick} className="tick item-tick">
      <span className="tick-mark">{isHome && <Icon name="check" />}</span>
      <span className="item-text">{text}</span>
    </button>
  );
}
