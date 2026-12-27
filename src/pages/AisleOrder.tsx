import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { aisleName, moved, type AisleInOrder, type AisleMove } from "../../convex/lib/aisles";
import { userMessage } from "../lib/errors";

// The order in which the Family walks past the Aisles, for a Parent. The two buttons
// stay where they are while the picked Aisle moves, so that one finger moves it far.
export function AisleOrder({ order: saved, isOpen, onToggle }: { order: readonly AisleInOrder[]; isOpen: boolean; onToggle: () => void }) {
  return (
    <div className="section">
      <div className="section-head">
        <h2>Order of the Aisles</h2>
        <button type="button" aria-expanded={isOpen} aria-label={isOpen ? "Hide the order of the Aisles" : "Show the order of the Aisles"} onClick={onToggle} className="btn btn-quiet btn-accent">
          {isOpen ? "Hide" : "Show"}
        </button>
      </div>
      {isOpen && <Order saved={saved} />}
    </div>
  );
}

function Order({ saved }: { saved: readonly AisleInOrder[] }) {
  const send = useMutation(api.shopping.orderAisles);
  const [picked, pick] = useState(saved[0]);
  // Those that are not saved yet show at once.
  const [moves, setMoves] = useState<AisleMove[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const order = moves.reduce<readonly AisleInOrder[]>(moved, saved);
  const at = order.indexOf(picked);

  async function move(by: -1 | 1) {
    if (by === -1 ? at === 0 : at === order.length - 1) return;
    const one: AisleMove = { aisle: picked, before: order[by === -1 ? at - 1 : at + 2] ?? null };
    setProblem(null);
    setMoves((now) => [...now, one]);
    try {
      await send({ aisle: one.aisle, ...(one.before && { before: one.before }) });
    } catch (err) {
      setProblem(`${aisleName(picked)} did not move. ${userMessage(err)}`);
    } finally {
      setMoves((now) => now.filter((other) => other !== one));
    }
  }

  return (
    <div className="card aisle-order">
      <p className="meta">As you walk through the shop. Pick one, then move it. It is one order for the whole Family.</p>
      <fieldset>
        <legend className="sr-only">Aisle to move</legend>
        <ol>
          {order.map((aisle) => (
            <li key={aisle}>
              <label className="check">
                <input type="radio" name="aisle" checked={aisle === picked} onChange={() => pick(aisle)} />
                {aisleName(aisle)}
              </label>
            </li>
          ))}
        </ol>
      </fieldset>
      <p role="status" className="sr-only">{moves.length > 0 && `${aisleName(picked)} is number ${at + 1} of ${order.length}.`}</p>
      {problem && <p role="alert" className="form-msg alert-msg">{problem}</p>}
      <div className="btn-row">
        <button type="button" aria-label={`Move ${aisleName(picked)} up`} aria-disabled={at === 0} onClick={() => void move(-1)} className="btn btn-secondary">
          Move up
        </button>
        <button type="button" aria-label={`Move ${aisleName(picked)} down`} aria-disabled={at === order.length - 1} onClick={() => void move(1)} className="btn btn-secondary">
          Move down
        </button>
      </div>
      <p className="meta">What is in no Aisle stands at the end, under Other.</p>
    </div>
  );
}
