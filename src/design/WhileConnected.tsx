import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useIsLost } from "./healthUi";

// How long a page can go unlooked at, or a device sleep, before what it shows
// is asked for anew.
const SLEPT = 30_000;
const TICK = 5_000;

// Around what others share. Without a connection a page cannot know that a
// share was stopped, so it shows nothing of it until it could ask again. What is
// in here asks anew each time it comes back (useAsked).
export function WhileConnected({ children }: { children: ReactNode }) {
  const isOffline = useIsOffline();
  const woke = useWoke();
  if (isOffline) {
    return (
      <p role="status" className="form-msg status-msg lost-msg">
        No connection. What others share with you is shown again once there is one.
      </p>
    );
  }
  return <Fragment key={woke}>{children}</Fragment>;
}

// Whether there is no connection, as far as the page or the device knows: the device often
// knows long before the connection is given up.
export function useIsOffline(): boolean {
  const isLost = useIsLost();
  const hasNetwork = useSyncExternalStore(onNetwork, () => navigator.onLine);
  return isLost || !hasNetwork;
}

// A number for the queries in there. Convex's client gives a query that it was
// asked before the answer it kept, for a moment after a reconnection too, and
// has none for one it never was.
export function useAsked(): number {
  return useState(() => Date.now())[0];
}

function onNetwork(changed: () => void) {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
}

// Counts how often the page came back after it was out of sight, or the device
// asleep, for a while.
function useWoke(): number {
  const [woke, setWoke] = useState(0);
  useEffect(() => {
    let last = Date.now();
    const look = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - last > SLEPT) setWoke((n) => n + 1);
      last = now;
    };
    const timer = setInterval(look, TICK);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);
  return woke;
}
