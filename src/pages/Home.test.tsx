import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { Profiler } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { copiesOf, withoutAge } from "../test/calendars";

// Each query's answer: undefined while it loads, an Error when it fails.
const state = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  asked: new Set<string>(),
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
  mutation: vi.fn(async (_args: unknown): Promise<unknown> => ({ status: "applied" })),
}));

vi.mock("convex/react", async () => {
  const { queriesFrom } = await import("../test/queriesFrom");
  const useQuery = (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    state.asked.add(name);
    const answer = state.answers[name];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { useQuery, useQueries: queriesFrom(useQuery), useMutation: () => state.mutation, useConvexConnectionState: () => state.connection };
});

import { Home } from "./Home";

const dana = { _id: "dana" as Id<"members">, name: "Dana Marlowe", role: "parent" } as Doc<"members">;
const theo = { _id: "theo" as Id<"members">, name: "Theo Marlowe", role: "child" } as Doc<"members">;

const chore = (over: object) => ({ _id: "c1", title: "Feed the fish", points: 1, repeats: "never", timeZone: "UTC", status: "open", version: 1, ...over });
const chores = {
  chores: [
    chore({ _id: "done", title: "Take out the recycling", status: "done", assigneeId: "theo", doneByName: "Theo Marlowe" }),
    chore({ _id: "anyone" }),
    chore({ _id: "mine", title: "Empty the dishwasher", points: 3, assigneeId: "theo", assigneeName: "Theo Marlowe" }),
    chore({ _id: "wrens", title: "Rake the leaves", assigneeId: "wren", assigneeName: "Wren Marlowe" }),
  ],
  confirmed: [],
  points: [
    { memberId: "theo", name: "Theo Marlowe", points: 62 },
    { memberId: "wren", name: "Wren Marlowe", points: 9 },
  ],
};
const planned = (name: string, weight: number) => ({ key: name, name, exerciseId: `lib:${name}`, sets: 5, reps: 5, weight, failures: 0, warmUps: [{ weight: 20, reps: 5 }] });
const enrollment = {
  programId: "stronglifts",
  name: "StrongLifts 5×5",
  unit: "kg",
  equipment: "barbell",
  next: { workoutKey: "B", title: "StrongLifts Workout B", exercises: [planned("Squat", 82.5), planned("Deadlift", 100)] },
};
const NO_CHORES = new ConvexError("No Access to Chores and Rewards");
const NO_TRAINING = new ConvexError("No Access to Training");

function Address() {
  const { pathname, state: carried } = useLocation();
  return <p data-testid="address">{JSON.stringify({ pathname, carried })}</p>;
}
const show = (viewer: Doc<"members">) =>
  render(
    <MemoryRouter>
      <Home viewer={viewer} />
      <Address />
    </MemoryRouter>,
  );
const link = (name: string | RegExp) => screen.queryByRole("link", { name });
const heading = (name: string) => screen.queryByRole("heading", { name });

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  state.asked = new Set();
  state.connection = { isWebSocketConnected: true, connectionRetries: 0 };
  state.answers = {
    "proposals:pending": { entries: [{ _id: "p1" }, { _id: "p2" }], more: false },
    "chores:list": chores,
    "rewards:list": { rewards: [], waiting: [{ _id: "b1" }], recent: [] },
    "programs:get": enrollment,
  };
});
afterEach(() => {
  cleanup();
  logged.mockRestore();
  vi.useRealTimers();
  state.mutation.mockReset();
  state.mutation.mockResolvedValue({ status: "applied" });
});

describe("Home", () => {
  it("greets the Member by first name, with the day", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 25, 12) });
    show(dana);
    expect(screen.getByRole("heading", { level: 1, name: "Hi, Dana" })).toBeInTheDocument();
    expect(screen.getByText("Fri, Dec 25")).toBeInTheDocument();
  });

  it("links to where notifications are turned on", () => {
    show(theo);
    expect(link("Notifications on this device")).toHaveAttribute("href", "/notifications");
  });
});

describe("the tile of Health", () => {
  const health = () => screen.queryByRole("link", { name: /^Health/ });

  it("has the same words for everyone, and no number", () => {
    state.answers["health:people"] = [{ _id: "dana", name: "Dana Marlowe", isMe: true }, { _id: "theo", name: "Theo Marlowe", isMe: false }];
    show(dana);
    expect(health()).toHaveAttribute("href", "/health");
    expect(health()).toHaveTextContent(/^Health ?Weight, sleep and more$/);
    // It asks whether the Member has Health, and for nothing in it.
    expect([...state.asked].filter((name) => name.startsWith("health:"))).toEqual(["health:people"]);
  });

  it.each([
    ["Off for the Member", []],
    ["not known yet", undefined],
    ["not to be asked", new Error("Server Error")],
  ])("is absent while it is %s", (_, people) => {
    state.answers["health:people"] = people;
    show(theo);
    expect(health()).toBeNull();
    expect(link(/^Chores/)).toBeInTheDocument();
  });
});

describe("what waits for a Parent", () => {
  it("counts each kind and leads to where it is decided", () => {
    show(dana);
    expect(heading("Waiting for you")).toBeInTheDocument();
    expect(link("2 Proposals")).toHaveAttribute("href", "/proposals");
    expect(link("1 Chore to confirm")).toHaveAttribute("href", "/chores");
    expect(link("1 Reward to give")).toHaveAttribute("href", "/chores/rewards");
  });

  it("marks each kind with its own color, Rewards apart from the Chores", () => {
    show(dana);
    expect(["2 Proposals", "1 Chore to confirm", "1 Reward to give"].map((name) => link(name)?.dataset.area)).toEqual(["proposals", "chores", "rewards"]);
  });

  it("says when more Proposals wait than are counted, and when nothing does", () => {
    state.answers["proposals:pending"] = { entries: [{ _id: "p1" }], more: true };
    state.answers["chores:list"] = { ...chores, chores: [] };
    show(dana);
    expect(link("1+ Proposals")).toBeInTheDocument();
    expect(link("0 Chores to confirm")).toBeInTheDocument();
  });

  it("keeps its places while the counts load", () => {
    state.answers["proposals:pending"] = undefined;
    state.answers["rewards:list"] = undefined;
    show(dana);
    expect(link("Counting Proposals")).toHaveAttribute("href", "/proposals");
    expect(link("Counting Rewards to give")).toBeInTheDocument();
    expect(link("1 Chore to confirm")).toBeInTheDocument();
  });

  it("still leads to what it could not count, and counts the rest", () => {
    state.answers["proposals:pending"] = new Error("Server Error");
    show(dana);
    expect(link("Could not count Proposals")).toHaveAttribute("href", "/proposals");
    expect(link("1 Chore to confirm")).toBeInTheDocument();
    expect(link("1 Reward to give")).toBeInTheDocument();
    expect(heading("Next workout")).toBeInTheDocument();
  });

  it("is not shown to a Child, nor asked for", () => {
    show(theo);
    expect(heading("Waiting for you")).not.toBeInTheDocument();
    expect([...state.asked]).not.toEqual(expect.arrayContaining(["proposals:pending"]));
    expect([...state.asked]).not.toEqual(expect.arrayContaining(["rewards:list"]));
    expect(screen.queryByText(/confirm|give/)).not.toBeInTheDocument();
  });
});

describe("a Child's Chores", () => {
  const list = () => screen.getByRole("list", { name: "Your Chores" });

  it("are their own and those open to any Child, with their Points", () => {
    show(theo);
    expect(screen.getByText(/You have/)).toHaveTextContent("You have 62 Points.");
    expect(within(list()).getAllByRole("listitem").map((li) => li.querySelector(".row-title")?.textContent)).toEqual(["Feed the fish", "Empty the dishwasher"]);
    expect(screen.queryByText("Rake the leaves")).not.toBeInTheDocument();
    expect(link("All Chores")).toHaveAttribute("href", "/chores");
  });

  it("are marked done from here", async () => {
    show(theo);
    fireEvent.click(within(within(list()).getByText("Empty the dishwasher").closest("li")!).getByRole("button", { name: /^Done/ }));
    expect(state.mutation).toHaveBeenCalledWith({ choreId: "mine" });
    expect(await screen.findByRole("status")).toHaveTextContent("Marked done. A Parent confirms it.");
  });

  it("say why one could not be marked done", async () => {
    state.mutation.mockRejectedValue(new ConvexError("Access to Chores and Rewards is See: no changes"));
    show(theo);
    fireEvent.click(within(list()).getAllByRole("button", { name: /^Done/ })[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent("Access to Chores and Rewards is See: no changes");
    expect(within(list()).getAllByRole("button", { name: /^Done/ })[0]).toHaveAttribute("aria-disabled", "false");
  });

  it("each have a button that says which Chore it is for", () => {
    show(theo);
    expect(within(list()).getAllByRole("button").map((b) => [b.getAttribute("aria-label"), b.textContent])).toEqual([
      ["Done: Feed the fish", "Done"],
      ["Done: Empty the dishwasher", "Done"],
    ]);
  });

  it("are marked done once however often the button is pressed, and a refusal leaves the keyboard on it", async () => {
    let refuse = (_: unknown) => {};
    state.mutation.mockImplementation(() => new Promise((_, reject) => (refuse = reject)));
    show(theo);
    const button = within(list()).getByRole("button", { name: "Done: Feed the fish" });
    button.focus();
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(within(list()).getByRole("button", { name: "Done: Empty the dishwasher" }));
    expect(state.mutation).toHaveBeenCalledTimes(1);
    // A browser takes the focus from a disabled button.
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("aria-disabled", "true");
    refuse(new ConvexError("The Chore Feed the fish is already done"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The Chore Feed the fish is already done");
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "false");
  });

  it("hand the focus to what came of it when the Chore leaves the list, and leave it where it is otherwise", async () => {
    state.mutation.mockImplementation(async (args) => {
      const { choreId } = args as { choreId: string };
      state.answers["chores:list"] = { ...chores, chores: chores.chores.filter((c) => c._id !== choreId) };
      return { status: "applied" };
    });
    show(theo);
    const button = within(list()).getByRole("button", { name: "Done: Feed the fish" });
    button.focus();
    fireEvent.click(button);
    expect(await screen.findByRole("status")).toHaveFocus();
    expect(button).not.toBeInTheDocument();
    cleanup();

    state.mutation.mockResolvedValue({ status: "proposed" });
    show(theo);
    const stays = within(list()).getByRole("button", { name: "Done: Empty the dishwasher" });
    stays.focus();
    fireEvent.click(stays);
    expect(await screen.findByRole("status")).toHaveTextContent("Sent to a Parent as a Proposal.");
    expect(stays).toHaveFocus();
  });

  it.each(["before", "after"])("hand the focus to the refusal when another Child did the Chore first and it leaves the list %s that", async (order) => {
    let refuse = (_: unknown) => {};
    state.mutation.mockImplementation(() => new Promise((_, reject) => (refuse = reject)));
    const home = () => (
      <MemoryRouter>
        <Home viewer={theo} />
      </MemoryRouter>
    );
    const { rerender } = render(home());
    const button = within(list()).getByRole("button", { name: "Done: Feed the fish" });
    button.focus();
    fireEvent.click(button);
    const leaves = () => {
      state.answers["chores:list"] = { ...chores, chores: chores.chores.filter((c) => c._id !== "anyone") };
      rerender(home());
    };
    if (order === "before") leaves();
    refuse(new ConvexError("The Chore Feed the fish is already done"));
    const refusal = await screen.findByRole("alert");
    if (order === "after") leaves();
    expect(button).not.toBeInTheDocument();
    expect(refusal).toHaveFocus();
  });

  it.each(["the Chore leaves with it", "the Chore left before"])("hand the focus over as soon as the page says what came of it, when %s", async (order) => {
    let refuse = (_: unknown) => {};
    state.mutation.mockImplementation(() => new Promise((_, reject) => (refuse = reject)));
    // React tells a Profiler of a drawing when it is on the page, before anything
    // that comes later: where a key pressed right then would go.
    const focused: (Element | null)[] = [];
    const home = () => (
      <MemoryRouter>
        <Profiler id="Home" onRender={() => void (screen.queryByRole("alert") && focused.push(document.activeElement))}>
          <Home viewer={theo} />
        </Profiler>
      </MemoryRouter>
    );
    const { rerender } = render(home());
    const button = within(list()).getByRole("button", { name: "Done: Feed the fish" });
    button.focus();
    fireEvent.click(button);
    state.answers["chores:list"] = { ...chores, chores: chores.chores.filter((c) => c._id !== "anyone") };
    if (order === "the Chore left before") rerender(home());
    refuse(new ConvexError("The Chore Feed the fish is already done"));
    const refusal = await screen.findByRole("alert");
    expect(button).not.toBeInTheDocument();
    expect(focused[0]).toBe(refusal);
  });

  it("say when there are none", () => {
    state.answers["chores:list"] = { ...chores, chores: [] };
    show(theo);
    const text = screen.getByText("No Chores to do.");
    // The icon beside the words is only to look at.
    expect(text.closest("p")?.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("say that they load", () => {
    state.answers["chores:list"] = undefined;
    show(theo);
    expect(heading("Your Chores")).toBeInTheDocument();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByText("No Chores to do.")).not.toBeInTheDocument();
  });

  it("say that they could not load, and leave the rest up", () => {
    state.answers["chores:list"] = new Error("Server Error");
    show(theo);
    expect(heading("Your Chores")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Your Chores could not load.");
    expect(heading("Next workout")).toBeInTheDocument();
    expect(link(/^Chores and Rewards/)).toHaveAttribute("href", "/chores");
  });

  it("are not shown to a Parent", () => {
    show(dana);
    expect(heading("Your Chores")).not.toBeInTheDocument();
    expect(screen.queryByText(/You have/)).not.toBeInTheDocument();
  });
});

describe("the next workout", () => {
  it("shows what to lift, and carries it to the Workout form", () => {
    show(dana);
    expect(screen.getByText("StrongLifts Workout B")).toBeInTheDocument();
    expect(screen.getByText("Squat 82.5 kg · Deadlift 100 kg")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Log this workout" }));
    const { pathname, carried } = JSON.parse(screen.getByTestId("address").textContent!) as { pathname: string; carried: { log: { title: string; memberId: string; exercises: { name: string; sets: unknown[] }[] } } };
    expect(pathname).toBe("/training");
    expect(carried.log).toMatchObject({ memberId: "dana", title: "StrongLifts Workout B" });
    expect(carried.log.exercises.map((e) => [e.name, e.sets.length])).toEqual([["Squat", 6], ["Deadlift", 6]]);
  });

  it.each([["follows no Program", null], ["is still loading", undefined]])("is left out when the Member %s", (_, answer) => {
    state.answers["programs:get"] = answer;
    show(dana);
    expect(heading("Next workout")).not.toBeInTheDocument();
  });

  it("says that it could not load, and leaves the rest up", () => {
    state.answers["programs:get"] = new Error("Server Error");
    show(dana);
    expect(screen.getByRole("alert")).toHaveTextContent("Your next workout could not load.");
    expect(link("2 Proposals")).toBeInTheDocument();
    expect(link(/^Training Workouts/)).toHaveAttribute("href", "/training");
  });
});

describe("today's Events", () => {
  const TODAY = Math.floor(Date.UTC(2027, 0, 6) / 86_400_000);
  const at = (hour: number, minute = 0) => new Date(2027, 0, 6, hour, minute).getTime();
  const now = at(15, 10);
  const family = { _id: "fam", name: "Family", color: "teal", lastReadAt: now - 60_000, freshUntil: now + 60 * 60_000, readFrom: TODAY - 35, readTo: TODAY + 400 };
  const event = (id: string, title: string, from: number, to: number, over: object = {}) => ({
    _id: id,
    isBusy: false,
    title,
    allDay: false,
    firstDay: TODAY,
    lastDay: TODAY,
    startAt: from,
    endAt: to,
    calendarIds: ["fam"],
    who: [],
    ...over,
  });
  const put = (events: object[], over: object = {}) => {
    state.answers["calendar:isShown"] = true;
    state.answers["calendar:week"] = { calendars: withoutAge([{ ...family, ...over }]), events, more: false };
    state.answers["calendar:copies"] = copiesOf([{ ...family, ...over }]);
  };
  const today = () => heading("Today")?.closest(".section") as HTMLElement;
  const rows = () => within(within(today()).getByRole("list", { name: "Today" })).getAllByRole("link").map((a) => a.querySelector(".ev-title")!.textContent);

  beforeEach(() => void vi.useFakeTimers({ now, toFake: ["Date"] }));

  it("are those not over yet, each the way to its page, and lead to the week", () => {
    put([event("e1", "Dentist", at(9), at(10)), event("e2", "Budget evening", at(20), at(21), { who: [{ _id: "dana", name: "Dana Marlowe" }] }), event("e3", "Recycling goes out", 0, 0, { allDay: true, startAt: undefined, endAt: undefined }), event("e4", "Swimming", at(14, 45), at(15, 45))]);
    show(dana);
    expect(rows()).toEqual(["Recycling goes out", "Swimming", "Budget evening"]);
    expect(link(/^Budget evening/)).toHaveAttribute("href", "/calendar/event/e2");
    expect(link(/^Budget evening/)).toHaveAccessibleName(/^Budget evening 8:00 to 9:00\sPM · Dana Calendar: Family$/);
    expect(within(today()).getByRole("link", { name: "Week" })).toHaveAttribute("href", "/calendar");
  });

  it("are at most five, and say how many more there are", () => {
    put(Array.from({ length: 7 }, (_, i) => event(`e${i}`, `Visit ${i + 1}`, at(16 + i / 2), at(17 + i / 2))));
    show(dana);
    expect(rows()).toHaveLength(5);
    expect(link("2 more today")).toHaveAttribute("href", "/calendar");
  });

  it("are nothing only when the app knows it", () => {
    put([]);
    show(theo);
    expect(today()).toHaveTextContent("Nothing on the calendar today.");
    cleanup();
    put([event("e1", "Dentist", at(9), at(10))]);
    show(theo);
    expect(today()).toHaveTextContent("Nothing more on the calendar today.");
  });

  it.each([
    ["old", { freshUntil: now - 1 }, "Nothing today when the calendar was last read.", "The calendar may be out of date."],
    ["not shared any more", { trouble: "notShared" }, "What is on the calendar today is not known.", "There may be more."],
    ["not read yet", { readFrom: undefined, readTo: undefined }, "What is on the calendar today is not known.", "There may be more."],
  ])("are not called nothing while the copy is %s", (_, over, empty, beside) => {
    put([], over);
    show(dana);
    expect(today()).toHaveTextContent(empty);
    cleanup();
    put([event("e2", "Budget evening", at(20), at(21))], over);
    show(dana);
    expect(rows()).toEqual(["Budget evening"]);
    expect(today()).toHaveTextContent(beside);
  });

  it("are not called nothing without a connection", () => {
    put([]);
    state.connection = { isWebSocketConnected: false, connectionRetries: 3 };
    show(dana);
    expect(today()).toHaveTextContent("Nothing today when the calendar was last read.");
  });

  it("fail alone, and say so", () => {
    put([]);
    state.answers["calendar:week"] = new Error("Server Error");
    show(dana);
    expect(today()).toHaveTextContent("Today's Events could not load.");
    expect(heading("Waiting for you")).toBeInTheDocument();
  });

  it.each([
    ["is connected", false],
    ["is known yet", undefined],
    ["is known to the backend", new Error("Could not find public function for 'calendar:isShown'")],
  ])("are not on Home, nor asked for, while no calendar %s", (_, isShown) => {
    state.answers["calendar:isShown"] = isShown;
    show(dana);
    expect(heading("Today")).toBeNull();
    expect(document.body).not.toHaveTextContent(/calendar|Event/i);
    expect(state.asked).not.toContain("calendar:week");
  });

  it("have a tile among the Areas, with the same words for everyone", () => {
    put([event("e2", "Budget evening", at(20), at(21))]);
    show(dana);
    expect(within(screen.getByRole("list", { name: "Areas" })).getByRole("link", { name: "Calendar The week and its Events" })).toHaveAttribute("href", "/calendar");
  });
});

describe("the Areas", () => {
  it("are the built ones, each saying what is in it", () => {
    show(dana);
    const areas = screen.getByRole("list", { name: "Areas" });
    expect(within(areas).getAllByRole("link").map((a) => [a.getAttribute("href"), a.textContent])).toEqual([
      ["/chores", "Chores and Rewards 1 to confirm"],
      ["/training", "Training Workouts and Programs"],
    ]);
  });

  // A count would tell a glance over the shoulder that there are Private Tasks.
  it.each([dana, theo])("have one for Tasks with the same words for everyone, and no count, for $name", (viewer) => {
    state.answers["tasks:isShown"] = true;
    show(viewer);
    expect(link("Tasks What to do, and by when")).toHaveAttribute("href", "/tasks");
    expect([...state.asked].filter((name) => name.startsWith("tasks:"))).toEqual(["tasks:isShown"]);
  });

  it.each([
    ["Off", false],
    ["not known yet", undefined],
    ["not known to the backend", new Error("Could not find public function for 'tasks:isShown'")],
  ])("say nothing of Tasks while they are %s", (_, isShown) => {
    state.answers["tasks:isShown"] = isShown;
    show(theo);
    expect(link(/Tasks/)).not.toBeInTheDocument();
    expect(link(/^Training Workouts/)).toBeInTheDocument();
  });

  it.each([dana, theo])("have one for Food with the same words for everyone, that asks for no Item, for $name", (viewer) => {
    state.answers["shopping:isShown"] = true;
    show(viewer);
    expect(link("Food The Shopping List, the Meal Plan and Recipes")).toHaveAttribute("href", "/food");
    expect([...state.asked].filter((name) => name.startsWith("shopping:"))).toEqual(["shopping:isShown"]);
  });

  it.each([dana, theo])("have one for Meetings with the same words for everyone, that asks for no Agenda Item, for $name", (viewer) => {
    state.answers["meetings:isShown"] = true;
    show(viewer);
    expect(link("Meetings What to talk about, together")).toHaveAttribute("href", "/meetings");
    expect([...state.asked].filter((name) => name.startsWith("meetings:"))).toEqual(["meetings:isShown"]);
  });

  it.each([dana, theo])("have one for Notes with the same words for everyone, that asks for no Note, for $name", (viewer) => {
    state.answers["notes:isShown"] = true;
    show(viewer);
    expect(link("Notes What somebody will look up again")).toHaveAttribute("href", "/notes");
    expect([...state.asked].filter((name) => name.startsWith("notes:"))).toEqual(["notes:isShown"]);
  });

  it("tell a Child their Points, not what a Parent has to confirm", () => {
    show(theo);
    expect(link("Chores and Rewards 62 Points")).toBeInTheDocument();
  });

  it("leave out one a Parent turned Off for this Member, with all that Home says of it", () => {
    state.answers["chores:list"] = NO_CHORES;
    show(theo);
    expect(link(/Chores/)).not.toBeInTheDocument();
    expect(heading("Your Chores")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(link(/^Training Workouts/)).toBeInTheDocument();
    expect(logged).not.toHaveBeenCalledWith(expect.stringContaining("could not load"), expect.anything());
  });

  it("leave out Training when it is Off", () => {
    state.answers["programs:get"] = NO_TRAINING;
    show(theo);
    expect(link(/Training/)).not.toBeInTheDocument();
    expect(heading("Next workout")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
