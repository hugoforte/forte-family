import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { NoConnection } from "../design/healthUi";
import type { Go } from "../lib/agentsGo";
import { userMessage } from "../lib/errors";
import { agoText } from "../lib/time";
import { itemsText, useShoppingChanges, type OpenItem } from "./shoppingChanges";

// Above the list: an Agent put many Items there in one go, and one press takes them off.
export function AgentsGo({ go: { agent, items, at }, now }: { go: Go<OpenItem>; now: number }) {
  const { say } = useShoppingChanges();
  const takeBack = useMutation(api.shopping.takeBack);
  const [isTaking, setIsTaking] = useState(false);

  async function takeOff() {
    if (isTaking || !window.confirm(`Take ${itemsText(items.length)} of ${inText(agent)} off the Shopping List, for everyone? Also those that somebody changed since, or that Meals on the plan need.`)) return;
    say(null);
    setIsTaking(true);
    try {
      const { gone, stays } = await takeBack({ came: items.map(({ _id, version }) => ({ itemId: _id, version })) });
      say({ news: `${itemsText(gone)} of ${inText(agent)} left the list.${stays > 0 ? ` Somebody got, changed or took off the other ${stays} since.` : ""}` });
    } catch (err) {
      say({ problem: `The Items of ${inText(agent)} are still on the list. ${userMessage(err)}` });
    } finally {
      setIsTaking(false);
    }
  }

  return (
    <div className="card">
      <p>
        {agent} put {itemsText(items.length)} on the list, {agoText(at, now)}.
      </p>
      <div className="btn-row">
        <button type="button" aria-disabled={isTaking} onClick={() => void takeOff()} className="btn btn-secondary">
          {isTaking ? "Taking them off…" : `Take these ${items.length} off`}
        </button>
      </div>
      {isTaking && <NoConnection saving="No connection. They leave the list as soon as there is one: keep this page open." />}
    </div>
  );
}

// "Your Agent" and "The Family Agent" within a sentence, and "Theo's Agent" as it is.
const inText = (agent: string) => agent.replace(/^(Your|The)\b/, (word) => word.toLowerCase());
