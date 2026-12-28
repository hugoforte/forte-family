// Reminders of Doses, from the Medication to what the push service gets, on a
// clock that each test moves. The push service is a stand-in: nothing here is
// sent. All Members and names are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import crons from "./crons";
import { REMINDS_FOR } from "./lib/doseReminders";
import { MAX_MEDICATIONS } from "./lib/healthAccess";
import { EVERY_DAY, type MedicationFields } from "./lib/medicationRules";
import { dayOf } from "./lib/repeat";
import { RETRY_AFTER_MS } from "./pushNode";
import { familyWithParentAndChild, newTest } from "./test.setup";

// A status is what it answers a device with; "none" is no answer at all, which
// ends only for a sender that has a limit of its own.
const service = vi.hoisted(() => ({ got: [] as { at: number; endpoint: string; payload: string; options: Record<string, unknown> }[], status: new Map<string, number | "none">() }));

vi.mock("web-push", () => {
  class WebPushError extends Error {
    constructor(public statusCode: number) {
      super(`HTTP ${statusCode}`);
    }
  }
  return {
    default: {
      WebPushError,
      sendNotification: async ({ endpoint }: { endpoint: string }, payload: string, options: Record<string, unknown>) => {
        const status = service.status.get(endpoint);
        // The clock goes on while the sender waits, for as long as it does.
        if (status === "none") return await new Promise(() => vi.advanceTimersByTime(10_000));
        if (status) throw new WebPushError(status);
        service.got.push({ at: Date.now(), endpoint, payload, options });
      },
    },
  };
});

const NY = "America/New_York";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Monday, January 5, 2026, in New York, from midnight on.
const MONDAY = Date.UTC(2026, 0, 5, 5);
const at = (hour: number, minute = 0, day = 0) => MONDAY + day * DAY + hour * HOUR + minute * MINUTE;
const TABLET: MedicationFields = { name: "White tablet", amount: "10 mg", times: [8 * 60, 20 * 60], days: EVERY_DAY, timeZone: NY, remind: true };
const DROPS: MedicationFields = { ...TABLET, name: "Blue drops", amount: "2 drops" };
const AS_NEEDED: MedicationFields = { ...TABLET, name: "Red syrup", times: [], days: [] };

const endpointOf = (n: number) => `https://fcm.googleapis.com/fcm/send/${n}`;
const device = (n: number) => ({ endpoint: endpointOf(n), p256dh: "B" + "A".repeat(85) + "Q", auth: "a".repeat(21) + "w" });

beforeEach(() => {
  vi.useFakeTimers({ now: at(7) });
  vi.stubEnv("VAPID_PUBLIC_KEY", "public-key");
  vi.stubEnv("VAPID_PRIVATE_KEY", "private-key");
  vi.stubEnv("VAPID_SUBJECT", "https://family.example.org");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  service.got = [];
  service.status.clear();
});

type T = ReturnType<typeof newTest>;
type As = Pick<T, "query" | "mutation">;

// Pat, a Parent, on device 1, and Sam, a Child, on device 2.
async function family() {
  const t = newTest();
  const { parentId, childId, asParent, asChild } = await familyWithParentAndChild(t);
  const pat: As = asParent;
  const sam: As = asChild;
  await pat.mutation(api.push.subscribe, device(1));
  await sam.mutation(api.push.subscribe, device(2));
  return { t, patId: parentId, samId: childId, pat, sam };
}
type Family = Awaited<ReturnType<typeof family>>;

const medicationsOf = async (as: As, memberId: string) => await as.query(api.health.medications, { memberId });
// Added by Pat for Sam, unless said otherwise.
async function added(f: Family, fields: MedicationFields = TABLET, memberId: Id<"members"> = f.samId) {
  await f.pat.mutation(api.health.addMedication, { memberId, ...fields });
  return (await medicationsOf(f.pat, memberId)).taken.at(-1)!._id;
}
async function edited(f: Family, medicationId: Id<"medications">, fields: MedicationFields, starts: "now" | "tomorrow", as: As = f.pat) {
  const { version } = await as.query(api.health.medication, { medicationId });
  return await as.mutation(api.health.editMedication, { medicationId, version, starts, ...fields });
}

const jobs = async (t: T) => await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
const pending = async (t: T) => (await jobs(t)).filter((job) => job.state.kind === "pending");
const rows = async (t: T) => await t.run(async (ctx) => ctx.db.query("doseReminders").collect());

// Moves the clock, and runs each job at the moment that it is due. A test that
// set the clock itself has moved the timers of the jobs before with it: such a
// job runs that much later, and is not waited for.
async function clockTo(t: T, time: number) {
  const late = new Set<string>();
  for (;;) {
    const waiting = (await pending(t)).filter((job) => !late.has(job._id));
    const next = waiting.reduce((first, job) => (job.scheduledTime < first.scheduledTime ? job : first), { _id: "", scheduledTime: time });
    vi.advanceTimersByTime(Math.max(0, next.scheduledTime - Date.now()));
    await t.finishInProgressScheduledFunctions();
    if ((await pending(t)).some((job) => job._id === next._id)) late.add(next._id);
    if (next._id === "" && !(await pending(t)).some((job) => job.scheduledTime <= time && !late.has(job._id))) return;
  }
}

// What the push service got: "Mon 8:00 on 2", on the clock of New York.
const clock = (time: number) =>
  new Date(time).toLocaleString("en-US", { timeZone: NY, weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h23" }).replace(",", "");
const got = () => service.got.map(({ at: time, endpoint }) => `${clock(time)} on ${endpoint.split("/").at(-1)}`);

describe("a Dose's Reminder", () => {
  it("goes to the devices of the Member who takes it, at each time, and to no one else", async () => {
    const f = await family();
    await f.sam.mutation(api.push.subscribe, device(3));
    await added(f);
    await clockTo(f.t, at(12, 0, 1));
    expect(got().sort()).toEqual(["Mon 08:00 on 2", "Mon 08:00 on 3", "Mon 20:00 on 2", "Mon 20:00 on 3", "Tue 08:00 on 2", "Tue 08:00 on 3"]);
  });

  it("says nothing about health: not in its words, its address, its data, or the job that sends it", async () => {
    const f = await family();
    await added(f);
    await clockTo(f.t, at(8));
    expect(service.got).toHaveLength(1);
    const [{ payload, options }] = service.got;
    // The whole of it: a new field in here is a new thing that a lock screen or
    // a push service could show.
    expect(JSON.parse(payload)).toEqual({ title: "ForteFamily", body: "You have a Reminder. Open the app to see it.", url: "/reminder" });
    // The agent is what the request goes out through, and is not sent.
    expect(Object.keys(options).sort()).toEqual(["TTL", "agent", "urgency", "vapidDetails"]);
    const known = JSON.stringify([payload, options, await jobs(f.t), await rows(f.t)]);
    expect(known).not.toMatch(/white|tablet|10 mg|health\/|dose of|taken/i);
  });

  it("is on or off for each Medication, and off for one that nobody turned on", async () => {
    const f = await family();
    const { remind: _, ...unsaid } = TABLET;
    await added(f, unsaid);
    await added(f, { ...DROPS, remind: false });
    const on = await added(f, { ...TABLET, name: "On", times: [9 * 60] });
    expect((await medicationsOf(f.pat, f.samId)).taken.map((m) => m.remind)).toEqual([false, false, true]);
    await clockTo(f.t, at(21));
    expect(got()).toEqual(["Mon 09:00 on 2"]);
    await edited(f, on, { ...TABLET, name: "On", times: [9 * 60], remind: false }, "tomorrow");
    expect(await rows(f.t)).toEqual([]);
    expect(await pending(f.t)).toEqual([]);
  });

  it("can be turned on and off alone, at once, and nothing else of the Medication changes", async () => {
    const f = await family();
    const id = await added(f, { ...TABLET, remind: false });
    const before = await f.pat.query(api.health.medication, { medicationId: id });
    expect(await edited(f, id, TABLET, "tomorrow")).toEqual({ status: "applied" });
    expect(await f.pat.query(api.health.medication, { medicationId: id })).toEqual({ ...before, remind: true, version: 2 });
    expect(await edited(f, id, TABLET, "tomorrow")).toEqual({ status: "unchanged" });
    await clockTo(f.t, at(9));
    expect(got()).toEqual(["Mon 08:00 on 2"]);
  });

  it("stays as it is when an app from before Reminders changes the Medication", async () => {
    const f = await family();
    const { remind: _, ...unsaid } = TABLET;
    const on = await added(f);
    const off = await added(f, { ...DROPS, remind: false });
    expect(await edited(f, on, unsaid, "tomorrow")).toEqual({ status: "unchanged" });
    for (const id of [on, off]) await edited(f, id, { ...unsaid, name: "Another name" }, "tomorrow");
    expect((await medicationsOf(f.pat, f.samId)).taken.map((m) => m.remind)).toEqual([true, false]);
  });

  it("is never for one taken as needed", async () => {
    const f = await family();
    await added(f, AS_NEEDED);
    expect(await pending(f.t)).toEqual([]);
  });

  it("is refused when it is neither on nor off", async () => {
    const f = await family();
    await expect(f.pat.mutation(api.health.addMedication, { memberId: f.samId, ...TABLET, remind: "White tablet" as never })).rejects.toMatchObject({ data: "A Medication's Reminder is on or off" });
  });
});

describe("a Reminder is quiet", () => {
  const cases: Record<string, (f: Family, id: Id<"medications">) => Promise<unknown>> = {
    "when the Dose was marked early": (f, id) => f.sam.mutation(api.health.markDose, { medicationId: id, dueAt: at(8), status: "taken" }),
    "when a Parent marked it as missed": (f, id) => f.pat.mutation(api.health.markDose, { medicationId: id, dueAt: at(8), status: "missed" }),
    "when the Medication was stopped": (f, id) => f.pat.mutation(api.health.stopMedication, { medicationId: id, version: 1 }),
    "when it was deleted": (f, id) => f.pat.mutation(api.health.removeMedication, { medicationId: id, version: 1 }),
    "when it goes by other times now": (f, id) => edited(f, id, { ...TABLET, times: [22 * 60] }, "now"),
    "when it is taken as needed now": (f, id) => edited(f, id, AS_NEEDED, "now"),
    "when the Member's Access to Health is gone": (f) => f.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.samId }, area: "health", level: "off" }),
    "when the Member was removed": (f) => f.pat.mutation(api.members.remove, { memberId: f.samId }),
    "when the device is another Member's now": (f) => f.pat.mutation(api.push.subscribe, device(2)),
    "when the Family has no push set up": async () => vi.stubEnv("VAPID_PRIVATE_KEY", ""),
  };
  for (const [when, change] of Object.entries(cases)) {
    it(when, async () => {
      const f = await family();
      const id = await added(f);
      await clockTo(f.t, at(7, 30));
      await change(f, id);
      await clockTo(f.t, at(12));
      expect(got()).toEqual([]);
    });
  }

  it("for as long as Access is Off, and comes again with it", async () => {
    const f = await family();
    await added(f);
    const access = (level: "off" | "see") => f.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.samId }, area: "health", level });
    await access("off");
    await clockTo(f.t, at(12));
    await access("see");
    await clockTo(f.t, at(12, 0, 1));
    expect(got()).toEqual(["Mon 20:00 on 2", "Tue 08:00 on 2"]);
  });

  it("with no job left for a Medication that was stopped or deleted", async () => {
    const f = await family();
    const [stopped, deleted] = [await added(f), await added(f, DROPS)];
    await f.pat.mutation(api.health.stopMedication, { medicationId: stopped, version: 1 });
    await f.pat.mutation(api.health.removeMedication, { medicationId: deleted, version: 1 });
    expect(await pending(f.t)).toEqual([]);
    // A stopped one says still that it had them, for "Add again".
    expect((await medicationsOf(f.pat, f.samId)).stopped.map((m) => m.remind)).toEqual([true]);
    expect((await rows(f.t)).map(({ medicationId, at: next }) => [medicationId, next])).toEqual([[stopped, undefined]]);
  });

  it("with no job left for a Member who was removed", async () => {
    const f = await family();
    await added(f);
    await f.pat.mutation(api.members.remove, { memberId: f.samId });
    await clockTo(f.t, at(12));
    expect(await pending(f.t)).toEqual([]);
  });

  it("when the Dose is marked while the push service is busy: the next try sends nothing", async () => {
    const f = await family();
    const id = await added(f);
    service.status.set(endpointOf(2), 503);
    await clockTo(f.t, at(8));
    service.status.clear();
    await f.sam.mutation(api.health.markDose, { medicationId: id, dueAt: at(8), status: "taken" });
    await clockTo(f.t, at(12));
    expect(got()).toEqual([]);
  });
});

describe("a Reminder is set again", () => {
  it("by a change that starts now, for what is still to come today", async () => {
    const f = await family();
    const id = await added(f);
    await clockTo(f.t, at(10));
    await edited(f, id, { ...TABLET, times: [9 * 60, 15 * 60] }, "now");
    await clockTo(f.t, at(12, 0, 1));
    expect(got()).toEqual(["Mon 08:00 on 2", "Mon 15:00 on 2", "Tue 09:00 on 2"]);
  });

  it("by a change that starts tomorrow, after today's", async () => {
    const f = await family();
    const id = await added(f);
    await clockTo(f.t, at(10));
    await edited(f, id, { ...TABLET, times: [9 * 60] }, "tomorrow");
    await clockTo(f.t, at(12, 0, 1));
    expect(got()).toEqual(["Mon 08:00 on 2", "Mon 20:00 on 2", "Tue 09:00 on 2"]);
  });

  it("by a change that takes the place of one that waited for tomorrow", async () => {
    const f = await family();
    const id = await added(f);
    await clockTo(f.t, at(10, 30));
    // 10:30 on Monday is already Tuesday in Tokyo. The next day on both clocks
    // begins at 10:00 on Tuesday: until then the first times hold, and 6:00
    // never comes.
    await edited(f, id, { ...TABLET, times: [6 * 60] }, "tomorrow");
    await edited(f, id, { ...TABLET, timeZone: "Asia/Tokyo" }, "tomorrow");
    await clockTo(f.t, at(12, 0, 2));
    expect(got()).toEqual(["Mon 08:00 on 2", "Mon 20:00 on 2", "Tue 08:00 on 2", "Tue 18:00 on 2", "Wed 06:00 on 2"]);
  });

  it("by a move to another clock from tomorrow on, once that day has begun on both", async () => {
    const f = await family();
    const id = await added(f);
    await clockTo(f.t, at(9, 30));
    // Tuesday begins in Tokyo in half an hour, and here at midnight: the Dose of
    // this evening still comes.
    await edited(f, id, { ...TABLET, timeZone: "Asia/Tokyo" }, "tomorrow");
    await clockTo(f.t, at(12, 0, 1));
    expect(got()).toEqual(["Mon 08:00 on 2", "Mon 20:00 on 2", "Tue 06:00 on 2"]);
  });

  it("but not for a Dose that a change removed, when its early mark is taken back", async () => {
    const f = await family();
    const id = await added(f);
    await clockTo(f.t, at(19));
    await f.sam.mutation(api.health.markDose, { medicationId: id, dueAt: at(20), status: "taken" });
    await edited(f, id, { ...TABLET, times: [21 * 60] }, "now");
    const [dose] = await f.t.run(async (ctx) => ctx.db.query("doses").collect());
    await f.sam.mutation(api.health.takeBackDose, { doseId: dose._id, at: dose.at });
    await clockTo(f.t, at(23));
    expect(got()).toEqual(["Mon 08:00 on 2", "Mon 21:00 on 2"]);
  });

  it("by a mark that is taken back before the Dose is due, and not by one after", async () => {
    const f = await family();
    const id = await added(f);
    const back = async (dueAt: number) => {
      const { scheduled } = await f.sam.query(api.health.doses, { memberId: f.samId, from: dueAt, until: dueAt + 1 });
      const { _id: doseId, at: markedAt } = scheduled[0].dose!;
      await f.sam.mutation(api.health.takeBackDose, { doseId, at: markedAt });
    };
    await f.sam.mutation(api.health.markDose, { medicationId: id, dueAt: at(8), status: "taken" });
    await back(at(8));
    await clockTo(f.t, at(9));
    expect(got()).toEqual(["Mon 08:00 on 2"]);
    await f.sam.mutation(api.health.markDose, { medicationId: id, dueAt: at(8), status: "taken" });
    await back(at(8));
    await clockTo(f.t, at(19));
    expect(got()).toEqual(["Mon 08:00 on 2"]);
  });

  it("by a Parent's yes to what a Child asked for, and not by the asking", async () => {
    const f = await family();
    const decide = async () => {
      const [proposal] = (await f.pat.query(api.proposals.pending, {})).entries;
      await f.pat.mutation(api.proposals.decide, { proposalId: proposal._id, approve: true, recordSeen: true });
    };
    await f.sam.mutation(api.health.addMedication, { memberId: f.samId, ...TABLET });
    await clockTo(f.t, at(9));
    expect(await rows(f.t)).toEqual([]);
    await decide();
    await clockTo(f.t, at(21));
    expect(got()).toEqual(["Mon 20:00 on 2"]);

    const [{ _id: id }] = (await medicationsOf(f.sam, f.samId)).taken;
    expect(await edited(f, id, { ...TABLET, remind: false }, "tomorrow", f.sam)).toMatchObject({ status: "proposed" });
    const [ask] = await f.pat.query(api.health.medicationsAsked, { memberId: f.samId });
    const [{ _id: proposalId }] = (await f.pat.query(api.proposals.pending, {})).entries;
    expect(ask.then!.remind).toBe(false);
    // No `starts`: it counts at once, whatever was picked beside it.
    expect(await f.pat.query(api.health.proposedMedication, { proposalId })).toEqual({ now: TABLET, from: expect.any(Number), then: { ...TABLET, remind: false } });
    await clockTo(f.t, at(9, 0, 1));
    expect(got()).toEqual(["Mon 20:00 on 2", "Tue 08:00 on 2"]);
    await decide();
    await clockTo(f.t, at(21, 0, 1));
    expect(got()).toHaveLength(2);
  });

  // What a restore leaves: the rows, and no scheduled jobs.
  const restored = async (t: T) =>
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) await ctx.scheduler.cancel(job._id);
    });

  it("after a restore, by the same command as the Chores' ones", async () => {
    const f = await family();
    const stopped = await added(f, { ...TABLET, name: "Stopped" });
    await added(f);
    await added(f, DROPS, f.patId);
    await f.pat.mutation(api.health.stopMedication, { medicationId: stopped, version: 1 });
    await restored(f.t);
    // Restored two days later: the Doses since are over.
    vi.setSystemTime(at(12, 0, 2));
    expect(await f.t.mutation(internal.push.resyncReminders, {})).toBe(0);
    expect(await pending(f.t)).toHaveLength(2);
    // Run twice, it sets nothing twice.
    await f.t.mutation(internal.push.resyncReminders, {});
    expect(await pending(f.t)).toHaveLength(2);
    await clockTo(f.t, at(21, 0, 2));
    expect(got().sort()).toEqual(["Wed 20:00 on 1", "Wed 20:00 on 2"]);
  });

  it("by itself, every hour, for one that has lost its job", async () => {
    const f = await family();
    await added(f);
    // One whose job failed: nothing else would ever set it again.
    await restored(f.t);
    await clockTo(f.t, at(9));
    expect(got()).toEqual([]);
    expect(await pending(f.t)).toEqual([]);
    await f.t.mutation(internal.doseReminders.mend, {});
    await clockTo(f.t, at(21));
    expect(got()).toEqual(["Mon 20:00 on 2"]);
    // One that is as it should be stays as it is.
    const before = await rows(f.t);
    await f.t.mutation(internal.doseReminders.mend, {});
    expect(await rows(f.t)).toEqual(before);
    expect((crons as unknown as { crons: object }).crons).toMatchObject({ "mend Reminders of Doses": { name: "doseReminders:mend", schedule: { type: "interval", hours: 1 } } });
  });

  it("by itself, for its own day, for one of every few days", async () => {
    const f = await family();
    await added(f, { ...TABLET, days: [], every: { days: 3, first: dayOf(at(0), NY) } });
    await clockTo(f.t, at(21));
    await restored(f.t);
    await f.t.mutation(internal.doseReminders.mend, {});
    expect(await pending(f.t)).toHaveLength(1);
    expect((await rows(f.t)).map((r) => r.at)).toEqual([at(8, 0, 3)]);
  });

  it("not by itself on a deployment for made-up data, where a restore drill puts the Family's for a while", async () => {
    const f = await family();
    await added(f);
    await restored(f.t);
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await f.t.mutation(internal.doseReminders.mend, {});
    expect(await pending(f.t)).toEqual([]);
  });

  it("not for a Member who was removed, whatever sets them again", async () => {
    const f = await family();
    await added(f);
    await f.pat.mutation(api.members.remove, { memberId: f.samId });
    await clockTo(f.t, at(9));
    await f.t.mutation(internal.push.resyncReminders, {});
    await f.t.mutation(internal.doseReminders.mend, {});
    expect(await pending(f.t)).toEqual([]);
  });

  it("by the next mark, were the command after a restore forgotten", async () => {
    const f = await family();
    const id = await added(f);
    await restored(f.t);
    await clockTo(f.t, at(9));
    expect(got()).toEqual([]);
    await f.sam.mutation(api.health.markDose, { medicationId: id, dueAt: at(8), status: "taken" });
    await clockTo(f.t, at(21));
    expect(got()).toEqual(["Mon 20:00 on 2"]);
  });

  it("once, after a restore into the same deployment, which keeps the jobs set after the Backup", async () => {
    const f = await family();
    const id = await added(f);
    const [backup] = await rows(f.t);
    const medication = await f.t.run(async (ctx) => ctx.db.get("medications", id));
    await edited(f, id, { ...TABLET, times: [9 * 60] }, "now");
    await f.t.run(async (ctx) => {
      const { _id, _creationTime, ...fields } = medication!;
      await ctx.db.replace("medications", id, fields);
      const [now] = await ctx.db.query("doseReminders").collect();
      await ctx.db.delete("doseReminders", now._id);
      const { _id: _, _creationTime: __, ...row } = backup;
      await ctx.db.insert("doseReminders", row);
    });
    await f.t.mutation(internal.push.resyncReminders, {});
    await clockTo(f.t, at(12));
    expect(got()).toEqual(["Mon 08:00 on 2"]);
  });
});

describe("one Dose gives one push", () => {
  it("with two Medications at the same time, and one at another time gets its own", async () => {
    const f = await family();
    await added(f);
    await added(f, DROPS);
    await added(f, { ...DROPS, name: "Later", times: [8 * 60 + 30] });
    await clockTo(f.t, at(12));
    expect(got()).toEqual(["Mon 08:00 on 2", "Mon 08:30 on 2"]);
  });

  it("with one of two marked already: the other one still reminds", async () => {
    const f = await family();
    const first = await added(f);
    const second = await added(f, DROPS);
    await f.sam.mutation(api.health.markDose, { medicationId: first, dueAt: at(8), status: "taken" });
    await clockTo(f.t, at(12));
    expect(got()).toEqual(["Mon 08:00 on 2"]);
    await f.sam.mutation(api.health.markDose, { medicationId: second, dueAt: at(20), status: "taken" });
    await clockTo(f.t, at(21));
    expect(got()).toEqual(["Mon 08:00 on 2", "Mon 20:00 on 2"]);
  });

  it("and none when all that is left at that time is a Medication without Reminders", async () => {
    const f = await family();
    const marked = await added(f);
    await added(f, { ...DROPS, remind: false });
    await f.sam.mutation(api.health.markDose, { medicationId: marked, dueAt: at(8), status: "taken" });
    await clockTo(f.t, at(12));
    expect(got()).toEqual([]);
  });

  it("however often its job runs", async () => {
    const f = await family();
    const medicationId = await added(f);
    await clockTo(f.t, at(8));
    for (let i = 0; i < 3; i++) await f.t.mutation(internal.doseReminders.remind, { medicationId, at: at(8) });
    await clockTo(f.t, at(12));
    expect(got()).toEqual(["Mon 08:00 on 2"]);
    expect(await pending(f.t)).toHaveLength(1);
  });

  it("when it is changed in the moment that it is due, before its job ran", async () => {
    const f = await family();
    const id = await added(f);
    await clockTo(f.t, at(8) - 1);
    // Its job runs 3 ms after its time.
    vi.setSystemTime(at(8) + 2);
    await edited(f, id, { ...TABLET, name: "Another name" }, "tomorrow");
    await clockTo(f.t, at(8) + 3);
    await clockTo(f.t, at(12));
    expect(got()).toEqual(["Mon 08:00 on 2"]);
  });

  it("when Reminders are turned off and on again right after it", async () => {
    const f = await family();
    const id = await added(f);
    await clockTo(f.t, at(8));
    await edited(f, id, { ...TABLET, remind: false }, "tomorrow");
    await edited(f, id, TABLET, "tomorrow");
    await clockTo(f.t, at(12));
    expect(got()).toEqual(["Mon 08:00 on 2"]);
  });

  it("to a device that missed it, and not again to one that got it", async () => {
    const f = await family();
    await f.sam.mutation(api.push.subscribe, device(3));
    await added(f);
    service.status.set(endpointOf(3), 503);
    await clockTo(f.t, at(8));
    service.status.clear();
    await clockTo(f.t, at(12));
    expect(service.got.map(({ at: time, endpoint }) => [time - at(8), endpoint])).toEqual([
      [0, endpointOf(2)],
      [RETRY_AFTER_MS, endpointOf(3)],
    ]);
  });

  it("to a device that missed it, also when another one's push service never answers", async () => {
    const f = await family();
    await f.sam.mutation(api.push.subscribe, device(3));
    await added(f);
    service.status.set(endpointOf(2), "none");
    service.status.set(endpointOf(3), 503);
    await clockTo(f.t, at(8));
    service.status.clear();
    await clockTo(f.t, at(12));
    expect(service.got.map(({ at: time, endpoint }) => [time - at(8), endpoint]).sort()).toEqual([
      [10_000 + RETRY_AFTER_MS, endpointOf(2)],
      [10_000 + RETRY_AFTER_MS, endpointOf(3)],
    ]);
  });
});

describe("a Reminder that is late", () => {
  // The backend was away until then, and its job runs only now.
  async function runsAt(time: number) {
    const f = await family();
    const medicationId = await added(f);
    vi.setSystemTime(time);
    await f.t.mutation(internal.doseReminders.remind, { medicationId, at: at(8) });
    await clockTo(f.t, time);
    return f;
  }

  it("still goes out within the hour, and waits at the push service for the rest of it only", async () => {
    await runsAt(at(8, 20));
    expect(got()).toEqual(["Mon 08:20 on 2"]);
    expect(service.got[0].options.TTL).toBe(40 * 60);
  });

  it("does not go out for a Dose of hours ago, and the next one does", async () => {
    const f = await runsAt(at(8) + REMINDS_FOR);
    expect(got()).toEqual([]);
    await clockTo(f.t, at(21));
    expect(got()).toEqual(["Mon 20:00 on 2"]);
  });

  it("is one for all that was due meanwhile", async () => {
    const f = await runsAt(at(20, 10, 1));
    expect(got()).toEqual(["Tue 20:10 on 2"]);
    await clockTo(f.t, at(12, 0, 2));
    expect(got()).toEqual(["Tue 20:10 on 2", "Wed 08:00 on 2"]);
  });

  it("covers another Medication's Dose whose own job is late too", async () => {
    const f = await family();
    await added(f, { ...DROPS, times: [7 * 60 + 30] });
    const medicationId = await added(f);
    vi.setSystemTime(at(8));
    await f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" });
    await f.t.mutation(internal.doseReminders.remind, { medicationId, at: at(8) });
    await clockTo(f.t, at(12));
    expect(got()).toEqual(["Mon 08:00 on 2"]);
  });

  it("waits an hour at the push service for a phone that is off, and no longer", async () => {
    const f = await family();
    await added(f);
    await clockTo(f.t, at(8));
    expect(service.got[0].options).toMatchObject({ TTL: 60 * 60, urgency: "high" });
  });
});

describe("the time of a Reminder", () => {
  it("is on the clock of the Medication, on its days, wherever the Member is", async () => {
    const f = await family();
    // 8:00 in Stockholm is 2:00 in New York. Tuesday and Thursday.
    await added(f, { ...TABLET, times: [8 * 60], days: [2, 4], timeZone: "Europe/Stockholm" });
    await clockTo(f.t, at(0, 0, 8));
    expect(got()).toEqual(["Tue 02:00 on 2", "Thu 02:00 on 2"]);
  });

  it("can be midnight, and a day of the week that is almost a week away", async () => {
    const f = await family();
    await added(f, { ...TABLET, times: [0], days: [1] });
    await clockTo(f.t, at(0, 1, 14));
    expect(got()).toEqual(["Mon 00:00 on 2", "Mon 00:00 on 2"]);
    expect(service.got.map((push) => (push.at - MONDAY) / DAY)).toEqual([7, 14]);
  });

  it("is on every few days, also with a month between two or before the first", async () => {
    const f = await family();
    const first = dayOf(at(0), NY);
    await added(f, { ...TABLET, times: [8 * 60], days: [], every: { days: 2, first } });
    await clockTo(f.t, at(12, 0, 5));
    expect(got()).toEqual(["Mon 08:00 on 2", "Wed 08:00 on 2", "Fri 08:00 on 2"]);
    const { taken: [{ _id }] } = await medicationsOf(f.pat, f.samId);
    // Sunday was next. From now on it is every 31 days, from Monday, January 5.
    await edited(f, _id, { ...TABLET, times: [8 * 60], days: [], every: { days: 31, first } }, "now");
    expect((await rows(f.t)).map((r) => r.at)).toEqual([at(8, 0, 31)]);
    await edited(f, _id, { ...TABLET, times: [8 * 60], days: [], every: { days: 31, first: first + 360 } }, "tomorrow");
    expect((await rows(f.t)).map((r) => r.at)).toEqual([at(8, 0, 360)]);
  });

  it("starts tomorrow and is due on the day of the week before: more than a week ahead", async () => {
    const f = await family();
    const id = await added(f, { ...TABLET, times: [] , days: [] });
    await edited(f, id, { ...TABLET, times: [23 * 60], days: [1] }, "tomorrow");
    await clockTo(f.t, at(0, 0, 8));
    expect(service.got.map((push) => push.at)).toEqual([at(23, 0, 7)]);
  });

  it("is an hour later on the night that skips it, once", async () => {
    vi.setSystemTime(Date.UTC(2026, 2, 7, 17));
    const f = await family();
    await added(f, { ...TABLET, times: [2 * 60 + 30] });
    await clockTo(f.t, Date.UTC(2026, 2, 9, 17));
    expect(got()).toEqual(["Sun 03:30 on 2", "Mon 02:30 on 2"]);
  });

  it("is once for two Doses that the skipped hour puts at one time", async () => {
    vi.setSystemTime(Date.UTC(2026, 2, 7, 17));
    const f = await family();
    await added(f, { ...TABLET, times: [2 * 60 + 30, 3 * 60 + 30] });
    await clockTo(f.t, Date.UTC(2026, 2, 9, 17));
    expect(got()).toEqual(["Sun 03:30 on 2", "Mon 02:30 on 2", "Mon 03:30 on 2"]);
  });

  it("comes once on the night that has it twice, at the first", async () => {
    vi.setSystemTime(Date.UTC(2026, 9, 31, 17));
    const f = await family();
    await added(f, { ...TABLET, times: [60 + 30] });
    await clockTo(f.t, Date.UTC(2026, 10, 2, 17));
    expect(service.got.map((push) => new Date(push.at).toISOString())).toEqual(["2026-11-01T05:30:00.000Z", "2026-11-02T06:30:00.000Z"]);
  });
});

describe("where a Reminder leads", () => {
  const isFor = async (as: As) => await as.query(api.health.hasReminders, {});

  it("is the Medications only for a Member who has Reminders of their own", async () => {
    const f = await family();
    expect([await isFor(f.pat), await isFor(f.sam)]).toEqual([false, false]);
    const id = await added(f);
    // Not for Pat, though Pat may open Sam's Health: a Reminder is Sam's own.
    expect([await isFor(f.pat), await isFor(f.sam)]).toEqual([false, true]);
    await edited(f, id, { ...TABLET, remind: false }, "now");
    expect(await isFor(f.sam)).toBe(false);
  });

  it("is nowhere for one whose Medication was stopped, or whose Access is Off", async () => {
    const f = await family();
    const id = await added(f);
    await f.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.samId }, area: "health", level: "off" });
    expect(await isFor(f.sam)).toBe(false);
    await f.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.samId }, area: "health", level: "act" });
    await f.pat.mutation(api.health.stopMedication, { medicationId: id, version: 1 });
    expect(await isFor(f.sam)).toBe(false);
  });

  it("is refused to everyone who is no Member", async () => {
    const f = await family();
    await expect(isFor(f.t)).rejects.toThrow();
    await expect(isFor(f.t.withIdentity({ subject: "user_stranger" }))).rejects.toThrow();
  });
});

describe("whether a Reminder can arrive", () => {
  const reach = async (as: As, memberId: string) => (await medicationsOf(as, memberId)).reach;

  it("is said to whoever may open the Medications", async () => {
    const f = await family();
    expect(await reach(f.pat, f.samId)).toEqual({ isSetUp: true, hasDevice: true, mayOpen: true });
    await f.sam.mutation(api.push.unsubscribe, { endpoint: endpointOf(2) });
    expect(await reach(f.sam, f.samId)).toEqual({ isSetUp: true, hasDevice: false, mayOpen: true });
    await f.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.samId }, area: "health", level: "off" });
    expect(await reach(f.pat, f.samId)).toEqual({ isSetUp: true, hasDevice: false, mayOpen: false });
    vi.stubEnv("VAPID_SUBJECT", "");
    expect(await reach(f.pat, f.patId)).toEqual({ isSetUp: false, hasDevice: true, mayOpen: true });
  });

  it("holds for as many Medications as a Member can have, all at one time", { timeout: 60_000 }, async () => {
    const f = await family();
    for (let i = 0; i < MAX_MEDICATIONS; i++) await added(f, { ...TABLET, name: `No. ${i}`, times: [8 * 60] });
    await clockTo(f.t, at(9, 0, 1));
    expect(got()).toEqual(["Mon 08:00 on 2", "Tue 08:00 on 2"]);
  });
});
