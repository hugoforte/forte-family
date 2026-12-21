import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { familyWithParentAndChild, newTest } from "./test.setup";
import { MAX_ATTEMPTS, STALE_AFTER_MS } from "./aiWork";

const TOKEN = "made-up-worker-token-for-tests";

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

beforeEach(async () => {
  vi.stubEnv("WORKER_TOKEN_SHA256", await sha256Hex(TOKEN));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("aiWork.checkWorker", () => {
  it("queues one check of the Worker for the Family Agent, and no second while it waits", async () => {
    const t = newTest();
    const { asParent, asChild } = await familyWithParentAndChild(t);
    const first = await asParent.mutation(api.aiWork.checkWorker, {});
    expect(await asParent.mutation(api.aiWork.checkWorker, {})).toBe(first);
    const work = await t.run(async (ctx) => ctx.db.query("aiWork").collect());
    expect(work).toEqual([expect.objectContaining({ kind: "checkWorker", actsFor: "familyAgent", status: "waiting", attempts: 0 })]);
    await expect(asChild.mutation(api.aiWork.checkWorker, {})).rejects.toThrow("Only a Parent");
  });
});

describe("aiWork.status", () => {
  it("tells Parents what waits, when the Worker was last seen and how the newest check went", async () => {
    const t = newTest();
    const { asParent, asChild } = await familyWithParentAndChild(t);
    expect(await asParent.query(api.aiWork.status, {})).toEqual({ waiting: 0, workerSeenAt: null, lastCheck: null });
    await asParent.mutation(api.aiWork.checkWorker, {});
    expect(await asParent.query(api.aiWork.status, {})).toMatchObject({
      waiting: 1,
      workerSeenAt: null,
      lastCheck: { status: "waiting" },
    });
    await expect(asChild.query(api.aiWork.status, {})).rejects.toThrow("Only a Parent");
  });
});

describe("the Worker's queue", () => {
  it("hands out the oldest waiting piece once, and notes that the Worker was seen", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    expect(await t.mutation(internal.aiWork.take, {})).toBeNull();
    expect((await asParent.query(api.aiWork.status, {})).workerSeenAt).toEqual(expect.any(Number));
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    expect(await t.mutation(internal.aiWork.take, {})).toEqual({ id, kind: "checkWorker", input: {} });
    expect(await t.mutation(internal.aiWork.take, {})).toBeNull();
    expect(await t.run(async (ctx) => ctx.db.get("aiWork", id))).toMatchObject({ status: "running", attempts: 1 });
  });

  it("hands a piece out again when the Worker went quiet on it, and gives up after the last try", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-20T12:00:00Z") });
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      expect(await t.mutation(internal.aiWork.take, {})).toMatchObject({ id });
      vi.setSystemTime(Date.now() + STALE_AFTER_MS + 1000);
    }
    expect(await t.mutation(internal.aiWork.take, {})).toBeNull();
    expect(await t.run(async (ctx) => ctx.db.get("aiWork", id))).toMatchObject({
      status: "failed",
      error: `The Worker did not finish it in ${MAX_ATTEMPTS} tries`,
    });
  });

  it("records a result or an error once, only for a piece being run", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    expect(await t.mutation(internal.aiWork.finish, { id, result: { reply: "OK" } })).toBe(false);
    await t.mutation(internal.aiWork.take, {});
    expect(await t.mutation(internal.aiWork.finish, { id, result: { model: "m", reply: "OK", ms: 12 } })).toBe(true);
    expect(await t.mutation(internal.aiWork.finish, { id, error: "late" })).toBe(false);
    expect(await t.mutation(internal.aiWork.finish, { id: "not-an-id", error: "x" })).toBe(false);
    expect(await asParent.query(api.aiWork.status, {})).toMatchObject({
      waiting: 0,
      lastCheck: { status: "done", result: { model: "m", reply: "OK", ms: 12 } },
    });
  });
});

describe("the Worker's endpoints", () => {
  const post = (t: ReturnType<typeof newTest>, path: string, token: string | null, body?: unknown) =>
    t.fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  it("lets only the Worker's key in", async () => {
    const t = newTest();
    await familyWithParentAndChild(t);
    expect((await post(t, "/worker/take", null)).status).toBe(401);
    expect((await post(t, "/worker/take", "wrong")).status).toBe(401);
    expect((await post(t, "/worker/take", TOKEN)).status).toBe(204);
    vi.stubEnv("WORKER_TOKEN_SHA256", "");
    expect((await post(t, "/worker/take", TOKEN)).status).toBe(404);
  });

  it("takes a piece, and writes its result back", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    const taken = await post(t, "/worker/take", TOKEN);
    expect(await taken.json()).toEqual({ id, kind: "checkWorker", input: {} });
    expect((await post(t, "/worker/result", TOKEN, { id, result: { model: "m", reply: "OK", ms: 5 } })).status).toBe(200);
    expect((await post(t, "/worker/result", TOKEN, { id, result: { again: true } })).status).toBe(409);
    expect((await post(t, "/worker/result", TOKEN, { id })).status).toBe(400);
    expect((await post(t, "/worker/result", TOKEN, { id, error: "x".repeat(70_000) })).status).toBe(413);
  });
});
