import { useState, type FormEvent } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { parseFood } from "../../convex/lib/mealRules";
import { firstNames } from "../design/calendarUi";
import { userMessage } from "../lib/errors";
import { PLAN_PATH } from "../lib/mealPlan";
import { usePlanChanges } from "./planChanges";

// What the Family would like to eat some day. Whoever plans finds them first.
export function Wishes({ viewer }: { viewer: Doc<"members"> }) {
  const { typed, type, wish, takeBackWish } = usePlanChanges();
  const answer = useQuery(api.meals.wishes, {});
  const [error, setError] = useState<string | null>(null);
  const text = typed[PLAN_PATH] ?? "";
  if (!answer) return null;
  const { wishes, add } = answer;
  if (add === "refuse" && wishes.length === 0) return null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (text.trim() === "") return;
    try {
      const food = parseFood({ kind: "words", words: text });
      setError(null);
      type(PLAN_PATH, "");
      wish({ food, name: food.kind === "words" ? food.words : text });
    } catch (err) {
      setError(userMessage(err));
    }
  }

  function takeBack(one: (typeof wishes)[number]) {
    const isOwn = one.by?._id === viewer._id;
    // Only its Member can wish for it again.
    if (!isOwn && !window.confirm(`Delete the Wish${one.by ? ` of ${firstNames([one.by])}` : ""} for “${one.name}”?`)) return;
    takeBackWish(one, isOwn);
  }

  return (
    <div className="section">
      <h2>Wishes</h2>
      {add !== "refuse" && (
        <form onSubmit={submit} autoComplete="off" aria-label="Wish for a Meal" className="inline-form">
          <input aria-label="A Meal that you wish for" placeholder="What would you like to eat?" enterKeyHint="send" value={text} onChange={(e) => type(PLAN_PATH, e.target.value)} className="input" />
          <button type="submit" aria-disabled={text.trim() === ""} className="btn btn-secondary">
            Wish
          </button>
        </form>
      )}
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      {add === "propose" && <p className="meta">A Parent looks at it first.</p>}
      {wishes.length > 0 && (
        <ul aria-label="Wishes" className="list">
          {wishes.map((one) => {
            const isOwn = one.by?._id === viewer._id;
            return (
              <li key={one._id}>
                <span className="row-main">
                  <span dir="auto" className="row-title">
                    {one.name}
                  </span>
                  {one.by && <span className="meta subline"> {isOwn ? "Your Wish" : `Wish of ${firstNames([one.by])}`}</span>}
                </span>
                {one.takeBack === "allow" && (
                  <button type="button" aria-label={`${isOwn ? "Take back" : "Delete"} the Wish for ${one.name}`} onClick={() => takeBack(one)} className="btn btn-quiet btn-neutral">
                    {isOwn ? "Take back" : "Delete"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
