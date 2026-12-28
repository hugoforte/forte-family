import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { MemoryRouter } from "react-router-dom";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

const reward = (over: object) => ({ _id: "r1", title: "Movie night", points: 20, version: 1, ...over });

const state = vi.hoisted(() => ({
  rewards: null as unknown,
  points: [] as { memberId: string; name: string; points: number }[],
  history: [] as unknown[],
  historyArgs: [] as unknown[],
  members: null as unknown[] | null,
  mutation: vi.fn(async (_args: unknown): Promise<unknown> => ({ status: "applied" })),
}));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(query);
    if (name === "rewards:list") return state.rewards;
    if (name === "chores:list") return { chores: [], confirmed: [], points: state.points };
    if (name === "chores:pointsHistory") {
      state.historyArgs.push(args);
      return state.history;
    }
    if (name === "members:list") {
      return state.members ?? [
        { _id: "pat", name: "Pat", role: "parent" },
        { _id: "sam", name: "Sam", role: "child" },
        { _id: "robin", name: "Robin", role: "child" },
      ];
    }
    throw new Error(`Unexpected query ${name}`);
  },
  useMutation: () => state.mutation,
}));

import { familyCurrency, Rewards } from "./Rewards";

const parent = { _id: "pat" as Id<"members">, name: "Pat", role: "parent" } as Doc<"members">;
const sam = { _id: "sam" as Id<"members">, name: "Sam", role: "child" } as Doc<"members">;

const show = (viewer: Doc<"members">) =>
  render(
    <MemoryRouter initialEntries={["/chores/rewards"]}>
      <Rewards viewer={viewer} />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.mutation.mockClear();
  state.points = [];
  state.history = [];
  state.historyArgs = [];
  state.members = null;
});

describe("Rewards", () => {
  it("lets a Child buy what their Points cover, as they saw it", async () => {
    state.rewards = {
      rewards: [reward({}), reward({ _id: "r2", title: "Weekly money", points: 50, allowance: { amount: 500, currency: "USD" } })],
      waiting: [],
      recent: [],
    };
    state.points = [{ memberId: "sam", name: "Sam", points: 30 }];
    show(sam);
    expect(screen.getByText(/You have/)).toHaveTextContent("You have 30 Points.");
    const list = screen.getByRole("list", { name: "Rewards" });
    const row = (title: string) => within(list).getByText(title).closest("li")!;
    expect(within(row("Weekly money")).getByText("50 Points · $5.00 Allowance")).toBeInTheDocument();
    expect(within(row("Weekly money")).getByText("20 Points to go.")).toBeInTheDocument();
    expect(within(row("Weekly money")).getByRole("button", { name: "Buy" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(within(row("Movie night")).getByRole("button", { name: "Buy" }));
    expect(state.mutation).toHaveBeenCalledWith({ rewardId: "r1", version: 1 });
    expect(await screen.findByRole("status")).toHaveTextContent("You bought Movie night. A Parent gives it to you.");
  });

  it("shows a Parent no Buy button, and lets them give or refund a waiting Purchase", async () => {
    state.rewards = {
      rewards: [reward({})],
      waiting: [{ _id: "p1", at: 0, memberId: "sam", memberName: "Sam", title: "Movie night", points: 20, status: "waiting" }],
      recent: [],
    };
    show(parent);
    expect(screen.queryByRole("button", { name: "Buy" })).not.toBeInTheDocument();
    const waiting = screen.getByRole("list", { name: "Waiting for a Parent" });
    fireEvent.click(within(waiting).getByRole("button", { name: "Give" }));
    expect(state.mutation).toHaveBeenCalledWith({ purchaseId: "p1" });
    expect(await screen.findByRole("status")).toHaveTextContent("Movie night was given.");
    fireEvent.click(within(waiting).getByRole("button", { name: "Refund" }));
    expect(window.confirm).toHaveBeenCalledWith("Give Sam back 20 Points instead of Movie night?");
    expect(await screen.findByText("20 Points went back to Sam.")).toBeInTheDocument();
  });

  describe("once a row is decided", () => {
    const titles = ["Movie night", "Ice cream", "Zoo"];
    const purchases = titles.map((title) => ({ _id: title, at: 0, memberId: "sam", memberName: "Sam", title, points: 20, status: "waiting" }));
    const rows = (name: string) => within(screen.getByRole("list", { name })).getAllByRole("listitem");
    const press = async (list: string, name: string, at: number) => {
      const button = within(rows(list)[at]).getByRole("button", { name });
      button.focus();
      await act(async () => void fireEvent.click(button));
      return button;
    };
    const takesAway = (of: "waiting" | "rewards", id: string) =>
      state.mutation.mockImplementationOnce(async () => {
        const all = state.rewards as Record<string, { _id: string }[]>;
        state.rewards = { ...all, [of]: all[of].filter(({ _id }) => _id !== id) };
        return { status: "applied" };
      });

    it.each([
      ["Waiting for a Parent", "waiting", "Give", "Ice cream was given."],
      ["Waiting for a Parent", "waiting", "Refund", "20 Points went back to Sam."],
      ["Rewards", "rewards", "Delete", "Ice cream was deleted."],
    ] as const)("says so in its place in “%s” (%s) after “%s”, with the focus there", async (list, of, name, said) => {
      state.rewards = { rewards: titles.map((title) => reward({ _id: title, title })), waiting: purchases, recent: [] };
      show(parent);
      takesAway(of, "Ice cream");
      await press(list, name, 1);
      expect(screen.getByText(said)).toHaveFocus();
      expect(rows(list).map((li) => li.textContent)).toEqual([expect.stringMatching(/^Movie night/), said, expect.stringMatching(/^Zoo/)]);
    });

    it("keeps the focus on Buy, also when no Points are left for another one", async () => {
      state.rewards = { rewards: titles.map((title) => reward({ _id: title, title })), waiting: [], recent: [] };
      state.points = [{ memberId: "sam", name: "Sam", points: 30 }];
      show(sam);
      state.mutation.mockImplementationOnce(async () => {
        state.points = [{ memberId: "sam", name: "Sam", points: 10 }];
        return { status: "applied" };
      });
      const buy = await press("Rewards", "Buy", 1);
      expect(rows("Rewards")[1]).toHaveTextContent("You bought Ice cream. A Parent gives it to you.");
      expect(buy).toHaveFocus();
      expect(buy).toBeEnabled();
      expect(buy).toHaveAttribute("aria-disabled", "true");
      expect(buy).toHaveAccessibleDescription("10 Points to go.");
      vi.mocked(window.confirm).mockClear();
      await act(async () => void fireEvent.click(buy));
      expect([state.mutation.mock.calls.length, vi.mocked(window.confirm).mock.calls.length]).toEqual([1, 0]);
    });

    it.each([
      [parent, "Give", [["Waiting for a Parent", "Refund"], ["Rewards", "Edit"], ["Rewards", "Delete"]]],
      [sam, "Buy", [["Rewards", "Buy"], ["Rewards", "Edit"], ["Rewards", "Delete"]]],
    ] as const)("asks and opens nothing while a press of $name is on its way (%#)", async (viewer, first, others) => {
      const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
      state.rewards = { rewards: titles.map((title) => reward({ _id: title, title })), waiting: purchases, recent: [] };
      state.points = [{ memberId: "sam", name: "Sam", points: 90 }];
      show(viewer);
      state.mutation.mockImplementationOnce(() => new Promise(() => {}));
      await press(first === "Give" ? "Waiting for a Parent" : "Rewards", first, 0);
      ask.mockClear();
      for (const [list, name] of others) await press(list, name, 1);
      expect(ask).not.toHaveBeenCalled();
      expect(screen.queryByRole("form", { name: "Change Ice cream" })).not.toBeInTheDocument();
      expect(state.mutation).toHaveBeenCalledTimes(1);
    });
  });

  it("offers the currency the Family's Allowances use, and keeps it while the form is open", async () => {
    const sek = (amount: number) => ({ amount, currency: "SEK" });
    state.rewards = {
      rewards: [reward({ allowance: sek(500) }), reward({ _id: "r2", title: "Cash", allowance: sek(100) })],
      waiting: [],
      recent: [],
    };
    const page = show(parent);
    const form = screen.getByRole("form", { name: "Add a Reward" });
    expect(within(form).getByLabelText("Currency")).toHaveValue("SEK");
    fireEvent.change(within(form).getByLabelText("Reward"), { target: { value: "Weekly money" } });
    fireEvent.change(within(form).getByLabelText("Allowance (optional)"), { target: { value: "20" } });
    // Another Parent's Rewards change the Family's currency meanwhile.
    state.rewards = { rewards: ["r3", "r4", "r5"].map((id) => reward({ _id: id, allowance: { amount: 1, currency: "EUR" } })), waiting: [], recent: [] };
    page.rerender(
      <MemoryRouter initialEntries={["/chores/rewards"]}>
        <Rewards viewer={parent} />
      </MemoryRouter>,
    );
    expect(within(form).getByLabelText("Currency")).toHaveValue("SEK");
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await within(form).findByRole("status")).toHaveTextContent("Weekly money was saved.");
    expect(state.mutation).toHaveBeenCalledWith({ title: "Weekly money", points: 10, allowance: { amount: 2000, currency: "SEK" } });
    expect(within(form).getByLabelText("Currency")).toHaveValue("SEK");
    fireEvent.change(within(form).getByLabelText("Currency"), { target: { value: "EUR" } });
    expect(within(form).getByLabelText("Currency")).toHaveValue("EUR");
  });

  it("names the currency most Rewards use, else most Purchases, and USD before any Allowance", () => {
    const money = (currency: string) => ({ amount: 1, currency });
    expect(familyCurrency([undefined], [undefined])).toBe("USD");
    expect(familyCurrency([money("EUR"), undefined, money("SEK"), money("SEK")], [])).toBe("SEK");
    // Rewards only, however many old Purchases used another.
    expect(familyCurrency([money("SEK")], [money("USD"), money("USD")])).toBe("SEK");
    expect(familyCurrency([undefined], [money("NOK"), money("USD"), money("NOK")])).toBe("NOK");
    // A tie goes to the first alphabetically, whatever the order.
    expect(familyCurrency([money("USD"), money("SEK")], [])).toBe("SEK");
    expect(familyCurrency([money("SEK"), money("USD")], [])).toBe("SEK");
  });

  it("adds a Reward with an Allowance in cents", async () => {
    state.rewards = { rewards: [], waiting: [], recent: [] };
    show(parent);
    const form = screen.getByRole("form", { name: "Add a Reward" });
    fireEvent.change(within(form).getByLabelText("Reward"), { target: { value: "Weekly money" } });
    fireEvent.change(within(form).getByLabelText("Costs Points"), { target: { value: "50" } });
    fireEvent.change(within(form).getByLabelText("Allowance (optional)"), { target: { value: "2.50" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await within(form).findByRole("status")).toHaveTextContent("Weekly money was saved.");
    expect(state.mutation).toHaveBeenCalledWith({ title: "Weekly money", points: 50, allowance: { amount: 250, currency: "USD" } });
  });

  it("refuses an Allowance that is not a number or not a currency, without saving", () => {
    state.rewards = { rewards: [], waiting: [], recent: [] };
    show(parent);
    const form = screen.getByRole("form", { name: "Add a Reward" });
    fireEvent.change(within(form).getByLabelText("Reward"), { target: { value: "Weekly money" } });
    fireEvent.change(within(form).getByLabelText("Allowance (optional)"), { target: { value: "five" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(within(form).getByRole("alert")).toHaveTextContent("Type the Allowance as a number");
    fireEvent.change(within(form).getByLabelText("Allowance (optional)"), { target: { value: "5" } });
    fireEvent.change(within(form).getByLabelText("Currency"), { target: { value: "ZZZ" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(within(form).getByRole("alert")).toHaveTextContent("That is not a currency");
    fireEvent.change(within(form).getByLabelText("Allowance (optional)"), { target: { value: "2.999" } });
    fireEvent.change(within(form).getByLabelText("Currency"), { target: { value: "usd" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(within(form).getByRole("alert")).toHaveTextContent("An Allowance in USD has at most 2 decimals");
    expect(state.mutation).not.toHaveBeenCalled();
  });

  it("reads an Allowance typed with a comma, and needs no currency without one", async () => {
    state.rewards = { rewards: [], waiting: [], recent: [] };
    show(parent);
    const form = screen.getByRole("form", { name: "Add a Reward" });
    expect(within(form).getByLabelText("Currency")).not.toBeRequired();
    fireEvent.change(within(form).getByLabelText("Reward"), { target: { value: "Weekly money" } });
    fireEvent.change(within(form).getByLabelText("Allowance (optional)"), { target: { value: "20,50" } });
    fireEvent.change(within(form).getByLabelText("Currency"), { target: { value: "SEK" } });
    expect(within(form).getByLabelText("Currency")).toBeRequired();
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await within(form).findByRole("status")).toHaveTextContent("Weekly money was saved.");
    expect(state.mutation).toHaveBeenCalledWith({ title: "Weekly money", points: 10, allowance: { amount: 2050, currency: "SEK" } });
  });

  it("says so when a save changed nothing", async () => {
    state.rewards = { rewards: [reward({})], waiting: [], recent: [] };
    state.mutation.mockResolvedValueOnce({ status: "unchanged" });
    show(parent);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(within(screen.getByRole("form", { name: "Change Movie night" })).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Nothing changed.")).toBeInTheDocument();
    expect(state.mutation).toHaveBeenCalledWith({ title: "Movie night", points: 20, allowance: undefined, rewardId: "r1", version: 1 });
  });

  it("saves with the version the form opened with, so a change made meanwhile is not overwritten", async () => {
    state.rewards = { rewards: [reward({})], waiting: [], recent: [] };
    const { rerender } = show(parent);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    // Another Parent changes the cost while the form is open.
    state.rewards = { rewards: [reward({ points: 30, version: 2 })], waiting: [], recent: [] };
    rerender(
      <MemoryRouter initialEntries={["/chores/rewards"]}>
        <Rewards viewer={parent} />
      </MemoryRouter>,
    );
    const form = screen.getByRole("form", { name: "Change Movie night" });
    fireEvent.change(within(form).getByLabelText("Reward"), { target: { value: "Movie evening" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(state.mutation).toHaveBeenCalledTimes(1));
    expect(state.mutation).toHaveBeenCalledWith(expect.objectContaining({ title: "Movie evening", rewardId: "r1", version: 1 }));
  });

  it("says when someone else changed the Reward, and saves again once the current version is loaded", async () => {
    state.rewards = { rewards: [reward({ allowance: { amount: 500, currency: "USD" } })], waiting: [], recent: [] };
    const { rerender } = show(parent);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const form = () => screen.getByRole("form", { name: "Change Movie night" });
    fireEvent.change(within(form()).getByLabelText("Reward"), { target: { value: "Movie evening" } });
    state.rewards = { rewards: [reward({ points: 30, version: 2, allowance: { amount: 750, currency: "SEK" } })], waiting: [], recent: [] };
    rerender(
      <MemoryRouter initialEntries={["/chores/rewards"]}>
        <Rewards viewer={parent} />
      </MemoryRouter>,
    );
    expect(within(form()).getByRole("alert")).toHaveTextContent("This Reward was changed while you were editing it.");
    expect(within(form()).getByRole("group", { name: "The Reward as it is now" })).toHaveTextContent("30 Points · SEK 7.50 Allowance");
    expect(within(form()).getByLabelText("Reward")).toHaveValue("Movie evening");

    fireEvent.click(within(form()).getByRole("button", { name: "Load the current version" }));
    expect(within(form()).getByLabelText("Reward")).toHaveValue("Movie night");
    expect(within(form()).getByLabelText("Costs Points")).toHaveValue(30);
    fireEvent.change(within(form()).getByLabelText("Reward"), { target: { value: "Movie evening" } });
    fireEvent.click(within(form()).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Movie evening was saved.")).toBeInTheDocument();
    expect(state.mutation).toHaveBeenCalledWith({ title: "Movie evening", points: 30, allowance: { amount: 750, currency: "SEK" }, rewardId: "r1", version: 2 });
  });

  it("says so when the Reward is deleted while its form is open, in place of an older error", async () => {
    state.rewards = { rewards: [reward({}), reward({ _id: "r2", title: "Ice cream" })], waiting: [], recent: [] };
    const { rerender } = show(parent);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    state.mutation.mockRejectedValueOnce(new ConvexError("The Reward Ice cream changed since; look at it again"));
    fireEvent.click(within(screen.getByText("Ice cream").closest("li")!).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Ice cream changed since");
    fireEvent.click(within(screen.getByText("Movie night").closest("li")!).getByRole("button", { name: "Edit" }));
    state.rewards = { rewards: [reward({ _id: "r2", title: "Ice cream" })], waiting: [], recent: [] };
    rerender(
      <MemoryRouter initialEntries={["/chores/rewards"]}>
        <Rewards viewer={parent} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("status")).toHaveTextContent("The Reward Movie night left the list while you were editing it. Your changes are not saved.");
    expect(screen.queryByText(/changed since/)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveFocus();
  });

  it("shows a Child their own Points history and a Parent the Child they pick", () => {
    state.rewards = { rewards: [], waiting: [], recent: [] };
    state.history = [{ _id: "e1", at: 0, amount: -20, balanceAfter: 10, note: "Bought Movie night" }];
    show(sam);
    expect(state.historyArgs.at(-1)).toEqual({ memberId: "sam" });
    const history = screen.getByRole("list", { name: "Points history" });
    expect(within(history).getByText("Bought Movie night")).toBeInTheDocument();
    expect(within(history).getByText("-20")).toBeInTheDocument();
    cleanup();

    show(parent);
    expect(state.historyArgs.at(-1)).toEqual({ memberId: "sam" });
    fireEvent.change(screen.getByLabelText("Child"), { target: { value: "robin" } });
    expect(state.historyArgs.at(-1)).toEqual({ memberId: "robin" });
  });

  it("shows a Parent the history of a first Child added while the page is open", () => {
    state.rewards = { rewards: [], waiting: [], recent: [] };
    state.members = [{ _id: "pat", name: "Pat", role: "parent" }];
    const { rerender } = show(parent);
    expect(screen.queryByLabelText("Child")).not.toBeInTheDocument();
    state.members = [...state.members, { _id: "sam", name: "Sam", role: "child" }];
    rerender(
      <MemoryRouter initialEntries={["/chores/rewards"]}>
        <Rewards viewer={parent} />
      </MemoryRouter>,
    );
    expect(state.historyArgs.at(-1)).toEqual({ memberId: "sam" });
  });

  it("keeps the Chores tab's sub-nav on Rewards", () => {
    state.rewards = { rewards: [], waiting: [], recent: [] };
    show(sam);
    const nav = screen.getByRole("navigation", { name: "Chores and Rewards" });
    expect(within(nav).getByRole("link", { name: "Rewards" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Chores" })).not.toHaveAttribute("aria-current");
  });
});
