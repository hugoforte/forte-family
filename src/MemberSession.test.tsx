import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ID, FakeWorkos, freshBrowser, REFRESH_TOKEN_KEY, sendBack } from "./test/fakeWorkos";

// The real AuthKit library in several tabs of one browser, which share its
// storage, against a WorkOS that is faked at the network.

const went = vi.hoisted(() => ({ to: [] as string[], anew: 0 }));
vi.mock("./lib/goTo", () => ({ goTo: (url: string) => void went.to.push(url) }));
vi.mock("./lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => void went.anew++ }));

let workos: FakeWorkos;

// Loads the app in a tab, with modules of its own as a page has.
async function openTab() {
  vi.resetModules();
  const { MemberSession } = await import("./MemberSession");
  const { useSession, signOutHere } = await import("./lib/endedSession");
  const { SignIn } = await import("./pages/SignIn");
  let session!: ReturnType<typeof useSession>;
  function Page() {
    session = useSession();
    if (session.isLoading) return <p>Loading</p>;
    if (!session.user) return <SignIn />;
    return (
      <>
        <p>{session.user.id} is in</p>
        <button type="button" onClick={() => signOutHere(session.signOut)}>
          Sign out
        </button>
      </>
    );
  }
  const view = render(
    <MemberSession clientId={CLIENT_ID}>
      <Page />
    </MemberSession>,
  );
  const page = within(view.container);
  await waitFor(() => expect(page.queryByText("Loading")).toBeNull());
  return {
    page,
    close: view.unmount,
    // As AuthKit does by itself shortly before the access token expires.
    renew: () => act(async () => void (await session.getAccessToken({ forceRefresh: true }).catch(() => {}))),
    startRenewing: () => void session.getAccessToken({ forceRefresh: true }).catch(() => {}),
    // The token the Convex client gets.
    token: () => session.getAccessToken({ forceRefresh: true }),
    signOut: () => {
      fireEvent.click(page.getByRole("button", { name: "Sign out" }));
      // With a connection the browser goes to WorkOS, which jsdom cannot.
      if (!workos.offline) workos.signOutPage();
    },
    // The browser asks before it leaves, and all else on the page waits for the
    // answer. Gives back what is on the device at that time.
    signOutAsked: () => {
      let kept: Record<string, string> = {};
      signOutHere(() => {
        session.signOut();
        window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
        kept = { ...localStorage };
      });
      return kept;
    },
    // Where the tap on "Sign in" goes.
    tapSignIn: async () => {
      const before = went.to.length;
      fireEvent.click(page.getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(went.to).toHaveLength(before + 1));
      return went.to[before];
    },
  };
}
type Tab = Awaited<ReturnType<typeof openTab>>;

// WorkOS sends the browser back to the app, in the tab that left for it.
async function comeBack(address: string, code: string): Promise<Tab> {
  sendBack(address, code);
  return await openTab();
}

// A person signs in, filling in the form when AuthKit shows it.
async function signInAs(user: string, from?: Tab): Promise<Tab> {
  const tab = from ?? (await openTab());
  const address = await tab.tapSignIn();
  tab.close();
  const answer = workos.authorize(address);
  return await comeBack(address, answer.form ? workos.fillInForm(user) : answer.code);
}

const isIn = (tab: Tab, user: string) => expect(tab.page.getByText(`${user} is in`)).toBeInTheDocument();
const isOut = (tab: Tab) => expect(tab.page.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
const maxAge = (address: string) => new URL(address).searchParams.get("max_age");

beforeEach(() => {
  went.to = [];
  went.anew = 0;
  workos = new FakeWorkos();
  freshBrowser(workos);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("after a sign-out without a connection", () => {
  async function samSignsOutOffline() {
    const tab = await signInAs("sam");
    workos.offline = true;
    tab.signOut();
    tab.close();
    expect(workos.isLive(workos.cookie!)).toBe(true);
  }

  it("Sign in leads to AuthKit's form, and not back in as the same Member", async () => {
    await samSignsOutOffline();
    // The connection is back only for the way to AuthKit.
    const tab = await openTab();
    const address = await tab.tapSignIn();
    workos.offline = false;
    expect(workos.authorize(address)).toEqual({ form: true });
  });

  it("the old session ends at WorkOS as soon as the app is open with a connection", async () => {
    await samSignsOutOffline();
    const sams = workos.cookie!;
    const tab = await openTab();
    isOut(tab);
    expect(workos.isLive(sams)).toBe(true);
    workos.offline = false;
    window.dispatchEvent(new Event("online"));
    await waitFor(() => expect(workos.isLive(sams)).toBe(false));
    // The next sign-in is the end of it.
    tab.close();
    const robin = await signInAs("robin");
    const asked = workos.logouts.length;
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    robin.close();
    isOut(await openTab());
    window.dispatchEvent(new Event("online"));
    expect(workos.logouts).toHaveLength(asked);
    expect(new Set(workos.logouts)).toEqual(new Set([sams]));
  });

  it("the next Member gets a form of their own, also when WorkOS failed to end the old session at first", async () => {
    await samSignsOutOffline();
    workos.offline = false;
    workos.logoutsToFail = 1;
    const tab = await openTab();
    await waitFor(() => expect(workos.logoutsToFail).toBe(0));
    isIn(await signInAs("robin", tab), "robin");
  });

  it("the next Member signs in as usual and stays signed in", async () => {
    await samSignsOutOffline();
    workos.offline = false;
    const robin = await signInAs("robin");
    isIn(robin, "robin");
    await robin.renew();
    isIn(robin, "robin");
    robin.close();
    isIn(await openTab(), "robin");
    expect(went.anew).toBe(0);
  });

  it("AuthKit's form is for the next Member, also when they tap before WorkOS has heard", async () => {
    await samSignsOutOffline();
    workos.offline = false;
    let letIn = () => {};
    workos.logoutsHeld = new Promise((resolve) => (letIn = resolve));
    const tab = await openTab();
    const tapped = tab.tapSignIn();
    await act(() => new Promise((resolve) => void setTimeout(resolve, 100)));
    // AuthKit would still show the form that is for Sam.
    expect(went.to).toHaveLength(1);
    letIn();
    const address = await tapped;
    tab.close();
    expect(workos.authorize(address).form).toBe(true);
    isIn(await comeBack(address, workos.fillInForm("robin")), "robin");
    expect(workos.logouts).toHaveLength(1);
  });

  it("Sign in goes on when WorkOS does not answer about the old session", async () => {
    await samSignsOutOffline();
    workos.offline = false;
    workos.logoutsHeld = new Promise(() => {});
    const givesUp = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(givesUp.signal);
    const tab = await openTab();
    const tapped = tab.tapSignIn();
    givesUp.abort();
    expect(maxAge(await tapped)).toBe("0");
    expect(timeout).toHaveBeenCalledWith(3000);
  });

  it("the next Member gets a form of their own, also when someone else came and went while the first request was on its way", async () => {
    await samSignsOutOffline();
    workos.offline = false;
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(new AbortController().signal);
    let letGo = () => {};
    workos.logoutsHeld = new Promise((resolve) => (letGo = resolve));
    const tab = await openTab();
    workos.logoutsHeld = null;
    const robin = await signInAs("robin");
    workos.offline = true;
    robin.signOut();
    robin.close();
    workos.offline = false;
    const tapped = tab.tapSignIn();
    letGo();
    expect(workos.authorize(await tapped)).toEqual({ form: true });
    isIn(await comeBack(went.to.at(-1)!, workos.fillInForm("kim")), "kim");
  });

  it("the same Member's session goes on under its id, and the app does not end it", async () => {
    await samSignsOutOffline();
    const sams = workos.cookie!;
    // The connection is back only for the way to AuthKit.
    const tab = await openTab();
    const address = await tab.tapSignIn();
    tab.close();
    workos.offline = false;
    const sam = await comeBack(address, workos.fillInForm("sam"));
    isIn(sam, "sam");
    expect(workos.cookie).toBe(sams);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    isOut(await openTab());
    window.dispatchEvent(new Event("online"));
    await sam.renew();
    expect(workos.isLive(sams)).toBe(true);
    expect(workos.logouts).toEqual([]);
  });

  it("the same Member gets back in with a new sign-in, and is not asked again after that", async () => {
    await samSignsOutOffline();
    workos.offline = false;
    const sam = await signInAs("sam");
    isIn(sam, "sam");
    sam.close();
    isIn(await openTab(), "sam");
    // Their session on the device goes without a sign-out.
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    expect(maxAge(await (await openTab()).tapSignIn())).toBeNull();
  });

  it("a sign-in that was under way in another tab does not bring the same Member back", async () => {
    const other = await openTab();
    const address = await other.tapSignIn();
    await samSignsOutOffline();
    workos.offline = false;
    const answer = workos.authorize(address);
    if (answer.form) throw new Error("AuthKit should still know this browser");
    const tab = await comeBack(address, answer.code);
    isOut(tab);
    await waitFor(() => expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBeNull());
    expect(maxAge(await tab.tapSignIn())).toBe("0");
  });

  it("a new sign-in from before the sign-out does not bring its Member back either", async () => {
    await samSignsOutOffline();
    workos.offline = false;
    // Sam fills the form in, and the way back to the app is slow.
    const slow = await openTab();
    const address = await slow.tapSignIn();
    slow.close();
    expect(maxAge(address)).toBe("0");
    const code = workos.fillInForm("sam");
    // AuthKit's pages know nobody here any more, and Robin gets the form.
    workos.cookie = null;
    const robin = await signInAs("robin");
    workos.offline = true;
    robin.signOut();
    robin.close();
    workos.offline = false;
    isOut(await comeBack(address, code));
  });
});

describe("a sign-out while the browser asks whether to leave the page", () => {
  it("holds before anybody answers, also in a tab that opens meanwhile", async () => {
    const first = await signInAs("sam");
    const sams = workos.cookie!;
    const kept = first.signOutAsked();
    localStorage.clear();
    Object.entries(kept).forEach(([key, value]) => localStorage.setItem(key, value));
    const tab = await openTab();
    isOut(tab);
    await waitFor(() => expect(workos.logouts).toEqual([sams]));
    const address = await tab.tapSignIn();
    expect(maxAge(address)).toBe("0");
    tab.close();
    first.close();
    isIn(await comeBack(address, workos.fillInForm("robin")), "robin");
  });

  it("is told to the other tabs before anybody answers", async () => {
    const before = localStorage.getItem("forteFamily.signedOut");
    const kept = (await signInAs("sam")).signOutAsked();
    expect(kept["forteFamily.signedOut"]).toEqual(expect.any(String));
    expect(kept["forteFamily.signedOut"]).not.toBe(before);
    expect(kept).not.toHaveProperty([REFRESH_TOKEN_KEY]);
  });
});

describe("after a sign-out while another tab renews the session", () => {
  // The renewal's answer comes in after the sign-out, and writes the session
  // back to the device.
  async function samSignsOutDuringRenewal() {
    const tab = await signInAs("sam");
    const other = await openTab();
    const letIn = workos.holdNextAnswer();
    const sams = workos.cookie!;
    other.startRenewing();
    await waitFor(() => expect(workos.fetch.mock.lastCall?.[1]?.body).toContain("refresh_token"));
    workos.offline = true;
    tab.signOut();
    tab.close();
    workos.offline = false;
    await act(async () => letIn());
    return { other, sams };
  }

  it("neither that tab nor one opened later has the Member", async () => {
    const { other, sams } = await samSignsOutDuringRenewal();
    isOut(other);
    other.close();
    const later = await openTab();
    isOut(later);
    await waitFor(() => expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBeNull());
    await waitFor(() => expect(workos.isLive(sams)).toBe(false));
  });

  it("a session that another tab wrote back unseen is refused when the app loads", async () => {
    const tab = await signInAs("sam");
    const written = localStorage.getItem(REFRESH_TOKEN_KEY)!;
    workos.offline = true;
    tab.signOut();
    tab.close();
    workos.offline = false;
    localStorage.setItem(REFRESH_TOKEN_KEY, written);
    went.to = [];
    const later = await openTab();
    isOut(later);
    await waitFor(() => expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBeNull());
    // It waits for a tap: nothing loads anew or goes to AuthKit by itself.
    expect(went).toEqual({ to: [], anew: 0 });
    // One tap and one form later the Member is in.
    isIn(await signInAs("sam", later), "sam");
  });

  it("the next Member signs in and stays, with the first one's tab still open", async () => {
    const { other } = await samSignsOutDuringRenewal();
    const robin = await signInAs("robin");
    isIn(robin, "robin");
    // The first Member's tab wakes up: whatever it does, Robin stays.
    await other.renew();
    await robin.renew();
    isIn(robin, "robin");
    robin.close();
    isIn(await openTab(), "robin");
  });
});

describe("a page left open while its session ends, and nobody signs out", () => {
  async function samsSessionEnds() {
    const sams = await signInAs("sam");
    workos.sessions.get(workos.cookie!)!.live = false;
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    return sams;
  }

  it("does nothing in the name of whoever signs in next, who stays in", async () => {
    const sams = await samsSessionEnds();
    const robins = await signInAs("robin");
    await act(async () => await expect(sams.token()).rejects.toThrow("Someone else is signed in"));
    await act(async () => await expect(robins.token()).resolves.toBeTruthy());
    isIn(robins, "robin");
    sams.close();
    isIn(await openTab(), "robin");
  });

  it("goes on when its own Member signs in again", async () => {
    const sams = await samsSessionEnds();
    await signInAs("sam");
    await act(async () => await expect(sams.token()).resolves.toBeTruthy());
    isIn(sams, "sam");
  });
});

describe("a tablet that a Parent and a Child share", () => {
  it.each([
    ["with a connection", false],
    ["offline each time", true],
  ])("lets each in with one tap, in quick turns %s, with the other's tab open", async (_, offline) => {
    const tabs: Tab[] = [];
    let last: string | undefined;
    for (const user of ["pat", "sam", "pat", "sam", "sam", "pat"]) {
      // The first tap after a sign-out: the form is for whoever is next.
      const taps = went.to.length;
      const tab = await signInAs(user);
      expect(went.to).toHaveLength(taps + 1);
      expect(maxAge(went.to[taps])).toBe(last === undefined ? null : "0");
      isIn(tab, user);
      // Every tab of those before wakes up, and none brings anyone back.
      for (const old of tabs) {
        await old.renew();
        expect(old.page.queryByText(/is in/)?.textContent ?? `${user} is in`).toBe(`${user} is in`);
      }
      await tab.renew();
      isIn(tab, user);
      const other = await openTab();
      isIn(other, user);
      tabs.push(other);
      workos.offline = offline;
      tab.signOut();
      tab.close();
      workos.offline = false;
      last = user;
    }
    isOut(await openTab());
  });
});

describe("a Member who did not sign out", () => {
  it("is never refused nor asked anew, also with a session from before this rule", async () => {
    const tab = await signInAs("sam");
    localStorage.setItem("forteFamily.signedOut", "1700000000000");
    await tab.renew();
    isIn(tab, "sam");
    tab.close();
    isIn(await openTab(), "sam");
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    const address = await (await openTab()).tapSignIn();
    expect(maxAge(address)).toBeNull();
    expect(workos.authorize(address).form).toBe(false);
    expect(workos.logouts).toEqual([]);
  });

  it("keeps their session through a time without a connection", async () => {
    const tab = await signInAs("sam");
    workos.offline = true;
    await tab.renew();
    isIn(tab, "sam");
    workos.offline = false;
    await tab.renew();
    isIn(tab, "sam");
    expect(workos.logouts).toEqual([]);
  });
});

describe("a sign-in is never locked out", () => {
  it.each([
    ["years behind", 0],
    ["years ahead", Date.UTC(2060, 0, 1)],
  ])("by a device clock that is %s, and set right later", async (_, clock) => {
    vi.useFakeTimers({ now: clock, toFake: ["Date"] });
    (await signInAs("sam")).signOut();
    vi.setSystemTime(Date.UTC(2026, 0, 15));
    cleanup();
    const robin = await signInAs("robin");
    isIn(robin, "robin");
    robin.signOut();
    vi.setSystemTime(clock);
    cleanup();
    const sam = await signInAs("sam");
    await sam.renew();
    isIn(sam, "sam");
  });

  it("when WorkOS does not say when the Member signed in", async () => {
    workos.withoutAuthTime = true;
    (await signInAs("sam")).signOut();
    cleanup();
    const address = await (await openTab()).tapSignIn();
    expect(maxAge(address)).toBe("0");
    cleanup();
    const sam = await signInAs("sam");
    await sam.renew();
    isIn(sam, "sam");
  });

  it("when WorkOS stops saying when Members signed in", async () => {
    (await signInAs("sam")).signOut();
    cleanup();
    const sam = await signInAs("sam");
    workos.withoutAuthTime = true;
    await sam.renew();
    isIn(sam, "sam");
  });

  it("when a new sign-in comes back with an old time", async () => {
    const first = await signInAs("sam");
    workos.offline = true;
    first.signOut();
    first.close();
    workos.offline = false;
    workos.ignoresMaxAge = true;
    workos.refusesLogouts = true;
    const start = await openTab();
    const address = await start.tapSignIn();
    start.close();
    const answer = workos.authorize(address);
    if (answer.form) throw new Error("AuthKit should still know this browser");
    // The app asked for a new sign-in, so it takes the answer.
    const sam = await comeBack(address, answer.code);
    await sam.renew();
    isIn(sam, "sam");
    sam.close();
    isIn(await openTab(), "sam");
  });

  it.each([
    ["with", "1700000000000"],
    ["without", null],
  ])("by a mark that is wrong, %s a time of the sign-out: nobody is refused twice", async (_, signedOut) => {
    const sam = await signInAs("sam");
    sam.close();
    localStorage.setItem("forteFamily.endedSignIn", "9999999999999");
    if (signedOut) localStorage.setItem("forteFamily.signedOut", signedOut);
    const later = await openTab();
    isOut(later);
    const again = await signInAs("sam", later);
    isOut(again);
    isIn(await signInAs("sam", again), "sam");
    cleanup();
    isIn(await openTab(), "sam");
  });

  // Whatever way of signing in AuthKit offered, and whatever it made of
  // max_age: the app sees only a time, and may not depend on it.
  describe.each([
    ["the time of the sign-in", undefined],
    ["the time of the session that ended", "ended"],
    ["an older time", 1],
    ["zero", 0],
    ["a time in milliseconds", 1_800_000_000_000],
    ["a time as text", "1"],
    ["no number at all", null],
  ])("by a token that says %s", (_, says) => {
    describe.each([
      ["asks anew", false],
      ["takes no notice of max_age", true],
    ])("while AuthKit %s", (__, ignoresMaxAge) => {
      it.each([
        ["online", false],
        ["offline, with the old session still open at WorkOS", true],
      ])("after a sign-out %s: one tap is enough", async (___, offline) => {
        const tab = await signInAs("sam");
        const ended = workos.now;
        workos.offline = offline;
        tab.signOut();
        tab.close();
        workos.offline = false;
        workos.refusesLogouts = offline;
        workos.ignoresMaxAge = ignoresMaxAge;
        workos.authTimeSays = says === "ended" ? ended : says;
        const again = await signInAs("sam");
        isIn(again, "sam");
        await again.renew();
        isIn(again, "sam");
        again.close();
        isIn(await openTab(), "sam");
      });

      it("after a sign-out while the way back from AuthKit was under way: two taps are enough", async () => {
        const start = await openTab();
        const address = await start.tapSignIn();
        start.close();
        const tab = await signInAs("sam");
        const ended = workos.now;
        workos.offline = true;
        tab.signOut();
        tab.close();
        workos.offline = false;
        workos.refusesLogouts = true;
        workos.ignoresMaxAge = ignoresMaxAge;
        workos.authTimeSays = says === "ended" ? ended : says;
        const answer = workos.authorize(address);
        if (answer.form) throw new Error("AuthKit should still know this browser");
        const first = await comeBack(address, answer.code);
        const second = first.page.queryByText("sam is in") ? first : await signInAs("sam", first);
        isIn(second, "sam");
        await second.renew();
        isIn(second, "sam");
        second.close();
        isIn(await openTab(), "sam");
      });
    });
  });

  it("by a device with no room for the mark that the next sign-in must be a new one", async () => {
    const start = await openTab();
    const address = await start.tapSignIn();
    start.close();
    const tab = await signInAs("sam");
    workos.offline = true;
    tab.signOut();
    tab.close();
    workos.offline = false;
    workos.refusesLogouts = true;
    localStorage.removeItem("forteFamily.signInAnew");
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === "forteFamily.signInAnew") throw new DOMException("Full", "QuotaExceededError");
      setItem.call(this, key, value);
    });
    const answer = workos.authorize(address);
    if (answer.form) throw new Error("AuthKit should still know this browser");
    const refused = await comeBack(address, answer.code);
    isOut(refused);
    isIn(await signInAs("sam", refused), "sam");
  });

  it("when the device cannot keep anything new", async () => {
    const tab = await signInAs("sam");
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.startsWith("forteFamily.")) throw new DOMException("Full", "QuotaExceededError");
      setItem.call(this, key, value);
    });
    tab.signOut();
    tab.close();
    expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBeNull();
    // It went on to the end, where the other tabs are told.
    expect(console.error).toHaveBeenCalledWith("Could not keep the time of the sign-out", expect.any(DOMException));
    isIn(await signInAs("robin"), "robin");
  });
});
