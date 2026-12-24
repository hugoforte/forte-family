import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { MAX_IMPORT, REFUSED_SHOWN } from "./connections";
import { ALL_CONNECTORS, enabledConnectors } from "./connectors";
import { ConnectorRefusal, type Connector, type ImportedWorkout, type Polled } from "./connectors/types";
import { familyWithParentAndChild, newTest } from "./test.setup";

const NOW = new Date("2026-12-20T12:00:00Z").getTime();
const KEY = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i)));
const SQUAT = "lib:Barbell_Squat";
// The scheduler moves the fake clock on by a millisecond or so.
const near = (at: number) => expect.closeTo(at, -2);

const imported = (externalId: string, over: Partial<ImportedWorkout> = {}): ImportedWorkout => ({
  externalId,
  at: NOW - 60 * 60 * 1000,
  title: `Session ${externalId}`,
  exercises: [{ exercise: { externalId: "sq", name: "Back Squat", type: "weightReps", catalogId: SQUAT }, sets: [{ kind: "normal", reps: 5, weightKg: 60, done: true }] }],
  ...over,
});

// A Connector the tests drive: the secret its next poll rotates to, what it
// then gives or throws, and the secrets it was handed.
const fake = vi.hoisted(() => ({ next: null as unknown, rotate: undefined as string | undefined, seen: [] as string[], limits: [] as number[] }));
const connector: Connector = {
  id: "fake",
  name: "Fake Gym",
  area: "training",
  signIn: {
    kind: "password",
    fields: [
      { name: "email", label: "Email", secret: false },
      { name: "password", label: "Password", secret: true },
    ],
  },
  arrives: { kind: "poll", everyMinutes: 30 },
  connect: async (fields) => {
    if (fields.password !== "right") throw new ConnectorRefusal("Fake Gym did not accept that email and password");
    return { account: fields.email, secret: "token-1", cursor: "c0" };
  },
  poll: async (secret, _cursor, limit, keep) => {
    fake.seen.push(secret);
    fake.limits.push(limit);
    if (fake.rotate !== undefined) await keep(fake.rotate);
    if (fake.next instanceof Error) throw fake.next;
    return fake.next as Polled;
  },
};

async function setup() {
  const t = newTest();
  return { t, ...(await familyWithParentAndChild(t)) };
}
type T = Awaited<ReturnType<typeof setup>>["t"];
const connections = (t: T) => t.run(async (ctx) => ctx.db.query("connections").collect());
const workouts = (t: T) => t.run(async (ctx) => ctx.db.query("workouts").collect());
const activity = (t: T) => t.run(async (ctx) => (await ctx.db.query("activity").collect()).map((a) => [a.action, a.summary]));

async function poll(t: T) {
  await t.mutation(internal.connections.pollDue, {});
  // Only what is due now: a Connection's consent job waits 20 days.
  await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("CONNECTORS", "fake");
  vi.stubEnv("CONNECTOR_SEALING_KEY", KEY);
  ALL_CONNECTORS.fake = connector;
  fake.next = { workouts: [] };
  fake.rotate = undefined;
  fake.seen = [];
  fake.limits = [];
});

afterEach(() => {
  delete ALL_CONNECTORS.fake;
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("Connections", () => {
  it("sign a Member in once, keep only a sealed secret, and show the Connection to them alone", async () => {
    const { t, asChild, asParent } = await setup();
    expect(await asChild.query(api.connections.available, {})).toEqual([{ id: "fake", name: "Fake Gym", fields: connector.signIn.fields }]);
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    expect(await asChild.query(api.connections.mine, {})).toEqual([{ _id: expect.any(String), connectorId: "fake", name: "Fake Gym", account: "sam@gym.example", paused: false, refused: [], moreRefused: false }]);
    expect(await asParent.query(api.connections.mine, {})).toEqual([]);
    const [row] = await connections(t);
    expect(row.sealed).toMatch(/^v1:/);
    expect(JSON.stringify(row)).not.toContain("token-1");
    expect(JSON.stringify(row)).not.toContain("right");
    expect(await activity(t)).toEqual([["connection.added", "Fake Gym (sam@gym.example)"]]);
    await expect(asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } })).rejects.toMatchObject({
      data: "You are already connected to Fake Gym; disconnect first",
    });
  });

  it("say what the service refused, and keep nothing", async () => {
    const { t, asChild } = await setup();
    await expect(asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "wrong" } })).rejects.toMatchObject({
      data: "Fake Gym did not accept that email and password",
    });
    await expect(asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: " " } })).rejects.toMatchObject({ data: "Password is needed" });
    expect(await connections(t)).toEqual([]);
  });

  it("refuse a Connector the deployment has not turned on, and a Member without Act in Training", async () => {
    const { t, asParent, asChild, childId } = await setup();
    vi.stubEnv("CONNECTORS", "");
    expect(await asChild.query(api.connections.available, {})).toEqual([]);
    await expect(asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "a", password: "right" } })).rejects.toMatchObject({ data: "Fake Gym is not turned on for this Family" });
    vi.stubEnv("CONNECTORS", "fake");
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "training", level: "suggest" });
    await expect(asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "a", password: "right" } })).rejects.toMatchObject({
      data: "A Connection logs Workouts as yours, so it needs Act in Training",
    });
    expect(await connections(t)).toEqual([]);
  });

  it("bring each Workout in once, as the Member's, with the rotated secret kept sealed", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    fake.rotate = "token-2";
    fake.next = { workouts: [imported("1"), imported("2")], cursor: "c2" };
    await poll(t);
    fake.rotate = undefined;
    expect(fake.seen).toEqual(["token-1"]);
    expect(await workouts(t)).toMatchObject([
      { memberId: childId, title: "Session 1", source: { connectorId: "fake", externalId: "1" }, exercises: [{ name: "Barbell Squat" }] },
      { memberId: childId, title: "Session 2" },
    ]);
    expect((await connections(t))[0]).toMatchObject({ cursor: "c2", lastPolledAt: near(NOW), failures: 0, nextPollAt: near(NOW + 30 * 60_000) });
    expect((await activity(t)).at(-1)).toEqual(["workout.imported", "2 Workouts from Fake Gym"]);

    // Not due yet: nothing runs. Then due, with one Workout seen before.
    await poll(t);
    expect(fake.seen).toHaveLength(1);
    vi.setSystemTime(NOW + 31 * 60_000);
    fake.next = { workouts: [imported("2"), imported("3")] };
    await poll(t);
    expect(fake.seen).toEqual(["token-1", "token-2"]);
    expect((await workouts(t)).map((w) => w.title)).toEqual(["Session 1", "Session 2", "Session 3"]);
  });

  it("leave a Connection of a Connector turned off as it is, and poll it once the Connector is on again", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    const before = await connections(t);
    vi.stubEnv("CONNECTORS", "");
    vi.setSystemTime(NOW + 31 * 60_000);
    await poll(t);
    expect(fake.seen).toEqual([]);
    expect(await connections(t)).toEqual(before);
    vi.stubEnv("CONNECTORS", "fake");
    await poll(t);
    expect(fake.seen).toEqual(["token-1"]);
  });

  it("keep a Workout the Training rules refuse on the Connection until the Member brings it in or dismisses it", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    // A clock fault at the service dates two Workouts a week ahead.
    const ahead = NOW + 7 * 24 * 60 * 60 * 1000;
    fake.next = { workouts: [imported("1", { at: ahead }), imported("2"), imported("3", { at: ahead })] };
    await poll(t);
    expect((await workouts(t)).map((w) => w.title)).toEqual(["Session 2"]);
    const [c] = await asChild.query(api.connections.mine, {});
    expect(c.error).toBeUndefined();
    expect(c.refused).toEqual([
      { _id: expect.any(String), title: "Session 1", reason: "That is not when the Workout was", canRetry: true },
      { _id: expect.any(String), title: "Session 3", reason: "That is not when the Workout was", canRetry: true },
    ]);

    // A later poll that refuses nothing keeps them.
    vi.setSystemTime(NOW + 31 * 60_000);
    fake.next = { workouts: [] };
    await poll(t);
    expect((await asChild.query(api.connections.mine, {}))[0].refused).toHaveLength(2);

    // Still refused before its time; brought in once the week has passed.
    await expect(asChild.mutation(api.connections.retryRefused, { refusedId: c.refused[0]._id })).resolves.toEqual({ status: "refused", reason: "That is not when the Workout was" });
    vi.setSystemTime(ahead);
    expect(await asChild.mutation(api.connections.retryRefused, { refusedId: c.refused[0]._id })).toEqual({ status: "added" });
    expect((await workouts(t)).map((w) => w.title)).toEqual(["Session 2", "Session 1"]);
    expect((await activity(t)).at(-1)).toEqual(["workout.imported", "1 Workout from Fake Gym"]);
    await asChild.mutation(api.connections.dismissRefused, { refusedId: c.refused[1]._id });
    expect((await asChild.query(api.connections.mine, {}))[0].refused).toEqual([]);
  });

  it("keep refused Workouts of the same title each, naming none of them lost", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    const ahead = NOW + 7 * 24 * 60 * 60 * 1000;
    fake.next = { workouts: [imported("1", { at: ahead, title: "Strength" }), imported("2", { at: ahead, title: "Strength" })] };
    await poll(t);
    const [c] = await asChild.query(api.connections.mine, {});
    expect(c.error).toBeUndefined();
    expect(c.refused.map((r) => r.title)).toEqual(["Strength", "Strength"]);
  });

  it("show refused Workouts only with Access to Training, and let them be tried again or dismissed only with Act", async () => {
    const { t, asChild, asParent, childId } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    fake.next = { workouts: [imported("1", { at: NOW + 7 * 24 * 60 * 60 * 1000 })] };
    await poll(t);
    const [refused] = (await asChild.query(api.connections.mine, {}))[0].refused;
    const setTraining = (level: "off" | "see") => asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "training", level });

    await setTraining("see");
    expect((await asChild.query(api.connections.mine, {}))[0].refused).toHaveLength(1);
    for (const change of [api.connections.retryRefused, api.connections.dismissRefused]) {
      await expect(asChild.mutation(change, { refusedId: refused._id })).rejects.toMatchObject({ data: "Access to Training is See: no changes" });
    }
    await setTraining("off");
    expect((await asChild.query(api.connections.mine, {}))[0].refused).toEqual([]);
    expect(await t.run(async (ctx) => ctx.db.query("refusedWorkouts").collect())).toHaveLength(1);
  });

  it("bring a refused Workout in again only while its Connector is turned on", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    fake.next = { workouts: [imported("1", { at: NOW + 7 * 24 * 60 * 60 * 1000 })] };
    await poll(t);
    const [refused] = (await asChild.query(api.connections.mine, {}))[0].refused;
    vi.stubEnv("CONNECTORS", "");
    vi.setSystemTime(NOW + 8 * 24 * 60 * 60 * 1000);
    await expect(asChild.mutation(api.connections.retryRefused, { refusedId: refused._id })).rejects.toMatchObject({ data: "Fake Gym is not turned on for this Family" });
    expect(await workouts(t)).toEqual([]);
  });

  it("let only the Member retry or dismiss their refused Workouts, and forget them on Disconnect", async () => {
    const { t, asChild, asParent } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    fake.next = { workouts: [imported("1", { at: NOW + 7 * 24 * 60 * 60 * 1000 })] };
    await poll(t);
    const [c] = await asChild.query(api.connections.mine, {});
    await expect(asParent.mutation(api.connections.dismissRefused, { refusedId: c.refused[0]._id })).rejects.toMatchObject({ data: "That Workout is gone" });
    await expect(asParent.mutation(api.connections.retryRefused, { refusedId: c.refused[0]._id })).rejects.toMatchObject({ data: "That Workout is gone" });
    await asChild.mutation(api.connections.disconnect, { connectionId: c._id });
    expect(await t.run(async (ctx) => ctx.db.query("refusedWorkouts").collect())).toEqual([]);
  });

  it("keep every refused Workout, however many, and show the next as the Member settles the oldest", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    const ahead = NOW + 7 * 24 * 60 * 60 * 1000;
    // Ids that count down, so the order shown is not the order of the ids.
    const names = Array.from({ length: REFUSED_SHOWN + 3 }, (_, i) => String(900 - i));
    fake.next = { workouts: names.map((n) => imported(n, { at: ahead })) };
    await poll(t);
    // A later poll that refuses nothing takes none of them away.
    vi.setSystemTime(NOW + 31 * 60_000);
    fake.next = { workouts: [] };
    await poll(t);

    const mine = async () => (await asChild.query(api.connections.mine, {}))[0];
    const first = await mine();
    expect(first.error).toBeUndefined();
    expect(first.refused.map((r) => r.title)).toEqual(names.slice(0, REFUSED_SHOWN).map((n) => `Session ${n}`));
    expect(first.moreRefused).toBe(true);
    for (const r of first.refused) await asChild.mutation(api.connections.dismissRefused, { refusedId: r._id });

    const rest = await mine();
    expect(rest.refused.map((r) => [r.title, r.canRetry])).toEqual(names.slice(REFUSED_SHOWN).map((n) => [`Session ${n}`, true]));
    expect(rest.moreRefused).toBe(false);
    // Kept whole, so the last of them can still be brought in.
    vi.setSystemTime(ahead);
    expect(await asChild.mutation(api.connections.retryRefused, { refusedId: rest.refused[2]._id })).toEqual({ status: "added" });
    expect((await workouts(t)).map((w) => w.title)).toEqual([`Session ${names.at(-1)}`]);
  });

  it("tell a Parent that a Child's Workouts wait, until the Child has settled them", async () => {
    const { t, asChild, asParent } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    const seen = async () => (await asParent.query(api.connections.children, {}))[0].notBroughtIn;
    expect(await seen()).toBeUndefined();
    fake.next = { workouts: ["2", "1"].map((n) => imported(n, { at: NOW + 7 * 24 * 60 * 60 * 1000 })) };
    await poll(t);
    expect(await seen()).toEqual({ title: "Session 2", reason: "That is not when the Workout was", more: true });
    for (const [i, left] of [{ title: "Session 1", reason: "That is not when the Workout was", more: false }, undefined].entries()) {
      const [c] = await asChild.query(api.connections.mine, {});
      expect(c.refused).toHaveLength(2 - i);
      await asChild.mutation(api.connections.dismissRefused, { refusedId: c.refused[0]._id });
      expect(await seen()).toEqual(left);
    }
  });

  it("forget every refused Workout on Disconnect, more than one mutation deletes at once", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    fake.next = { workouts: Array.from({ length: 2 * REFUSED_SHOWN + 1 }, (_, i) => imported(String(i), { at: NOW + 7 * 24 * 60 * 60 * 1000 })) };
    await poll(t);
    const left = () => t.run(async (ctx) => (await ctx.db.query("refusedWorkouts").collect()).length);
    expect(await left()).toBe(2 * REFUSED_SHOWN + 1);
    const [c] = await asChild.query(api.connections.mine, {});
    await asChild.mutation(api.connections.disconnect, { connectionId: c._id });
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));
    expect(await left()).toBe(0);
  });

  it("bring in an Exercise the catalog lacks as the Family's own, once, and reuse one of the same name", async () => {
    const { t, asChild, asParent } = await setup();
    await asParent.mutation(api.exercises.add, { name: "Sled push", type: "weightDistance" });
    await asParent.mutation(api.exercises.add, { name: "Neutral Grip Row", type: "reps" });
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    const set = { kind: "normal" as const, reps: 8, weightKg: 30, done: true };
    const session = (id: string) =>
      imported(id, {
        exercises: [
          { exercise: { externalId: "m-1", name: "Lateral Raise Pulse", type: "weightReps", equipment: "Tonal" }, sets: [set] },
          { exercise: { externalId: "m-2", name: "sled  PUSH", type: "weightDistance" }, sets: [{ kind: "normal", weightKg: 30, distanceM: 20, done: true }] },
          { exercise: { externalId: "m-3", name: "Neutral Grip Row", type: "weightReps" }, sets: [set] },
          { exercise: { externalId: "m-4", name: "Gone", type: "weightReps", catalogId: "lib:Nope" }, sets: [set] },
        ],
      });
    fake.next = { workouts: [session("1"), session("2")] };
    await poll(t);
    const own = await t.run(async (ctx) => (await ctx.db.query("exercises").collect()).map((e) => [e.name, e.type, e.source?.externalId ?? null]));
    expect(own).toEqual([
      ["Sled push", "weightDistance", null],
      ["Neutral Grip Row", "reps", null],
      ["Lateral Raise Pulse", "weightReps", "m-1"],
      ["Neutral Grip Row (Fake Gym)", "weightReps", "m-3"],
      ["Gone", "weightReps", "m-4"],
    ]);
    const [first, second] = await workouts(t);
    expect(first.exercises.map((e) => e.name)).toEqual(["Lateral Raise Pulse", "Sled push", "Neutral Grip Row (Fake Gym)", "Gone"]);
    expect(second.exercises.map((e) => e.exerciseId)).toEqual(first.exercises.map((e) => e.exerciseId));
  });

  it("take the catalog's Exercise of the same name and type, name clashes apart, and show the added ones in the Activity", async () => {
    const { t, asChild, asParent, childId } = await setup();
    await asParent.mutation(api.exercises.add, { name: "Lunge", type: "reps" });
    await asParent.mutation(api.exercises.add, { name: "Lunge (Fake Gym)", type: "duration" });
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    const set = { kind: "normal" as const, reps: 8, weightKg: 30, done: true };
    fake.next = {
      workouts: [
        imported("1", {
          exercises: [
            { exercise: { externalId: "m-goblet", name: "Goblet  squat", type: "weightReps" }, sets: [set] },
            { exercise: { externalId: "m-face", name: "Face Pull", type: "duration" }, sets: [{ kind: "normal", durationS: 30, done: true }] },
            { exercise: { externalId: "m-lunge", name: "Lunge", type: "weightReps" }, sets: [set] },
          ],
        }),
      ],
    };
    await poll(t);
    const [workout] = await workouts(t);
    expect(workout.exercises.map((e) => [e.exerciseId.split(":")[0], e.name])).toEqual([
      ["lib", "Goblet Squat"],
      ["custom", "Face Pull (Fake Gym)"],
      ["custom", "Lunge (Fake Gym 2)"],
    ]);
    const added = await t.run(async (ctx) => (await ctx.db.query("exercises").collect()).filter((e) => e.source).map((e) => e.createdById));
    expect(added).toEqual([childId, childId]);
    expect(await activity(t)).toContainEqual(["exercise.broughtIn", "2 Exercises from Fake Gym: Face Pull (Fake Gym), Lunge (Fake Gym 2)"]);
  });

  it("refuse a Workout with too many Exercises or Sets before adding any of its Exercises", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    const set = { kind: "normal" as const, reps: 8, weightKg: 30, done: true };
    const many = Array.from({ length: 31 }, (_, i) => ({ exercise: { externalId: `m-${i}`, name: `Made up ${i}`, type: "weightReps" as const }, sets: [set] }));
    const long = [{ exercise: { externalId: "m-long", name: "Made up long", type: "weightReps" as const }, sets: Array.from({ length: 31 }, () => set) }];
    fake.next = { workouts: [imported("wide", { exercises: many }), imported("long", { exercises: long })] };
    await poll(t);
    expect(await workouts(t)).toEqual([]);
    expect(await t.run(async (ctx) => ctx.db.query("exercises").collect())).toEqual([]);
    expect((await asChild.query(api.connections.mine, {}))[0].refused.map((r) => [r.title, r.reason])).toEqual([
      ["Session wide", "A Workout has at most 30 Exercises"],
      ["Session long", "An Exercise has at most 30 Sets"],
    ]);
  });

  it("fail alone: show the failure on the Connection and back off", async () => {
    const { t, asChild } = await setup();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    fake.next = new Error("HTTP 500 from api.fake.example: secret-ish body");
    await poll(t);
    expect((await connections(t))[0]).toMatchObject({ error: "The Connector failed; it will try again later", failures: 1, nextPollAt: near(NOW + 60 * 60_000) });
    expect(console.error).toHaveBeenCalled();
    vi.setSystemTime(NOW + 61 * 60_000);
    fake.next = new ConnectorRefusal("Sign in to Fake Gym again: its password changed");
    await poll(t);
    expect((await connections(t))[0]).toMatchObject({ error: "Sign in to Fake Gym again: its password changed", failures: 2, nextPollAt: near(NOW + 61 * 60_000 + 120 * 60_000) });
    vi.setSystemTime(NOW + 182 * 60_000);
    fake.next = { workouts: [] };
    await poll(t);
    const [healed] = await connections(t);
    expect(healed.failures).toBe(0);
    expect(healed.error).toBeUndefined();
  });

  it("take at most a poll's limit, and poll again soon when the service has more", async () => {
    const { t, asChild } = await setup();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    fake.next = { workouts: [imported("1")], cursor: "c1", more: true };
    await poll(t);
    expect(fake.limits).toEqual([MAX_IMPORT]);
    expect((await connections(t))[0]).toMatchObject({ cursor: "c1", nextPollAt: near(NOW) });
    fake.next = { workouts: Array.from({ length: MAX_IMPORT + 1 }, (_, i) => imported(`many-${i}`)), cursor: "c2" };
    await poll(t);
    expect(await workouts(t)).toHaveLength(1);
    expect((await connections(t))[0]).toMatchObject({ cursor: "c1", error: "The Connector failed; it will try again later" });
  });

  it("keep a rotated secret even when the poll then fails", async () => {
    const { t, asChild } = await setup();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    fake.rotate = "token-2";
    fake.next = new Error("HTTP 503 from api.fake.example");
    await poll(t);
    expect((await connections(t))[0].error).toBe("The Connector failed; it will try again later");
    vi.setSystemTime(NOW + 61 * 60_000);
    fake.rotate = undefined;
    fake.next = { workouts: [] };
    await poll(t);
    expect(fake.seen).toEqual(["token-1", "token-2"]);
  });

  it("bring in each Member's Workouts apart, though the service numbers them alike", async () => {
    const { t, asChild, asParent } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    await asParent.action(api.connections.connect, { connectorId: "fake", fields: { email: "pat@gym.example", password: "right" } });
    fake.next = { workouts: [imported("1")] };
    await poll(t);
    expect(new Set((await workouts(t)).map((w) => w.memberId)).size).toBe(2);
  });

  it("refuse a Workout alone when it is malformed or too large", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    const huge = imported("big", { notes: "x".repeat(70 * 1024) });
    const tagged = { ...imported("ok"), program: { id: "stronglifts", workoutKey: "A" } };
    fake.next = { workouts: [huge, { ...imported("nulls"), durationMin: null, notes: null, timeZone: null }, { ...imported("x"), externalId: 7 }, tagged] as unknown as ImportedWorkout[] };
    await poll(t);
    expect((await workouts(t)).map((w) => w.title)).toEqual(["Session nulls", "Session ok"]);
    // A Connector's Workout never moves a Program.
    expect((await workouts(t))[1].program).toBeUndefined();
    const [c] = await asChild.query(api.connections.mine, {});
    // Neither can be brought in later, so each is kept by name, to dismiss.
    const refused = [
      { _id: expect.any(String), title: "Session big", reason: "it is more than 64 KB", canRetry: false },
      { _id: expect.any(String), title: "Session x", reason: "it has no id at Fake Gym", canRetry: false },
    ];
    expect(c.error).toBeUndefined();
    expect(c.refused).toEqual(refused);
    await expect(asChild.mutation(api.connections.retryRefused, { refusedId: c.refused[1]._id })).rejects.toMatchObject({ data: "Session x cannot be brought in again: it has no id at Fake Gym" });

    // Given again by a later poll, the one with no id is still kept once.
    vi.setSystemTime(NOW + 31 * 60_000);
    fake.next = { workouts: [{ ...imported("x"), externalId: "" }] };
    await poll(t);
    expect((await asChild.query(api.connections.mine, {}))[0].refused).toEqual(refused);
  });

  it("keep each Workout with no id apart by its whole title and its time, once however often it is given", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    const noId = (over: Partial<ImportedWorkout>) => ({ ...imported("x", over), externalId: "" });
    const title = "Upper body ".repeat(6);
    const notes = "x".repeat(70 * 1024);
    const given = [
      // Titles alike for longer than is shown.
      noId({ title: `${title}one` }),
      noId({ title: `${title}two` }),
      // Too large to keep, alike but for the day.
      noId({ title: "Leg day", at: NOW - 24 * 60 * 60_000, notes }),
      noId({ title: "Leg day", at: NOW - 48 * 60 * 60_000, notes }),
      // A title too long for an index.
      noId({ title: "Long ".repeat(20_000) }),
    ];
    const shown = async () => (await asChild.query(api.connections.mine, {}))[0].refused.map((r) => r.title);
    const titles = [title.slice(0, 60), title.slice(0, 60), "Leg day", "Leg day", "Long ".repeat(12)];
    fake.next = { workouts: given };
    await poll(t);
    expect(await shown()).toEqual(titles);

    vi.setSystemTime(NOW + 31 * 60_000);
    fake.next = { workouts: given };
    await poll(t);
    expect(await shown()).toEqual(titles);
    const kept = await t.run(async (ctx) => await ctx.db.query("refusedWorkouts").collect());
    expect(Math.max(...kept.map((r) => r.externalId.length))).toBeLessThan(200);
  });

  it("ask the Member to connect again when the sealing key changed, without calling the service", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    vi.stubEnv("CONNECTOR_SEALING_KEY", btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => 255 - i))));
    await poll(t);
    expect(fake.seen).toEqual([]);
    expect((await connections(t))[0].error).toBe("Connect to Fake Gym again: disconnect, then connect, since its kept sign-in no longer opens");
  });

  it("refuse to connect before signing in when the sealing key is missing", async () => {
    const { t, asChild } = await setup();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const signIn = vi.spyOn(connector, "connect");
    vi.stubEnv("CONNECTOR_SEALING_KEY", "");
    await expect(asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "a", password: "right" } })).rejects.toMatchObject({
      data: "Connectors are not set up on this deployment yet: CONNECTOR_SEALING_KEY is missing or wrong (docs/guides/connectors.md)",
    });
    expect(signIn).not.toHaveBeenCalled();
    expect(await connections(t)).toEqual([]);
  });

  it("stop calling the service for a Member without Act in Training, and drop a removed Member's Connections", async () => {
    const { t, asChild, asParent, childId } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "training", level: "off" });
    await poll(t);
    expect(fake.seen).toEqual([]);
    expect((await connections(t))[0].error).toBe("A Connection logs Workouts as yours, so it needs Act in Training");
    await asParent.mutation(api.members.remove, { memberId: childId });
    expect(await connections(t)).toEqual([]);
    // Their consent and refused Workouts go with them.
    const left = await t.run(async (ctx) => ({
      consents: (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => j.name.includes("renewConsent") && j.state.kind === "pending"),
      refused: await ctx.db.query("refusedWorkouts").collect(),
    }));
    expect(left).toEqual({ consents: [], refused: [] });
  });

  it("let a Parent disconnect a Child's Connection, never another Parent's", async () => {
    const { t, asParent, parentId } = await setup();
    const otherParent = await t.run(async (ctx) => ctx.db.insert("members", { name: "Alex", email: "alex@example.org", role: "parent", workosUserId: "user_alex" }));
    const asOther = t.withIdentity({ subject: "user_alex" });
    await asOther.action(api.connections.connect, { connectorId: "fake", fields: { email: "alex@gym.example", password: "right" } });
    const [theirs] = await asOther.query(api.connections.mine, {});
    await expect(asParent.mutation(api.connections.disconnect, { connectionId: theirs._id })).rejects.toMatchObject({ data: "That Connection is gone" });
    expect((await connections(t)).map((c) => c.memberId)).toEqual([otherParent]);
    expect(parentId).not.toBe(otherParent);
  });

  it("disconnect the Member's own, leaving the Workouts brought in, and never a Parent's for a Child", async () => {
    const { t, asChild, asParent } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    await asParent.action(api.connections.connect, { connectorId: "fake", fields: { email: "pat@gym.example", password: "right" } });
    fake.next = { workouts: [imported("1")] };
    await poll(t);
    const [mine] = await asChild.query(api.connections.mine, {});
    const [parents] = await asParent.query(api.connections.mine, {});
    await expect(asChild.mutation(api.connections.disconnect, { connectionId: parents._id })).rejects.toMatchObject({ data: "That Connection is gone" });
    await asChild.mutation(api.connections.disconnect, { connectionId: mine._id });
    expect((await connections(t)).map((c) => c.account)).toEqual(["pat@gym.example"]);
    expect(await workouts(t)).toHaveLength(2);
    expect((await activity(t)).at(-1)).toEqual(["connection.removed", "Fake Gym (sam@gym.example)"]);
  });

  it("show Parents each Child's Connections, never the sign-in, and let a Parent disconnect one", async () => {
    const { t, asChild, asParent, childId } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    await asParent.action(api.connections.connect, { connectorId: "fake", fields: { email: "pat@gym.example", password: "right" } });
    await expect(asChild.query(api.connections.children, {})).rejects.toThrow("Only a Parent can do this");
    const children = await asParent.query(api.connections.children, {});
    expect(children).toEqual([{ _id: expect.any(String), memberId: childId, memberName: "Sam", connectorId: "fake", name: "Fake Gym", account: "sam@gym.example", paused: false }]);
    expect(JSON.stringify(children)).not.toContain("v1:");
    await asParent.mutation(api.connections.disconnect, { connectionId: children[0]._id });
    expect((await connections(t)).map((c) => c.account)).toEqual(["pat@gym.example"]);
    const [entry] = await t.run(async (ctx) => ctx.db.query("activity").order("desc").take(1));
    expect(entry).toMatchObject({ action: "connection.removed", actorName: "Pat", subjectName: "Sam", summary: "Fake Gym (sam@gym.example)" });
  });

  it("pause a restored Connection its Member had disconnected, until they resume it", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    // The Backup holds the Connection; the Member disconnects after it.
    const [backedUp] = await connections(t);
    await asChild.mutation(api.connections.disconnect, { connectionId: backedUp._id });
    // The restore brings the row back, without the Member's new consent.
    const { _id: _, _creationTime: __, ...row } = backedUp;
    await t.run(async (ctx) => {
      await ctx.db.insert("connections", row);
    });
    vi.setSystemTime(NOW + 31 * 60_000);
    await poll(t);
    expect(fake.seen).toEqual([]);
    const [restored] = await asChild.query(api.connections.mine, {});
    expect(restored.paused).toBe(true);

    await asChild.mutation(api.connections.resume, { connectionId: restored._id });
    expect((await asChild.query(api.connections.mine, {}))[0].paused).toBe(false);
    await poll(t);
    expect(fake.seen).toEqual(["token-1"]);
  });

  it("keep the Member's consent while the Connection stands, and pause one restored from before the consent was last given", async () => {
    const { t, asChild } = await setup();
    await asChild.action(api.connections.connect, { connectorId: "fake", fields: { email: "sam@gym.example", password: "right" } });
    const [backedUp] = await connections(t);
    // A consent job gives the next when it runs, 20 days on.
    vi.advanceTimersByTime(20 * 24 * 60 * 60 * 1000 + 1);
    await t.finishInProgressScheduledFunctions();
    const [renewed] = await connections(t);
    expect(renewed.consentJobId).not.toBe(backedUp.consentJobId);
    expect((await asChild.query(api.connections.mine, {}))[0].paused).toBe(false);
    await poll(t);
    expect(fake.seen).toEqual(["token-1"]);

    // A Backup taken before that, restored in place (an import keeps each _id),
    // holds the job that has run since.
    const { _id: _, _creationTime: __, ...row } = backedUp;
    await t.run(async (ctx) => {
      await ctx.db.replace("connections", renewed._id, row);
    });
    expect((await asChild.query(api.connections.mine, {}))[0].paused).toBe(true);
    // The job given after the Backup runs, and gives no consent back.
    vi.advanceTimersByTime(20 * 24 * 60 * 60 * 1000 + 1);
    await t.finishInProgressScheduledFunctions();
    expect((await asChild.query(api.connections.mine, {}))[0].paused).toBe(true);

    // Resumed, one consent holds, and Disconnect withdraws it.
    await asChild.mutation(api.connections.resume, { connectionId: renewed._id });
    const pendingConsents = () =>
      t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => j.name.includes("renewConsent") && j.state.kind === "pending").length);
    expect(await pendingConsents()).toBe(1);
    await asChild.mutation(api.connections.disconnect, { connectionId: renewed._id });
    expect(await pendingConsents()).toBe(0);
  });

  it("pause a Connection restored onto another deployment, or kept from before consent was asked", async () => {
    const { t, asChild, childId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("connections", { memberId: childId, connectorId: "fake", account: "sam@gym.example", sealed: "v1:x", failures: 0, nextPollAt: NOW, consentJobId: "not-a-job" });
    });
    await poll(t);
    expect(fake.seen).toEqual([]);
    expect((await asChild.query(api.connections.mine, {}))[0].paused).toBe(true);
    await t.run(async (ctx) => {
      const [c] = await ctx.db.query("connections").collect();
      await ctx.db.patch("connections", c._id, { consentJobId: undefined });
    });
    expect((await asChild.query(api.connections.mine, {}))[0].paused).toBe(true);
  });

  it("bring in nothing a poll fetched once its Connection is paused, keeping the cursor for Resume", async () => {
    const { t, childId } = await setup();
    // A poll already under way when a restore paused the Connection.
    const connectionId = await t.run(async (ctx) =>
      ctx.db.insert("connections", { memberId: childId, connectorId: "fake", account: "sam@gym.example", sealed: "v1:x", failures: 0, nextPollAt: NOW, cursor: "c1" }),
    );
    await t.mutation(internal.connections.bringIn, { connectionId, workouts: [imported("1")], cursor: "c2", more: false });
    expect(await workouts(t)).toEqual([]);
    expect((await connections(t))[0].cursor).toBe("c1");
  });

  it("let only the Member resume their Connection", async () => {
    const { t, asChild, asParent, childId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("connections", { memberId: childId, connectorId: "fake", account: "sam@gym.example", sealed: "v1:x", failures: 0, nextPollAt: NOW });
    });
    const [c] = await asChild.query(api.connections.mine, {});
    await expect(asParent.mutation(api.connections.resume, { connectionId: c._id })).rejects.toMatchObject({ data: "That Connection is gone" });
  });
});

describe("CONNECTORS", () => {
  it("turns on the Connectors it names, and leaves off, logged, an id that names none and one that polls too often", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const eager: Connector = { ...connector, id: "eager", arrives: { kind: "poll", everyMinutes: 1 } };
    expect(enabledConnectors(" fake , ", { fake: connector })).toEqual([connector]);
    expect(enabledConnectors(undefined, { fake: connector })).toEqual([]);
    expect(enabledConnectors("tonl,fake,eager", { fake: connector, eager })).toEqual([connector]);
    expect(log.mock.calls.map((c) => c[0])).toEqual([
      "CONNECTORS names tonl, which is no Connector; the Connectors are fake, eager",
      "Connector eager polls every 1 minutes; it must wait at least 15, so it is off",
    ]);
  });
});
