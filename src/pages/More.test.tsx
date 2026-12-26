import { cleanup, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

// What health:people answers: nobody for a Member whose Access to it is Off. And
// calendar:isShown.
const state = vi.hoisted(() => ({ people: undefined as unknown[] | Error | undefined, hasCalendar: undefined as boolean | Error | undefined }));
vi.mock("convex/react", async () => {
  const { queriesFrom } = await import("../test/queriesFrom");
  return {
    useQueries: queriesFrom((query) => {
      const answer = getFunctionName(query) === "calendar:isShown" ? state.hasCalendar : state.people;
      if (answer instanceof Error) throw answer;
      return answer;
    }),
  };
});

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
  state.hasCalendar = undefined;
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

  it("lists the Calendar after Health, and alone while Health is Off", () => {
    state.hasCalendar = true;
    state.people = [{ _id: "theo", name: "Theo Marlowe", isMe: true }];
    show(theo);
    expect(linksIn("Areas")).toEqual(["/health", "/calendar"]);
    expect(screen.getByRole("link", { name: "Calendar The week and its Events" })).toBeInTheDocument();
    cleanup();
    state.people = [];
    show(theo);
    expect(linksIn("Areas")).toEqual(["/calendar"]);
  });

  it.each([
    ["while none is connected", false],
    ["while that is not known yet", undefined],
    ["where the backend does not know it", new Error("Could not find public function for 'calendar:isShown'")],
    ["where the backend refuses", new ConvexError("Not available to Agents")],
  ])("says nothing of the Calendar %s, and keeps Health", (_, hasCalendar) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.hasCalendar = hasCalendar;
    state.people = [{ _id: "dana", name: "Dana Marlowe", isMe: true }];
    show(dana);
    expect(screen.queryByText(/Calendar/)).toBeNull();
    expect(linksIn("Areas")).toEqual(["/health"]);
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
