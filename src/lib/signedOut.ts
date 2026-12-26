import { useSyncExternalStore } from "react";

// A device that Members share: once one signs out, no page of theirs may stay
// in sight. The page they sign out on goes away (AppShell). Two kinds can
// stay: another tab, and a page the browser kept whole and brings back with
// the back button. Each finds here that someone signed out since it loaded,
// and App.tsx then hides everything and loads the app anew.

// When the last Member signed out on this device: a time, and not who.
export const SIGNED_OUT_KEY = "forteFamily.signedOut";

function lastSignOut(): string | null {
  try {
    return localStorage.getItem(SIGNED_OUT_KEY);
  } catch {
    // A browser may block storage. Then only the page itself goes away.
    return null;
  }
}

// To be called once the session is gone from this device: a tab that loads
// anew while it is still there would sign the Member in again.
export function rememberSignOut(): void {
  try {
    localStorage.setItem(SIGNED_OUT_KEY, String(Date.now()));
  } catch (err) {
    console.error("Could not tell the other tabs about the sign-out", err);
  }
}

const atLoad = lastSignOut();
let signedOut = false;

// Looks again only when the page may have been out of sight or another tab
// wrote it, so the page someone signs out on does not load anew under them.
function subscribe(listener: () => void): () => void {
  const look = () => {
    if (signedOut || lastSignOut() === atLoad) return;
    signedOut = true;
    listener();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === SIGNED_OUT_KEY || event.key === null) look();
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) look();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", onPageShow);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", onPageShow);
  };
}

// Whether someone signed out on this device since this page loaded.
export function useSignedOutSince(): boolean {
  return useSyncExternalStore(subscribe, () => signedOut);
}

export function loadAnew(): void {
  window.location.reload();
}
