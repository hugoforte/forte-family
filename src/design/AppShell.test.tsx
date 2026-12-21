import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

const state = vi.hoisted(() => ({
  order: [] as string[],
  theirs: true,
  forget: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: () => state.forget,
}));
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ signOut: () => state.order.push("signOut") }) }));
vi.mock("../lib/push", () => ({
  forgetDeviceOnSignOut: async (forget: (args: { endpoint: string }) => Promise<boolean>) => {
    state.order.push("forget");
    await forget({ endpoint: "https://push.example.org/1" });
  },
}));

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

afterEach(() => {
  cleanup();
  state.order = [];
  state.forget.mockReset();
});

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

  it("turns this device's notifications off before signing out", async () => {
    state.forget.mockResolvedValue(true);
    showAt("/");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(state.order).toEqual(["forget", "signOut"]));
    expect(state.forget).toHaveBeenCalledWith({ endpoint: "https://push.example.org/1" });
  });

  it("signs out even when the device cannot be forgotten", async () => {
    state.forget.mockRejectedValue(new Error("offline"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    showAt("/");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(state.order).toEqual(["forget", "signOut"]));
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("Could not turn this device's notifications off"), expect.any(Error));
    logged.mockRestore();
  });
});
