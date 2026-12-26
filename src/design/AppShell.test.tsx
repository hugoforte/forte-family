import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

const state = vi.hoisted(() => ({
  order: [] as string[],
  forget: vi.fn(),
  // What proposals:pending answers, or throws.
  pending: undefined as { entries: unknown[]; more: boolean } | Error | undefined,
  asked: [] as string[],
}));

vi.mock("convex/react", () => ({
  useQuery: (query: FunctionReference<"query">) => {
    const name = getFunctionName(query);
    state.asked.push(name);
    if (name !== "proposals:pending") return undefined;
    if (state.pending instanceof Error) throw state.pending;
    return state.pending;
  },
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
const dana = { _id: "dana" as Id<"members">, name: "Dana", role: "parent" } as Doc<"members">;

const showAt = (path: string, viewer = sam) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AppShell viewer={viewer}>
        <p>Page</p>
      </AppShell>
    </MemoryRouter>,
  );

const mainNav = () => screen.getByRole("navigation", { name: "Main" });
const currentTabs = () =>
  within(mainNav())
    .getAllByRole("link")
    .filter((a) => a.getAttribute("aria-current") === "page")
    .map((a) => a.textContent);

afterEach(() => {
  cleanup();
  state.order = [];
  state.pending = undefined;
  state.asked = [];
  state.forget.mockReset();
});

describe("a page", () => {
  it("opens at its top, and a step back is left to the browser", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    function Back() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => void navigate(-1)}>
          Step back
        </button>
      );
    }
    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppShell viewer={sam}>
          <Back />
        </AppShell>
      </MemoryRouter>,
    );
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.click(within(mainNav()).getByRole("link", { name: "Training" }));
    expect(currentTabs()).toEqual(["Training"]);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
    fireEvent.click(screen.getByRole("button", { name: "Step back" }));
    await waitFor(() => expect(currentTabs()).toEqual(["Home"]));
    expect(scrollTo).toHaveBeenCalledOnce();
    scrollTo.mockRestore();
  });
});

describe("the main navigation", () => {
  it.each([sam, dana])("has the same five places for $name", (viewer) => {
    showAt("/", viewer);
    const links = within(mainNav()).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Home", "Chores", "Training", "Proposals", "More"]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/", "/chores", "/training", "/proposals", "/more"]);
  });

  it.each([
    ["/", "Home"],
    ["/chores", "Chores"],
    ["/chores/rewards", "Chores"],
    ["/training/connections", "Training"],
    ["/proposals", "Proposals"],
    ["/more", "More"],
    ["/family", "More"],
    ["/access", "More"],
    ["/activity", "More"],
    ["/notifications", "More"],
    // The router opens these spellings too.
    ["/Chores/Rewards", "Chores"],
    ["/Family/", "More"],
  ])("at %s marks only %s", (path, tab) => {
    showAt(path);
    expect(currentTabs()).toEqual([tab]);
  });

  it("marks no tab on a page that does not exist", () => {
    showAt("/no-such-page");
    expect(currentTabs()).toEqual([]);
  });

  it("comes before the page, after a link that skips to it", () => {
    showAt("/chores");
    const skip = screen.getByRole("link", { name: "Skip to content" });
    const main = screen.getByRole("main");
    const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(skip, mainNav())).toBe(true);
    expect(follows(mainNav(), main)).toBe(true);
    fireEvent.click(skip);
    expect(main).toHaveFocus();
  });
});

describe("the count on Proposals", () => {
  const proposals = () => within(mainNav()).getByRole("link", { name: /^Proposals/ });
  const waiting = (n: number, more = false) => ({ entries: Array.from({ length: n }, (_, i) => ({ _id: `p${i}` })), more });

  it("tells a Parent how many wait", () => {
    state.pending = waiting(3);
    showAt("/", dana);
    expect(proposals()).toHaveAccessibleName("Proposals, 3 waiting");
  });

  it("says when more wait than are counted", () => {
    state.pending = waiting(200, true);
    showAt("/", dana);
    expect(proposals()).toHaveAccessibleName("Proposals, 200+ waiting");
  });

  it("shows nothing when none wait", () => {
    state.pending = waiting(0);
    showAt("/", dana);
    expect(proposals()).toHaveAccessibleName("Proposals");
  });

  it("does not ask for a Child, who may not see them", () => {
    showAt("/", sam);
    expect(state.asked).not.toContain("proposals:pending");
  });

  it("leaves the navigation up when it cannot load", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.pending = new Error("Could not find public function");
    showAt("/", dana);
    expect(proposals()).toHaveAccessibleName("Proposals");
    logged.mockRestore();
  });
});

describe("the way back", () => {
  it.each([
    ["/family", "More", "/more"],
    ["/activity", "More", "/more"],
    ["/notifications", "More", "/more"],
    ["/access", "Family", "/family"],
    ["/training/import", "Training", "/training"],
    ["/Family/", "More", "/more"],
  ])("from %s goes to %s", (path, label, to) => {
    showAt(path);
    expect(screen.getByRole("link", { name: `Back to ${label}` })).toHaveAttribute("href", to);
  });

  it("is not on a page with a tab, which shows the Family's name", () => {
    showAt("/chores");
    expect(screen.queryByRole("link", { name: /^Back to/ })).not.toBeInTheDocument();
    expect(screen.getByText("ForteFamily")).toBeInTheDocument();
  });
});

describe("signing out", () => {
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
