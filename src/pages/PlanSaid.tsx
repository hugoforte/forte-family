import { useEffect, useRef } from "react";
import type { MealPlace } from "../../convex/lib/mealRules";
import { NoConnection } from "../design/healthUi";
import { usePlanChanges } from "./planChanges";

// For a page of the Family Meeting that has no answer yet. It asks anew when somebody comes
// back from the day that they planned, and on a bad line that takes as long as saving it.
export function LoadingAtTable() {
  const { running } = usePlanChanges();
  return (
    <p role="status" className="meta">
      {running.some(({ isLate }) => isLate) ? "Loading… What you did on the Meal Plan is not saved yet: keep this page open." : "Loading…"}
    </p>
  );
}

// What came of the last change of the Meal Plan, with the way to take it back, and each
// change that did not come off. `isAtTable` is for a Meeting, whose page says itself that
// there is no connection, and stays open: there a press puts away what was read.
export function PlanSaid({ onUndo, isAtTable = false }: { onUndo?: (place: MealPlace) => void; isAtTable?: boolean }) {
  const { news, failures, running, undo, tidy } = usePlanChanges();
  const line = useRef<HTMLParagraphElement>(null);
  // What was pressed went with the change, or with the page it was on.
  useEffect(() => {
    if (!news || (document.activeElement !== null && document.activeElement !== document.body)) return;
    line.current?.focus();
    // At the top, with the days under it: at the bottom the bar of a Meeting would cover it.
    if (isAtTable) line.current?.scrollIntoView?.({ block: "start" });
  }, [news, isAtTable]);
  // What a Child asked for has no news before the answer, so nothing brought them here yet.
  const problems = useRef<HTMLDivElement>(null);
  const newest = failures.at(-1)?.key;
  useEffect(() => {
    if (!isAtTable || newest === undefined) return;
    const at = document.activeElement;
    if (at === null || at === document.body || at === line.current) problems.current?.scrollIntoView?.({ block: "start" });
  }, [newest, isAtTable]);

  return (
    <>
      {!isAtTable && <NoConnection saving={running.length > 0 && "No connection. What you did is sent as soon as there is one: keep this page open."} />}
      {failures.length > 0 && (
        <div ref={problems} role="alert" className="form-msg alert-msg scroll-mt-4">
          {failures.map(({ key, text }) => (
            <p key={key}>{text}</p>
          ))}
        </div>
      )}
      {isAtTable && failures.length > 0 && (
        <button
          type="button"
          onClick={() => {
            // This button goes, and the keyboard goes on with the days.
            line.current?.focus({ preventScroll: true });
            tidy();
          }}
          className="btn btn-quiet btn-accent"
        >
          I have read it
        </button>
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
