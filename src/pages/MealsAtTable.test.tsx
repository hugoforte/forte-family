import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { IMPROVE, WEEK } from "../../convex/lib/familyMeetingRules";
import { decideMeal } from "../../convex/lib/mealRules";
import { mayTick } from "../../convex/lib/shoppingRules";
import { day, kitchen, meal, mealElsewhere, planElsewhere, recipeMeal, startKitchen } from "../test/mealBackend";
import * as meetings from "../test/meetingBackend";
import { agenda, set, startAgenda, stored } from "../test/meetingBackend";
import * as food from "../test/shoppingBackend";
import { recipe, shop, viewerNow } from "../test/shoppingBackend";
import { dana, mia, theo } from "../test/taskBackend";

// The Meals in a Family Meeting, from the day that nobody planned yet to its page in the Meal
// Plan and back. Both made-up back ends answer here, each for its own Areas.
type Hooks = Record<string, (...args: unknown[]) => unknown>;
vi.mock("convex/react", async () => {
  const [ofFood, ofMeetings] = (await Promise.all([import("../test/shoppingBackend"), import("../test/meetingBackend")])).map(({ convexReact }) => convexReact as unknown as Hooks);
  const forIt = (call: unknown) => (/^(meals|recipes|shopping|members:list)/.test(getFunctionName(call as never)) ? ofFood : ofMeetings);
  return {
    ...ofMeetings,
    useQuery: (query: unknown, ...args: unknown[]) => forIt(query).useQuery(query, ...args),
    useMutation: (mutation: unknown) => forIt(mutation).useMutation(mutation),
    // What the Standing Items say of the Meals changes with these.
    useQueries: (queries: unknown) => {
      ofFood.useQueries({});
      return ofMeetings.useQueries(queries);
    },
  };
});
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: () => {} }) }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => "America/Chicago" }));

// A Sunday, in the afternoon.
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00-06:00`);
const NOW = at("2027-01-10", "17:30");
const MON = "2027-01-11";
const TUE = "2027-01-12";
const soup = recipe("soup", "Lentil soup", { ingredients: "2 onions\nred lentils" });
const waffles = recipe("waffles", "Waffles", { ingredients: "2 eggs" });
const NAMES = /Dana|Kim|Theo|Mia/;

// As convex/lib/meals.ts answers it.
const atTable = () => {
  const viewer = viewerNow();
  const nameOf = ({ kind, recipeId, words }: { kind: string; recipeId?: string; words?: string }) => (kind === "leftovers" ? "Leftovers" : (shop.recipes.find(({ _id }) => _id === recipeId)?.name ?? words!));
  return {
    meals: kitchen.meals.map((one) => ({ _id: one._id, version: one.version, day: one.day, slot: one.slot, name: nameOf(one), hasRecipe: one.recipeId !== undefined })),
    wishes: [...new Set(kitchen.wishes.map(nameOf))],
    moreWishes: false,
    last: day("2027-01-17"),
    plan: decideMeal(viewer, "plan"),
    mayList: mayTick(viewer),
  };
};
const WEEK_NOW = {
  get meals() {
    return atTable();
  },
};
const MEETING = { id: "m1", startedAt: NOW - 24 * 60_000, lastChangeAt: NOW - 60_000, leaderId: "theo", current: WEEK, step: 2 };

const link = (name: string | RegExp) => screen.getByRole("link", { name });
const press = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const follow = (name: string | RegExp) => act(async () => void fireEvent.click(link(name)));
const text = () => document.querySelector("main")!.textContent!;
const part = () => document.querySelector<HTMLElement>('[data-part="meals"]');
const days = () => within(part()!).getByRole("list", { name: "Meals" });
const rows = () => [...days().children].map((li) => `${li.querySelector(".sr-only")!.textContent}: ${li.querySelector(".day-items")!.textContent}`);
const row = (name: string) => rows().find((one) => one.startsWith(name));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const said = () => document.querySelector(".plan-said")?.textContent;

function show(viewer = dana, path = "/meetings/now") {
  agenda.viewer = viewer;
  shop.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}
// From the Meeting to the page of a day, and the food there.
async function plan(date: RegExp, dish: string) {
  await follow(date);
  await press(new RegExp(`^${dish}`));
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  startKitchen({
    recipes: [soup, waffles],
    meals: [recipeMeal("a", MON, "soup", { eaters: ["mia"], wishedBy: ["theo"] }), meal("b", MON, "Pancakes", { slot: "breakfast" })],
    wishes: [{ _id: "w1", memberId: "mia", kind: "words", words: "Sushi" }],
  });
  startAgenda([], { meetings: [MEETING], week: WEEK_NOW });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the days", () => {
  it("are those from today to the same day of next week, each with its Meals, or the way to plan a dinner", () => {
    show();
    expect(rows()).toEqual([
      "Sunday, January 10, today: Plan dinner",
      "Monday, January 11: Breakfast: PancakesLentil soup",
      "Tuesday, January 12: Plan dinner",
      "Wednesday, January 13: Plan dinner",
      "Thursday, January 14: Plan dinner",
      "Friday, January 15: Plan dinner",
      "Saturday, January 16: Plan dinner",
      "Sunday, January 17: Plan dinner",
    ]);
  });

  it("do not have today once nobody cooks any more, as on Home", () => {
    vi.setSystemTime(at("2027-01-10", "21:00"));
    show();
    expect(rows()[0]).toMatch(/^Monday, January 11/);
    expect(rows()).toHaveLength(7);
  });

  it("have no name of who eats, planned or wished, and the links to the pages that have one say so", () => {
    kitchen.meals = kitchen.meals.map((one) => ({ ...one, eaters: ["mia"], servings: 5 }));
    show(theo);
    expect(part()!.textContent).not.toMatch(NAMES);
    expect(part()!.textContent).not.toContain("For ");
    expect(part()!.textContent).toContain("The Meal Plan has names: who eats, and whose Wish it is. Open it when this phone is not on the table.Open the Meal Plan");
  });

  it("have no way to plan for whoever only reads, and no way to the list", () => {
    shop.level = "see";
    show(mia);
    expect(row("Tuesday")).toBe("Tuesday, January 12: No dinner planned");
    expect(within(part()!).getAllByRole("link").map((one) => one.textContent)).toEqual(["Open the Meal Plan"]);
  });

  it("lead to the list only when a Meal that is still ahead has a Recipe", () => {
    show();
    expect(link("Add what we need to the list")).toHaveAttribute("href", "/food/plan/list");
    // Lunch is over, and nobody knows what words need.
    planElsewhere(() => [recipeMeal("a", "2027-01-10", "soup", { slot: "lunch" }), meal("b", TUE, "Pancakes")]);
    expect(screen.queryByRole("link", { name: "Add what we need to the list" })).toBeNull();
  });
});

describe("the Wishes", () => {
  it("have no owner, and stay until there is a day for them", () => {
    show(mia);
    expect(part()!.textContent).toContain("Somebody would like to eat:SushiA Wish stays until there is a day for it.");
  });

  it("say when there are more of them, and not how many", () => {
    set({ week: { meals: { ...atTable(), moreWishes: true } } });
    show();
    expect(part()!.textContent).toContain("There are more on the Meal Plan. A Wish stays until there is a day for it.");
  });

  it("are not there when nobody has one", () => {
    kitchen.wishes = [];
    show();
    expect(part()!.textContent).not.toMatch(/would like|Wish stays/);
  });

  it("have no owner on the page of a day either, when that was opened from the Meeting", async () => {
    show();
    await follow(/^Plan dinner on Tuesday/);
    expect(screen.getByRole("button", { name: /^Sushi/ }).textContent).toBe("Sushi A Wish");
    cleanup();
    show(dana, `/food/plan/${TUE}/dinner`);
    expect(screen.getByRole("button", { name: /^Sushi/ }).textContent).toBe("Sushi Wish of Mia");
  });
});

describe("a dinner planned at the table", () => {
  it("is two presses, comes back to the Meeting, and stands there with a way to take it back", async () => {
    // Which jsdom does not have.
    const scrolled: unknown[] = [];
    Element.prototype.scrollIntoView = function (how) {
      scrolled.push(this.textContent, how);
    };
    const router = show();
    await plan(/^Plan dinner on Tuesday/, "Waffles");
    delete (Element.prototype as Partial<Element>).scrollIntoView;
    expect(scrolled).toEqual(["Dinner on Tuesday, January 12: Waffles.", { block: "start" }]);
    expect(router.state.location.pathname).toBe("/meetings/now");
    expect(row("Tuesday")).toBe("Tuesday, January 12: Waffles");
    expect(said()).toBe("Dinner on Tuesday, January 12: Waffles.Undo");
    // Beside the day that comes next, and once.
    expect(part()!.contains(document.querySelector(".plan-said"))).toBe(true);
    expect(document.querySelectorAll(".plan-said")).toHaveLength(1);
    expect(screen.getByText("Dinner on Tuesday, January 12: Waffles.")).toHaveFocus();
    await press("Undo");
    expect(row("Tuesday")).toBe("Tuesday, January 12: Plan dinner");
    expect(kitchen.meals).toHaveLength(2);
  });

  it("stands there before the server has it, and says so when that takes long", async () => {
    show();
    const go = food.holdLine();
    await plan(/^Plan dinner on Tuesday/, "Leftovers");
    expect(row("Tuesday")).toBe("Tuesday, January 12: Leftovers");
    expect(said()).toBe("Dinner on Tuesday, January 12: Leftovers.");
    await wait(10_000);
    expect(row("Tuesday")).toBe("Tuesday, January 12: Leftovers · Not saved yet");
    await go();
    expect(row("Tuesday")).toBe("Tuesday, January 12: Leftovers");
  });

  it.each([["/meetings/now", "familyMeeting:now"], ["/meetings", "meetings:agenda"]])("says on %s that it is not saved, also when a dead line leaves that page without an answer", async (path, query) => {
    show(dana, path);
    if (path === "/meetings") await press("Show: The week ahead");
    const go = food.holdLine();
    await follow(/^Plan dinner on Tuesday/);
    set({ answers: { [query]: "loading" } });
    await press("Leftovers");
    expect(text()).toContain("Loading…");
    expect(text()).not.toContain("not saved yet");
    await wait(10_000);
    expect(text()).toContain("Loading… What you did on the Meal Plan is not saved yet: keep this page open.");
    set({ answers: {} });
    await go();
    expect(text()).not.toContain("not saved yet");
    expect(row("Tuesday")).toBe("Tuesday, January 12: Leftovers");
  });

  it("takes a Wish off those that wait", async () => {
    show();
    await plan(/^Plan dinner on Tuesday/, "Sushi");
    expect(row("Tuesday")).toBe("Tuesday, January 12: Sushi");
    expect(part()!.textContent).not.toContain("would like");
  });

  it("of two phones for the same day: the first one has it, and the other reads so until they put it away", async () => {
    show();
    const go = food.holdLine();
    await plan(/^Plan dinner on Tuesday/, "Waffles");
    planElsewhere((meals) => [...meals, meal("other", TUE, "Pea soup", { plannedBy: "kim" })]);
    await go();
    expect(row("Tuesday")).toBe("Tuesday, January 12: Pea soup");
    const problem = "“Waffles” is not planned for dinner on Tuesday, January 12. Somebody planned something else there meanwhile. Look at it, then choose again";
    expect(within(part()!).getByRole("alert").textContent).toContain(problem);
    expect(said()).toBeUndefined();
    // The Meeting goes on, and nothing is lost without a word.
    set({ meetings: [{ ...MEETING, current: IMPROVE, step: 3 }] });
    expect(part()).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(problem);
    await press("I have read it");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves the keyboard at the days when they have read what did not come off", async () => {
    show();
    const go = food.holdLine();
    await plan(/^Plan dinner on Tuesday/, "Waffles");
    planElsewhere((meals) => [...meals, meal("other", TUE, "Pea soup")]);
    await go();
    screen.getByRole("button", { name: "I have read it" }).focus();
    await press("I have read it");
    expect(document.activeElement).toBe(within(part()!).getByRole("status"));
    expect(document.activeElement!.compareDocumentPosition(screen.getByRole("list", { name: "Meals" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("which somebody took meanwhile shows that on its page, before a press", async () => {
    show();
    await follow(/^Plan dinner on Tuesday/);
    planElsewhere((meals) => [...meals, meal("other", TUE, "Pea soup")]);
    expect(screen.getByRole("heading", { name: "Pea soup" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Waffles/ })).toBeNull();
  });

  it("that somebody took meanwhile, and another Meal of that day, have no name of who eats, planned or wished on their page", async () => {
    const people = { eaters: ["mia"], servings: 3, wishedBy: ["theo"], plannedBy: "kim" };
    kitchen.meals = [meal("b", TUE, "Pancakes", { slot: "breakfast", ...people })];
    show();
    await follow(/^Plan dinner on Tuesday/);
    planElsewhere((meals) => [...meals, meal("other", TUE, "Pea soup", people)]);
    const facts = () => document.querySelector("main .meta")!.textContent;
    expect(screen.getByRole("heading", { name: "Pea soup" })).toBeInTheDocument();
    expect(text()).not.toMatch(NAMES);
    expect(facts()).toBe("Dinner");
    await press("Choose something else");
    expect(screen.getByRole("button", { name: /^Sushi/ }).textContent).toBe("Sushi A Wish");
    await follow("Breakfast");
    expect(screen.getByRole("heading", { name: "Pancakes" })).toBeInTheDocument();
    expect(text()).not.toMatch(NAMES);
    // Whoever opens it from the Meal Plan reads them, as ever.
    cleanup();
    show(dana, `/food/plan/${TUE}/dinner`);
    expect(facts()).toBe("Dinner · For Mia · 3 servings · Wish of Theo · Planned by Kim Marlowe");
  });

  it("shows a Meal that is moved meanwhile on its new day", () => {
    show();
    mealElsewhere("a", { day: day(TUE) });
    expect(row("Monday")).toBe("Monday, January 11: Breakfast: PancakesPlan dinner");
    expect(row("Tuesday")).toBe("Tuesday, January 12: Lentil soup");
  });

  it("whose answer is lost says so on the page of the Meeting", async () => {
    show();
    shop.failure = new Error("The line went away");
    await plan(/^Plan dinner on Tuesday/, "Waffles");
    expect(within(part()!).getByRole("alert").textContent).toContain("“Waffles” is not planned for dinner on Tuesday, January 12.");
    expect(row("Tuesday")).toBe("Tuesday, January 12: Plan dinner");
  });

  it("without a connection says once that it is not sent yet", async () => {
    show();
    const go = food.holdLine(true);
    set({ connection: { isWebSocketConnected: false, connectionRetries: 2 } });
    await plan(/^Plan dinner on Tuesday/, "Waffles");
    const lost = [...document.querySelectorAll(".lost-msg")].map((one) => one.textContent);
    expect(lost).toEqual(["There is no connection. What you wrote is sent as soon as there is one: keep this page open."]);
    await go();
  });

  it("keeps the words that were typed and not planned, on the page of that day", async () => {
    show();
    await follow(/^Plan dinner on Tuesday/);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Pea sou" } });
    await follow("Back to Family Meeting");
    await follow(/^Plan dinner on Tuesday/);
    expect(screen.getByRole("textbox")).toHaveValue("Pea sou");
  });
});

describe("a Child who asks", () => {
  beforeEach(() => void (shop.level = "suggest"));

  it("reads before it that a Parent says yes, and after it that it waits, and no other phone has it", async () => {
    shop.level = "suggest";
    show(mia);
    expect(part()!.textContent).toContain("What you ask for waits for a Parent's yes. A Parent at the table can also plan it at once.");
    await plan(/^Ask for a dinner on Tuesday/, "Waffles");
    expect(row("Tuesday")).toBe("Tuesday, January 12: Ask for a dinner");
    expect(said()).toBe("“Waffles” for dinner on Tuesday, January 12 waits for a Parent's yes, as a Proposal.");
    cleanup();
    show();
    expect(text()).not.toContain("Waffles");
  });

  it("is brought to what did not come off, which stands far down on a phone", async () => {
    const scrolled: unknown[] = [];
    Element.prototype.scrollIntoView = function (how) {
      scrolled.push(this.textContent, how);
    };
    show(mia);
    shop.failure = new Error("The line went away");
    await plan(/^Ask for a dinner on Tuesday/, "Waffles");
    delete (Element.prototype as Partial<Element>).scrollIntoView;
    expect(scrolled).toEqual([within(part()!).getByRole("alert").textContent, { block: "start" }]);
    expect(scrolled[0]).toContain("“Waffles” is not planned for dinner on Tuesday, January 12.");
  });

  it("is not taken away from what they are writing by then", async () => {
    show(mia);
    const go = food.holdLine();
    await plan(/^Ask for a dinner on Tuesday/, "Waffles");
    screen.getByRole("textbox", { name: "Write it down" }).focus();
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    planElsewhere((meals) => [...meals, meal("other", TUE, "Pea soup")]);
    await go();
    delete (Element.prototype as Partial<Element>).scrollIntoView;
    expect(within(part()!).getByRole("alert").textContent).toContain("“Waffles” is not planned");
    expect(scrolled).not.toHaveBeenCalled();
  });
});

describe("the way through the Meal Plan", () => {
  const back = () => document.querySelector(".back")!;

  it("leads back to the Meeting, also after a day, another week and the list", async () => {
    const router = show();
    await follow("Open the Meal Plan");
    await follow(/^Next week/);
    await follow(/^Plan dinner on Tuesday, January 19/);
    expect(back().textContent).toContain("Meal Plan");
    // It goes back to the plan, and not over it.
    await press("Leftovers");
    expect(router.state.location.pathname).toBe("/food/plan");
    await follow(/^Leftovers/);
    await act(async () => void fireEvent.click(back()));
    expect(router.state.location).toMatchObject({ pathname: "/food/plan" });
    await follow("Back to today");
    await follow("Add what we need to the list");
    await act(async () => void fireEvent.click(back()));
    await follow("Plan the week");
    await act(async () => void fireEvent.click(back()));
    expect(router.state.location.pathname).toBe("/food/plan");
    expect(back().textContent).toBe("‹Back to Family Meeting");
    await act(async () => void fireEvent.click(back()));
    expect(router.state.location.pathname).toBe("/meetings/now");
  });

  it("leads back to it after the whole week is planned, too", async () => {
    show();
    await follow("Open the Meal Plan");
    await follow("Plan the week");
    while (screen.queryByRole("button", { name: "Skip this day" })) {
      await press("Skip this day");
      await wait(1000);
    }
    await follow("See the Meal Plan");
    expect(back().textContent).toBe("‹Back to Family Meeting");
  });

  it("leads to More for whoever did not come from a Meeting", async () => {
    show(dana, "/food/plan");
    await follow(/^Plan dinner on Tuesday/);
    await act(async () => void fireEvent.click(back()));
    expect(back()).toHaveAttribute("href", "/more");
  });
});

describe("a sign-out", () => {
  it("that asks about a dinner on its way goes back to the Meeting, and not to the Meal Plan with its names", async () => {
    const router = show();
    const go = food.holdLine(true);
    await plan(/^Plan dinner on Tuesday/, "Waffles");
    await press("Sign out");
    expect(screen.getByText(/A change of the Meal Plan or of a Wish is not saved/)).toBeInTheDocument();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe("/meetings/now");
    await go();
  });
});

describe("what one of them planned", () => {
  it("does not stay on the page while the Meeting goes on, nor when they look at it again", async () => {
    show();
    await plan(/^Plan dinner on Tuesday/, "Waffles");
    expect(said()).toContain("Waffles");
    set({ meetings: [{ ...MEETING, current: IMPROVE, step: 3 }] });
    expect(said()).toBeUndefined();
    await press("The week ahead");
    expect(said()).toBeUndefined();
    expect(row("Tuesday")).toContain("Waffles");
  });

  it("is said above when the Meeting went on, or was over, while they chose", async () => {
    show();
    await follow(/^Plan dinner on Tuesday/);
    set({ meetings: [{ ...MEETING, current: IMPROVE, step: 3 }] });
    await press(/^Waffles/);
    expect(part()).toBeNull();
    expect(said()).toContain("Dinner on Tuesday, January 12: Waffles.");
    cleanup();
    set({ meetings: [MEETING] });
    show();
    await follow(/^Plan dinner on Wednesday/);
    set({ meetings: [{ ...MEETING, endedAt: NOW, leaderId: undefined }] });
    await press("Leftovers");
    expect(text()).toContain("The Meeting is over.");
    expect(said()).toContain("Dinner on Wednesday, January 13: Leftovers.");
  });

  it("is said above when the Meals could not be shown", async () => {
    show();
    await plan(/^Plan dinner on Tuesday/, "Waffles");
    set({ answers: { "meetingParts:meals": new Error("The server did not answer") } });
    expect(part()!.textContent).toContain("This could not be shown just now.");
    expect(said()).toContain("Dinner on Tuesday, January 12: Waffles.");
  });

  it("is gone when they leave the page of the Meeting", async () => {
    const router = show();
    await plan(/^Plan dinner on Tuesday/, "Waffles");
    await act(async () => void (await router.navigate("/tasks")));
    await act(async () => void (await router.navigate("/meetings/now")));
    expect(said()).toBeUndefined();
  });
});

describe("on the page of the agenda", () => {
  it("the days are open again after a dinner is planned, and closed for whoever comes from elsewhere", async () => {
    startAgenda([], { week: WEEK_NOW });
    const router = show(dana, "/meetings");
    await press("Show: The week ahead");
    await plan(/^Plan dinner on Tuesday/, "Waffles");
    expect(router.state.location.pathname).toBe("/meetings");
    expect(row("Tuesday")).toBe("Tuesday, January 12: Waffles");
    expect(said()).toContain("Dinner on Tuesday, January 12: Waffles.");
    // It goes above when the days are closed.
    await press("Hide: The week ahead");
    expect(part()).toBeNull();
    expect(said()).toContain("Waffles");
    await act(async () => void (await router.navigate("/tasks")));
    await act(async () => void (await router.navigate("/meetings")));
    expect(part()).toBeNull();
    expect(said()).toBeUndefined();
  });
});

describe("without a connection, on the page of the agenda", () => {
  it("it says once that a dinner is not sent yet", async () => {
    startAgenda([], { week: WEEK_NOW });
    show(dana, "/meetings");
    await press("Show: The week ahead");
    const go = food.holdLine(true);
    set({ connection: { isWebSocketConnected: false, connectionRetries: 2 } });
    await plan(/^Plan dinner on Tuesday/, "Waffles");
    expect([...document.querySelectorAll(".lost-msg")].map((one) => one.textContent)).toEqual(["Not sent yet: there is no connection. It is sent as soon as there is one: keep this page open."]);
    await go();
  });
});

describe("the way through the Meeting", () => {
  it("comes to the days also when the Meals are all there is of the week ahead", async () => {
    startAgenda([stored("a", "A later bedtime", { addedBy: "mia" })], { meetings: [{ ...MEETING, current: "a" }], week: WEEK_NOW });
    show(theo);
    expect(screen.getByText("Next: The week ahead")).toBeInTheDocument();
    expect(part()).toBeNull();
    await press("We talked about it");
    expect(rows()).toHaveLength(8);
  });
});

describe("what is not there", () => {
  it("is all of it for a Family without a Meal Plan, or whose Parent turned it off", () => {
    set({ week: { shopping: { count: 2, more: false } } });
    show();
    expect(part()).toBeNull();
    expect(text()).not.toMatch(/Meal|dinner|Wish/i);
    set({ week: WEEK_NOW, off: ["meals"] });
    expect(part()).toBeNull();
  });

  it("is only this part with a server that does not know it yet", () => {
    set({ week: { shopping: { count: 2, more: false } }, answers: { "meetingParts:meals": new ConvexError("Not there") } });
    show();
    expect(part()!.textContent).toBe("What we eatThis could not be shown just now. You find it in its own place in the app.");
    expect(text()).toContain("2 things are on it.");
  });

  it("is any Meal in the Parents' Meeting", async () => {
    startAgenda([], { week: WEEK_NOW, parents: { meetings: [{ ...MEETING, leaderId: "dana" }], dealt: [], lines: [], actions: [] } });
    agenda.viewer = dana;
    shop.viewer = dana;
    const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [{ pathname: "/meetings/parents", state: { at: "now" } }] });
    render(<RouterProvider router={router} />);
    await press("Show it");
    expect(text()).toContain("You lead");
    expect(part()).toBeNull();
    expect(text()).not.toMatch(/dinner|soup/i);
    expect(meetings.agenda.asked.filter((name) => name.startsWith("meetingParts"))).toEqual([]);
  });
});
