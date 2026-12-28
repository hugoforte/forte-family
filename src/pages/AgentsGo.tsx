import type { Go } from "../lib/agentsGo";
import { agoText } from "../lib/time";
import { itemsText, useShoppingChanges, type OpenItem } from "./shoppingChanges";

// Above the list: an Agent put many Items there in one go, and one press takes them off.
export function AgentsGo({ go, now }: { go: Go<OpenItem>; now: number }) {
  const { taking, takeOff } = useShoppingChanges();
  const { key, agent, items, at } = go;

  function press() {
    if (taking !== null || !window.confirm(`Take ${itemsText(items.length)} of ${inText(agent)} off the Shopping List, for everyone? Also those that somebody changed or asked for since, or that Meals on the plan need.`)) return;
    takeOff(go, inText(agent));
  }

  return (
    <div className="card">
      <p>
        {agent} put {itemsText(items.length)} on the list, {agoText(at, now)}.
      </p>
      <div className="btn-row">
        <button type="button" aria-disabled={taking !== null} onClick={press} className="btn btn-secondary">
          {taking === key ? "Taking them off…" : `Take these ${items.length} off`}
        </button>
      </div>
    </div>
  );
}

// "Your Agent" and "The Family Agent" within a sentence, and "Theo's Agent" as it is.
const inText = (agent: string) => agent.replace(/^(Your|The)\b/, (word) => word.toLowerCase());
