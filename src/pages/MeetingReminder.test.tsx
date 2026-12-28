// What a Member settles for the Reminder of the Family Meeting, on the notifications page.
// When it is sent, and what it says, is in convex/meetingReminders.test.ts.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MeetingReminder } from "./MeetingReminder";

type Settings = { isOn: boolean; hasDevice: boolean; hasDay: boolean };
const START = { isShown: true as boolean | undefined, settings: { isOn: false, hasDevice: true, hasDay: true } as Settings | undefined | Error, failure: null as Error | null, connection: { isWebSocketConnected: true, connectionRetries: 0 } };
const state = vi.hoisted(() => ({ calls: [] as unknown[], answer: Promise.resolve() as Promise<void> }) as { calls: unknown[]; answer: Promise<void> } & typeof START);

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    if (name === "meetings:isShown") return state.isShown;
    if (name !== "meetingReminders:settings") throw new Error(`Unexpected query ${name}`);
    if (state.settings instanceof Error) throw state.settings;
    return state.settings;
  },
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) => async (args: { isOn: boolean }) => {
    state.calls.push([getFunctionName(mutation), args]);
    await state.answer;
    if (state.failure) throw state.failure;
    // The page has what changed before the change is answered.
    state.settings = { ...(state.settings as Settings), ...args };
    return state.settings;
  },
  useConvexConnectionState: () => state.connection,
}));

const show = () => render(<MeetingReminder />);
const card = () => within(screen.getByRole("region", { name: "Family Meeting" }));
const box = () => card().getByRole("checkbox", { name: "About an hour before the Meeting" }) as HTMLInputElement;
const tick = () => act(async () => void fireEvent.click(box()));
const NONE_ARRIVES = "None of your devices has notifications on yet, so it does not arrive.";
const NO_DAY = /^No day is set for the Meeting yet/;
function holdAnswer() {
  let letGo = () => {};
  state.answer = new Promise((done) => (letGo = done));
  return () => act(async () => letGo());
}

beforeEach(() => void Object.assign(state, START, { calls: [], answer: Promise.resolve() }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the Reminder of the Family Meeting, on the notifications page", () => {
  it("is off, and says what it would say and to whom", () => {
    show();
    expect(box().checked).toBe(false);
    expect(box()).toHaveAccessibleDescription(/It comes once.*lock screen\. It says nothing of what is on the agenda\.$/);
    expect(card().queryByRole("status")).not.toBeInTheDocument();
  });

  it("is saved as it is picked, both ways", async () => {
    show();
    await tick();
    expect([box().checked, card().getByRole("status").textContent]).toEqual([true, "Saved."]);
    await tick();
    expect([box().checked, card().getByRole("status").textContent]).toEqual([false, "Saved."]);
    expect(state.calls).toEqual([["meetingReminders:change", { isOn: true }], ["meetingReminders:change", { isOn: false }]]);
  });

  it("says that it is on its way, and keeps the last of two picks", async () => {
    show();
    const first = holdAnswer();
    await tick();
    expect([box().checked, card().getByRole("status").textContent]).toEqual([true, "Saving…"]);
    const second = holdAnswer();
    await tick();
    await first();
    expect([box().checked, card().getByRole("status").textContent]).toEqual([false, "Saving…"]);
    await second();
    expect([box().checked, card().getByRole("status").textContent]).toEqual([false, "Saved."]);
  });

  it("goes back to what it was when it is refused, and says why until it is picked again", async () => {
    state.failure = new ConvexError("No Access to Meetings");
    show();
    await tick();
    expect(box().checked).toBe(false);
    expect(card().getByRole("alert")).toHaveTextContent("No Access to Meetings");
    expect(card().queryByRole("status")).not.toBeInTheDocument();
    state.failure = null;
    await tick();
    expect(card().queryByRole("alert")).not.toBeInTheDocument();
    expect([box().checked, card().getByRole("status").textContent]).toEqual([true, "Saved."]);
  });

  it("says that it waits when there is no connection", async () => {
    state.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    show();
    holdAnswer();
    await tick();
    expect(screen.getByText(/no connection/i)).toBeInTheDocument();
  });

  it("says why none arrives, only to one who wants it", async () => {
    state.settings = { isOn: false, hasDevice: false, hasDay: false };
    show();
    expect(card().queryByText(NONE_ARRIVES)).not.toBeInTheDocument();
    expect(card().queryByText(NO_DAY)).not.toBeInTheDocument();
    await tick();
    expect(card().getByText(NONE_ARRIVES)).toBeInTheDocument();
    expect(card().getByText(NO_DAY)).toBeInTheDocument();
  });

  it("is not there before it is known, for one whose Access is Off, or when the server does not know it", () => {
    for (const over of [{ isShown: undefined }, { isShown: false }, { settings: undefined }]) {
      Object.assign(state, START, over);
      expect(show().container.textContent).toBe("");
      cleanup();
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    Object.assign(state, START, { settings: new Error("no such function") });
    expect(show().container.textContent).toBe("");
  });
});
