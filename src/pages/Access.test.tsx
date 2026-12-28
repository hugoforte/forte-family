import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { AREAS } from "../../convex/lib/accessRules";

const all = (level: string) => Object.fromEntries(AREAS.map((a) => [a, level]));
const row = (label: string, subject: object, editable = true, extra: object = {}) => ({
  subject,
  label,
  editable,
  levels: all("off"),
  ...extra,
});

const state = vi.hoisted(() => ({ rows: [] as unknown[], set: vi.fn(async () => null) }));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
    if (getFunctionName(query) === "access:forFamily") return state.rows;
    throw new Error(`Unexpected query ${getFunctionName(query)}`);
  },
  useMutation: () => state.set,
}));

import { Access } from "./Access";

const parent = { _id: "p" as Id<"members">, role: "parent" } as Doc<"members">;
const sam = { kind: "agent", memberId: "sam" };

afterEach(() => {
  cleanup();
  state.set.mockClear();
});

describe("Access", () => {
  it("keeps the chosen subject when the list changes under it", () => {
    state.rows = [row("Pat", { kind: "member", memberId: "pat" }, false), row("Sam's Agent", sam), row("The Family Agent", { kind: "familyAgent" })];
    const { rerender } = render(<Access viewer={parent} />);
    fireEvent.change(screen.getByLabelText("Whose Access"), { target: { value: "agent:sam" } });

    // Another Parent adds a Member, who sorts before Sam's Agent.
    state.rows = [
      row("Pat", { kind: "member", memberId: "pat" }, false),
      row("Alex", { kind: "member", memberId: "alex" }),
      row("Sam's Agent", sam),
      row("The Family Agent", { kind: "familyAgent" }),
    ];
    rerender(<Access viewer={parent} />);
    fireEvent.change(screen.getByLabelText("Health"), { target: { value: "see" } });
    expect(state.set).toHaveBeenCalledWith({ subject: sam, area: "health", level: "see" });
  });

  it("says what an Agent acts as when its Member has less", () => {
    state.rows = [row("Sam's Agent", sam, true, { levels: all("act"), actsAs: { ...all("act"), health: "see" } })];
    render(<Access viewer={parent} />);
    expect(screen.getByText("acts as See")).toBeInTheDocument();
    expect(screen.getAllByText(/acts as/)).toHaveLength(1);
  });

  it("asks a Parent again for a level from before an Agent had tools in the Area", () => {
    state.rows = [row("Sam's Agent", sam, true, { levels: { ...all("off"), food: "act" }, actsAs: all("off"), asksAgain: ["food"] })];
    const { rerender } = render(<Access viewer={parent} />);
    expect(screen.getByText("Chosen before Agents had tools for Food, so it counts as Off.")).toBeInTheDocument();
    expect(screen.queryByText(/acts as/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Let it have Act in Food" }));
    expect(state.set).toHaveBeenCalledExactlyOnceWith({ subject: sam, area: "food", level: "act" });

    state.rows = [row("Sam's Agent", sam, true, { levels: { ...all("off"), food: "act" }, actsAs: { ...all("off"), food: "act" }, asksAgain: [] })];
    rerender(<Access viewer={parent} />);
    expect(screen.queryByText(/Chosen before/)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
