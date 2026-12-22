import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { MemoryRouter } from "react-router-dom";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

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

const state = vi.hoisted(() => ({
  list: null as unknown,
  listError: null as Error | null,
  mutation: vi.fn(async (_args: unknown): Promise<unknown> => ({ status: "applied" })),
}));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    if (name === "chores:list") {
      if (state.listError) throw state.listError;
      return state.list;
    }
    if (name === "members:list") {
      return [
        { _id: "pat", name: "Pat", role: "parent" },
        { _id: "sam", name: "Sam", role: "child" },
        { _id: "robin", name: "Robin", role: "child" },
      ];
    }
    throw new Error(`Unexpected query ${name}`);
  },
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

  it("tells a Child their new Chore went to a Parent as a Proposal", async () => {
    state.list = { chores: [], confirmed: [], points: [] };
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
    state.list = { chores: [chore({ assigneeId: "sam", assigneeName: "Sam" })], confirmed: [], points: [] };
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
    state.list = { chores: [chore({})], confirmed: [], points: [] };
    const { rerender } = show(parent);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    // Another Parent changes the Points while the form is open.
    state.list = { chores: [chore({ points: 8, version: 2 })], confirmed: [], points: [] };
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
    state.list = { chores: [chore({ assigneeId: "sam", assigneeName: "Sam" })], confirmed: [], points: [] };
    const { rerender } = show(parent);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    // Another Parent gives the Chore to Robin while the form is open.
    state.list = { chores: [chore({ assigneeId: "robin", assigneeName: "Robin" })], confirmed: [], points: [] };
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
