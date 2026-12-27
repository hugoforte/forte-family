import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { MAX_ATTEMPTS, RETRY_AFTER_MS } from "./pushNode";
import { familyWithParentAndChild, newTest } from "./test.setup";

const sent = vi.hoisted(() => ({ calls: [] as { endpoint: string; payload: string; options: unknown }[], status: new Map<string, number>() }));

vi.mock("web-push", () => {
  class WebPushError extends Error {
    constructor(public statusCode: number) {
      super(`HTTP ${statusCode} for the endpoint`);
    }
  }
  return {
    default: {
      WebPushError,
      sendNotification: async (subscription: { endpoint: string }, payload: string, options: unknown) => {
        sent.calls.push({ endpoint: subscription.endpoint, payload, options });
        const status = sent.status.get(subscription.endpoint);
        if (status) throw new WebPushError(status);
      },
    },
  };
});

const device = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, p256dh: "B" + "A".repeat(85) + "Q", auth: "a".repeat(21) + "w" });
const message = { title: "Chore due", body: "Dishes is due now.", url: "/chores" };

function pushOn() {
  vi.stubEnv("VAPID_PUBLIC_KEY", "public-key");
  vi.stubEnv("VAPID_PRIVATE_KEY", "private-key");
  vi.stubEnv("VAPID_SUBJECT", "https://family.example.org");
}

afterEach(() => {
  vi.unstubAllEnvs();
  sent.calls = [];
  sent.status.clear();
});

describe("sending a push", () => {
  it("sends to every device of the Members, signed with the VAPID keys", async () => {
    pushOn();
    const t = newTest();
    const { asChild, childId, parentId } = await familyWithParentAndChild(t);
    await asChild.mutation(api.push.subscribe, device(1));
    await asChild.mutation(api.push.subscribe, device(2));
    await t.action(internal.pushNode.send, { memberIds: [childId, parentId], message });
    expect(sent.calls.map((c) => c.endpoint).sort()).toEqual([device(1).endpoint, device(2).endpoint]);
    expect(JSON.parse(sent.calls[0].payload)).toEqual(message);
    expect(sent.calls[0].options).toMatchObject({ vapidDetails: { subject: "https://family.example.org", publicKey: "public-key", privateKey: "private-key" } });
    // Only a Reminder of a Dose or before an Event wakes a phone that sleeps.
    expect(sent.calls[0].options).not.toHaveProperty("urgency");
  });

  it("sends no empty push: one with nothing to say fails", async () => {
    pushOn();
    const t = newTest();
    const { asChild, childId } = await familyWithParentAndChild(t);
    await asChild.mutation(api.push.subscribe, device(1));
    await expect(t.action(internal.pushNode.send, { memberIds: [childId] })).rejects.toThrow("A push needs a message");
    expect(sent.calls).toEqual([]);
  });

  it("forgets a device the push service says is gone, and fails without naming any device", async () => {
    pushOn();
    const t = newTest();
    const { asChild, childId } = await familyWithParentAndChild(t);
    for (const n of [1, 2, 3]) await asChild.mutation(api.push.subscribe, device(n));
    sent.status.set(device(1).endpoint, 410);
    sent.status.set(device(2).endpoint, 404);
    await t.action(internal.pushNode.send, { memberIds: [childId], message });
    expect((await t.query(internal.push.subscriptionsFor, { memberIds: [childId] })).map((d) => d.endpoint)).toEqual([device(3).endpoint]);

    sent.status.set(device(3).endpoint, 403);
    const error = await t.action(internal.pushNode.send, { memberIds: [childId], message }).catch((err: Error) => err);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("A push failed for 1 of 1 devices on try 1: HTTP 403");
    expect((error as Error).message).not.toContain("fcm.googleapis.com");
    expect((error as Error).message).not.toContain("Chore due");
    expect(await t.query(internal.push.subscriptionsFor, { memberIds: [childId] })).toHaveLength(1);
  });

  it("tries again later, only for the devices a busy or down push service missed", async () => {
    pushOn();
    vi.useFakeTimers();
    try {
      const t = newTest();
      const { asChild, childId } = await familyWithParentAndChild(t);
      for (const n of [1, 2, 3]) await asChild.mutation(api.push.subscribe, device(n));
      sent.status.set(device(1).endpoint, 503);
      sent.status.set(device(2).endpoint, 429);
      await t.action(internal.pushNode.send, { memberIds: [childId], message });
      expect(sent.calls).toHaveLength(3);
      sent.calls = [];
      sent.status.delete(device(2).endpoint);
      // The retries run as scheduled; the last one gives up on device 1 and fails.
      await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS);
      await t.finishInProgressScheduledFunctions();
      expect(sent.calls.map((c) => c.endpoint).sort()).toEqual([device(1).endpoint, device(2).endpoint]);
      sent.calls = [];
      for (let i = 2; i < MAX_ATTEMPTS; i++) {
        await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS * 2 ** (i - 1));
        await t.finishInProgressScheduledFunctions();
      }
      expect(sent.calls.map((c) => c.endpoint)).toEqual(Array(MAX_ATTEMPTS - 2).fill(device(1).endpoint));
      const jobs = await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
      expect(jobs.map((j) => j.state.kind)).toEqual([...Array(MAX_ATTEMPTS - 2).fill("success"), "failed"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never sends to, and forgets, a device saved before its address was refused", async () => {
    pushOn();
    const t = newTest();
    const { asChild, childId } = await familyWithParentAndChild(t);
    await asChild.mutation(api.push.subscribe, device(1));
    await t.run(async (ctx) => {
      await ctx.db.insert("pushSubscriptions", { memberId: childId, ...device(2), endpoint: "https://169.254.169.254;.push.apple.com/latest" });
    });
    await t.action(internal.pushNode.send, { memberIds: [childId], message });
    expect(sent.calls.map((c) => c.endpoint)).toEqual([device(1).endpoint]);
    expect((await t.query(internal.push.subscriptionsFor, { memberIds: [childId] })).map((d) => d.endpoint)).toEqual([device(1).endpoint]);
  });

  it("sends nothing while push is off", async () => {
    const t = newTest();
    const { asChild, childId } = await familyWithParentAndChild(t);
    await asChild.mutation(api.push.subscribe, device(1));
    await t.action(internal.pushNode.send, { memberIds: [childId], message });
    expect(sent.calls).toEqual([]);
  });
});
