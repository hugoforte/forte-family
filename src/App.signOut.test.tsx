import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { getFunctionName } from "convex/server";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ID, FakeWorkos, freshBrowser, sendBack } from "./test/fakeWorkos";

// A sign-out that would lose what a Member wrote about a Visit, and who signs
// in on the device after it: the whole app with the real AuthKit library. Only
// WorkOS, at the network, and the Convex client are faked. The rest about such
// a note is in pages/HealthVisits.test.tsx, and about a sign-out in
// MemberSession.test.tsx.

const NOTE = "The knee needs rest.";
const LATER = Date.now() + 5 * 24 * 60 * 60_000;
// Each has a Visit of their own, by which a page shows whose it is.
const MEMBERS = {
  dana: { name: "Dana Marlowe", role: "parent", sees: "Dr. Chen" },
  theo: { name: "Theo Marlowe", role: "child", sees: "Dr. Alvarez" },
};
type Who = keyof typeof MEMBERS;

const page = vi.hoisted(() => ({
  went: [] as string[],
  // This page's own, as each has modules of its own.
  useSession: null as unknown as typeof import("./lib/endedSession").useSession,
}));
vi.mock("./lib/goTo", () => ({ goTo: (url: string) => void page.went.push(url) }));

// A Convex client signed in as whoever AuthKit's session is of.
type Query = Parameters<typeof getFunctionName>[0];
vi.mock("convex/react", () => ({
  useConvexAuth: () => {
    const { user, isLoading } = page.useSession();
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
    const { name, role, sees } = MEMBERS[me];
    const answers: Record<string, unknown> = {
      "members:viewer": { _id: me, name, role },
      "health:people": [{ _id: me, name, isMe: true }],
      "health:visitsAsked": [],
      "health:visitsSince": { visits: [{ _id: `${me}s`, kind: "doctor", with: sees, at: LATER, version: 1 }], more: false },
    };
    return answers[getFunctionName(query)];
  },
  useQueries: () => ({}),
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: () => {} }),
  useAction: () => vi.fn(),
  useMutation: () => vi.fn(),
  useConvexConnectionState: () => ({ isWebSocketConnected: true, connectionRetries: 0 }),
}));

let workos: FakeWorkos;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const note = () => screen.getByLabelText<HTMLTextAreaElement>("What came of it");
const isOut = () => screen.findByRole("button", { name: "Sign in" });
const isIn = async (who: Who) => {
  expect(await screen.findByText(MEMBERS[who].sees, { exact: false })).toBeInTheDocument();
  for (const [other, { sees }] of Object.entries(MEMBERS)) if (other !== who) expect(document.body.textContent).not.toContain(sees);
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

beforeEach(async () => {
  page.went = [];
  workos = new FakeWorkos();
  freshBrowser(workos);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  window.history.replaceState({}, "", "/health/visits");
  await load();
  await signIn("dana");
  fireEvent.click(button(/^Edit Doctor, Dr\. Chen/));
  fireEvent.change(note(), { target: { value: NOTE } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a sign-out without a connection that loses a note", () => {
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
      expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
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

it("a Member who goes back to their note was never signed out", async () => {
  const kept = { ...localStorage };
  fireEvent.click(button("Sign out"));
  fireEvent.click(button("Go back to it"));
  expect(note().value).toBe(NOTE);
  expect({ ...localStorage }).toEqual(kept);
  await load();
  await isIn("dana");
});
