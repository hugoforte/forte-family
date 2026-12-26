import { useSyncExternalStore } from "react";

// A device that Members share: once one signs out, no page of theirs may stay
// in sight. The page they sign out on goes away (AppShell). Two kinds can
// stay: another tab, and a page the browser kept whole and brings back with
// the back button. Each finds here that someone signed out since it loaded,
// and App.tsx then hides everything and loads the app anew. What keeps the
// Member from being signed in again after that is in endedSession.ts.

// When the last Member signed out on this device: a time, and not who.
export const SIGNED_OUT_KEY = "forteFamily.signedOut";

// Tells the open tabs also when storage is full or blocked. One channel for
// the page, both to tell and to hear: it does not hear itself.
const tabs = new BroadcastChannel(SIGNED_OUT_KEY);

// Undefined when the browser does not let the page look.
export function lastSignOut(): string | null | undefined {
  try {
    return localStorage.getItem(SIGNED_OUT_KEY);
  } catch {
    return undefined;
  }
}

// To be called once the session is gone from this device: a tab that loads
// anew while it is still there would sign the Member in again.
export function rememberSignOut(): void {
  tabs.postMessage(null);
  try {
    localStorage.setItem(SIGNED_OUT_KEY, String(Date.now()));
  } catch (err) {
    console.error("Could not keep the time of the sign-out", err);
  }
}

const atLoad = lastSignOut();
let signedOut = false;
const listeners = new Set<() => void>();

// This page's Member is gone from this device: nothing of theirs may stay in
// sight, nor be done in their name.
export function endPage(): void {
  if (signedOut) return;
  signedOut = true;
  listeners.forEach((listener) => listener());
}

// Looks again only when the page may have been out of sight or another tab
// wrote it, so the page someone signs out on does not load anew under them.
// In doubt it loads anew. That happens once: a page that just loaded is not
// one brought back whole, and has heard nothing yet.
function look(): void {
  const last = lastSignOut();
  if (last === undefined || last !== atLoad) endPage();
}

function subscribe(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SIGNED_OUT_KEY || event.key === null) look();
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) look();
  };
  listeners.add(listener);
  tabs.addEventListener("message", endPage);
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", onPageShow);
  return () => {
    listeners.delete(listener);
    tabs.removeEventListener("message", endPage);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", onPageShow);
  };
}

// Whether someone signed out on this device since this page loaded.
export function useSignedOutSince(): boolean {
  return useSyncExternalStore(subscribe, () => signedOut);
}

// window.confirm, for a change that must not be made in the name of a Member
// who is gone. The page hears nothing while the browser's question is open, and
// whoever is next may be the one who answers it.
export function confirmHere(question: string): boolean {
  const isYes = window.confirm(question);
  const last = lastSignOut();
  return isYes && !signedOut && (last === undefined || last === atLoad);
}

// From here on this page is left without the browser asking: the app asked
// before, or it hides everything and loads anew. The browser's own question
// would hold that up until somebody answers it. The Convex client has it asked
// while any change is on its way, also one that the app does not ask about.
export function leaveUnasked(): void {
  isUnasked = true;
}
let isUnasked = false;
// Listens from the start, because it must come before whoever has the browser
// ask: Chromium calls the listeners of this event in the order they were
// added, also those that capture.
window.addEventListener("beforeunload", (event) => {
  if (isUnasked) event.stopImmediatePropagation();
});

export function loadAnew(): void {
  leaveUnasked();
  window.location.reload();
}
