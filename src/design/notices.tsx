import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ConvexError } from "convex/values";
import { userMessage } from "../lib/errors";

// The time, read again every minute and whenever the tab comes back into
// view, so a tab left open for days shows a notice once it is due. Read again
// too when `news` changes: what it says can be of a moment ago, and later than
// the last minute.
export function useNow(news = ""): number {
  const [now, setNow] = useState(() => Date.now());
  useLayoutEffect(() => {
    if (news !== "") setNow(Date.now());
  }, [news]);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}

// A page whose data the backend refuses, such as an Area a Parent turned Off
// for this Member, says why instead of taking every page down.
export class ShowErrorMessage extends Component<{ children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  render() {
    return this.state.error ? <p role="alert" className="refusal">{userMessage(this.state.error)}</p> : this.props.children;
  }
}

type Failed = { error: unknown; at: string };

// Around the pages, inside the menu: one that fails leaves the menu and every form that
// waits elsewhere, and what it says goes when another page is opened. `at` is where the app
// stands. Not a key, which would make a page anew at each step to another address of its own.
class PageBoundary extends Component<{ at: string; children: ReactNode }, Failed> {
  state: Failed = { error: null, at: this.props.at };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  static getDerivedStateFromProps({ at }: { at: string }, state: Failed) {
    return at === state.at ? null : { error: null, at };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    // React makes it anew each time that the page fails, so a screen reader says it again.
    return <PageFailed error={error} onAgain={() => this.setState({ error: null })} />;
  }
}

export function KeepMenu({ children }: { children: ReactNode }) {
  return <PageBoundary at={useLocation().key}>{children}</PageBoundary>;
}

function PageFailed({ error, onAgain }: { error: unknown; onAgain: () => void }) {
  const said = useRef<HTMLParagraphElement>(null);
  // What had the focus went with the page, or with the button of the last try.
  useEffect(() => {
    const at = document.activeElement;
    if (at === null || at === document.body || at === said.current?.closest("main")) said.current?.focus();
  }, []);
  return (
    <section className="page gap-3">
      <div className="page-head">
        <h1>This page can&apos;t be shown now</h1>
      </div>
      <p ref={said} role="alert" tabIndex={-1} className="refusal">
        {error instanceof ConvexError ? userMessage(error) : "Something went wrong on our side. Try again in a moment, or open another page."}
      </p>
      <button
        type="button"
        onClick={(e) => {
          e.currentTarget.closest("main")?.focus();
          onAgain();
        }}
        className="btn btn-primary btn-lg"
      >
        Try again
      </button>
    </section>
  );
}

// One part of a page that is about several Areas. A part the backend refuses,
// as it does with a ConvexError for an Area a Parent turned Off for this
// Member, is left out. One that fails says so, and the rest of the page stays.
// `again` shows the part anew, so that it asks once more.
export class PagePart extends Component<{ what: string; failed: (message: ReactNode, again: () => void) => ReactNode; children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown) {
    if (!(error instanceof ConvexError)) console.error(`${this.props.what} could not load:`, error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (error instanceof ConvexError) return null;
    return this.props.failed(<p role="alert" className="refusal">{this.props.what} could not load.</p>, () => this.setState({ error: null }));
  }
}

// A notice that cannot load, such as when production's Convex functions are
// older than this page, shows nothing rather than taking every page down.
export class ShowNothingOnError extends Component<{ what: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`The ${this.props.what} could not load:`, error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
