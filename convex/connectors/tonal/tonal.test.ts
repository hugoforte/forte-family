import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import { KG_PER_LB } from "../../lib/trainingRules";
import { familyWithParentAndChild, newTest } from "../../test.setup";
import { ConnectorRefusal } from "../types";
import type { TonalActivity, TonalMovement } from "./api";
import { tonal } from "./index";
import { workoutFrom } from "./mapping";

// Responses shaped as Tonal's API gives them (recorded field names, made-up values).
const NOW = new Date("2026-12-20T12:00:00Z").getTime();
const KEY = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i)));
const lbToKg = (pounds: number) => Math.round(pounds * KG_PER_LB * 1000) / 1000;

const SQUAT: TonalMovement = { id: "mv-squat", name: "Barbell Back Squat", countReps: true, onMachineInfo: { accessory: "Smart Bar", trainerArmsPulledAtSameTime: true } };
const CURL: TonalMovement = { id: "mv-curl", name: "Single Arm Curl", countReps: true, onMachineInfo: { accessory: "Handle", trainerArmsPulledAtSameTime: false } };
const PLANK: TonalMovement = { id: "mv-plank", name: "Plank Hold", countReps: false, onMachineInfo: null };
const MOVEMENTS = [SQUAT, CURL, PLANK];

const activity = (id: string, beginTime: string, over: Partial<TonalActivity> = {}): TonalActivity => ({
  id,
  workoutId: `w-${id}`,
  workoutType: "Custom",
  beginTime,
  totalDuration: 1800,
  activeDuration: 1500,
  timezone: "Europe/Stockholm",
  workoutSetActivity: [
    { movementId: "mv-squat", blockNumber: 1, repCount: 5, avgWeight: 22.5, warmUp: true },
    { movementId: "mv-curl", blockNumber: 2, repCount: 10, avgWeight: 15 },
    { movementId: "mv-squat", blockNumber: 1, repCount: 5, avgWeight: 50 },
    { movementId: "mv-curl", blockNumber: 2, repCount: 8, avgWeight: 15, burnout: true },
  ],
  ...over,
});

// A Tonal that answers from these, newest activity first, and counts what it was asked.
const tonalApi = vi.hoisted(() => ({
  activities: [] as unknown[],
  refreshed: "rt-1",
  rotateTo: undefined as string | undefined,
  password: "right",
  titles: {} as Record<string, string | Error>,
  // An HTTP status to answer a path with instead.
  status: {} as Record<string, number>,
  calls: [] as string[],
}));

function stubTonal() {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const path = url.replace("https://api.tonal.com/v6", "");
    tonalApi.calls.push(url.startsWith("https://tonal.auth0.com") ? `auth:${JSON.parse(String(init.body)).grant_type}` : path);
    if (url === "https://tonal.auth0.com/oauth/token") {
      const body = JSON.parse(String(init.body));
      if (body.grant_type === "password") {
        return body.password === tonalApi.password ? json(200, { id_token: "id-1", refresh_token: "rt-1", expires_in: 86400 }) : json(403, { error: "invalid_grant", error_description: "Wrong email or password." });
      }
      if (body.refresh_token !== tonalApi.refreshed) return json(403, { error: "invalid_grant" });
      if (tonalApi.rotateTo) tonalApi.refreshed = tonalApi.rotateTo;
      return json(200, { id_token: "id-2", expires_in: 86400, ...(tonalApi.rotateTo ? { refresh_token: tonalApi.rotateTo } : {}) });
    }
    const headers = new Headers(init.headers);
    if (!String(headers.get("Authorization")).startsWith("Bearer id-")) return json(401, {});
    if (tonalApi.status[path]) return json(tonalApi.status[path], {});
    if (path === "/users/userinfo") return json(200, { id: "tonal-user-1" });
    if (path === "/movements") return json(200, MOVEMENTS);
    if (path === "/users/tonal-user-1/workout-activities") {
      const offset = Number(headers.get("pg-offset"));
      const size = Number(headers.get("pg-limit"));
      return json(200, tonalApi.activities.slice(offset, offset + size));
    }
    const title = path.match(/^\/workouts\/(.+)$/);
    if (title) {
      const t = tonalApi.titles[title[1]];
      return t instanceof Error ? json(500, {}) : json(200, t ? { title: t } : {});
    }
    return json(404, {});
  });
}

const secretFor = (refreshToken = "rt-1") => JSON.stringify({ refreshToken, userId: "tonal-user-1" });
const keep = vi.fn(async (_rotated: string) => undefined);

beforeEach(() => {
  stubTonal();
  tonalApi.activities = [];
  tonalApi.refreshed = "rt-1";
  tonalApi.rotateTo = undefined;
  tonalApi.titles = {};
  tonalApi.calls = [];
  tonalApi.status = {};
  keep.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("the Tonal Connector", () => {
  it("makes a Workout of an activity: Sets grouped per Exercise, pounds per arm as the dial's kilograms", () => {
    const workout = workoutFrom(activity("a1", "2026-12-19T07:00:00.000Z"), new Map(MOVEMENTS.map((m) => [m.id, m])), "Leg day")!;
    expect(workout).toMatchObject({ externalId: "a1", at: Date.parse("2026-12-19T07:00:00.000Z"), durationMin: 25, title: "Leg day", timeZone: "Europe/Stockholm" });
    expect(workout.exercises).toEqual([
      {
        exercise: { externalId: "mv-squat", name: "Barbell Back Squat", type: "weightReps", equipment: "Tonal Smart Bar", catalogId: "lib:Barbell_Squat" },
        equipment: "tonal",
        sets: [
          { kind: "warmup", done: true, reps: 5, weightKg: lbToKg(45) },
          { kind: "normal", done: true, reps: 5, weightKg: lbToKg(100) },
        ],
      },
      {
        exercise: { externalId: "mv-curl", name: "Single Arm Curl", type: "weightReps", equipment: "Tonal Handle" },
        equipment: "tonal",
        sets: [
          { kind: "normal", done: true, reps: 10, weightKg: lbToKg(15) },
          { kind: "failure", done: true, reps: 8, weightKg: lbToKg(15) },
        ],
      },
    ]);
  });

  it("times a movement Tonal does not count, names one it dropped, and leaves out what it cannot read", () => {
    const workout = workoutFrom(
      activity("a2", "2026-12-19T07:00:00.000Z", {
        workoutType: "FreeLift",
        timezone: "Mars/Olympus",
        workoutSetActivity: [
          { movementId: "mv-plank", repCount: 0, duration: 45.4 },
          { movementId: "mv-gone-1234567", repCount: 6, avgWeight: 0, baseWeight: 30 },
        ],
      }),
      new Map(MOVEMENTS.map((m) => [m.id, m])),
    )!;
    expect(workout.title).toBe("Free Lift");
    expect(workout.timeZone).toBeUndefined();
    expect(workout.exercises.map((e) => [e.exercise.name, e.exercise.type, e.sets])).toEqual([
      ["Plank Hold", "duration", [{ kind: "normal", done: true, durationS: 45 }]],
      ["Tonal exercise mv-gone-", "weightReps", [{ kind: "normal", done: true, reps: 6, weightKg: lbToKg(30) }]],
    ]);
    expect(workoutFrom(activity("a3", "2026-12-19T07:00:00.000Z", { workoutSetActivity: [] }), new Map())).toBeUndefined();
  });

  it("signs in once for a refresh token, and says when Tonal refuses the password without repeating it", async () => {
    expect(await tonal.connect({ email: " sam@example.org ", password: "right" })).toEqual({ account: "sam@example.org", secret: secretFor() });
    const refused = await tonal.connect({ email: "sam@example.org", password: "hunter2" }).catch((e: Error) => e);
    expect(refused).toBeInstanceOf(ConnectorRefusal);
    expect((refused as Error).message).toBe("Tonal did not accept that email and password");
    expect((refused as Error).message).not.toContain("hunter2");
  });

  it("brings in the oldest first, at most the limit, and the rest on the next poll", async () => {
    const times = ["2026-12-01T07:00:00.000Z", "2026-12-03T07:00:00.000Z", "2026-12-05T07:00:00.000Z"];
    tonalApi.activities = [activity("a3", times[2]), activity("a2", times[1]), activity("empty", "2026-12-02T07:00:00.000Z", { workoutSetActivity: [] }), activity("a1", times[0])];
    tonalApi.titles = { "w-a1": "StrongLift A", "w-a2": new Error("down") };
    const first = await tonal.poll(secretFor(), undefined, 3, keep);
    expect(first.workouts.map((w) => [w.externalId, w.title])).toEqual([
      ["a1", "StrongLift A"],
      ["a2", "Custom workout"],
    ]);
    expect(first).toMatchObject({ cursor: `${times[1]}|a2`, more: true });
    expect(keep).not.toHaveBeenCalled();

    // a2, at the cursor's time, is not taken again: deleted in ForteFamily, it stays deleted.
    const second = await tonal.poll(secretFor(), first.cursor, 3, keep);
    expect(second.workouts.map((w) => w.externalId)).toEqual(["a3"]);
    expect(second).toMatchObject({ cursor: `${times[2]}|a3`, more: false });
    expect((await tonal.poll(secretFor(), second.cursor, 3, keep)).workouts).toEqual([]);

    // Another at the cursor's time, new since, is taken, and the cursor keeps both.
    tonalApi.activities = [activity("a3b", times[2]), ...tonalApi.activities];
    const third = await tonal.poll(secretFor(), second.cursor, 3, keep);
    expect(third).toMatchObject({ cursor: `${times[2]}|a3,a3b` });
    expect(third.workouts.map((w) => w.externalId)).toEqual(["a3b"]);

    tonalApi.calls = [];
    const none = await tonal.poll(secretFor(), "2026-12-06T00:00:00.000Z", 3, keep);
    expect(none).toEqual({ workouts: [], cursor: "2026-12-06T00:00:00.000Z", more: false });
    // Nothing to bring in: no movements or titles asked for.
    expect(tonalApi.calls).toEqual(["auth:refresh_token", "/users/tonal-user-1/workout-activities"]);
  });

  it("pages through Tonal's activities down to the cursor", async () => {
    tonalApi.activities = Array.from({ length: 150 }, (_, i) => activity(`p${i}`, new Date(Date.parse("2026-12-10T00:00:00Z") - i * 3600_000).toISOString(), { workoutId: null }));
    const polled = await tonal.poll(secretFor(), undefined, 100, keep);
    expect(polled.workouts).toHaveLength(100);
    expect(polled.workouts[0].externalId).toBe("p149");
    expect(polled.workouts[99].externalId).toBe("p50");
    expect(polled.more).toBe(true);
    expect(tonalApi.calls.filter((c) => c.endsWith("workout-activities"))).toHaveLength(2);
  });

  it("reads a history of exactly the 10,000 activities a poll allows, and fails past it", async () => {
    const history = (count: number) => Array.from({ length: count }, (_, i) => activity(`h${i}`, new Date(Date.parse("2026-12-10T00:00:00Z") - i * 60_000).toISOString(), { workoutId: null }));
    tonalApi.activities = history(10_000);
    const polled = await tonal.poll(secretFor(), undefined, 10, keep);
    expect(polled.workouts.map((w) => w.externalId)[0]).toBe("h9999");
    expect(polled.more).toBe(true);
    tonalApi.activities = history(10_001);
    await expect(tonal.poll(secretFor(), undefined, 10, keep)).rejects.toThrow("More than 10000 Tonal activities to read in one poll");
  });

  it("keeps a rotated refresh token before reading anything, so a failure after it spends nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    tonalApi.rotateTo = "rt-2";
    tonalApi.status["/users/tonal-user-1/workout-activities"] = 503;
    await expect(tonal.poll(secretFor(), undefined, 10, keep)).rejects.toThrow("Tonal answered GET /users/tonal-user-1/workout-activities with HTTP 503");
    expect(keep).toHaveBeenCalledWith(secretFor("rt-2"));
    const refused = await tonal.poll(secretFor("rt-1"), undefined, 10, keep).catch((e: Error) => e);
    expect(refused).toBeInstanceOf(ConnectorRefusal);
    expect((refused as Error).message).toBe("Tonal no longer accepts the kept sign-in: disconnect, then connect again");
  });

  it("fails rather than stops quietly when pages come out of order, do not move on, or cannot be read", async () => {
    const page = (at: (i: number) => number) => Array.from({ length: 100 }, (_, i) => activity(`q${i}`, new Date(at(i)).toISOString(), { workoutId: null }));
    const base = Date.parse("2026-12-10T00:00:00Z");
    tonalApi.activities = page((i) => base + i * 3600_000);
    await expect(tonal.poll(secretFor(), "2026-12-10T05:00:00.000Z", 10, keep)).rejects.toThrow("Tonal's workout activities did not come newest first");
    tonalApi.activities = page((i) => base - i * 3600_000);
    vi.stubGlobal("fetch", ((original) => async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (url.endsWith("workout-activities")) headers.set("pg-offset", "0");
      return original(url, { ...init, headers });
    })(globalThis.fetch));
    await expect(tonal.poll(secretFor(), undefined, 10, keep)).rejects.toThrow("Tonal's workout activity pages did not move on");
    stubTonal();
    tonalApi.activities = [{ id: "r1", startedAt: "2026-12-01" } as unknown as TonalActivity];
    await expect(tonal.poll(secretFor(), undefined, 10, keep)).rejects.toThrow("None of a page of Tonal's workout activities had an id and a start time");
  });

  it("skips activities deleted or still going, and treats a 403 on data as a fault, not a sign-in to redo", async () => {
    tonalApi.activities = [
      activity("going", "2026-12-03T07:00:00.000Z", { completed: false }),
      activity("gone", "2026-12-02T07:00:00.000Z", { deletedAt: "2026-12-02T09:00:00.000Z" }),
      activity("done", "2026-12-01T07:00:00.000Z", { completed: true }),
    ];
    expect((await tonal.poll(secretFor(), undefined, 10, keep)).workouts.map((w) => w.externalId)).toEqual(["done"]);
    tonalApi.status["/movements"] = 403;
    const failed = await tonal.poll(secretFor(), undefined, 10, keep).catch((e: Error) => e);
    expect(failed).not.toBeInstanceOf(ConnectorRefusal);
    expect((failed as Error).message).toBe("Tonal answered GET /movements with HTTP 403");
  });

  it("keeps one Exercise per movement however many blocks repeat it, and asks every workout's title", async () => {
    const repeated = workoutFrom(
      activity("b1", "2026-12-19T07:00:00.000Z", {
        workoutSetActivity: [
          { movementId: "mv-curl", blockNumber: 1, repCount: 10, avgWeight: 15 },
          { movementId: "mv-squat", blockNumber: 2, repCount: 5, avgWeight: 50 },
          { movementId: "mv-curl", blockNumber: 3, repCount: 9, avgWeight: 15 },
        ],
      }),
      new Map(MOVEMENTS.map((m) => [m.id, m])),
    )!;
    expect(repeated.exercises.map((e) => [e.exercise.name, e.sets.length])).toEqual([
      ["Single Arm Curl", 2],
      ["Barbell Back Squat", 1],
    ]);
    tonalApi.activities = Array.from({ length: 40 }, (_, i) => activity(`t${i}`, new Date(Date.parse("2026-12-10T00:00:00Z") - i * 3600_000).toISOString()));
    tonalApi.titles = Object.fromEntries(tonalApi.activities.map((a) => [(a as TonalActivity).workoutId!, `Title ${(a as TonalActivity).id}`]));
    const polled = await tonal.poll(secretFor(), undefined, 100, keep);
    expect(polled.workouts.every((w) => w.title === `Title ${w.externalId}`)).toBe(true);
  });

  it("brings a Member's Tonal workouts in through the core, its movements as the Family's own Exercises", async () => {
    vi.useFakeTimers({ now: NOW });
    vi.stubEnv("CONNECTORS", "tonal");
    vi.stubEnv("CONNECTOR_SEALING_KEY", KEY);
    const t = newTest();
    const { asChild, childId } = await familyWithParentAndChild(t);
    tonalApi.activities = [activity("a1", "2026-12-19T07:00:00.000Z")];
    await asChild.action(api.connections.connect, { connectorId: "tonal", fields: { email: "sam@example.org", password: "right" } });
    await t.mutation(internal.connections.pollDue, {});
    // Only what is due now: a Connection's consent job waits 20 days.
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));
    const workouts = await t.run(async (ctx) => ctx.db.query("workouts").collect());
    expect(workouts).toHaveLength(1);
    expect(workouts[0]).toMatchObject({ memberId: childId, title: "Custom workout", source: { connectorId: "tonal", externalId: "a1" } });
    expect(workouts[0].exercises.map((e) => [e.exerciseId.split(":")[0], e.name, e.equipment])).toEqual([
      ["lib", "Barbell Squat", "tonal"],
      ["custom", "Single Arm Curl", "tonal"],
    ]);
    expect(await t.run(async (ctx) => (await ctx.db.query("connections").collect()).map((c) => [c.cursor, c.error ?? null]))).toEqual([["2026-12-19T07:00:00.000Z|a1", null]]);
  });
});
