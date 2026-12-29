import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { Decision } from "../../convex/lib/accessRules";
import { aisleName } from "../../convex/lib/aisles";
import { isGotLately } from "../../convex/lib/shoppingRules";
import { wordsOf } from "../../convex/lib/taskRules";
import { Empty } from "../design/Empty";
import { FoodNav } from "../design/foodUi";
import { NoConnection, useIsLost } from "../design/healthUi";
import { Icon } from "../design/Icon";
import { ShowErrorMessage, useNow } from "../design/notices";
import { UndoPlace } from "../design/UndoPlace";
import { lastGoes, type Go } from "../lib/agentsGo";
import { agoText } from "../lib/time";
import { AgentsGo } from "./AgentsGo";
import { AisleOrder } from "./AisleOrder";
import { BoughtOften } from "./BoughtOften";
import { useHasMoved } from "./hasMoved";
import { ItemForm } from "./ItemForm";
import { NEW, usePlaces } from "./itemPlaces";
import { LoadAgain } from "./LoadAgain";
import { useOpenItem } from "./openItem";
import { ScreenOn } from "./ScreenOn";
import { SHOPPING_PASTE_PATH, useShoppingChanges, withoutTicked, type AnyItem, type Held, type NewItem, type OpenItem, type ShoppingList } from "./shoppingChanges";

// The one Shopping List of the Family, for one hand in a shop: a tap anywhere on a
// row ticks it, and the field to add is under the thumb.
export function Shopping({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page">
      <div className="page-head">
        <h1 tabIndex={-1}>Shopping List</h1>
      </div>
      <FoodNav />
      <ShowErrorMessage>
        <Content viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function Content({ viewer }: { viewer: Doc<"members"> }) {
  const list = useQuery(api.shopping.list, {});
  // Apart from the list, which each phone reads again at every tick.
  const aisles = useQuery(api.shopping.aisles, {});
  const { said } = useShoppingChanges();
  return (
    <div className="shopping">
      <p role="status" className="sr-only">{said}</p>
      {/* A tick from before the Access was lowered can still be refused. */}
      {list?.add === "refuse" ? <Said /> : <AddBar add={list?.add} open={list?.open ?? []} />}
      {list && aisles ? <Lists viewer={viewer} list={list} aisles={aisles} /> : <p role="status" className="meta">Loading…</p>}
      {list?.mayTick && <InTheShop />}
    </div>
  );
}

// --- To add, and what came of the last change. ----------------------------------

function Said() {
  const { news, problem, isSending } = useShoppingChanges();
  const { form } = useOpenItem();
  return (
    <>
      <NoConnection saving={(isSending || form?.saving === true) && "No connection. What you did is sent as soon as there is one: keep this page open."} />
      {problem && <p role="alert" className="form-msg alert-msg">{problem}</p>}
      <LoadAgain said={problem} />
      <p role="status" className={news ? "form-msg status-msg" : "sr-only"}>{news}</p>
    </>
  );
}

function AddBar({ add: may, open }: { add: Decision | undefined; open: OpenItem[] }) {
  const { typed, type, add } = useShoppingChanges();
  const name = useRef<HTMLInputElement>(null);
  const asks = may === "propose";

  function submit(e: FormEvent) {
    e.preventDefault();
    if (may === undefined) return;
    add({ asks, open });
    // The keyboard stays for the next one.
    if (document.activeElement !== document.body) name.current?.focus();
  }

  return (
    <form onSubmit={submit} autoComplete="off" aria-label="Add an Item" className="add-bar">
      <Said />
      <div className="add-line">
        {/* No longest length here, which would cut off without a word what is pasted. */}
        <input ref={name} aria-label="Add an Item" placeholder="Add an Item" enterKeyHint="send" value={typed.name} onChange={(e) => type({ name: e.target.value })} className="input" />
        <input aria-label="Amount of the new Item (optional)" placeholder="Amount" enterKeyHint="send" value={typed.amount} onChange={(e) => type({ amount: e.target.value })} className="input" />
        {/* A tap on it leaves the focus in the field, so that the keyboard does not go. */}
        <button type="submit" onMouseDown={(e) => e.preventDefault()} aria-disabled={may === undefined || typed.name.trim() === ""} className="btn btn-primary">
          {may === undefined ? "Loading…" : asks ? "Ask" : "Add"}
        </button>
      </div>
      {asks && <p className="meta">A Parent looks at it first.</p>}
    </form>
  );
}

// --- The rows. ------------------------------------------------------------------

type Shown = { item: AnyItem; held?: Held };
type Aisles = FunctionReturnType<typeof api.shopping.aisles>;

// The rows as they stand on the page now: each that was just ticked is still in its
// place, whoever ticked it.
function useRows(list: ShoppingList) {
  const { held, sawGot, isAdding } = useShoppingChanges();
  const { form } = useOpenItem();
  const now = useNow(list.got[0] ? String(list.got[0].gotAt) : "");
  const wasOpen = useRef<OpenItem[]>([]);
  const all: AnyItem[] = [...list.open, ...list.got];
  // Put on again, or changed, since it was ticked: the list says how it is now.
  const current = [...held.values()].filter(({ item }) => !all.some((live) => live._id === item._id && live.version > item.version));
  const isHeld = (item: { _id: string }) => current.some((change) => change.item._id === item._id);
  // What somebody else got since the last render.
  const taken = list.got.flatMap((got): Held[] => {
    const item = isHeld(got) ? undefined : wasOpen.current.find((was) => was._id === got._id);
    return item ? [{ item, stoodIn: "open", got: true, gotBy: got.gotBy?.name, isRunning: false, isLate: false, at: 0, isOver: false }] : [];
  });
  useLayoutEffect(() => {
    for (const { item, gotBy } of taken) sawGot(item, gotBy);
    // Without those ticked here: they had their time.
    wasOpen.current = list.open.filter((item) => !isHeld(item));
  });
  const standing = (part: "open" | "got") => [...current, ...taken].filter((change) => change.stoodIn === part).map((change): Shown => ({ item: change.item, held: change }));

  const open: Shown[] = [...list.open.filter((item) => !isHeld(item)).map((item) => ({ item })), ...standing("open")];
  // One whose form is open stays while that is, also when it left the list.
  if (form?.opened && !open.some(({ item }) => item._id === form.whose)) open.push({ item: form.opened });
  const got: Shown[] = [...list.got.filter((item) => !isHeld(item) && isGotLately({ status: "got", gotAt: item.gotAt }, now)).map((item) => ({ item })), ...standing("got")];
  return {
    open: open.sort((a, b) => a.item.listedAt - b.item.listedAt),
    got: got.sort((a, b) => gotAt(b) - gotAt(a)),
    now,
    // Whether the viewer is at it: while they tick, add or change, no row changes place.
    isBusy: held.size + taken.length > 0 || isAdding || form !== null,
  };
}
const NEW_NAME = "New on the list";
const gotAt = ({ item }: Shown) => ("gotAt" in item ? item.gotAt : 0);

function Lists({ viewer, list, aisles }: { viewer: Doc<"members">; list: ShoppingList; aisles: Aisles }) {
  const { added, isFinishing, finish, held, say } = useShoppingChanges();
  const { form, unsaved: isTyped, open: openForm } = useOpenItem();
  const { open, got, now, isBusy } = useRows(list);
  const [isGotShown, setIsGotShown] = useState(false);
  const [isOrdering, setIsOrdering] = useState(false);
  const { groups, hasHeads } = usePlaces(open, aisles.order, isBusy || isOrdering);
  // What comes into sight by the button for it moved under nobody's finger.
  const { frame, hasMoved } = useHasMoved("item", isGotShown ? "all" : "to buy");
  useFocusAfterForm(frame, form?.whose);
  // The saved row is there a moment before the answer is.
  const isThere = new Set(withoutTicked(list.open, held).map(({ name }) => wordsOf(name)));
  // One that could not be added stays until the Member lets go of it.
  const coming = added.filter((one) => one.error !== null || !isThere.has(wordsOf(one.name)));
  const toBuy = open.filter((shown) => !shown.held?.got).length + coming.filter((one) => !one.asks && one.error === null).length;

  function change(item: OpenItem) {
    if (isTyped && form?.whose !== item._id) say({ problem: `Save or cancel what you wrote about “${form!.opened!.name}” first.` });
    else {
      say(null);
      openForm(item._id, item);
    }
  }
  const row = (shown: Shown, part: "open" | "got") => <ItemRow key={shown.item._id} {...shown} part={part} viewer={viewer} now={now} mayTick={list.mayTick} hasMoved={hasMoved} onChange={change} />;
  const head = (name: string) => hasHeads && <li key={name} className="aisle-head"><h2>{name}</h2></li>;
  const openRow = (shown: Shown) =>
    form?.whose === shown.item._id ? (
      <li key={shown.item._id} data-item={shown.item._id} className="item-form">
        <ItemForm now={list.open.find((item) => item._id === shown.item._id)} order={aisles.order} />
      </li>
    ) : (
      row(shown, "open")
    );
  const isNew = groups.at(-1)?.aisle === NEW;
  const isEmpty = open.length + coming.length === 0;
  const toBuyText = !isEmpty && <p className="meta">{toBuy} to buy</p>;
  // Nor does this come above a row that somebody is about to tick.
  const goes = useRef<Go<OpenItem>[]>([]);
  if (!isBusy) goes.current = lastGoes(list.open, viewer._id, now);

  return (
    <div ref={frame} className="shopping-lists">
      {list.add === "refuse" ? toBuyText : (
        <BoughtOften asks={list.add === "propose"} open={list.open}>
          {toBuyText}
          {list.mayTick && <Link to={SHOPPING_PASTE_PATH} onClick={() => say(null)}>Paste a list</Link>}
        </BoughtOften>
      )}
      {goes.current.map((go) => <AgentsGo key={go.key} go={go} now={now} />)}
      {isEmpty ? (
        <Empty icon="food">Nothing to buy.</Empty>
      ) : (
        <ul aria-label="To buy" className="list">
          {/* One list, so that a row that goes to its Aisle is still the same one. */}
          {[
            ...groups.flatMap(({ aisle, rows }) => [head(aisle === NEW ? NEW_NAME : aisleName(aisle)), ...rows.map(openRow)]),
            coming.length > 0 && !isNew && head(NEW_NAME),
            ...coming.map((one) => <ComingRow key={one.key} one={one} />),
          ]}
        </ul>
      )}
      {got.length > 0 && (
        <div className="section">
          <div className="section-head">
            <h2>Got: {got.length}</h2>
            <button type="button" aria-expanded={isGotShown} aria-label={isGotShown ? "Hide what is Got" : "Show what is Got"} onClick={() => setIsGotShown(!isGotShown)} className="btn btn-quiet btn-accent">
              {isGotShown ? "Hide" : "Show"}
            </button>
          </div>
          {isGotShown && (
            <>
              <ul aria-label="Got" className="list">
                {got.map((shown) => row(shown, "got"))}
              </ul>
              {list.mayTick && (
                <button
                  type="button"
                  aria-disabled={isFinishing}
                  onClick={() => finish([...new Set([...list.got.map(({ _id }) => _id as string), ...[...held.values()].filter((one) => one.got).map((one) => one.item._id as string)])])}
                  className="btn btn-secondary btn-block"
                >
                  {isFinishing ? "Saving…" : "Done shopping"}
                </button>
              )}
              <p className="meta">What is Got leaves the list by itself after a day.</p>
            </>
          )}
        </div>
      )}
      {aisles.mayOrder && <AisleOrder order={aisles.order} isOpen={isOrdering} onToggle={() => setIsOrdering(!isOrdering)} />}
    </div>
  );
}

// The form took the place of the button that opened it, which gets the focus back.
// Whoever went on elsewhere by then stays there.
function useFocusAfterForm(frame: { current: HTMLElement | null }, whose: string | undefined) {
  const was = useRef(whose);
  useEffect(() => {
    const closed = whose === undefined ? was.current : undefined;
    was.current = whose;
    if (closed === undefined || document.activeElement !== document.body) return;
    const row = [...(frame.current?.querySelectorAll<HTMLElement>("[data-item]") ?? [])].find((one) => one.dataset.item === closed);
    (row?.querySelector<HTMLElement>("[data-opens]") ?? document.querySelector<HTMLElement>("h1"))?.focus({ preventScroll: row !== undefined });
  }, [frame, whose]);
}

const NOT_SENT = "not sent yet";

type RowProps = Shown & { part: "open" | "got"; viewer: Doc<"members">; now: number; mayTick: boolean; hasMoved: (id: string) => boolean; onChange: (item: OpenItem) => void };

function ItemRow({ item, held, part, viewer, now, mayTick, hasMoved, onChange }: RowProps) {
  const { tick, undo } = useShoppingChanges();
  const isLost = useIsLost();
  const isGot = held?.got ?? part === "got";
  const details = [
    item.amount && <span dir="auto" className="amount">{item.amount}</span>,
    held?.isRunning && (held.isLate || isLost) ? NOT_SENT : isGot ? gotText(item, held, viewer, now) : addedText(item, viewer),
  ].filter(Boolean);
  const text = <ItemText id={`about-${item._id}`} name={item.name} isGot={isGot} details={details} />;
  return (
    <li data-item={item._id} data-done={part === "got"} className="item-row">
      {mayTick ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={isGot}
          aria-label={`Got: ${item.name}`}
          aria-describedby={details.length > 0 ? `about-${item._id}` : undefined}
          // A key has no detail: the focus moves along with a row, and a finger does not.
          onClick={(e) => tick(item, part, e.detail > 0 && hasMoved(item._id))}
          className="tick item-tick"
        >
          <span className="tick-mark">{isGot && <Icon name="check" />}</span>
          <span className="item-text">{text}</span>
        </button>
      ) : (
        <div className="item-text">{text}</div>
      )}
      {held?.got ? (
        // None for what somebody else got: it would come under a finger on its way
        // to "Change". A tap on the row takes that back too.
        mayTick && !held.gotBy && <UndoButton name={item.name} isReady={held.gotAt !== undefined} onUndo={() => undo(item._id)} />
      ) : part === "open" && "mayChange" in item && item.mayChange ? (
        <button type="button" data-opens="item" aria-label={`Change ${item.name}`} onClick={() => onChange(item)} className="btn btn-quiet btn-neutral">
          Change
        </button>
      ) : null}
    </li>
  );
}

function ItemText({ id, name, isGot, details }: { id?: string; name: string; isGot: boolean; details: ReactNode[] }) {
  return (
    <>
      <span dir="auto" className={`row-title ${isGot ? "done-text" : ""}`}>
        {name}
      </span>
      {details.length > 0 && (
        <span id={id} className="meta subline">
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
}

// It is gone once it is pressed: the focus goes to its Item.
function UndoButton({ name, isReady, onUndo }: { name: string; isReady: boolean; onUndo: () => void }) {
  if (!isReady) return <UndoPlace />;
  function press(button: HTMLElement) {
    button.closest("[data-item]")?.querySelector<HTMLElement>("[role=checkbox]")?.focus({ preventScroll: true });
    onUndo();
  }
  return (
    <button type="button" aria-label={`Undo: ${name}`} onClick={(e) => press(e.currentTarget)} className="btn btn-quiet btn-accent">
      Undo
    </button>
  );
}

// Who put it on the list, when that is not the viewer.
function addedText({ addedBy, byAgent }: AnyItem, viewer: Doc<"members">): string {
  if (!addedBy) return byAgent ? "The Family Agent" : "";
  if (byAgent) return addedBy._id === viewer._id ? "Your Agent" : `${addedBy.name}'s Agent`;
  return addedBy._id === viewer._id ? "" : addedBy.name;
}

function gotText(item: AnyItem, held: Held | undefined, viewer: Doc<"members">, now: number): string {
  if (held) return held.gotBy ? `Got by ${held.gotBy}` : "";
  if (!("gotAt" in item)) return "";
  const by = item.gotBy && item.gotBy._id !== viewer._id ? ` by ${item.gotBy.name}` : "";
  return `Got${by}, ${agoText(item.gotAt, now)}`;
}

// A new Item that is not saved yet, or could not be.
function ComingRow({ one: { key, name, amount, asks, isTyped, isLate, error } }: { one: NewItem }) {
  const { retry, discard } = useShoppingChanges();
  const isLost = useIsLost();
  const status = error !== null ? "Not added" : isLate || isLost ? NOT_SENT : asks ? "Asking a Parent…" : "";
  const details = [amount && <span dir="auto" className="amount">{amount}</span>, status].filter(Boolean);
  const row = useRef<HTMLLIElement>(null);
  // It is last in the list: under the bar to add with, or further down. Where that
  // bar scrolls along, the field that is typed in stays in sight instead, and so does
  // what is pressed to buy again. jsdom cannot scroll.
  useEffect(() => {
    if (!isTyped) return;
    for (const one of [row.current, document.activeElement]) void one?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <li ref={row} className="item-row">
      <div className="item-text coming">
        <ItemText name={name} isGot={false} details={details} />
      </div>
      {error !== null && (
        <>
          <button type="button" aria-label={`Try again: ${name}`} onClick={() => retry(key)} className="btn btn-quiet btn-accent">
            Try again
          </button>
          <button type="button" aria-label={`Discard ${name}`} onClick={() => discard(key)} className="btn btn-danger">
            Discard
          </button>
        </>
      )}
    </li>
  );
}

// --- What helps in the shop. -----------------------------------------------------

function InTheShop() {
  return (
    <div className="section">
      <ScreenOn />
      <p className="meta">Open this page before you go into the shop: without a connection it does not open yet. While it is open it goes on without one, and sends what you did as soon as it can.</p>
    </div>
  );
}
