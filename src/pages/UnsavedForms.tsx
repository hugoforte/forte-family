import { useEffect, useLayoutEffect, useRef } from "react";

// How long a sign-out waits for an answer.
const WAIT_MS = 30_000;

// Above the sign-in page, after the session ended before a save. Whoever is next
// may read it, so it names nothing of Health.
export function LostWithSession() {
  // The page before it may have been scrolled far down.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  return (
    <p role="alert" className="notice mt-4">
      Your session ended before what you wrote was saved, so it is gone. Sign in to write it again.
    </p>
  );
}

// Asked at a sign-out that would lose what is typed in a form of Health. The
// page is hidden behind it from the tap on, and it never holds up the sign-out
// of a Member who walked away: with no answer it goes on by itself (ADR-0012).
export function UnsavedForms({ unsaved, what, onBack, onLose, onSignOut }: { unsaved: boolean; what: string; onBack: () => void; onLose: () => void; onSignOut: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);

  const lose = useRef(onLose);
  lose.current = onLose;
  useEffect(() => {
    const wait = setTimeout(() => lose.current(), WAIT_MS);
    return () => clearTimeout(wait);
  }, []);

  // Nothing is left to lose: the Member let it go, or a save that was under way
  // is through. By now the browser does not ask about it either.
  const signOut = useRef(onSignOut);
  signOut.current = onSignOut;
  useEffect(() => {
    if (!unsaved) signOut.current();
  }, [unsaved]);

  return (
    <main className="bare-main">
      <h1 ref={title} tabIndex={-1}>
        Sign out without saving?
      </h1>
      <p className="lede">What you wrote about {what} is not saved. With no answer, you are signed out in {WAIT_MS / 1000} seconds and it is lost.</p>
      <button type="button" onClick={onBack} className="btn btn-primary btn-lg">
        Go back to it
      </button>
      <button type="button" onClick={onLose} className="btn btn-secondary btn-lg">
        Sign out and lose it
      </button>
    </main>
  );
}
