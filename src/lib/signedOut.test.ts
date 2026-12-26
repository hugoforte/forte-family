import { act, cleanup, renderHook } from "@testing-library/react";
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

  it("goes on without storage", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { rememberSignOut, page } = await load();
    rememberSignOut();
    shown(true);
    expect(page.result.current).toBe(false);
    expect(logged).toHaveBeenCalledOnce();
  });
});
