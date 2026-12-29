// One page that fails, through the whole app: the menu stays, the page says so in plain
// words, and nothing of another page goes. All Members and Tasks are made up.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { backend, dana, refresh, startBackend, task } from "../test/taskBackend";

vi.mock("convex/react", async () => (await import("../test/taskBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: () => {} }) }));
const loadAnew = vi.hoisted(() => vi.fn());
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew }));
// A page that fails when it is told to, as one does whose query is refused or is not there.
const page = vi.hoisted(() => ({ error: null as Error | null, opened: 0 }));
vi.mock("./Activity", async () => {
  const { useEffect } = await import("react");
  return {
    Activity: () => {
      useEffect(() => void page.opened++, []);
      if (page.error) throw page.error;
      return (
        <section>
          <h1>Activity</h1>
          <button type="button">Older</button>
        </section>
      );
    },
  };
});

const OURS = "Something went wrong on our side. Try again in a moment, or open another page.";
const NEWER = "If it keeps failing, save what you wrote on other pages. Then load the page again: there may be a newer version of the app.";
const anew = () => screen.queryByRole("button", { name: "Load the page again" });
const fault = () => new Error("[CONVEX Q(activity:list)] [Request ID: 0123456789abcdef] Server Error");
const heading = () => screen.queryAllByRole("heading", { level: 1 }).map((one) => one.textContent);
const alerts = () => screen.queryAllByRole("alert").map((one) => one.textContent);
const ofMenu = () => within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: /More/ });
const again = () => screen.getByRole("button", { name: "Try again" });
const go = (router: ReturnType<typeof createMemoryRouter>, to: string) => act(async () => void (await router.navigate(to)));
function show(at = "/activity") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(window, "confirm").mockReturnValue(true);
  loadAnew.mockClear();
  localStorage.clear();
  startBackend([task("bins", "Take out the bins")]);
  backend.viewer = dana;
  Object.assign(page, { error: null, opened: 0 });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a page that fails", () => {
  it("says so in plain words, keeps the menu, and opens again once it can", async () => {
    page.error = fault();
    show();
    expect(heading()).toEqual(["This page can't be shown now"]);
    expect(alerts()).toEqual([OURS]);
    expect(document.body.textContent).not.toMatch(/CONVEX|Request ID|Server Error/);
    expect(ofMenu()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    page.error = null;
    again().focus();
    await act(async () => void fireEvent.click(again()));
    expect(heading()).toEqual(["Activity"]);
    // The button is gone: a keyboard goes on from the page, not from the top.
    expect(screen.getByRole("main")).toHaveFocus();
  });

  it("says it anew each time that it fails again", async () => {
    page.error = fault();
    show();
    const first = screen.getByRole("alert");
    again().focus();
    await act(async () => void fireEvent.click(again()));
    expect(alerts()).toEqual([`${OURS} ${NEWER}`]);
    expect(screen.getByRole("alert")).not.toBe(first);
    expect(screen.getByRole("alert")).toHaveFocus();
  });

  it("fails while it is open too, and takes the focus only when that was in it", async () => {
    show();
    screen.getByRole("button", { name: "Older" }).focus();
    page.error = fault();
    refresh();
    expect(screen.getByRole("alert")).toHaveFocus();
    page.error = null;
    await act(async () => void fireEvent.click(again()));
    ofMenu().focus();
    page.error = fault();
    refresh();
    expect(alerts()).toEqual([`${OURS} ${NEWER}`]);
    expect(ofMenu()).toHaveFocus();
  });

  it("goes when another page is opened, and when it is opened once more", async () => {
    page.error = fault();
    const router = show();
    await go(router, "/tasks");
    expect(heading()).toEqual(["Tasks"]);
    expect(alerts()).toEqual([]);
    await go(router, "/activity");
    expect(alerts()).toEqual([OURS]);
    page.error = null;
    await go(router, "/activity");
    expect(heading()).toEqual(["Activity"]);
  });

  it("is not made anew by a step to another address, as no page is", async () => {
    const router = show();
    expect(page.opened).toBe(1);
    await go(router, "/activity?from=menu");
    expect(page.opened).toBe(1);
  });

  it("says the backend's own words where those are for a Member", () => {
    page.error = new ConvexError("You have no Access to Activity");
    show();
    expect(alerts()).toEqual(["You have no Access to Activity"]);
  });

  it("takes nothing of what is typed on another page", async () => {
    const router = show("/tasks/task/bins");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Change" })));
    fireEvent.change(screen.getByRole("textbox", { name: "Task" }), { target: { value: "Take out both bins" } });
    page.error = fault();
    await go(router, "/activity");
    expect(alerts()).toEqual([OURS]);
    await go(router, "/tasks/task/bins");
    expect(screen.getByRole("textbox", { name: "Task" })).toHaveValue("Take out both bins");
  });

  it("says how to get a newer app once it failed again, and not on another page", async () => {
    page.error = fault();
    const router = show();
    expect(anew()).toBeNull();
    await act(async () => void fireEvent.click(again()));
    await act(async () => void fireEvent.click(again()));
    expect(alerts()).toEqual([`${OURS} ${NEWER}`]);
    fireEvent.click(anew()!);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(loadAnew).toHaveBeenCalledOnce();
    await go(router, "/tasks");
    await go(router, "/activity");
    expect(alerts()).toEqual([OURS]);
    expect(anew()).toBeNull();
  });

  it("asks before it loads the app again over what is typed on another page", async () => {
    const router = show("/tasks/task/bins");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Change" })));
    fireEvent.change(screen.getByRole("textbox", { name: "Task" }), { target: { value: "Take out both bins" } });
    page.error = fault();
    await go(router, "/activity");
    await act(async () => void fireEvent.click(again()));
    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.click(anew()!);
    expect(window.confirm).toHaveBeenCalledWith("Load the page again? What you wrote about a Task is not saved.");
    expect(loadAnew).not.toHaveBeenCalled();
  });

  it("loads nothing again where the backend refuses", async () => {
    page.error = new ConvexError("You have no Access to Activity");
    show();
    await act(async () => void fireEvent.click(again()));
    expect(anew()).toBeNull();
  });

  it("gives way to the sign-in once the session ended, and is gone after it", async () => {
    show();
    page.error = new Error("Not signed in, or not a Member of this Family");
    refresh();
    backend.signedIn = false;
    refresh();
    expect(screen.getByRole("button", { name: /Sign in/ })).toBeInTheDocument();
    expect(alerts()).toEqual([]);
    page.error = null;
    backend.signedIn = true;
    refresh();
    expect(heading()).toEqual(["Activity"]);
  });
});

describe("what fails outside of the pages", () => {
  it("leaves the menu, the page and what is typed when the name of the Family or the notifications do not load", async () => {
    show("/tasks/task/bins");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Change" })));
    fireEvent.change(screen.getByRole("textbox", { name: "Task" }), { target: { value: "Take out both bins" } });
    for (const name of ["family:get", "push:config"]) {
      backend.answers = { [name]: new Error("[CONVEX Q(family:get)] [Request ID: 0123456789abcdef] Server Error") };
      refresh();
      expect(ofMenu()).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Task" })).toHaveValue("Take out both bins");
      expect(alerts()).toEqual([]);
    }
  });

  it("says that the app can't be shown, and shows it again after the press", async () => {
    show();
    backend.answers = { "members:viewer": fault() };
    refresh();
    expect(heading()).toEqual(["The app can't be shown now"]);
    expect(alerts()).toEqual(["Something went wrong on our side. Try again in a moment."]);
    expect(screen.getByRole("alert")).toHaveFocus();
    await act(async () => void fireEvent.click(again()));
    expect(alerts()).toEqual(["Something went wrong on our side. Try again in a moment. If it keeps failing, load the page again: there may be a newer version of the app."]);
    // Nothing is left to ask about: every page and form went with the menu.
    fireEvent.click(anew()!);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(loadAnew).toHaveBeenCalledOnce();
    backend.answers = {};
    await act(async () => void fireEvent.click(again()));
    expect(heading()).toEqual(["Activity"]);
  });

  it("gives way to the sign-in too", () => {
    backend.answers = { "members:viewer": fault() };
    show();
    backend.signedIn = false;
    refresh();
    expect(screen.getByRole("button", { name: /Sign in/ })).toBeInTheDocument();
    expect(alerts()).toEqual([]);
  });
});
