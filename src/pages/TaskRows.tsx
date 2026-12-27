import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Doc } from "../../convex/_generated/dataModel";
import { CalendarDot } from "../design/calendarUi";
import { Icon } from "../design/Icon";
import { useNow } from "../design/notices";
import { asAdded, doneText, dueText, everyText, isLate, seenText } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import type { ProjectView } from "./taskList";
import { useTicks, type ListName, type TaskRow } from "./taskTicks";

// What the lists of Tasks, a Project's page and the page of one Task share.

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
function whoText({ assignee, owner }: TaskRow, viewerId: string, list: ListName): string {
  if (!assignee) return "Anyone";
  if (assignee._id !== viewerId) return assignee.name;
  if (owner && owner._id !== viewerId) return `From ${owner.name}`;
  return list === "mine" ? "" : "You";
}

// What a Task on a board has more than one on a list: a button at the end of its
// line, what that opens under the line, and how it looks while a card is dragged.
export type Card = { button: ReactNode; below: ReactNode; mayMove: boolean; isDragged: boolean; drop?: "before" | "after" };

// One Task of a list: its tick, and all the rest as the way to its page. Where
// the tick is not the viewer's to set, its page says what they can do.
function TaskLine({ row, viewer, list, zone, card, onTick }: { row: TaskRow; viewer: Doc<"members">; list: ListName; zone: string; card?: Card; onTick: OnTick }) {
  const { held, undo } = useTicks();
  const now = useNow();
  const change = held.get(row._id);
  const isDone = change?.done ?? row.isDone;
  const inProject = list !== "mine" && list !== "everyone";
  const due = dueText(row, now, zone);
  // The heading of its group says "Late" or "Today" already. On the page of its
  // Project it is under that of its section.
  const when = !inProject && due === "Today" ? "" : `${due}${inProject && isLate(row, now, zone) ? " (late)" : ""}`;
  const details = [
    whoText(row, viewer._id, list),
    row.isDone ? doneText(row, now) : when,
    row.repeats ? everyText(row.repeats) : "",
    row.subtasksTotal > 0 ? `${row.subtasksDone} of ${row.subtasksTotal} subtasks` : "",
    row.hasNotes ? "Notes" : "",
    row.shownTo === "everyone" || inProject ? "" : seenText(row, viewer),
  ].filter(Boolean);
  const parts = (
    <>
      {row.tick === "allow" ? <TickBox title={row.title} isDone={isDone} onTick={onTick} /> : <span className="tick-gap" />}
      <Link to={`/tasks/task/${row._id}`} state={inProject ? { project: list } : undefined} className="task-link">
        <span dir="auto" className={`row-title ${isDone ? "done-text" : ""}`}>
          {row.title}
        </span>{" "}
        {row.project && !inProject && (
          <>
            <span className="meta subline">
              <CalendarDot calendar={row.project} /> <span dir="auto">{row.project.name}</span>
            </span>{" "}
          </>
        )}
        {details.length > 0 && <span className="meta subline">{details.join(" · ")}</span>}
      </Link>
      {change?.done && <UndoButton title={row.title} onUndo={() => undo(row._id)} />}
      {card?.button}
    </>
  );
  if (!card) {
    return (
      <li data-task={row._id} data-done={row.isDone} className="task-row">
        {parts}
      </li>
    );
  }
  return (
    <li data-task={row._id} data-done={row.isDone} data-grab={card.mayMove || undefined} data-dragged={card.isDragged || undefined} data-drop={card.drop} className="card compact board-card">
      <div className="task-row">{parts}</div>
      {card.below}
    </li>
  );
}

// The Tasks of a page with lists. `frame` goes around all of them, `rowsOf` gives
// those of its open or its done part as they stand there now, and `line` draws
// one.
export function useTaskRows(list: ListName, viewer: Doc<"members">, view: ProjectView = "list") {
  const { held, tick } = useTicks();
  const { frame, hasMoved } = useHasMoved(`${view} ${list}`);
  const here = [...held.values()].filter((change) => change.list === list);
  // Once for all of them: a browser takes its time to say it. And again with the
  // clock, because a device can come to another one.
  useNow();
  const zone = deviceTimeZone();
  return {
    frame,
    // A row that was just ticked stays in the part of the list where it stood: the
    // open ones are in the order in which they were added, as the backend has those
    // that are due alike, and the done ones have the last one first.
    rowsOf: (rows: TaskRow[], part: "open" | "done"): TaskRow[] => {
      const now = [...rows.filter((row) => !here.some((change) => change.row._id === row._id)), ...here.filter((change) => change.stoodIn === part).map((change) => change.row)];
      return part === "open" ? asAdded(now) : now.sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
    },
    line: (row: TaskRow, card?: Card) => <TaskLine key={row._id} row={row} viewer={viewer} list={list} zone={zone} card={card} onTick={(isTap) => tick(row, list, isTap && hasMoved(row._id))} />,
  };
}

// A tap this soon after a row came to its place, or was ticked by somebody else,
// was aimed at what was there before.
export const SETTLES_MS = 700;
// The boxes of two rows are further apart than this, in pixels: a row that moves
// by less cannot have come under a finger that was over another one.
const STAYS = 40;

// Says of a Task on the page whether it just moved or changed there. A list that
// was just opened or picked has nothing that did.
function useHasMoved(list: string) {
  const frame = useRef<HTMLDivElement>(null);
  const seen = useRef({ list, rows: new Map<string, { top: number; column: string | undefined; isDone: string | undefined; at: number }>() });
  // After every render: any row above one can have come or gone.
  useLayoutEffect(() => {
    const before = seen.current.list === list ? seen.current.rows : new Map<string, never>();
    const rows = [...(frame.current?.querySelectorAll<HTMLElement>("[data-task]") ?? [])].map((row) => {
      // Of a board: its scroll moves the columns, and no card in them.
      const column = row.closest<HTMLElement>("[data-section]")?.dataset.section;
      const now = { top: row.getBoundingClientRect().top + window.scrollY, column, isDone: row.dataset.done, at: before.size > 0 ? Date.now() : 0 };
      const was = before.get(row.dataset.task!);
      return [row.dataset.task!, was && was.isDone === now.isDone && was.column === now.column && Math.abs(was.top - now.top) < STAYS ? was : now] as const;
    });
    seen.current = { list, rows: new Map(rows) };
  });
  return { frame, hasMoved: (taskId: string) => Date.now() - (seen.current.rows.get(taskId)?.at ?? 0) < SETTLES_MS };
}
