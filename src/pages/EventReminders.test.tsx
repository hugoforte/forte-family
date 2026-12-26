import { useSyncExternalStore } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";

type Chosen = { isSetUp: boolean; hasDevice: boolean; minutes: number | null; titles: boolean };
const OFF: Chosen = { isSetUp: true, hasDevice: true, minutes: null, titles: false };
const state = vi.hoisted(() => ({ isShown: true as boolean | undefined, chosen: undefined as Chosen | undefined, asked: [] as unknown[], calls: [] as unknown[], refused: null as Error | null, changed: () => {} }));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const chosen = useSyncExternalStore(
      (changed) => {
        state.changed = changed;
        return () => {};
      },
      () => state.chosen,
    );
    const name = getFunctionName(query);
    if (name === "calendar:isShown") return state.isShown;
    if (name !== "calendar:reminder") throw new Error(`Unexpected query ${name}`);
    state.asked.push(args);
    return args === "skip" ? undefined : chosen;
  },
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) => async (args: { minutes?: number | null; titles?: boolean }) => {
    expect(getFunctionName(mutation)).toBe("calendar:setReminder");
    state.calls.push(args);
    if (state.refused) throw state.refused;
    state.chosen = args.minutes === null ? { ...state.chosen!, minutes: null, titles: false } : { ...state.chosen!, ...(args as Partial<Chosen>) };
    act(state.changed);
    return null;
  },
}));

import { EventReminders } from "./EventReminders";

const show = (chosen: Partial<Chosen> = {}) => {
  state.chosen = { ...OFF, ...chosen };
  render(<EventReminders />);
};
const when = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Send me a Reminder" });
const title = () => screen.queryByRole<HTMLInputElement>("checkbox", { name: "Show the title of the Event" });

afterEach(() => {
  cleanup();
  Object.assign(state, { isShown: true, chosen: undefined, asked: [], calls: [], refused: null });
});

describe("the Reminder before an Event", () => {
  it("is off at first, and says for which Events it is", () => {
    show();
    expect(when()).toHaveValue("");
    expect([...when().options].map((option) => option.text)).toEqual(["Never", "10 minutes before", "30 minutes before", "1 hour before", "2 hours before"]);
    expect(when()).toHaveAccessibleDescription(/^For each Event that is for you or for the whole Family, .* lasts all day has none, .* Busy\. Google Calendar may remind you as well/);
    expect(title()).not.toBeInTheDocument();
  });

  it("is turned on, with no title until the Member says so, and off again", async () => {
    show();
    fireEvent.change(when(), { target: { value: "30" } });
    expect(await screen.findByText("You get a Reminder 30 minutes before an Event.")).toBeInTheDocument();
    expect(title()).not.toBeChecked();
    // What others can see, before the tap that lets them.
    expect(title()).toHaveAccessibleDescription(/“Something on the Calendar at 4:30 PM”\. On, anyone who sees one of your devices can read the title, also while it is locked\.$/);
    fireEvent.click(title()!);
    expect(await screen.findByText("The Reminder shows the title.")).toBeInTheDocument();
    expect(title()).toBeChecked();
    fireEvent.click(title()!);
    expect(await screen.findByText("The Reminder shows no title.")).toBeInTheDocument();
    fireEvent.change(when(), { target: { value: "" } });
    expect(await screen.findByText("You get no Reminder before an Event.")).toBeInTheDocument();
    expect(title()).not.toBeInTheDocument();
    expect(state.calls).toEqual([{ minutes: 30 }, { titles: true }, { titles: false }, { minutes: null }]);
  });

  it("shows what is saved again when the backend refuses a choice", async () => {
    show({ minutes: 60, titles: true });
    expect([when().value, title()!.checked]).toEqual(["60", true]);
    state.refused = new ConvexError("No Access to Calendar");
    fireEvent.change(when(), { target: { value: "120" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("The Reminder was not saved. No Access to Calendar");
    expect(when()).toHaveValue("60");
    fireEvent.click(title()!);
    expect(await screen.findByText("The title was not saved. No Access to Calendar")).toBeInTheDocument();
    expect(title()).toBeChecked();
  });

  it("says that it can fail to arrive, and that a change can be told late", () => {
    show({ minutes: 30 });
    expect(screen.getByText(/^Do not rely on it alone: it can fail to arrive\./)).toHaveTextContent("less than half an hour ago can be told late, or at its old time.");
  });

  it("warns whoever turned it on and has no device for it", () => {
    show({ hasDevice: false });
    expect(screen.queryByText(/^No device of yours/)).not.toBeInTheDocument();
    cleanup();
    show({ hasDevice: false, minutes: 30 });
    expect(screen.getByText(/^No device of yours has notifications on, so no Reminder arrives\./)).toBeInTheDocument();
    cleanup();
    show({ minutes: 30 });
    expect(screen.queryByText(/^No device of yours/)).not.toBeInTheDocument();
  });

  it("is not there without a calendar to see, nor where no push is set up", () => {
    for (const isShown of [undefined, false]) {
      state.isShown = isShown;
      show();
      expect(screen.queryByRole("group")).not.toBeInTheDocument();
      cleanup();
    }
    // Asked only by whoever may: a refusal would be of the whole part.
    expect(new Set(state.asked)).toEqual(new Set(["skip"]));
    state.isShown = true;
    show({ isSetUp: false });
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });
});
