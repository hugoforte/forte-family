import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { secondary } from "./choresUi";

// What the forms that change a Chore, a Reward or a Workout share when
// someone else changes the record while one is open. The backend refuses a
// save of a version that is no longer the record's. So the form holds the
// record as it opened, says when the live one is no longer that, and starts
// again from the live one when the Member asks.

// One edit: the record as the form opened with it, the record as it is now,
// and how often the form was started again from that (loads). Key the form by
// loads, so each load starts it afresh.
export type Editing<T> = { opened: T; now: T; loads: number; load: () => void };
type What = "Chore" | "Reward" | "Workout";

// Held by the record's place in its list, so a record that leaves the list
// (deleted, marked done) takes its form along: notify then says so.
export function useEditing<T extends { title: string }>(what: What, now: T, notify: (message: string) => void) {
  const [held, setHeld] = useState<{ opened: T; loads: number } | null>(null);
  const onLeave = useRef<(() => void) | null>(null);
  useEffect(() => {
    onLeave.current = held && (() => notify(`The ${what} ${held.opened.title} left the list while you were editing it. Your changes are not saved.`));
  });
  useEffect(() => () => onLeave.current?.(), []);
  const editing: Editing<T> | null = held && { ...held, now, load: () => setHeld({ opened: now, loads: held.loads + 1 }) };
  return { editing, edit: () => setHeld({ opened: now, loads: 0 }), stop: () => setHeld(null) };
}

// What stands between the Member and a save, just above Save: that someone
// else changed the record, with the record as it is now (children), or else
// the save's error. While a save runs, the live record may already be the one
// it wrote, so a change counts only once the save has answered.
export function SaveProblem({
  what,
  changed,
  pending,
  error,
  onLoad,
  children,
}: {
  what: What;
  changed: boolean;
  pending: boolean;
  error: string | null;
  onLoad?: () => void;
  children: ReactNode;
}) {
  const nowId = useId();
  if (!changed || pending) return error && <p role="alert" className="text-sm text-red-700">{error}</p>;
  return (
    <div className="space-y-3 rounded-lg bg-amber-100 p-3 text-amber-900">
      <p role="alert" className="text-sm">
        <strong className="font-medium">Someone else changed this {what} while you were editing it.</strong> Your changes are not saved. Loading the current version replaces what you typed here.
      </p>
      <div role="group" aria-labelledby={nowId} className="space-y-2 rounded-md bg-white p-3 text-stone-900">
        <p id={nowId} className="text-sm font-medium">
          The {what} as it is now
        </p>
        {children}
      </div>
      <button type="button" onClick={onLoad} className={`${secondary} w-full bg-white text-stone-900`}>
        Load the current version
      </button>
    </div>
  );
}

// Tops a form started again from the current version. It takes the focus,
// since the button that loaded it is gone. It hides, and stays, while the
// record has changed once more, so it never takes the focus again.
export function LoadedCurrent({ changed }: { changed: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <p ref={ref} tabIndex={-1} hidden={changed} className="text-sm text-brand-700">
      This is the current version. Make your changes again, then save.
    </p>
  );
}
