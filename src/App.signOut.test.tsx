import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { getFunctionName } from "convex/server";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ID, FakeWorkos, freshBrowser, REFRESH_TOKEN_KEY, sendBack } from "./test/fakeWorkos";

// A sign-out that would lose something, or from a page that failed, and who signs
// in on the device after it: the whole app with the real AuthKit library. Only
// WorkOS, at the network, and the Convex client are faked. The rest about what is
// not saved is in the tests of its page, such as pages/HealthVisits.test.tsx, and
// about a sign-out in MemberSession.test.tsx.

const NOTE = "The knee needs rest.";
const LATER = Date.now() + 5 * 24 * 60 * 60_000;
const NOON = new Date().setHours(12, 0, 0, 0);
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
  // A query that fails, as when the backend has an error of its own.
  failing: null as string | null,
  // This page's own, as each has modules of its own.
  useSession: null as unknown as typeof import("./lib/endedSession").useSession,
}));
vi.mock("./lib/goTo", () => ({ goTo: (url: string) => void page.went.push(url) }));

// A Convex client signed in as whoever AuthKit's session is of.
type Query = Parameters<typeof getFunctionName>[0];
vi.mock("convex/react", () => ({
  useConvexAuth: () => {
    const { user, isLoading, getAccessToken } = page.useSession();
    // Without a token the Member is signed out for Convex, whatever AuthKit says.
    const [ended, setEnded] = useState(false);
    page.renew = () =>
      getAccessToken({ forceRefresh: true }).catch((err: unknown) => {
        setEnded(true);
        throw err;
      });
    // Convex has to accept the session first, which takes a moment.
    const [accepted, setAccepted] = useState(false);
    useEffect(() => {
      if (!user) return setAccepted(false);
      const timer = setTimeout(() => setAccepted(true));
      return () => clearTimeout(timer);
    }, [user]);
    return { isLoading: isLoading || (!!user && !accepted), isAuthenticated: !!user && accepted && !ended };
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
      "health:hasReminders": me === "dana",
      "shopping:list": { open: [{ _id: "item", version: 1, name: "Milk", aisle: "other", listedAt: 0, addedBy: { _id: me, name }, byAgent: false, mayChange: true }], got: [], add: "allow", mayTick: true },
      "shopping:aisles": { order: [], mayOrder: false },
    };
    if (getFunctionName(query) === page.failing) throw new Error("Server Error");
    return answers[getFunctionName(query)];
  },
  // The past Doses: one from two days ago.
  useQueries: (queries: Record<string, { query: Query }>) => {
    const me = page.useSession().user?.id as Who | undefined;
    const past = me && { scheduled: [{ medicationId: `${me}s`, name: MEMBERS[me].takes, dueAt: NOON - 2 * 24 * 60 * 60_000, timeZone: "UTC" }], asNeeded: [], mayMark: true };
    const answers: Record<string, unknown> = { "health:pastDoses": past, "notes:list": me && { notes: [], takenOff: [], add: "allow" } };
    return Object.fromEntries(Object.entries(queries).map(([key, { query }]) => [key, answers[getFunctionName(query)]]));
  },
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: () => {} }),
  useAction: () => vi.fn(),
  // What is bought often, which the page of the Shopping List asks for once.
  useConvex: () => ({ query: async () => ({ often: [], leftOut: [] }) }),
  useMutation: (mutation: Query) => async (args: unknown) => {
    if (!["health:markDose", "shopping:tick"].includes(getFunctionName(mutation))) return null;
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
async function comeBack(who: Who): Promise<void> {
  const before = page.went.length;
  fireEvent.click(await isOut());
  await waitFor(() => expect(page.went).toHaveLength(before + 1));
  const answer = workos.authorize(page.went[before]);
  sendBack(page.went[before], answer.form ? workos.fillInForm(who) : answer.code);
  await load();
}
async function signIn(who: Who): Promise<void> {
  await comeBack(who);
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
  Object.assign(page, { went: [], isOnline: true, marks: [], failing: null, answer: () => Promise.resolve({ status: "marked" }) });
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

describe("what waits in the other Areas", () => {
  const losses = {
    "a tick on the Shopping List made without a connection": {
      path: "/food/shopping",
      asks: "A tick on the Shopping List is not saved.",
      lose: async () => {
        page.isOnline = false;
        page.answer = () => new Promise(() => {});
        // The Convex client has the browser ask meanwhile.
        window.addEventListener("beforeunload", (e) => e.preventDefault());
        fireEvent.click(await screen.findByRole("checkbox", { name: "Got: Milk" }), { detail: 1 });
        expect(page.marks).toHaveLength(1);
      },
    },
    "a Note": {
      path: "/notes",
      asks: "What you wrote about a Note is not saved.",
      lose: async () => {
        fireEvent.click(await screen.findByRole("button", { name: "New Note" }));
        fireEvent.change(screen.getByLabelText("Text"), { target: { value: NOTE } });
      },
    },
  };

  describe.each(Object.entries(losses))("%s", (_, { path, asks, lose }) => {
    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ["performance"] });
      window.history.replaceState({}, "", path);
      await load();
      await comeBack("dana");
      await screen.findByRole("button", { name: "Sign out" });
      vi.advanceTimersByTime(1000);
      await lose();
    });
    const isGone = async (next: Who, sent: number) => {
      await comeBack(next);
      await screen.findByRole("button", { name: "Sign out" });
      expect(window.location.pathname).toBe(path);
      for (const again of [async () => {}, load]) {
        await again();
        await screen.findByRole("button", { name: "Sign out" });
        expect(everything()).not.toContain(NOTE);
        expect(screen.queryByText(/not sent yet|not saved/)).toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
        expect(page.marks).toHaveLength(sent);
      }
    };

    it.each(["theo", "dana"] as const)("is asked about at a sign-out without a connection, and is nothing of %s, who is in next with one tap", async (next) => {
      const sent = page.marks.length;
      workos.offline = true;
      fireEvent.click(button("Sign out"));
      expect(screen.getByText(new RegExp(`^${asks}`))).toBeInTheDocument();
      fireEvent.click(button("Sign out and lose it"));
      await waitFor(() => expect(localStorage.getItem("forteFamily.sessionToEnd")).not.toBeNull());
      expect(leaves()).toBe(true);
      await load();
      await isOut();
      expect(screen.queryByRole("alert")).toBeNull();
      page.isOnline = true;
      workos.offline = false;
      await isGone(next, sent);
    });

    it.each(["theo", "dana"] as const)("is said to be gone when the session ends by itself, and is nothing of %s, who is in next with one tap", async (next) => {
      const sent = page.marks.length;
      workos.signOutPage();
      await act(async () => await expect(page.renew()).rejects.toThrow());
      await isOut();
      expect(screen.getByRole("alert")).toHaveTextContent("Your session ended before what you wrote or marked was saved, so it is gone.");
      page.isOnline = true;
      await isGone(next, sent);
    });
  });
});

describe.each([
  ["a page", "family:get", "This page can't be shown now"],
  ["the app", "members:viewer", "The app can't be shown now"],
])("when %s has failed", (what, failing, says) => {
  const works = () => {
    page.failing = null;
    window.history.replaceState({}, "", "/health/visits");
  };
  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await danaOpens("/health/visits");
    page.failing = failing;
    window.history.replaceState({}, "", "/theme");
    await load();
    await screen.findByRole("heading", { name: says });
  });
  const leadsToSignIn = async () => {
    await isOut();
    expect(document.body.textContent).not.toMatch(/Something went wrong|can't be shown/);
    page.failing = null;
    await comeBack("theo");
    await screen.findByRole("button", { name: "Sign out" });
    works();
    await load();
    await isIn("theo");
  };

  it("a session that ends by itself leads to the sign-in", async () => {
    workos.signOutPage();
    await act(async () => await expect(page.renew()).rejects.toThrow());
    await leadsToSignIn();
  });

  it("a sign-out in another tab hides it, and leads to the sign-in", async () => {
    workos.signOutPage();
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.setItem("forteFamily.signedOut", String(Date.now() + 1));
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "forteFamily.signedOut" })));
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(document.body.textContent).not.toMatch(/Something went wrong|can't be shown/);
    await load();
    await leadsToSignIn();
  });

  it("someone else's sign-in in another tab hides it, and the app is theirs", async () => {
    workos.signOutPage();
    const answer = await workos.fetch("https://api.workos.com/user_management/authenticate", { body: JSON.stringify({ grant_type: "authorization_code", code: workos.fillInForm("theo") }) });
    localStorage.setItem(REFRESH_TOKEN_KEY, ((await answer.json()) as { refresh_token: string }).refresh_token);
    await act(async () => await expect(page.renew()).rejects.toThrow("Someone else is signed in"));
    expect(document.body.textContent).not.toMatch(/Something went wrong|can't be shown/);
    works();
    await load();
    await isIn("theo");
  });

  // Without the menu there is no "Sign out".
  if (what === "a page") {
    it("a sign-out without a connection holds", async () => {
      workos.offline = true;
      fireEvent.click(button("Sign out"));
      await waitFor(() => expect(localStorage.getItem("forteFamily.sessionToEnd")).not.toBeNull());
      await load();
      await isOut();
      workos.offline = false;
      await leadsToSignIn();
    });
  }
});

it("a sign-out that the app does not ask about leaves the question to the browser, and holds whatever the answer", async () => {
  await danaOpens("/health/medications");
  // The Convex client has it asked, say about a Chore on its way.
  window.addEventListener("beforeunload", (e) => e.preventDefault());
  fireEvent.click(button("Sign out"));
  await waitFor(() => expect(localStorage.getItem("forteFamily.sessionToEnd")).not.toBeNull());
  expect(leaves()).toBe(false);
  // "Stay", and then a reload.
  expect(screen.getByText("Signing out…")).toBeInTheDocument();
  await load();
  await signIn("theo");
});

describe.each([
  ["today's Doses", "/health/medications"],
  ["the past Doses", "/health/medications/past"],
])("a mark that is on its way from the page of %s", (_, path) => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    await danaOpens(path);
    vi.advanceTimersByTime(1000);
    page.answer = () => new Promise(() => {});
    fireEvent.click(button(/^Mark as taken: White drops/));
    expect(page.marks).toHaveLength(1);
  });

  const isNotMadeFor = async (next: Who) => {
    expect(everything()).not.toContain("White drops");
    await signIn(next);
    expect(window.location.pathname).toBe(path);
    expect(screen.queryByRole("alert")).toBeNull();
    await load();
    await isIn(next);
    expect(page.marks).toHaveLength(1);
  };

  it.each(["theo", "dana"] as const)("is let go at a sign-out, and %s is in next with one tap", async (next) => {
    workos.offline = true;
    fireEvent.click(button("Sign out"));
    expect(screen.getByText(/^A change to a Dose is not saved\./)).toBeInTheDocument();
    fireEvent.click(button("Sign out and lose it"));
    await waitFor(() => expect(localStorage.getItem("forteFamily.sessionToEnd")).not.toBeNull());
    await load();
    await isOut();
    workos.offline = false;
    await isNotMadeFor(next);
  });

  it.each(["theo", "dana"] as const)("is said to be gone when the session ends by itself, and %s is in next with one tap", async (next) => {
    workos.signOutPage();
    await act(async () => await expect(page.renew()).rejects.toThrow());
    await isOut();
    expect(screen.getByRole("alert")).toHaveTextContent("Your session ended before what you wrote or marked was saved, so it is gone.");
    await isNotMadeFor(next);
  });
});

describe("a tap on a Reminder of Dana's on a shared tablet", () => {
  const tap = async () => {
    window.history.replaceState({}, "", "/reminder");
    await load();
  };
  const signsOutOffline = async (who: Who) => {
    window.history.replaceState({}, "", "/health/medications");
    await load();
    await signIn(who);
    workos.offline = true;
    fireEvent.click(button("Sign out"));
    await waitFor(() => expect(localStorage.getItem("forteFamily.sessionToEnd")).not.toBeNull());
    workos.offline = false;
  };
  const before = {
    "that nobody used": async () => {},
    "that Dana signed out on": async () => await signsOutOffline("dana"),
    "that Theo signed out on": async () => await signsOutOffline("theo"),
  };

  describe.each(Object.entries(before))("%s", (_, happened) => {
    beforeEach(async () => {
      await happened();
      await tap();
      await isOut();
      expect(document.body.textContent).not.toMatch(/Reminder|White drops|Cough syrup/);
    });

    it("leads Dana to their Medications, after one tap to sign in", async () => {
      await comeBack("dana");
      await isIn("dana");
      expect(window.location.pathname).toBe("/health/medications");
    });

    it("tells Theo that there is nothing for them, after one tap to sign in", async () => {
      await comeBack("theo");
      expect(await screen.findByText(/^There is nothing here for you now\./)).toBeInTheDocument();
      expect(everything()).not.toMatch(/White drops|Dana|dana/);
    });
  });

  it("tells Theo, who is signed in, that there is nothing for them, and leaves them signed in", async () => {
    window.history.replaceState({}, "", "/health/medications");
    await load();
    await signIn("theo");
    await tap();
    expect(await screen.findByText(/^There is nothing here for you now\./)).toBeInTheDocument();
    expect(everything()).not.toMatch(/White drops|Dana|dana/);
    window.history.replaceState({}, "", "/health/medications");
    await load();
    await isIn("theo");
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
