import { useEffect, useState, type ReactNode } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { wordsOf } from "../../convex/lib/taskRules";
import { userMessage } from "../lib/errors";
import { useShoppingChanges, type OpenItem } from "./shoppingChanges";

type Bought = FunctionReturnType<typeof api.shopping.again>;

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
  const [bought, setBought] = useState<Bought | null>(null);
  const [isLeftOutShown, setIsLeftOutShown] = useState(false);
  useEffect(() => {
    convex.query(api.shopping.again, {}).then(
      (now) => setIsOffered(now.often.length + now.leftOut.length > 0),
      // Nobody asked for it yet, and the list says what is wrong.
      () => {},
    );
  }, [convex]);

  async function toggle() {
    setIsShown(!isShown);
    if (isShown) return;
    setBought(null);
    try {
      setBought(await convex.query(api.shopping.again, {}));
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
          <button type="button" aria-expanded={isShown} onClick={() => void toggle()} className="btn btn-quiet btn-accent">
            Buy again
          </button>
        )}
      </div>
      {isShown && (
        <div className="section">
          <p role="status" className="meta">{bought === null ? "Loading…" : bought.often.length === 0 ? "All that you buy often is on the list." : "Bought often, and not on the list now."}</p>
          <ul aria-label="Buy again" className="list">
            {bought?.often.map((one) => <OftenRow key={one._id} one={one} asks={asks} open={open} />)}
          </ul>
          {bought && bought.leftOut.length > 0 && (
            <>
              <div className="section-head">
                <h2>Left out: {bought.leftOut.length}</h2>
                <button type="button" aria-expanded={isLeftOutShown} aria-label={isLeftOutShown ? "Hide what is left out" : "Show what is left out"} onClick={() => setIsLeftOutShown(!isLeftOutShown)} className="btn btn-quiet btn-accent">
                  {isLeftOutShown ? "Hide" : "Show"}
                </button>
              </div>
              {isLeftOutShown && (
                <ul aria-label="Left out" className="list">
                  {bought.leftOut.map((one) => <OftenRow key={one._id} one={one} wasLeftOut asks={asks} open={open} />)}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}

// It stays in its place whatever is pressed, and each button too, with the focus.
function OftenRow({ one: { _id: itemId, name, amount, mayLeaveOut }, wasLeftOut = false, asks, open }: { one: Bought["often"][number]; wasLeftOut?: boolean; asks: boolean; open: readonly OpenItem[] }) {
  const { add, added, say } = useShoppingChanges();
  const leaveOut = useMutation(api.shopping.leaveOut);
  const [isAsked, setIsAsked] = useState(false);
  const [isLeftOut, setIsLeftOut] = useState(wasLeftOut);
  const [isLeaving, setIsLeaving] = useState(false);
  // Somebody else left it out before this Member did, so it has no way back here: that is
  // for whoever looks at what is left out.
  const [isOfSomebody, setIsOfSomebody] = useState(false);
  const isSame = (other: { name: string }) => wordsOf(other.name) === wordsOf(name);
  const isOnIt = open.some(isSame) || added.some((other) => isSame(other) && other.error === null);
  const isDone = isOnIt || isAsked;

  function press() {
    if (isDone) return;
    add({ asks, open }, { name, amount });
    setIsAsked(asks);
  }

  async function leave(next: boolean) {
    if (isLeaving || isOfSomebody) return;
    setIsLeftOut(next);
    setIsLeaving(true);
    try {
      const { status } = await leaveOut({ itemId, isLeftOut: next });
      setIsOfSomebody(next && status === "already");
    } catch (err) {
      setIsLeftOut(!next);
      say({ problem: `“${name}” is ${next ? "still" : "not"} offered. ${userMessage(err)}` });
    }
    setIsLeaving(false);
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
        <button type="button" aria-label={isOfSomebody ? `Left out: ${name}` : isLeftOut ? `Offer ${name} again` : `Leave out ${name}`} aria-disabled={isLeaving || isOfSomebody} onClick={() => void leave(!isLeftOut)} className="btn btn-quiet btn-neutral">
          {isOfSomebody ? "Left out" : isLeftOut ? "Offer again" : "Leave out"}
        </button>
      )}
      <button type="button" aria-label={isDone ? `${isAsked ? "Asked for" : "On the list:"} ${name}` : `${asks ? "Ask for" : "Add"} ${name}`} aria-disabled={isDone} onClick={press} className="btn btn-quiet btn-accent">
        {isAsked ? "Asked" : isOnIt ? "On the list" : asks ? "Ask" : "Add"}
      </button>
    </li>
  );
}
