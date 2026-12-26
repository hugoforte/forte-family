import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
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

afterEach(cleanup);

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

  it.each([
    ["rooms", "Rooms"],
    [undefined, "The Family's"],
    ["treehouse", "The Family's"],
  ])("says which theme the Member picked: %s", (theme, about) => {
    show({ ...theo, theme });
    expect(screen.getByRole("link", { name: `Theme ${about}` })).toBeInTheDocument();
  });
});
