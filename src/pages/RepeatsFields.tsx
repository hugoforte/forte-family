import { useId } from "react";
import type { EventRepeats } from "../../convex/lib/calendarRepeats";
import { repeatsLines } from "../lib/eventRepeats";
import type { TypedRepeats } from "../lib/newEvent";

const EVERY: Record<TypedRepeats["every"], string> = { never: "Never", day: "Every day", week: "Every week", month: "Every month", year: "Every year" };

// Whether a new Event repeats, how often and until when, and in words what comes of that
// before the tap. `read` is what the rules make of it as it is typed: how it repeats, or
// what to change.
export function RepeatsFields({ typed, type, read, isLocked }: { typed: TypedRepeats; type: (what: TypedRepeats) => void; read: EventRepeats | string | undefined; isLocked: boolean }) {
  const said = useId();
  const { every, endsBy, until, times } = typed;
  return (
    <div className="flex flex-col gap-2">
      <label className="field">
        <span>Repeats</span>
        <select value={every} onChange={(e) => type({ ...typed, every: e.target.value as TypedRepeats["every"] })} disabled={isLocked} className="select">
          {Object.entries(EVERY).map(([key, words]) => (
            <option key={key} value={key}>
              {words}
            </option>
          ))}
        </select>
      </label>
      {every !== "never" && (
        <div className="field-row">
          <label className="field">
            <span>It ends</span>
            <select value={endsBy} onChange={(e) => type({ ...typed, endsBy: e.target.value as TypedRepeats["endsBy"] })} disabled={isLocked} className="select">
              <option value="day">On a day</option>
              {/* Short, for a phone. The field beside it is "Times". */}
              <option value="times">After…</option>
            </select>
          </label>
          {endsBy === "day" ? (
            <label className="field">
              <span>Until</span>
              <input type="date" autoComplete="off" value={until} onChange={(e) => type({ ...typed, until: e.target.value })} readOnly={isLocked} aria-describedby={said} className="input" />
            </label>
          ) : (
            <label className="field">
              <span>Times</span>
              <input type="number" inputMode="numeric" autoComplete="off" value={times} onChange={(e) => type({ ...typed, times: e.target.value })} readOnly={isLocked} aria-describedby={said} className="input" />
            </label>
          )}
        </div>
      )}
      <p id={said} role="status" className="meta empty:hidden">
        {typeof read === "string" ? read : read && `${repeatsLines(read).join(". ")}.`}
      </p>
    </div>
  );
}
