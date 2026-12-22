import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

const state = vi.hoisted(() => ({
  entries: [] as unknown[],
  putBack: vi.fn(async (_args: unknown): Promise<unknown> => null),
}));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    if (name === "activity:recent") return state.entries;
    throw new Error(`Unexpected query ${name}`);
  },
  useMutation: () => state.putBack,
}));

import { Activity } from "./Activity";

const parent = { _id: "pat" as Id<"members">, name: "Pat", role: "parent" } as Doc<"members">;
const at = Date.parse("2026-12-20T12:00:00Z");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.putBack.mockReset();
});

describe("Activity", () => {
  it("offers a Parent to put back an Agent's edit, and says why when it cannot", async () => {
    state.entries = [
      { _id: "a2", at, action: "workout.changed", actorName: "Sam", subjectName: "Sam", proposer: "agent", summary: "Legs (Sam, Dec 20, 1 Exercise, 0 Sets)", canPutBack: true },
      { _id: "a1", at, action: "workout.changed", actorName: "Sam", subjectName: "Sam", proposer: "member", summary: "Leg day (Sam, Dec 20, 1 Exercise, 2 Sets)" },
    ];
    render(<Activity viewer={parent} />);
    const list = screen.getByRole("list", { name: "Activity" });
    const [agentEdit, ownEdit] = within(list).getAllByRole("listitem");
    expect(within(ownEdit).queryByRole("button", { name: "Put back" })).not.toBeInTheDocument();
    // Asked first, since putting back keeps nothing to undo it with.
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    fireEvent.click(within(agentEdit).getByRole("button", { name: "Put back" }));
    expect(confirm).toHaveBeenCalledWith("Put it back as it was before the Agent's first edit? The latest: Sam's Agent changed the Workout Legs (Sam, Dec 20, 1 Exercise, 0 Sets)");
    expect(state.putBack).not.toHaveBeenCalled();
    fireEvent.click(within(agentEdit).getByRole("button", { name: "Put back" }));
    await vi.waitFor(() => expect(state.putBack).toHaveBeenCalledWith({ activityId: "a2" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Put back as it was before the Agent's first edit.");

    state.putBack.mockRejectedValueOnce(new ConvexError("That change can no longer be put back"));
    const button = within(agentEdit).getByRole("button", { name: "Put back" });
    await vi.waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("That change can no longer be put back");
  });
});
