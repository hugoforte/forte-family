import { act, renderHook } from "@testing-library/react";
import { ConvexReactClient } from "convex/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { HEAR_MS } from "./pageClient";

// The real Convex client, up to where it would put a change on its way.
const sent = vi.fn(async (): Promise<unknown> => "done");

async function openPage() {
  vi.resetModules();
  const { ofThisPage } = await import("./pageClient");
  const signedOut = await import("./signedOut");
  const client = ofThisPage(new ConvexReactClient("https://made-up.convex.cloud"));
  return { ...signedOut, change: () => client.mutation(api.chores.remove, { choreId: "c" as never, version: 1 }), act: () => client.action(api.members.linkCurrentMember, {}) };
}

beforeEach(() => {
  localStorage.clear();
  sent.mockClear();
  vi.spyOn(ConvexReactClient.prototype, "mutation").mockImplementation(sent);
  vi.spyOn(ConvexReactClient.prototype, "action").mockImplementation(sent);
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("a page makes the changes of its Member, with what they are about, and gives back what came of them", async () => {
  const page = await openPage();
  expect(await page.change()).toBe("done");
  expect(sent).toHaveBeenLastCalledWith(api.chores.remove, { choreId: "c", version: 1 });
  expect(await page.act()).toBe("done");
  expect(sent).toHaveBeenCalledTimes(2);
});

it("a page makes no change once its Member signed out in another tab, though it did not hear of it yet, and hides itself", async () => {
  const page = await openPage();
  const { result } = renderHook(() => page.useSignedOutSince());
  localStorage.setItem(page.SIGNED_OUT_KEY, "1");
  expect(result.current).toBe(false);
  await act(async () => await expect(page.change()).rejects.toThrow("signed out"));
  expect(result.current).toBe(true);
  await expect(page.act()).rejects.toThrow("signed out");
  expect(sent).not.toHaveBeenCalled();
});

describe("a change after a yes to a question of the browser", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.confirm = () => true;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is not made when the page hears only then that its Member signed out meanwhile", async () => {
    const page = await openPage();
    expect(window.confirm("Delete it?")).toBe(true);
    const refused = expect(page.change()).rejects.toThrow("signed out");
    // What happened while the question was open comes to the page after it.
    await vi.advanceTimersByTimeAsync(HEAR_MS - 1);
    localStorage.setItem(page.SIGNED_OUT_KEY, "1");
    await vi.advanceTimersByTimeAsync(1);
    await refused;
    expect(sent).not.toHaveBeenCalled();
  });

  it("is made a moment later when nobody signed out, and the next one at once", async () => {
    const page = await openPage();
    window.confirm("Delete it?");
    const made = page.change();
    expect(sent).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(HEAR_MS);
    expect(await made).toBe("done");
    void page.change();
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it("waits for the last of two questions", async () => {
    const page = await openPage();
    window.confirm("Delete it?");
    await vi.advanceTimersByTimeAsync(HEAR_MS / 2);
    window.confirm("For good?");
    await vi.advanceTimersByTimeAsync(HEAR_MS / 2);
    const made = page.change();
    expect(sent).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(HEAR_MS / 2);
    expect(await made).toBe("done");
  });

  it("is no yes after a no", async () => {
    window.confirm = () => false;
    await openPage();
    expect(window.confirm("Delete it?")).toBe(false);
  });
});

it("a page makes no change once someone else signed in on the device", async () => {
  const page = await openPage();
  page.endPage();
  await expect(page.change()).rejects.toThrow("signed out");
  expect(sent).not.toHaveBeenCalled();
});

it("whoever is in after a sign-out makes changes as before", async () => {
  localStorage.setItem((await openPage()).SIGNED_OUT_KEY, "1");
  expect(await (await openPage()).change()).toBe("done");
});

it("a device that does not let the page look holds no change up", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  expect(await (await openPage()).change()).toBe("done");
  vi.mocked(Storage.prototype.getItem).mockRestore();
  localStorage.setItem("forteFamily.signedOut", "1");
  const page = await openPage();
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  expect(await page.change()).toBe("done");
});
