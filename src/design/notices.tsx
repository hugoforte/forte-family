import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ConvexError } from "convex/values";
import { userMessage, whatFailed } from "../lib/errors";
import { LoadAgainButton } from "../pages/LoadAgain";
import { OldState } from "./lastAnswer";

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
    return this.state.error ? <p role="alert" className="refusal">{userMessage(this.state.error)}</p> : <OldState>{this.props.children}</OldState>;
  }
}

type Failed = { error: unknown; tries: number; at: string };

// Around the pages, inside the menu: one that fails leaves the menu and every form that
// waits elsewhere, and what it says goes when another page is opened. `at` is where the app
// stands. Not a key, which would make a page anew at each step to another address of its own.
// `isApp` around the menu too, for what fails outside of the pages.
class PageBoundary extends Component<{ at: string; isApp: boolean; children: ReactNode }, Failed> {
  state: Failed = { error: null, tries: 0, at: this.props.at };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  static getDerivedStateFromProps({ at }: { at: string }, state: Failed) {
    return at === state.at ? null : { error: null, tries: 0, at };
  }

  render() {
    const { error, tries } = this.state;
    if (!error) return this.props.children;
    // React makes it anew each time that the page fails, so a screen reader says it again.
    return <PageFailed error={error} isApp={this.props.isApp} isAgain={tries > 0} onAgain={() => this.setState({ error: null, tries: tries + 1 })} />;
  }
}

export function KeepMenu({ isApp = false, children }: { isApp?: boolean; children: ReactNode }) {
  return (
    <PageBoundary at={useLocation().key} isApp={isApp}>
      {children}
    </PageBoundary>
  );
}

// An app that stayed open may ask for what a newer backend does not have any more, and no
// try helps then.
const NEWER = "load the page again: there may be a newer version of the app.";
const ofPage = (isAgain: boolean) => `Something went wrong on our side. Try again in a moment, or open another page.${isAgain ? ` If it keeps failing, save what you wrote on other pages. Then ${NEWER}` : ""}`;
const ofApp = (isAgain: boolean) => `Something went wrong on our side. Try again in a moment.${isAgain ? ` If it keeps failing, ${NEWER}` : ""}`;

function PageFailed({ error, isApp, isAgain, onAgain }: { error: unknown; isApp: boolean; isAgain: boolean; onAgain: () => void }) {
  const said = useRef<HTMLParagraphElement>(null);
  // What had the focus went with the page, or with the button of the last try.
  useEffect(() => {
    const at = document.activeElement;
    if (at === null || at === document.body || at === said.current?.closest("main")) said.current?.focus();
  }, []);
  const words = (
    <>
      <p ref={said} role="alert" tabIndex={-1} className="refusal">
        {error instanceof ConvexError ? userMessage(error) : isApp ? ofApp(isAgain) : ofPage(isAgain)}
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
      {isAgain && !(error instanceof ConvexError) && <LoadAgainButton />}
    </>
  );
  if (isApp) {
    return (
      <main tabIndex={-1} className="bare-main">
        <h1>The app can&apos;t be shown now</h1>
        {words}
      </main>
    );
  }
  return (
    <section className="page gap-3">
      <div className="page-head">
        <h1>This page can&apos;t be shown now</h1>
      </div>
      {words}
    </section>
  );
}

// One part of a page that is about several Areas. A part the backend refuses,
// as it does with a ConvexError for an Area a Parent turned Off for this
// Member, is left out. One that fails says so, and the rest of the page stays.
// `again` shows the part anew, so that it asks once more. With `closesPage` the part is of
// the page's own Area: what refuses it closes the page, which says the reason.
export class PagePart extends Component<{ what: string; failed: (message: ReactNode, again: () => void) => ReactNode; closesPage?: boolean; children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown) {
    if (!(error instanceof ConvexError)) console.error(`${this.props.what} could not load: ${whatFailed(error)}`);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (error instanceof ConvexError) {
      if (this.props.closesPage) throw error;
      return null;
    }
    return this.props.failed(<p role="alert" className="refusal">{this.props.what} could not load.</p>, () => this.setState({ error: null }));
  }
}

// What a section of a page says in the place of its list, under its own heading.
export const orAgain = (message: ReactNode, again: () => void) => (
  <>
    {message}
    <button type="button" onClick={again} className="btn btn-secondary">
      Try again
    </button>
  </>
);

// A notice that cannot load, such as when production's Convex functions are
// older than this page, shows nothing rather than taking every page down.
export class ShowNothingOnError extends Component<{ what: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`The ${this.props.what} could not load: ${whatFailed(error)}`);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
