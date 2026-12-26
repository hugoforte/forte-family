import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Each test loads the module anew, as a page does.
async function load() {
  vi.resetModules();
  const module = await import("./signedOut");
  return { ...module, page: renderHook(() => module.useSignedOutSince()) };
}

const otherTab = (key: string | null) => act(() => void window.dispatchEvent(new StorageEvent("storage", { key })));
const shown = (persisted: boolean) =>
  act(() => {
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
  });

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ now: Date.UTC(2026, 0, 15) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a page after someone signed out on this device", () => {
  it("knows it at once in another tab", async () => {
    const { rememberSignOut, page, SIGNED_OUT_KEY } = await load();
    otherTab(SIGNED_OUT_KEY);
    expect(page.result.current).toBe(false);
    rememberSignOut();
    otherTab("forteFamily.theme");
    expect(page.result.current).toBe(false);
    otherTab(SIGNED_OUT_KEY);
    expect(page.result.current).toBe(true);
  });

  it("knows it when the browser brings the page back whole", async () => {
    const { rememberSignOut, page } = await load();
    shown(true);
    expect(page.result.current).toBe(false);
    rememberSignOut();
    page.rerender();
    // The page they signed out on, on its way out.
    expect(page.result.current).toBe(false);
    shown(false);
    expect(page.result.current).toBe(false);
    shown(true);
    expect(page.result.current).toBe(true);
  });

  it("forgets it on a page that loads after it", async () => {
    (await load()).rememberSignOut();
    const { page, SIGNED_OUT_KEY } = await load();
    otherTab(SIGNED_OUT_KEY);
    shown(true);
    expect(page.result.current).toBe(false);
  });

  it("keeps a time, and nothing of the Member", async () => {
    const { rememberSignOut, SIGNED_OUT_KEY } = await load();
    rememberSignOut();
    expect(Object.keys(localStorage)).toEqual([SIGNED_OUT_KEY]);
    expect(localStorage.getItem(SIGNED_OUT_KEY)).toBe(String(Date.UTC(2026, 0, 15)));
  });

  const block = (what: "getItem" | "setItem") =>
    vi.spyOn(Storage.prototype, what).mockImplementation(() => {
      throw new Error("blocked");
    });

  it("knows it at once in another tab, also when the device cannot keep it", async () => {
    vi.useRealTimers();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const other = await load();
    const { rememberSignOut, page } = await load();
    block("setItem");
    rememberSignOut();
    await waitFor(() => expect(other.page.result.current).toBe(true));
    // The page they signed out on is on its way to the sign-in service.
    expect(page.result.current).toBe(false);
    expect(logged).toHaveBeenCalledOnce();
  });

  it("loads anew without the browser asking first", async () => {
    // jsdom says that it cannot load a page.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { loadAnew } = await load();
    const ask = (event: Event) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(leaves()).toBe(false);
    loadAnew();
    expect(leaves()).toBe(true);
    window.removeEventListener("beforeunload", ask);
  });

  it("loads anew when brought back whole, if the device does not let it look", async () => {
    const { page } = await load();
    block("getItem");
    shown(false);
    expect(page.result.current).toBe(false);
    shown(true);
    expect(page.result.current).toBe(true);
    // The page that loads then stays: only one brought back whole is in doubt.
    const again = await load();
    shown(false);
    expect(again.page.result.current).toBe(false);
  });
});
