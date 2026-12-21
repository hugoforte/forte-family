import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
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

const device = (n: number) => ({ endpoint: `https://push.example.org/send/${n}`, p256dh: "B" + "A".repeat(85) + "Q", auth: "a".repeat(21) + "w" });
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
    expect((error as Error).message).toContain('Push "Chore due" failed for 1 of 1 devices: HTTP 403');
    expect((error as Error).message).not.toContain("push.example.org");
    expect(await t.query(internal.push.subscriptionsFor, { memberIds: [childId] })).toHaveLength(1);
  });

  it("sends nothing while push is off", async () => {
    const t = newTest();
    const { asChild, childId } = await familyWithParentAndChild(t);
    await asChild.mutation(api.push.subscribe, device(1));
    await t.action(internal.pushNode.send, { memberIds: [childId], message });
    expect(sent.calls).toEqual([]);
  });
});
