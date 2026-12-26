import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { StrictMode, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_IDS } from "../../convex/lib/themes";

// The backend: what it has, and what it does with a change.
const backend = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let saved = { own: undefined as string | undefined, family: undefined as string | undefined };
  return {
    calls: [] as [string, unknown][],
    answer: (async () => null) as () => Promise<unknown>,
    get: () => saved,
    set: (change: Partial<typeof saved>) => {
      saved = { ...saved, ...change };
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

vi.mock("convex/react", () => ({
  useQuery: () => ({ name: "Marlowe Family", theme: useSyncExternalStore(backend.subscribe, backend.get).family }),
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) => async (args: { theme: string | null }) => {
    const name = getFunctionName(mutation);
    backend.calls.push([name, args]);
    await backend.answer();
    backend.set(name === "family:setTheme" ? { family: args.theme! } : { own: args.theme ?? undefined });
  },
}));

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { ThemeSync } from "../design/ThemeSync";
import { THEMES } from "../design/themes";
import { MODE_KEY, THEME_KEY } from "../lib/look";
import { Theme } from "./Theme";

const dana = { _id: "dana" as Id<"members">, name: "Dana Marlowe", role: "parent" } as Doc<"members">;
const theo = { _id: "theo" as Id<"members">, name: "Theo Marlowe", role: "child" } as Doc<"members">;

// The page as the app shows it: the Member and the theme come from the backend.
function App({ viewer, away }: { viewer: Doc<"members">; away: boolean }) {
  const { own, family } = useSyncExternalStore(backend.subscribe, backend.get);
  return (
    <>
      <ThemeSync own={own} family={{ theme: family }} />
      {away ? <p>Another page</p> : <Theme viewer={{ ...viewer, theme: own }} />}
    </>
  );
}
const show = (viewer = theo) => {
  const page = (away: boolean) => (
    <StrictMode>
      <App viewer={viewer} away={away} />
    </StrictMode>
  );
  const { rerender } = render(page(false));
  return { leave: () => rerender(page(true)) };
};

const look = { theme: undefined as string | undefined, mode: undefined as string | undefined };
const group = (name: string) => screen.getByRole("group", { name });
const choice = (name: string, of = "Your theme") => within(group(of)).getByRole("radio", { name });
const chosen = (of: string) => within(group(of)).getAllByRole<HTMLInputElement>("radio").filter((radio) => radio.checked).map((radio) => radio.getAttribute("aria-label") ?? radio.labels?.[0].textContent);
const never = () => new Promise<never>(() => {});

beforeEach(() => {
  window.showLook = (change) => void Object.assign(look, change);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  backend.calls = [];
  backend.answer = async () => null;
  backend.set({ own: undefined, family: undefined });
});

describe("a Member's own theme", () => {
  it("is the Family's until they pick one, and changes the page at once", async () => {
    backend.set({ family: "rooms" });
    show();
    expect(choice("The Family's theme")).toBeChecked();
    expect(choice("The Family's theme")).toHaveAccessibleDescription(/^Rooms now/);
    expect(look.theme).toBe("rooms");

    let save = () => {};
    backend.answer = () => new Promise((resolve) => (save = () => resolve(null)));
    fireEvent.click(choice("Sticker Chart"));
    expect(look.theme).toBe("sticker-chart");
    expect(choice("Sticker Chart")).toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("Saving…");
    // The device keeps what is saved, not what is tried.
    expect(localStorage.getItem(THEME_KEY)).toBe("rooms");

    save();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Your theme is Sticker Chart."));
    expect(backend.calls).toEqual([["members:setTheme", { theme: "sticker-chart" }]]);
    expect(look.theme).toBe("sticker-chart");
    expect(localStorage.getItem(THEME_KEY)).toBe("sticker-chart");
  });

  it("goes back to the Family's", async () => {
    backend.set({ own: "rooms" });
    show();
    fireEvent.click(choice("The Family's theme"));
    expect(look.theme).toBe("sticker-chart");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("You have the Family's theme, Sticker Chart."));
    expect(backend.calls).toEqual([["members:setTheme", { theme: null }]]);
  });

  it("goes back to what was saved when the backend refuses, and says so", async () => {
    show();
    backend.answer = async () => {
      throw new ConvexError("Themes are closed today");
    };
    fireEvent.click(choice("Rooms"));
    expect(look.theme).toBe("rooms");
    expect(await screen.findByRole("alert")).toHaveTextContent("Your theme was not saved. Themes are closed today");
    expect(screen.queryByRole("status")).toBeNull();
    expect(choice("The Family's theme")).toBeChecked();
    expect(look.theme).toBe("sticker-chart");
    expect(localStorage.getItem(THEME_KEY)).toBe("sticker-chart");
  });

  it("says it is not saved yet while the device is offline, and leaving the page shows what is saved", async () => {
    vi.useFakeTimers();
    const { leave } = show();
    backend.answer = never;
    fireEvent.click(choice("Rooms"));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(screen.getByRole("status")).toHaveTextContent("Not saved yet.");
    expect(look.theme).toBe("rooms");
    leave();
    expect(look.theme).toBe("sticker-chart");
    expect(localStorage.getItem(THEME_KEY)).toBe("sticker-chart");
  });

  it("is the last one picked when a slow save is overtaken", async () => {
    show();
    const saves: (() => void)[] = [];
    backend.answer = () => new Promise((resolve) => void saves.push(() => resolve(null)));
    fireEvent.click(choice("Rooms"));
    fireEvent.click(choice("Sticker Chart"));
    await act(async () => saves[0]());
    // The first save is in, and the second is still what the Member wants.
    expect(choice("Sticker Chart")).toBeChecked();
    expect(look.theme).toBe("sticker-chart");
    expect(screen.getByRole("status")).toHaveTextContent("Saving…");
    await act(async () => saves[1]());
    expect(screen.getByRole("status")).toHaveTextContent("Your theme is Sticker Chart.");
    expect(look.theme).toBe("sticker-chart");
  });

  it("follows a change made on another device", () => {
    show();
    act(() => backend.set({ own: "rooms" }));
    expect(choice("Rooms")).toBeChecked();
    expect(look.theme).toBe("rooms");
    expect(localStorage.getItem(THEME_KEY)).toBe("rooms");
  });

  it("reads a theme this version does not know as not picked", () => {
    backend.set({ own: "treehouse", family: "treehouse" });
    show();
    expect(choice("The Family's theme")).toBeChecked();
    expect(look.theme).toBe("sticker-chart");
  });

  it("is one group of radio buttons, each with its picture and what it is", () => {
    show();
    expect(within(group("Your theme")).getAllByRole("radio")).toHaveLength(THEME_IDS.length + 1);
    expect(new Set(within(group("Your theme")).getAllByRole<HTMLInputElement>("radio").map((radio) => radio.name)).size).toBe(1);
    expect(choice("Rooms")).toHaveAccessibleDescription("The app as a house: each Area is a room with its own color and sign.");
    // Two pictures for each theme, light and dark, which a screen reader skips.
    const pictures = [...group("Your theme").querySelectorAll("img")];
    expect(pictures).toHaveLength(2 * THEME_IDS.length);
    for (const picture of pictures) expect([picture.alt, picture.getAttribute("loading")]).toEqual(["", "lazy"]);
  });
});

describe.each(THEME_IDS)("the theme %s", (id) => {
  const { name } = THEMES[id];
  // From another one, so that each is a change.
  const before = THEME_IDS.find((other) => other !== id)!;

  it("is saved for the Member who picks it", async () => {
    backend.set({ own: before, family: before });
    show();
    fireEvent.click(choice(name));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(`Your theme is ${name}.`));
    expect(backend.calls).toEqual([["members:setTheme", { theme: id }]]);
    expect(choice(name)).toBeChecked();
    expect(look.theme).toBe(id);
  });

  it("is saved for the Family when a Parent picks it", async () => {
    backend.set({ family: before });
    show(dana);
    fireEvent.click(choice(name, "The Family's theme"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(`The Family's theme is ${name}.`));
    expect(backend.calls).toEqual([["family:setTheme", { theme: id }]]);
    expect(chosen("The Family's theme")).toEqual([name]);
    expect(look.theme).toBe(id);
  });
});

describe("light or dark", () => {
  it("is as the device until it is set, for this device alone", () => {
    show();
    expect(chosen("Light or dark")).toEqual(["Auto"]);
    fireEvent.click(choice("Dark", "Light or dark"));
    expect(look.mode).toBe("dark");
    expect(localStorage.getItem(MODE_KEY)).toBe("dark");
    expect(chosen("Light or dark")).toEqual(["Dark"]);
    expect(backend.calls).toEqual([]);
    fireEvent.click(choice("Auto", "Light or dark"));
    expect(look.mode).toBe("device");
  });

  it("follows another tab of this browser", () => {
    show();
    localStorage.setItem(MODE_KEY, "dark");
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: MODE_KEY, newValue: "dark" })));
    expect(chosen("Light or dark")).toEqual(["Dark"]);
    expect(look.mode).toBe("dark");
  });

  it("says so when the browser keeps nothing", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    show();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is blocked", "SecurityError");
    });
    fireEvent.click(choice("Dark", "Light or dark"));
    expect(look.mode).toBe("dark");
    expect(chosen("Light or dark")).toEqual(["Dark"]);
    expect(screen.getByRole("alert")).toHaveTextContent("This browser keeps nothing");
  });
});

describe("the Family's theme", () => {
  it("is not offered to a Child", () => {
    show(theo);
    expect(screen.queryByRole("group", { name: "The Family's theme" })).toBeNull();
  });

  it("is set by a Parent, and changes a Parent's own page only while they have it", async () => {
    show(dana);
    expect(chosen("The Family's theme")).toEqual(["Sticker Chart"]);
    fireEvent.click(choice("Rooms", "The Family's theme"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("The Family's theme is Rooms."));
    expect(backend.calls).toEqual([["family:setTheme", { theme: "rooms" }]]);
    expect(look.theme).toBe("rooms");

    act(() => backend.set({ own: "rooms" }));
    fireEvent.click(choice("Sticker Chart", "The Family's theme"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("The Family's theme is Sticker Chart."));
    expect(look.theme).toBe("rooms");
  });

  it("is named as it is now in what the page said before", async () => {
    backend.set({ own: "rooms" });
    show(dana);
    const said = () => screen.queryAllByRole("status").map((status) => status.textContent);
    fireEvent.click(choice("The Family's theme"));
    await waitFor(() => expect(said()).toEqual(["You have the Family's theme, Sticker Chart."]));
    fireEvent.click(choice("Rooms", "The Family's theme"));
    await waitFor(() => expect(said()).toEqual(["You have the Family's theme, Rooms.", "The Family's theme is Rooms."]));
    // The other Parent sets it back, and this Member picks one on their phone.
    act(() => backend.set({ family: "sticker-chart" }));
    expect(said()).toEqual(["You have the Family's theme, Sticker Chart."]);
    act(() => backend.set({ own: "rooms" }));
    expect(said()).toEqual([]);
  });

  it("stays as it was when the backend refuses", async () => {
    show(dana);
    backend.answer = async () => {
      throw new Error("Server Error");
    };
    fireEvent.click(choice("Rooms", "The Family's theme"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The Family's theme was not saved. Something went wrong. Try again.");
    expect(chosen("The Family's theme")).toEqual(["Sticker Chart"]);
  });
});
