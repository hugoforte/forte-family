import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

// What health:people answers: nobody for a Member whose Access to it is Off.
const state = vi.hoisted(() => ({ people: undefined as unknown[] | Error | undefined }));
vi.mock("convex/react", () => ({
  useQuery: () => {
    if (state.people instanceof Error) throw state.people;
    return state.people;
  },
}));

import { More } from "./More";

const dana = { _id: "dana" as Id<"members">, name: "Dana Marlowe", role: "parent" } as Doc<"members">;
const theo = { _id: "theo" as Id<"members">, name: "Theo Marlowe", role: "child" } as Doc<"members">;

const show = (viewer: Doc<"members">) =>
  render(
    <MemoryRouter>
      <More viewer={viewer} />
    </MemoryRouter>,
  );

const linksIn = (list: string) =>
  within(screen.getByRole("list", { name: list }))
    .getAllByRole("link")
    .map((a) => a.getAttribute("href"));

afterEach(() => {
  cleanup();
  state.people = undefined;
});

describe("More", () => {
  it("lists for a Parent every page that has no tab", () => {
    show(dana);
    expect(linksIn("Family")).toEqual(["/family", "/access", "/activity"]);
    expect(linksIn("Setup")).toEqual(["/theme", "/notifications", "/training/connections"]);
  });

  it("leaves out for a Child the pages only a Parent sees", () => {
    show(theo);
    expect(linksIn("Family")).toEqual(["/family"]);
    expect(linksIn("Setup")).toEqual(["/theme", "/notifications", "/training/connections"]);
  });

  it("lists Health first, in words that say nothing of anyone's", () => {
    state.people = [{ _id: "theo", name: "Theo Marlowe", isMe: true }];
    show(theo);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Areas", "Family", "Setup"]);
    expect(linksIn("Areas")).toEqual(["/health"]);
    expect(screen.getByRole("link", { name: "Health Weight, sleep and more" })).toBeInTheDocument();
  });

  it.each([
    ["is Off for the Member", []],
    ["is not known yet", undefined],
    ["could not be asked", new Error("Server Error")],
  ])("leaves Health and its heading out while it %s", (_, people) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.people = people;
    show(theo);
    expect(screen.queryByText(/Health|Areas/)).toBeNull();
    expect(linksIn("Family")).toEqual(["/family"]);
    logged.mockRestore();
  });

  it.each([
    ["rooms", "Rooms"],
    [undefined, "The Family's"],
    ["treehouse", "The Family's"],
  ])("says which theme the Member picked: %s", (theme, about) => {
    show({ ...theo, theme });
    expect(screen.getByRole("link", { name: `Theme ${about}` })).toBeInTheDocument();
  });
});
