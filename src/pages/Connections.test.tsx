import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gym = { id: "fake", name: "Fake Gym", fields: [
  { name: "email", label: "Email", secret: false },
  { name: "password", label: "Password", secret: true },
] };

const state = vi.hoisted(() => ({
  available: [] as unknown[],
  mine: [] as unknown[],
  calls: [] as [string, unknown][],
  failure: null as Error | null,
}));

vi.mock("convex/react", () => {
  const call = (fn: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
    state.calls.push([getFunctionName(fn), args]);
    if (state.failure) throw state.failure;
    return null;
  };
  return {
    useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
      const name = getFunctionName(query);
      if (name === "connections:available") return state.available;
      if (name === "connections:mine") return state.mine;
      throw new Error(`Unexpected query ${name}`);
    },
    useMutation: call,
    useAction: call,
  };
});

import { Connections } from "./Connections";

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.available = [];
  state.mine = [];
  state.calls = [];
  state.failure = null;
});

describe("Connections", () => {
  it("says when no Connector is turned on", () => {
    render(<Connections />, { wrapper: MemoryRouter });
    expect(screen.getByText("No Connectors are turned on for this Family.")).toBeInTheDocument();
    expect(screen.getByText(/None yet/)).toBeInTheDocument();
  });

  it("connects with the Connector's own fields, the secret ones hidden", async () => {
    state.available = [gym];
    render(<Connections />, { wrapper: MemoryRouter });
    const form = screen.getByRole("form", { name: "Connect Fake Gym" });
    expect(within(form).getByLabelText("Password")).toHaveAttribute("type", "password");
    fireEvent.change(within(form).getByLabelText("Email"), { target: { value: "sam@gym.example" } });
    fireEvent.change(within(form).getByLabelText("Password"), { target: { value: "right" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect Fake Gym" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Fake Gym is connected.");
    expect(state.calls).toEqual([["connections:connect", { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } }]]);
  });

  it("shows what the service refused", async () => {
    state.available = [gym];
    state.failure = new ConvexError("Fake Gym did not accept that email and password");
    render(<Connections />, { wrapper: MemoryRouter });
    const form = screen.getByRole("form", { name: "Connect Fake Gym" });
    fireEvent.change(within(form).getByLabelText("Email"), { target: { value: "a" } });
    fireEvent.change(within(form).getByLabelText("Password"), { target: { value: "b" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect Fake Gym" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Fake Gym did not accept that email and password");
  });

  it("shows a Connection's state and error, and disconnects it once confirmed", async () => {
    state.available = [gym];
    state.mine = [{ _id: "c1", connectorId: "fake", name: "Fake Gym", account: "sam@gym.example", lastPolledAt: Date.now(), error: "1 Workout not brought in: Session 1: There is no Exercise lib:Nope" }];
    render(<Connections />, { wrapper: MemoryRouter });
    expect(screen.queryByRole("form", { name: "Connect Fake Gym" })).not.toBeInTheDocument();
    const item = within(screen.getByRole("list", { name: "Your Connections" })).getByRole("listitem");
    expect(item).toHaveTextContent("Fake Gym (sam@gym.example)");
    expect(item).toHaveTextContent("Last brought in");
    expect(item).toHaveTextContent("1 Workout not brought in");
    fireEvent.click(within(item).getByRole("button", { name: "Disconnect" }));
    expect(window.confirm).toHaveBeenCalledWith("Disconnect Fake Gym? The Workouts it brought in stay.");
    expect(await screen.findByRole("status")).toHaveTextContent("Fake Gym was disconnected.");
    expect(state.calls).toEqual([["connections:disconnect", { connectionId: "c1" }]]);
  });
});
