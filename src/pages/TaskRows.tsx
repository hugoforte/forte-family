import { Link } from "react-router-dom";
import type { Doc } from "../../convex/_generated/dataModel";
import { Icon } from "../design/Icon";
import { doneText, dueText, seenText } from "../lib/tasks";
import { useTicks, type TaskRow } from "./taskTicks";

// What the list of Tasks and the page of one share.

// A box of its own to tick, as large as a thumb, so that a tap beside it never
// finishes anything. isTap is false for a key: the focus moves along with a row,
// and a finger does not.
type OnTick = (isTap: boolean) => void;
export function TickBox({ title, isDone, onTick }: { title: string; isDone: boolean; onTick: OnTick }) {
  return (
    <button type="button" role="checkbox" aria-checked={isDone} aria-label={`Done: ${title}`} onClick={(e) => onTick(e.detail > 0)} className="tick">
      <span className="tick-mark">{isDone && <Icon name="check" />}</span>
    </button>
  );
}

// It is gone once it is pressed: the focus goes to the box of its Task.
export function UndoButton({ title, onUndo }: { title: string; onUndo: () => void }) {
  function press(button: HTMLElement) {
    button.closest("[data-task]")?.querySelector<HTMLElement>("[role=checkbox]")?.focus({ preventScroll: true });
    onUndo();
  }
  return (
    <button type="button" aria-label={`Undo: ${title}`} onClick={(e) => press(e.currentTarget)} className="btn btn-quiet btn-accent">
      Undo
    </button>
  );
}

// What did not come of a tick. Last on its page, where it stays in sight at the
// bottom of the screen and moves no row from under the next tap.
export function TickProblem() {
  const { problem } = useTicks();
  if (!problem) return null;
  return (
    <div className="tick-problem">
      <p role="alert" className="form-msg alert-msg">{problem}</p>
    </div>
  );
}

// Whose it is to do, when it is not the viewer's own.
function whoText({ assignee, owner }: TaskRow, viewerId: string, isMine: boolean): string {
  if (!assignee) return "Anyone";
  if (assignee._id !== viewerId) return assignee.name;
  if (owner && owner._id !== viewerId) return `From ${owner.name}`;
  return isMine ? "" : "You";
}

// One Task of a list: its tick, and all the rest as the way to its page. Where
// the tick is not the viewer's to set, its page says what they can do.
export function TaskLine({ row, viewer, isMine, now, zone, onTick }: { row: TaskRow; viewer: Doc<"members">; isMine: boolean; now: number; zone: string; onTick: OnTick }) {
  const { held, undo } = useTicks();
  const change = held.get(row._id);
  const isDone = change?.done ?? row.isDone;
  const due = dueText(row, now, zone);
  const details = [
    whoText(row, viewer._id, isMine),
    // The heading of its group says "Today" already.
    ...(row.isDone ? [doneText(row, now)] : [due === "Today" ? "" : due]),
    row.subtasksTotal > 0 ? `${row.subtasksDone} of ${row.subtasksTotal} subtasks` : "",
    row.hasNotes ? "Notes" : "",
    row.shownTo === "everyone" ? "" : seenText(row, viewer),
  ].filter(Boolean);
  return (
    <li data-task={row._id} data-done={row.isDone} className="task-row">
      {row.tick === "allow" ? <TickBox title={row.title} isDone={isDone} onTick={onTick} /> : <span className="tick-gap" />}
      <Link to={`/tasks/task/${row._id}`} className="task-link">
        <span dir="auto" className={`row-title ${isDone ? "done-text" : ""}`}>
          {row.title}
        </span>{" "}
        {details.length > 0 && <span className="meta subline">{details.join(" · ")}</span>}
      </Link>
      {change?.done && <UndoButton title={row.title} onUndo={() => undo(row._id)} />}
    </li>
  );
}
