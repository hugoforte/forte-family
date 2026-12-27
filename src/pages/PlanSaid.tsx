import { useEffect, useRef } from "react";
import type { MealPlace } from "../../convex/lib/mealRules";
import { NoConnection } from "../design/healthUi";
import { usePlanChanges } from "./planChanges";

// What came of the last change of the Meal Plan, with the way to take it back, and each
// change that did not come off.
export function PlanSaid({ onUndo }: { onUndo?: (place: MealPlace) => void }) {
  const { news, failures, running, undo } = usePlanChanges();
  const line = useRef<HTMLParagraphElement>(null);
  // What was pressed went with the change, or with the page it was on.
  useEffect(() => {
    if (news && (document.activeElement === null || document.activeElement === document.body)) line.current?.focus();
  }, [news]);

  return (
    <>
      <NoConnection saving={running.length > 0 && "No connection. What you did is sent as soon as there is one: keep this page open."} />
      {failures.length > 0 && (
        <div role="alert" className="form-msg alert-msg">
          {failures.map(({ key, text }) => (
            <p key={key}>{text}</p>
          ))}
        </div>
      )}
      <div className={news ? "plan-said" : "sr-only"}>
        <p ref={line} role="status" tabIndex={-1} className="form-msg status-msg">
          {news?.text}
        </p>
        {news?.undo && (
          <button
            type="button"
            onClick={() => {
              const { place } = news.undo!;
              undo();
              if (place) onUndo?.(place);
            }}
            className="btn btn-quiet btn-accent"
          >
            Undo
          </button>
        )}
      </div>
    </>
  );
}
