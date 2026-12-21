import { Component, useEffect, useState, type ReactNode } from "react";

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
