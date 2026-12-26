import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { getFunctionName } from "convex/server";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ID, FakeWorkos, freshBrowser, REFRESH_TOKEN_KEY, sendBack } from "./test/fakeWorkos";

// A sign-out that would lose something of Health, and who signs in on the
// device after it: the whole app with the real AuthKit library. Only WorkOS, at
// the network, and the Convex client are faked. The rest about what is not
// saved is in pages/HealthVisits.test.tsx and pages/HealthMedications.test.tsx,
// and about a sign-out in MemberSession.test.tsx.

const NOTE = "The knee needs rest.";
const LATER = Date.now() + 5 * 24 * 60 * 60_000;
// Each has a Visit and a Medication of their own, by which a page shows whose it is.
const MEMBERS = {
  dana: { name: "Dana Marlowe", role: "parent", sees: "Dr. Chen", takes: "White drops" },
  theo: { name: "Theo Marlowe", role: "child", sees: "Dr. Alvarez", takes: "Cough syrup" },
};
type Who = keyof typeof MEMBERS;

const page = vi.hoisted(() => ({
  went: [] as string[],
  isOnline: true,
  // The marks sent to the backend, and what becomes of the next one.
  marks: [] as unknown[],
  answer: (): Promise<unknown> => Promise.resolve({ status: "marked" }),
  renew: null as unknown as () => Promise<string>,
  // This page's own, as each has modules of its own.
  useSession: null as unknown as typeof import("./lib/endedSession").useSession,
}));
vi.mock("./lib/goTo", () => ({ goTo: (url: string) => void page.went.push(url) }));

// A Convex client signed in as whoever AuthKit's session is of.
type Query = Parameters<typeof getFunctionName>[0];
vi.mock("convex/react", () => ({
  useConvexAuth: () => {
    const { user, isLoading, getAccessToken } = page.useSession();
    page.renew = () => getAccessToken({ forceRefresh: true });
    // Convex has to accept the session first, which takes a moment.
    const [accepted, setAccepted] = useState(false);
    useEffect(() => {
      if (!user) return setAccepted(false);
      const timer = setTimeout(() => setAccepted(true));
      return () => clearTimeout(timer);
    }, [user]);
    return { isLoading: isLoading || (!!user && !accepted), isAuthenticated: !!user && accepted };
  },
  useQuery: (query: Query) => {
    const me = page.useSession().user?.id as Who | undefined;
    if (!me) return undefined;
    const { name, role, sees, takes } = MEMBERS[me];
    const answers: Record<string, unknown> = {
      "members:viewer": { _id: me, name, role },
      "health:people": [{ _id: me, name, isMe: true }],
      "health:visitsAsked": [],
      "health:visitsSince": { visits: [{ _id: `${me}s`, kind: "doctor", with: sees, at: LATER, version: 1 }], more: false },
      "health:medicationsAsked": [],
      "health:medications": { taken: [{ _id: `${me}s`, name: takes, schedules: [{ times: [], days: [], timeZone: "UTC", from: 0 }], version: 1 }], stopped: [], moreStopped: false },
      // Taken as needed, so that the time of day the tests run at does not matter.
      "health:doses": { scheduled: [], asNeeded: [{ medicationId: `${me}s`, name: takes, from: 0, last: [] }], mayMark: true },
    };
    return answers[getFunctionName(query)];
  },
  useQueries: () => ({}),
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: () => {} }),
  useAction: () => vi.fn(),
  useMutation: (mutation: Query) => async (args: unknown) => {
    if (getFunctionName(mutation) !== "health:markDose") return null;
    page.marks.push(args);
    return await page.answer();
  },
  useConvexConnectionState: () => {
    const [isOnline, setOnline] = useState(page.isOnline);
    useEffect(() => {
      const look = () => setOnline(page.isOnline);
      window.addEventListener("offline", look);
      return () => window.removeEventListener("offline", look);
    }, []);
    return { isWebSocketConnected: isOnline, connectionRetries: isOnline ? 0 : 2 };
  },
}));

let workos: FakeWorkos;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const note = () => screen.getByLabelText<HTMLTextAreaElement>("What came of it");
const isOut = () => screen.findByRole("button", { name: "Sign in" });
const everything = () => JSON.stringify([document.body.innerHTML, { ...localStorage }, { ...sessionStorage }, window.history.state]);
const isIn = async (who: Who) => {
  const { sees, takes } = MEMBERS[who];
  await waitFor(() => expect(document.body.textContent).toContain(window.location.pathname === "/health/visits" ? sees : takes));
  for (const [other, { sees, takes }] of Object.entries(MEMBERS)) {
    if (other === who) continue;
    expect(everything()).not.toContain(sees);
    expect(everything()).not.toContain(takes);
  }
};

// Loads the app, with modules of its own as a page has.
async function load(): Promise<void> {
  cleanup();
  vi.resetModules();
  page.useSession = (await import("./lib/endedSession")).useSession;
  const { MemberSession } = await import("./MemberSession");
  const { default: App } = await import("./App");
  render(
    <MemberSession clientId={CLIENT_ID}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </MemberSession>,
  );
}

// One tap on "Sign in", and AuthKit's form when it shows it.
async function signIn(who: Who): Promise<void> {
  const before = page.went.length;
  fireEvent.click(await isOut());
  await waitFor(() => expect(page.went).toHaveLength(before + 1));
  const answer = workos.authorize(page.went[before]);
  sendBack(page.went[before], answer.form ? workos.fillInForm(who) : answer.code);
  await load();
  await isIn(who);
}

// Dana signs in, and opens a page of Health.
async function danaOpens(path: string): Promise<void> {
  window.history.replaceState({}, "", path);
  await load();
  await signIn("dana");
}
async function writeNote(): Promise<void> {
  await danaOpens("/health/visits");
  fireEvent.click(button(/^Edit Doctor, Dr\. Chen/));
  fireEvent.change(note(), { target: { value: NOTE } });
}
const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

beforeEach(() => {
  Object.assign(page, { went: [], isOnline: true, marks: [], answer: () => Promise.resolve({ status: "marked" }) });
  workos = new FakeWorkos();
  freshBrowser(workos);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a sign-out without a connection that loses a note", () => {
  beforeEach(writeNote);

  const ways = {
    "that the Member lets go": async () => {
      fireEvent.click(button("Sign out"));
      fireEvent.click(button("Sign out and lose it"));
    },
    "that nobody answers for": async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      fireEvent.click(button("Sign out"));
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      vi.useRealTimers();
    },
  };

  describe.each(Object.entries(ways))("%s", (_, signOut) => {
    beforeEach(async () => {
      workos.offline = true;
      await signOut();
      await screen.findByText("Signing out…");
      // Kept until the next sign-in, so it is there once the sign-out is done.
      await waitFor(() => expect(localStorage.getItem("forteFamily.sessionToEnd")).not.toBeNull());
      expect(leaves()).toBe(true);
      expect(workos.isLive(workos.cookie!)).toBe(true);
    });

    const nothingIsLeft = () => {
      expect(document.body.innerHTML).not.toContain(NOTE);
      expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.history.state])).not.toContain(NOTE);
      // The Member knew: there is nothing to tell whoever is next.
      expect(screen.queryByRole("alert")).toBeNull();
    };

    it.each(["theo", "dana"] as const)("lets %s in next with one tap, for good, and shows them nothing of it", async (next) => {
      await load();
      await isOut();
      nothingIsLeft();
      workos.offline = false;
      await signIn(next);
      nothingIsLeft();
      await load();
      await isIn(next);
      nothingIsLeft();
    });
  });
});

describe("Medications and Doses that are not saved", () => {
  const MARK = /^Mark as taken: White drops/;
  const markFails = async () => {
    fireEvent.click(button(MARK));
    await screen.findByRole("alert");
  };
  const losses = {
    "an unsaved form": () => {
      fireEvent.click(button("Add a Medication"));
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: NOTE } });
    },
    "a mark on its way": () => {
      page.answer = () => new Promise(() => {});
      // The Convex client has the browser ask meanwhile.
      window.addEventListener("beforeunload", (e) => e.preventDefault());
      fireEvent.click(button(MARK));
      expect(leaves()).toBe(false);
    },
    "a mark that failed": async () => {
      page.answer = () => Promise.reject(new Error("Server Error"));
      await markFails();
    },
    "a mark made without a connection": async () => {
      page.isOnline = false;
      act(() => void window.dispatchEvent(new Event("offline")));
      await markFails();
      expect(page.marks).toEqual([]);
    },
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    await danaOpens("/health/medications");
    // A tap does not count while the list has just moved.
    vi.advanceTimersByTime(1000);
  });

  describe.each(Object.entries(losses))("%s", (_, lose) => {
    it.each([
      ["theo", "with", true],
      ["theo", "without", false],
      ["dana", "with", true],
      ["dana", "without", false],
    ] as const)("is asked about, and %s is in next with one tap after a sign-out %s a connection, and sees nothing of it", async (next, _, isOnline) => {
      await lose();
      const sent = page.marks.length;
      page.isOnline = isOnline;
      workos.offline = !isOnline;
      fireEvent.click(button("Sign out"));
      expect(localStorage.getItem(REFRESH_TOKEN_KEY)).not.toBeNull();
      fireEvent.click(button("Sign out and lose it"));
      await waitFor(() => expect(localStorage.getItem("forteFamily.sessionToEnd")).not.toBeNull());
      expect(leaves()).toBe(true);
      if (isOnline) workos.signOutPage();

      await load();
      await isOut();
      const nothingIsLeft = () => {
        expect(everything()).not.toContain(NOTE);
        expect(screen.queryByRole("alert")).toBeNull();
        expect(page.marks).toHaveLength(sent);
      };
      nothingIsLeft();
      expect(everything()).not.toContain("White drops");
      page.isOnline = true;
      workos.offline = false;
      await signIn(next);
      nothingIsLeft();
      await load();
      await isIn(next);
      nothingIsLeft();
    });
  });

  it("go with their page when someone else signs in after the session ended by itself", async () => {
    losses["a mark on its way"]();
    // In another tab.
    workos.signOutPage();
    const code = workos.fillInForm("theo");
    const answer = await workos.fetch("https://api.workos.com/user_management/authenticate", { body: JSON.stringify({ grant_type: "authorization_code", code }) });
    localStorage.setItem(REFRESH_TOKEN_KEY, ((await answer.json()) as { refresh_token: string }).refresh_token);

    // The Convex client asks for a token to send the mark again with.
    await act(async () => await expect(page.renew()).rejects.toThrow("Someone else is signed in"));
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(everything()).not.toMatch(/White drops|Cough syrup/);
    expect(leaves()).toBe(true);
    await load();
    await isIn("theo");
    expect(page.marks).toHaveLength(1);
  });
});

it("a Member who goes back to their note was never signed out", async () => {
  await writeNote();
  const kept = { ...localStorage };
  fireEvent.click(button("Sign out"));
  fireEvent.click(button("Go back to it"));
  expect(note().value).toBe(NOTE);
  expect({ ...localStorage }).toEqual(kept);
  await load();
  await isIn("dana");
});
