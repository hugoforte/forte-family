import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { familyWithParentAndChild, newTest } from "./test.setup";
import { changePoints } from "./lib/points";
import { MAX_DEVICES } from "./lib/notify";

const HOUR = 60 * 60 * 1000;
// Keys of the lengths RFC 8291 gives: 65 bytes and 16 bytes, base64url.
const device = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, p256dh: "B" + "A".repeat(85) + "Q", auth: "a".repeat(21) + "w" });

function pushOn() {
  vi.stubEnv("VAPID_PUBLIC_KEY", "public-key");
  vi.stubEnv("VAPID_PRIVATE_KEY", "private-key");
  vi.stubEnv("VAPID_SUBJECT", "mailto:parents@example.org");
}

async function setup() {
  const t = newTest();
  return { t, ...(await familyWithParentAndChild(t)) };
}

type T = Awaited<ReturnType<typeof setup>>["t"];

async function reminders(t: T) {
  return await t.run(async (ctx) => ctx.db.query("reminders").collect());
}

// The pushes scheduled so far, as who they go to and what they say.
async function pushes(t: T) {
  const jobs = await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return jobs
    .filter((j) => j.name.startsWith("pushNode") && j.state.kind === "pending")
    .map((j) => j.args[0] as { memberIds: Id<"members">[]; message: { title: string; body: string; url: string } });
}

async function onlyChore(t: T) {
  const chores = await t.run(async (ctx) => ctx.db.query("chores").collect());
  return chores.filter((c) => c.status !== "confirmed");
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-01T12:00:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("a Chore's Reminder", () => {
  it("waits for the due time, moves with it, and goes when the Chore is done or deleted", async () => {
    const { t, asParent, asChild, childId } = await setup();
    const dueAt = Date.now() + 2 * HOUR;
    await asParent.mutation(api.chores.add, { title: "Dishes", points: 3, dueAt, repeats: "never", timeZone: "UTC", assigneeId: childId });
    const [chore] = await onlyChore(t);
    expect(await reminders(t)).toEqual([expect.objectContaining({ choreId: chore._id, at: dueAt, kind: "choreDue" })]);

    await asParent.mutation(api.chores.edit, { title: "Dishes", points: 3, dueAt: dueAt + HOUR, repeats: "never", timeZone: "UTC", choreId: chore._id, version: 1, assigneeId: childId });
    expect((await reminders(t)).map((r) => r.at)).toEqual([dueAt + HOUR]);

    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    expect(await reminders(t)).toEqual([]);
    await asParent.mutation(api.chores.sendBack, { choreId: chore._id });
    expect((await reminders(t)).map((r) => r.at)).toEqual([dueAt + HOUR]);

    await asParent.mutation(api.chores.remove, { choreId: chore._id, version: 2 });
    expect(await reminders(t)).toEqual([]);
    const jobs = await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.filter((j) => j.name.startsWith("push") && j.state.kind === "pending")).toEqual([]);
  });

  it("is not set for a Chore with no due time, or one due already", async () => {
    const { t, asParent } = await setup();
    await asParent.mutation(api.chores.add, { title: "Someday", points: 1, repeats: "never", timeZone: "UTC" });
    await asParent.mutation(api.chores.add, { title: "Late", points: 1, dueAt: Date.now() - HOUR, repeats: "never", timeZone: "UTC" });
    expect(await reminders(t)).toEqual([]);
  });

  it("is set again for a repeating Chore's next one", async () => {
    const { t, asParent, childId } = await setup();
    const dueAt = Date.now() + HOUR;
    await asParent.mutation(api.chores.add, { title: "Trash", points: 1, dueAt, repeats: "daily", timeZone: "UTC", assigneeId: childId });
    const [chore] = await onlyChore(t);
    await asParent.mutation(api.chores.confirm, { choreId: chore._id });
    const [next] = await onlyChore(t);
    expect(next._id).not.toBe(chore._id);
    expect(await reminders(t)).toEqual([expect.objectContaining({ choreId: next._id, at: dueAt + 24 * HOUR })]);
  });

  it("tells the Child at the due time, or every Child when it is open to any", async () => {
    pushOn();
    const { t, asParent, childId } = await setup();
    const robinId = await t.run(async (ctx) => ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }));
    const dueAt = Date.now() + HOUR;
    await asParent.mutation(api.chores.add, { title: "Dishes", points: 3, dueAt, repeats: "never", timeZone: "UTC", assigneeId: childId });
    await asParent.mutation(api.chores.add, { title: "Trash", points: 1, dueAt, repeats: "never", timeZone: "UTC" });
    expect(await pushes(t)).toEqual([]);

    vi.setSystemTime(dueAt);
    for (const chore of await onlyChore(t)) await t.mutation(internal.push.remind, { choreId: chore._id, at: dueAt });
    expect(await pushes(t)).toEqual([
      { memberIds: [childId], message: { title: "Chore due", body: "Dishes is due now.", url: "/chores" } },
      { memberIds: [childId, robinId], message: { title: "Chore due", body: "Trash is due now.", url: "/chores" } },
    ]);
    expect(await reminders(t)).toEqual([]);
  });

  it("says nothing for a Chore done, deleted or due later since", async () => {
    pushOn();
    const { t, asParent, asChild, childId } = await setup();
    const dueAt = Date.now() + HOUR;
    const add = (title: string) => asParent.mutation(api.chores.add, { title, points: 3, dueAt, repeats: "never", timeZone: "UTC", assigneeId: childId });
    await add("Done");
    await add("Deleted");
    await add("Moved");
    const chores = await onlyChore(t);
    const byTitle = (title: string) => chores.find((c) => c.title === title)!;
    await asChild.mutation(api.chores.markDone, { choreId: byTitle("Done")._id });
    await asParent.mutation(api.chores.remove, { choreId: byTitle("Deleted")._id, version: 1 });
    await asParent.mutation(api.chores.edit, { title: "Moved", points: 3, dueAt: dueAt + HOUR, repeats: "never", timeZone: "UTC", choreId: byTitle("Moved")._id, version: 1, assigneeId: childId });
    vi.setSystemTime(dueAt);
    const before = (await pushes(t)).length;
    for (const chore of chores) await t.mutation(internal.push.remind, { choreId: chore._id, at: dueAt });
    expect(await pushes(t)).toHaveLength(before);
    expect((await reminders(t)).map((r) => r.at)).toEqual([dueAt + HOUR]);
  });

  it("is set for a Chore a Parent approves from a Child's Proposal", async () => {
    const { t, asParent, asChild } = await setup();
    const dueAt = Date.now() + HOUR;
    expect((await asChild.mutation(api.chores.add, { title: "Bake", points: 2, dueAt, repeats: "never", timeZone: "UTC" })).status).toBe("proposed");
    expect(await reminders(t)).toEqual([]);
    const [proposal] = (await asParent.query(api.proposals.pending, {})).entries;
    await asParent.mutation(api.proposals.decide, { proposalId: proposal._id, approve: true });
    expect((await reminders(t)).map((r) => r.at)).toEqual([dueAt]);
  });

  it("goes to every Child once the Chore's Child leaves", async () => {
    pushOn();
    const { t, asParent, childId } = await setup();
    const robinId = await t.run(async (ctx) => ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }));
    const dueAt = Date.now() + HOUR;
    await asParent.mutation(api.chores.add, { title: "Dishes", points: 3, dueAt, repeats: "never", timeZone: "UTC", assigneeId: childId });
    await asParent.mutation(api.members.remove, { memberId: childId });
    const [chore] = await onlyChore(t);
    expect((await reminders(t)).map((r) => r.at)).toEqual([dueAt]);
    vi.setSystemTime(dueAt);
    await t.mutation(internal.push.remind, { choreId: chore._id, at: dueAt });
    expect((await pushes(t)).at(-1)).toEqual({ memberIds: [robinId], message: { title: "Chore due", body: "Dishes is due now.", url: "/chores" } });
  });

  it("is set again after a restore brought back the row without its job", async () => {
    const { t, asParent, childId } = await setup();
    const dueAt = Date.now() + HOUR;
    await asParent.mutation(api.chores.add, { title: "Dishes", points: 3, dueAt, repeats: "never", timeZone: "UTC", assigneeId: childId });
    await asParent.mutation(api.chores.add, { title: "Trash", points: 1, dueAt, repeats: "never", timeZone: "UTC" });
    // What a restore leaves: the rows, and no scheduled jobs.
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) await ctx.scheduler.cancel(job._id);
    });
    const [dishes] = (await onlyChore(t)).filter((c) => c.title === "Dishes");
    await asParent.mutation(api.chores.edit, { title: "Dishes!", points: 3, dueAt, repeats: "never", timeZone: "UTC", choreId: dishes._id, version: 1, assigneeId: childId });
    expect(await t.mutation(internal.push.resyncReminders, {})).toBe(2);
    const rows = await reminders(t);
    expect(rows).toHaveLength(2);
    const pending = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => j.state.kind === "pending"));
    expect(pending.map((j) => j._id as string).sort()).toEqual(rows.map((r) => r.jobId).sort());
  });

  it("reminds once after a restore into the same deployment, which keeps jobs set after the Backup", async () => {
    pushOn();
    const { t, asParent, childId } = await setup();
    const dueAt = Date.now() + HOUR;
    await asParent.mutation(api.chores.add, { title: "Dishes", points: 3, dueAt, repeats: "never", timeZone: "UTC", assigneeId: childId });
    const [chore] = await onlyChore(t);
    const backup = await reminders(t);
    // After the Backup the Chore moved an hour later, with a new job.
    await asParent.mutation(api.chores.edit, { title: "Dishes", points: 3, dueAt: dueAt + HOUR, repeats: "never", timeZone: "UTC", choreId: chore._id, version: 1, assigneeId: childId });
    // The restore brings back the Chore and its Reminder row, but the later job stays scheduled.
    await t.run(async (ctx) => {
      await ctx.db.patch("chores", chore._id, { dueAt, version: 1 });
      for (const r of await ctx.db.query("reminders").collect()) await ctx.db.delete("reminders", r._id);
      for (const { _id: _, _creationTime: __, ...r } of backup) await ctx.db.insert("reminders", r);
    });
    await t.mutation(internal.push.resyncReminders, {});
    const before = (await pushes(t)).length;
    vi.setSystemTime(dueAt);
    await t.mutation(internal.push.remind, { choreId: chore._id, at: dueAt });
    vi.setSystemTime(dueAt + HOUR);
    await t.mutation(internal.push.remind, { choreId: chore._id, at: dueAt + HOUR });
    expect((await pushes(t)).slice(before).map((p) => p.message.title)).toEqual(["Chore due"]);
  });
});

describe("notifications", () => {
  it("tell the Parents a Chore is done, and the Child what they earned", async () => {
    pushOn();
    const { t, asParent, asChild, parentId, childId } = await setup();
    await asParent.mutation(api.chores.add, { title: "Dishes", points: 3, repeats: "never", timeZone: "UTC", assigneeId: childId });
    const [chore] = await onlyChore(t);
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    await asParent.mutation(api.chores.confirm, { choreId: chore._id });
    expect(await pushes(t)).toEqual([
      { memberIds: [parentId], message: { title: "Sam did Dishes", body: "Confirm it to give 3 Points.", url: "/chores" } },
      { memberIds: [childId], message: { title: "You earned 3 Points", body: "for Dishes, confirmed by Pat.", url: "/chores/rewards" } },
    ]);
  });

  it("tell the Parents a Reward was bought", async () => {
    pushOn();
    const { t, asParent, asChild, parentId, childId } = await setup();
    await t.run(async (ctx) => changePoints(ctx, childId, 10, "Start"));
    await asParent.mutation(api.rewards.add, { title: "Movie night", points: 10 });
    const [reward] = await t.run(async (ctx) => ctx.db.query("rewards").collect());
    await asChild.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 });
    expect(await pushes(t)).toEqual([
      { memberIds: [parentId], message: { title: "Sam bought Movie night", body: "Give it when you can.", url: "/chores/rewards" } },
    ]);
  });

  it("go to no one without Access to Chores and Rewards", async () => {
    pushOn();
    const { t, asParent, childId } = await setup();
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "choresAndRewards", level: "off" });
    await asParent.mutation(api.chores.add, { title: "Dishes", points: 3, repeats: "never", timeZone: "UTC", assigneeId: childId });
    const [chore] = await onlyChore(t);
    await asParent.mutation(api.chores.confirm, { choreId: chore._id });
    expect(await pushes(t)).toEqual([]);
  });

  it("are off until all three VAPID settings are there", async () => {
    vi.stubEnv("VAPID_PUBLIC_KEY", "public-key");
    vi.stubEnv("VAPID_PRIVATE_KEY", "private-key");
    const { t, asParent, asChild, childId } = await setup();
    await asParent.mutation(api.chores.add, { title: "Dishes", points: 3, repeats: "never", timeZone: "UTC", assigneeId: childId });
    const [chore] = await onlyChore(t);
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    expect(await pushes(t)).toEqual([]);
    expect(await asChild.query(api.push.config, {})).toEqual({ publicKey: null });
    await expect(asChild.mutation(api.push.sendTest, {})).rejects.toMatchObject({ data: "Notifications are not set up for this Family" });
  });
});

describe("a Member's devices", () => {
  it("are turned on and off per device, by the Member signed in on it", async () => {
    pushOn();
    const { t, asParent, asChild, childId } = await setup();
    expect(await asChild.query(api.push.config, {})).toEqual({ publicKey: "public-key" });
    await asChild.mutation(api.push.subscribe, device(1));
    expect(await asChild.query(api.push.isOn, { endpoint: device(1).endpoint })).toBe(true);
    expect(await asParent.query(api.push.isOn, { endpoint: device(1).endpoint })).toBe(false);

    await asParent.mutation(api.push.unsubscribe, { endpoint: device(1).endpoint });
    expect(await asChild.query(api.push.isOn, { endpoint: device(1).endpoint })).toBe(true);

    // A shared tablet: whoever turned it on last gets its notifications.
    await asParent.mutation(api.push.subscribe, device(1));
    expect(await asChild.query(api.push.isOn, { endpoint: device(1).endpoint })).toBe(false);
    expect(await t.query(internal.push.subscriptionsFor, { memberIds: [childId] })).toEqual([]);

    await asParent.mutation(api.push.unsubscribe, { endpoint: device(1).endpoint });
    expect(await t.run(async (ctx) => ctx.db.query("pushSubscriptions").collect())).toEqual([]);
  });

  it("keep their row when turned on again, so a retry waiting for it still finds it", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.push.subscribe, device(1));
    const [before] = await t.query(internal.push.subscriptionsFor, { memberIds: [childId] });
    await asChild.mutation(api.push.subscribe, device(1));
    await asChild.mutation(api.push.subscribe, { ...device(1), auth: "b".repeat(21) + "w" });
    const after = await t.query(internal.push.subscriptionsFor, { memberIds: [childId] });
    expect(after).toEqual([{ ...before, auth: "b".repeat(21) + "w" }]);
  });

  it("keep a Member's newest ten", async () => {
    const { t, asChild, childId } = await setup();
    for (let n = 1; n <= MAX_DEVICES + 2; n++) await asChild.mutation(api.push.subscribe, device(n));
    const left = await t.query(internal.push.subscriptionsFor, { memberIds: [childId] });
    expect(left.map((d) => d.endpoint)).toEqual(Array.from({ length: MAX_DEVICES }, (_, i) => device(i + 3).endpoint));
  });

  it("take addresses at the browsers' push services only", async () => {
    const { t, asChild, childId } = await setup();
    const real = [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://wns2-db5p.notify.windows.com/w/?token=abc",
      "https://web.push.apple.com/QGx",
    ];
    for (const endpoint of real) await asChild.mutation(api.push.subscribe, { ...device(1), endpoint });
    expect((await t.query(internal.push.subscriptionsFor, { memberIds: [childId] })).map((d) => d.endpoint).sort()).toEqual([...real].sort());
    for (const endpoint of [
      "https://push.example.org/send/1",
      "https://fcm.googleapis.com.evil.example/x",
      "https://evilpush.apple.com.example/x",
      "https://notify.windows.com.example/x",
      "https://user:pass@fcm.googleapis.com/fcm/send/x",
      "https://fcm.googleapis.com:8443/fcm/send/x",
      "https://192.168.1.10/x",
      // Read by web-push's url.parse as another host than the WHATWG URL reads.
      "https://169.254.169.254;.push.apple.com/latest",
      "https://evil.com;.push.apple.com/x",
      "https://localhost;.push.apple.com/x",
      "https://evil.com\\.push.apple.com/x",
      "https://evil.com%2f.push.apple.com/x",
      `https://fcm.googleapis.com/fcm/send/${"x".repeat(2000)}`,
    ]) {
      await expect(asChild.mutation(api.push.subscribe, { ...device(1), endpoint })).rejects.toMatchObject({ data: "That is not a push address" });
    }
  });

  it("refuse an address that is not https, and keys that are not keys", async () => {
    const { asChild } = await setup();
    await expect(asChild.mutation(api.push.subscribe, { ...device(1), endpoint: "http://fcm.googleapis.com/fcm/send/x" })).rejects.toMatchObject({ data: "That is not a push address" });
    await expect(asChild.mutation(api.push.subscribe, { ...device(1), endpoint: "not a url" })).rejects.toMatchObject({ data: "That is not a push address" });
    await expect(asChild.mutation(api.push.subscribe, { ...device(1), auth: "" })).rejects.toMatchObject({ data: "That is not a push key" });
    await expect(asChild.mutation(api.push.subscribe, { ...device(1), p256dh: "a b" })).rejects.toMatchObject({ data: "That is not a push key" });
    await expect(asChild.mutation(api.push.subscribe, { ...device(1), p256dh: "AAAA" })).rejects.toMatchObject({ data: "That is not a push key" });
    await expect(asChild.mutation(api.push.subscribe, { ...device(1), auth: device(1).p256dh })).rejects.toMatchObject({ data: "That is not a push key" });
  });

  it("send a test to the Member's own devices only", async () => {
    pushOn();
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.push.sendTest, {});
    expect(await pushes(t)).toEqual([{ memberIds: [childId], message: { title: "ForteFamily", body: "Notifications are on.", url: "/notifications" } }]);
  });

  it("are forgotten once the push service says they are gone", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.push.subscribe, device(1));
    const [d] = await t.query(internal.push.subscriptionsFor, { memberIds: [childId] });
    await t.mutation(internal.push.forget, { ids: [d._id] });
    await t.mutation(internal.push.forget, { ids: [d._id] });
    expect(await t.query(internal.push.subscriptionsFor, { memberIds: [childId] })).toEqual([]);
  });

  it("go with a Member who is removed", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asChild.mutation(api.push.subscribe, device(1));
    await asParent.mutation(api.members.remove, { memberId: childId });
    expect(await t.run(async (ctx) => ctx.db.query("pushSubscriptions").collect())).toEqual([]);
  });

  it("say on turning off whether the device was the Member's", async () => {
    const { asParent, asChild } = await setup();
    await asChild.mutation(api.push.subscribe, device(1));
    expect(await asParent.mutation(api.push.unsubscribe, { endpoint: device(1).endpoint })).toBe(false);
    expect(await asChild.mutation(api.push.unsubscribe, { endpoint: device(1).endpoint })).toBe(true);
  });

  it("need a signed-in Member", async () => {
    const { t } = await setup();
    await expect(t.query(api.push.config, {})).rejects.toThrow();
    await expect(t.mutation(api.push.subscribe, device(1))).rejects.toThrow();
    await expect(t.mutation(api.push.renew, { ...device(1), mayAdd: true })).rejects.toThrow();
  });
});

describe("renewing a device when the app opens", () => {
  const all = (t: T) => t.run(async (ctx) => ctx.db.query("pushSubscriptions").collect());

  it("never takes a device another Member turned on last", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asChild.mutation(api.push.subscribe, device(1));
    expect(await asParent.mutation(api.push.renew, { ...device(1), mayAdd: true })).toBe(false);
    expect((await all(t)).map((r) => r.memberId)).toEqual([childId]);
  });

  it("adds a device only when the device says the Member turned it on", async () => {
    const { t, asChild, childId } = await setup();
    expect(await asChild.mutation(api.push.renew, { ...device(1), mayAdd: false })).toBe(false);
    expect(await all(t)).toEqual([]);
    expect(await asChild.mutation(api.push.renew, { ...device(1), mayAdd: true })).toBe(true);
    expect((await all(t)).map((r) => [r.memberId, r.endpoint])).toEqual([[childId, device(1).endpoint]]);
  });

  it("keeps the Member's row as it is, and says the device is theirs", async () => {
    const { t, asChild } = await setup();
    await asChild.mutation(api.push.subscribe, device(1));
    const before = await all(t);
    expect(await asChild.mutation(api.push.renew, { ...device(1), mayAdd: false })).toBe(true);
    expect(await all(t)).toEqual(before);
  });

  it("drops the Member's subscription the device replaced for new VAPID keys, and no one else's", async () => {
    const { t, asParent, asChild, childId, parentId } = await setup();
    await asChild.mutation(api.push.subscribe, device(1));
    await asParent.mutation(api.push.subscribe, device(3));
    expect(await asChild.mutation(api.push.renew, { ...device(2), mayAdd: true, replaces: device(1).endpoint })).toBe(true);
    expect(await asChild.mutation(api.push.renew, { ...device(4), mayAdd: true, replaces: device(3).endpoint })).toBe(true);
    const rows = (await all(t)).map((r) => [r.memberId, r.endpoint]);
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(expect.arrayContaining([[childId, device(2).endpoint], [parentId, device(3).endpoint], [childId, device(4).endpoint]]));
  });

  it("refuses an address that is not at a push service", async () => {
    const { asChild } = await setup();
    await expect(asChild.mutation(api.push.renew, { ...device(1), endpoint: "https://evil.com;.push.apple.com/x", mayAdd: true })).rejects.toMatchObject({ data: "That is not a push address" });
  });
});
