// What a Member settles for the Reminders of Tasks, on the notifications page.
// When one is sent, and what it says, is in convex/taskReminders.test.ts. All
// Members and Tasks are made up.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { backend, dana, refresh, startBackend, task, theo } from "../test/taskBackend";

const device = vi.hoisted(() => ({ timeZone: "America/New_York" }));
vi.mock("convex/react", async () => (await import("../test/taskBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: vi.fn() }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => device.timeZone }));

const GIVEN = "When someone gives you a Task";
const MORNING = "In the morning, how many are due that day";
const TIME = "Time in the morning";
const AT_TIME = "When a Task with a time is due";
const TITLES = "Show the titles of the Tasks";
const NONE_ARRIVES = "None of your devices has notifications on yet, so none of these arrives.";

const show = (at = "/notifications", viewer = dana) => {
  backend.viewer = viewer;
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] })} />);
};
const section = () => within(screen.getByRole("region", { name: "Tasks" }));
const box = (name: string) => section().getByRole("checkbox", { name }) as HTMLInputElement;
const tick = (name: string) => act(async () => void fireEvent.click(box(name)));
const time = () => section().getByRole("combobox", { name: TIME }) as HTMLSelectElement;
const pick = (minutes: number) => act(async () => void fireEvent.change(time(), { target: { value: String(minutes) } }));
const plain = (text: string | null) => text!.replaceAll("\u202f", " ");
const sent = () => backend.calls.map(([name, args]) => [name, args]);
const changed = (args: object) => ["taskReminders:change", args];
// What waits for its answer until it is let go.
function holdAnswer() {
  let letGo = () => {};
  backend.answer = new Promise((done) => (letGo = done));
  return () => act(async () => letGo());
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  device.timeZone = "America/New_York";
  startBackend([task("trash", "Put the trash out")]);
  backend.reminders = { morningMinutes: null, atTime: false, onGiven: true, showTitles: false, hasDevice: true };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Reminders of Tasks, on the notifications page", () => {
  it("starts with word of what others give the Member, and with nothing else", () => {
    show();
    expect([GIVEN, MORNING, AT_TIME, TITLES].map((name) => box(name).checked)).toEqual([true, false, false, false]);
    expect(section().queryByRole("combobox")).not.toBeInTheDocument();
    expect(section().queryByText(NONE_ARRIVES)).not.toBeInTheDocument();
    expect(section().queryByRole("status")).not.toBeInTheDocument();
  });

  it("saves each as it is picked, and sends nothing of the others", async () => {
    show();
    await tick(GIVEN);
    await tick(AT_TIME);
    await tick(TITLES);
    expect(sent()).toEqual([changed({ onGiven: false }), changed({ atTime: true }), changed({ showTitles: true })]);
    expect([GIVEN, AT_TIME, TITLES].map((name) => box(name).checked)).toEqual([false, true, true]);
    expect(section().getByRole("status")).toHaveTextContent("Saved.");
  });

  it("offers half past seven for the morning first, then each quarter of an hour, by the clock of this device", async () => {
    show();
    await tick(MORNING);
    expect(sent()).toEqual([changed({ morningMinutes: 450, timeZone: "America/New_York" })]);
    const times = [...time().options].map((option) => plain(option.textContent));
    expect([times[0], times[1], times.at(-1)]).toEqual(["4:00 AM", "4:15 AM", "12:00 PM"]);
    expect(plain(time().selectedOptions[0].textContent)).toBe("7:30 AM");
    await pick(6 * 60 + 15);
    expect(sent()[1]).toEqual(changed({ morningMinutes: 375, timeZone: "America/New_York" }));
    expect(plain(time().selectedOptions[0].textContent)).toBe("6:15 AM");
    await tick(MORNING);
    expect(sent()[2]).toEqual(changed({ morningMinutes: null }));
    expect(section().queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("says by whose clock the morning goes when this device is elsewhere, and goes by this one's when asked", async () => {
    backend.reminders = { ...backend.reminders, morningMinutes: 420, timeZone: "America/New_York" };
    device.timeZone = "Europe/Stockholm";
    show();
    expect(time()).toHaveAccessibleDescription("By the clock of New York.");
    // Another time is one on the clock that it names.
    await pick(480);
    expect(time()).toHaveAccessibleDescription("By the clock of New York.");
    await act(async () => void fireEvent.click(section().getByRole("button", { name: "Go by the clock of Stockholm" })));
    expect(sent()).toEqual([changed({ morningMinutes: 480, timeZone: "America/New_York" }), changed({ morningMinutes: 480, timeZone: "Europe/Stockholm" })]);
    expect(time()).not.toHaveAccessibleDescription();
    // The button is gone, and the focus is not lost with it.
    expect(section().queryByRole("button")).not.toBeInTheDocument();
    expect(time()).toHaveFocus();
  });

  it("says nothing of another zone with the same clock", () => {
    backend.reminders = { ...backend.reminders, morningMinutes: 420, timeZone: "America/Detroit" };
    show();
    expect(time()).not.toHaveAccessibleDescription();
  });

  it("shows what was picked before it is saved, and lets a second change through meanwhile", async () => {
    show();
    const letGo = holdAnswer();
    await tick(AT_TIME);
    expect(box(AT_TIME).checked).toBe(true);
    expect(section().getByRole("status")).toHaveTextContent("Saving…");
    await tick(AT_TIME);
    expect(box(AT_TIME).checked).toBe(false);
    await tick(TITLES);
    expect(sent()).toEqual([changed({ atTime: true }), changed({ atTime: false }), changed({ showTitles: true })]);
    await letGo();
    expect([AT_TIME, TITLES].map((name) => box(name).checked)).toEqual([false, true]);
    expect(section().getByRole("status")).toHaveTextContent("Saved.");
  });

  it("keeps the newer of two picks while only the older one is saved", async () => {
    backend.reminders = { ...backend.reminders, morningMinutes: 420, timeZone: "America/New_York" };
    show();
    const letGoFirst = holdAnswer();
    await pick(480);
    const letGoSecond = holdAnswer();
    await pick(540);
    await letGoFirst();
    expect(time().value).toBe("540");
    expect(section().getByRole("status")).toHaveTextContent("Saving…");
    await letGoSecond();
    expect(time().value).toBe("540");
    expect(section().getByRole("status")).toHaveTextContent("Saved.");
  });

  it("goes back to what is saved when a change fails, and says why until the next one", async () => {
    show();
    backend.failure = new ConvexError("No Access to Tasks");
    await tick(AT_TIME);
    expect(section().getByRole("alert")).toHaveTextContent("No Access to Tasks");
    expect(section().queryByRole("status")).not.toBeInTheDocument();
    expect(box(AT_TIME).checked).toBe(false);
    backend.failure = null;
    await tick(AT_TIME);
    expect(section().queryByRole("alert")).not.toBeInTheDocument();
    expect(box(AT_TIME).checked).toBe(true);
  });

  it("follows a change on another device", () => {
    show();
    backend.reminders = { ...backend.reminders, atTime: true };
    refresh();
    expect(box(AT_TIME).checked).toBe(true);
  });

  it("says that none arrives while no device has notifications on", () => {
    backend.reminders = { ...backend.reminders, hasDevice: false };
    show();
    expect(section().getByText(NONE_ARRIVES)).toBeInTheDocument();
    backend.reminders = { ...backend.reminders, hasDevice: true };
    refresh();
    expect(section().queryByText(NONE_ARRIVES)).not.toBeInTheDocument();
  });

  it("says which Tasks the morning and the time are about, and of which nobody hears", () => {
    show();
    for (const name of [MORNING, AT_TIME]) {
      expect(box(name)).toHaveAccessibleDescription(/your own list, “Mine”\. The morning also says how many are late, but only on a day when one is due\. Nobody is told of a Task for Anyone in a Project\.$/);
    }
    expect(box(GIVEN)).not.toHaveAccessibleDescription();
  });

  it("says who else can read the titles", () => {
    show();
    expect(box(TITLES)).toHaveAccessibleDescription("Whoever is near a device of yours can read them on its lock screen. Without this, it shows only how many, such as “2 Tasks are due today, 1 is late”.");
  });

  it("says that a change waits for a connection", async () => {
    show();
    const letGo = holdAnswer();
    await tick(AT_TIME);
    backend.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    refresh();
    expect(section().getByText(/^No connection\. This is saved as soon as there is one/)).toBeInTheDocument();
    backend.connection = { isWebSocketConnected: true, connectionRetries: 0 };
    await letGo();
    expect(section().queryByText(/^No connection/)).not.toBeInTheDocument();
  });

  it("is not there for a Member without Access to Tasks, and asks nothing for them", () => {
    // What it asked for would be refused, and end here.
    const failed = vi.spyOn(console, "error").mockImplementation(() => {});
    backend.levels = { theo: "off" };
    show("/notifications", theo);
    expect(failed).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Notifications" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Tasks" })).not.toBeInTheDocument();
  });

  it("leaves the rest of the page alone when it cannot be loaded", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    backend.answers = { "taskReminders:settings": new Error("no such function") };
    show();
    expect(screen.getByRole("heading", { name: "Notifications" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Tasks" })).not.toBeInTheDocument();
  });
});

describe("what a push opens", () => {
  it("says so when its Task is gone, or hidden meanwhile", () => {
    show("/tasks/task/gone");
    expect(screen.getByText("There is no such Task, or you may not open it")).toBeInTheDocument();
  });
});
