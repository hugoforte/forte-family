import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetDeviceOnSignOut, keyBytes, SIGN_OUT_WAIT_MS, subscribeDevice } from "./push";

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

describe("forgetDeviceOnSignOut", () => {
  it("drops the browser's subscription only when it was the Member's", async () => {
    const existing = fakeSubscription("https://push.example.org/old", keyBytes(KEY));
    fakeBrowser(existing);
    await forgetDeviceOnSignOut(async () => false);
    expect(existing.unsubscribe).not.toHaveBeenCalled();
    const forget = vi.fn(async () => true);
    await forgetDeviceOnSignOut(forget);
    expect(forget).toHaveBeenCalledWith({ endpoint: "https://push.example.org/old" });
    expect(existing.unsubscribe).toHaveBeenCalled();
  });

  it("gives up waiting on a server that does not answer, as when offline", async () => {
    vi.useFakeTimers();
    try {
      const existing = fakeSubscription("https://push.example.org/old", keyBytes(KEY));
      fakeBrowser(existing);
      const done = forgetDeviceOnSignOut(() => new Promise<boolean>(() => {}));
      const failed = expect(done).rejects.toThrow(`within ${SIGN_OUT_WAIT_MS} ms`);
      await vi.advanceTimersByTimeAsync(SIGN_OUT_WAIT_MS);
      await failed;
      expect(existing.unsubscribe).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
