import { useId, useMemo, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { MAX_ITEM_NAME, MAX_OPEN_ITEMS } from "../../convex/lib/shoppingRules";
import { PageMessage } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage } from "../design/notices";
import { splitAmount, withAmounts } from "../lib/itemLines";
import { choose, readLines, type Line } from "../lib/pastedLines";
import { SubmitButton } from "./openForm";
import { linesText, Some, takenText } from "./pastedText";
import { itemsText, SHOPPING_PATH, useShoppingChanges, withoutTicked, type ShoppingList } from "./shoppingChanges";
import { ShortList } from "./ShortList";

// A Member pastes a list, sees what comes of each line, puts all of it on the Shopping
// List at once, and takes back one that was wrong.
export function ShoppingPaste() {
  return (
    <section className="page">
      <div className="page-head">
        <h1 tabIndex={-1}>Paste a list</h1>
      </div>
      <ShowErrorMessage>
        <Content />
      </ShowErrorMessage>
    </section>
  );
}

function Content() {
  const list = useQuery(api.shopping.list, {});
  const { news, problem, isSending } = useShoppingChanges();
  return (
    <>
      <NoConnection saving={isSending && "No connection. Your list goes on the Shopping List as soon as there is one: keep this page open."} />
      {problem && <p role="alert" className="form-msg alert-msg">{problem}</p>}
      <PageMessage message={news} takesFocus />
      <Arrived />
      {list && !list.mayTick ? <p className="meta">Only a Member with Act in Food brings in a list.</p> : <PasteForm list={list} />}
    </>
  );
}

// What came last, until the next list or until this page of the browser closes.
function Arrived() {
  const { arrived, takeBack, isBringing } = useShoppingChanges();
  if (!arrived || arrived.length === 0) return null;
  return (
    <div className="card">
      <div className="btn-row">
        <Link to={SHOPPING_PATH} className="btn btn-primary">
          Go to the Shopping List
        </Link>
        <button type="button" aria-disabled={isBringing} onClick={takeBack} className="btn btn-secondary">
          {isBringing ? "One moment…" : `Take ${arrived.length === 1 ? "it" : "them"} back`}
        </button>
      </div>
    </div>
  );
}

function PasteForm({ list }: { list: ShoppingList | undefined }) {
  const { pasted, paste, bringIn, isBringing, held } = useShoppingChanges();
  const help = useId();
  const read = useMemo(() => readLines(pasted, false, MAX_ITEM_NAME), [pasted]);
  const lines = useMemo(() => read.lines.map((line) => ({ ...line, ...splitAmount(line.title) })).map((line) => ({ ...line, whole: line.title, title: line.name })), [read]);
  const { comes, gets, same, over } = useMemo(() => {
    const open = withoutTicked(list?.open ?? [], held);
    const choice = choose(lines, { titles: open.map(({ name }) => name), room: list ? MAX_OPEN_ITEMS - open.length : Infinity }, false);
    return { ...withAmounts(choice, open), over: choice.over };
  }, [lines, list, held]);
  const isTyped = pasted.trim() !== "";
  const waits = isTyped && list === undefined;
  const items = itemsText(comes.length);
  const isNothing = comes.length + gets.length === 0;
  const amounts = gets.length === 1 ? "the amount" : "the amounts";

  function submit(e: FormEvent) {
    e.preventDefault();
    if (waits || isNothing) return;
    bringIn([...comes, ...gets].map(({ name, amount }) => ({ name, ...(amount !== undefined && { amount }) })), over.length);
  }

  return (
    <form onSubmit={submit} autoComplete="off" aria-label="Paste a list" className="card form gap-4">
      <label className="field">
        <span>Your list, one Item a line</span>
        <textarea rows={8} dir="auto" autoComplete="off" value={pasted} onChange={(e) => paste(e.target.value)} readOnly={isBringing} aria-describedby={help} className="textarea" />
      </label>
      <p id={help} className="meta">
        Paste it here and look at what comes of it. “2 l milk” and “Milk, 2” become an Item with an amount.
      </p>
      {isTyped && (
        <div className="section">
          <h2>What comes on the list</h2>
          <p role="status" className="row-title">
            {waits ? "Looking at what is there already…" : `${comes.length === 0 ? "No Item" : items}${gets.length > 0 ? `, and an amount for ${gets.length} that ${gets.length === 1 ? "is" : "are"} there already` : ""}`}
          </p>
          <LeftOut read={read} same={same.map((line) => ({ ...line, title: line.whole }))} over={over} />
          <ShortList
            label="What comes on the list"
            rows={[...comes, ...gets].map((line) => ({ key: line.number, title: line.name, meta: [line.amount, takenText(line), gets.includes(line) && "on the list already, gets this amount"].filter(Boolean).join(" · ") }))}
          />
        </div>
      )}
      <SubmitButton saving={isBringing} waits={waits} disabled={isNothing}>Put {comes.length > 0 ? items : gets.length > 0 ? amounts : "them"} on the list</SubmitButton>
    </form>
  );
}

// Each line that does not come is counted, and the first few are shown.
function LeftOut({ read: { empty, done, tooLong }, same, over }: { read: ReturnType<typeof readLines>; same: Line[]; over: Line[] }) {
  const all = empty + done.length + tooLong.length + same.length + over.length;
  if (all === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="row-title">{linesText(all)} left out</h3>
      <ul aria-label="Left out" className="bullets">
        {same.length > 0 && (
          <li>
            {linesText(same.length)} that {same.length === 1 ? "is" : "are"} on the list already, or above: <Some lines={same} /> What is there stays as it is.
          </li>
        )}
        {done.length > 0 && (
          <li>
            {linesText(done.length)} ticked already: <Some lines={done} />
          </li>
        )}
        {tooLong.length > 0 && (
          <li>
            {linesText(tooLong.length)} with more than {MAX_ITEM_NAME} characters: <Some lines={tooLong} withLength /> Make {tooLong.length === 1 ? "it" : "them"} shorter to bring {tooLong.length === 1 ? "it" : "them"} in.
          </li>
        )}
        {over.length > 0 && (
          <li>
            {linesText(over.length)} at the end, because the Shopping List has at most {MAX_OPEN_ITEMS} Items: <Some lines={over} />
          </li>
        )}
        {empty > 0 && <li>{linesText(empty)} without a word.</li>}
      </ul>
    </div>
  );
}
