import { useId } from "react";
import { EVERY_NAMES, KEPT_DONE, ruleFor, TASK_EVERY, type TaskEvery } from "../../convex/lib/taskRepeats";
import { useNow } from "../design/notices";
import { comingText, dueOf } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import type { Task, TypedTask } from "./openTask";

type Typed = Pick<TypedTask, "day" | "time" | "every" | "fromDone">;

// What the fields say of how it repeats, as the backend takes it; null for not at
// all. The time zone stays that of the Task that is open.
export const repeatsOf = ({ every, fromDone }: Typed, zone: string, opened: Task | null) =>
  every === "" ? null : { every, from: fromDone ? ("done" as const) : ("due" as const), timeZone: opened?.repeats?.timeZone ?? zone };

// How a Task repeats, with the days that come of it before it is saved.
export function RepeatFields({ typed, opened, onChange, disabled }: { typed: Typed; opened: Task | null; onChange: (what: Partial<Typed>) => void; disabled: boolean }) {
  const now = useNow();
  const id = useId();
  const zone = deviceTimeZone();
  const repeats = repeatsOf(typed, zone, opened);

  function coming(): string {
    const due = typed.day ? dueOf(typed, zone, opened ?? undefined) : {};
    if (due.dueDay === undefined) return "A Task that repeats needs a due day: pick one above.";
    return comingText(ruleFor(repeats!, due, opened?.repeats && { rule: opened.repeats, dueDay: opened.dueDay }), due, now, zone);
  }

  return (
    <div className="flex flex-col gap-1">
      <label className="field">
        <span>Repeats</span>
        <select value={typed.every} onChange={(e) => onChange({ every: e.target.value as TaskEvery | "" })} disabled={disabled} aria-describedby={repeats ? id : undefined} className="select">
          <option value="">Never</option>
          {TASK_EVERY.map((every) => (
            <option key={every} value={every}>
              {EVERY_NAMES[every]}
            </option>
          ))}
        </select>
      </label>
      {repeats && (
        <>
          <label className="check">
            <input type="checkbox" checked={typed.fromDone} onChange={(e) => onChange({ fromDone: e.target.checked })} disabled={disabled} />
            Count from the day it is done, not from the due day
          </label>
          <p id={id} aria-live="polite" className="meta">
            {coming()} The last {KEPT_DONE} done ones stay.
          </p>
        </>
      )}
    </div>
  );
}
