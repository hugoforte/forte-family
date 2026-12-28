import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetDeviceOnSignOut, keyBytes, rememberDeviceOwner, SIGN_OUT_WAIT_MS, subscribeDevice, syncDevice } from "./push";

const KEY = "AQID_-8";

function fakeSubscription(endpoint: string, key: Uint8Array) {
  return {
    endpoint,
    options: { applicationServerKey: key.buffer },
    toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
    unsubscribe: vi.fn(async () => true),
  };
}

function fakeBrowser(existing: ReturnType<typeof fakeSubscription> | null) {
  const pushManager = {
    getSubscription: vi.fn(async () => existing),
    subscribe: vi.fn(async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => fakeSubscription("https://push.example.org/new", applicationServerKey)),
  };
  const registration = { pushManager };
  vi.stubGlobal("navigator", {
    serviceWorker: { register: vi.fn(async () => registration), ready: Promise.resolve(registration), getRegistration: vi.fn(async () => registration) },
  });
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { requestPermission: async () => "granted" });
  return pushManager;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("keyBytes", () => {
  it("reads a base64url key, padded or not, into its bytes", () => {
    expect([...keyBytes("AQID_-8")]).toEqual([1, 2, 3, 255, 239]);
    expect([...keyBytes("AQID_-8=")]).toEqual([1, 2, 3, 255, 239]);
    expect(keyBytes("BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U")).toHaveLength(65);
  });
});

describe("subscribeDevice", () => {
  it("keeps a subscription made for the same keys", async () => {
    const existing = fakeSubscription("https://push.example.org/old", keyBytes(KEY));
    const pushManager = fakeBrowser(existing);
    expect((await subscribeDevice(KEY)).endpoint).toBe("https://push.example.org/old");
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });

  it("replaces a subscription made for keys rotated since", async () => {
    const existing = fakeSubscription("https://push.example.org/old", keyBytes("BAUG"));
    const pushManager = fakeBrowser(existing);
    expect((await subscribeDevice(KEY)).endpoint).toBe("https://push.example.org/new");
    expect(existing.unsubscribe).toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: keyBytes(KEY) });
  });
});

describe("syncDevice", () => {
  const permission = (value: string) => vi.stubGlobal("Notification", { permission: value, requestPermission: async () => value });
  const ME = "member-me";

  afterEach(() => localStorage.clear());

  it("tells the server the device's subscription, as the browser may have renewed it", async () => {
    rememberDeviceOwner(ME);
    const existing = fakeSubscription("https://push.example.org/renewed", keyBytes(KEY));
    const pushManager = fakeBrowser(existing);
    permission("granted");
    const renew = vi.fn(async () => true);
    await syncDevice(ME, KEY, renew);
    expect(renew).toHaveBeenCalledWith({ endpoint: "https://push.example.org/renewed", p256dh: "p", auth: "a", mayAdd: true });
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });

  it("moves a subscription made for rotated keys to the current ones, and has the server drop the old one", async () => {
    rememberDeviceOwner(ME);
    const existing = fakeSubscription("https://push.example.org/old", keyBytes("BAUG"));
    const pushManager = fakeBrowser(existing);
    permission("granted");
    const renew = vi.fn(async () => true);
    await syncDevice(ME, KEY, renew);
    expect(existing.unsubscribe).toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: keyBytes(KEY) });
    expect(renew).toHaveBeenCalledWith(expect.objectContaining({ endpoint: "https://push.example.org/new", mayAdd: true, replaces: "https://push.example.org/old" }));
  });

  it("leaves alone a device another Member turned on", async () => {
    rememberDeviceOwner("member-other");
    const renew = vi.fn(async () => true);
    for (const key of [KEY, "BAUG"]) {
      const existing = fakeSubscription("https://push.example.org/old", keyBytes(key));
      const pushManager = fakeBrowser(existing);
      permission("granted");
      await syncDevice(ME, KEY, renew);
      expect(existing.unsubscribe).not.toHaveBeenCalled();
      expect(pushManager.subscribe).not.toHaveBeenCalled();
    }
    expect(renew).not.toHaveBeenCalled();
    expect(localStorage.getItem("forteFamily.pushOwner")).toBe("member-other");
  });

  it("only asks the server about a device with no owner on record, never adds it, and adopts it if the server says it is ours", async () => {
    const existing = fakeSubscription("https://push.example.org/old", keyBytes(KEY));
    fakeBrowser(existing);
    permission("granted");
    await syncDevice(ME, KEY, vi.fn(async () => false));
    expect(localStorage.getItem("forteFamily.pushOwner")).toBeNull();
    const renew = vi.fn(async () => true);
    await syncDevice(ME, KEY, renew);
    expect(renew).toHaveBeenCalledWith(expect.objectContaining({ mayAdd: false }));
    expect(localStorage.getItem("forteFamily.pushOwner")).toBe(ME);
  });

  it("never drops a subscription for rotated keys when no owner is on record", async () => {
    const existing = fakeSubscription("https://push.example.org/old", keyBytes("BAUG"));
    const pushManager = fakeBrowser(existing);
    permission("granted");
    const renew = vi.fn(async () => true);
    await syncDevice(ME, KEY, renew);
    expect(existing.unsubscribe).not.toHaveBeenCalled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(renew).not.toHaveBeenCalled();
  });

  it("forgets the owner record when the server no longer has the device as ours", async () => {
    rememberDeviceOwner(ME);
    fakeBrowser(fakeSubscription("https://push.example.org/old", keyBytes(KEY)));
    permission("granted");
    await syncDevice(ME, KEY, vi.fn(async () => false));
    expect(localStorage.getItem("forteFamily.pushOwner")).toBeNull();
  });

  it("does nothing on a device with no subscription", async () => {
    rememberDeviceOwner(ME);
    fakeBrowser(null);
    permission("granted");
    const renew = vi.fn(async () => true);
    await syncDevice(ME, KEY, renew);
    expect(renew).not.toHaveBeenCalled();
  });

  it("does nothing where notifications are not allowed, and never asks", async () => {
    rememberDeviceOwner(ME);
    const pushManager = fakeBrowser(fakeSubscription("https://push.example.org/old", keyBytes(KEY)));
    const ask = vi.fn(async () => "granted");
    vi.stubGlobal("Notification", { permission: "default", requestPermission: ask });
    const renew = vi.fn(async () => true);
    await syncDevice(ME, KEY, renew);
    expect(renew).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });
});

describe("forgetDeviceOnSignOut", () => {
  afterEach(() => localStorage.clear());

  it("forgets who turned notifications on here before telling the server", async () => {
    rememberDeviceOwner("member-me");
    fakeBrowser(fakeSubscription("https://push.example.org/old", keyBytes(KEY)));
    const forget = vi.fn(async () => {
      expect(localStorage.getItem("forteFamily.pushOwner")).toBeNull();
      return true;
    });
    await forgetDeviceOnSignOut("member-me", forget);
    expect(forget).toHaveBeenCalled();
  });

  it("drops the browser's subscription only when it was the Member's", async () => {
    const existing = fakeSubscription("https://push.example.org/old", keyBytes(KEY));
    fakeBrowser(existing);
    await forgetDeviceOnSignOut("member-me", async () => false);
    expect(existing.unsubscribe).not.toHaveBeenCalled();
    const forget = vi.fn(async () => true);
    await forgetDeviceOnSignOut("member-me", forget);
    expect(forget).toHaveBeenCalledWith({ endpoint: "https://push.example.org/old" });
    expect(existing.unsubscribe).toHaveBeenCalled();
  });

  // The server goes on sending what is for the Member who left, and whoever is
  // next would read it.
  it.each([
    ["drops the subscription that the Member turned on here", "member-me", 1],
    ["leaves one alone that another Member turned on here", "member-theo", 0],
    ["leaves one alone when the device does not say whose it is", null, 0],
  ])("%s, when the server does not hear of it, and does not wait for the browser", async (_, owner, times) => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      localStorage.clear();
      if (owner) rememberDeviceOwner(owner);
      const existing = fakeSubscription("https://push.example.org/old", keyBytes(KEY));
      existing.unsubscribe.mockReturnValue(new Promise(() => {}));
      fakeBrowser(existing);
      const failed = expect(forgetDeviceOnSignOut("member-me", () => new Promise<boolean>(() => {}))).rejects.toThrow(`within ${SIGN_OUT_WAIT_MS} ms`);
      await vi.advanceTimersByTimeAsync(SIGN_OUT_WAIT_MS);
      await failed;
      expect(existing.unsubscribe).toHaveBeenCalledTimes(times);
      expect(localStorage.getItem("forteFamily.pushOwner")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // Another tab may turn them on while this one waits for the server.
  it.each([
    ["leaves the subscription to another Member who turned notifications on meanwhile", "member-theo", "fails", 0],
    ["leaves the subscription to another Member who turned notifications on meanwhile", "member-theo", "hears of it", 0],
    ["drops it when the Member who leaves turned them on again meanwhile", "member-me", "fails", 1],
    ["drops it when the Member who leaves turned them on again meanwhile", "member-me", "hears of it", 1],
  ])("%s (%s), when the server %s", async (_, next, how, times) => {
    localStorage.clear();
    rememberDeviceOwner("member-me");
    const existing = fakeSubscription("https://push.example.org/old", keyBytes(KEY));
    fakeBrowser(existing);
    const done = forgetDeviceOnSignOut("member-me", async () => {
      rememberDeviceOwner(next);
      if (how === "fails") throw new Error("no answer");
      return true;
    });
    await (how === "fails" ? expect(done).rejects.toThrow("no answer") : done);
    expect(existing.unsubscribe).toHaveBeenCalledTimes(times);
    expect(localStorage.getItem("forteFamily.pushOwner")).toBe(times ? null : next);
  });

  it("gives up waiting on a server that does not answer, as when offline", async () => {
    vi.useFakeTimers();
    try {
      const existing = fakeSubscription("https://push.example.org/old", keyBytes(KEY));
      fakeBrowser(existing);
      const done = forgetDeviceOnSignOut("member-me", () => new Promise<boolean>(() => {}));
      const failed = expect(done).rejects.toThrow(`within ${SIGN_OUT_WAIT_MS} ms`);
      await vi.advanceTimersByTimeAsync(SIGN_OUT_WAIT_MS);
      await failed;
      expect(existing.unsubscribe).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
