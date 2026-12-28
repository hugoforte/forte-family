import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  publicKey: "public-key" as string | null,
  onFor: new Set<string>(),
  unsupported: null as string | null,
  current: null as { endpoint: string; p256dh: string; auth: string } | null,
  calls: [] as [string, unknown][],
  subscribeDevice: vi.fn(),
  failing: new Set<string>(),
}));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(query);
    if (name === "push:config") return { publicKey: state.publicKey };
    if (name === "push:isOn") return args === "skip" ? undefined : state.onFor.has((args as { endpoint: string }).endpoint);
    // The Reminders of Tasks have tests of their own (TaskReminders.test.tsx), and that of
    // the Family Meeting has too (MeetingReminder.test.tsx).
    if (name === "tasks:isShown" || name === "meetings:isShown") return false;
    throw new Error(`Unexpected query ${name}`);
  },
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
    const name = getFunctionName(mutation);
    state.calls.push([name, args]);
    if (state.failing.has(name)) throw new Error(`${name} failed`);
    if (name === "push:subscribe") state.onFor.add((args as { endpoint: string }).endpoint);
    if (name === "push:unsubscribe") state.onFor.delete((args as { endpoint: string }).endpoint);
    return null;
  },
}));

vi.mock("../lib/push", async (original) => ({
  ...(await original<typeof import("../lib/push")>()),
  pushUnsupported: () => state.unsupported,
  currentSubscription: async () => state.current,
  subscribeDevice: state.subscribeDevice,
  unsubscribeDevice: async () => {
    state.current = null;
  },
}));

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { PushProblem } from "../lib/push";
import { Notifications } from "./Notifications";

const phone = { endpoint: "https://push.example.org/1", p256dh: "key", auth: "auth" };
const me = { _id: "me" as Id<"members">, name: "Sam", role: "parent" } as Doc<"members">;
const owner = () => localStorage.getItem("forteFamily.pushOwner");

beforeEach(() => {
  vi.stubGlobal("Notification", { permission: "default" });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  state.publicKey = "public-key";
  state.onFor.clear();
  state.unsupported = null;
  state.current = null;
  state.calls = [];
  state.failing.clear();
  state.subscribeDevice.mockReset();
  localStorage.clear();
});

describe("Notifications", () => {
  it("turns notifications on for this device, sends a test and turns them off", async () => {
    state.subscribeDevice.mockImplementation(async () => {
      state.current = phone;
      return phone;
    });
    render(<Notifications viewer={me} />);
    // Every Reminder, not a Chore's alone; whose Dose it may be is not said here.
    expect(screen.getByText(/^On this device: your Reminders, /)).not.toHaveTextContent(/Dose|Medication|Health/);
    expect(await screen.findByText(/Notifications are/)).toHaveTextContent("Notifications are off for this device.");
    fireEvent.click(screen.getByRole("button", { name: "Turn on for this device" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Turned on for this device.");
    expect(state.subscribeDevice).toHaveBeenCalledWith("public-key");
    expect(state.calls).toEqual([["push:subscribe", phone]]);
    expect(owner()).toBe("me");
    expect(screen.getByText(/Notifications are/)).toHaveTextContent("Notifications are on for this device.");

    fireEvent.click(screen.getByRole("button", { name: "Send a test" }));
    expect(await screen.findByText("Sent. It arrives in a moment.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(await screen.findByText("Turned off for this device.")).toBeInTheDocument();
    expect(state.calls.slice(1)).toEqual([
      ["push:sendTest", {}],
      ["push:unsubscribe", { endpoint: phone.endpoint }],
    ]);
    expect(owner()).toBeNull();
  });

  it("forgets who turned this device on before turning off, so a turn-off cut short never comes back on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem("forteFamily.pushOwner", "me");
    state.current = phone;
    state.onFor.add(phone.endpoint);
    state.failing.add("push:unsubscribe");
    render(<Notifications viewer={me} />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(owner()).toBeNull();
    expect(state.current).toEqual(phone);
  });

  it("shows off for a device another Member turned on", async () => {
    state.current = phone;
    render(<Notifications viewer={me} />);
    expect(await screen.findByText(/Notifications are/)).toHaveTextContent("off for this device");
  });

  it("says before the press that those of somebody else end here, and not whose", async () => {
    const ENDS = "If somebody else in the Family gets their notifications on this device, those end when you turn yours on.";
    state.current = phone;
    state.subscribeDevice.mockResolvedValue(phone);
    render(<Notifications viewer={me} />);
    const turnOn = await screen.findByRole("button", { name: "Turn on for this device" });
    expect(turnOn).toHaveAccessibleDescription(ENDS);
    fireEvent.click(turnOn);
    expect(await screen.findByRole("status")).toHaveTextContent("Turned on for this device.");
    expect(screen.queryByText(ENDS)).not.toBeInTheDocument();
    cleanup();

    // Nobody gets any on a device that was never turned on, such as one's own phone.
    state.current = null;
    render(<Notifications viewer={me} />);
    expect(await screen.findByRole("button", { name: "Turn on for this device" })).toHaveAccessibleDescription("");
    expect(screen.queryByText(ENDS)).not.toBeInTheDocument();
    cleanup();

    // And where nothing can be turned on, nothing ends.
    vi.stubGlobal("Notification", { permission: "denied" });
    state.current = { ...phone, endpoint: "https://push.example.org/2" };
    render(<Notifications viewer={me} />);
    expect(await screen.findByText(/for this device\.$/)).toBeInTheDocument();
    expect(screen.queryByText(ENDS)).not.toBeInTheDocument();
  });

  it("says what to do when the Member blocks notifications", async () => {
    state.subscribeDevice.mockRejectedValue(new PushProblem("Notifications are blocked for ForteFamily on this device."));
    render(<Notifications viewer={me} />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on for this device" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Notifications are blocked for ForteFamily on this device.");
    expect(state.calls).toEqual([]);
    expect(owner()).toBeNull();
  });

  it("offers no Turn on once the Member blocked notifications, and says where to allow them", async () => {
    vi.stubGlobal("Notification", { permission: "denied" });
    render(<Notifications viewer={me} />);
    expect(await screen.findByText(/for this device\.$/)).toHaveTextContent("Notifications are off for this device.");
    expect(screen.getByText(/Allow them in the device's settings/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn on for this device" })).not.toBeInTheDocument();
  });

  it("says when this browser cannot, or the Family has not set push up", async () => {
    state.unsupported = "This browser cannot show notifications.";
    render(<Notifications viewer={me} />);
    expect(screen.getByText("This browser cannot show notifications.")).toBeInTheDocument();
    cleanup();

    state.unsupported = null;
    state.publicKey = null;
    render(<Notifications viewer={me} />);
    expect(await screen.findByText("Notifications are not set up for this Family yet.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
