import { useEffect, useLayoutEffect, useRef } from "react";

// How long a sign-out waits for an answer.
const WAIT_MS = 30_000;

// Above the sign-in page, after the session ended before a save. Whoever is next
// may read it, so it does not name what was lost.
export function LostWithSession() {
  // The page before it may have been scrolled far down.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  return (
    <p role="alert" className="notice mt-4">
      Your session ended before what you wrote or marked was saved, so it is gone. Sign in to do it again.
    </p>
  );
}

// Asked at a sign-out that would lose what is typed in a form (openForms.tsx) or a
// change of a Dose, or that leaves an Event on its way. The page is hidden behind it
// from the tap on, and it never holds up the sign-out of a Member who walked away:
// with no answer it goes on by itself (ADR-0012).
export function UnsavedForms({ unsaved, isLost, what, onBack, onLose, onSignOut }: { unsaved: boolean; isLost: boolean; what: string; onBack: () => void; onLose: () => void; onSignOut: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);

  const lose = useRef(onLose);
  lose.current = onLose;
  useEffect(() => {
    const wait = setTimeout(() => lose.current(), WAIT_MS);
    return () => clearTimeout(wait);
  }, []);

  // Nothing is left to lose: a save that was under way is through.
  const signOut = useRef(onSignOut);
  signOut.current = onSignOut;
  useEffect(() => {
    if (!unsaved) signOut.current();
  }, [unsaved]);

  return (
    <main className="bare-main">
      <h1 ref={title} tabIndex={-1}>
        {isLost ? "Sign out without saving?" : "Sign out now?"}
      </h1>
      <p className="lede">
        {what} With no answer, you are signed out in {WAIT_MS / 1000} seconds{isLost && " and it is lost"}.
      </p>
      <button type="button" onClick={onBack} className="btn btn-primary btn-lg">
        Go back to it
      </button>
      <button type="button" onClick={onLose} className="btn btn-secondary btn-lg">
        {isLost ? "Sign out and lose it" : "Sign out"}
      </button>
    </main>
  );
}
