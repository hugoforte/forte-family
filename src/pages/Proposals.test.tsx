import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

const entry = (id: string, status: string, extra: object = {}) => ({
  _id: id,
  at: 0,
  area: "training",
  summary: `Change ${id}`,
  proposer: "Sam's Agent",
  status,
  ...extra,
});

const state = vi.hoisted(() => ({
  pending: [] as unknown[],
  more: false,
  mine: [] as unknown[],
  asked: [] as string[],
  // What health:proposed answers for each Proposal: undefined while it loads,
  // an Error when it is refused.
  proposed: {} as Record<string, unknown>,
  decide: vi.fn(async (): Promise<string | null> => null),
  takeBack: vi.fn(async () => ({ status: "takenBack" })),
  // The file of a report, and what draws it.
  read: vi.fn(),
  draw: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(query);
    if (args === "skip") return undefined;
    state.asked.push(name);
    if (name === "proposals:pending") return { entries: state.pending, more: state.more };
    if (name === "proposals:mine") return state.mine;
    if (name === "recipes:asked" || name === "meetings:asked" || name === "notes:asked") {
      const recipe = state.proposed[(args as { proposalId: string }).proposalId];
      if (recipe instanceof Error) throw recipe;
      return recipe;
    }
    throw new Error(`Unexpected query ${name}`);
  },
  useQueries: (queries: Record<string, { query: Parameters<typeof getFunctionName>[0]; args: { proposalId: string } }>) =>
    Object.fromEntries(
      Object.entries(queries).map(([key, { query, args }]) => {
        state.asked.push(`${getFunctionName(query)} ${args.proposalId}`);
        return [key, state.proposed[args.proposalId]];
      }),
    ),
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) => (getFunctionName(mutation) === "health:takeBackAsk" ? state.takeBack : state.decide),
  useConvexConnectionState: () => ({ isWebSocketConnected: true, connectionRetries: 0 }),
  useAction: () => state.read,
}));
vi.mock("../lib/files", () => ({ openFile: async () => ({ pages: 1, draw: state.draw, close: () => {} }) }));

import { Proposals } from "./Proposals";

const parent = { _id: "p" as Id<"members">, role: "parent" } as Doc<"members">;
const child = { _id: "c" as Id<"members">, role: "child" } as Doc<"members">;

afterEach(() => {
  cleanup();
  state.decide.mockClear();
  state.takeBack.mockClear();
  state.asked = [];
  state.mine = [];
});

describe("Proposals", () => {
  it("lets a Parent approve or decline what is waiting, one at a time", async () => {
    state.pending = [entry("a", "pending"), entry("b", "pending")];
    render(<Proposals viewer={parent} />);
    const waiting = within(screen.getByRole("list", { name: "Waiting for a Parent" }));
    const decline = waiting.getAllByRole("button", { name: "Decline" })[1];
    fireEvent.click(waiting.getAllByRole("button", { name: "Approve" })[0]);
    expect(state.decide).toHaveBeenCalledWith({ proposalId: "a", approve: true });
    expect(decline).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(decline);
    expect(state.decide).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(decline).toHaveAttribute("aria-disabled", "false"));
    fireEvent.click(decline);
    expect(state.decide).toHaveBeenLastCalledWith({ proposalId: "b", approve: false });
  });

  describe("once it is decided", () => {
    // As the backend does it: the Proposal leaves the list, and then the answer is there.
    const decides = (id: string) =>
      state.decide.mockImplementationOnce(async () => {
        state.pending = state.pending.filter((one) => (one as { _id: string })._id !== id);
        return null;
      });
    const waiting = () => within(screen.getByRole("list", { name: "Waiting for a Parent" }));
    const decide = async (name: string, at: number) => {
      const button = waiting().getAllByRole("button", { name })[at];
      button.focus();
      await act(async () => void fireEvent.click(button));
    };
    beforeEach(() => {
      state.pending = ["a", "b", "c"].map((id) => entry(id, "pending"));
    });

    it("says so in its place, with the focus there, so that the next one is one key away", async () => {
      render(<Proposals viewer={parent} />);
      decides("b");
      await decide("Approve", 1);
      expect(screen.getByText("Approved.")).toHaveFocus();
      expect(waiting().getAllByRole("listitem").map((li) => li.textContent)).toEqual([expect.stringMatching(/^Change a/), "Approved.", expect.stringMatching(/^Change c/)]);
      decides("c");
      await decide("Decline", 1);
      expect(screen.getByText("Declined.")).toHaveFocus();
      // The same words twice are news both times, and the last one leaves them alone there.
      decides("a");
      await decide("Decline", 0);
      expect(screen.getByText("Declined.")).toHaveFocus();
      expect(screen.getByText("Nothing is waiting.")).toBeInTheDocument();
    });

    it("keeps the focus on the button when it was refused, and says why beside it", async () => {
      render(<Proposals viewer={parent} />);
      state.decide.mockImplementationOnce(async () => Promise.reject(new ConvexError("The Shopping List is full")));
      await decide("Approve", 2);
      expect(waiting().getAllByRole("button", { name: "Approve" })[2]).toHaveFocus();
      expect(waiting().getAllByRole("listitem")[2]).toHaveTextContent("The Shopping List is full");
      expect(waiting().getAllByRole("button", { name: "Approve" })).toHaveLength(3);
      // The focus is elsewhere, so only an alert is read out.
      expect(screen.getByRole("alert")).toHaveTextContent("The Shopping List is full");
    });

    it("leaves the last words in their place until the next answer, so that no row moves under a thumb", async () => {
      render(<Proposals viewer={parent} />);
      decides("a");
      await decide("Approve", 0);
      let answer: () => void = () => {};
      state.decide.mockImplementationOnce(() => new Promise((_, reject) => (answer = () => reject(new ConvexError("The Shopping List is full")))));
      await decide("Decline", 0);
      expect(waiting().getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Approved.", expect.stringMatching(/^Change b/), expect.stringMatching(/^Change c/)]);
      await act(async () => answer());
      expect(waiting().getAllByRole("listitem").map((li) => li.textContent)).toEqual(["The Shopping List is full", expect.stringMatching(/^Change b/), expect.stringMatching(/^Change c/)]);
      expect(screen.queryByText("Approved.")).not.toBeInTheDocument();
    });

    it("has the focus on the next words, also when they are the same and it was on the last ones", async () => {
      render(<Proposals viewer={parent} />);
      decides("a");
      await decide("Approve", 0);
      const last = screen.getByText("Approved.");
      expect(last).toHaveFocus();
      // A tap on a phone leaves the focus where it was.
      decides("b");
      await act(async () => void fireEvent.click(waiting().getAllByRole("button", { name: "Approve" })[0]));
      expect(last).not.toBeInTheDocument();
      expect(screen.getByText("Approved.")).toHaveFocus();
    });

    it("has the focus on why, when somebody else decided it meanwhile", async () => {
      render(<Proposals viewer={parent} />);
      state.decide.mockImplementationOnce(async () => {
        state.pending = [entry("a", "pending")];
        throw new ConvexError("That Proposal was already decided");
      });
      await decide("Approve", 2);
      expect(screen.getByText("That Proposal was already decided")).toHaveFocus();
    });

    it("says too what the yes came to, where that is not what was asked for", async () => {
      render(<Proposals viewer={parent} />);
      state.decide.mockImplementationOnce(async () => "The Shopping List has Lemon (1) and lemons (2) now.");
      await decide("Approve", 0);
      expect(screen.getByRole("status")).toHaveTextContent(/^Approved\. The Shopping List has Lemon \(1\) and lemons \(2\) now\.$/);
    });

    it("does the same for a Proposal about Health", async () => {
      state.pending = [entry("h", "pending", { area: "health", kind: "observation.delete" })];
      render(<Proposals viewer={parent} />);
      decides("h");
      await decide("Decline", 0);
      expect(screen.getByText("Declined.")).toHaveFocus();
    });
  });

  it("shows a Parent the whole of a Recipe that waits, once they ask for it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.pending = [entry("a", "pending", { area: "food", kind: "recipe.add" }), entry("b", "pending", { area: "food", kind: "recipe.change" }), entry("c", "pending", { area: "food", kind: "recipe.delete" })];
    state.proposed = { a: { name: "Soup", servings: "4", time: "1 h", link: "https://www.example.com/soup", ingredients: "2 onions", steps: "1. Fry them." }, b: new ConvexError("This Proposal is not about a Recipe, or was decided already") };
    render(<Proposals viewer={parent} />);
    expect(state.asked).not.toContain("recipes:asked");
    const [show, showOther, ...none] = screen.getAllByRole("button", { name: "Show the Recipe" });
    expect(none).toEqual([]);
    fireEvent.click(show);
    expect(screen.getByRole("group", { name: "The Recipe as it would be" }).textContent).toBe("SoupFor 4 · 1 hFrom example.comIngredients2 onionsSteps1. Fry them.");
    fireEvent.click(showOther);
    expect(screen.getByRole("alert").textContent).toMatch(/was decided already/);
    // The other Proposals are still there to decide.
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(3);
    fireEvent.click(screen.getAllByRole("button", { name: "Hide the Recipe" })[0]);
    expect(screen.queryByRole("group", { name: "The Recipe as it would be" })).toBeNull();
    state.proposed = {};
    logged.mockRestore();
  });

  it("shows a Parent what somebody wrote for the Family Meeting only once they ask, as a sibling may look on", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.asked = [];
    state.pending = ["a", "b", "c", "d", "e"].map((id) => entry(id, "pending", { area: "meetings", kind: "agenda.change" }));
    state.proposed = {
      e: { kind: "add", text: "Pick a movie", shownTo: "everyone", byAgent: true },
      a: { kind: "add", text: "Who feeds the cat", shownTo: "parents" },
      b: { kind: "change", text: "A later bedtime", shownTo: "everyone", was: "Bedtime" },
      d: new ConvexError("This Proposal is not about the agenda, or was decided already"),
    };
    render(<Proposals viewer={parent} />);
    expect(state.asked).not.toContain("meetings:asked");
    expect(document.body.textContent).not.toMatch(/cat|bedtime|Parents first/i);
    for (const button of screen.getAllByRole("button", { name: "Read it" })) fireEvent.click(button);
    expect(screen.getAllByRole("group", { name: "What was written" }).map((group) => group.textContent)).toEqual([
      "Who feeds the catTo add, for the Parents first",
      "A later bedtimeTo change it to this, for everyoneNow it says:Bedtime",
      "Pick a movieTo add, for everyoneAn Agent sent these words. Once you say yes, everyone in the Family can read them, and that an Agent put them there.",
    ]);
    expect(screen.getByRole("status").textContent).toBe("Loading…");
    expect(screen.getByRole("alert").textContent).toMatch(/was decided already/);
    // Each can still be decided.
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(5);
    fireEvent.click(screen.getAllByRole("button", { name: "Hide it" })[0]);
    expect(document.body.textContent).not.toMatch(/the cat/);
    state.proposed = {};
    logged.mockRestore();
  });

  it("shows a Note that waits only once somebody asks, to a Parent and to the Child who wrote it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.asked = [];
    const waiting = [entry("a", "pending", { area: "notes", kind: "note.add", summary: "Add a Note" }), entry("b", "pending", { area: "notes", kind: "note.delete", summary: "Delete a Note" })];
    state.pending = waiting;
    state.proposed = {
      a: { title: "Books", text: "For the summer:\nthe one with the fox", shownTo: "owner" },
      b: new ConvexError("This Proposal is not about a Note, or was decided already"),
    };
    render(<Proposals viewer={parent} />);
    expect(state.asked).not.toContain("notes:asked");
    expect(document.body.textContent).not.toMatch(/Books|fox/);
    for (const button of screen.getAllByRole("button", { name: "Read it" })) fireEvent.click(button);
    expect(screen.getByRole("group", { name: "The Note" }).textContent).toBe("BooksFor the summer:the one with the foxSeen by: This Child and the Parents");
    expect(screen.getByRole("alert").textContent).toMatch(/was decided already/);
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(2);
    cleanup();

    state.asked = [];
    state.mine = [waiting[0], entry("c", "declined", { area: "notes", kind: "note.add", summary: "Add a Note" })];
    render(<Proposals viewer={child} />);
    // What was decided is empty by now.
    expect(screen.getAllByRole("button", { name: "Read it" })).toHaveLength(1);
    expect(state.asked).not.toContain("notes:asked");
    fireEvent.click(screen.getByRole("button", { name: "Read it" }));
    expect(screen.getByRole("group", { name: "The Note" }).textContent).toMatch(/Seen by: Only you and your Parents$/);
    fireEvent.click(screen.getByRole("button", { name: "Hide it" }));
    expect(document.body.textContent).not.toMatch(/Books/);
    state.proposed = {};
    state.pending = [];
    logged.mockRestore();
  });

  it("tells a Parent when more wait than are shown", () => {
    state.pending = [entry("a", "pending")];
    state.more = true;
    render(<Proposals viewer={parent} />);
    expect(screen.getByText(/More are waiting/)).toBeTruthy();
    state.more = false;
  });

  it("shows a Child only their own and their Agent's, with who decided", () => {
    state.pending = [entry("a", "pending")];
    state.mine = [entry("c", "declined", { decidedByName: "Pat" })];
    render(<Proposals viewer={child} />);
    expect(state.asked).not.toContain("proposals:pending");
    expect(screen.queryByRole("list", { name: "Waiting for a Parent" })).toBeNull();
    expect(screen.getByText("Declined by Pat")).toBeTruthy();
  });

  it("lets a Child take back what they asked for in Health and nobody answered, of two alike by when it was", async () => {
    const at = (minute: number) => new Date(2026, 11, 24, 8, minute).getTime();
    const ask = (id: string, status: string, extra = {}) => entry(id, status, { area: "health", summary: "Delete a Weight for Robin", proposer: "Robin", ...extra });
    state.mine = [ask("a", "pending", { at: at(30) }), ask("b", "pending", { at: at(10) }), ask("c", "approved", { at: at(5) }), entry("d", "pending")];
    const confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { unmount } = render(<Proposals viewer={child} />);
    const name = `Delete a Weight for Robin, ${new Date(at(10)).toLocaleString()}`;
    expect(screen.getAllByRole("button")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: `Take it back: ${name}` }));
    expect(state.takeBack).toHaveBeenCalledExactlyOnceWith({ proposalId: "b" });
    expect(await screen.findByRole("status")).toHaveTextContent(`Taken back: ${name}.`);
    confirmed.mockRestore();
    unmount();
    state.pending = [];
    render(<Proposals viewer={parent} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("tells a Child before the tap that a report they take back is deleted with its file", () => {
    const report = (id: string, kind: string) => entry(id, "pending", { area: "health", kind, summary: `${kind} for Robin` });
    state.mine = [report("a", "document.add"), report("b", "document.delete")];
    const confirmed = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<Proposals viewer={child} />);
    fireEvent.click(screen.getByRole("button", { name: /^Take it back: document\.add/ }));
    expect(confirmed.mock.lastCall![0]).toMatch(/\? The report is deleted with its file, and no Parent sees it any more\.$/);
    fireEvent.click(screen.getByRole("button", { name: /^Take it back: document\.delete/ }));
    expect(confirmed.mock.lastCall![0]).toMatch(/\? No Parent sees it any more\. You can ask again\.$/);
    expect(state.takeBack).not.toHaveBeenCalled();
    confirmed.mockRestore();
  });
});

describe("a Proposal about a Child's Health", () => {
  const AT = new Date(2026, 11, 24, 8, 30).getTime();
  const first = { kind: "weight", now: { at: AT, value: 41.5 } };
  const waits = (id: string) => entry(id, "pending", { area: "health", kind: "observation.delete", summary: "Delete a Weight for Robin" });
  const buttons = () => screen.getAllByRole("button").map((b) => b.textContent);
  const see = () => fireEvent.click(screen.getByRole("button", { name: "See the record" }));
  const record = () => screen.getByRole("group", { name: "What this is about" });

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 25, 12), toFake: ["Date"] });
    state.pending = [waits("a")];
    state.proposed = { a: first };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks for no record and offers no approval until a Parent opens it", () => {
    render(<Proposals viewer={parent} />);
    expect(buttons()).toEqual(["See the record", "Decline"]);
    expect(state.asked.filter((q) => q.startsWith("health"))).toEqual([]);
    expect(document.body.textContent).not.toMatch(/41/);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(state.decide).toHaveBeenCalledExactlyOnceWith({ proposalId: "a", approve: false });
  });

  it("shows which record goes beside Approve, in the Parent's unit", () => {
    render(<Proposals viewer={{ ...parent, weightUnit: "lb" }} />);
    see();
    expect(record()).toHaveFocus();
    expect(record()).toHaveTextContent(/^This would be deletedWeight 91\.49 lb.*24/);
    expect(buttons()).toEqual(["Approve", "Decline"]);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    // The backend refuses an app that does not say so.
    expect(state.decide).toHaveBeenCalledExactlyOnceWith({ proposalId: "a", approve: true, recordSeen: true });
  });

  it("approves the one of two alike whose record it shows", () => {
    state.pending = [...state.pending, waits("b")];
    state.proposed = { a: first, b: { kind: "weight", now: { at: AT, value: 43 } } };
    render(<Proposals viewer={parent} />);
    const second = within(screen.getAllByRole("listitem")[1]);
    fireEvent.click(second.getByRole("button", { name: "See the record" }));
    expect(second.getByRole("group")).toHaveTextContent("Weight 43 kg");
    expect(state.asked.filter((q) => q.startsWith("health"))).toEqual(expect.not.arrayContaining(["health:proposed a"]));
    fireEvent.click(second.getByRole("button", { name: "Approve" }));
    expect(state.decide).toHaveBeenCalledExactlyOnceWith({ proposalId: "b", approve: true, recordSeen: true });
  });

  it("shows what a Child who may only suggest typed, beside what it would replace", () => {
    state.proposed = { a: { ...first, then: { at: AT, value: 42 } } };
    const { unmount } = render(<Proposals viewer={parent} />);
    see();
    expect(record()).toHaveTextContent(/It is nowWeight 41\.5 kg.*It would becomeWeight 42 kg/);
    unmount();
    state.proposed = { a: { kind: "bloodPressure", then: { at: AT, value: 112, second: 70 } } };
    render(<Proposals viewer={parent} />);
    see();
    expect(record()).toHaveTextContent("This would be addedBlood pressure 112/70 mmHg");
  });

  it.each([
    ["loads", undefined, "Loading…"],
    ["changed since", null, "The record changed or went since. This can only be declined."],
    ["is refused", new ConvexError("No such record, or it is not yours to open"), "No such record, or it is not yours to open"],
    ["cannot load", new Error("Server Error"), "The record could not load."],
  ])("can only be declined while its record %s", (_, answer, said) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.proposed = { a: answer };
    render(<Proposals viewer={parent} />);
    see();
    expect(record()).toHaveTextContent(said);
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Decline" })).toBeEnabled();
    logged.mockRestore();
  });

  it("has the button that loads the page again when this app does not know the record yet", () => {
    state.proposed = { a: new ConvexError("This is about a Medication. Close the app and open it again to see it.") };
    render(<Proposals viewer={parent} />);
    see();
    expect(within(record()).getByRole("button", { name: "Load the page again" })).toBeInTheDocument();
  });

  it("takes Approve away when the record changes under the Parent's eyes", () => {
    const { rerender } = render(<Proposals viewer={parent} />);
    see();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    state.proposed = { a: null };
    act(() => rerender(<Proposals viewer={{ ...parent }} />));
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(record()).not.toHaveTextContent("41.5");
  });

  describe("that is a Visit", () => {
    const was = { kind: "dentist", with: "Dr. Alvarez", at: AT };
    const visit = (kind: string, change: object) => {
      state.pending = [entry("v", "pending", { area: "health", kind, summary: "Change a Visit for Robin" })];
      state.proposed = { v: change };
      render(<Proposals viewer={parent} />);
      expect(document.body.textContent).not.toMatch(/Alvarez|cavity/);
      see();
      expect(state.asked.filter((q) => q.startsWith("health"))).toEqual(["health:proposedVisit v"]);
    };

    it("shows old and new for a change, and names what changes", () => {
      visit("visit.edit", { now: was, then: { ...was, at: AT + 3_600_000, note: "No cavity.\nNext in June." } });
      expect(record()).toHaveTextContent(
        /^Changes when and what came of it\.It is nowDentist, Dr\. AlvarezYesterday, 8:30 AMIt would becomeDentist, Dr\. AlvarezYesterday, 9:30 AMNo cavity\. Next in June\.$/,
      );
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
      expect(state.decide).toHaveBeenCalledExactlyOnceWith({ proposalId: "v", approve: true, recordSeen: true });
    });

    it("shows what is new", () => {
      visit("visit.add", { then: { ...was, note: "Ask about the brace." } });
      expect(record()).toHaveTextContent(/^This would be addedDentist, Dr\. AlvarezYesterday, 8:30 AMAsk about the brace\.$/);
    });

    it("shows what goes, its note too", () => {
      visit("visit.delete", { now: { ...was, note: "No cavity." } });
      expect(record()).toHaveTextContent(/^This would be deletedDentist, Dr\. AlvarezYesterday, 8:30 AMNo cavity\.$/);
    });
  });

  describe("that is a report", () => {
    const was = { kind: "labReport", title: "Allergy test", from: "Harbor Clinic", at: AT };
    beforeEach(() => {
      state.read.mockReset().mockResolvedValue({ contentType: "application/pdf", bytes: new ArrayBuffer(1) });
      state.draw.mockReset().mockResolvedValue("");
    });
    const seeReport = (kind: string, change: object) => {
      state.pending = [entry("d", "pending", { area: "health", kind, summary: "Change a Health Document for Robin" })];
      state.proposed = { d: { documentId: "d1", values: 0, ...change } };
      render(<Proposals viewer={parent} />);
      expect(document.body.textContent).not.toMatch(/Allergy/);
      expect(state.read).not.toHaveBeenCalled();
      see();
      expect(state.asked.filter((q) => q.startsWith("health"))).toEqual(["health:proposedDocument d"]);
    };
    const approve = () => screen.getByRole("button", { name: "Approve" });

    it.each([
      ["document.add", { then: was }, "This would be addedAllergy testLab Report · Dec 24 · Harbor Clinic"],
      ["document.delete", { now: was }, "This would be deleted, and its file with itAllergy testLab Report · Dec 24 · Harbor Clinic"],
      [
        "document.edit",
        { now: was, then: { kind: "bodyScan", title: "Scan", at: AT - 86_400_000 } },
        "Changes the kind, the title, where it is from, and the date.It is nowAllergy testLab Report · Dec 24 · Harbor ClinicIt would becomeScanBody Scan · Dec 23",
      ],
    ])("shows what %s would do, beside the file", async (kind, change, says) => {
      seeReport(kind, change);
      expect(record()).toHaveTextContent(says);
      expect(state.read).toHaveBeenCalledExactlyOnceWith({ documentId: "d1" });
      expect(await screen.findByRole("img", { name: "The file" })).toBeInTheDocument();
      await waitFor(() => expect(approve()).toBeEnabled());
      fireEvent.click(approve());
      expect(state.decide).toHaveBeenCalledExactlyOnceWith({ proposalId: "d", approve: true, recordSeen: true });
    });

    it.each([
      ["document.delete", { now: was, values: 12 }, /^This would be deleted, with its file and its 12 values/],
      ["document.edit", { now: was, then: { ...was, at: AT - 86_400_000 }, values: 1 }, /Its value gets the new date too\./],
      ["document.edit", { now: was, then: { ...was, at: AT - 86_400_000 }, values: 12 }, /Its 12 values get the new date too\./],
      ["document.edit", { now: was, then: { ...was, title: "Allergies" }, values: 12 }, /^(?!.*new date)/],
    ])("says of %s %o which values go with it, or get its new date", (kind, change, says) => {
      seeReport(kind, change);
      expect(record()).toHaveTextContent(says);
    });

    it.each([
      ["a Visit", { seen: { what: "visit", kind: "dentist", with: "Dr. Alvarez", at: AT }, with: ["Wren", "Zoe"] }, /^Wren and Zoe would see this:Dentist, Dr\. AlvarezYesterday, 8:30 AMThey do not see its note, nor that there is one\..*can stop it at any time/],
      ["a report", { seen: { what: "document", ...was }, with: ["Wren"], documentId: "d1" }, /^Wren would see this:Allergy testLab Report · Dec 24 · Harbor ClinicThey can open the whole file/],
    ])("shows what a Child asks to share of %s, and with whom, before a Parent can say yes", async (_, change, says) => {
      state.pending = [entry("s", "pending", { area: "health", kind: "share.add", summary: "Share a part of Robin's Health" })];
      state.proposed = { s: change };
      let arrive = () => {};
      state.draw.mockReturnValue(new Promise((resolve) => (arrive = () => resolve(""))));
      render(<Proposals viewer={parent} />);
      expect(document.body.textContent).not.toMatch(/Wren/);
      see();
      expect(state.asked.filter((q) => q.startsWith("health"))).toEqual(["health:proposedShare s"]);
      expect(record()).toHaveTextContent(says);
      if ("documentId" in change) {
        expect(state.read).toHaveBeenCalledExactlyOnceWith({ documentId: "d1" });
        await waitFor(() => expect(state.draw).toHaveBeenCalled());
        expect(approve()).toBeDisabled();
        arrive();
      }
      await waitFor(() => expect(approve()).toBeEnabled());
      fireEvent.click(approve());
      expect(state.decide).toHaveBeenCalledExactlyOnceWith({ proposalId: "s", approve: true, recordSeen: true });
    });

    it("shows the values that a Child typed in beside the file, and where to look twice", async () => {
      const value = (id: string | undefined, name: string, result: string, unit?: string, range?: string) => ({ id, name, result, unit, range });
      const [ldl, crp, iron, zinc] = [value("1", "LDL cholesterol", "142", "mg/dL", "under 100"), value("2", "CRP", "<5", "mg/L"), value("3", "Iron", "90", "µg/dL"), value("4", "Zinc", "80")];
      state.pending = [entry("d", "pending", { area: "health", kind: "values.save", summary: "Change the values of a Health Document for Robin" })];
      state.proposed = { d: { documentId: "d1", document: was, now: [ldl, crp, iron, zinc], then: [{ ...ldl, result: "1420" }, { ...crp, range: "0 to 5" }, iron, value(undefined, "Ferritin", "38", "ng/mL")] } };
      render(<Proposals viewer={parent} />);
      see();
      expect(state.asked.filter((q) => q.startsWith("health"))).toEqual(["health:proposedValues d"]);
      const list = (name: string) => within(record()).getByRole("list", { name }).textContent;
      expect(list("1 value to add")).toBe("Ferritin 38 ng/mL");
      expect(list("2 values to change")).toBe(
        "LDL cholesterol 1420 mg/dLThe lab's range: under 100It is now LDL cholesterol 142 mg/dL, the lab's range: under 100" +
          "1420 mg/dL is hardly possible for LDL cholesterol. Look at the point and at the unit.That is far from the range beside it. Look at the point, and at the range." +
          "CRP <5 mg/LThe lab's range: 0 to 5It is now CRP <5 mg/L",
      );
      expect(list("1 value to delete")).toBe("Zinc 80");
      expect(record()).toHaveTextContent("1 other value stays as it is.");
      expect(record()).toHaveTextContent("Allergy testLab Report · Dec 24 · Harbor Clinic");
      // Not before the file is in sight too.
      expect(approve()).toBeDisabled();
      expect(state.read).toHaveBeenCalledExactlyOnceWith({ documentId: "d1" });
      await waitFor(() => expect(approve()).toBeEnabled());
      fireEvent.click(approve());
      expect(state.decide).toHaveBeenCalledExactlyOnceWith({ proposalId: "d", approve: true, recordSeen: true });
    });

    it("can only be declined when it cannot be shown, and the others stay", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      state.pending = [
        entry("d", "pending", { area: "health", kind: "values.save", summary: "Add the values of a Health Document for Robin" }),
        entry("e", "pending", { area: "health", kind: "document.add", summary: "Add a Health Document for Robin" }),
      ];
      // Of a newer backend, say: this page cannot read it.
      state.proposed = { d: { documentId: "d1", document: was, now: [], then: [{ name: "Iron", result: "62.519.1" }] } };
      render(<Proposals viewer={parent} />);
      fireEvent.click(screen.getAllByRole("button", { name: "See the record" })[0]);
      expect(await screen.findByRole("alert")).toHaveTextContent("The record could not be shown. This can only be declined.");
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(screen.getByText("Add a Health Document for Robin")).toBeVisible();
      expect(screen.getByRole("button", { name: "See the record" })).toBeEnabled();
      expect(JSON.stringify(logged.mock.calls.map((call: unknown[]) => call.map(String)))).not.toContain("62.519");
      fireEvent.click(screen.getAllByRole("button", { name: "Decline" })[0]);
      expect(state.decide).toHaveBeenCalledExactlyOnceWith({ proposalId: "d", approve: false });
      logged.mockRestore();
    });

    it("can be approved only once the file is in sight, and declined before", async () => {
      let drawn = (_: string) => {};
      state.draw.mockReturnValue(new Promise((resolve) => (drawn = resolve)));
      seeReport("document.add", { then: was });
      expect(approve()).toBeDisabled();
      await screen.findByRole("img");
      // Its place is on the page a moment before it is drawn.
      await waitFor(() => expect(state.draw).toHaveBeenCalled());
      expect(approve()).toBeDisabled();
      expect(screen.getByRole("button", { name: "Decline" })).toBeEnabled();
      await act(async () => drawn(""));
      expect(approve()).toBeEnabled();
    });

    it("cannot be approved when the file does not open", async () => {
      state.read.mockReset().mockRejectedValue(new ConvexError("This report's file is gone"));
      seeReport("document.add", { then: was });
      expect(await screen.findByRole("alert")).toHaveTextContent("This report's file is gone");
      expect(approve()).toBeDisabled();
    });
  });

  it("that is the mark of a Dose shows the Dose, its mark and what it would be", () => {
    const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
    const by = { name: "Theo", isMe: false };
    const dose = { _id: "x", status: "taken", at: at(5, 8, 5), by, corrections: [{ _id: "c", status: "missed", at: at(9, 9), by: { name: "Avery", isMe: false } }] };
    state.pending = [entry("m", "pending", { area: "health", kind: "dose.correct", summary: "Correct the mark of a Dose for Theo" })];
    state.proposed = { m: { name: "White tablet", amount: "10 mg", dueAt: at(5, 8), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, dose, then: "taken" } };
    render(<Proposals viewer={parent} />);
    expect(document.body.textContent).not.toMatch(/tablet|missed/);
    see();
    expect(state.asked.filter((q) => q.startsWith("health"))).toEqual(["health:proposedDose m"]);
    expect(record().textContent).toMatch(
      /^White tablet 10 mgWas due Dec 5(, 2026)?, 8:00 AMMarked as taken on .*8:05 AM by TheoCorrected to missed on .*9:00 AM by AveryIt would be corrected to takenWhat was marked stays in sight beside it, with your name on the correction\. No other Dose and no Reminder changes\.$/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(state.decide).toHaveBeenCalledExactlyOnceWith({ proposalId: "m", approve: true, recordSeen: true });
  });

  describe("that is a Medication", () => {
    const was = { name: "White tablet", amount: "10 mg", times: [480], days: [0, 1, 2, 3, 4, 5, 6], timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    it.each([
      ["medication.add", { then: was }, "This would be addedWhite tablet 10 mgEvery day at 8:00 AM"],
      // Days are said from the one on which it starts.
      ...(
        [
          // 8:00 of today is over, so the first Dose that would come of it is not today's.
          ["now", "Dec 27, Dec 29, …", "It starts as soon as you approve it: what is still to come today follows it."],
          ["tomorrow", "Dec 27, Dec 29, …", "It starts the day after you approve it."],
        ] as const
      ).map(([starts, days, says]): [string, object, string] => [
        "medication.edit",
        { now: was, then: { ...was, days: [], every: { days: 2, first: Date.UTC(2026, 11, 25) / 86_400_000 } }, starts },
        `Changes when.It is nowWhite tablet 10 mgEvery day at 8:00 AMIt would becomeWhite tablet 10 mgEvery other day (${days}) at 8:00 AM${says}`,
      ]),
      ["medication.stop", { now: was }, "This would be stopped, and no Dose of it is due from then onWhite tablet 10 mgEvery day at 8:00 AM"],
      ["medication.delete", { now: was }, "This would be deleted, with every Dose marked for itWhite tablet 10 mgEvery day at 8:00 AM"],
      [
        "medication.edit",
        { now: was, then: { ...was, amount: "20 mg" }, starts: "tomorrow" },
        "Changes how much.It is nowWhite tablet 10 mgEvery day at 8:00 AMIt would becomeWhite tablet 20 mgEvery day at 8:00 AMIt starts the day after you approve it.",
      ],
      [
        "medication.edit",
        { now: was, then: { ...was, times: [540] }, starts: "now" },
        "Changes when.It is nowWhite tablet 10 mgEvery day at 8:00 AMIt would becomeWhite tablet 10 mgEvery day at 9:00 AMIt starts as soon as you approve it: what is still to come today follows it.",
      ],
      ["medication.edit", { now: was, then: { ...was, name: "Oval tablet" } }, "Changes the name.It is nowWhite tablet 10 mgEvery day at 8:00 AMIt would becomeOval tablet 10 mgEvery day at 8:00 AM"],
      // One of its days has a Dose today only where it was taken by then: this
      // one since yesterday, and since 9:00 today. A new name moves none.
      ...(
        [
          [24, "Dec 25, Dec 27, …"],
          [25, "Dec 27, Dec 29, …"],
        ] as const
      ).map(([day, days]): [string, object, string] => {
        const now = { ...was, days: [], every: { days: 2, first: Date.UTC(2026, 11, 25) / 86_400_000 } };
        const often = `10 mgEvery other day (${days}) at 8:00 AM`;
        return [
          "medication.edit",
          { now, from: new Date(2026, 11, day, 9).getTime(), then: { ...now, name: "Oval tablet" } },
          `Changes the name.It is nowWhite tablet ${often}It would becomeOval tablet ${often}`,
        ];
      }),
      // It brings a change forward that waits for tomorrow.
      [
        "medication.edit",
        { now: was, then: { ...was, name: "Oval tablet" }, starts: "now" },
        "Changes the name.It is nowWhite tablet 10 mgEvery day at 8:00 AMIt would becomeOval tablet 10 mgEvery day at 8:00 AMIt starts as soon as you approve it: what is still to come today follows it.",
      ],
      ["medication.add", { then: { ...was, remind: false } }, "This would be addedWhite tablet 10 mgEvery day at 8:00 AM, without a Reminder"],
      [
        "medication.edit",
        { now: { ...was, remind: false }, then: { ...was, remind: true } },
        "Changes the Reminder.It is nowWhite tablet 10 mgEvery day at 8:00 AM, without a ReminderIt would becomeWhite tablet 10 mgEvery day at 8:00 AM, with a Reminder",
      ],
      [
        "medication.edit",
        { now: { ...was, remind: true }, then: { ...was, name: "Oval tablet", amount: "20 mg", remind: false }, starts: "now" },
        "Changes the name, how much, and the Reminder.It is nowWhite tablet 10 mgEvery day at 8:00 AM, with a ReminderIt would becomeOval tablet 20 mgEvery day at 8:00 AM, without a ReminderIt starts as soon as you approve it: what is still to come today follows it.",
      ],
      // From an app that knows no Reminders: it stays as it is.
      [
        "medication.edit",
        { now: { ...was, remind: true }, then: { ...was, name: "Oval tablet" } },
        "Changes the name.It is nowWhite tablet 10 mgEvery day at 8:00 AM, with a ReminderIt would becomeOval tablet 10 mgEvery day at 8:00 AM, with a Reminder",
      ],
    ])("shows a Parent %s before they decide: %o", (kind, change, text) => {
      state.pending = [entry("m", "pending", { area: "health", kind, summary: "Change a Medication for Robin" })];
      state.proposed = { m: change };
      render(<Proposals viewer={parent} />);
      expect(document.body.textContent).not.toContain("tablet");
      see();
      expect(state.asked.filter((q) => q.startsWith("health"))).toEqual(["health:proposedMedication m"]);
      expect(record().textContent).toBe(text);
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
      expect(state.decide).toHaveBeenCalledExactlyOnceWith({ proposalId: "m", approve: true, recordSeen: true });
    });
  });
});
