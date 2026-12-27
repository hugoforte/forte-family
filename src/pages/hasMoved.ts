import { useLayoutEffect, useRef } from "react";

// A tap this soon after a row came to its place, or was ticked by somebody else,
// was aimed at what was there before.
export const SETTLES_MS = 700;
// The boxes of two rows are further apart than this, in pixels: a row that moves
// by less cannot have come under a finger that was over another one.
const STAYS = 40;

// Says of a row to tick, which has its id in data-task or data-item and data-done,
// whether it just moved or changed on the page. A list that was just opened or
// picked has nothing that did.
export function useHasMoved(of: "task" | "item", list: string) {
  const frame = useRef<HTMLDivElement>(null);
  const seen = useRef({ list, rows: new Map<string, { top: number; column: string | undefined; isDone: string | undefined; at: number }>() });
  // After every render: any row above one can have come or gone.
  useLayoutEffect(() => {
    const before = seen.current.list === list ? seen.current.rows : new Map<string, never>();
    const rows = [...(frame.current?.querySelectorAll<HTMLElement>(`[data-${of}]`) ?? [])].map((row) => {
      const id = row.dataset[of]!;
      // Of a board: its scroll moves the columns, and no card in them.
      const column = row.closest<HTMLElement>("[data-section]")?.dataset.section;
      const now = { top: row.getBoundingClientRect().top + window.scrollY, column, isDone: row.dataset.done, at: before.size > 0 ? Date.now() : 0 };
      const was = before.get(id);
      return [id, was && was.isDone === now.isDone && was.column === now.column && Math.abs(was.top - now.top) < STAYS ? was : now] as const;
    });
    seen.current = { list, rows: new Map(rows) };
  });
  return { frame, hasMoved: (id: string) => Date.now() - (seen.current.rows.get(id)?.at ?? 0) < SETTLES_MS };
}
