// A page from before an update: whatever says that it must be loaded again has a button that
// does it, and asks first when something that somebody wrote would go with it.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { SaveProblem } from "../design/changedSince";
import { saysToLoadAgain } from "../lib/errors";
import { backend, dana, refresh, startBackend, task } from "../test/taskBackend";

const loadAnew = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/taskBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: () => {} }) }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew }));

const OLD = "This Task repeats. Load the page again, then say whether all to come go too";
const NAME = "Load the page again";
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const type = (label: string, value: string) => fireEvent.change(screen.getByRole("textbox", { name: label }), { target: { value } });
function show(at: string) {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

// What the device says of its network.
function network(is: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(is);
  act(() => void window.dispatchEvent(new Event(is ? "online" : "offline")));
}

let [answer, asked]: [boolean, string[]] = [true, []];
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  [answer, asked] = [true, []];
  vi.spyOn(window, "confirm").mockImplementation((question) => (asked.push(question!), answer));
  loadAnew.mockClear();
  localStorage.clear();
  startBackend([task("bins", "Take out the bins"), task("gift", "Look for a gift")]);
  backend.viewer = dana;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a refusal that says to load the page again", () => {
  it("has the button, which loads at once when nothing is typed anywhere", async () => {
    show("/tasks/task/bins");
    backend.failure = new ConvexError(OLD);
    await press("Delete");
    expect(screen.getByText(OLD)).toBeInTheDocument();
    asked = [];
    await press(NAME);
    expect(asked).toEqual([]);
    expect(loadAnew).toHaveBeenCalledOnce();
  });

  it("asks first when something is typed on another page, says what, and leaves it on a no", async () => {
    const router = show("/tasks/task/bins");
    await press("Change");
    type("Task", "Take out both bins");
    await act(async () => void (await router.navigate("/tasks/task/gift")));
    backend.failure = new ConvexError(OLD);
    await press("Delete");
    [answer, asked] = [false, []];
    await press(NAME);
    expect(asked).toEqual(["Load the page again? What you wrote about a Task is not saved."]);
    expect(loadAnew).not.toHaveBeenCalled();
    await act(async () => void (await router.navigate("/tasks/task/bins")));
    expect(screen.getByRole("textbox", { name: "Task" })).toHaveValue("Take out both bins");
    await act(async () => void (await router.navigate("/tasks/task/gift")));
    answer = true;
    await press("Delete");
    await press(NAME);
    expect(loadAnew).toHaveBeenCalledOnce();
  });

  it("loads nothing without a connection, when the page would not come back, and says so until there is one", async () => {
    show("/tasks/task/bins");
    backend.failure = new ConvexError(OLD);
    await press("Delete");
    asked = [];
    const said = () => screen.queryByText("No connection. The page can be loaded again once there is one.");
    const change = (to: Partial<typeof backend.connection>) => {
      backend.connection = { ...backend.connection, ...to };
      refresh();
    };
    for (const [goes, comes] of [
      [() => change({ isWebSocketConnected: false, connectionRetries: 1 }), () => change({ isWebSocketConnected: true })],
      [() => network(false), () => network(true)],
    ]) {
      goes();
      await press(NAME);
      expect(said()).toBeInTheDocument();
      expect([asked, loadAnew.mock.calls]).toEqual([[], []]);
      comes();
      expect(said()).toBeNull();
    }
    await press(NAME);
    expect(loadAnew).toHaveBeenCalledOnce();
  });

  it("asks also about what is on its way and no form knows of", async () => {
    show("/tasks/task/bins");
    backend.failure = new ConvexError(OLD);
    await press("Delete");
    backend.connection = { ...backend.connection, hasInflightRequests: true };
    refresh();
    [answer, asked] = [false, []];
    await press(NAME);
    expect(asked).toEqual(["Load the page again? Something is still on its way, and may not be saved."]);
    expect(loadAnew).not.toHaveBeenCalled();
  });

  it("has no button when it says something else", async () => {
    show("/tasks/task/bins");
    backend.failure = new ConvexError("This Task is done by now. Open it again to move it");
    await press("Delete");
    expect(screen.queryByRole("button", { name: NAME })).toBeNull();
  });

  it("has it above Save too, and not while the form tells of a change", () => {
    const form = (changed: boolean) => (
      <SaveProblem what="Medication" changed={changed} pending={false} error="Close the app and open it again to change it.">
        As it is now
      </SaveProblem>
    );
    const { rerender } = render(form(false));
    expect(screen.getByRole("button", { name: NAME })).toBeInTheDocument();
    rerender(form(true));
    expect(screen.queryByRole("button", { name: NAME })).toBeNull();
  });
});

// Every sentence of the backend about it is known by its words, or it would have no button.
it("knows each sentence of the backend that says so", () => {
  const LIB = path.join(import.meta.dirname, "../../convex/lib");
  const sentences = readdirSync(LIB)
    .filter((file) => file.endsWith(".ts") && !file.includes(".test."))
    .flatMap((file) => readFileSync(path.join(LIB, file), "utf8").match(/(["'`])[^\n]*?(?:oad the page|lose the app|lose it and open)[^\n]*?\1/g) ?? []);
  expect(sentences.length).toBeGreaterThanOrEqual(8);
  expect(sentences.filter((sentence) => !saysToLoadAgain(sentence))).toEqual([]);
  expect(saysToLoadAgain("This Project is finished. Open it again first")).toBe(false);
  expect(saysToLoadAgain(null)).toBe(false);
  // An Item can have any name.
  expect(saysToLoadAgain("Save or cancel what you wrote about “Load the page again” first.")).toBe(false);
});
