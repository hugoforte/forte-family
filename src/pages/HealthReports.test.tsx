import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useReducer } from "react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";
import { fixRouterKey, leftBehind } from "../test/leftBehind";

type Report = { _id: string; kind: string; title: string; from?: string; at: number; isPicture: boolean; isWaiting: boolean; version: number };
type FileBytes = { contentType: string; bytes: ArrayBuffer };

const state = vi.hoisted(() => ({
  signedIn: true,
  viewer: undefined as unknown,
  people: undefined as unknown,
  documents: {} as Record<string, Report[]>,
  asked: {} as Record<string, unknown[]>,
  // Of each report, and what a Child asked to make of them.
  values: {} as Record<string, unknown[]>,
  valuesAsked: {} as Record<string, unknown>,
  memberValues: { values: [], more: false } as { values: unknown[]; more: boolean },
  megabytesLeft: undefined as number | undefined,
  isMadeUpOnly: false,
  // A query that fails, or loads, by its name.
  answers: {} as Record<string, unknown>,
  calls: [] as [string, unknown][],
  result: { status: "applied" } as unknown,
  failure: null as Error | null,
  // A change waits for this, when a test sets it.
  answer: null as Promise<void> | null,
  // What the backend hands over for a kept file.
  read: vi.fn(),
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
  signOut: vi.fn(),
  loadAnew: vi.fn(),
  prepare: vi.fn(),
  saveCopy: vi.fn(),
  drawn: [] as string[],
  closed: [] as string[],
  drawFails: false,
  // A page is drawn only after this, when a test sets it.
  drawing: null as Promise<void> | null,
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

type Args = { memberId: string; documentId: string };
function answerOf(name: string, args: Args): unknown {
  if (name in state.answers) return state.answers[name] === "loading" ? undefined : state.answers[name];
  if (name === "members:viewer") return state.viewer;
  if (name === "health:people") return state.people;
  if (name === "health:documents") return { documents: state.documents[args.memberId], megabytesLeft: state.megabytesLeft, isMadeUpOnly: state.isMadeUpOnly };
  if (name === "health:documentsAsked") return state.asked[args.memberId] ?? [];
  if (name === "health:document") {
    return Object.values(state.documents).flat().find(({ _id }) => _id === args.documentId) ?? new ConvexError("No such record, or it is not yours to open");
  }
  if (name === "health:values") return { values: state.values[args.documentId] ?? [], asked: state.valuesAsked[args.documentId] };
  if (name === "health:memberValues") return state.memberValues;
  // What the rest of the app asks for is not under test here.
  return undefined;
}
const thrown = (value: unknown) => {
  if (value instanceof Error) throw value;
  return value;
};
type Query = Parameters<typeof getFunctionName>[0];
vi.mock("convex/react", () => ({
  useConvexAuth: () => {
    useLive();
    return { isLoading: false, isAuthenticated: state.signedIn };
  },
  useAction: () => state.read,
  useQuery: (query: Query, args: Args) => {
    useLive();
    return thrown(answerOf(getFunctionName(query), args));
  },
  // It hands an Error over rather than throwing it.
  useQueries: (queries: Record<string, { query: Query; args: Args }>) => {
    useLive();
    return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, answerOf(getFunctionName(query), args)]));
  },
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: () => {} }),
  useMutation: (mutation: Query) => async (args: unknown) => {
    state.calls.push([getFunctionName(mutation), args]);
    await state.answer;
    if (state.failure) throw state.failure;
    return state.result;
  },
  useConvexConnectionState: () => state.connection,
}));
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: state.signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: state.loadAnew }));
// Nothing draws here: a file is its words, and files.test.ts has the rest.
vi.mock("../lib/files", () => ({
  prepare: state.prepare,
  saveCopy: state.saveCopy,
  openFile: async ({ bytes }: FileBytes) => {
    const words = new TextDecoder().decode(bytes);
    return {
      pages: 2,
      draw: async (page: number) => {
        if (state.drawing) await state.drawing;
        if (state.drawFails) throw new Error("no canvas");
        state.drawn.push(`${words} ${page}`);
        return `${words}, page ${page}`;
      },
      close: () => state.closed.push(words),
    };
  },
}));

const { default: App } = await import("../App");

const day = (month: number, date: number, hour = 12, minute = 0, year = 2026) => new Date(year, month - 1, date, hour, minute).getTime();
const NOW = day(12, 26, 10);
const dana = { _id: "dana", name: "Dana Marlowe", role: "parent" } as unknown as Doc<"members">;
const theo = { _id: "theo", name: "Theo Marlowe", role: "child" } as unknown as Doc<"members">;
const FAMILY = [
  { _id: "dana", name: "Dana Marlowe", isMe: true },
  { _id: "theo", name: "Theo Marlowe", isMe: false },
];
const report = (_id: string, kind: string, title: string, at: number, over: Partial<Report> = {}): Report => ({ _id, kind, title, at, isPicture: false, isWaiting: false, version: 1, ...over });
const bytesOf = (words: string) => new TextEncoder().encode(words).buffer as ArrayBuffer;
const kept = (words: string): FileBytes => ({ contentType: "application/pdf", bytes: bytesOf(words) });

function show(at: string | { pathname: string; state: unknown } = "/health/reports", viewer = dana) {
  state.viewer = viewer;
  if (viewer === theo) state.people = [{ _id: "theo", name: "Theo Marlowe", isMe: true }];
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const pick = (name = "scan-of-dana.pdf") => {
  const file = new File(["x"], name, { type: "application/pdf" });
  fireEvent.change(field("The file"), { target: { files: [file] } });
  return file;
};
const rows = (name: string) =>
  within(screen.getByRole("list", { name }))
    .getAllByRole("listitem")
    .map((row) => row.textContent!.replaceAll("\u00a0", " "));
const status = (text: string) => waitFor(() => expect(screen.getAllByRole("status").map((s) => s.textContent)).toContain(text));

let logged: ReturnType<typeof vi.spyOn>;
let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  localStorage.clear();
  state.read.mockReset().mockImplementation(async ({ documentId }: Args) => kept(`file of ${documentId}`));
  state.prepare.mockReset().mockImplementation(async (file: File) => kept(`picked ${file.name}`));
  Object.assign(state, {
    signedIn: true,
    people: FAMILY,
    documents: {
      dana: [report("d1", "labReport", "Yearly blood test", day(12, 19, 9, 41), { from: "Northside Lab" }), report("d2", "bodyScan", "Scan at the gym", day(11, 16))],
      theo: [report("t1", "labReport", "Allergy test", day(12, 5))],
    },
    asked: {},
    values: {},
    valuesAsked: {},
    memberValues: { values: [], more: false },
    megabytesLeft: undefined,
    isMadeUpOnly: false,
    answers: {},
    calls: [],
    result: { status: "applied" },
    failure: null,
    answer: null,
    connection: { isWebSocketConnected: true, connectionRetries: 0 },
    drawn: [],
    closed: [],
    drawFails: false,
    drawing: null,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  state.signOut.mockReset();
  state.loadAnew.mockReset();
  state.saveCopy.mockReset();
});

describe("the page of reports", () => {
  it("lists each with its title, kind and date, and opens no file for that", () => {
    show();
    expect(rows("Reports")).toEqual(["Yearly blood testLab Report · Dec 19 · Northside LabOpen", "Scan at the gymBody Scan · Nov 16Open"]);
    expect(state.read).not.toHaveBeenCalled();
    click("Theo");
    expect(rows("Reports for Theo")).toEqual(["Allergy testLab Report · Dec 5Open"]);
    expect(document.body.textContent).not.toMatch(/Yearly|gym/);
  });

  it("says how much the Family can keep, and gives a number only once it is little", () => {
    show();
    expect(screen.getByText("There is room for more. The whole Family can keep 15 MB of reports, and each file is at most 5 MB.")).toBeVisible();
    state.megabytesLeft = 3;
    refresh();
    expect(screen.getByText(/^About 3 MB is left of the 15 MB of reports that the whole Family can keep\. Those you cannot see count too\. To make room, delete one .* waits in Proposals\./)).toBeVisible();
    state.megabytesLeft = 0;
    refresh();
    expect(screen.getByText(/^Almost no room is left: .* Those you cannot see count too\. To make room, delete one/)).toBeVisible();
  });

  it("sends a Child whose Family has no room to a Parent", () => {
    state.megabytesLeft = 0;
    show("/health/reports", theo);
    expect(screen.getByText(/Ask a Parent to delete one that is no longer needed\.$/)).toBeVisible();
  });

  it("asks for made-up reports on a test copy of the app, and nowhere else", () => {
    show();
    expect(screen.queryByText(/test copy/)).toBeNull();
    state.isMadeUpOnly = true;
    refresh();
    expect(screen.getByText(/made-up reports only, never a real one/)).toBeVisible();
    click("Add a report");
    expect(within(screen.getByRole("form", { name: "Add a report" })).getByText(/made-up reports only, never a real one/)).toBeVisible();
  });

  it("says so when there is none, when it loads, and when it is refused", () => {
    state.documents.dana = [];
    show();
    expect(screen.getByText("Lab Reports and Body Scans are kept here, as a PDF or a photo.")).toBeVisible();
    cleanup();
    state.answers = { "health:documents": "loading" };
    show();
    expect(screen.getByText("Loading…")).toBeVisible();
    cleanup();
    state.answers = { "health:people": [] };
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("No Access to Health");
    cleanup();
    state.answers = { "health:documents": new Error("Server Error") };
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("The reports could not load.");
    expect(button("Theo")).toBeInTheDocument();
  });
});

describe("an open report", () => {
  const openIt = async (title = "Yearly blood test") => {
    click(new RegExp(`^Open ${title}`));
    await screen.findByRole("img");
  };

  it("shows its file, one page at a time, with its words for a screen reader", async () => {
    show();
    await openIt();
    expect(screen.getByRole("heading", { name: "Yearly blood test" })).toHaveFocus();
    expect(state.read).toHaveBeenCalledExactlyOnceWith({ documentId: "d1" });
    await screen.findByText("file of d1, page 1");
    click("Previous page");
    expect(state.drawn).toEqual(["file of d1 1"]);
    click("Next page");
    await screen.findByText("file of d1, page 2");
    expect(screen.getByRole("region", { name: "The file of Yearly blood test, page 2 of 2" })).toHaveAttribute("tabindex", "0");
    expect(button("Next page")).toHaveAttribute("aria-disabled", "true");
    click("Next page");
    expect(state.drawn).toEqual(["file of d1 1", "file of d1 2"]);
    expect(screen.getByText("Page 2 of 2")).toHaveAttribute("role", "status");
  });

  it("never shows the numbers of one page as those of the next", async () => {
    show();
    await openIt();
    await screen.findByText("file of d1, page 1");
    expect(document.querySelector(".doc-page > canvas:not(.doc-whole)")).not.toHaveClass("invisible");
    let draw = () => {};
    state.drawing = new Promise((resolve) => (draw = resolve));
    click("Next page");
    expect(screen.getByText("Page 2 of 2")).toBeVisible();
    expect(document.querySelector(".doc-page > canvas:not(.doc-whole)")).toHaveClass("invisible");
    expect(screen.getByText("Drawing the page…")).toBeVisible();
    await act(async () => draw());
    await screen.findByText("file of d1, page 2");
    expect(document.querySelector(".doc-page > canvas:not(.doc-whole)")).not.toHaveClass("invisible");
    expect(screen.queryByText("Drawing the page…")).toBeNull();
  });

  it("shows a page larger, and no smaller than its column", async () => {
    show();
    await openIt();
    const page = screen.getByRole("region");
    click("Show the page smaller");
    expect(page).toHaveAttribute("data-zoom", "0");
    for (let i = 0; i < 6; i++) click("Show the page larger");
    expect(page).toHaveAttribute("data-zoom", "3");
    expect(button("Show the page larger")).toHaveAttribute("aria-disabled", "true");
  });

  it("lets the file go when it closes, and asks for it again the next time", async () => {
    show();
    await openIt();
    click("Back to the reports");
    expect(state.closed).toEqual(["file of d1"]);
    expect(document.querySelector("canvas")).toBeNull();
    expect(button(/^Open Yearly/)).toHaveFocus();
    await openIt();
    expect(state.read).toHaveBeenCalledTimes(2);
  });

  it("lets go of a file that arrives after the Member left", async () => {
    let arrive = (_: FileBytes) => {};
    state.read.mockReturnValueOnce(new Promise<FileBytes>((resolve) => (arrive = resolve)));
    show();
    click(/^Open Yearly/);
    expect(screen.getByText("Opening the file…")).toBeVisible();
    click("Back to the reports");
    await openIt("Scan at the gym");
    // Its place is on the page a moment before it is drawn.
    await waitFor(() => expect(state.drawn).toEqual(["file of d2 1"]));
    await act(async () => arrive(kept("the first file")));
    expect(screen.queryByText(/the first file/)).toBeNull();
    expect(state.drawn).toEqual(["file of d2 1"]);
  });

  it("says why a file cannot open, and tries again", async () => {
    state.read.mockRejectedValueOnce(new ConvexError("This report's file is gone"));
    show();
    click(/^Open Yearly/);
    expect(await screen.findByRole("alert")).toHaveTextContent("This report's file is gone");
    expect(screen.queryByRole("button", { name: "Save a copy on this device" })).toBeNull();
    state.read.mockRejectedValueOnce(new Error("[CONVEX A] Server Error"));
    click("Try again");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The file could not load. A large one needs a good connection. If it goes on like this, close the app and open it again."));
    // It can be the connection, and without one the page would not come back.
    expect(screen.queryByRole("button", { name: "Load the page again" })).toBeNull();
    state.read.mockRejectedValueOnce(new ConvexError("This app does not know this kind of file. Close it and open it again."));
    click("Try again");
    expect(await screen.findByRole("button", { name: "Load the page again" })).toBeInTheDocument();
    click("Try again");
    await screen.findByText("file of d1, page 1");
  });

  it("says so when a page cannot be drawn", async () => {
    state.drawFails = true;
    show();
    click(/^Open Yearly/);
    expect(await screen.findByRole("alert")).toHaveTextContent("This page could not be drawn. Save a copy to see it in another app.");
  });

  it("puts a copy on the device only when the Member asks", async () => {
    show();
    await openIt();
    expect(state.saveCopy).not.toHaveBeenCalled();
    click("Save a copy on this device");
    expect(state.saveCopy).toHaveBeenCalledExactlyOnceWith(kept("file of d1"));
  });

  it("is deleted after a question that says where a copy stays", async () => {
    show();
    await openIt();
    confirmed.mockReturnValueOnce(false);
    click("Delete");
    expect(confirmed).toHaveBeenCalledWith(expect.stringMatching(/^Delete this report and its file\?.*nightly Backups hold a copy for 30 more nights/));
    expect(state.calls).toEqual([]);
    click("Delete");
    await status("Report deleted, and its file with it.");
    expect(state.calls).toEqual([["health:removeDocument", { documentId: "d1", version: 1 }]]);
  });

  it("is not said to be deleted when it could not be", async () => {
    show();
    await openIt();
    state.failure = new ConvexError("That Health Document changed since; look at it again");
    click("Delete");
    expect(await screen.findByRole("alert")).toHaveTextContent("That Health Document changed since");
    expect(button("Delete")).toBeEnabled();
  });

  it("goes from sight at once when it was deleted elsewhere", async () => {
    show();
    await openIt();
    state.documents.dana = [];
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("This report is gone. It was deleted, and its file with it.");
    expect(document.querySelector("canvas")).toBeNull();
    expect(state.closed).toEqual(["file of d1"]);
    click("Back to the reports");
    expect(screen.getByText(/are kept here/)).toBeVisible();
  });

  it("says that a change is lost when the report was deleted elsewhere", async () => {
    show();
    await openIt();
    click("Edit");
    type("Title", "Mine");
    state.documents.dana = [];
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("It was deleted, and its file with it. What you changed here is not saved.");
  });

  it("goes from sight at once when the Access goes", async () => {
    show();
    click("Theo");
    await openIt("Allergy test");
    state.people = [FAMILY[0]];
    refresh();
    expect(document.querySelector("canvas")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Allergy/);
    // Nothing was written, so nothing is said to be lost.
    await screen.findByText("You no longer have Access to this Health.");
  });

  it("goes from memory when the Member goes to another page", async () => {
    const router = show();
    await openIt();
    await act(() => router.navigate("/chores"));
    expect(state.closed).toEqual(["file of d1"]);
    await act(() => router.navigate("/health/reports"));
    expect(screen.queryByRole("img")).toBeNull();
    expect(rows("Reports")).toHaveLength(2);
  });

  it("is changed beside its file, and keeps the time of a day that stays", async () => {
    show();
    await openIt();
    click("Edit");
    expect(field("What")).toHaveFocus();
    expect(screen.getByRole("img")).toBeVisible();
    type("Title", "  Yearly   test ");
    type("From which lab or clinic (can stay empty)", "");
    click("Save");
    await status("Report saved.");
    expect(state.calls).toEqual([["health:editDocument", { documentId: "d1", version: 1, kind: "labReport", title: "Yearly test", at: day(12, 19, 9, 41) }]]);
    expect(state.read).toHaveBeenCalledTimes(1);
  });

  it("is changed as it is by then, when it changed while it was looked at", async () => {
    show();
    await openIt();
    state.documents.dana[0] = { ...state.documents.dana[0], title: "Blood test, corrected", version: 2 };
    refresh();
    expect(screen.getByRole("heading", { name: "Blood test, corrected" })).toBeVisible();
    click("Edit");
    expect(field("Title").value).toBe("Blood test, corrected");
    expect(screen.queryByRole("button", { name: "Load the current version" })).toBeNull();
  });

  it("shows a change made elsewhere beside what is typed", async () => {
    show();
    await openIt();
    click("Edit");
    type("Title", "Mine");
    state.documents.dana[0] = { ...state.documents.dana[0], title: "Theirs", version: 2 };
    refresh();
    expect(field("Title").value).toBe("Mine");
    expect(screen.getByRole("alert")).toHaveTextContent("This report was changed while you were editing it.");
    click("Load the current version");
    expect(field("Title").value).toBe("Theirs");
  });
});

describe("a report that is added", () => {
  const fill = () => {
    type("Title", "Iron levels");
    type("Its date", "2026-12-20");
  };
  const add = () => click("Add");

  it("shows the file as it is kept, and sends all of it at once", async () => {
    show();
    click("Add a report");
    expect(screen.getByRole("heading", { name: "Add a report" })).toHaveFocus();
    const file = pick();
    await screen.findByText("picked scan-of-dana.pdf, page 1");
    expect(screen.getByText("This is how it is kept. Look whether you can read all of it.")).toBeVisible();
    fill();
    add();
    await status("Report added.");
    expect(state.prepare).toHaveBeenCalledWith(file);
    // The name of the file goes nowhere: it can say as much as the title.
    expect(state.calls).toEqual([["health:addDocument", { memberId: "dana", kind: "labReport", title: "Iron levels", at: day(12, 20), file: bytesOf("picked scan-of-dana.pdf") }]]);
    expect(button("Add a report")).toHaveFocus();
  });

  it("goes to the Member that the form says", async () => {
    show();
    click("Add a report");
    pick();
    fill();
    fireEvent.change(field("Whose"), { target: { value: "theo" } });
    add();
    await status("Report added for Theo.");
    expect(state.calls[0][1]).toMatchObject({ memberId: "theo" });
    expect(button("Theo")).toHaveAttribute("aria-pressed", "true");
  });

  it("says what is missing, and sends nothing", async () => {
    show();
    click("Add a report");
    add();
    expect(screen.getByRole("alert")).toHaveTextContent("Choose the file first");
    pick();
    add();
    expect(screen.getByRole("alert")).toHaveTextContent("Say which day the report is from");
    type("Its date", "2026-12-20");
    add();
    expect(screen.getByRole("alert")).toHaveTextContent(/title/);
    expect(state.calls).toEqual([]);
  });

  it("says why a file cannot be kept, and sends nothing", async () => {
    state.prepare.mockRejectedValue(new ConvexError("This PDF is locked with a password."));
    show();
    click("Add a report");
    pick();
    expect(await screen.findByRole("alert")).toHaveTextContent("This PDF is locked with a password.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    fill();
    add();
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    expect(state.calls).toEqual([]);
  });

  it("shows the file that was picked last", async () => {
    show();
    click("Add a report");
    pick("first.pdf");
    await screen.findByText("picked first.pdf, page 1");
    state.prepare.mockReturnValue(new Promise(() => {}));
    pick("second.pdf");
    expect(screen.getByText("Opening the file…")).toBeVisible();
    expect(state.closed).toEqual(["picked first.pdf"]);
    expect(document.querySelector("canvas")).toBeNull();
  });

  it("is sent once, and nothing of it changes on the way", async () => {
    let arrive = () => {};
    state.answer = new Promise((resolve) => (arrive = resolve));
    show();
    click("Add a report");
    pick();
    fill();
    add();
    await screen.findByText(/^Sending the file\. This can take a minute/);
    await waitFor(() => expect(state.calls).toHaveLength(1));
    click("Saving…");
    expect(button("Cancel")).toBeDisabled();
    expect(button("Choose another file")).toBeDisabled();
    expect(field("Whose")).toBeDisabled();
    expect(field("Title")).toHaveAttribute("readonly");
    await act(async () => arrive());
    await status("Report added.");
    expect(state.calls).toHaveLength(1);
  });

  it("keeps the file and what was typed when it is refused", async () => {
    state.failure = new ConvexError("The Family has no room for this file.");
    show();
    click("Add a report");
    pick();
    fill();
    add();
    expect(await screen.findByRole("alert")).toHaveTextContent("The Family has no room for this file.");
    expect(field("Title").value).toBe("Iron levels");
    expect(button("Choose another file")).toBeVisible();
    state.failure = null;
    add();
    await status("Report added.");
  });

  it("says so without a connection", async () => {
    let arrive = () => {};
    state.answer = new Promise((resolve) => (arrive = resolve));
    show();
    click("Add a report");
    pick();
    fill();
    add();
    state.connection = { isWebSocketConnected: false, connectionRetries: 3 };
    refresh();
    await status("No connection. This is saved as soon as there is one: keep this page open.");
    await act(async () => arrive());
  });

  it("waits with its file when the Member goes to another page and comes back", async () => {
    const router = show();
    click("Add a report");
    pick();
    await screen.findByText("picked scan-of-dana.pdf, page 1");
    await act(() => router.navigate("/chores"));
    expect(state.closed).toEqual(["picked scan-of-dana.pdf"]);
    await act(() => router.navigate("/health/reports"));
    expect(screen.getByText("You did not save this yet.")).toBeVisible();
    await screen.findByText("picked scan-of-dana.pdf, page 1");
    fill();
    add();
    await status("Report added.");
  });

  it("arrives also when the Member leaves the page while it is on its way", async () => {
    let arrive = () => {};
    state.answer = new Promise((resolve) => (arrive = resolve));
    const router = show();
    click("Add a report");
    pick();
    fill();
    add();
    await waitFor(() => expect(state.calls).toHaveLength(1));
    await act(() => router.navigate("/chores"));
    await act(async () => arrive());
    await act(() => router.navigate("/health/reports"));
    expect(screen.queryByText("You did not save this yet.")).toBeNull();
    expect(rows("Reports")).toHaveLength(2);
    expect(state.calls).toHaveLength(1);
  });

  it("asks before Cancel, a new load of the app and a sign-out lose it", async () => {
    show();
    click("Add a report");
    const unload = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(unload()).toBe(false);
    pick();
    expect(unload()).toBe(true);
    confirmed.mockReturnValueOnce(false);
    click("Cancel");
    expect(button("Choose another file")).toBeVisible();
    click("Sign out");
    expect(screen.getByRole("heading", { name: "Sign out without saving?" })).toHaveFocus();
    expect(document.body.textContent).toMatch(/What you wrote about a report is not saved\./);
    expect(document.querySelector("canvas")).toBeNull();
    expect(state.signOut).not.toHaveBeenCalled();
    click("Go back to it");
    expect(button("Choose another file")).toBeVisible();
    click("Sign out");
    click("Sign out and lose it");
    await waitFor(() => expect(state.signOut).toHaveBeenCalledOnce());
    expect(state.calls).toEqual([]);
  });

  it("holds a sign-out until a file on its way has arrived", async () => {
    let arrive = () => {};
    state.answer = new Promise((resolve) => (arrive = resolve));
    show();
    click("Add a report");
    pick();
    fill();
    add();
    await waitFor(() => expect(state.calls).toHaveLength(1));
    click("Sign out");
    expect(screen.getByRole("heading", { name: "Sign out without saving?" })).toBeVisible();
    expect(state.signOut).not.toHaveBeenCalled();
    await act(async () => arrive());
    await waitFor(() => expect(state.signOut).toHaveBeenCalledOnce());
  });

  it("never moves to another Member's Health when the Access goes", async () => {
    show({ pathname: "/health/reports", state: { whose: "theo" } });
    click("Add a report");
    pick();
    fill();
    state.people = [FAMILY[0]];
    refresh();
    await screen.findByText("You no longer have Access to this Health. What you wrote about a report is not saved.");
    click("Add a report");
    expect(field("Title").value).toBe("");
    expect(button("Choose a PDF or a photo")).toBeVisible();
    expect(state.calls).toEqual([]);
  });

  it("is in no title, address, history, storage or log", async () => {
    const router = show();
    click("Add a report");
    pick("QQ7.pdf");
    type("Title", "QQ7");
    await screen.findByText("picked QQ7.pdf, page 1");
    add();
    const everywhere = leftBehind(document.title, router.state.location, router.state.historyAction, { ...localStorage }, { ...sessionStorage }, logged.mock.calls);
    expect(everywhere).not.toMatch(/QQ7/);
  });
});

describe("a Child's reports", () => {
  it("go to a Parent first", async () => {
    state.result = { status: "proposed", proposalId: "p1" };
    show("/health/reports", theo);
    click("Add a report");
    expect(screen.queryByLabelText("Whose")).toBeNull();
    expect(screen.getByText(/^A Parent looks at it first\. Until then only you and your Parents can open it, and a Parent who says no deletes it\.$/)).toBeVisible();
    pick();
    type("Title", "Checkup");
    type("Its date", "2026-12-20");
    click("Send to a Parent");
    await status("Sent to a Parent as a Proposal.");
  });

  it("show what waits apart from what is kept, and take one ask at a time", async () => {
    state.documents.theo = [report("t2", "labReport", "Checkup", day(12, 25), { isWaiting: true }), ...state.documents.theo];
    state.asked.theo = [
      { proposalId: "p1", documentId: "t2", ask: "add" },
      { proposalId: "p2", documentId: "t1", ask: "change", then: { kind: "labReport", title: "Allergy test, spring", at: day(12, 4) } },
    ];
    show("/health/reports", theo);
    expect(rows("Asked for")).toEqual(["CheckupLab Report · Dec 25Open"]);
    expect(rows("Reports")).toEqual(["Allergy testLab Report · Dec 5OpenYou asked a Parent to change it."]);
    click(/^Open Checkup/);
    await screen.findByText("file of t2, page 1");
    expect(screen.getByText("You asked a Parent to add it.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
    click("Back to the reports");
    click(/^Open Allergy/);
    expect(await screen.findByText("You asked a Parent to change it to this:")).toBeVisible();
    expect(screen.getByText("Allergy test, spring")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    click("Take it back: Allergy test");
    await status("Taken back: Allergy test.");
    expect(state.calls).toEqual([["health:takeBackAsk", { proposalId: "p2" }]]);
  });

  it("are deleted by a Parent", async () => {
    state.result = { status: "proposed", proposalId: "p1" };
    show("/health/reports", theo);
    click(/^Open Allergy/);
    click("Ask a Parent to delete it");
    expect(confirmed).toHaveBeenCalledWith("Ask a Parent to delete this report and its file?");
    await status("Sent to a Parent as a Proposal.");
  });

  it("are taken back by the Child while they wait, after a question", async () => {
    state.documents.theo = [report("t2", "labReport", "Checkup", day(12, 25), { isWaiting: true })];
    state.asked.theo = [{ proposalId: "p1", documentId: "t2", ask: "add" }];
    state.result = { status: "takenBack" };
    show("/health/reports", theo);
    click(/^Open Checkup/);
    confirmed.mockReturnValue(false);
    click("Take it back");
    expect(confirmed).toHaveBeenCalledWith("Take this report back? It is deleted with its file, and no Parent sees it any more.");
    expect(state.calls).toEqual([]);
    confirmed.mockReturnValue(true);
    click("Take it back");
    await status("Report taken back, and its file deleted.");
    expect(state.calls).toEqual([["health:takeBackDocument", { documentId: "t2", version: 1 }]]);
  });

  it("show a Parent what their Child asked for, with the way to decide", async () => {
    state.documents.theo = [report("t2", "labReport", "Checkup", day(12, 25), { isWaiting: true })];
    state.asked.theo = [{ proposalId: "p1", documentId: "t2", ask: "add" }];
    const router = show({ pathname: "/health/reports", state: { whose: "theo" } });
    expect(screen.getByRole("heading", { name: "Theo asked to add" })).toBeVisible();
    click(/^Open Checkup/);
    expect(await screen.findByText("Theo asked to add it.")).toBeVisible();
    // They decide about what was sent, and change nothing of it.
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Take it back" })).toBeNull();
    fireEvent.click(within(screen.getByRole("main")).getByRole("link", { name: /Proposals/ }));
    expect(router.state.location.pathname).toBe("/proposals");
  });

  it("tell a Parent that their own change ends the Child's ask", async () => {
    state.asked.theo = [{ proposalId: "p2", documentId: "t1", ask: "delete" }];
    show({ pathname: "/health/reports", state: { whose: "theo" } });
    expect(rows("Reports for Theo")).toEqual(["Allergy testLab Report · Dec 5OpenTheo asked a Parent to delete it."]);
    click(/^Open Allergy/);
    click("Edit");
    expect(screen.getByText(/^Theo asked for a change to this report, which waits in Proposals\. Saving yours ends it\.$/)).toBeVisible();
    await screen.findByText("file of t1, page 1");
  });
});

const value = (id: string, name: string, result: string, unit?: string, range?: string) => ({ id, name, result, unit, range, version: 1 });
const LDL = value("v1", "LDL cholesterol", "142", "mg/dL", "under 100");
const CRP = value("v2", "CRP", "<5", "mg/L");
const saved = () => state.calls.filter(([name]) => name === "health:saveValues").map(([, args]) => args);
const line = (name: string, result: string, unit?: string, range?: string) => ({ name, result, unit, range });

describe("the values of an open report", () => {
  const openReport = async (title = "Yearly blood test") => {
    click(new RegExp(`^Open ${title}`));
    await screen.findByRole("img");
  };
  const openForm = async (viewer = dana) => {
    const router = show("/health/reports", viewer);
    await openReport(viewer === theo ? "Allergy test" : undefined);
    click(/^(Type in|Change) the values$/);
    return router;
  };
  const enter = () => fireEvent.keyDown(document.activeElement!, { key: "Enter" });
  // As a hand does it: the field that has the cursor, and Enter.
  const put = (text: string) => {
    if (text !== "") fireEvent.change(document.activeElement!, { target: { value: text } });
    enter();
  };
  const what = "What was measured";
  const range = "The lab's range (can stay empty)";
  const listed = () => {
    const list = screen.queryByRole("list", { name: /^The list/ });
    return list === null ? [] : within(list).getAllByRole("listitem").map((row) => row.textContent!.replace(/ChangeRemove$/, ""));
  };

  it("stand under its file in the lab's words, and nothing is said of them", async () => {
    state.values.d1 = [LDL, CRP];
    show();
    await openReport();
    expect(rows("Values")).toEqual(["LDL cholesterol 142 mg/dLThe lab's range: under 100", "CRP <5 mg/L"]);
    expect(screen.getByText(/^As typed in from the file\. They count in no trend, no Baseline and no Alert/)).toBeVisible();
    expect(document.body.textContent).not.toMatch(/\b(high|low|good|bad|healthy|abnormal)\b/i);
  });

  it("are typed with the keyboard alone, line after line, and saved at once", async () => {
    await openForm();
    expect(field(what)).toHaveFocus();
    for (const text of ["LDL cholesterol", "142", "mg/dL", "under 100"]) put(text);
    expect(field(what)).toHaveFocus();
    // The unit of the line before is filled in. Enter stops there, and what is
    // typed takes its place: the hands need not know that it was filled.
    put("HDL cholesterol");
    expect(screen.getByText("The unit is that of the value before. Does the report say the same?")).toBeVisible();
    put("52");
    const unit = field("Unit");
    expect(unit).toHaveFocus();
    expect([unit.value, unit.selectionStart, unit.selectionEnd]).toEqual(["mg/dL", 0, 5]);
    put("");
    expect(field(range)).toHaveFocus();
    put("");
    for (const text of ["Hepatitis B antigen", "Negative", "", ""]) put(text);
    expect(listed()).toEqual(["LDL cholesterol 142 mg/dLThe lab's range: under 100", "HDL cholesterol 52 mg/dL", "Hepatitis B antigen negative"]);
    expect(screen.getByText("Added: Hepatitis B antigen negative.")).toHaveAttribute("role", "status");
    expect(saved()).toEqual([]);
    enter();
    expect(button("Save 3 values")).toHaveFocus();
    state.values.d1 = [LDL];
    click("Save 3 values");
    await status("3 values saved.");
    expect(saved()).toEqual([{ documentId: "d1", seen: [], lines: [line("LDL cholesterol", "142", "mg/dL", "under 100"), line("HDL cholesterol", "52", "mg/dL"), line("Hepatitis B antigen", "negative")] }]);
    // The report stays open, and shows them.
    expect(screen.getByRole("heading", { name: "Yearly blood test" })).toBeVisible();
    expect(rows("Values")).toHaveLength(1);
    expect(state.read).toHaveBeenCalledTimes(1);
  });

  it("show how a result was read before it is in the list", async () => {
    await openForm();
    type(what, "Glucose");
    type("Unit", "mmol/L");
    for (const [typed, read] of [["5,6", "5.6"], ["5.60", "5.60"], ["< 5", "<5"], ["NEGATIVE", "negative"]]) {
      type("Result", typed);
      expect(screen.getByText("The app reads:", { exact: false })).toHaveTextContent(`The app reads: Glucose ${read} mmol/L`);
    }
    type("Result", "5.6.1");
    expect(screen.queryByText("The app reads:", { exact: false })).toBeNull();
  });

  it.each([
    ["1,200", "This can be read in two ways. Type 1200 without the comma, or 1.2 with a point."],
    ["98 mg", /^The app cannot read this result\..*Leave out a line that does not fit/],
    ["fine", /^The app cannot read this result/],
  ])("take no result such as %s, and say so in its field", async (typed, said) => {
    await openForm();
    put("Ferritin");
    put(typed);
    expect(screen.getByRole("alert")).toHaveTextContent(said);
    expect(field("Result")).toHaveFocus();
    expect(field("Result")).toHaveAttribute("aria-invalid", "true");
    expect(field("Result")).toHaveAccessibleDescription(screen.getByRole("alert").textContent!);
    // Nor does a save go past it: the lines that are fine wait with it.
    click("Save 1 value");
    expect(saved()).toEqual([]);
    type("Result", "38");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ask to look again at one that can hardly be, and take it only from the button that says so", async () => {
    await openForm();
    for (const text of ["LDL cholesterol", "1420", "mg/dL", ""]) put(text);
    expect(screen.getByRole("alert")).toHaveTextContent("Look at this again. It is not in the list yet.1420 mg/dL is hardly possible for LDL cholesterol. Look at the point and at the unit.");
    expect(field("Result")).toHaveFocus();
    // A hand that types on, and a save, do not say yes.
    enter();
    click("Add to the list");
    click("Save 1 value");
    expect(listed()).toEqual([]);
    expect(saved()).toEqual([]);
    // While it is put right nothing is asked, or a screen reader would hear it
    // at each key. The answer is to what was asked, so another number asks anew.
    for (const text of ["1", "14", "142", "1420"]) {
      type("Result", text);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("button", { name: /^The report says so/ })).toBeNull();
    }
    click("Add to the list");
    expect(listed()).toEqual([]);
    click("The report says so: add it");
    expect(listed()).toEqual(["LDL cholesterol 1420 mg/dL"]);
    expect(field(what)).toHaveFocus();
    for (const text of ["LDL", "98", "", ""]) put(text);
    expect(screen.getByRole("alert")).toHaveTextContent("LDL is in the list already.");
  });

  it("know the unit and the size of the last one, and convert nothing", async () => {
    state.memberValues.values = [
      { ...value("w1", "Zinc", "80", "µg/dL"), documentId: "d2", at: day(11, 16) },
      { ...value("w0", "Zinc", "9", "g"), documentId: "d2", at: day(3, 1) },
      // Of this report itself, which is no earlier one.
      { ...value("v9", "Iron", "90", "mol"), documentId: "d1", at: day(12, 19) },
    ];
    await openForm();
    put("zinc");
    expect(field("Unit")).toHaveValue("µg/dL");
    expect(screen.getByText("The unit is that of Nov 16. Does this report say the same?")).toBeVisible();
    for (const text of ["800", "", ""]) put(text);
    expect(screen.getByRole("alert")).toHaveTextContent("That is far from the last one, 80 µg/dL on Nov 16. Look at the point.");
    type("Unit", "µmol/L");
    expect(screen.getByText("Last time it was in µg/dL. Nothing is converted.")).toBeVisible();
    click("Clear");
    // Another name takes the unit along, and one that was typed stays.
    type(what, "Zinc");
    fireEvent.blur(field(what));
    type(what, "Iron");
    fireEvent.blur(field(what));
    expect(field("Unit")).toHaveValue("");
    // One that was filled in goes with its name, and the line is empty again.
    type(what, "Zinc");
    fireEvent.blur(field(what));
    type(what, "");
    fireEvent.blur(field(what));
    expect(field("Unit")).toHaveValue("");
    type("Unit", "mol");
    type(what, "Zinc");
    fireEvent.blur(field(what));
    expect(field("Unit")).toHaveValue("mol");
  });

  // The click that adds the line is the one that leaves the name, which fills the unit in.
  it("take no unit that was filled in where nobody could see it yet", async () => {
    state.memberValues.values = [{ ...value("w1", "Zinc", "80", "µg/dL"), documentId: "d2", at: day(11, 16) }];
    await openForm();
    for (const press of ["Add to the list", "Save 1 value"]) {
      type("Result", "82");
      field(what).focus();
      type(what, "Zinc");
      field(what).blur();
      click(press);
      expect(listed()).toEqual([]);
      expect(saved()).toEqual([]);
      expect(screen.getByRole("alert")).toHaveTextContent("The unit was filled in just now: µg/dL. Look at it, then go on.");
      expect(field("Unit")).toHaveFocus();
      click("Add to the list");
      expect(listed()).toEqual(["Zinc 82 µg/dL"]);
      click("Remove Zinc 82 µg/dL");
    }
  });

  it("are changed and removed in the list, and nothing goes before the save", async () => {
    state.values.d1 = [LDL, CRP];
    await openForm();
    click("Change LDL cholesterol 142 mg/dL");
    expect(field("Result")).toHaveFocus();
    expect(field("Result")).toHaveValue("142");
    expect(listed()[0]).toBe("LDL cholesterol 142 mg/dLThe lab's range: under 100You are changing this one above.");
    for (const text of ["124", "", ""]) put(text);
    expect(listed()).toEqual(["LDL cholesterol 124 mg/dLThe lab's range: under 100", "CRP <5 mg/L"]);
    expect(button("Change LDL cholesterol 124 mg/dL")).toHaveFocus();
    click("Remove CRP <5 mg/L");
    expect(button("Put it back")).toHaveFocus();
    expect(screen.getByText("Removed: CRP <5 mg/L.")).toBeVisible();
    click("Put it back");
    expect(listed()).toHaveLength(2);
    expect(button("Change CRP <5 mg/L")).toHaveFocus();
    click("Change CRP <5 mg/L");
    type("Result", "7");
    click("Leave it as it was");
    expect(listed()[1]).toBe("CRP <5 mg/L");
    click("Remove CRP <5 mg/L");
    click("Save 1 value");
    await status("1 value saved.");
    expect(saved()).toEqual([
      { documentId: "d1", seen: [{ id: "v1", version: 1 }, { id: "v2", version: 1 }], lines: [{ id: "v1", ...line("LDL cholesterol", "124", "mg/dL", "under 100") }] },
    ]);
  });

  it("keep a half-typed line when another is to be changed", async () => {
    state.values.d1 = [LDL];
    await openForm();
    put("Ferritin");
    click("Change LDL cholesterol 142 mg/dL");
    expect(field(what)).toHaveValue("Ferritin");
    expect(screen.getByRole("alert")).toHaveTextContent("Type the result");
    type("Result", "38");
    type("Unit", "ng/mL");
    click("Change LDL cholesterol 142 mg/dL");
    expect(listed()[1]).toBe("Ferritin 38 ng/mL");
    expect(field(what)).toHaveValue("LDL cholesterol");
  });

  it("ask before all of them go, and before Cancel loses what was typed", async () => {
    state.values.d1 = [LDL];
    await openForm();
    click("Cancel");
    expect(confirmed).not.toHaveBeenCalled();
    click("Change the values");
    click("Remove LDL cholesterol 142 mg/dL");
    confirmed.mockReturnValue(false);
    click("Save");
    expect(confirmed).toHaveBeenLastCalledWith("Delete the only value of this report?");
    click("Cancel");
    expect(confirmed).toHaveBeenLastCalledWith("Leave this without saving it?");
    expect(saved()).toEqual([]);
    confirmed.mockReturnValue(true);
    click("Save");
    await status("The values are deleted.");
    expect(saved()).toEqual([{ documentId: "d1", seen: [{ id: "v1", version: 1 }], lines: [] }]);
  });

  it("are not saved when there are none", async () => {
    await openForm();
    click("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("Type a value first");
    expect(saved()).toEqual([]);
  });

  it("are sent once, and stay when the save does not come off", async () => {
    state.values.d1 = [LDL];
    await openForm();
    put("Ferritin");
    put("38");
    put("ng/mL");
    let arrive = () => {};
    state.answer = new Promise((resolve) => (arrive = resolve));
    state.failure = new Error("Server Error");
    click("Save 2 values");
    fireEvent.click(button("Saving…"));
    expect(field("Result")).toHaveAttribute("readonly");
    expect(button("Remove LDL cholesterol 142 mg/dL")).toBeDisabled();
    await act(async () => arrive());
    expect(saved()).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
    expect(listed()).toHaveLength(2);
    state.failure = null;
    click("Save 2 values");
    await status("2 values saved.");
  });

  it("are shown beside what is typed when someone else changed them meanwhile", async () => {
    state.values.d1 = [LDL];
    await openForm();
    click("Remove LDL cholesterol 142 mg/dL");
    state.values.d1 = [{ ...LDL, result: "124", version: 2 }, CRP];
    refresh();
    const now = within(screen.getByRole("group", { name: "The list of values as it is now" }));
    expect(now.getAllByRole("listitem")).toHaveLength(2);
    click("Load the current version");
    expect(listed()).toEqual(["LDL cholesterol 124 mg/dLThe lab's range: under 100", "CRP <5 mg/L"]);
    expect(screen.getByText("This is the current version. Make your changes again, then save.")).toHaveFocus();
    click("Remove CRP <5 mg/L");
    click("Save 1 value");
    await status("1 value saved.");
    expect(saved()).toMatchObject([{ seen: [{ id: "v1", version: 2 }, { id: "v2", version: 1 }] }]);
  });

  it("wait when the Member goes to another page, and a sign-out asks", async () => {
    fixRouterKey("d0v38f3n");
    const router = await openForm();
    put("Ferritin");
    put("38");
    put("ng/mL");
    put("");
    put("Iron");
    await act(async () => void (await router.navigate("/health")));
    await act(async () => void (await router.navigate("/health/reports")));
    expect(screen.getByText("You did not save this yet.")).toBeVisible();
    expect(listed()).toEqual(["Ferritin 38 ng/mL"]);
    expect(field(what)).toHaveValue("Iron");
    // Where the file could be seen only instead of them, it is a tap away.
    expect(button("The values")).toHaveAttribute("aria-pressed", "true");
    await act(async () => void (await router.navigate("/settings")));
    click(/^Sign out/);
    expect(screen.getByText(/What you wrote about a report is not saved\./)).toBeVisible();
    expect(state.signOut).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
    expect(leftBehind({ ...localStorage }, { ...sessionStorage }, window.history.state, document.title, router.state.location)).not.toMatch(/Ferritin|Iron|38/);
  });

  it("arrive also when the page is left while they are on their way", async () => {
    const router = await openForm();
    put("Ferritin");
    put("38");
    let arrive = () => {};
    state.answer = new Promise((resolve) => (arrive = resolve));
    click("Save 1 value");
    // No unit: the page asks first.
    click("The report says so: add it");
    click("Save 1 value");
    await act(async () => void (await router.navigate("/health")));
    await act(async () => arrive());
    await act(async () => void (await router.navigate("/health/reports")));
    expect(screen.getByRole("heading", { name: "Lab Reports and Body Scans" })).toBeVisible();
    expect(saved()).toHaveLength(1);
  });

  it("show the file instead on a narrow screen, and the cursor is back in its field after it", async () => {
    await openForm();
    put("Ferritin");
    expect(field("Result")).toHaveFocus();
    click("The file");
    expect(document.querySelector("[data-shows]")).toHaveAttribute("data-shows", "file");
    button("The file").focus();
    click("The values");
    expect(field("Result")).toHaveFocus();
    expect(field(what)).toHaveValue("Ferritin");
  });

  it("have a keyboard with letters for a word", async () => {
    await openForm();
    expect(field("Result")).toHaveAttribute("inputmode", "decimal");
    fireEvent.click(screen.getByText("Type the result with < or a word"));
    expect(field("Result")).toHaveAttribute("inputmode", "text");
    expect(field("Result")).toHaveFocus();
  });

  it("go with their report, which its questions say", async () => {
    state.values.d1 = [LDL, CRP];
    show();
    await openReport();
    confirmed.mockReturnValue(false);
    click("Delete");
    expect(confirmed).toHaveBeenLastCalledWith("Delete this report, its file and its 2 values? They leave the app at once. The nightly Backups hold a copy for 30 more nights.");
    click("Edit");
    type("Title", "Blood test");
    click("Save");
    await screen.findByText("Report saved.");
    expect(confirmed).toHaveBeenCalledTimes(1);
    click(/^Open Yearly/);
    await screen.findByRole("img");
    click("Edit");
    type("Its date", "2026-12-18");
    click("Save");
    expect(confirmed).toHaveBeenLastCalledWith("Its 2 values get the new date too. Save it?");
    expect(state.calls).toHaveLength(1);
  });

  it("cannot be shown when they do not load, and the report still is", async () => {
    state.answers = { "health:values": new Error("Server Error") };
    show();
    await openReport();
    expect(screen.getByRole("alert")).toHaveTextContent("The values could not load.");
    expect(screen.queryByRole("button", { name: /the values$/ })).toBeNull();
    confirmed.mockReturnValue(false);
    click("Delete");
    expect(confirmed).toHaveBeenLastCalledWith(expect.stringMatching(/^Delete this report, its file and the values typed in from it\?/));
    click("Edit");
    type("Its date", "2026-12-18");
    click("Save");
    expect(confirmed).toHaveBeenLastCalledWith("The values typed in from it get the new date too. Save it?");
    expect(saved()).toEqual([]);
  });

  it("of a Child go to a Parent as one Proposal, and wait in sight", async () => {
    state.values.t1 = [LDL];
    state.result = { status: "proposed" };
    await openForm(theo);
    for (const text of ["CRP", "<5", "mg/L", ""]) put(text);
    state.valuesAsked.t1 = { proposalId: "p", lines: [LDL, line("CRP", "<5", "mg/L")] };
    click("Send 2 values to a Parent");
    await status("Sent to a Parent as a Proposal.");
    expect(rows("1 value to add")).toEqual(["CRP <5 mg/L"]);
    expect(screen.getByText("1 other value stays as it is.")).toBeVisible();
    expect(screen.getByText("It waits for their answer.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /the values$/ })).toBeNull();
    click("Take it back: the values of Allergy test");
    await status("Taken back: the values of Allergy test.");
    expect(state.calls.at(-1)).toEqual(["health:takeBackAsk", { proposalId: "p" }]);
  });

  it("are typed in only once a Parent said yes to the report", async () => {
    state.documents.theo = [report("t1", "labReport", "Allergy test", day(12, 5), { isWaiting: true })];
    show("/health/reports", theo);
    await openReport("Allergy test");
    expect(screen.getByText("The values can be typed in once a Parent said yes to the report.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /the values$/ })).toBeNull();
  });

  it("tell a Parent that their own save ends the Child's ask", async () => {
    state.valuesAsked.t1 = { proposalId: "p", lines: [line("CRP", "<5")] };
    show();
    click("Theo");
    await openReport("Allergy test");
    expect(screen.getByText("Theo asked for this:")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Take it back/ })).toBeNull();
    click("Type in the values");
    expect(screen.getByText("Theo asked for a change to these values, which waits in Proposals. Saving yours ends it.")).toBeVisible();
  });
});

describe("the values of all reports", () => {
  const of = (id: string, documentId: string, at: number, name: string, result: string, unit?: string) => ({ ...value(id, name, result, unit), documentId, at });

  it("are the newest of each test, the earlier ones a tap away, and each opens its report", async () => {
    state.memberValues.values = [of("a", "d1", day(12, 19), "LDL cholesterol", "142", "mg/dL"), of("b", "d1", day(12, 19), "CRP", "<5", "mg/L"), of("c", "d2", day(11, 16), "LDL", "3.9", "mmol/L")];
    show();
    const list = screen.getByRole("list", { name: "Values from the reports" });
    expect([...list.children].map((row) => row.textContent)).toEqual(["LDL cholesterol 142 mg/dLDec 19OpenShow 1 earlier of LDL cholesterolLDL 3.9 mmol/LNov 16Open", "CRP <5 mg/LDec 19Open"]);
    expect(screen.queryByRole("list", { name: "Earlier values of LDL cholesterol" })).toBeNull();
    click("Show 1 earlier of LDL cholesterol");
    click("Open the report of LDL 3.9 mmol/L, Nov 16");
    await screen.findByRole("img");
    expect(screen.getByRole("heading", { name: "Scan at the gym" })).toHaveFocus();
    click("Back to the reports");
    expect(button("Open the report of LDL 3.9 mmol/L, Nov 16")).toHaveFocus();
  });

  // Of a test that one report holds twice, say before a drink and two hours after it.
  it("are each in sight when one report has two of a test, and neither is called earlier", () => {
    state.memberValues.values = [of("a", "d1", day(12, 19), "Glucose", "91", "mg/dL"), of("b", "d1", day(12, 19), "Glucose", "140", "mg/dL"), of("c", "d2", day(11, 16), "Glucose", "88", "mg/dL")];
    show();
    const list = screen.getByRole("list", { name: "Values from the reports" });
    expect([...list.children].map((row) => row.textContent)).toEqual([expect.stringMatching(/^Glucose 91 mg\/dLDec 19OpenShow 1 earlier/), "Glucose 140 mg/dLDec 19Open"]);
  });

  it("are the first eight until the Member asks for the rest, and say when some are missing", () => {
    state.memberValues = { values: Array.from({ length: 10 }, (_, i) => of(`x${i}`, "d1", day(12, 19), `Test ${i}`, "1")), more: true };
    show();
    const list = () => screen.getByRole("list", { name: "Values from the reports" }).children.length;
    expect(list()).toBe(8);
    expect(screen.getByText(/The oldest ones are not shown here: open their report\./)).toBeVisible();
    click("Show all 10");
    expect(list()).toBe(10);
  });

  it("are no part of a page without any, and take no list along when they fail", () => {
    show();
    expect(screen.queryByRole("heading", { name: /^Values/ })).toBeNull();
    cleanup();
    state.answers = { "health:memberValues": new Error("Server Error") };
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("The values could not load.");
    expect(rows("Reports")).toHaveLength(2);
  });
});
