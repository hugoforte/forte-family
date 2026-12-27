import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

// Runs public/sw.js against a stand-in for the worker's global scope.
type Handler = (event: Record<string, unknown>) => void;

function loadWorker(windows: { url: string; focus: () => Promise<unknown>; navigate: (url: string) => Promise<unknown> }[]) {
  const handlers: Record<string, Handler> = {};
  const self = {
    location: new URL("https://family.example.org/sw.js"),
    addEventListener: (type: string, handler: Handler) => (handlers[type] = handler),
    registration: { showNotification: vi.fn(async () => {}), pushManager: { subscribe: vi.fn(async (options: unknown) => ({ options })) } },
    clients: { matchAll: vi.fn(async () => windows), openWindow: vi.fn(async () => null), claim: vi.fn(async () => {}) },
  };
  new Function("self", readFileSync("public/sw.js", "utf8"))(self);
  async function fire(type: string, event: Record<string, unknown>) {
    let work: Promise<unknown> = Promise.resolve();
    handlers[type]({ ...event, waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  }
  return { self, fire };
}

const click = (url: unknown) => ({ notification: { close: () => {}, data: { url } } });

describe("the service worker", () => {
  it("subscribes again with the same key when the browser drops the subscription", async () => {
    const key = new Uint8Array([1, 2, 3]).buffer;
    const { self, fire } = loadWorker([]);
    await fire("pushsubscriptionchange", { oldSubscription: { options: { applicationServerKey: key } }, newSubscription: null });
    expect(self.registration.pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: key });
  });

  it("leaves a subscription the browser renewed itself", async () => {
    const { self, fire } = loadWorker([]);
    await fire("pushsubscriptionchange", { oldSubscription: { options: { applicationServerKey: new Uint8Array([1]).buffer } }, newSubscription: {} });
    expect(self.registration.pushManager.subscribe).not.toHaveBeenCalled();
  });

  it("does nothing without the old subscription's key", async () => {
    const { self, fire } = loadWorker([]);
    await fire("pushsubscriptionchange", { oldSubscription: null, newSubscription: null });
    await fire("pushsubscriptionchange", { oldSubscription: { options: null }, newSubscription: null });
    await fire("pushsubscriptionchange", { oldSubscription: { options: { applicationServerKey: null } }, newSubscription: null });
    expect(self.registration.pushManager.subscribe).not.toHaveBeenCalled();
  });

  it("logs a failed subscribe rather than leaving it unhandled", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { self, fire } = loadWorker([]);
      const failure = new Error("permission revoked");
      self.registration.pushManager.subscribe.mockRejectedValueOnce(failure);
      await fire("pushsubscriptionchange", { oldSubscription: { options: { applicationServerKey: new Uint8Array([1]).buffer } }, newSubscription: null });
      expect(logged).toHaveBeenCalledWith("Could not subscribe this device again", failure);
    } finally {
      logged.mockRestore();
    }
  });

  it("shows a push as a notification that remembers its page", async () => {
    const { self, fire } = loadWorker([]);
    await fire("push", { data: { json: () => ({ title: "Chore due", body: "Dishes is due now.", url: "/chores" }) } });
    expect(self.registration.showNotification).toHaveBeenCalledWith("Chore due", {
      body: "Dishes is due now.",
      icon: "/apple-touch-icon.png",
      data: { url: "https://family.example.org/chores" },
    });
  });

  it("shows a second copy in the place of the first, by the tag that both have", async () => {
    const { self, fire } = loadWorker([]);
    await fire("push", { data: { json: () => ({ title: "A Task is due", body: "Open the app to see it.", url: "/tasks", tag: "tasks-due-1" }) } });
    expect(self.registration.showNotification).toHaveBeenCalledWith("A Task is due", expect.objectContaining({ tag: "tasks-due-1" }));
  });

  it("opens only this app's pages, whatever the url says", async () => {
    for (const url of ["https://evil.example/x", "//evil.example/x", "/\\evil.example/x", "javascript:alert(1)", 42]) {
      const { self, fire } = loadWorker([]);
      await fire("notificationclick", click(url));
      expect(self.clients.openWindow).toHaveBeenCalledWith("https://family.example.org/");
    }
  });

  it("moves an open window to the page, or opens one when it cannot", async () => {
    const focused = vi.fn(async () => {});
    const moved = { focus: focused };
    const open = { url: "https://family.example.org/", focus: vi.fn(), navigate: vi.fn(async () => moved) };
    const { self, fire } = loadWorker([open]);
    await fire("notificationclick", click("/chores"));
    expect(open.navigate).toHaveBeenCalledWith("https://family.example.org/chores");
    expect(focused).toHaveBeenCalled();
    expect(self.clients.openWindow).not.toHaveBeenCalled();

    const uncontrolled = { url: "https://family.example.org/", focus: vi.fn(), navigate: vi.fn(async () => Promise.reject(new TypeError("not controlled"))) };
    const second = loadWorker([uncontrolled]);
    await second.fire("notificationclick", click("/chores"));
    expect(second.self.clients.openWindow).toHaveBeenCalledWith("https://family.example.org/chores");
  });

  it("takes over open pages when it starts", async () => {
    const { self, fire } = loadWorker([]);
    await fire("activate", {});
    expect(self.clients.claim).toHaveBeenCalled();
  });
});
