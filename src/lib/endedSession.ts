import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useAuth } from "@workos-inc/authkit-react";
import { decodeJwt } from "jose";
import { endPage, lastSignOut, loadAnew, rememberSignOut } from "./signedOut";

// A sign-out holds. A session can outlive it in two ways: WorkOS never heard
// of the sign-out, so AuthKit would let the browser in again without asking,
// or another tab was renewing the session and wrote it back to the device.
// So after a sign-out:
//
// - "Sign in" asks AuthKit for a new sign-in (max_age=0), until one is done;
// - a session that is not newer than the one that ended is refused;
// - the sign-in page ends the old session at WorkOS, once it can be reached.
//
// "Newer" compares two times of sign-in, both from WorkOS, so the device's
// clock has no say. In doubt a session is let in: a Member locked out is worse.
// Nothing here goes to AuthKit by itself, so there is no loop: a refused session
// leaves the sign-in page, which waits for a tap.
//
// And a page is of one Member for as long as it stands. When a session of
// someone else comes, the page is over: it loads anew once, as theirs.

// When the Member of the ended session had signed in, in WorkOS's seconds.
const ENDED_KEY = "forteFamily.endedSignIn";
// There while the next sign-in must be a new one.
const ANEW_KEY = "forteFamily.signInAnew";
// The id of the session WorkOS may still hold open, until the next sign-in.
const TO_END_KEY = "forteFamily.sessionToEnd";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // The browser blocks storage, and AuthKit keeps no session.
  }
}

// Null removes it.
function keep(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch (err) {
    console.error(`Could not keep ${key}`, err);
  }
}

type Session = { id?: string; signedInAt?: number };

// The WorkOS user this page is of, for as long as it stands.
let whose: string | undefined;
// This page's session, and whether it is one that ended.
let session: Session = {};
let refused = false;
// The same as ANEW_KEY for this page, which a device without room cannot keep.
let anewHere = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function setRefused(value: boolean): void {
  if (refused === value) return;
  refused = value;
  listeners.forEach((listener) => listener());
}

function isOver({ signedInAt }: Session): boolean {
  const ended = read(ENDED_KEY);
  return ended !== null && signedInAt !== undefined && signedInAt <= Number(ended);
}

// To be called with every access token AuthKit gets.
export function onSession(accessToken: string): void {
  // WorkOS puts the time of the sign-in in auth_time, and a renewal keeps it.
  const { sub, sid, auth_time: signedInAt } = decodeJwt<{ sid?: string; auth_time?: number }>(accessToken);
  whose ??= sub;
  // Someone else signed in on this device meanwhile, in another tab. This page
  // still shows its first Member, and may hold changes of theirs on the way.
  if (sub !== whose) return endPage();
  session = { id: sid, signedInAt };
  setRefused(isOver(session));
}

// To be called when AuthKit sends someone back signed in, after onSession,
// with the askedAnewAfter that SignIn gave when they left: the last sign-out
// then, null when the device knows of none, or undefined when it did not ask.
export function onSignedIn(askedAnewAfter: unknown): void {
  if (refused) {
    // Under way since before the sign-out: AuthKit did not ask for anything.
    // The next tap makes it ask, so nobody is refused twice.
    if (askedAnewAfter === undefined || askedAnewAfter !== lastSignOut()) {
      anewHere = true;
      return keep(ANEW_KEY, "1");
    }
    // AuthKit was told to ask, so this one counts, whatever its time says.
    keep(ENDED_KEY, null);
    setRefused(false);
  }
  keep(ANEW_KEY, null);
  // Either AuthKit no longer knew the old session, or this one goes on under
  // its id and must not be ended.
  keep(TO_END_KEY, null);
}

export function mustSignInAnew(): boolean {
  return anewHere || read(ANEW_KEY) !== null;
}

// AuthKit's session, or none when it ended with a sign-out on this device.
export function useSession() {
  const auth = useAuth();
  const over = useSyncExternalStore(subscribe, () => refused);
  const { isLoading, signOut, getAccessToken: getToken } = auth;
  // AuthKit keeps one session for all tabs, and renews it for whoever signed in
  // last. The Convex client sends what is on its way again with the token it
  // gets here, so one of another Member would make the change theirs.
  const getAccessToken = useCallback(
    async (options?: Parameters<typeof getToken>[0]) => {
      const token = await getToken(options);
      if (whose !== undefined && decodeJwt(token).sub !== whose) throw new Error("Someone else is signed in on this device now");
      return token;
    },
    [getToken],
  );
  useEffect(() => {
    if (!over || isLoading) return;
    // Takes it off the device, and ends it at WorkOS.
    Promise.resolve(signOut({ navigate: false })).catch((err: unknown) => console.error("Could not drop a session that ended", err));
  }, [over, isLoading, signOut]);
  return { ...auth, getAccessToken, user: over ? null : auth.user };
}

// Signs out on this device, with AuthKit's signOut, which takes the session
// off it and then leaves for WorkOS.
export function signOutHere(signOut: () => void): void {
  // Once the session is off the device.
  let isKept = false;
  const keepIt = () => {
    if (isKept) return;
    isKept = true;
    // Before the other tabs hear of it and load anew.
    keep(ANEW_KEY, "1");
    if (session.signedInAt !== undefined) keep(ENDED_KEY, String(session.signedInAt));
    if (session.id !== undefined) keep(TO_END_KEY, session.id);
    rememberSignOut();
  };
  // The browser may ask before it leaves, say because a change is on its way.
  // Then signOut does not return until somebody answers.
  window.addEventListener("beforeunload", keepIt, { once: true });
  try {
    signOut();
  } catch (err) {
    // Without a session there is nowhere to go: the sign-in page is here.
    console.error("Could not end the session, so the app loads anew", err);
    loadAnew();
  }
  keepIt();
}

async function tellWorkos(id: string): Promise<void> {
  const url = new URL("https://api.workos.com/user_management/sessions/logout");
  url.searchParams.set("session_id", id);
  try {
    // Without the browser's cookies: it is about this one session only. The
    // answer cannot be read, so a failure at WorkOS looks like success. So
    // the id stays until the next sign-in: ending a session twice is harmless,
    // and one that stays open would keep the form from whoever is next.
    await fetch(url, { mode: "no-cors", credentials: "omit", signal: AbortSignal.timeout(END_WAIT_MS) });
  } catch {
    // No connection, or no answer. The next time may do better.
  }
}

// How long "Sign in" waits at most for the old session to end.
const END_WAIT_MS = 3000;
// The request that is on its way, and the session it is about.
let ending: { id: string; told: Promise<void> } | null = null;

// Ends the old session at WorkOS, if there is one to end. To be waited for
// before going to AuthKit: while that session is open, max_age=0 asks its
// Member to sign in again, and not whoever is next, and the new sign-in keeps
// the session's id, so a request that comes late would end it.
export async function endOldSession(): Promise<void> {
  const id = read(TO_END_KEY);
  if (id === null) return;
  if (ending?.id !== id) ending = { id, told: tellWorkos(id) };
  const mine = ending;
  await mine.told;
  if (ending === mine) ending = null;
}

// For the sign-in page. WorkOS heard of most sign-outs already, and then this
// changes nothing there.
export function useEndOldSession(): void {
  useEffect(() => {
    const end = () => void endOldSession();
    end();
    window.addEventListener("online", end);
    return () => window.removeEventListener("online", end);
  }, []);
}
