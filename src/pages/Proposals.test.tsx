import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

const entry = (id: string, status: string, extra: object = {}) => ({
  _id: id,
  at: 0,
  area: "health",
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
  decide: vi.fn(async () => null),
}));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(query);
    if (args === "skip") return undefined;
    state.asked.push(name);
    if (name === "proposals:pending") return { entries: state.pending, more: state.more };
    if (name === "proposals:mine") return state.mine;
    throw new Error(`Unexpected query ${name}`);
  },
  useMutation: () => state.decide,
}));

import { Proposals } from "./Proposals";

const parent = { _id: "p" as Id<"members">, role: "parent" } as Doc<"members">;
const child = { _id: "c" as Id<"members">, role: "child" } as Doc<"members">;

afterEach(() => {
  cleanup();
  state.decide.mockClear();
  state.asked = [];
});

describe("Proposals", () => {
  it("lets a Parent approve or decline what is waiting, one at a time", async () => {
    state.pending = [entry("a", "pending"), entry("b", "pending")];
    state.mine = [];
    render(<Proposals viewer={parent} />);
    const waiting = within(screen.getByRole("list", { name: "Waiting for a Parent" }));
    const decline = waiting.getAllByRole("button", { name: "Decline" })[1] as HTMLButtonElement;
    fireEvent.click(waiting.getAllByRole("button", { name: "Approve" })[0]);
    expect(state.decide).toHaveBeenCalledWith({ proposalId: "a", approve: true });
    expect(decline.disabled).toBe(true);
    await waitFor(() => expect(decline.disabled).toBe(false));
    fireEvent.click(decline);
    expect(state.decide).toHaveBeenCalledWith({ proposalId: "b", approve: false });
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
});
