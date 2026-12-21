import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

vi.mock("convex/react", () => ({ useQuery: () => undefined }));
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ signOut: vi.fn() }) }));

import { AppShell } from "./AppShell";

const sam = { _id: "sam" as Id<"members">, name: "Sam", role: "child" } as Doc<"members">;

const showAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AppShell viewer={sam}>
        <p>Page</p>
      </AppShell>
    </MemoryRouter>,
  );

afterEach(cleanup);

describe("AppShell", () => {
  it("keeps a tab marked on its own pages, and Home only on Home", () => {
    showAt("/chores/rewards");
    const tabs = screen.getByRole("navigation", { name: "Main" });
    expect(within(tabs).getByRole("link", { name: "Chores" })).toHaveAttribute("aria-current", "page");
    expect(within(tabs).getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
    cleanup();

    showAt("/");
    expect(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  });
});
