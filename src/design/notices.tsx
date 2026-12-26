import { Component, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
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
