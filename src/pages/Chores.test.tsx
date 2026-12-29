import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { MemoryRouter } from "react-router-dom";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { queriesFrom } from "../test/queriesFrom";

const chore = (over: object) => ({
  _id: "c1",
  title: "Feed the cat",
  points: 5,
  repeats: "never",
  timeZone: "UTC",
  status: "open",
  version: 1,
  ...over,
});

// The list says every Child by name, with their Points: the page asks for no other names.
const KIDS = [
  { memberId: "sam", name: "Sam", points: 0 },
  { memberId: "robin", name: "Robin", points: 0 },
];

const state = vi.hoisted(() => ({
  list: null as unknown,
  listError: null as Error | null,
  mutation: vi.fn(async (_args: unknown): Promise<unknown> => ({ status: "applied" })),
}));

vi.mock("convex/react", () => ({
  useQueries: queriesFrom((query) => {
    const name = getFunctionName(query);
    if (name === "chores:list") {
      if (state.listError) throw state.listError;
      return state.list;
    }
    throw new Error(`Unexpected query ${name}`);
  }),
  useMutation: () => state.mutation,
}));

vi.mock("../lib/time", async (original) => ({ ...(await original<typeof import("../lib/time")>()), deviceTimeZone: () => "America/New_York" }));

import { Chores } from "./Chores";

const show = (viewer: Doc<"members">) =>
  render(
    <MemoryRouter initialEntries={["/chores"]}>
      <Chores viewer={viewer} />
    </MemoryRouter>,
  );

const parent = { _id: "pat" as Id<"members">, name: "Pat", role: "parent" } as Doc<"members">;
const sam = { _id: "sam" as Id<"members">, name: "Sam", role: "child" } as Doc<"members">;

afterEach(() => {
  cleanup();
  state.mutation.mockClear();
  state.listError = null;
  vi.spyOn(console, "error").mockRestore();
});

describe("Chores", () => {
  it("lets a Child mark done their own Chores and those open to any Child, but not another's", () => {
    state.list = {
      chores: [
        chore({ _id: "mine", title: "Dishes", assigneeId: "sam", assigneeName: "Sam" }),
        chore({ _id: "anyone", title: "Trash" }),
        chore({ _id: "robins", title: "Laundry", assigneeId: "robin", assigneeName: "Robin" }),
      ],
      confirmed: [],
      points: [{ memberId: "sam", name: "Sam", points: 12 }],
    };
    show(sam);
    expect(screen.getByText(/You have/)).toHaveTextContent("You have 12 Points.");
    const toDo = screen.getByRole("list", { name: "To do" });
    const row = (title: string) => within(toDo).getByText(title).closest("li")!;
    expect(within(row("Dishes")).getByRole("button", { name: "Done" })).toBeInTheDocument();
    expect(within(row("Trash")).getByRole("button", { name: "Done" })).toBeInTheDocument();
    expect(within(row("Laundry")).queryByRole("button", { name: "Done" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
  });

  it("lets a Parent confirm a Chore waiting for a Parent", async () => {
    state.list = {
      chores: [chore({ status: "done", assigneeId: "sam", assigneeName: "Sam", doneByName: "Sam" })],
      confirmed: [],
      points: [],
    };
    show(parent);
    const waiting = screen.getByRole("list", { name: "Waiting for a Parent" });
    fireEvent.click(within(waiting).getByRole("button", { name: "Confirm" }));
    expect(state.mutation).toHaveBeenCalledWith({ choreId: "c1" });
    expect(await screen.findByRole("status")).toHaveTextContent("Sam earned 5 Points.");
  });

  describe("once a row is decided", () => {
    const three = (over: object) => ["Dishes", "Trash", "Laundry"].map((title) => chore({ _id: title, title, assigneeId: "sam", assigneeName: "Sam", ...over }));
    const rows = (name: string) => within(screen.getByRole("list", { name })).getAllByRole("listitem");
    // As the backend does it: the row leaves the list, and then the answer is there.
    const takesAway = (id: string, answer: unknown = { status: "applied" }) =>
      state.mutation.mockImplementationOnce(async () => {
        const list = state.list as { chores: { _id: string }[] };
        state.list = { ...list, chores: list.chores.filter(({ _id }) => _id !== id) };
        return answer;
      });
    const press = async (list: string, name: string, at: number) => {
      const button = within(rows(list)[at]).getByRole("button", { name });
      button.focus();
      await act(async () => void fireEvent.click(button));
      return button;
    };

    it.each([
      ["Waiting for a Parent", "Confirm", parent, { status: "done", doneByName: "Sam" }, "Sam earned 5 Points."],
      ["Waiting for a Parent", "Send back", parent, { status: "done", doneByName: "Sam" }, "Trash was sent back."],
      ["To do", "Confirm", parent, {}, "Sam earned 5 Points."],
      ["To do", "Done", sam, {}, "Marked done. A Parent confirms it."],
      ["To do", "Delete", parent, {}, "Trash was deleted."],
    ] as const)("says so in its place in “%s” after “%s”, with the focus there", async (list, name, viewer, over, said) => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      state.list = { chores: three(over), confirmed: [], points: KIDS };
      show(viewer);
      takesAway("Trash");
      await press(list, name, 1);
      expect(screen.getByText(said)).toHaveFocus();
      expect(rows(list).map((li) => li.textContent)).toEqual([expect.stringMatching(/^Dishes/), said, expect.stringMatching(/^Laundry/)]);
      // The next one says it in its own place, and the last one leaves the words there alone.
      takesAway("Laundry");
      await press(list, name, 2);
      expect(rows(list).map((li) => li.textContent)).toEqual([expect.stringMatching(/^Dishes/), expect.stringContaining(said.replace("Trash", "Laundry"))]);
    });

    it("keeps the focus on its button, says why beside it and takes one press at a time, when it is refused", async () => {
      state.list = { chores: three({ status: "done", doneByName: "Sam" }), confirmed: [], points: KIDS };
      show(parent);
      let refuse: (err: Error) => void = () => {};
      state.mutation.mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)));
      const button = await press("Waiting for a Parent", "Confirm", 2);
      expect(button).toBeEnabled();
      expect(button).toHaveAttribute("aria-disabled", "true");
      await press("Waiting for a Parent", "Send back", 0);
      button.focus();
      expect(state.mutation).toHaveBeenCalledTimes(1);
      await act(async () => refuse(new ConvexError("The Chore Laundry is already confirmed")));
      expect(button).toHaveFocus();
      expect(button).toHaveAttribute("aria-disabled", "false");
      expect(rows("Waiting for a Parent")[2]).toHaveTextContent("The Chore Laundry is already confirmed");
      expect(screen.getByRole("alert")).toHaveClass("lost-msg");
    });

    it("asks and opens nothing while a press is on its way", async () => {
      const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
      ask.mockClear();
      state.list = { chores: three({}), confirmed: [], points: KIDS };
      show(parent);
      state.mutation.mockImplementationOnce(() => new Promise(() => {}));
      await press("To do", "Confirm", 0);
      for (const name of ["Edit", "Delete"]) await press("To do", name, 1);
      expect(ask).not.toHaveBeenCalled();
      expect(screen.queryByRole("form", { name: "Change Trash" })).not.toBeInTheDocument();
      expect(state.mutation).toHaveBeenCalledTimes(1);
    });

    it("says what was saved at the row, with the focus there, and keeps another form open", async () => {
      state.list = { chores: three({}), confirmed: [], points: KIDS };
      show(parent);
      await press("To do", "Edit", 0);
      fireEvent.change(within(screen.getByRole("form", { name: "Change Dishes" })).getByLabelText("Points"), { target: { value: "9" } });
      await press("To do", "Edit", 2);
      state.mutation.mockResolvedValueOnce({ edit: { status: "applied" } });
      await act(async () => void fireEvent.click(within(screen.getByRole("form", { name: "Change Laundry" })).getByRole("button", { name: "Save" })));
      expect(screen.getByText("Laundry was saved.")).toHaveFocus();
      expect(rows("To do")[2]).toHaveTextContent(/^Laundry was saved\.$/);
      expect(within(screen.getByRole("form", { name: "Change Dishes" })).getByLabelText("Points")).toHaveValue(9);
    });
  });

  it("tells a Child their new Chore went to a Parent as a Proposal", async () => {
    state.list = { chores: [], confirmed: [], points: KIDS };
    state.mutation.mockResolvedValueOnce({ status: "proposed", proposalId: "p1" });
    show(sam);
    expect(screen.getByText("A Parent approves it first.")).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Add a Chore" });
    fireEvent.change(within(form).getByLabelText("Chore"), { target: { value: "Walk the dog" } });
    fireEvent.change(within(form).getByLabelText("Points"), { target: { value: "3" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await within(form).findByRole("status")).toHaveTextContent("Sent to a Parent as a Proposal.");
    expect(state.mutation).toHaveBeenCalledWith(expect.objectContaining({ title: "Walk the dog", points: 3, repeats: "never" }));
  });

  it("says a Child's edit went to a Parent once the form closes", async () => {
    state.list = { chores: [chore({ assigneeId: "sam", assigneeName: "Sam" })], confirmed: [], points: KIDS };
    state.mutation.mockResolvedValueOnce({ edit: { status: "proposed", proposalId: "p1" } });
    show(sam);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Change Feed the cat" });
    fireEvent.change(within(form).getByLabelText("Chore"), { target: { value: "Feed the cats" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Change Feed the cat" })).not.toBeInTheDocument();
    expect(state.mutation).toHaveBeenCalledWith(expect.objectContaining({ title: "Feed the cats", choreId: "c1", version: 1, assigneeId: "sam" }));
  });

  it("saves with the version the form opened with, so a change made meanwhile is not overwritten", async () => {
    state.list = { chores: [chore({})], confirmed: [], points: KIDS };
    const { rerender } = show(parent);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    // Another Parent changes the Points while the form is open.
    state.list = { chores: [chore({ points: 8, version: 2 })], confirmed: [], points: KIDS };
    rerender(
      <MemoryRouter initialEntries={["/chores"]}>
        <Chores viewer={parent} />
      </MemoryRouter>,
    );
    const form = screen.getByRole("form", { name: "Change Feed the cat" });
    fireEvent.change(within(form).getByLabelText("Chore"), { target: { value: "Feed the cats" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
    expect(state.mutation).toHaveBeenCalledWith(expect.objectContaining({ title: "Feed the cats", choreId: "c1", version: 1, openedAssigneeId: null }));
  });

  it("saves with the assignee the form opened with, since a reassignment raises no version", async () => {
    state.list = { chores: [chore({ assigneeId: "sam", assigneeName: "Sam" })], confirmed: [], points: KIDS };
    const { rerender } = show(parent);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    // Another Parent gives the Chore to Robin while the form is open.
    state.list = { chores: [chore({ assigneeId: "robin", assigneeName: "Robin" })], confirmed: [], points: KIDS };
    rerender(
      <MemoryRouter initialEntries={["/chores"]}>
        <Chores viewer={parent} />
      </MemoryRouter>,
    );
    const form = screen.getByRole("form", { name: "Change Feed the cat" });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
    expect(state.mutation).toHaveBeenCalledWith(expect.objectContaining({ version: 1, assigneeId: "sam", openedAssigneeId: "sam" }));
  });

  it("says when someone else changed the Chore, and saves again once the current version is loaded", async () => {
    state.list = { chores: [chore({})], confirmed: [], points: KIDS };
    const { rerender } = show(parent);
    const now = () =>
      rerender(
        <MemoryRouter initialEntries={["/chores"]}>
          <Chores viewer={parent} />
        </MemoryRouter>,
      );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const form = () => screen.getByRole("form", { name: /^Change / });
    fireEvent.change(within(form()).getByLabelText("Chore"), { target: { value: "Feed the cats" } });
    // The server refuses the save: another Parent changed the Chore meanwhile.
    state.mutation.mockRejectedValueOnce(new ConvexError("The Chore Feed both cats changed since; look at it again"));
    fireEvent.click(within(form()).getByRole("button", { name: "Save" }));
    expect(await within(form()).findByRole("alert")).toHaveTextContent("changed since");
    state.list = { chores: [chore({ title: "Feed both cats", points: 8, version: 2 })], confirmed: [], points: KIDS };
    now();

    // One notice, in plain words: what it is now, and what loading it does.
    expect(within(form()).getByRole("alert")).toHaveTextContent(
      "This Chore was changed while you were editing it. Your changes are not saved. Loading the current version replaces what you typed here.",
    );
    const notice = within(form()).getByRole("group", { name: "The Chore as it is now" });
    expect(notice).toHaveTextContent("Feed both cats");
    expect(notice).toHaveTextContent("8 Points");
    expect(within(form()).getByLabelText("Chore")).toHaveValue("Feed the cats");

    fireEvent.click(within(form()).getByRole("button", { name: "Load the current version" }));
    expect(within(form()).getByLabelText("Chore")).toHaveValue("Feed both cats");
    expect(within(form()).getByLabelText("Points")).toHaveValue(8);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // The button is gone, so the focus goes to what says so.
    expect(screen.getByText("This is the current version. Make your changes again, then save.")).toHaveFocus();

    state.mutation.mockClear();
    fireEvent.change(within(form()).getByLabelText("Points"), { target: { value: "9" } });
    fireEvent.click(within(form()).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Feed both cats was saved.")).toBeInTheDocument();
    expect(state.mutation).toHaveBeenCalledWith(expect.objectContaining({ title: "Feed both cats", points: 9, version: 2, openedAssigneeId: null }));
  });

  it("does not take the Member's own save for someone else's change", async () => {
    state.list = { chores: [chore({})], confirmed: [], points: KIDS };
    const { rerender } = show(parent);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    let saved: (result: unknown) => void = () => {};
    state.mutation.mockImplementationOnce(() => new Promise((resolve) => (saved = resolve)));
    fireEvent.click(within(screen.getByRole("form", { name: "Change Feed the cat" })).getByRole("button", { name: "Save" }));
    // The list shows the new version before the save answers.
    state.list = { chores: [chore({ version: 2 })], confirmed: [], points: KIDS };
    rerender(
      <MemoryRouter initialEntries={["/chores"]}>
        <Chores viewer={parent} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    saved({ edit: { status: "applied" } });
    expect(await screen.findByText("Feed the cat was saved.")).toBeInTheDocument();
  });

  it("keeps the focus on Save, and saves once, while a save runs and when it is refused", async () => {
    state.list = { chores: [chore({})], confirmed: [], points: KIDS };
    show(parent);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Change Feed the cat" });
    const save = within(form).getByRole("button", { name: "Save" });
    save.focus();
    let refuse: (err: Error) => void = () => {};
    state.mutation.mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)));
    fireEvent.click(save);
    expect(save).toHaveTextContent("Saving…");
    // A browser takes the focus from a button that is disabled.
    expect(save).toBeEnabled();
    expect(save).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(save);
    expect(state.mutation).toHaveBeenCalledTimes(1);
    refuse(new ConvexError("The Chore Feed the cat changed since; look at it again"));
    expect(await within(form).findByRole("alert")).toHaveTextContent("changed since");
    expect(save).toHaveFocus();
    expect(save).toHaveAttribute("aria-disabled", "false");
  });

  it("says so when the Chore leaves the list while its form is open, in place of an older error", async () => {
    state.list = { chores: [chore({ assigneeId: "sam", assigneeName: "Sam" })], confirmed: [], points: KIDS };
    const { rerender } = show(parent);
    state.mutation.mockRejectedValueOnce(new ConvexError("The Chore Feed the cat is already confirmed"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already confirmed");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    // Sam marks it done, so it waits for a Parent.
    state.list = { chores: [chore({ assigneeId: "sam", assigneeName: "Sam", status: "done", doneByName: "Sam" })], confirmed: [], points: KIDS };
    rerender(
      <MemoryRouter initialEntries={["/chores"]}>
        <Chores viewer={parent} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("form", { name: "Change Feed the cat" })).not.toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent("The Chore Feed the cat left the list while you were editing it. Your changes are not saved.");
    // So a theme does not mark it as done.
    expect(screen.getByRole("status")).toHaveClass("lost-msg");
    // The form had the focus and is gone: the message takes it, so it scrolls into view.
    expect(screen.getByRole("status")).toHaveFocus();
  });

  it("does not take the focus from another field when a Chore leaves the list while its form is open", async () => {
    state.list = { chores: [chore({})], confirmed: [], points: KIDS };
    const { rerender } = show(parent);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const other = within(screen.getByRole("form", { name: "Add a Chore" })).getByLabelText("Chore");
    other.focus();
    state.list = { chores: [], confirmed: [], points: KIDS };
    rerender(
      <MemoryRouter initialEntries={["/chores"]}>
        <Chores viewer={parent} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("status")).toHaveTextContent("left the list");
    expect(other).toHaveFocus();
  });

  it("minds a reassignment made meanwhile only when the Member changed who the Chore is for too", () => {
    state.list = { chores: [chore({ assigneeId: "sam", assigneeName: "Sam" })], confirmed: [], points: KIDS };
    const { rerender } = show(parent);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    state.list = { chores: [chore({ assigneeId: "robin", assigneeName: "Robin" })], confirmed: [], points: KIDS };
    rerender(
      <MemoryRouter initialEntries={["/chores"]}>
        <Chores viewer={parent} />
      </MemoryRouter>,
    );
    const form = () => screen.getByRole("form", { name: "Change Feed the cat" });
    expect(within(form()).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(within(form()).getByLabelText("For"), { target: { value: "" } });
    expect(within(form()).getByRole("alert")).toHaveTextContent("This Chore was changed while you were editing it.");
    fireEvent.click(within(form()).getByRole("button", { name: "Load the current version" }));
    expect(within(form()).getByLabelText("For")).toHaveValue("robin");
  });

  it("never shows a Chore of a Child who left as one for any Child", async () => {
    state.list = { chores: [chore({})], confirmed: [], points: KIDS };
    const { rerender } = show(parent);
    const form = () => screen.getByRole("form", { name: "Change Feed the cat" });
    const picked = () => (within(form()).getByLabelText("For") as HTMLSelectElement).selectedOptions[0]?.textContent;
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(within(form()).getAllByRole("option").slice(0, 3).map((one) => one.textContent)).toEqual(["Any Child", "Sam", "Robin"]);
    fireEvent.change(within(form()).getByLabelText("For"), { target: { value: "robin" } });
    state.list = { chores: [chore({})], confirmed: [], points: KIDS.slice(0, 1) };
    rerender(
      <MemoryRouter initialEntries={["/chores"]}>
        <Chores viewer={parent} />
      </MemoryRouter>,
    );
    expect(picked()).toBe("No longer in the Family");
    // And it goes on for whom it was, so the backend can say no.
    await act(async () => void fireEvent.click(within(form()).getByRole("button", { name: "Save" })));
    expect(state.mutation).toHaveBeenCalledWith(expect.objectContaining({ assigneeId: "robin" }));
  });

  it("gives a Chore this device's time zone with its first due time, and keeps the zone of one that had one", async () => {
    state.list = {
      chores: [chore({ _id: "nodue", title: "Trash" }), chore({ _id: "due", title: "Dishes", dueAt: Date.parse("2026-12-24T18:00:00Z"), timeZone: "Europe/Stockholm" })],
      confirmed: [],
      points: [],
    };
    show(parent);
    const toDo = screen.getByRole("list", { name: "To do" });
    const edit = async (title: string, change: (form: HTMLElement) => void) => {
      fireEvent.click(within(within(toDo).getByText(title).closest("li")!).getByRole("button", { name: "Edit" }));
      const form = screen.getByRole("form", { name: `Change ${title}` });
      change(form);
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
      await vi.waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
      const sent = state.mutation.mock.calls[0][0];
      state.mutation.mockClear();
      return sent;
    };
    const trash = await edit("Trash", (form) => fireEvent.change(within(form).getByLabelText("Due (optional)"), { target: { value: "2026-12-24T18:00" } }));
    expect(trash).toMatchObject({ choreId: "nodue", timeZone: "America/New_York" });
    const dishes = await edit("Dishes", (form) => fireEvent.change(within(form).getByLabelText("Points"), { target: { value: "6" } }));
    expect(dishes).toMatchObject({ choreId: "due", timeZone: "Europe/Stockholm" });
  });

  it("says why when the Area is Off for this Member", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.listError = new ConvexError("No Access to Chores and Rewards");
    show(sam);
    expect(screen.getByRole("alert")).toHaveTextContent("No Access to Chores and Rewards");
  });
});
