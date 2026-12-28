import { cleanup, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

// What health:people answers: nobody for a Member whose Access to it is Off. And
// calendar:isShown, tasks:isShown, shopping:isShown, meetings:isShown and notes:isShown.
const state = vi.hoisted(() => ({
  hasFood: undefined as boolean | Error | undefined,
  hasMeetings: undefined as boolean | Error | undefined,
  hasNotes: undefined as boolean | Error | undefined,
  people: undefined as unknown[] | Error | undefined,
  hasCalendar: undefined as boolean | Error | undefined,
  hasTasks: undefined as boolean | Error | undefined,
}));
vi.mock("convex/react", async () => {
  const { queriesFrom } = await import("../test/queriesFrom");
  return {
    useQueries: queriesFrom((query) => {
      const name = getFunctionName(query);
      const answer = { "calendar:isShown": state.hasCalendar, "tasks:isShown": state.hasTasks, "shopping:isShown": state.hasFood, "meetings:isShown": state.hasMeetings, "notes:isShown": state.hasNotes, "health:people": state.people }[name];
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
  state.hasTasks = undefined;
  state.hasFood = undefined;
  state.hasMeetings = undefined;
  state.hasNotes = undefined;
});

describe("More", () => {
  it("lists for a Parent every page that has no tab", () => {
    show(dana);
    expect(linksIn("Family")).toEqual(["/family", "/access", "/activity"]);
    expect(linksIn("Setup")).toEqual(["/theme", "/notifications", "/training/connections", "/agent"]);
  });

  it("leaves out for a Child the pages only a Parent sees", () => {
    show(theo);
    expect(linksIn("Family")).toEqual(["/family"]);
    expect(linksIn("Setup")).toEqual(["/theme", "/notifications", "/training/connections", "/agent"]);
    // Nothing here makes a Child want an AI assistant.
    expect(screen.getByRole("link", { name: "Your Agent What it may do here" })).toBeInTheDocument();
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

  it("lists Tasks after the Calendar, with no word of what is in them", () => {
    state.hasCalendar = true;
    state.hasTasks = true;
    show(theo);
    expect(linksIn("Areas")).toEqual(["/calendar", "/tasks"]);
    expect(screen.getByRole("link", { name: "Tasks What to do, and by when" })).toBeInTheDocument();
  });

  it.each([
    ["while they are Off for the Member", false],
    ["while that is not known yet", undefined],
    ["where the backend does not know them", new Error("Could not find public function for 'tasks:isShown'")],
  ])("says nothing of Tasks %s, and keeps the Calendar", (_, hasTasks) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.hasCalendar = true;
    state.hasTasks = hasTasks;
    show(theo);
    expect(screen.queryByText(/Tasks/)).toBeNull();
    expect(linksIn("Areas")).toEqual(["/calendar"]);
    logged.mockRestore();
  });

  it("lists Food last of the Areas, by its pages", () => {
    state.hasTasks = true;
    state.hasFood = true;
    show(theo);
    expect(linksIn("Areas")).toEqual(["/tasks", "/food"]);
    expect(screen.getByRole("link", { name: "Food The Shopping List, the Meal Plan and Recipes" })).toBeInTheDocument();
  });

  it.each([
    ["while it is Off for the Member", false],
    ["while that is not known yet", undefined],
    ["where the backend does not know it", new Error("Could not find public function for 'shopping:isShown'")],
  ])("says nothing of Food %s, and keeps Tasks", (_, hasFood) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.hasTasks = true;
    state.hasFood = hasFood;
    show(theo);
    expect(screen.queryByText(/Food/)).toBeNull();
    expect(linksIn("Areas")).toEqual(["/tasks"]);
    logged.mockRestore();
  });

  it("lists Meetings after Food, with the same words for everyone", () => {
    state.hasFood = true;
    state.hasMeetings = true;
    show(theo);
    expect(linksIn("Areas")).toEqual(["/food", "/meetings"]);
    expect(screen.getByRole("link", { name: "Meetings What to talk about, together" })).toBeInTheDocument();
  });

  it.each([
    ["while it is Off for the Member", false],
    ["while that is not known yet", undefined],
    ["where the backend does not know it", new Error("Could not find public function for 'meetings:isShown'")],
  ])("says nothing of Meetings %s, and keeps Food", (_, hasMeetings) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.hasFood = true;
    state.hasMeetings = hasMeetings;
    show(theo);
    expect(screen.queryByText(/Meetings/)).toBeNull();
    expect(linksIn("Areas")).toEqual(["/food"]);
    logged.mockRestore();
  });

  it("lists Notes last, with the same words for everyone", () => {
    state.hasMeetings = true;
    state.hasNotes = true;
    show(theo);
    expect(linksIn("Areas")).toEqual(["/meetings", "/notes"]);
    expect(screen.getByRole("link", { name: "Notes What somebody will look up again" })).toBeInTheDocument();
  });

  it.each([
    ["while they are Off for the Member", false],
    ["while that is not known yet", undefined],
    ["where the backend does not know them", new Error("Could not find public function for 'notes:isShown'")],
  ])("says nothing of Notes %s, and keeps Meetings", (_, hasNotes) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.hasMeetings = true;
    state.hasNotes = hasNotes;
    show(theo);
    expect(screen.queryByText(/Notes/)).toBeNull();
    expect(linksIn("Areas")).toEqual(["/meetings"]);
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
