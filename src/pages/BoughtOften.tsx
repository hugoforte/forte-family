import { useEffect, useState, type ReactNode } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { wordsOf } from "../../convex/lib/taskRules";
import { userMessage } from "../lib/errors";
import { useShoppingChanges, withoutTicked, type OpenItem } from "./shoppingChanges";

type Often = FunctionReturnType<typeof api.shopping.again>;

// The line above the list (its `children`), and in it the way to what the Family buys
// often and is not on the list, each one press away. That opens above the list, so
// that what it puts there moves none of its own rows.
//
// It is asked once when the page opens, for whether there is any, and once each time
// it is opened: a live answer would come again at every tick, and move the rows.
export function BoughtOften({ asks, open, children }: { asks: boolean; open: readonly OpenItem[]; children: ReactNode }) {
  const convex = useConvex();
  const { say } = useShoppingChanges();
  // The button stays once it is there: whoever just pressed it is on it.
  const [isOffered, setIsOffered] = useState(false);
  const [isShown, setIsShown] = useState(false);
  const [often, setOften] = useState<Often | null>(null);
  useEffect(() => {
    convex.query(api.shopping.again, {}).then(
      (now) => setIsOffered(now.length > 0),
      // Nobody asked for it yet, and the list says what is wrong.
      () => {},
    );
  }, [convex]);

  async function toggle() {
    setIsShown(!isShown);
    if (isShown) return;
    setOften(null);
    try {
      setOften(await convex.query(api.shopping.again, {}));
    } catch (err) {
      setIsShown(false);
      say({ problem: `What you buy often could not load. ${userMessage(err)}` });
    }
  }

  return (
    <>
      <div className="section-head">
        {children}
        {isOffered && (
          <button type="button" aria-expanded={isShown} onClick={() => void toggle()}className="btn btn-quiet btn-accent">
            Buy again
          </button>
        )}
      </div>
      {isShown && (
        <div className="section">
          <p role="status" className="meta">{often === null ? "Loading…" : often.length === 0 ? "All that you buy often is on the list." : "What you buy often and is not on the list."}</p>
          <ul aria-label="Buy again" className="list">
            {often?.map((one) => <OftenRow key={one._id} one={one} asks={asks} open={open} />)}
          </ul>
        </div>
      )}
    </>
  );
}

// It stays in its place whatever is pressed, and each button too, with the focus.
function OftenRow({ one: { _id: itemId, name, amount, mayLeaveOut }, asks, open }: { one: Often[number]; asks: boolean; open: readonly OpenItem[] }) {
  const { add, added, held, say } = useShoppingChanges();
  const leaveOut = useMutation(api.shopping.leaveOut);
  const [isAsked, setIsAsked] = useState(false);
  const [isLeftOut, setIsLeftOut] = useState(false);
  const isSame = (other: { name: string }) => wordsOf(other.name) === wordsOf(name);
  const isOnIt = withoutTicked(open, held).some(isSame) || added.some((other) => isSame(other) && other.error === null);
  const isDone = isOnIt || isAsked;

  function press() {
    if (isDone) return;
    add({ asks, open }, { name, amount });
    setIsAsked(asks);
  }

  async function leave(next: boolean) {
    setIsLeftOut(next);
    try {
      await leaveOut({ itemId, isLeftOut: next });
    } catch (err) {
      setIsLeftOut(!next);
      say({ problem: `“${name}” is ${next ? "still" : "not"} offered. ${userMessage(err)}` });
    }
  }

  return (
    <li className="item-row">
      <div className="item-text">
        <span dir="auto" className="row-title">
          {name}
        </span>
        {(isLeftOut || amount) && <span className="meta subline">{isLeftOut ? "Not offered any more" : <span dir="auto" className="amount">{amount}</span>}</span>}
      </div>
      {mayLeaveOut && (
        <button type="button" aria-label={isLeftOut ? `Undo: offer ${name}` : `Leave out ${name}`} onClick={() => void leave(!isLeftOut)} className="btn btn-quiet btn-neutral">
          {isLeftOut ? "Undo" : "Leave out"}
        </button>
      )}
      <button type="button" aria-label={isDone ? `${isAsked ? "Asked for" : "On the list:"} ${name}` : `${asks ? "Ask for" : "Add"} ${name}`} aria-disabled={isDone} onClick={press} className="btn btn-quiet btn-accent">
        {isAsked ? "Asked" : isOnIt ? "On the list" : asks ? "Ask" : "Add"}
      </button>
    </li>
  );
}
