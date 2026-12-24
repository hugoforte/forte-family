import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";

const gym = { id: "fake", name: "Fake Gym", fields: [
  { name: "email", label: "Email", secret: false },
  { name: "password", label: "Password", secret: true },
] };

const child = { _id: "sam", name: "Sam", role: "child" } as Doc<"members">;
const parent = { _id: "pat", name: "Pat", role: "parent" } as Doc<"members">;
const shown = { _id: "c1", connectorId: "fake", name: "Fake Gym", account: "sam@gym.example", paused: false };

const state = vi.hoisted(() => ({
  available: [] as unknown[],
  mine: [] as unknown[],
  children: [] as unknown[],
  queried: [] as [string, unknown][],
  calls: [] as [string, unknown][],
  result: null as unknown,
  failure: null as Error | null,
}));

vi.mock("convex/react", () => {
  const call = (fn: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
    state.calls.push([getFunctionName(fn), args]);
    if (state.failure) throw state.failure;
    return state.result;
  };
  return {
    useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) => {
      const name = getFunctionName(query);
      state.queried.push([name, args]);
      if (name === "connections:available") return state.available;
      if (name === "connections:mine") return state.mine;
      if (name === "connections:children") return args === "skip" ? undefined : state.children;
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
  state.children = [];
  state.queried = [];
  state.calls = [];
  state.result = null;
  state.failure = null;
});

describe("Connections", () => {
  it("says when no Connector is turned on", () => {
    render(<Connections viewer={child} />, { wrapper: MemoryRouter });
    expect(screen.getByText("No Connectors are turned on for this Family.")).toBeInTheDocument();
    expect(screen.getByText(/None yet/)).toBeInTheDocument();
  });

  it("connects with the Connector's own fields, the secret ones hidden", async () => {
    state.available = [gym];
    render(<Connections viewer={child} />, { wrapper: MemoryRouter });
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
    render(<Connections viewer={child} />, { wrapper: MemoryRouter });
    const form = screen.getByRole("form", { name: "Connect Fake Gym" });
    fireEvent.change(within(form).getByLabelText("Email"), { target: { value: "a" } });
    fireEvent.change(within(form).getByLabelText("Password"), { target: { value: "b" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect Fake Gym" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Fake Gym did not accept that email and password");
  });

  it("shows a Connection's state and error, and disconnects it once confirmed", async () => {
    state.available = [gym];
    state.mine = [{ ...shown, lastPolledAt: Date.now(), error: "The Connector failed; it will try again later", refused: [] }];
    render(<Connections viewer={child} />, { wrapper: MemoryRouter });
    expect(screen.queryByRole("form", { name: "Connect Fake Gym" })).not.toBeInTheDocument();
    const item = within(screen.getByRole("list", { name: "Your Connections" })).getByRole("listitem");
    expect(item).toHaveTextContent("Fake Gym (sam@gym.example)");
    expect(item).toHaveTextContent("Last brought in");
    expect(item).toHaveTextContent("The Connector failed; it will try again later");
    fireEvent.click(within(item).getByRole("button", { name: "Disconnect" }));
    expect(window.confirm).toHaveBeenCalledWith("Disconnect Fake Gym? The Workouts it brought in stay.");
    expect(await screen.findByRole("status")).toHaveTextContent("Fake Gym was disconnected.");
    expect(state.calls).toEqual([["connections:disconnect", { connectionId: "c1" }]]);
    // A Child is not asked for the Children's Connections.
    expect(state.queried).toContainEqual(["connections:children", "skip"]);
  });

  it("lets the Member resume a paused Connection", async () => {
    state.mine = [{ ...shown, paused: true, refused: [] }];
    render(<Connections viewer={child} />, { wrapper: MemoryRouter });
    const item = within(screen.getByRole("list", { name: "Your Connections" })).getByRole("listitem");
    expect(item).toHaveTextContent("Paused: nothing comes in until you resume it.");
    expect(item).toHaveTextContent("Nothing brought in yet");
    fireEvent.click(within(item).getByRole("button", { name: "Resume" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Fake Gym is resumed.");
    expect(state.calls).toEqual([["connections:resume", { connectionId: "c1" }]]);
  });

  it("lists the Workouts not brought in, to try again or dismiss", async () => {
    state.mine = [
      {
        ...shown,
        refused: [
          { _id: "r1", title: "Session 2", reason: "A Workout cannot be more than a day in the future", canRetry: true },
          { _id: "r2", title: "Session big", reason: "it is too large to keep", canRetry: false },
        ],
      },
    ];
    render(<Connections viewer={child} />, { wrapper: MemoryRouter });
    const refused = within(screen.getByRole("list", { name: "Not brought in from Fake Gym" })).getAllByRole("listitem");
    expect(refused[0]).toHaveTextContent("Session 2: A Workout cannot be more than a day in the future");
    expect(within(refused[1]).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();

    state.result = { status: "refused", reason: "A Workout cannot be more than a day in the future" };
    fireEvent.click(within(refused[0]).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Session 2 was not brought in: A Workout cannot be more than a day in the future");
    state.result = { status: "added" };
    fireEvent.click(within(refused[0]).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Session 2 was brought in.");
    state.result = null;
    fireEvent.click(within(refused[1]).getByRole("button", { name: "Dismiss" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Session big was dismissed.");
    expect(state.calls).toEqual([
      ["connections:retryRefused", { refusedId: "r1" }],
      ["connections:retryRefused", { refusedId: "r1" }],
      ["connections:dismissRefused", { refusedId: "r2" }],
    ]);
  });

  it("says when more Workouts wait than it lists", () => {
    const refused = [{ _id: "r1", title: "Session 2", reason: "That is not when the Workout was", canRetry: true }];
    state.mine = [{ ...shown, refused, moreRefused: false }];
    const { rerender } = render(<Connections viewer={child} />, { wrapper: MemoryRouter });
    expect(screen.queryByText(/More Workouts/)).not.toBeInTheDocument();
    state.mine = [{ ...shown, refused, moreRefused: true }];
    rerender(<Connections viewer={child} />);
    expect(screen.getByText("More Workouts were not brought in. They show here as you bring in or dismiss these.")).toBeInTheDocument();
  });

  it("tells a Parent which Workouts of a Child's were not brought in", () => {
    const notBroughtIn = { title: "Session 2", reason: "That is not when the Workout was", more: true };
    state.children = [{ ...shown, memberId: "sam", memberName: "Sam", notBroughtIn }];
    const { rerender } = render(<Connections viewer={parent} />, { wrapper: MemoryRouter });
    const item = () => within(screen.getByRole("list", { name: "Children's Connections" })).getByRole("listitem");
    expect(item()).toHaveTextContent("Some Workouts were not brought in. The first is Session 2: That is not when the Workout was. Sam finds them on their own Connections page.");
    state.children = [{ ...shown, memberId: "sam", memberName: "Sam", notBroughtIn: { ...notBroughtIn, more: false } }];
    rerender(<Connections viewer={parent} />);
    expect(item()).toHaveTextContent("Session 2 was not brought in: That is not when the Workout was. Sam finds it on their own Connections page.");
  });

  it("shows a Parent each Child's Connections, to disconnect", async () => {
    state.children = [{ ...shown, paused: true, memberId: "sam", memberName: "Sam" }];
    render(<Connections viewer={parent} />, { wrapper: MemoryRouter });
    const item = within(screen.getByRole("list", { name: "Children's Connections" })).getByRole("listitem");
    expect(item).toHaveTextContent("Sam: Fake Gym (sam@gym.example)");
    expect(item).toHaveTextContent("Paused until Sam resumes it.");
    expect(within(item).queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
    fireEvent.click(within(item).getByRole("button", { name: "Disconnect" }));
    expect(window.confirm).toHaveBeenCalledWith("Disconnect Sam's Fake Gym? The Workouts it brought in stay.");
    expect(await screen.findByRole("status")).toHaveTextContent("Sam's Fake Gym was disconnected.");
    expect(state.calls).toEqual([["connections:disconnect", { connectionId: "c1" }]]);
  });
});
