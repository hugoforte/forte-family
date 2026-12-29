// The pages with a form beside a list of their own, when that list fails while something is
// typed. The forms that wait elsewhere are in PageFailed.test.tsx. All of it is made up.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { backend, dana, refresh, startBackend } from "../test/taskBackend";

vi.mock("convex/react", async () => (await import("../test/taskBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: () => {} }) }));

const NOW = Date.UTC(2026, 11, 26, 15);
const OLD = "The newest state could not load, so what is shown here may be old.";
const FAILED = new Error("Server Error");

const theo = { memberId: "theo", name: "Theo Marlowe", points: 12 };
const squat = { id: "lib:Barbell_Squat", name: "Barbell Squat", type: "weightReps", equipment: "barbell", muscles: ["quadriceps"] };
const workout = { _id: "w1", memberId: "dana", memberName: "Dana Marlowe", at: NOW, title: "Leg day", exercises: [], version: 1 };
const weight = { _id: "o1", kind: "weight", at: NOW, value: 61.2, version: 1 };
const gym = { id: "fake", name: "Fake Gym", fields: [{ name: "email", label: "Email", secret: false }] };
const ANSWERS = {
  "chores:list": { chores: [], confirmed: [], points: [theo, { memberId: "mia", name: "Mia Marlowe", points: 3 }] },
  "chores:pointsHistory": [{ _id: "p1", at: NOW, amount: 5, balanceAfter: 12, note: "Trash" }],
  "rewards:list": { rewards: [{ _id: "r1", title: "Movie night", points: 20, version: 1 }], waiting: [], recent: [] },
  "exercises:catalog": { exercises: [squat] },
  "programs:get": null,
  "workouts:list": [workout],
  "connections:available": [gym],
  "connections:mine": [],
  "connections:children": [],
  "health:people": [{ _id: "dana", name: "Dana Marlowe", isMe: true }],
  "health:latest": [weight],
  "health:recent": [],
  "health:observations": [weight],
};

const button = (name: string) => screen.getByRole("button", { name });
const field = (label: string) => screen.getByLabelText(label, { selector: "input, select, textarea" }) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const alerts = () => screen.queryAllByRole("alert").map((one) => one.textContent);
const answer = (name: string, value: unknown) => {
  backend.answers[name] = value;
  refresh();
};
const show = (at: string) => render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] })} />);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  startBackend([]);
  backend.viewer = dana;
  backend.answers = { ...ANSWERS };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// The page, its list, how its form opens, and the field with what is typed.
const PAGES: [string, keyof typeof ANSWERS, string | null, string, string][] = [
  ["/chores", "chores:list", null, "Chore", "Feed the cat"],
  ["/chores/rewards", "rewards:list", null, "Reward", "Ice cream"],
  ["/chores/rewards", "chores:list", "Edit", "Reward", "Movie evening"],
  ["/training", "exercises:catalog", "Log a Workout", "Workout", "Morning run"],
  ["/training", "exercises:catalog", "Edit", "Workout", "Legs"],
  ["/training/connections", "connections:available", null, "Email", "dana@example.com"],
  ["/training/connections", "connections:mine", null, "Email", "dana@example.com"],
  ["/training/connections", "connections:children", null, "Email", "dana@example.com"],
  ["/health", "health:people", "Edit", "Weight in kg", "61.9"],
  ["/health/add", "health:people", null, "Weight in kg", "61.9"],
];

describe.each(PAGES)("on %s, while %s fails", (at, list, opens, label, text) => {
  // The form in which it is typed: Rewards has one to add and one to change.
  const typed = () => screen.getAllByLabelText(label, { selector: "input" }).map((one) => (one as HTMLInputElement).value);
  function write() {
    show(at);
    if (opens) fireEvent.click(screen.getAllByRole("button", { name: new RegExp(`^${opens}`) })[0]);
    fireEvent.change(screen.getAllByLabelText(label, { selector: "input" })[0], { target: { value: text } });
    expect(typed()).toContain(text);
  }

  it("keeps what is typed and the last list, and says so until it loads again", () => {
    write();
    const words = () => screen.getByRole("main").textContent;
    const before = words();
    answer(list, FAILED);
    expect(alerts()).toEqual([OLD]);
    expect(typed()).toContain(text);
    expect(words().replace(OLD, "")).toBe(before);
    answer(list, ANSWERS[list]);
    expect(typed()).toContain(text);
    expect(words()).toBe(before);
  });

  it("closes with the reason when it is refused", () => {
    write();
    answer(list, new ConvexError("No Access to this"));
    expect(alerts()).toEqual(["No Access to this"]);
    expect(screen.queryByLabelText(label, { selector: "input" })).not.toBeInTheDocument();
  });

  it("says that it went wrong when it never loaded", () => {
    backend.answers[list] = FAILED;
    show(at);
    expect(alerts()).toEqual(["Something went wrong. Try again."]);
  });
});

// A part with a list of its own, which may fail before it ever loaded: whose it is changes.
describe.each([
  ["/chores/rewards", "chores:pointsHistory", "The Points history", "Reward", null],
  ["/training", "workouts:list", "The History", "Workout", "Log a Workout"],
  ["/training", "programs:get", "The Program", "Squat", "Start StrongLifts 5×5"],
] as const)("on %s, a part of the page that asks for %s", (at, list, what, label, opens) => {
  it("fails alone, and asks again when told to", () => {
    backend.answers[list] = FAILED;
    show(at);
    expect(alerts()).toEqual([`${what} could not load.`]);
    if (list !== "programs:get") {
      if (opens) fireEvent.click(button(opens));
      type(label, "Something new");
    }
    backend.answers[list] = ANSWERS[list];
    fireEvent.click(button("Try again"));
    expect(alerts()).toEqual([]);
    if (list !== "programs:get") expect(field(label)).toHaveValue("Something new");
  });

  it("says the reason when it is refused, and does not go without a word", () => {
    show(at);
    answer(list, new ConvexError("No Access to this"));
    expect(alerts()).toEqual(["No Access to this"]);
  });

  it("asks for that of another Member at once, when that one is chosen", () => {
    backend.answers[list] = FAILED;
    show(at);
    answer(list, ANSWERS[list]);
    expect(alerts()).toEqual([`${what} could not load.`]);
    type(at === "/training" ? "Whose Workouts" : "Child", "mia");
    expect(alerts()).toEqual([]);
  });
});

it("promises nothing about what is typed when a form went with a list of its own", () => {
  show("/training");
  fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
  type("Workout", "Legs");
  answer("exercises:catalog", FAILED);
  answer("workouts:list", FAILED);
  expect(screen.queryByLabelText("Workout", { selector: "input" })).not.toBeInTheDocument();
  expect(alerts()).toEqual([OLD, "The History could not load."]);
  expect(alerts().join()).not.toMatch(/wrote/);
});

it("keeps the weights typed to start a Program while the Program fails", () => {
  show("/training");
  fireEvent.click(button("Start StrongLifts 5×5"));
  type("Squat", "60");
  answer("programs:get", FAILED);
  expect(alerts()).toEqual([OLD]);
  expect(field("Squat")).toHaveValue("60");
});

it("keeps the Points history of the Child that is shown, and shows no other's in its place", () => {
  show("/chores/rewards");
  answer("chores:pointsHistory", FAILED);
  const history = () => screen.queryByRole("list", { name: "Points history" });
  expect(within(history()!).getByText("Trash")).toBeInTheDocument();
  expect(alerts()).toEqual([OLD]);
  type("Child", "mia");
  expect(field("Child")).toHaveValue("mia");
  expect(history()).not.toBeInTheDocument();
  expect(alerts()).toEqual(["The Points history could not load."]);
});
