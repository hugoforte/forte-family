import { vi } from "vitest";

export const CLIENT_ID = "client_test";
export const REFRESH_TOKEN_KEY = `workos:refresh-token:${CLIENT_ID}`;

type Session = { user: string; authTime: number; live: boolean };
type Claims = Record<string, unknown>;

const base64url = (value: Claims) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// WorkOS as the app's AuthKit library meets it, with a clock of its own. What
// it does with max_age, auth_time and a session's id is what WorkOS documents;
// e2e/sign-out.spec.ts checks the same against the real one.
export class FakeWorkos {
  now = 1_800_000_000;
  offline = false;
  // Leaves auth_time out of the access tokens.
  withoutAuthTime = false;
  // What the access tokens say instead of the time of the sign-in.
  authTimeSays: unknown = undefined;
  // Takes no notice of max_age.
  ignoresMaxAge = false;
  // Fails every request to end a session.
  refusesLogouts = false;
  // How many requests to end a session it answers without ending it, as with an
  // error of its own. The app cannot read those answers.
  logoutsToFail = 0;
  // While set, a request to end a session is on its way until this is done.
  logoutsHeld: Promise<void> | null = null;
  sessions = new Map<string, Session>();
  // The session AuthKit's own pages know this browser by.
  cookie: string | null = null;
  logouts: string[] = [];
  #refreshTokens = new Map<string, string>();
  #codes = new Map<string, string>();
  #count = 0;
  #held: Promise<void> | null = null;

  #next(kind: string): string {
    return `${kind}_${++this.#count}`;
  }

  // The answer to the next renewal is on its way until the caller lets it in.
  holdNextAnswer(): () => void {
    let letIn = () => {};
    this.#held = new Promise<void>((resolve) => (letIn = resolve));
    return letIn;
  }

  isLive(sid: string): boolean {
    return this.sessions.get(sid)?.live ?? false;
  }

  // The browser itself comes to the sign-out address.
  signOutPage(): void {
    if (this.cookie) this.sessions.get(this.cookie)!.live = false;
    this.cookie = null;
  }

  // Someone fills AuthKit's form in. While AuthKit knows the browser, the form
  // is for the one it knows, and their session goes on under the same id.
  fillInForm(user: string): string {
    this.now += 10;
    if (this.cookie && this.isLive(this.cookie)) {
      const known = this.sessions.get(this.cookie)!;
      if (known.user !== user) throw new Error(`AuthKit asks ${known.user} to sign in again, and not ${user}`);
      known.authTime = this.now;
      return this.#codeFor(this.cookie);
    }
    const sid = this.#next("session");
    this.sessions.set(sid, { user, authTime: this.now, live: true });
    this.cookie = sid;
    return this.#codeFor(sid);
  }

  #codeFor(sid: string): string {
    const code = this.#next("code");
    this.#codes.set(code, sid);
    return code;
  }

  // Where the browser ends up when it goes to a sign-in address: AuthKit's
  // form, or straight back with a code because AuthKit still knows the browser.
  authorize(address: string): { form: true } | { form: false; code: string } {
    const url = new URL(address);
    if (url.pathname !== "/user_management/authorize") throw new Error(`Not a sign-in address: ${address}`);
    const askAnew = url.searchParams.get("max_age") === "0" && !this.ignoresMaxAge;
    if (this.cookie === null || !this.isLive(this.cookie) || askAnew) return { form: true };
    this.now += 10;
    return { form: false, code: this.#codeFor(this.cookie) };
  }

  #answer(sid: string): Response {
    const session = this.sessions.get(sid)!;
    const refreshToken = this.#next("refresh");
    this.#refreshTokens.set(refreshToken, sid);
    const claims: Claims = { sid, sub: session.user, iat: this.now, exp: this.now + 300 };
    if (!this.withoutAuthTime) claims.auth_time = this.authTimeSays === undefined ? session.authTime : this.authTimeSays;
    return Response.json({
      user: { object: "user", id: session.user, email: `${session.user}@example.com`, updated_at: session.user },
      access_token: `${base64url({ alg: "none" })}.${base64url(claims)}.x`,
      refresh_token: refreshToken,
    });
  }

  fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (this.offline) throw new TypeError("Failed to fetch");
    if (url.pathname === "/user_management/sessions/logout") {
      if (this.refusesLogouts) throw new TypeError("Failed to fetch");
      if (this.logoutsHeld) {
        await new Promise<void>((resolve, reject) => {
          void this.logoutsHeld!.then(resolve);
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
        });
      }
      if (this.logoutsToFail > 0) {
        this.logoutsToFail -= 1;
        return new Response();
      }
      const sid = url.searchParams.get("session_id")!;
      this.logouts.push(sid);
      const session = this.sessions.get(sid);
      if (session) session.live = false;
      return new Response();
    }
    if (url.pathname !== "/user_management/authenticate") throw new Error(`Unexpected request: ${url}`);
    this.now += 1;
    const body = JSON.parse(String(init?.body)) as Record<string, string>;
    const sid = body.grant_type === "authorization_code" ? this.#codes.get(body.code) : this.#refreshTokens.get(body.refresh_token);
    if (!sid || !this.isLive(sid)) return Response.json({ error: "invalid_grant" }, { status: 400 });
    const answer = this.#answer(sid);
    const held = this.#held;
    this.#held = null;
    await held;
    return answer;
  });
}

// What the pages of the last browser had to say about leaving them.
const onLeave: Parameters<Window["addEventListener"]>[] = [];

// A browser that knows nobody, at the address "/", whose requests go to the
// fake. To be undone with vi.unstubAllGlobals and vi.restoreAllMocks.
export function freshBrowser(workos: FakeWorkos): void {
  for (const listener of onLeave.splice(0)) window.removeEventListener(...listener);
  const listen = window.addEventListener.bind(window) as Window["addEventListener"];
  vi.spyOn(window, "addEventListener").mockImplementation((...listener: Parameters<Window["addEventListener"]>) => {
    if (listener[0] === "beforeunload") onLeave.push(listener);
    listen(...listener);
  });
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/");
  vi.stubGlobal("fetch", workos.fetch);
  // jsdom has no locks: one at a time, as the browser gives them to all tabs.
  let last: Promise<unknown> = Promise.resolve();
  const request = (_: string, __: unknown, work: () => Promise<unknown>) => {
    const mine = last.then(work);
    last = mine.catch(() => {});
    return mine;
  };
  Object.defineProperty(navigator, "locks", { value: { request }, configurable: true });
  // AuthKit looks every second whether to renew, and goes on after a tab is
  // closed here. The tests renew by hand.
  const setTimer = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", ((work: () => void, ms?: number, ...args: []) =>
    ms === 1000 && String(work).includes("onBeforeAutoRefresh") ? undefined : setTimer(work, ms, ...args)) as typeof setTimeout);
  // jsdom says it cannot navigate when AuthKit leaves for its sign-out page.
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
}

// WorkOS sends the browser back to the app, in the tab that left for the
// sign-in address. The app is to be loaded there next.
export function sendBack(address: string, code: string): void {
  const state = new URL(address).searchParams.get("state")!;
  // Each tab has its own, and jsdom has one tab.
  sessionStorage.setItem("workos:code-verifier", "this tab's");
  window.history.pushState({}, "", `/callback?code=${code}&state=${encodeURIComponent(state)}`);
}
