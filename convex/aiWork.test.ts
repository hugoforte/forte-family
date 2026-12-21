import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { familyWithParentAndChild, newTest } from "./test.setup";
import { MAX_ATTEMPTS, SEEN_WRITE_EVERY_MS, STALE_AFTER_MS } from "./aiWork";

const TOKEN = "made-up-worker-token-for-tests";
const RESULT = JSON.stringify({ model: "m", reply: "OK", ms: 12 });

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

// The clock, timers included, so a piece's expiry (scheduled when it is
// taken) runs when the test moves time on.
const startClock = () => vi.useFakeTimers({ now: Date.parse("2026-12-20T12:00:00Z") });
const passStale = async (t: ReturnType<typeof newTest>) => {
  vi.advanceTimersByTime(STALE_AFTER_MS + 1000);
  await t.finishInProgressScheduledFunctions();
};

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

  it("refuses while no Worker is set up, so nothing waits for good", async () => {
    vi.stubEnv("WORKER_TOKEN_SHA256", "");
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    await expect(asParent.mutation(api.aiWork.checkWorker, {})).rejects.toThrow("No Worker is set up for this Family yet");
    expect(await t.run(async (ctx) => ctx.db.query("aiWork").collect())).toEqual([]);
  });

  it("gives the same check again while the Worker runs it", async () => {
    startClock();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const first = await asParent.mutation(api.aiWork.checkWorker, {});
    await t.mutation(internal.aiWork.take, {});
    expect(await asParent.mutation(api.aiWork.checkWorker, {})).toBe(first);
  });
});

describe("aiWork.status", () => {
  it("tells Parents what waits, when the Worker was last seen and how the newest check went", async () => {
    const t = newTest();
    const { asParent, asChild } = await familyWithParentAndChild(t);
    expect(await asParent.query(api.aiWork.status, {})).toEqual({
      workerSetUp: true,
      waiting: 0,
      workerSeenAt: null,
      lastCheck: null,
    });
    await asParent.mutation(api.aiWork.checkWorker, {});
    expect(await asParent.query(api.aiWork.status, {})).toMatchObject({
      waiting: 1,
      workerSeenAt: null,
      lastCheck: { status: "waiting" },
    });
    await expect(asChild.query(api.aiWork.status, {})).rejects.toThrow("Only a Parent");
    vi.stubEnv("WORKER_TOKEN_SHA256", "");
    expect(await asParent.query(api.aiWork.status, {})).toMatchObject({ workerSetUp: false });
  });

  // A query is re-run when data changes, not as time passes, so a piece the
  // Worker went quiet on must change in the database to show on open pages.
  it("counts a piece the Worker took and went quiet on as waiting again, as a change in the data", async () => {
    startClock();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    await t.mutation(internal.aiWork.take, {});
    expect(await asParent.query(api.aiWork.status, {})).toMatchObject({ waiting: 0, lastCheck: { status: "running" } });
    await passStale(t);
    expect(await t.run(async (ctx) => ctx.db.get("aiWork", id))).toMatchObject({ status: "waiting", attempts: 1 });
    expect(await asParent.query(api.aiWork.status, {})).toMatchObject({ waiting: 1, lastCheck: { status: "waiting" } });
  });

  it("leaves a finished piece alone when its try's time runs out", async () => {
    startClock();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    await t.mutation(internal.aiWork.take, {});
    await t.mutation(internal.aiWork.finish, { id, attempt: 1, result: RESULT });
    await passStale(t);
    expect(await t.run(async (ctx) => ctx.db.get("aiWork", id))).toMatchObject({ status: "done" });
  });

  it("survives a result it cannot read", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    await t.run(async (ctx) => ctx.db.patch("aiWork", id, { status: "done", result: "null" }));
    expect(await asParent.query(api.aiWork.status, {})).toMatchObject({ lastCheck: { status: "done" } });
  });
});

describe("the Worker's queue", () => {
  it("hands out the oldest waiting piece once, and notes that the Worker was seen", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    expect(await t.mutation(internal.aiWork.take, {})).toBeNull();
    expect((await asParent.query(api.aiWork.status, {})).workerSeenAt).toEqual(expect.any(Number));
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    expect(await t.mutation(internal.aiWork.take, {})).toEqual({ id, kind: "checkWorker", input: {}, attempt: 1 });
    expect(await t.mutation(internal.aiWork.take, {})).toBeNull();
    expect(await t.run(async (ctx) => ctx.db.get("aiWork", id))).toMatchObject({ status: "running", attempts: 1 });
  });

  it("drops the AI Work of a Member a Parent removes", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    const id = await t.run(async (ctx) =>
      ctx.db.insert("aiWork", { kind: "checkWorker", actsFor: "agent", memberId: childId, input: "{}", status: "waiting", attempts: 0 }),
    );
    await asParent.mutation(api.members.remove, { memberId: childId });
    expect(await t.run(async (ctx) => ctx.db.get("aiWork", id))).toMatchObject({
      status: "failed",
      error: "Sam was removed from the Family",
    });
    expect(await t.mutation(internal.aiWork.take, {})).toBeNull();
  });

  it("writes when the Worker was seen at most once a minute", async () => {
    startClock();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    await t.mutation(internal.aiWork.take, {});
    const first = (await asParent.query(api.aiWork.status, {})).workerSeenAt;
    vi.setSystemTime(Date.now() + 5_000);
    await t.mutation(internal.aiWork.take, {});
    expect((await asParent.query(api.aiWork.status, {})).workerSeenAt).toBe(first);
    vi.setSystemTime(Date.now() + SEEN_WRITE_EVERY_MS);
    await t.mutation(internal.aiWork.take, {});
    expect((await asParent.query(api.aiWork.status, {})).workerSeenAt).toBeGreaterThan(first!);
  });

  it("hands a piece out again when the Worker went quiet on it, and gives up after the last try", async () => {
    startClock();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      expect(await t.mutation(internal.aiWork.take, {})).toMatchObject({ id, attempt });
      await passStale(t);
    }
    expect(await t.mutation(internal.aiWork.take, {})).toBeNull();
    expect(await t.run(async (ctx) => ctx.db.get("aiWork", id))).toMatchObject({
      status: "failed",
      error: `The Worker did not finish it in ${MAX_ATTEMPTS} tries`,
    });
  });

  it("keeps only the result of the try that holds the piece", async () => {
    startClock();
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    await t.mutation(internal.aiWork.take, {});
    await passStale(t);
    await t.mutation(internal.aiWork.take, {});
    expect(await t.mutation(internal.aiWork.finish, { id, attempt: 1, result: RESULT })).toBe("notHeld");
    expect(await t.mutation(internal.aiWork.finish, { id, attempt: 2, result: RESULT })).toBe("recorded");
  });

  it("records a result or an error once, only for a piece being run, and checks the result's shape", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    expect(await t.mutation(internal.aiWork.finish, { id, attempt: 1, result: RESULT })).toBe("notHeld");
    await t.mutation(internal.aiWork.take, {});
    for (const bad of ["null", '{"reply":"OK"}', "[1]", "not json", JSON.stringify({ model: "m", reply: "", ms: 1 })]) {
      expect(await t.mutation(internal.aiWork.finish, { id, attempt: 1, result: bad })).toBe("badResult");
    }
    expect(await t.mutation(internal.aiWork.finish, { id, attempt: 1, result: RESULT })).toBe("recorded");
    expect(await t.mutation(internal.aiWork.finish, { id, attempt: 1, error: "late" })).toBe("notHeld");
    expect(await t.mutation(internal.aiWork.finish, { id: "not-an-id", attempt: 1, error: "x" })).toBe("notHeld");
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
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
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

  it("fails loudly when the key's hash is set wrongly", async () => {
    vi.stubEnv("WORKER_TOKEN_SHA256", "not-a-sha256");
    const t = newTest();
    await expect(post(t, "/worker/take", TOKEN)).rejects.toThrow("WORKER_TOKEN_SHA256 must be 64 hexadecimal characters");
  });

  it("takes a piece, and writes its result back", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const id = await asParent.mutation(api.aiWork.checkWorker, {});
    const taken = await post(t, "/worker/take", TOKEN);
    expect(await taken.json()).toEqual({ id, kind: "checkWorker", input: {}, attempt: 1 });
    const result = { model: "m", reply: "OK", ms: 5 };
    expect((await post(t, "/worker/result", TOKEN, { id, attempt: 1, result: null })).status).toBe(400);
    expect((await post(t, "/worker/result", TOKEN, { id, attempt: 1, result: { $bad: 1 } })).status).toBe(400);
    expect((await post(t, "/worker/result", TOKEN, { id, attempt: 1, result })).status).toBe(200);
    expect((await post(t, "/worker/result", TOKEN, { id, attempt: 1, result })).status).toBe(409);
    expect((await post(t, "/worker/result", TOKEN, { id, result })).status).toBe(400);
    expect((await post(t, "/worker/result", TOKEN, "null")).status).toBe(400);
    expect((await post(t, "/worker/result", TOKEN, { id, attempt: 1, error: "x".repeat(70_000) })).status).toBe(413);
  });
});
