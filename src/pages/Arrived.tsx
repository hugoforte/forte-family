import { Link } from "react-router-dom";
import { SHOPPING_PATH, useShoppingChanges } from "./shoppingChanges";

// What the page at this address put on the Shopping List last, until the next time or
// until this page of the browser closes.
export function Arrived({ from }: { from: string }) {
  const { arrived, takeBack, isBringing } = useShoppingChanges();
  if (arrived?.from !== from || arrived.came.length === 0) return null;
  return (
    <div className="card">
      <div className="btn-row">
        <Link to={SHOPPING_PATH} className="btn btn-primary">
          Go to the Shopping List
        </Link>
        <button type="button" aria-disabled={isBringing} onClick={takeBack} className="btn btn-secondary">
          {isBringing ? "One moment…" : `Take ${arrived.came.length === 1 ? "it" : "them"} back`}
        </button>
      </div>
    </div>
  );
}
