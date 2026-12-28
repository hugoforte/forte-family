import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { RAIL_QUERY } from "../lib/wide";

const state = vi.hoisted(() => ({
  order: [] as string[],
  forget: vi.fn(),
  signOut: () => {},
  // What proposals:pending answers, or throws.
  pending: undefined as { entries: unknown[]; more: boolean } | Error | undefined,
  asked: [] as string[],
  // What family:get answers, or throws.
  family: undefined as { name: string; theme?: string } | Error | undefined,
  // What health:people answers: nobody for a Member with Health Off.
  people: undefined as unknown[] | undefined,
  // What calendar:isShown answers, or throws.
  hasCalendar: undefined as boolean | Error | undefined,
  // What tasks:isShown answers, or throws.
  hasTasks: undefined as boolean | Error | undefined,
  // What shopping:isShown answers, or throws.
  hasFood: undefined as boolean | Error | undefined,
  hasMeetings: undefined as boolean | Error | undefined,
  hasNotes: undefined as boolean | Error | undefined,
}));

vi.mock("convex/react", async () => {
  const { queriesFrom } = await import("../test/queriesFrom");
  const useQuery = (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    state.asked.push(name);
    if (name === "health:people") return state.people;
    const answer = { "family:get": state.family, "proposals:pending": state.pending, "calendar:isShown": state.hasCalendar, "tasks:isShown": state.hasTasks, "shopping:isShown": state.hasFood, "meetings:isShown": state.hasMeetings, "notes:isShown": state.hasNotes }[name];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { useQuery, useQueries: queriesFrom(useQuery), useMutation: () => state.forget };
});
vi.mock("@workos-inc/authkit-react", () => ({
  useAuth: () => ({
    signOut: () => {
      state.order.push("signOut");
      state.signOut();
    },
  }),
}));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => state.order.push("loadAnew") }));
vi.mock("../lib/push", () => ({
  forgetDeviceOnSignOut: async (_: string, forget: (args: { endpoint: string }) => Promise<boolean>) => {
    state.order.push("forget");
    await forget({ endpoint: "https://push.example.org/1" });
  },
}));

import { SIGNED_OUT_KEY } from "../lib/signedOut";
import { AppShell } from "./AppShell";

const sam = { _id: "sam" as Id<"members">, name: "Sam", role: "child" } as Doc<"members">;
const dana = { _id: "dana" as Id<"members">, name: "Dana", role: "parent" } as Doc<"members">;

const showAt = (path: string, viewer = sam) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AppShell viewer={viewer}>
        <p>Page</p>
      </AppShell>
    </MemoryRouter>,
  );

const mainNav = () => screen.getByRole("navigation", { name: "Main" });
const currentTabs = () =>
  within(mainNav())
    .getAllByRole("link")
    .filter((a) => a.getAttribute("aria-current") === "page")
    .map((a) => a.textContent);

afterEach(() => {
  cleanup();
  state.order = [];
  state.pending = undefined;
  state.asked = [];
  state.family = undefined;
  state.people = undefined;
  state.hasCalendar = undefined;
  state.hasTasks = undefined;
  state.hasFood = undefined;
  state.hasMeetings = undefined;
  state.hasNotes = undefined;
  state.signOut = () => {};
  localStorage.clear();
  state.forget.mockReset();
});

describe("a page", () => {
  it("opens at its top, and a step back is left to the browser", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    function Back() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => void navigate(-1)}>
          Step back
        </button>
      );
    }
    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppShell viewer={sam}>
          <Back />
        </AppShell>
      </MemoryRouter>,
    );
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.click(within(mainNav()).getByRole("link", { name: "Training" }));
    expect(currentTabs()).toEqual(["Training"]);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
    fireEvent.click(screen.getByRole("button", { name: "Step back" }));
    await waitFor(() => expect(currentTabs()).toEqual(["Home"]));
    expect(scrollTo).toHaveBeenCalledOnce();
    scrollTo.mockRestore();
  });
});

describe("the main navigation", () => {
  it.each([sam, dana])("has the same five places for $name", (viewer) => {
    showAt("/", viewer);
    const links = within(mainNav()).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Home", "Chores", "Training", "Proposals", "More"]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/", "/chores", "/training", "/proposals", "/more"]);
  });

  it.each([
    ["/", "Home"],
    ["/chores", "Chores"],
    ["/chores/rewards", "Chores"],
    ["/training/connections", "Training"],
    ["/proposals", "Proposals"],
    ["/more", "More"],
    ["/family", "More"],
    ["/access", "More"],
    ["/activity", "More"],
    ["/notifications", "More"],
    ["/theme", "More"],
    ["/agent", "More"],
    ["/health", "More"],
    ["/health/add", "More"],
    ["/calendar", "More"],
    ["/calendar/event/e1", "More"],
    ["/tasks", "More"],
    ["/tasks/task/t1", "More"],
    // The router opens these spellings too.
    ["/Chores/Rewards", "Chores"],
    ["/Family/", "More"],
  ])("at %s marks only %s", (path, tab) => {
    showAt(path);
    expect(currentTabs()).toEqual([tab]);
  });

  describe("on a laptop", () => {
    const phone = window.matchMedia;
    beforeEach(() => {
      window.matchMedia = ((media: string) => ({ ...phone(media), matches: media === RAIL_QUERY })) as typeof window.matchMedia;
      state.people = [{ _id: "sam", name: "Sam", isMe: true }];
    });
    afterEach(() => {
      window.matchMedia = phone;
    });
    const areas = () => within(mainNav()).queryByRole("list", { name: "Areas" });

    it("lists the Areas without a tab under the places", () => {
      showAt("/");
      expect(within(areas()!).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Health", "/health"]]);
      expect(currentTabs()).toEqual(["Home"]);
    });

    it.each(["/health", "/health/add"])("marks Health, and not More, at %s", (path) => {
      showAt(path);
      expect(currentTabs()).toEqual(["Health"]);
    });

    it.each(["/calendar", "/calendar/event/e1"])("has the Calendar for a Member who may see one, and marks it at %s", (path) => {
      state.hasCalendar = true;
      showAt(path);
      expect(within(areas()!).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/health", "/calendar"]);
      expect(currentTabs()).toEqual(["Calendar"]);
    });

    it.each([
      ["none is connected", false],
      ["it is not known yet", undefined],
      ["the backend does not know the Calendar", new Error("Could not find public function for 'calendar:isShown'")],
    ])("says nothing of the Calendar while %s, and keeps the others", (_, hasCalendar) => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      state.hasCalendar = hasCalendar;
      showAt("/");
      expect(within(areas()!).getAllByRole("link").map((a) => a.textContent)).toEqual(["Health"]);
      logged.mockRestore();
    });

    it.each(["/tasks", "/tasks/task/t1"])("has Tasks after the Calendar, and marks them at %s", (path) => {
      state.hasCalendar = true;
      state.hasTasks = true;
      showAt(path);
      expect(within(areas()!).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Health", "/health"], ["Calendar", "/calendar"], ["Tasks", "/tasks"]]);
      expect(currentTabs()).toEqual(["Tasks"]);
    });

    it.each([
      ["they are Off", false],
      ["it is not known yet", undefined],
      ["the backend does not know them", new Error("Could not find public function for 'tasks:isShown'")],
    ])("says nothing of Tasks while %s, and keeps the others", (_, hasTasks) => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      state.hasTasks = hasTasks;
      showAt("/");
      expect(within(areas()!).getAllByRole("link").map((a) => a.textContent)).toEqual(["Health"]);
      logged.mockRestore();
    });

    it("has Food last, and marks it on the Shopping List", () => {
      state.hasTasks = true;
      state.hasFood = true;
      showAt("/food/shopping");
      expect(within(areas()!).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Health", "/health"], ["Tasks", "/tasks"], ["Food", "/food"]]);
      expect(currentTabs()).toEqual(["Food"]);
    });

    it.each([
      ["it is Off", false],
      ["it is not known yet", undefined],
      ["the backend does not know it", new Error("Could not find public function for 'shopping:isShown'")],
    ])("says nothing of Food while %s, and keeps the others", (_, hasFood) => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      state.hasFood = hasFood;
      showAt("/");
      expect(within(areas()!).getAllByRole("link").map((a) => a.textContent)).toEqual(["Health"]);
      logged.mockRestore();
    });

    it("has Meetings after Food, and marks it on the page of the day", () => {
      state.hasFood = true;
      state.hasMeetings = true;
      showAt("/meetings/day");
      expect(within(areas()!).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Health", "/health"], ["Food", "/food"], ["Meetings", "/meetings"]]);
      expect(currentTabs()).toEqual(["Meetings"]);
    });

    it.each(["/notes", "/notes/n1"])("has Notes last, and marks them at %s", (path) => {
      state.hasMeetings = true;
      state.hasNotes = true;
      showAt(path);
      expect(within(areas()!).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Health", "/health"], ["Meetings", "/meetings"], ["Notes", "/notes"]]);
      expect(currentTabs()).toEqual(["Notes"]);
    });

    it.each([
      ["it is Off", false],
      ["it is not known yet", undefined],
      ["the backend does not know it", new Error("Could not find public function for 'meetings:isShown'")],
    ])("says nothing of Meetings while %s, and keeps the others", (_, hasMeetings) => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      state.hasMeetings = hasMeetings;
      showAt("/");
      expect(within(areas()!).getAllByRole("link").map((a) => a.textContent)).toEqual(["Health"]);
      logged.mockRestore();
    });

    it.each([["Off", []], ["not known yet", undefined]])("has no list, nor its heading, while Health is %s", (_, people) => {
      state.people = people;
      showAt("/");
      expect(areas()).toBeNull();
      expect(within(mainNav()).queryByText("Areas")).toBeNull();
    });
  });

  it("asks nothing for the list of Areas on a phone, where More has it", () => {
    state.people = [{ _id: "sam", name: "Sam", isMe: true }];
    showAt("/");
    expect(within(mainNav()).getAllByRole("link")).toHaveLength(5);
    expect(state.asked).not.toContain("health:people");
    expect(state.asked).not.toContain("calendar:isShown");
    expect(state.asked).not.toContain("tasks:isShown");
    expect(state.asked).not.toContain("shopping:isShown");
  });

  it("marks no tab on a page that does not exist", () => {
    showAt("/no-such-page");
    expect(currentTabs()).toEqual([]);
  });

  it("comes before the page, after a link that skips to it", () => {
    showAt("/chores");
    const skip = screen.getByRole("link", { name: "Skip to content" });
    const main = screen.getByRole("main");
    const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(skip, mainNav())).toBe(true);
    expect(follows(mainNav(), main)).toBe(true);
    fireEvent.click(skip);
    expect(main).toHaveFocus();
  });
});

describe("the count on Proposals", () => {
  const proposals = () => within(mainNav()).getByRole("link", { name: /^Proposals/ });
  const waiting = (n: number, more = false) => ({ entries: Array.from({ length: n }, (_, i) => ({ _id: `p${i}` })), more });

  it("tells a Parent how many wait", () => {
    state.pending = waiting(3);
    showAt("/", dana);
    expect(proposals()).toHaveAccessibleName("Proposals, 3 waiting");
  });

  it("says when more wait than are counted", () => {
    state.pending = waiting(200, true);
    showAt("/", dana);
    expect(proposals()).toHaveAccessibleName("Proposals, 200+ waiting");
  });

  it("shows nothing when none wait", () => {
    state.pending = waiting(0);
    showAt("/", dana);
    expect(proposals()).toHaveAccessibleName("Proposals");
  });

  // A Parent's phone may lie on the table then, and what waits can be something that a
  // Child wrote for the Parents.
  it.each(["/meetings/now", "/meetings/now/", "/Meetings/Now"])("is not there, nor asked for, on the page of the Family Meeting at %s", (path) => {
    state.pending = waiting(3);
    showAt(path, dana);
    expect(proposals()).toHaveAccessibleName("Proposals");
    expect(state.asked).not.toContain("proposals:pending");
  });

  it("does not ask for a Child, who may not see them", () => {
    showAt("/", sam);
    expect(state.asked).not.toContain("proposals:pending");
  });

  it("leaves the navigation up when it cannot load", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.pending = new Error("Could not find public function");
    showAt("/", dana);
    expect(proposals()).toHaveAccessibleName("Proposals");
    logged.mockRestore();
  });
});

describe("the way back", () => {
  it.each([
    ["/family", "More", "/more"],
    ["/activity", "More", "/more"],
    ["/notifications", "More", "/more"],
    ["/theme", "More", "/more"],
    ["/agent", "More", "/more"],
    ["/access", "Family", "/family"],
    ["/training/import", "Training", "/training"],
    ["/health/add", "Health", "/health"],
    ["/health/trends", "Health", "/health"],
    ["/health/visits", "Health", "/health"],
    ["/health/medications", "Health", "/health"],
    ["/calendar", "More", "/more"],
    ["/calendar/event/e1", "Calendar", "/calendar"],
    ["/tasks/task/t1", "Tasks", "/tasks"],
    ["/tasks/projects", "More", "/more"],
    ["/tasks/project/p1", "Projects", "/tasks/projects"],
    ["/tasks/template/t1", "Projects", "/tasks/projects"],
    ["/food/recipes", "More", "/more"],
    ["/food/recipe/r1", "Recipes", "/food/recipes"],
    ["/food/recipe/r1/list", "Recipe", "/food/recipe/r1"],
    ["/notes", "More", "/more"],
    ["/notes/n1", "Notes", "/notes"],
    ["/Family/", "More", "/more"],
  ])("from %s goes to %s", (path, label, to) => {
    showAt(path);
    expect(screen.getByRole("link", { name: `Back to ${label}` })).toHaveAttribute("href", to);
  });

  it.each([
    [{ week: "2027-01-11" }, "/calendar?week=2027-01-11"],
    [{ week: "last week" }, "/calendar"],
    [{ week: "&whose=theo" }, "/calendar"],
    [{ week: 11 }, "/calendar"],
    [null, "/calendar"],
  ])("from an Event is to the week it was opened from: %j", (carried, to) => {
    render(
      <MemoryRouter initialEntries={[{ pathname: "/calendar/event/e1", state: carried }]}>
        <AppShell viewer={dana}>
          <p>Page</p>
        </AppShell>
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Back to Calendar" })).toHaveAttribute("href", to);
  });

  it.each([
    [{ project: "p1" }, "Project", "/tasks/project/p1"],
    [{ project: "../family" }, "Tasks", "/tasks"],
    [{ project: 11 }, "Tasks", "/tasks"],
    [{ meeting: "/meetings/now" }, "Family Meeting", "/meetings/now"],
    [{ meeting: "/meetings/past/m1" }, "Family Meeting", "/meetings/past/m1"],
    [{ meeting: "/meetings" }, "Meetings", "/meetings"],
    [{ meeting: "/meetings/../family" }, "Tasks", "/tasks"],
    [{ meeting: 11 }, "Tasks", "/tasks"],
    [null, "Tasks", "/tasks"],
  ])("from a Task is to the Project or the Meeting it was opened from: %j", (carried, label, to) => {
    render(
      <MemoryRouter initialEntries={[{ pathname: "/tasks/task/t1", state: carried }]}>
        <AppShell viewer={dana}>
          <p>Page</p>
        </AppShell>
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: `Back to ${label}` })).toHaveAttribute("href", to);
  });

  it.each([
    [{ agentOf: "dana" }, "Your Agent", "/agent"],
    [{ agentOf: 11 }, "Family", "/family"],
    [null, "Family", "/family"],
  ])("from Access is to Your Agent when that led there: %j", (carried, label, to) => {
    render(
      <MemoryRouter initialEntries={[{ pathname: "/access", state: carried }]}>
        <AppShell viewer={dana}>
          <p>Page</p>
        </AppShell>
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: `Back to ${label}` })).toHaveAttribute("href", to);
  });

  it.each(["/tasks", "/chores", "/chores/rewards", "/food/shopping"])("from %s is to the Family Meeting that led there, and to no other place", (path) => {
    const back = (carried: object | null) => {
      cleanup();
      render(
        <MemoryRouter initialEntries={[{ pathname: path, state: carried }]}>
          <AppShell viewer={dana}>
            <p>Page</p>
          </AppShell>
        </MemoryRouter>,
      );
      return screen.queryByRole("link", { name: /^Back to/ })?.getAttribute("href");
    };
    const without = back(null);
    expect(back({ meeting: "/meetings/now" })).toBe("/meetings/now");
    expect(back({ meeting: "/meetings" })).toBe("/meetings");
    expect(back({ meeting: "/meetings/parents" })).toBe(without);
    expect(back({ meeting: "//example.com" })).toBe(without);
  });

  // The state says which of the pages of the Parents' Meeting it is.
  it.each([
    ["/meetings/parents", null, "/meetings", null],
    ["/meetings/parents", { at: "now" }, "/meetings/parents", null],
    ["/meetings/parents", { at: "p1" }, "/meetings/parents", null],
    ["/tasks/task/t1", { meeting: "/meetings/parents" }, "/meetings/parents", null],
    ["/tasks/task/t1", { meeting: "/meetings/parents", at: "p1" }, "/meetings/parents", { at: "p1" }],
  ])("for a Parent, from %s with %j, is to %s with %j, and says “Meetings”", (from, carried, to, state) => {
    const Where = () => <output>{JSON.stringify(useLocation())}</output>;
    render(
      <MemoryRouter initialEntries={[{ pathname: from, state: carried }]}>
        <AppShell viewer={dana}>
          <Where />
        </AppShell>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Back to Meetings" }));
    expect(JSON.parse(screen.getByRole("status").textContent!)).toMatchObject({ pathname: to, state });
  });

  it("for a Child says nothing of a Parents' Meeting", () => {
    showAt("/meetings/parents");
    expect(screen.queryByRole("link", { name: /^Back to/ })).toBeNull();
    cleanup();
    render(
      <MemoryRouter initialEntries={[{ pathname: "/tasks/task/t1", state: { meeting: "/meetings/parents", at: "p1" } }]}>
        <AppShell viewer={sam}>
          <p>Page</p>
        </AppShell>
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Back to Tasks" })).toHaveAttribute("href", "/tasks");
  });

  it("from a page of Health is to the same Member's, and hands on nothing elsewhere", () => {
    const at = (pathname: string) => (
      <MemoryRouter initialEntries={[{ pathname, state: { whose: "theo" } }]}>
        <AppShell viewer={dana}>
          <Carried />
        </AppShell>
      </MemoryRouter>
    );
    const Carried = () => <output>{JSON.stringify(useLocation())}</output>;
    const back = () => fireEvent.click(screen.getByRole("link", { name: /^Back to/ }));
    render(at("/health/trends"));
    back();
    expect(JSON.parse(screen.getByRole("status").textContent!)).toMatchObject({ pathname: "/health", state: { whose: "theo" } });
    back();
    expect(JSON.parse(screen.getByRole("status").textContent!)).toMatchObject({ pathname: "/more", state: null });
  });

  it("is not on a page with a tab, which shows the Family's name", () => {
    showAt("/chores");
    expect(screen.queryByRole("link", { name: /^Back to/ })).not.toBeInTheDocument();
    expect(screen.getByText("ForteFamily")).toBeInTheDocument();
  });
});

describe("the theme", () => {
  const kept = () => localStorage.getItem("forteFamily.theme");

  it("is the Member's own, kept for the next first paint before the Family has loaded", () => {
    showAt("/", { ...sam, theme: "rooms" });
    expect(kept()).toBe("rooms");
  });

  it("waits for the Family when the Member picked none", () => {
    localStorage.setItem("forteFamily.theme", "rooms");
    showAt("/");
    expect(kept()).toBe("rooms");
    cleanup();
    state.family = { name: "Marlowe Family" };
    showAt("/");
    expect(kept()).toBe("sticker-chart");
  });

  it("is the Family's once a Member signs out, so the next one on this device does not find theirs", async () => {
    state.forget.mockResolvedValue(true);
    state.family = { name: "Marlowe Family", theme: "sticker-chart" };
    showAt("/", { ...sam, theme: "rooms" });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(kept()).toBe("rooms");
    await waitFor(() => expect(state.order).toContain("signOut"));
    expect(kept()).toBe("sticker-chart");
  });

  it("is the Family's as it last came, and never the Member's, when it fails before the sign-out", async () => {
    state.forget.mockResolvedValue(true);
    const at = (viewer: typeof sam) => (
      <MemoryRouter>
        <AppShell viewer={viewer}>
          <p>Page</p>
        </AppShell>
      </MemoryRouter>
    );
    const own = { ...sam, theme: "rooms" };
    state.family = { name: "Marlowe Family", theme: "fridge-door" };
    const { rerender } = render(at(own));
    state.family = { name: "The Marlowes", theme: "family-binder" };
    rerender(at({ ...own }));
    state.family = new Error("Server Error");
    rerender(at({ ...own }));
    expect(screen.getByText("The Marlowes")).toBeInTheDocument();
    expect(kept()).toBe("rooms");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(state.order).toContain("signOut"));
    expect(kept()).toBe("family-binder");
  });

  it("is the first one after a sign-out when the Family's never came", async () => {
    state.forget.mockResolvedValue(true);
    state.family = new Error("Server Error");
    showAt("/", { ...sam, theme: "rooms" });
    expect(kept()).toBe("rooms");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(state.order).toContain("signOut"));
    expect(kept()).toBe("sticker-chart");
  });
});

describe("signing out", () => {
  it("takes the Member's page away at once, before the device or the session is dealt with", async () => {
    let answer = (_: boolean) => {};
    state.forget.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
    showAt("/health");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(document.body.textContent).toBe("Signing out…");
    expect(state.order).toEqual(["forget"]);
    // Not yet: a tab that loads anew now would sign the Member in again.
    expect(localStorage.getItem(SIGNED_OUT_KEY)).toBeNull();
    answer(true);
    await waitFor(() => expect(state.order).toEqual(["forget", "signOut"]));
    expect(localStorage.getItem(SIGNED_OUT_KEY)).not.toBeNull();
    expect(document.body.textContent).toBe("Signing out…");
  });

  it("loads the app anew when there is no session left to end", async () => {
    state.forget.mockResolvedValue(true);
    state.signOut = () => {
      throw new Error("NoSessionError");
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    showAt("/");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(state.order).toEqual(["forget", "signOut", "loadAnew"]));
    expect(localStorage.getItem(SIGNED_OUT_KEY)).not.toBeNull();
    logged.mockRestore();
  });

  it("leaves the browser to ask about what the app does not, such as a Chore on its way", async () => {
    state.forget.mockResolvedValue(true);
    // As the Convex client does while a change is on its way.
    const ask = (event: Event) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    let asked = false;
    state.signOut = () => void (asked = !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
    showAt("/chores");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(state.order).toContain("signOut"));
    window.removeEventListener("beforeunload", ask);
    expect(asked).toBe(true);
  });

  it("turns this device's notifications off before signing out", async () => {
    state.forget.mockResolvedValue(true);
    showAt("/");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(state.order).toEqual(["forget", "signOut"]));
    expect(state.forget).toHaveBeenCalledWith({ endpoint: "https://push.example.org/1" });
  });

  it("signs out even when the device cannot be forgotten", async () => {
    state.forget.mockRejectedValue(new Error("offline"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    showAt("/");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(state.order).toEqual(["forget", "signOut"]));
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("Could not turn this device's notifications off"), expect.any(Error));
    logged.mockRestore();
  });
});
