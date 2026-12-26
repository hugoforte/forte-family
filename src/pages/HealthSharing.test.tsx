import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useReducer } from "react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";

const state = vi.hoisted(() => ({
  viewer: undefined as unknown,
  people: undefined as unknown,
  shares: {} as Record<string, unknown>,
  toShare: undefined as unknown,
  withMe: [] as unknown[],
  // What each share opens, by its id.
  opens: {} as Record<string, unknown>,
  values: [] as unknown[],
  // Every question, with what came along.
  asked: [] as [string, Record<string, unknown>][],
  calls: [] as [string, unknown][],
  result: { status: "applied" } as unknown,
  failure: null as Error | null,
  answer: null as Promise<void> | null,
  read: vi.fn(),
  closed: [] as string[],
  drawFails: false,
  waits: false,
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
}));

// Asked again by every query on the page, as live ones are.
const listeners = vi.hoisted(() => new Set<() => void>());
const useLive = () => {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(again);
    return () => void listeners.delete(again);
  }, []);
};
const refresh = () => act(() => listeners.forEach((again) => again()));

const NOT_YOURS = "There is no such Health record, or you may not open it";
function answerOf(name: string, args: Record<string, string>): unknown {
  state.asked.push([name, args]);
  if (name === "members:viewer") return state.viewer;
  if (name === "health:people") return state.people;
  if (name === "health:shares") return state.shares[args.memberId];
  if (name === "health:toShare") return state.toShare;
  if (name === "health:sharedWithMe") return state.withMe;
  if (name === "health:shared") return state.opens[args.shareId] ?? new ConvexError(NOT_YOURS);
  if (name === "health:sharedObservations") return state.values;
  if (name === "health:documents") return { documents: [{ ...REPORT, isWaiting: state.waits }], isMadeUpOnly: false };
  if (name === "health:document") return { ...REPORT, isWaiting: state.waits };
  if (name === "health:values") return { values: [] };
  if (name === "health:documentsAsked") return [];
  if (name === "health:latest") return [{ _id: "o1", kind: "pulse", at: 1, value: 60, version: 1 }];
  if (name === "health:trend") return { points: [] };
  if (name === "health:recent") return [];
  // What the rest of the app asks for is not under test here.
  return undefined;
}
const thrown = (value: unknown) => {
  if (value instanceof Error) throw value;
  return value;
};
type Query = Parameters<typeof getFunctionName>[0];
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useAction: (action: Query) => (args: unknown) => state.read(getFunctionName(action), args),
  useQuery: (query: Query, args: Record<string, string>) => {
    useLive();
    return thrown(answerOf(getFunctionName(query), args));
  },
  useQueries: (queries: Record<string, { query: Query; args: Record<string, string> }>) => {
    useLive();
    return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, answerOf(getFunctionName(query), args)]));
  },
  usePaginatedQuery: (query: Query, args: Record<string, string>) => {
    useLive();
    return { results: thrown(answerOf(getFunctionName(query), args)) as unknown[], status: "Exhausted", loadMore: () => {} };
  },
  useMutation: (mutation: Query) => async (args: unknown) => {
    state.calls.push([getFunctionName(mutation), args]);
    await state.answer;
    if (state.failure) throw state.failure;
    return state.result;
  },
  useConvexConnectionState: () => {
    useLive();
    return state.connection;
  },
}));
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: vi.fn() }) }));
vi.mock("../lib/files", () => ({
  openFile: async ({ bytes }: { bytes: string }) => ({
    pages: 1,
    draw: async () => {
      if (state.drawFails) throw new Error("no canvas");
      return `${bytes}, page 1`;
    },
    close: () => state.closed.push(bytes),
  }),
}));

const { default: App } = await import("../App");

const day = (month: number, date: number, hour = 9, minute = 30) => new Date(2026, month - 1, date, hour, minute).getTime();
const NOW = day(12, 26, 10, 0);
const dana = { _id: "dana", name: "Dana Marlowe", role: "parent" } as unknown as Doc<"members">;
const theo = { _id: "theo", name: "Theo Marlowe", role: "child" } as unknown as Doc<"members">;
const FAMILY = [
  { _id: "dana", name: "Dana Marlowe", isMe: true },
  { _id: "theo", name: "Theo Marlowe", isMe: false },
];
const REPORT = { _id: "d1", kind: "labReport", title: "Cholesterol", from: "Northside Lab", at: day(12, 1), isPicture: false, isWaiting: false, version: 4 };
const VISIT = { what: "visit", kind: "dentist", with: "Dr. Alvarez", at: day(12, 28) };
const KIND = { what: "kind", kind: "pulse" };
const DOCUMENT = { what: "document", kind: "labReport", title: "Cholesterol", from: "Northside Lab", at: day(12, 1) };
const daily = (amount: string, from: number, until?: number) => ({ amount, times: [8 * 60], days: [0, 1, 2, 3, 4, 5, 6], timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, from, until });
const person = (_id: string, name: string, isSharedWith = false) => ({ _id, name, isChild: false, isSharedWith });
const one = (seen: object, withThem: object[], of = "r1") => ({ of, seen, with: withThem.map((w, i) => ({ shareId: `s${i + 1}`, name: "Avery Marlowe", since: day(12, 20), state: "seen", ...w })) });

function show(at: string | { pathname: string; state: unknown }, viewer = dana) {
  state.viewer = viewer;
  if (viewer === theo) state.people = [{ _id: "theo", name: "Theo Marlowe", isMe: true }];
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/health", at], initialIndex: 1 });
  render(<RouterProvider router={router} />);
  return router;
}
const main = () => screen.getByRole("main");
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const list = (name: string) => within(screen.getByRole("list", { name }));
const lost = { isWebSocketConnected: false, connectionRetries: 2 };
const online = { isWebSocketConnected: true, connectionRetries: 0 };

let confirmed: ReturnType<typeof vi.spyOn>;
let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(state, {
    people: FAMILY,
    shares: { dana: { shares: [], asked: [] }, theo: { shares: [], asked: [] } },
    toShare: { seen: VISIT, version: 3, people: [person("avery", "Avery Marlowe"), person("theo", "Theo Marlowe"), person("wren", "Wren Marlowe")], isAsked: false },
    withMe: [],
    opens: {},
    values: [],
    asked: [],
    calls: [],
    result: { status: "applied" },
    failure: null,
    answer: null,
    closed: [],
    drawFails: false,
    waits: false,
    connection: online,
  });
  state.read.mockReset().mockResolvedValue({ contentType: "application/pdf", bytes: "Ferritin 38" });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the form to share", () => {
  const about = (what: string, of: string, whose = "dana") => ({ pathname: "/health/share", state: { whose, what, of } });
  const tick = (name: RegExp) => fireEvent.click(screen.getByRole("checkbox", { name }));

  it("shows what the others will see, and what goes along, before anyone is chosen", () => {
    show(about("visit", "v1"));
    expect(list("What they will see").getAllByRole("listitem").map((li) => li.textContent)).toEqual([expect.stringMatching(/^Dentist, Dr\. AlvarezMon, Dec 28/)]);
    expect(list("What goes along").getAllByRole("listitem").map((li) => li.textContent)).toEqual(["They do not see its note, nor that there is one.", "If the Visit changes, they see the change."]);
    expect(main()).toHaveTextContent("They can read it, and nothing else: not change it, and not share it with others.");
    expect(main()).toHaveTextContent("Whoever joins the Family later does not see it.");
    expect(main()).toHaveTextContent("What someone saw until then, or took a picture of, cannot be taken back.");
    for (const box of screen.getAllByRole("checkbox")) expect(box).not.toBeChecked();
    expect(state.asked.filter(([name]) => name === "health:toShare")[0]).toEqual(["health:toShare", { memberId: "dana", what: "visit", of: "v1" }]);
    expect(state.calls).toEqual([]);
  });

  it.each([
    ["kind", KIND, /Pulse.*They see each value added once it is shared, also next week or next year, until it is stopped\.They see no value from before that, and none from a report\./],
    ["medication", { what: "medication", name: "White tablet", schedules: [daily("10 mg", day(12, 1), day(12, 27, 0, 0)), daily("20 mg", day(12, 27, 0, 0))] }, /White tablet 10 mgEvery day at 8:00 AMFrom tomorrow: 20 mg, every day at 8:00 AM.*They do not see which Doses were taken, nor its Reminder\./],
    ["medication", { what: "medication", name: "Old tablet", schedules: [daily("5 mg", day(1, 1), day(6, 1))], stoppedAt: day(6, 1) }, /Old tablet 5 mgStopped Jun 1/],
    ["document", DOCUMENT, /CholesterolLab Report · Dec 1 · Northside Lab.*They can open the whole file, with every name, date and value in it\.They do not see the list of values typed in from it\./],
  ])("says of a %s what the backend would give", (what, seen, says) => {
    state.toShare = { ...(state.toShare as object), seen };
    show(about(what, "x1"));
    expect(main().textContent!.replaceAll("\u00a0", " ")).toMatch(says);
  });

  it("shows the file itself beside a report", async () => {
    state.toShare = { ...(state.toShare as object), seen: DOCUMENT };
    show(about("document", "d1"));
    expect(await screen.findByRole("img", { name: /The file of Lab Report Cholesterol/ })).toBeInTheDocument();
    expect(state.read).toHaveBeenCalledExactlyOnceWith("health:file", { documentId: "d1" });
  });

  it("shares with those who are ticked, of the version that is on the page, and says so on the list", async () => {
    const router = show(about("visit", "v1"));
    tick(/Avery/);
    tick(/Wren/);
    tick(/Wren/);
    click("Share");
    await waitFor(() => expect(router.state.location.pathname).toBe("/health/sharing"));
    expect(state.calls).toEqual([["health:addShare", { memberId: "dana", what: "visit", of: "v1", version: 3, withIds: ["avery"] }]]);
    expect(main()).toHaveTextContent("Shared with Avery Marlowe.");
  });

  it("sends no version of a kind, which has none", async () => {
    state.toShare = { ...(state.toShare as object), seen: KIND, version: undefined };
    show(about("kind", "pulse"));
    tick(/Avery/);
    click("Share");
    await waitFor(() => expect(state.calls).toEqual([["health:addShare", { memberId: "dana", what: "kind", of: "pulse", withIds: ["avery"] }]]));
  });

  it("ticks everyone of today at once, by name, and nobody who sees it already", async () => {
    state.toShare = { ...(state.toShare as object), people: [person("avery", "Avery Marlowe", true), person("theo", "Theo Marlowe"), person("wren", "Wren Marlowe")] };
    show(about("visit", "v1"));
    expect(screen.getByRole("checkbox", { name: "Avery Marlowe sees it already" })).toBeDisabled();
    click("Everyone in the Family today");
    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeChecked();
    click("Share");
    await waitFor(() => expect(state.calls).toHaveLength(1));
    expect(state.calls[0][1]).toMatchObject({ withIds: ["theo", "wren"] });
  });

  it("shares once, however often it is sent while it is on its way", async () => {
    let answer = () => {};
    state.answer = new Promise<void>((resolve) => (answer = resolve));
    show(about("visit", "v1"));
    tick(/Avery/);
    const form = screen.getByRole("form", { name: "Share" });
    for (let i = 0; i < 3; i++) await act(async () => fireEvent.submit(form));
    expect(state.calls).toHaveLength(1);
    await act(async () => answer());
  });

  it("leaves a Member who went elsewhere while it was saving where they are", async () => {
    let answer = () => {};
    state.answer = new Promise<void>((resolve) => (answer = resolve));
    const router = show(about("visit", "v1"));
    tick(/Avery/);
    click("Share");
    await act(async () => router.navigate("/health/medications"));
    await act(async () => answer());
    expect(state.calls).toHaveLength(1);
    expect(router.state.location.pathname).toBe("/health/medications");
  });

  it("shares nothing with nobody", () => {
    show(about("visit", "v1"));
    click("Share");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose who to share it with");
    expect(state.calls).toEqual([]);
  });

  it("does not share what changed under the finger before it was looked at again", async () => {
    show(about("visit", "v1"));
    tick(/Avery/);
    state.toShare = { ...(state.toShare as object), seen: { ...VISIT, with: "Dr. Bo" }, version: 4 };
    refresh();
    click("Share");
    expect(screen.getByRole("alert")).toHaveTextContent("This changed while you looked at it. Look at it again, then share it.");
    expect(state.calls).toEqual([]);
    expect(main()).toHaveTextContent("Dr. Bo");
    click("Share");
    await waitFor(() => expect(state.calls).toEqual([["health:addShare", expect.objectContaining({ version: 4 })]]));
  });

  it("stays with what was ticked when the backend refuses", async () => {
    state.failure = new ConvexError("Someone you chose has left the Family");
    const router = show(about("visit", "v1"));
    tick(/Avery/);
    click("Share");
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone you chose has left the Family");
    expect(screen.getByRole("checkbox", { name: /Avery/ })).toBeChecked();
    expect(router.state.location.pathname).toBe("/health/share");
  });

  it("asks a Parent for a Child, who shares by name only", async () => {
    state.toShare = { ...(state.toShare as object), people: [person("wren", "Wren Marlowe"), person("zoe", "Zoe Marlowe")] };
    state.result = { status: "proposed" };
    show(about("visit", "v1", "theo"), theo);
    expect(screen.queryByRole("button", { name: /Everyone/ })).toBeNull();
    expect(main()).toHaveTextContent("A Parent looks at it first. Nobody else sees it until a Parent says yes.");
    tick(/Wren/);
    click("Send to a Parent");
    expect(await screen.findByText("Sent to a Parent as a Proposal. Wren Marlowe can see it once a Parent says yes.")).toBeInTheDocument();
  });

  it("takes no second ask, and says so when there is nobody", () => {
    state.toShare = { ...(state.toShare as object), isAsked: true };
    show(about("visit", "v1", "theo"), theo);
    expect(main()).toHaveTextContent("You already asked a Parent about sharing this. It waits for their answer.");
    expect(screen.getByRole("link", { name: "Take it back under Sharing" })).toHaveAttribute("href", "/health/sharing");
    expect(screen.queryByRole("checkbox")).toBeNull();
    state.toShare = { ...(state.toShare as object), isAsked: false, people: [] };
    refresh();
    expect(main()).toHaveTextContent("There is nobody to share it with. Your Parents see your Health anyway");
    expect(screen.queryByRole("button", { name: "Send to a Parent" })).toBeNull();
  });

  it("leaves nothing of what it is about with the address, and is the list without it", async () => {
    const router = show(about("kind", "pulse"));
    await waitFor(() => expect(router.state.location.state).toEqual({ whose: "dana" }));
    expect(router.state.location).toMatchObject({ pathname: "/health/share", search: "", hash: "" });
    expect(document.title).not.toMatch(/pulse/i);
    cleanup();
    const again = show({ pathname: "/health/share", state: { whose: "dana" } });
    await waitFor(() => expect(again.state.location.pathname).toBe("/health/sharing"));
  });
});

describe("the way to the form", () => {
  it("is beside a Member's own report and kind, and not beside a Child's", async () => {
    const router = show({ pathname: "/health/trends", state: { whose: "dana", kind: "pulse" } });
    fireEvent.click(screen.getByRole("link", { name: "Share Pulse" }));
    expect(router.state.location.pathname).toBe("/health/share");
    expect(state.asked.filter(([name]) => name === "health:toShare")[0][1]).toEqual({ memberId: "dana", what: "kind", of: "pulse" });
    cleanup();
    show({ pathname: "/health/trends", state: { whose: "theo", kind: "pulse" } });
    expect(screen.queryByRole("link", { name: /^Share/ })).toBeNull();
    cleanup();
    show("/health/reports");
    click(/^Open/);
    expect(await screen.findByRole("link", { name: "Share Cholesterol" })).toBeInTheDocument();
    cleanup();
    show({ pathname: "/health/reports", state: { whose: "theo" } });
    click(/^Open/);
    expect(await screen.findByRole("button", { name: "Back to the reports" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Share/ })).toBeNull();
  });

  it("is not beside a report that waits for a Parent", async () => {
    state.waits = true;
    show("/health/reports", theo);
    click(/^Open/);
    expect(await screen.findByRole("button", { name: "Back to the reports" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Share/ })).toBeNull();
  });
});

describe("the page of Sharing", () => {
  const sharing = (whose = "dana") => ({ pathname: "/health/sharing", state: { whose } });
  const who = (what: string) => list(`Who sees ${what}`).getAllByRole("listitem").map((li) => li.textContent);

  it("lists what a Member shares, with whom, since when and who said yes", () => {
    state.shares.dana = { shares: [one(VISIT, [{}, { name: "Theo Marlowe", since: day(12, 24) }]), one(KIND, [{ shareId: "s9" }], "pulse")], asked: [] };
    show(sharing());
    expect(who("Dentist, Dr. Alvarez")).toEqual(["Avery MarloweSince Dec 20Stop", "Theo MarloweSince Dec 24Stop"]);
    expect(who("Pulse")).toEqual(["Avery MarloweSince Dec 20Stop"]);
    cleanup();
    state.shares.theo = { shares: [one(VISIT, [{ name: "Wren Marlowe", by: "Avery Marlowe" }])], asked: [] };
    show(sharing("theo"));
    expect(who("Dentist, Dr. Alvarez")).toEqual(["Wren MarloweSince Dec 20, Avery Marlowe said yesStop"]);
    // A Parent looks at a Child's here, and not at what is shared with the Parent.
    expect(screen.queryByRole("heading", { name: "Shared with you" })).toBeNull();
  });

  it("stops for one at once, after a question that says what cannot be taken back", async () => {
    state.shares.dana = { shares: [one(VISIT, [{}, { name: "Theo Marlowe" }])], asked: [] };
    show(sharing());
    confirmed.mockReturnValueOnce(false);
    click("Stop sharing Dentist, Dr. Alvarez with Theo Marlowe");
    expect(state.calls).toEqual([]);
    click("Stop sharing Dentist, Dr. Alvarez with Theo Marlowe");
    expect(confirmed).toHaveBeenLastCalledWith("Stop sharing this with Theo Marlowe? It leaves their app at once. What someone saw until then, or took a picture of, cannot be taken back.");
    await waitFor(() => expect(main()).toHaveTextContent("No longer shared with Theo Marlowe."));
    expect(state.calls).toEqual([["health:stopShare", { shareId: "s2" }]]);
  });

  it("stops for everyone who sees it", async () => {
    state.shares.dana = { shares: [one(VISIT, [{}, { name: "Theo Marlowe" }])], asked: [] };
    show(sharing());
    click("Stop sharing Dentist, Dr. Alvarez with everyone");
    await waitFor(() => expect(main()).toHaveTextContent("No longer shared with Avery Marlowe and Theo Marlowe."));
    expect(state.calls).toEqual([["health:stopShare", { shareId: "s1" }], ["health:stopShare", { shareId: "s2" }]]);
  });

  it("does not say that it stopped before it has", async () => {
    state.shares.dana = { shares: [one(VISIT, [{}])], asked: [] };
    let arrive = () => {};
    state.answer = new Promise((resolve) => (arrive = resolve));
    state.connection = lost;
    show(sharing());
    click(/^Stop sharing/);
    expect(main()).toHaveTextContent("No connection, so it is still shared. It stops as soon as there is one: keep this page open.");
    expect(main()).not.toHaveTextContent("No longer shared");
    expect(screen.getByRole("button", { name: /^Stop sharing/ })).toHaveTextContent("Stopping…");
    // A second tap is not a second stop.
    click(/^Stop sharing/);
    expect(state.calls).toHaveLength(1);
    await act(async () => arrive());
    expect(main()).toHaveTextContent("No longer shared with Avery Marlowe.");
  });

  it("says when a stop failed", async () => {
    state.shares.dana = { shares: [one(VISIT, [{}])], asked: [] };
    state.failure = new ConvexError("Nothing was stopped");
    show(sharing());
    click(/^Stop sharing/);
    expect(await screen.findByText("Nothing was stopped")).toBeInTheDocument();
    expect(main()).not.toHaveTextContent("No longer shared");
  });

  it("says when nobody sees a share, and why, and offers it again after a restore", async () => {
    state.shares.dana = { shares: [one(VISIT, [{ state: "restored" }, { name: "Theo Marlowe", state: "theirAccessIsOff" }], "v1")], asked: [] };
    const router = show(sharing());
    expect(who("Dentist, Dr. Alvarez")).toEqual([
      "Avery MarloweSince Dec 20Share againTake offAvery Marlowe does not see it. It ended when the app was restored from a Backup, or set back to an earlier version.",
      "Theo MarloweSince Dec 20StopTheo Marlowe does not see it while their Access to Health is Off.",
    ]);
    click("Take off the list: Dentist, Dr. Alvarez with Avery Marlowe");
    expect(confirmed).not.toHaveBeenCalled();
    await waitFor(() => expect(state.calls).toEqual([["health:stopShare", { shareId: "s1" }]]));
    fireEvent.click(screen.getByRole("link", { name: "Share Dentist, Dr. Alvarez again" }));
    expect(router.state.location.pathname).toBe("/health/share");
    expect(state.asked.filter(([name]) => name === "health:toShare")[0][1]).toEqual({ memberId: "dana", what: "visit", of: "v1" });
  });

  it("tells the Owner kindly that one is off the other's list, and offers it again", async () => {
    state.shares.theo = { shares: [one(VISIT, [{ name: "Wren Marlowe", state: "takenOff", by: "Dana Marlowe" }])], asked: [] };
    show(sharing("theo"), theo);
    const said = "Wren Marlowe does not have this on their list any more. Anyone can tidy their list: it says nothing about what was shared.";
    expect(who("Dentist, Dr. Alvarez")).toEqual([`Wren MarloweSince Dec 20, Dana Marlowe said yesShare againTake off${said} You can share it again.`]);
    expect(screen.getByRole("link", { name: "Share Dentist, Dr. Alvarez again" })).toBeInTheDocument();
    click("Take off the list: Dentist, Dr. Alvarez with Wren Marlowe");
    expect(confirmed).not.toHaveBeenCalled();
    await waitFor(() => expect(state.calls).toEqual([["health:stopShare", { shareId: "s1" }]]));
    cleanup();
    state.people = FAMILY;
    show(sharing("theo"));
    expect(who("Dentist, Dr. Alvarez")).toEqual([`Wren MarloweSince Dec 20, Dana Marlowe said yesTake off${said}`]);
  });

  it("offers a Child's share that a restore ended to the Child again, and to no Parent", () => {
    state.shares.theo = { shares: [one(VISIT, [{ name: "Wren Marlowe", state: "restored", by: "Dana Marlowe" }])], asked: [] };
    show(sharing("theo"));
    expect(main()).toHaveTextContent("Wren Marlowe does not see it.");
    expect(screen.queryByRole("link", { name: /^Share .* again$/ })).toBeNull();
    cleanup();
    show(sharing("theo"), theo);
    expect(screen.getByRole("link", { name: "Share Dentist, Dr. Alvarez again" })).toBeInTheDocument();
  });

  it("tells a Parent what a Child asked to share, and a Child that it waits", () => {
    state.shares.theo = { shares: [one(VISIT, [{ name: "Wren Marlowe", state: "ownersAccessIsOff", by: "Dana Marlowe" }])], asked: [{ proposalId: "p1", seen: KIND, with: ["Wren Marlowe"] }] };
    show(sharing("theo"));
    expect(screen.getByRole("heading", { name: "Theo asked to share" })).toBeInTheDocument();
    expect(list("Asked for").getByRole("listitem")).toHaveTextContent(/^PulseEach new valueWith Wren MarloweDecide in Proposals$/);
    expect(main()).toHaveTextContent("Wren Marlowe does not see it while the Access to Health of Theo Marlowe is Off.");
    expect(main()).toHaveTextContent("Only Theo can ask to share something of theirs, and a Parent says yes. You can stop it here.");
    cleanup();
    show(sharing("theo"), theo);
    expect(screen.getByRole("heading", { name: "Waiting for a Parent" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Decide in Proposals" })).toBeNull();
  });

  describe("lets a Child take back what they asked for", () => {
    const asks = [
      { proposalId: "p1", seen: KIND, with: ["Wren Marlowe"] },
      { proposalId: "p2", seen: VISIT, with: ["Wren Marlowe"] },
    ];
    const taken = "Take it back: Dentist, Dr. Alvarez with Wren Marlowe";
    beforeEach(() => {
      state.shares.theo = { shares: [], asked: asks };
      state.result = { status: "takenBack" };
    });

    it("after a question, once, and says so when it is gone", async () => {
      show(sharing("theo"), theo);
      confirmed.mockReturnValueOnce(false);
      click(taken);
      expect(confirmed).toHaveBeenCalledWith("Take this back: Dentist, Dr. Alvarez with Wren Marlowe? No Parent sees it any more. You can ask again.");
      expect(state.calls).toEqual([]);

      let answer = () => {};
      state.answer = new Promise((resolve) => (answer = resolve));
      screen.getByRole("button", { name: taken }).focus();
      click(taken);
      click("Taking it back…");
      expect(state.calls).toEqual([["health:takeBackAsk", { proposalId: "p2" }]]);
      expect(screen.queryByRole("status")).toBeNull();
      // The other one stays, with a button of its own.
      state.shares.theo = { shares: [], asked: asks.slice(0, 1) };
      refresh();
      await act(async () => answer());
      expect(screen.getByRole("status")).toHaveTextContent("Taken back: Dentist, Dr. Alvarez with Wren Marlowe.");
      expect(screen.getByRole("status")).toHaveFocus();
      expect(screen.getAllByRole("button", { name: /^Take it back/ }).map((b) => b.getAttribute("aria-label"))).toEqual(["Take it back: Pulse with Wren Marlowe"]);
    });

    it("and says so when it failed, or that it waits for a connection", async () => {
      show(sharing("theo"), theo);
      state.failure = new Error("Server Error");
      click(taken);
      expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
      state.failure = null;
      state.answer = new Promise(() => {});
      click(taken);
      expect(screen.queryByRole("alert")).toBeNull();
      state.connection = lost;
      refresh();
      expect(list("Asked for").getAllByRole("listitem")[1]).toHaveTextContent("No connection, so it still waits for a Parent. It is taken back as soon as there is one: keep this page open.");
    });

    it("and says so on the page when a Parent's yes took the ask along before the answer came", async () => {
      show(sharing("theo"), theo);
      let answer = () => {};
      state.answer = new Promise((resolve) => (answer = resolve));
      state.failure = new ConvexError("A Parent has answered this by now.");
      click(taken);
      state.shares.theo = { shares: [one(VISIT, [{ name: "Wren Marlowe", by: "Dana Marlowe" }])], asked: asks.slice(0, 1) };
      refresh();
      await act(async () => answer());
      expect(screen.getByRole("status")).toHaveTextContent("Not taken back: Dentist, Dr. Alvarez with Wren Marlowe. A Parent has answered this by now.");
      expect(screen.getByRole("status")).toHaveFocus();
    });

    it("and says so anew for a second one of the same name", async () => {
      state.shares.theo = { shares: [], asked: [asks[1], { ...asks[1], proposalId: "p3" }] };
      show(sharing("theo"), theo);
      for (const left of [1, 0]) {
        const next = screen.getAllByRole("button", { name: taken })[0];
        next.focus();
        fireEvent.click(next);
        expect(screen.queryByRole("status")).toBeNull();
        state.shares.theo = { shares: [], asked: [{ ...asks[1], proposalId: "p3" }].slice(0, left) };
        refresh();
        await act(async () => {});
        expect(screen.getByRole("status")).toHaveTextContent("Taken back: Dentist, Dr. Alvarez with Wren Marlowe.");
        expect(screen.getByRole("status")).toHaveFocus();
      }
    });

    it("and offers it to no Parent", () => {
      show(sharing("theo"));
      expect(screen.getAllByRole("link", { name: "Decide in Proposals" })).toHaveLength(2);
      expect(screen.queryByRole("button", { name: /^Take it back/ })).toBeNull();
    });
  });

  it("lists what others share, whose it is, and opens what is more than its row", () => {
    state.withMe = [
      { shareId: "a", owner: "Avery Marlowe", since: day(12, 24), seen: VISIT },
      { shareId: "b", owner: "Wren Marlowe", since: day(12, 25), seen: DOCUMENT },
    ];
    const router = show(sharing());
    const rows = list("Shared with you").getAllByRole("listitem").map((li) => li.textContent);
    expect(rows).toEqual([expect.stringMatching(/^Dentist, Dr\. Alvarez.*Avery Marlowe shares this with you since Dec 24$/), "CholesterolLab Report · Dec 1 · Northside LabOpenTake off my listWren Marlowe shares this with you since Dec 25"]);
    fireEvent.click(screen.getByRole("link", { name: "Open Lab Report Cholesterol of Wren Marlowe" }));
    expect(router.state.location).toMatchObject({ pathname: "/health/shared", search: "", state: { shareId: "b" } });
  });

  it("takes what others share off the list after a question, once, and says so", async () => {
    const visits = { shareId: "a", owner: "Avery Marlowe", since: day(12, 24), seen: VISIT };
    const report = { shareId: "b", owner: "Wren Marlowe", since: day(12, 25), seen: DOCUMENT };
    state.withMe = [visits, report];
    show(sharing());
    const name = "Take off my list: Lab Report Cholesterol of Wren Marlowe";
    confirmed.mockReturnValueOnce(false);
    click(name);
    expect(confirmed).toHaveBeenCalledWith("Take Lab Report Cholesterol of Wren Marlowe off your list? You no longer see it, and Wren Marlowe sees that it is off your list. They can share it with you again.");
    expect(state.calls).toEqual([]);

    state.failure = new ConvexError(NOT_YOURS);
    click(name);
    expect(await screen.findByRole("alert")).toHaveTextContent(NOT_YOURS);
    state.failure = null;
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    screen.getByRole("button", { name }).focus();
    click(name);
    expect(screen.queryByRole("alert")).toBeNull();
    click("Taking it off…");
    click(/^Take off my list: Dentist/);
    expect(state.calls.slice(1)).toEqual([["health:leaveShare", { shareId: "b" }]]);
    state.withMe = [visits];
    refresh();
    await act(async () => answer());
    expect(screen.getByRole("status")).toHaveTextContent("Off your list: Lab Report Cholesterol of Wren Marlowe.");
    expect(screen.getByRole("status")).toHaveFocus();
    expect(list("Shared with you").getAllByRole("listitem")).toHaveLength(1);
  });

  it("says anew that one is off the list, for a second one of the same name", async () => {
    const [first, second] = ["a", "b"].map((shareId) => ({ shareId, owner: "Avery Marlowe", since: day(12, 24), seen: VISIT }));
    state.withMe = [first, second];
    show(sharing());
    for (const left of [[second], []]) {
      const next = screen.getAllByRole("button", { name: /^Take off my list/ })[0];
      next.focus();
      fireEvent.click(next);
      expect(screen.queryByText(/^Off your list/)).toBeNull();
      state.withMe = left;
      refresh();
      await act(async () => {});
      expect(screen.getByText("Off your list: Dentist, Dr. Alvarez of Avery Marlowe.")).toHaveFocus();
    }
  });

  it("is reached from the Health page, which says how much is shared with the Member, and not what", () => {
    state.withMe = [{ shareId: "a", owner: "Avery Marlowe", since: day(12, 24), seen: VISIT }];
    const router = show("/health");
    expect(main()).toHaveTextContent("1 thing is shared with you.");
    expect(main()).not.toHaveTextContent(/Alvarez/);
    fireEvent.click(screen.getByRole("link", { name: "Sharing" }));
    expect(router.state.location.pathname).toBe("/health/sharing");
    // On a Child's page it would read as theirs.
    cleanup();
    show({ pathname: "/health", state: { whose: "theo" } });
    expect(screen.getByRole("link", { name: "Sharing" })).toBeInTheDocument();
    expect(main()).not.toHaveTextContent(/shared with you/);
  });
});

describe("what is shared with a Member", () => {
  const shared = (shareId = "a") => ({ pathname: "/health/shared", state: { shareId } });
  const opened = (seen: object) => ({ shareId: "a", owner: "Avery Marlowe", since: day(12, 24), from: day(12, 24), seen });

  it("says whose it is, lists the values of a kind, and offers no change", () => {
    state.opens.a = opened(KIND);
    state.values = [{ _id: "o1", at: day(12, 25), value: 61 }, { _id: "o2", at: day(12, 24), value: 64 }];
    show(shared());
    expect(main()).toHaveTextContent("Avery Marlowe shares this with you since Dec 24. You can read it, and nothing else.");
    expect(list("Pulse").getAllByRole("listitem").map((li) => li.textContent!.replaceAll("\u00a0", " "))).toEqual([expect.stringMatching(/61 bpm$/), expect.stringMatching(/64 bpm$/)]);
    expect(within(main()).queryAllByRole("button")).toEqual([]);
    // It asks for nothing else of the Owner's.
    expect(new Set(state.asked.filter(([name]) => name.startsWith("health:")).map(([name]) => name))).toEqual(new Set(["health:shared", "health:sharedObservations"]));
  });

  it("opens the file of a report by the share, offers no copy, and lets go of it once it is stopped", async () => {
    state.opens.a = opened(DOCUMENT);
    show(shared());
    expect(await screen.findByRole("img", { name: /The file of Cholesterol/ })).toBeInTheDocument();
    expect(state.read).toHaveBeenCalledExactlyOnceWith("health:sharedFile", { shareId: "a" });
    expect(screen.queryByRole("button", { name: /copy/ })).toBeNull();
    state.opens = {};
    refresh();
    expect(main()).toHaveTextContent("This is not shared with you now. Its Owner stopped sharing it or deleted it, or you took it off your list.");
    expect(document.body).not.toHaveTextContent(/Cholesterol|Ferritin/);
    expect(document.querySelector("canvas")).toBeNull();
    expect(state.closed).toEqual(["Ferritin 38"]);
  });

  it("offers no copy of a page that cannot be drawn", async () => {
    state.opens.a = opened(DOCUMENT);
    state.drawFails = true;
    show(shared());
    expect(await screen.findByText("This page could not be drawn.")).toBeInTheDocument();
    expect(logged).toHaveBeenCalled();
  });

  it.each(["/health/shared", "/health/sharing"])("is gone from %s without a connection, and is asked for anew after it", async (path) => {
    state.opens.a = opened(DOCUMENT);
    state.withMe = [{ shareId: "a", owner: "Avery Marlowe", since: day(12, 24), seen: DOCUMENT }];
    show({ pathname: path, state: { shareId: "a" } });
    expect(main()).toHaveTextContent("Cholesterol");
    const question = path === "/health/shared" ? "health:shared" : "health:sharedWithMe";
    const numbers = () => new Set(state.asked.filter(([name]) => name === question).map(([, { asked }]) => asked));
    expect([...numbers()]).toEqual([NOW]);
    state.connection = lost;
    vi.setSystemTime(NOW + 5_000);
    refresh();
    expect(main()).not.toHaveTextContent("Cholesterol");
    expect(main()).toHaveTextContent("No connection. What others share with you is shown again once there is one.");
    expect(document.querySelector("canvas")).toBeNull();
    vi.setSystemTime(NOW + 9_000);
    state.connection = online;
    refresh();
    // Another question, for which the client kept no answer.
    expect([...numbers()]).toEqual([NOW, NOW + 9_000]);
    expect(main()).toHaveTextContent("Cholesterol");
  });

  it("goes as soon as the device says it has no network", () => {
    state.opens.a = opened(VISIT);
    show(shared());
    const network = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(main()).not.toHaveTextContent("Alvarez");
    network.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event("online")));
    expect(main()).toHaveTextContent("Alvarez");
  });

  it("is asked for anew when the page comes back after a while, and not each time", () => {
    state.opens.a = opened(VISIT);
    show(shared());
    const numbers = () => [...new Set(state.asked.filter(([name]) => name === "health:shared").map(([, { asked }]) => asked))];
    const sight = vi.spyOn(document, "visibilityState", "get");
    const outFor = (ms: number) => {
      sight.mockReturnValue("hidden");
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
      act(() => void vi.advanceTimersByTime(ms));
      expect(numbers()).toHaveLength(before);
      sight.mockReturnValue("visible");
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
    };
    let before = 1;
    act(() => void vi.advanceTimersByTime(60_000));
    outFor(10_000);
    expect(numbers()).toHaveLength(1);
    outFor(60_000);
    expect(numbers()).toHaveLength(2);
    before = 2;
    outFor(10_000);
    expect(numbers()).toHaveLength(2);
  });

  it("is the page of Sharing without a share", async () => {
    const router = show("/health/shared");
    await waitFor(() => expect(router.state.location.pathname).toBe("/health/sharing"));
  });
});
