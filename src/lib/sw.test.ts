import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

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

  describe("a Reminder before an Event", () => {
    const zone = process.env.TZ;
    afterEach(() => {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    });
    const shown = async (message: object) => {
      const { self, fire } = loadWorker([]);
      await fire("push", { data: { json: () => message } });
      const [title, { body, tag }] = self.registration.showNotification.mock.calls[0] as unknown as [string, { body: string; tag?: string }];
      return { title, body: body.replace(/\s/g, " "), tag };
    };
    const push = (at: unknown, body: unknown = "Something on the Calendar at {time}") => ({ title: "ForteFamily", body: "Something on the Calendar soon.", url: "/calendar/event/e1", timed: { body, at }, tag: "r1" });

    it.each([
      ["America/Chicago", Date.UTC(2027, 0, 4, 22, 30), "4:30 PM"],
      // Where the Member is, whatever the zone of the calendar.
      ["Europe/Stockholm", Date.UTC(2027, 0, 4, 22, 30), "11:30 PM"],
      ["Asia/Kolkata", Date.UTC(2027, 0, 4, 22, 30), "4:00 AM"],
      // The clocks go forward on March 14, 2027, and back on November 7.
      ["America/Chicago", Date.UTC(2027, 2, 14, 7, 30), "1:30 AM"],
      ["America/Chicago", Date.UTC(2027, 2, 14, 8, 30), "3:30 AM"],
      ["America/Chicago", Date.UTC(2027, 10, 7, 6, 30), "1:30 AM"],
      ["America/Chicago", Date.UTC(2027, 10, 7, 7, 30), "1:30 AM"],
      ["America/Chicago", Date.UTC(2027, 10, 7, 8, 30), "2:30 AM"],
    ])("in %s says the time by the clock there", async (there, at, time) => {
      process.env.TZ = there;
      expect(await shown(push(at))).toEqual({ title: "ForteFamily", body: `Something on the Calendar at ${time}`, tag: "r1" });
    });

    it("says no time where it has none that it can read", async () => {
      for (const message of [push("soon"), push(undefined), push(1, null), { ...push(1), timed: null }]) expect((await shown(message)).body).toBe("Something on the Calendar soon.");
    });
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
