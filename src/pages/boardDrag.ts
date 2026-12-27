import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { Place } from "./taskMoves";

// Dragging a card on the board, with a mouse alone: a finger that drags scrolls the
// page. It is a second way to what the "Move" button of each card does.

// A click that shakes is no drag.
const STARTS = 6;
// So near to an edge the board or the page moves along, by so much a frame.
const EDGE = 56;
const STEP = 14;

// `place` is where the card goes if it is let go now, and null where it stays.
export type Drag = { taskId: string; place: Place | null };

// Above the first card in the column that has its middle under the mouse, or below
// the last one.
function placeAt(taskId: string, x: number, y: number): Place | null {
  const column = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-section]");
  if (!column) return null;
  const cards = [...column.querySelectorAll<HTMLElement>("[data-task]")];
  const own = cards.findIndex((card) => card.dataset.task === taskId);
  const others = cards.filter((_, i) => i !== own);
  const under = others.findIndex((card) => {
    const { top, height } = card.getBoundingClientRect();
    return y < top + height / 2;
  });
  const at = under < 0 ? others.length : under;
  // Between the two that it stands between now.
  if (at === own) return null;
  const other = others[at] ?? others.at(-1);
  return { sectionId: column.dataset.section!, ...(other && { beside: { taskId: other.dataset.task!, side: others[at] ? "before" : "after" } }) };
}

const by = (at: number, start: number, end: number) => (at < start + EDGE ? -STEP : at > end - EDGE ? STEP : 0);

export function useBoardDrag(board: RefObject<HTMLElement | null>, onDrop: (taskId: string, place: Place) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  function onPointerDown(e: ReactPointerEvent<HTMLElement>) {
    const taskId = (e.target as Element).closest<HTMLElement>("[data-grab]")?.dataset.task;
    if (!taskId || e.pointerType !== "mouse" || e.button !== 0) return;
    stop.current?.();
    // A finger on the glass meanwhile is none of the drag's.
    const isOwn = (event: PointerEvent) => event.pointerId === e.pointerId;
    const start = { x: e.clientX, y: e.clientY };
    let at = start;
    let now: Drag | null = null;
    // With Escape. The button is still down then, and a click comes when it goes up.
    let isOff = false;
    let frame = 0;
    const listening = new AbortController();
    const { signal } = listening;

    const look = () => {
      const next = { taskId, place: placeAt(taskId, at.x, at.y) };
      if (now && JSON.stringify(now) === JSON.stringify(next)) return;
      now = next;
      setDrag(next);
    };
    const follow = () => {
      const box = board.current?.getBoundingClientRect();
      if (box) board.current!.scrollLeft += by(at.x, box.left, box.right);
      window.scrollBy(0, by(at.y, 0, window.innerHeight));
      look();
      frame = requestAnimationFrame(follow);
    };
    const end = () => {
      listening.abort();
      cancelAnimationFrame(frame);
      stop.current = null;
      setDrag(null);
    };
    stop.current = end;

    window.addEventListener(
      "pointermove",
      (move) => {
        if (!isOwn(move)) return;
        // It went up where the page does not hear of it: over a menu of the system.
        if ((move.buttons & 1) === 0) return end();
        if (isOff) return;
        at = { x: move.clientX, y: move.clientY };
        if (now) look();
        else if (Math.hypot(at.x - start.x, at.y - start.y) >= STARTS) follow();
      },
      { signal },
    );
    window.addEventListener(
      "pointerup",
      (up) => {
        if (!isOwn(up)) return;
        const last = now;
        end();
        if (!last) return;
        // The click that ends a drag opens nothing.
        const swallow = (click: Event) => {
          click.preventDefault();
          click.stopPropagation();
        };
        window.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
        if (last.place && !isOff) drop.current(taskId, last.place);
      },
      { signal },
    );
    window.addEventListener("pointercancel", (off) => isOwn(off) && end(), { signal });
    window.addEventListener(
      "keydown",
      (key) => {
        if (key.key !== "Escape") return;
        isOff = true;
        cancelAnimationFrame(frame);
        setDrag(null);
      },
      { signal },
    );
  }

  return { drag, onPointerDown };
}
