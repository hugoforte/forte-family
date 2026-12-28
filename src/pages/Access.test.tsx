import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { AREAS } from "../../convex/lib/accessRules";
import { toAccessOf } from "../lib/agentLink";

const all = (level: string) => Object.fromEntries(AREAS.map((a) => [a, level]));
const row = (label: string, subject: object, editable = true, extra: object = {}) => ({
  subject,
  label,
  editable,
  levels: all("off"),
  ...extra,
});

const state = vi.hoisted(() => ({ rows: [] as unknown[], limitsMet: [] as unknown[] | undefined, set: vi.fn(async () => null) }));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    if (getFunctionName(query) === "access:forFamily") return state.rows;
    if (getFunctionName(query) === "access:limitsMet") return state.limitsMet;
    throw new Error(`Unexpected query ${getFunctionName(query)}`);
  },
  useMutation: () => state.set,
}));

import { Access as Page } from "./Access";

const Access = ({ viewer, from = null }: { viewer: Doc<"members">; from?: unknown }) => (
  <MemoryRouter initialEntries={[{ pathname: "/access", state: from }]}>
    <Page viewer={viewer} />
  </MemoryRouter>
);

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

  it("leads to the page of the Parent's own Agent, and shows that Agent to whoever comes from there", () => {
    state.rows = [row("Pat", { kind: "member", memberId: "pat" }, false), row("Pat's Agent", { kind: "agent", memberId: "pat" }), row("Sam's Agent", sam)];
    render(<Access viewer={parent} />);
    expect(screen.getByRole("link", { name: "Your Agent: what it can do, and how to connect it" })).toHaveAttribute("href", "/agent");
    expect(screen.getByLabelText("Whose Access")).toHaveValue("member:pat");
    cleanup();
    render(<Access viewer={parent} from={toAccessOf("pat").state} />);
    expect(screen.getByLabelText("Whose Access")).toHaveValue("agent:pat");
    fireEvent.change(screen.getByLabelText("Whose Access"), { target: { value: "agent:sam" } });
    expect(screen.getByLabelText("Whose Access")).toHaveValue("agent:sam");
  });

  it("says what an Agent acts as when its Member has less", () => {
    state.rows = [row("Sam's Agent", sam, true, { levels: all("act"), actsAs: { ...all("act"), health: "see" } })];
    render(<Access viewer={parent} />);
    expect(screen.getByText("acts as See")).toBeInTheDocument();
    expect(screen.getAllByText(/acts as/)).toHaveLength(1);
  });

  it("says whose Agent met a limit today and when it works again, whoever is chosen", () => {
    const today = Math.floor(Date.now() / 86_400_000);
    state.rows = [row("Sam", { kind: "member", memberId: "sam" }), row("Sam's Agent", sam), row("Pat's Agent", { kind: "agent", memberId: "pat" }), row("The Family Agent", { kind: "familyAgent" })];
    const { rerender } = render(<Access viewer={parent} />);
    const says = (limitsMet: typeof state.limitsMet) => {
      state.limitsMet = limitsMet;
      rerender(<Access viewer={{ ...parent }} />);
      return screen.queryByRole("status")?.textContent;
    };
    const midnight = new Date((today + 1) * 86_400_000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    expect(says([{ memberId: "sam", day: today, from: 0 }, { memberId: "pat", day: today - 1, from: 0 }])).toBe(`Sam's Agent met the daily limit, and can do something again at ${midnight}. The app works on for everybody.`);
    expect(says([{ memberId: "pat", day: today, from: 0 }, { memberId: "sam", day: today, from: 0 }])).toMatch(/^Sam's Agent and Pat's Agent met/);
    for (const none of [[{ memberId: "sam", day: today - 1, from: 0 }], [], undefined]) expect(says(none)).toBeUndefined();
    state.limitsMet = [];
  });

  it("says so while the page is open, from the moment on that a call broke off until midnight UTC", () => {
    const midnight = Date.UTC(2027, 0, 5);
    vi.useFakeTimers({ now: midnight - 10 * 60_000 });
    try {
      state.rows = [row("Sam's Agent", sam)];
      state.limitsMet = [{ memberId: "sam", day: midnight / 86_400_000 - 1, from: midnight - 7.5 * 60_000 }];
      render(<Access viewer={parent} />);
      const isThereAfter = (minutes: number) => {
        act(() => void vi.advanceTimersByTime(minutes * 60_000));
        return screen.queryByRole("status") !== null;
      };
      expect([0, 2, 1, 6, 1].map(isThereAfter)).toEqual([false, false, true, true, false]);
    } finally {
      vi.useRealTimers();
      state.limitsMet = [];
    }
  });

  it("says that an Agent reads nothing in Meetings, and who reads what it puts there", () => {
    state.rows = [row("Sam's Agent", sam)];
    render(<Access viewer={parent} />);
    expect(document.body.textContent).toContain("In Meetings an Agent reads nothing, whatever you set here: a Member's Agent at Act puts something on the agenda for everyone to read, and at Suggest it asks a Parent first. The agenda says that an Agent did it and not whose, also to you, but where few of you have an Agent the others can tell. The Family Agent does nothing there yet.");
  });

  it("says that no Agent does anything in Notes yet", () => {
    state.rows = [row("Sam's Agent", sam)];
    render(<Access viewer={parent} />);
    expect(document.body.textContent).toContain("In Notes no Agent reads or changes anything yet, whatever you set here.");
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
