import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The gate's inputs: the viewer query and the link action. Each test sets them.
let viewer: unknown;
const link = vi.fn();

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: () => viewer,
  useAction: () => link,
  useMutation: () => vi.fn(),
}));
vi.mock("@workos-inc/authkit-react", () => ({
  useAuth: () => ({ user: { email: "sam@example.org" }, signOut: vi.fn() }),
}));
// The signed-in pages are not under test here.
vi.mock("./design/AppShell", () => ({ AppShell: () => <p>The app</p> }));

const loadAnew = vi.fn();
vi.mock("./lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => loadAnew() }));

const { default: App } = await import("./App");
const { mustSignInAnew } = await import("./lib/endedSession");
const { rememberSignOut, SIGNED_OUT_KEY } = await import("./lib/signedOut");

function renderApp() {
  return render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
}

describe("the gate after sign-in", () => {
  beforeEach(() => {
    viewer = null;
    link.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("tells a sign-in that matches no Member to ask to be added", async () => {
    link.mockResolvedValue({ status: "notMember" });
    renderApp();
    expect(await screen.findByRole("heading", { name: "You're not a Member of this Family" })).toBeInTheDocument();
  });

  it("tells a Member whose address is linked to another sign-in to ask for a reset", async () => {
    link.mockResolvedValue({ status: "linkedToAnotherSignIn" });
    renderApp();
    expect(await screen.findByRole("heading", { name: "Your sign-in needs a reset" })).toBeInTheDocument();
    expect(screen.queryByText(/Ask a Parent to add you/)).not.toBeInTheDocument();
  });

  it.each([
    ["not-a-Member page", () => link.mockResolvedValue({ status: "notMember" })],
    ["page that says linking failed", () => link.mockRejectedValue(new Error("offline"))],
  ])("asks for a new sign-in after a sign-out on the %s", async (_, answer) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.clear();
    answer();
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(mustSignInAnew()).toBe(true);
    expect(localStorage.getItem(SIGNED_OUT_KEY)).not.toBeNull();
    localStorage.clear();
    logged.mockRestore();
  });

  it("links again, rather than waiting forever, when a reset unlinks an open app", async () => {
    link.mockResolvedValue({ status: "linked", memberId: "m1" });
    const { rerender } = renderApp();
    await act(async () => {});
    expect(link).toHaveBeenCalledTimes(1);

    viewer = { _id: "m1", name: "Sam", role: "child" };
    rerender(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText("The app")).toBeInTheDocument();

    // A Parent resets Sam's sign-in: the viewer query goes back to null.
    link.mockResolvedValue({ status: "linkedToAnotherSignIn" });
    viewer = null;
    rerender(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { name: "Your sign-in needs a reset" })).toBeInTheDocument();
    expect(link).toHaveBeenCalledTimes(2);
  });

  // The last test here: from then on this page stays signed out.
  it("shows nothing more, and loads anew, once the Member signs out in another tab", async () => {
    viewer = { _id: "m1", name: "Sam", role: "child" };
    renderApp();
    expect(screen.getByText("The app")).toBeInTheDocument();
    rememberSignOut();
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: SIGNED_OUT_KEY })));
    expect(screen.queryByText("The app")).not.toBeInTheDocument();
    expect(loadAnew).toHaveBeenCalledOnce();
  });
});
