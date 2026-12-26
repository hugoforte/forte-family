import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

// What the forms that change a Chore, a Reward, a Workout, a Program, an
// Observation, a Visit, a Medication, a report or an Event share when the record is
// changed elsewhere (by another Member, an Agent, the same Member on another device,
// or in Google Calendar) while one is open. The backend refuses a save of a version
// that is no longer the record's. So the form holds the record as it opened, says when
// the live one is no longer that, and starts again from the live one when the Member
// asks.

// One edit: the record as the form opened with it, the record as it is now,
// and how often the form was started again from that (loads). Key the form by
// loads, so each load starts it afresh.
export type Editing<T> = { opened: T; now: T; loads: number; load: () => void };
type What = "Chore" | "Reward" | "Workout" | "Program" | "Observation" | "Visit" | "Medication" | "report" | "list of values" | "Event";

// What came of a form that has closed, or of a field that saves at once: saved,
// or lost with what was typed.
export type Message = string | { lost: string };
export type Notify = (message: Message) => void;

// The message at the top of the page. A lost form can be far below it, where
// the message would go unseen, and took the focus with it; so the message
// takes the focus, which brings it into view, unless the Member is in another
// field. With takesFocus every message does, for a page on which what was
// pressed may go with any of them.
export function PageMessage({ message, takesFocus = false }: { message: Message | null; takesFocus?: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const lost = typeof message === "object" && message !== null;
  useEffect(() => {
    if ((lost || takesFocus) && (document.activeElement === null || document.activeElement === document.body)) ref.current?.focus();
  }, [message, lost, takesFocus]);
  if (!message) return null;
  return (
    <p ref={ref} role="status" tabIndex={-1} className={`form-msg status-msg ${lost ? "lost-msg" : ""}`}>
      {typeof message === "string" ? message : message.lost}
    </p>
  );
}

// Held by the record's place on the page, so a record that goes from there
// (deleted, marked done) takes its form along: notify then says so, in the
// words of `gone`.
export function useEditing<T extends { title: string }>(what: What, now: T, notify: Notify, gone = "left the list") {
  const [held, setHeld] = useState<{ opened: T; loads: number } | null>(null);
  const onLeave = useRef<(() => void) | null>(null);
  useEffect(() => {
    onLeave.current = held && (() => notify({ lost: `The ${what} ${held.opened.title} ${gone} while you were editing it. Your changes are not saved.` }));
  });
  useEffect(() => () => onLeave.current?.(), []);
  const editing: Editing<T> | null = held && { ...held, now, load: () => setHeld({ opened: now, loads: held.loads + 1 }) };
  return {
    editing,
    edit: () => setHeld({ opened: now, loads: 0 }),
    // At once, not at the next render: what the save wrote can take the
    // record from the page in that same render.
    stop: () => {
      onLeave.current = null;
      setHeld(null);
    },
  };
}

// For what holds the forms and can itself go from the page: a form closed
// because all of it went (another Member's was picked, the list loads anew)
// says nothing of its record, which is still there. A layout effect, since
// those of one update all run before a form's own effect says it was lost.
export function useNotifyWhileShown(notify: Notify, shown = true): Notify {
  const isShown = useRef(shown);
  useLayoutEffect(() => {
    isShown.current = shown;
    return () => {
      isShown.current = false;
    };
  }, [shown]);
  return (message) => {
    if (isShown.current || typeof message === "string") notify(message);
  };
}

// What stands between the Member and a save, just above Save: that the record
// was changed, with the record as it is now (children), or else the save's
// error. While a save runs, the live record may already be the one it wrote,
// so a change counts only once the save has answered. With onKeep, the form can
// also go on from the live record with what was typed.
export function SaveProblem({
  what,
  changed,
  pending,
  error,
  onLoad,
  onKeep,
  children,
}: {
  what: What;
  changed: boolean;
  pending: boolean;
  error: string | null;
  onLoad?: () => void;
  onKeep?: () => void;
  children: ReactNode;
}) {
  const nowId = useId();
  if (!changed || pending) return error && <p role="alert" className="form-msg alert-msg">{error}</p>;
  return (
    <div className="card warn">
      <p role="alert" className="meta">
        <strong className="row-title">This {what} was changed while you were editing it.</strong> Your changes are not saved.{" "}
        {onKeep ? "Put them on the current version, or load that one without them." : "Loading the current version replaces what you typed here."}
      </p>
      <div role="group" aria-labelledby={nowId} className="card compact">
        <p id={nowId} className="legend">
          The {what} as it is now
        </p>
        {children}
      </div>
      {onKeep && (
        <button type="button" onClick={onKeep} className="btn btn-secondary btn-block">
          Put my changes on it
        </button>
      )}
      <button type="button" onClick={onLoad} className="btn btn-secondary btn-block">
        Load the current version
      </button>
    </div>
  );
}

// Tops a form started again from the current version. It takes the focus,
// since the button that loaded it is gone. It hides, and stays, while the
// record has changed once more, so it never takes the focus again.
export function LoadedCurrent({ changed, hasMine = false }: { changed: boolean; hasMine?: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <p ref={ref} tabIndex={-1} hidden={changed} className="form-msg status-msg">
      {hasMine ? "This is the current version with your changes on it. Look at it, then save." : "This is the current version. Make your changes again, then save."}
    </p>
  );
}
