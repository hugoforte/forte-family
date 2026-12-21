import { Component, useEffect, useState, type ReactNode } from "react";
import { userMessage } from "../lib/errors";

// The time, read again every minute and whenever the tab comes back into
// view, so a tab left open for days shows a notice once it is due.
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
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
    return this.state.error ? <p role="alert" className="text-stone-700">{userMessage(this.state.error)}</p> : this.props.children;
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
