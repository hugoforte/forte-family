import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { NO_SECTION } from "../lib/tasks";
import { useBoardDrag } from "./boardDrag";
import { SETTLES_MS } from "./hasMoved";
import type { Project } from "./openProject";
import { inText, type Moves, type Place } from "./taskMoves";
import type { Card } from "./TaskRows";
import { useTicks, type TaskRow } from "./taskTicks";

// A Project as columns, one for each section, side by side and wider than a phone.
// A card moves with its "Move" button, by keyboard and by tap, and with a mouse it
// can be dragged too.

type Part = { id: string; name: string; tasks: TaskRow[] };
type Props = { project: Project; parts: Part[]; line: (row: TaskRow, card?: Card) => ReactNode; moves: Moves };
type With = "key" | "tap" | "drag";

// The least size of a button, so the next one is at least as far away.
const TARGET_PX = 44;

export function Board({ project, parts, line, moves }: Props) {
  const { held } = useTicks();
  const board = useRef<HTMLDivElement>(null);
  // The card with its buttons open, one at a time.
  const [openId, setOpen] = useState<string | null>(null);
  const follow = useFollow(board, moves.isMoving);
  const { drag, onPointerDown } = useBoardDrag(board, (taskId, place) => {
    const row = project.tasks.find(({ _id }) => _id === taskId);
    if (row) move(row, place, "drag");
  });

  // The second tap of two in a hurry is for "Up" or "Down" again, or for nothing.
  // Where the page is too short to scroll along with the card, it is another button
  // that came under the finger, or another card. A tap at another place was aimed.
  const tapped = useRef({ at: 0, x: 0, y: 0 });
  function onClickCapture(e: MouseEvent) {
    const { at, x, y } = tapped.current;
    if (e.detail === 0 || Date.now() - at >= SETTLES_MS || Math.hypot(e.clientX - x, e.clientY - y) >= TARGET_PX) return;
    if ((e.target as Element).closest("[data-steps]")) return;
    e.preventDefault();
    e.stopPropagation();
  }

  // Up and down say no section: when somebody moved the Task to another one
  // meanwhile, it is not taken back out of it.
  function move(row: TaskRow, { sectionId, beside }: Place, how: With) {
    const isLeaving = sectionId !== undefined && sectionId !== (row.sectionId ?? "");
    follow(row._id, how, !isLeaving);
    if (isLeaving) setOpen(null);
    void moves.move(row, isLeaving ? { sectionId, beside } : { beside });
  }
  function press(row: TaskRow, place: Place, e: MouseEvent) {
    const isTap = e.detail > 0;
    if (isTap) tapped.current = { at: Date.now(), x: e.clientX, y: e.clientY };
    move(row, place, isTap ? "tap" : "key");
  }

  const isOpen = (row: TaskRow) => !(held.get(row._id)?.done ?? row.isDone);
  return (
    <div ref={board} data-dragging={drag !== null || undefined} onPointerDown={onPointerDown} onClickCapture={onClickCapture} onDragStart={(e) => e.preventDefault()} className="board">
      {parts.map((part) => (
        <div key={part.id} data-section={part.id} data-drop={part.tasks.length === 0 && drag?.place?.sectionId === part.id ? "in" : undefined} className="card secondary board-col">
          <div className="section-head">
            <h2 dir="auto" tabIndex={-1}>{part.name}</h2>
            <span className="meta">{part.tasks.filter(isOpen).length} open</span>
          </div>
          {part.tasks.length === 0 && <p className="meta">Nothing here.</p>}
          <ul aria-label={part.name} className="cards">
            {part.tasks.map((row, i) => {
              // One that was just ticked has "Undo" in the place of this.
              const mayMove = row.mayMove && !held.has(row._id);
              const beside = drag?.place?.beside;
              return line(row, {
                mayMove,
                isDragged: drag?.taskId === row._id,
                drop: beside?.taskId === row._id ? beside.side : undefined,
                button: mayMove && (
                  <button type="button" data-move aria-expanded={openId === row._id} aria-label={`Move: ${row.title}`} onClick={() => setOpen(openId === row._id ? null : row._id)} className="btn btn-quiet btn-accent">
                    Move
                  </button>
                ),
                below: mayMove && openId === row._id && (
                  <MoveTo row={row} above={part.tasks[i - 1]} under={part.tasks[i + 1]} sections={project.sections} onMove={(place, e) => press(row, place, e)} onClose={() => setOpen(null)} />
                ),
              });
            })}
          </ul>
          <SortByDay project={project} part={part} moves={moves} />
        </div>
      ))}
    </div>
  );
}

type MoveToProps = { row: TaskRow; above?: TaskRow; under?: TaskRow; sections: { id: string; name: string }[]; onMove: (place: Place, e: MouseEvent) => void; onClose: () => void };
function MoveTo({ row, above, under, sections, onMove, onClose }: MoveToProps) {
  const others = [{ id: "", name: NO_SECTION }, ...sections].filter(({ id }) => id !== (row.sectionId ?? ""));
  // At its end a button stays, so that the focus does.
  const step = (name: string, beside: Place["beside"]) => (
    <button type="button" aria-disabled={beside === undefined} onClick={(e) => beside && onMove({ beside }, e)} className="btn btn-secondary">
      {name}
    </button>
  );
  return (
    <div
      role="group"
      aria-label={`Move “${row.title}”`}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.currentTarget.closest("[data-task]")?.querySelector<HTMLElement>("[data-move]")?.focus();
        onClose();
      }}
      className="board-move"
    >
      <div data-steps className="chips">
        {step("Up", above && { taskId: above._id, side: "before" })}
        {step("Down", under && { taskId: under._id, side: "after" })}
      </div>
      {sections.length > 0 && (
        <>
          <p aria-hidden="true" className="meta">Move to</p>
          <div className="chips">
            {others.map(({ id, name }) => (
              <button key={id} type="button" dir="auto" aria-label={`Move to ${name}`} onClick={(e) => onMove({ sectionId: id }, e)} className="btn btn-secondary">
                {name}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// The way back from an order that somebody gave the section, on the list too, where a
// new due day moves nothing either then. It is gone once it is pressed: the focus
// goes to the heading beside it.
export function SortByDay({ project, part, moves }: { project: Project; part: Part; moves: Moves }) {
  // No orders: this page was open when an older backend came back.
  if (project.change !== "allow" || !project.orders?.some(({ sectionId }) => sectionId === part.id)) return null;
  function press(button: HTMLElement) {
    if (!window.confirm(`Sort the Tasks ${inText(part.name)} by due day? The order that they were given is lost, for everyone.`)) return;
    button.parentElement?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    void moves.sortByDay(part);
  }
  return (
    <button type="button" aria-label={`Sort the Tasks ${inText(part.name)} by due day`} onClick={(e) => press(e.currentTarget)} className="btn btn-quiet btn-inline">
      Sort by due day
    </button>
  );
}

// Where the eyes and the focus are after a move. A card that goes to another column
// is drawn anew there, so the focus has to be put back on it: a keyboard goes along,
// and a finger stays where it is, for the next card. One that goes up or down stays
// under the finger, and the others go past it, so that a second tap is for the same
// one. One that was dragged is under the mouse already.
function useFollow(board: { current: HTMLElement | null }, isMoving: boolean) {
  const now = useRef<{ taskId: string; how: With; wasSent: boolean; top?: number } | null>(null);
  const cardOf = (taskId: string) => [...(board.current?.querySelectorAll<HTMLElement>("[data-task]") ?? [])].find((card) => card.dataset.task === taskId);

  // After every render, until the move is saved: one that is refused goes back.
  useLayoutEffect(() => {
    const one = now.current;
    if (!one) return;
    const card = cardOf(one.taskId);
    if (card && one.top !== undefined && card.getBoundingClientRect().top !== one.top) {
      window.scrollBy(0, card.getBoundingClientRect().top - one.top);
      one.top = undefined;
    }
    if (document.activeElement === document.body) card?.querySelector<HTMLElement>("[data-move]")?.focus({ preventScroll: one.how !== "key" });
    if (isMoving) one.wasSent = true;
    else if (one.wasSent) now.current = null;
  });

  return (taskId: string, how: With, stays: boolean) => {
    now.current = { taskId, how, wasSent: false, ...(stays && how !== "drag" && { top: cardOf(taskId)?.getBoundingClientRect().top }) };
  };
}
