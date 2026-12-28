// Medications and their Doses over a day, on a clock that each test sets. Who
// may open whose is in health.test.ts. All Members and names are made up.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_DOSES_DELETED, MAX_MEDICATIONS, NO_SUCH_RECORD } from "./lib/healthAccess";
import { MAX_AS_NEEDED, MAX_CORRECTIONS } from "./lib/medications";
import { EVERY_DAY, type MedicationFields } from "./lib/medicationRules";
import { dayOf } from "./lib/repeat";
import { familyWithParentAndChild, newTest } from "./test.setup";

const NY = "America/New_York";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Monday, January 5, 2026, in New York, from midnight on.
const MONDAY = Date.UTC(2026, 0, 5, 5);
const at = (hour: number, minute = 0, day = 0) => MONDAY + day * DAY + hour * HOUR + minute * MINUTE;
const TABLET: MedicationFields = { name: "White tablet", amount: "10 mg", times: [8 * 60, 20 * 60], days: EVERY_DAY, timeZone: NY };
const DROPS: MedicationFields = { name: "Blue drops", amount: "2 drops", times: [], days: [], timeZone: NY };

// The clock alone: what waits for a timer goes on as it does.
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: at(7) }));
afterEach(() => void vi.useRealTimers());

type T = ReturnType<typeof newTest>;
type As = Pick<T, "query" | "mutation">;

async function family(t: T) {
  const { parentId, childId, asParent, asChild } = await familyWithParentAndChild(t);
  const alexId = await t.run(async (ctx) => ctx.db.insert("members", { name: "Alex", email: "alex@example.org", role: "parent", workosUserId: "user_alex" }));
  const alex: As = t.withIdentity({ subject: "user_alex" });
  const pat: As = asParent;
  const sam: As = asChild;
  return { patId: parentId, samId: childId, alexId, pat, sam, alex };
}
type Family = Awaited<ReturnType<typeof family>>;

const medicationsOf = async (as: As, memberId: string) => await as.query(api.health.medications, { memberId });
// Added by Pat for Sam, unless said otherwise.
async function added(f: Family, fields: MedicationFields = TABLET, memberId: Id<"members"> = f.samId) {
  await f.pat.mutation(api.health.addMedication, { memberId, ...fields });
  return (await medicationsOf(f.pat, memberId)).taken.at(-1)!._id;
}
const day = async (as: As, memberId: string, from = at(0), until = from + DAY) => await as.query(api.health.doses, { memberId, from, until });
// "8:00 taken by Pat", on the clock of New York.
const clock = (time: number) => new Date(time).toLocaleTimeString("en-US", { timeZone: NY, hour: "numeric", minute: "2-digit", hourCycle: "h23" });
const read = async (as: As, memberId: string, from?: number, until?: number) =>
  (await day(as, memberId, from, until)).scheduled.map(({ dueAt, dose }) => `${clock(dueAt)} ${dose ? `${dose.status} by ${dose.by.name} at ${clock(dose.at)}` : "not marked"}`);
const doses = async (t: T) => await t.run(async (ctx) => ctx.db.query("doses").collect());

async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (err) {
    if (err instanceof ConvexError) return err.data;
    throw err;
  }
  return "no refusal";
}

describe("a Dose", () => {
  it("is due from its Medication's times, and is marked by whoever holds the bottle, with who and when", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    expect(await read(f.sam, f.samId)).toEqual(["08:00 not marked", "20:00 not marked"]);
    vi.setSystemTime(at(8, 5));
    expect(await f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" })).toEqual({ status: "marked" });
    vi.setSystemTime(at(20, 10));
    expect(await f.alex.mutation(api.health.markDose, { medicationId, dueAt: at(20), status: "missed" })).toEqual({ status: "marked" });
    for (const who of [f.pat, f.sam, f.alex]) expect(await read(who, f.samId)).toEqual(["08:00 taken by Sam at 08:05", "20:00 missed by Alex at 20:10"]);
    // Each reads which mark is their own.
    expect((await day(f.sam, f.samId)).scheduled.map((d) => d.dose!.by.isMe)).toEqual([true, false]);
    expect((await day(f.alex, f.samId)).scheduled.map((d) => d.dose!.by.isMe)).toEqual([false, true]);
    expect((await day(f.pat, f.samId)).scheduled[0]).toMatchObject({ medicationId, name: "White tablet", amount: "10 mg", timeZone: NY });
  });

  it("is one, however often and from however many devices it is marked: the first mark stays", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    vi.setSystemTime(at(8));
    const mark = (as: As, status: "taken" | "missed" = "taken") => as.mutation(api.health.markDose, { medicationId, dueAt: at(8), status });
    const answers = await Promise.all([mark(f.pat), mark(f.pat), mark(f.sam), mark(f.alex)]);
    expect(answers.map((a) => a.status).sort()).toEqual(["already", "already", "already", "marked"]);
    vi.setSystemTime(at(9));
    expect(await mark(f.alex, "missed")).toEqual({ status: "already" });
    expect(await doses(t)).toHaveLength(1);
    expect((await read(f.pat, f.samId))[0]).toMatch(/^08:00 taken by \w+ at 08:00$/);
  });

  it("is taken back in sight of everyone: it is due again, and says who took it back", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    vi.setSystemTime(at(8, 1));
    await f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" });
    const [{ dose }] = (await day(f.sam, f.samId)).scheduled;
    vi.setSystemTime(at(9));
    const takeBack = (as: As) => as.mutation(api.health.takeBackDose, { doseId: dose!._id, at: dose!.at });
    expect(await takeBack(f.sam)).toEqual({ status: "takenBack" });
    expect((await read(f.pat, f.samId))[0]).toBe("08:00 takenBack by Sam at 09:00");
    // Twice is once.
    vi.setSystemTime(at(9, 1));
    expect(await takeBack(f.pat)).toEqual({ status: "takenBack" });
    expect((await read(f.pat, f.samId))[0]).toBe("08:00 takenBack by Sam at 09:00");
    // It can be marked again, in the same row, and an old page cannot take that back.
    vi.setSystemTime(at(9, 5));
    expect(await f.alex.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" })).toEqual({ status: "marked" });
    expect(await refusal(takeBack(f.sam))).toBe("That Dose changed since; look at it again");
    expect((await read(f.pat, f.samId))[0]).toBe("08:00 taken by Alex at 09:05");
    expect(await doses(t)).toHaveLength(1);
  });

  it("that was marked early is still in sight on its day once the Medication is stopped", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    vi.setSystemTime(at(20));
    await f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(8, 0, 1), status: "taken" });
    await f.pat.mutation(api.health.stopMedication, { medicationId, version: 1 });
    expect(await read(f.sam, f.samId, at(0, 0, 1))).toEqual(["08:00 taken by Pat at 20:00"]);
  });

  it("can be marked after midnight for the day before, and stays that day's", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    vi.setSystemTime(at(0, 10, 1));
    await f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(20), status: "taken" });
    expect(await read(f.pat, f.samId)).toEqual(["08:00 not marked", "20:00 taken by Sam at 00:10"]);
    expect(await read(f.pat, f.samId, at(0, 0, 1))).toEqual(["08:00 not marked", "20:00 not marked"]);
  });

  it("is refused where none is due, and days away", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    const mark = (dueAt: number) => refusal(f.pat.mutation(api.health.markDose, { medicationId, dueAt, status: "taken" }));
    vi.setSystemTime(at(12, 0, 6));
    for (const none of [at(8, 1, 6), at(8, 0, 6) + 1, at(9, 0, 6)]) expect(await mark(none)).toBe("That Dose is no longer due; look at the list again");
    // Before it was added.
    expect(await mark(at(20, 0, -1))).toBe("That Dose is no longer due; look at the list again");
    for (const far of [at(8, 0, 3), at(20, 0, 7)]) expect(await mark(far)).toBe("Only the Doses of these days can be marked");
    expect(await doses(t)).toEqual([]);
    for (const near of [at(20, 0, 3), at(20, 0, 6), at(8, 0, 7)]) expect(await mark(near)).toBe("no refusal");
  });

  it("is a taken or a missed one, and nothing else", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    for (const status of ["takenBack", "Taken", undefined, 1]) {
      expect(await refusal(f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(8), status } as never))).toBe("A Dose is marked as taken or as missed");
    }
    // Half a millisecond before a Dose is no other Dose.
    for (const dueAt of [NaN, Infinity, "8", null, at(8) - 0.5]) {
      expect(await refusal(f.pat.mutation(api.health.markDose, { medicationId, dueAt, status: "taken" } as never))).toBe("A Dose needs the time that it was due");
    }
  });

  it("leaves no line in the Activity, and changes nothing of its Medication", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    const before = await f.pat.query(api.activity.recent, {});
    await f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" });
    const [{ dose }] = (await day(f.sam, f.samId)).scheduled;
    await f.sam.mutation(api.health.takeBackDose, { doseId: dose!._id, at: dose!.at });
    expect(await f.pat.query(api.activity.recent, {})).toEqual(before);
    expect(await f.pat.query(api.health.medication, { medicationId })).toMatchObject({ version: 1 });
  });

  it("keeps the time zone of its Medication, whatever days a device asks about", async () => {
    const t = newTest();
    const f = await family(t);
    await added(f);
    // Tuesday in Stockholm is from 18:00 on Monday to 18:00 on Tuesday in New York.
    expect(await read(f.pat, f.samId, at(18), at(18, 0, 1))).toEqual(["20:00 not marked", "08:00 not marked"]);
  });

  it("is given for a few days at once and no more", async () => {
    const t = newTest();
    const f = await family(t);
    await added(f);
    for (const until of [at(0, 0, 5), Infinity, NaN]) expect(await refusal(day(f.pat, f.samId, at(0), until))).toBe("Doses are given for at most 4 days");
    expect((await day(f.pat, f.samId, at(0), at(0, 0, 4))).scheduled).toHaveLength(8);
  });

  it("says that someone marked it who has left the Family since", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    await f.alex.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" });
    await f.pat.mutation(api.members.remove, { memberId: f.alexId });
    expect((await day(f.pat, f.samId)).scheduled[0].dose!.by).toEqual({ isMe: false });
  });

  it("is marked by a Parent for a Child whose changes wait: no mark waits for an answer", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    expect((await day(f.sam, f.samId)).mayMark).toBe(true);
    for (const level of ["suggest", "see"] as const) {
      await f.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.samId }, area: "health", level });
      expect((await day(f.sam, f.samId)).mayMark).toBe(false);
      expect(await refusal(f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" }))).not.toBe("no refusal");
    }
    expect((await day(f.pat, f.samId)).mayMark).toBe(true);
    expect(await f.pat.query(api.proposals.pending, {})).toMatchObject({ entries: [] });
    expect(await doses(t)).toEqual([]);
  });
});

describe("a Dose taken as needed", () => {
  const last = async (as: As, f: Family) => (await day(as, f.samId)).asNeeded[0].last;

  it("says when the last one was and who marked it, also when that was long ago", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f, DROPS);
    expect((await day(f.sam, f.samId)).asNeeded).toMatchObject([{ medicationId, name: "Blue drops", amount: "2 drops", last: [] }]);
    vi.setSystemTime(at(9));
    expect(await f.pat.mutation(api.health.markDose, { medicationId, status: "taken" })).toEqual({ status: "marked" });
    expect(await last(f.sam, f)).toMatchObject([{ status: "taken", at: at(9), by: { name: "Pat", isMe: false } }]);
    vi.setSystemTime(at(9, 0, 100));
    expect((await day(f.sam, f.samId, at(0, 0, 100))).asNeeded[0].last).toMatchObject([{ at: at(9) }]);
  });

  it("is marked once by two who saw the same last one, and by two taps", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f, DROPS);
    const mark = (as: As, last?: string) => as.mutation(api.health.markDose, { medicationId, status: "taken", last });
    vi.setSystemTime(at(8));
    expect(await mark(f.pat)).toEqual({ status: "marked" });
    for (const as of [f.pat, f.sam, f.alex]) expect(await mark(as)).toEqual({ status: "already" });
    const [first] = await last(f.pat, f);
    vi.setSystemTime(at(12));
    expect(await mark(f.sam, first._id)).toEqual({ status: "marked" });
    expect(await mark(f.pat, first._id)).toEqual({ status: "already" });
    expect((await last(f.pat, f)).map((d) => [d.at, d.by.name])).toEqual([[at(12), "Sam"], [at(8), "Pat"]]);
  });

  it("that is taken back no longer counts as the last one", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f, DROPS);
    await f.pat.mutation(api.health.markDose, { medicationId, status: "taken" });
    const [first] = await last(f.pat, f);
    vi.setSystemTime(at(12));
    await f.pat.mutation(api.health.markDose, { medicationId, status: "taken", last: first._id });
    const [second] = await last(f.pat, f);
    await f.sam.mutation(api.health.takeBackDose, { doseId: second._id, at: second.at });
    expect((await last(f.pat, f)).map((d) => d._id)).toEqual([first._id]);
    // Someone may have seen it and gone, so it says who took it back, until
    // the next one is marked.
    const takenBack = async () => (await day(f.alex, f.samId)).asNeeded[0].takenBack;
    expect(await takenBack()).toMatchObject({ status: "takenBack", at: at(12), by: { name: "Sam", isMe: false } });
    expect((await day(f.alex, f.samId, at(0, 0, 1))).asNeeded[0].takenBack).toBeUndefined();
    // Whoever still saw that one looks again.
    expect(await f.pat.mutation(api.health.markDose, { medicationId, status: "taken", last: second._id })).toEqual({ status: "already" });
    vi.setSystemTime(at(13));
    await f.pat.mutation(api.health.markDose, { medicationId, status: "taken", last: first._id });
    expect(await takenBack()).toBeUndefined();
  });

  it("cannot be missed, or be marked for a Medication with times", async () => {
    const t = newTest();
    const f = await family(t);
    const no = "That Medication is not taken as needed now; look at it again";
    const drops = await added(f, DROPS);
    expect(await refusal(f.pat.mutation(api.health.markDose, { medicationId: drops, status: "missed" }))).toBe(no);
    const tablet = await added(f);
    expect(await refusal(f.pat.mutation(api.health.markDose, { medicationId: tablet, status: "taken" }))).toBe(no);
    await f.pat.mutation(api.health.stopMedication, { medicationId: drops, version: 1 });
    expect(await refusal(f.pat.mutation(api.health.markDose, { medicationId: drops, status: "taken" }))).toBe(no);
  });

  it("gives the last of many", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = (await added(f, DROPS)) as Id<"medications">;
    await t.run(async (ctx) => {
      for (let i = 0; i < 50; i++) await ctx.db.insert("doses", { memberId: f.samId, medicationId, status: "taken", at: at(7, i), byId: f.patId });
    });
    const found = await last(f.sam, f);
    expect(found).toHaveLength(MAX_AS_NEEDED);
    expect(found[0].at).toBe(at(7, 49));
  });
});

describe("a Medication", () => {
  const edit = (f: Family, medicationId: string, change: Partial<MedicationFields>, starts: "now" | "tomorrow", version = 1) =>
    f.pat.mutation(api.health.editMedication, { medicationId, version, starts, ...TABLET, ...change });
  const amounts = async (f: Family, from?: number) => (await day(f.pat, f.samId, from)).scheduled.map((d) => `${clock(d.dueAt)} ${d.amount}`);

  it("that is added in the middle of a day has the Doses still to come, the one of this very minute among them", async () => {
    const t = newTest();
    const f = await family(t);
    vi.setSystemTime(at(12));
    await added(f);
    expect(await read(f.pat, f.samId)).toEqual(["20:00 not marked"]);
    vi.setSystemTime(at(20, 0, 1) + 40_000);
    const other = await added(f, { ...TABLET, name: "Red tablet" });
    expect((await day(f.pat, f.samId, at(0, 0, 1))).scheduled.filter((d) => d.medicationId === other).map((d) => clock(d.dueAt))).toEqual(["20:00"]);
  });

  it("that is stopped in the middle of a day keeps the Doses that were due, and what was marked early", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f, { ...TABLET, times: [8 * 60, 14 * 60, 20 * 60] });
    vi.setSystemTime(at(12));
    await f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(14), status: "taken" });
    expect(await f.pat.mutation(api.health.stopMedication, { medicationId, version: 1 })).toEqual({ status: "applied" });
    expect(await read(f.sam, f.samId)).toEqual(["08:00 not marked", "14:00 taken by Pat at 12:00"]);
    expect(await read(f.sam, f.samId, at(0, 0, 1))).toEqual([]);
    // The one that was due can still be marked, and the one after it cannot.
    expect(await f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "missed" })).toEqual({ status: "marked" });
    expect(await refusal(f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(20), status: "taken" }))).toBe("That Dose is no longer due; look at the list again");
    const { taken, stopped } = await medicationsOf(f.sam, f.samId);
    expect(taken).toEqual([]);
    expect(stopped).toMatchObject([{ _id: medicationId, stoppedAt: at(12), version: 2 }]);
  });

  it("that is stopped cannot be changed or stopped again, only deleted", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    await f.pat.mutation(api.health.stopMedication, { medicationId, version: 1 });
    expect(await refusal(edit(f, medicationId, { amount: "20 mg" }, "now", 2))).toBe("That Medication was stopped");
    expect(await refusal(f.pat.mutation(api.health.stopMedication, { medicationId, version: 2 }))).toBe("That Medication was stopped");
    expect(await f.pat.mutation(api.health.removeMedication, { medicationId, version: 2 })).toEqual({ status: "applied" });
  });

  it("changes from tomorrow on: today's Doses stay as they are", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    vi.setSystemTime(at(12));
    await edit(f, medicationId, { amount: "20 mg", times: [9 * 60, 21 * 60] }, "tomorrow");
    expect(await amounts(f)).toEqual(["08:00 10 mg", "20:00 10 mg"]);
    expect(await amounts(f, at(0, 0, 1))).toEqual(["09:00 20 mg", "21:00 20 mg"]);
    const [{ schedules }] = (await medicationsOf(f.pat, f.samId)).taken;
    expect(schedules).toMatchObject([{ amount: "10 mg", until: at(0, 0, 1) }, { amount: "20 mg", from: at(0, 0, 1) }]);
  });

  it("gives every schedule of the last weeks, and of those before only what it is now and the one before", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    const given = async () => (await medicationsOf(f.pat, f.samId)).taken[0].schedules.map(({ amount }) => amount);
    for (const [i, amount] of ["20 mg", "30 mg", "40 mg"].entries()) {
      vi.setSystemTime(at(12, 0, i + 1));
      await edit(f, medicationId, { amount }, "now", i + 1);
    }
    expect(await given()).toEqual(["10 mg", "20 mg", "30 mg", "40 mg"]);
    // The first one ended on day 1: just under 22 days ago, then 22 days.
    vi.setSystemTime(at(12, 0, 23) - 1);
    expect(await given()).toEqual(["10 mg", "20 mg", "30 mg", "40 mg"]);
    vi.setSystemTime(at(12, 0, 23));
    expect(await given()).toEqual(["20 mg", "30 mg", "40 mg"]);
    vi.setSystemTime(at(12, 0, 400));
    expect(await given()).toEqual(["30 mg", "40 mg"]);
  });

  it("changes from now on: what was due before stays, with the amount it had", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    await f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" });
    vi.setSystemTime(at(12));
    await edit(f, medicationId, { amount: "20 mg", times: [9 * 60, 21 * 60] }, "now");
    expect(await amounts(f)).toEqual(["08:00 10 mg", "21:00 20 mg"]);
    expect((await read(f.pat, f.samId))[0]).toBe("08:00 taken by Pat at 07:00");
  });

  it("never says another amount of a Dose that was marked before the change", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    vi.setSystemTime(at(13));
    await f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(20), status: "taken" });
    vi.setSystemTime(at(14));
    await edit(f, medicationId, { amount: "20 mg" }, "now");
    expect(await amounts(f)).toEqual(["08:00 10 mg", "20:00 10 mg"]);
    // Nor once its time is gone from the schedule.
    await edit(f, medicationId, { amount: "20 mg", times: [21 * 60] }, "now", 2);
    expect(await amounts(f)).toEqual(["08:00 10 mg", "20:00 10 mg", "21:00 20 mg"]);
    // Taken back, one that is still due is due as it is now.
    await edit(f, medicationId, { amount: "20 mg" }, "now", 3);
    const { dose } = (await day(f.pat, f.samId)).scheduled[1];
    await f.pat.mutation(api.health.takeBackDose, { doseId: dose!._id, at: dose!.at });
    expect(await amounts(f)).toEqual(["08:00 10 mg", "20:00 20 mg"]);
  });

  it.each([
    { end: "change", left: ["08:00 not marked", "21:00 not marked"] },
    { end: "stop", left: ["08:00 not marked"] },
  ])("asks for no Dose that a $end took away, also when its mark is taken back", async ({ end, left }) => {
    const f = await family(newTest());
    const medicationId = await added(f);
    vi.setSystemTime(at(13));
    await f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(20), status: "taken" });
    if (end === "change") await edit(f, medicationId, { times: [8 * 60, 21 * 60] }, "now");
    else await f.pat.mutation(api.health.stopMedication, { medicationId, version: 1 });
    const { dose } = (await day(f.pat, f.samId)).scheduled.find((d) => d.dueAt === at(20))!;
    await f.sam.mutation(api.health.takeBackDose, { doseId: dose!._id, at: dose!.at });
    expect(await read(f.pat, f.samId)).toEqual(left);
    expect(await refusal(f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(20), status: "taken" }))).toBe("That Dose is no longer due; look at the list again");
  });

  it("goes over to another clock tomorrow without losing a Dose of today", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    // In Tokyo it is midnight at 10:00 in New York.
    vi.setSystemTime(at(9));
    await edit(f, medicationId, { timeZone: "Asia/Tokyo" }, "tomorrow");
    expect(await read(f.pat, f.samId)).toEqual(["08:00 not marked", "20:00 not marked"]);
    // And one that waits is gone when another takes its place, wherever its midnight was.
    await edit(f, medicationId, { amount: "20 mg" }, "tomorrow", 2);
    await edit(f, medicationId, { amount: "30 mg", times: [3 * 60], timeZone: "America/Los_Angeles" }, "tomorrow", 3);
    expect(await amounts(f)).toEqual(["08:00 10 mg", "20:00 10 mg"]);
    expect(await amounts(f, at(0, 0, 1))).toEqual(["06:00 30 mg"]);
  });

  it("that waits for tomorrow can be changed again, and be made to start now", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    vi.setSystemTime(at(12));
    await edit(f, medicationId, { amount: "20 mg" }, "tomorrow");
    await edit(f, medicationId, { amount: "30 mg" }, "tomorrow", 2);
    expect([...(await amounts(f)), ...(await amounts(f, at(0, 0, 1)))]).toEqual(["08:00 10 mg", "20:00 10 mg", "08:00 30 mg", "20:00 30 mg"]);
    expect(await edit(f, medicationId, { amount: "30 mg" }, "tomorrow", 3)).toEqual({ status: "unchanged" });
    expect(await edit(f, medicationId, { amount: "30 mg" }, "now", 3)).toEqual({ status: "applied" });
    expect(await amounts(f)).toEqual(["08:00 10 mg", "20:00 30 mg"]);
  });

  it("gets a new name at once, and its Doses with it, without another schedule", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    expect(await edit(f, medicationId, { name: "Oval tablet" }, "tomorrow")).toEqual({ status: "applied" });
    expect((await day(f.sam, f.samId)).scheduled.map((d) => d.name)).toEqual(["Oval tablet", "Oval tablet"]);
    expect((await f.pat.query(api.health.medication, { medicationId })).schedules).toHaveLength(1);
    expect(await edit(f, medicationId, { name: " Oval  tablet " }, "tomorrow", 2)).toEqual({ status: "unchanged" });
  });

  it("goes over to as needed, and back, one or the other at a time", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    vi.setSystemTime(at(12));
    await edit(f, medicationId, { times: [], days: [] }, "tomorrow");
    const today = await day(f.pat, f.samId);
    expect([today.scheduled.length, today.asNeeded]).toEqual([2, []]);
    expect(await refusal(f.pat.mutation(api.health.markDose, { medicationId, status: "taken" }))).toMatch(/not taken as needed now/);
    vi.setSystemTime(at(1, 0, 1));
    const next = await day(f.pat, f.samId, at(0, 0, 1));
    expect([next.scheduled.length, next.asNeeded]).toMatchObject([0, [{ medicationId, from: at(0, 0, 1) }]]);
    expect(await f.pat.mutation(api.health.markDose, { medicationId, status: "taken" })).toEqual({ status: "marked" });
  });

  it("goes with its Doses when it is deleted, and leaves those of others", async () => {
    const t = newTest();
    const f = await family(t);
    const [one, other] = [await added(f), await added(f, DROPS)];
    await f.pat.mutation(api.health.markDose, { medicationId: one, dueAt: at(8), status: "taken" });
    await f.pat.mutation(api.health.markDose, { medicationId: other, status: "taken" });
    const [dose] = await doses(t);
    await f.pat.mutation(api.health.removeMedication, { medicationId: one, version: 1 });
    expect((await doses(t)).map((d) => d.medicationId)).toEqual([other]);
    expect(await refusal(f.pat.mutation(api.health.takeBackDose, { doseId: dose._id, at: dose.at }))).toBe(NO_SUCH_RECORD);
  });

  it("with more Doses than one change can delete is stopped instead", { timeout: 60_000 }, async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = (await added(f)) as Id<"medications">;
    await t.run(async (ctx) => {
      for (let i = 0; i <= MAX_DOSES_DELETED; i++) await ctx.db.insert("doses", { memberId: f.samId, medicationId, dueAt: i, status: "taken", at: i, byId: f.samId });
    });
    expect(await refusal(f.pat.mutation(api.health.removeMedication, { medicationId, version: 1 }))).toBe("That Medication has too many Doses to delete at once; stop it instead");
    expect((await medicationsOf(f.pat, f.samId)).taken).toHaveLength(1);
  });

  it("is one of 50 at most, not counting those that were stopped", async () => {
    const t = newTest();
    const f = await family(t);
    const first = await added(f);
    for (let i = 1; i < MAX_MEDICATIONS; i++) await added(f, DROPS);
    const full = "A Member has at most 50 Medications; stop one first";
    expect(await refusal(f.pat.mutation(api.health.addMedication, { memberId: f.samId, ...TABLET }))).toBe(full);
    expect(await refusal(f.sam.mutation(api.health.addMedication, { memberId: f.samId, ...TABLET }))).toBe(full);
    await f.pat.mutation(api.health.stopMedication, { medicationId: first, version: 1 });
    expect(await refusal(f.pat.mutation(api.health.addMedication, { memberId: f.samId, ...TABLET }))).toBe("no refusal");
  });
});

describe("a Child's Medication", () => {
  const TYPED = { ...TABLET, name: "Oval tablet", amount: "20 mg" };
  // Since the minute that it was added in, and its Reminders are off, as nobody
  // turned them on.
  const AS_IT_IS = { now: { ...TABLET, remind: false }, from: at(7) };
  type Ask = { ask: string; make: (f: Family, medicationId: string) => Promise<{ status: string; proposalId?: Id<"proposals"> }>; summary: string; shows: object; asked: object; after: string[] };
  const ASKS: Ask[] = [
    { ask: "add", make: (f) => f.sam.mutation(api.health.addMedication, { memberId: f.samId, ...TYPED }), summary: "Add a Medication for Sam", shows: { then: TYPED }, asked: { ask: "add", then: TYPED }, after: ["White tablet", "Oval tablet"] },
    {
      ask: "change",
      make: (f, medicationId) => f.sam.mutation(api.health.editMedication, { medicationId, version: 1, starts: "now", ...TYPED }),
      summary: "Change a Medication for Sam",
      shows: { ...AS_IT_IS, then: TYPED, starts: "now" },
      asked: { ask: "change", then: TYPED, starts: "now" },
      after: ["Oval tablet"],
    },
    { ask: "stop", make: (f, medicationId) => f.sam.mutation(api.health.stopMedication, { medicationId, version: 1 }), summary: "Stop a Medication for Sam", shows: AS_IT_IS, asked: { ask: "stop" }, after: [] },
    { ask: "delete", make: (f, medicationId) => f.sam.mutation(api.health.removeMedication, { medicationId, version: 1 }), summary: "Delete a Medication for Sam", shows: AS_IT_IS, asked: { ask: "delete" }, after: [] },
  ];
  const approve = (as: As, proposalId: Id<"proposals">) => as.mutation(api.proposals.decide, { proposalId, approve: true, recordSeen: true });
  const names = async (f: Family) => (await medicationsOf(f.pat, f.samId)).taken.map((m) => m.name);

  for (const { ask, make, summary, shows, asked, after } of ASKS) {
    it(`waits for a Parent to ${ask}, who sees what it is, and no summary, Activity or list says its name`, async () => {
      const t = newTest();
      const f = await family(t);
      const medicationId = await added(f);
      const { status, proposalId } = await make(f, medicationId);
      expect(status).toBe("proposed");
      expect(await names(f)).toEqual(["White tablet"]);
      for (const who of [f.pat, f.alex, f.sam]) expect(await who.query(api.health.proposedMedication, { proposalId: proposalId! })).toEqual(shows);
      expect(await f.sam.query(api.health.medicationsAsked, { memberId: f.samId })).toEqual([{ proposalId, ...asked, ...(ask !== "add" && { medicationId }) }]);
      expect(await refusal(f.alex.mutation(api.proposals.decide, { proposalId: proposalId!, approve: true }))).toMatch(/^Look at the record first/);
      await approve(f.alex, proposalId!);
      expect(await names(f)).toEqual(after);
      const texts = JSON.stringify([await f.pat.query(api.activity.recent, {}), await f.pat.query(api.proposals.pending, {}), await f.sam.query(api.proposals.mine, {}), await t.run(async (ctx) => ctx.db.query("proposals").collect())]);
      expect(texts).toContain(summary);
      expect(texts).not.toMatch(/tablet|20 mg|10 mg/i);
      expect(await f.pat.query(api.health.proposedMedication, { proposalId: proposalId! })).toBeNull();
    });
  }

  it("is told apart from an Observation and a Visit, and an app from before Medications cannot approve it unseen", async () => {
    const t = newTest();
    const f = await family(t);
    const { proposalId } = await ASKS[0].make(f, "");
    expect(await refusal(f.pat.query(api.health.proposed, { proposalId: proposalId! }))).toBe("This is about a Medication. Close the app and open it again to see it.");
    expect(await refusal(f.pat.query(api.health.proposedVisit, { proposalId: proposalId! }))).toBe(NO_SUCH_RECORD);
  });

  it("says when it starts only where approving moves the start, also with a new name alone", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    const shown = async (version: number, starts: "now" | "tomorrow", fields: MedicationFields) => {
      const { proposalId } = (await f.sam.mutation(api.health.editMedication, { medicationId, version, starts, ...fields })) as { proposalId: Id<"proposals"> };
      const about = await f.pat.query(api.health.proposedMedication, { proposalId });
      await f.pat.mutation(api.proposals.decide, { proposalId, approve: false });
      return about!.starts;
    };
    expect(await shown(1, "now", { ...TABLET, name: "Oval tablet" })).toBeUndefined();
    expect(await shown(1, "tomorrow", TYPED)).toBe("tomorrow");
    // 20 mg waits for tomorrow. A new name with "Now" brings it forward.
    await f.pat.mutation(api.health.editMedication, { medicationId, version: 1, starts: "tomorrow", ...TABLET, amount: "20 mg" });
    expect(await shown(2, "now", TYPED)).toBe("now");
    expect(await shown(2, "tomorrow", TYPED)).toBeUndefined();
  });

  it("starts when a Parent says yes, not when the Child asked", async () => {
    const t = newTest();
    const f = await family(t);
    const { proposalId } = await f.sam.mutation(api.health.addMedication, { memberId: f.samId, ...TABLET }) as { proposalId: Id<"proposals"> };
    vi.setSystemTime(at(12));
    await approve(f.pat, proposalId);
    expect(await read(f.sam, f.samId)).toEqual(["20:00 not marked"]);
    const { taken: [medication] } = await medicationsOf(f.sam, f.samId);
    const change = await f.sam.mutation(api.health.editMedication, { medicationId: medication._id, version: 1, starts: "tomorrow", ...TABLET, times: [9 * 60] }) as { proposalId: Id<"proposals"> };
    vi.setSystemTime(at(12, 0, 2));
    await approve(f.pat, change.proposalId);
    expect(await read(f.sam, f.samId, at(0, 0, 2), at(0, 0, 4))).toEqual(["08:00 not marked", "20:00 not marked", "09:00 not marked"]);
  });

  it("is asked about once at a time, while its Doses are marked as ever", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    await ASKS[1].make(f, medicationId);
    for (const { make } of ASKS.slice(1)) expect(await refusal(make(f, medicationId))).toBe("You already asked a Parent about this Medication. It waits for their answer.");
    expect(await f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" })).toEqual({ status: "marked" });
    expect(await f.sam.query(api.health.medicationsAsked, { memberId: f.samId })).toHaveLength(1);
  });

  it("that a Parent changes ends the ask that waited about it", async () => {
    const t = newTest();
    const f = await family(t);
    const medicationId = await added(f);
    const { proposalId } = await ASKS[1].make(f, medicationId);
    await f.pat.mutation(api.health.stopMedication, { medicationId, version: 1 });
    expect(await f.pat.query(api.health.proposedMedication, { proposalId: proposalId! })).toBeNull();
    expect(await refusal(approve(f.pat, proposalId!))).toBe("What this is about changed or went since; decline it instead");
  });

  it("leaves one line in the Activity for each change, and a Parent's own leaves none", async () => {
    const t = newTest();
    const f = await family(t);
    const start = (await f.pat.query(api.activity.recent, {})).length;
    for (const memberId of [f.samId, f.patId]) {
      const medicationId = await added(f, TABLET, memberId);
      await edit2(f, medicationId);
      await f.pat.mutation(api.health.stopMedication, { medicationId, version: 2 });
      await f.pat.mutation(api.health.removeMedication, { medicationId, version: 3 });
    }
    const lines = (await f.alex.query(api.activity.recent, {})).slice(0, -start || undefined).map((e) => (e as { summary?: string }).summary);
    expect(lines).toEqual(["deleted a Medication for Sam", "stopped a Medication for Sam", "changed a Medication for Sam", "added a Medication for Sam"]);
  });
  const edit2 = (f: Family, medicationId: string) => f.pat.mutation(api.health.editMedication, { medicationId, version: 1, starts: "now", ...TYPED });
});

// "Mon 5 8:00", on the clock of New York.
const date = (time: number) => `${new Date(time).toLocaleDateString("en-US", { timeZone: NY, weekday: "short" })} ${new Date(time).toLocaleDateString("en-US", { timeZone: NY, day: "numeric" })} ${clock(time)}`;

describe("a Medication taken every few days", () => {
  const FIRST = dayOf(at(0), NY);
  // Every other day at 8:00, from Monday on.
  const EVERY_OTHER: MedicationFields = { ...TABLET, times: [8 * 60], days: [], every: { days: 2, first: FIRST } };
  const edit = async (as: As, medicationId: string, fields: MedicationFields, starts: "now" | "tomorrow") => {
    const { version } = await as.query(api.health.medication, { medicationId });
    return await as.mutation(api.health.editMedication, { medicationId, version, starts, ...fields });
  };
  const DAILY: MedicationFields = { ...TABLET, times: [8 * 60], every: null };
  // What is due in the ten days from a day on.
  const due = async (f: Family, from = 0) => {
    const all = [];
    for (let d = from; d < from + 10; d += 2) all.push(...(await day(f.pat, f.samId, at(0, 0, d), at(0, 0, d + 2))).scheduled.map((x) => date(x.dueAt)));
    return all;
  };

  it("is due on its days and on none between, and is marked like any other", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, EVERY_OTHER);
    expect(await due(f)).toEqual(["Mon 5 08:00", "Wed 7 08:00", "Fri 9 08:00", "Sun 11 08:00", "Tue 13 08:00"]);
    vi.setSystemTime(at(8, 5));
    expect(await f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" })).toEqual({ status: "marked" });
    vi.setSystemTime(at(8, 5, 1));
    expect(await refusal(f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(8, 0, 1), status: "taken" }))).toBe("That Dose is no longer due; look at the list again");
    expect(await f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(8, 0, 2), status: "taken" })).toEqual({ status: "marked" });
  });

  it("begins on a first day that is still to come", async () => {
    const f = await family(newTest());
    await added(f, { ...EVERY_OTHER, every: { days: 3, first: FIRST + 4 } });
    expect(await due(f)).toEqual(["Fri 9 08:00", "Mon 12 08:00"]);
  });

  it("takes the place of every day from now or from tomorrow, and changes no Dose before", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, DAILY);
    vi.setSystemTime(at(12, 0, 2));
    // From tomorrow, Thursday, with today as the day that it is counted from.
    await edit(f.pat, medicationId, { ...EVERY_OTHER, every: { days: 2, first: FIRST + 2 } }, "tomorrow");
    expect(await due(f)).toEqual(["Mon 5 08:00", "Tue 6 08:00", "Wed 7 08:00", "Fri 9 08:00", "Sun 11 08:00", "Tue 13 08:00"]);
    // And another count from now on, while that one waits.
    await edit(f.pat, medicationId, { ...EVERY_OTHER, every: { days: 5, first: FIRST + 3 } }, "now");
    expect(await due(f)).toEqual(["Mon 5 08:00", "Tue 6 08:00", "Wed 7 08:00", "Thu 8 08:00", "Tue 13 08:00"]);
    // Back to every day.
    vi.setSystemTime(at(12, 0, 3));
    await edit(f.pat, medicationId, DAILY, "tomorrow");
    expect(await due(f)).toEqual(["Mon 5 08:00", "Tue 6 08:00", "Wed 7 08:00", "Thu 8 08:00", "Fri 9 08:00", "Sat 10 08:00", "Sun 11 08:00", "Mon 12 08:00", "Tue 13 08:00", "Wed 14 08:00"]);
  });

  it("keeps its days with another amount, another time and another clock", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, EVERY_OTHER);
    vi.setSystemTime(at(12));
    await edit(f.pat, medicationId, { ...EVERY_OTHER, amount: "20 mg", times: [9 * 60] }, "now");
    expect(await due(f)).toEqual(["Mon 5 08:00", "Wed 7 09:00", "Fri 9 09:00", "Sun 11 09:00", "Tue 13 09:00"]);
    // 9:00 in Los Angeles is noon in New York, on the same dates.
    await edit(f.pat, medicationId, { ...EVERY_OTHER, times: [9 * 60], timeZone: "America/Los_Angeles" }, "tomorrow");
    expect(await due(f)).toEqual(["Mon 5 08:00", "Wed 7 12:00", "Fri 9 12:00", "Sun 11 12:00", "Tue 13 12:00"]);
    // The same thing again changes nothing.
    expect(await edit(f.pat, medicationId, { ...EVERY_OTHER, times: [9 * 60], timeZone: "America/Los_Angeles" }, "tomorrow")).toEqual({ status: "unchanged" });
  });

  it("that was stopped keeps its Doses, and one added again counts from its own first day", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, EVERY_OTHER);
    vi.setSystemTime(at(12, 0, 2));
    await f.pat.mutation(api.health.stopMedication, { medicationId, version: 1 });
    vi.setSystemTime(at(7, 0, 5));
    await added(f, { ...EVERY_OTHER, every: { days: 2, first: FIRST + 5 } });
    expect(await due(f)).toEqual(["Mon 5 08:00", "Wed 7 08:00", "Sat 10 08:00", "Mon 12 08:00", "Wed 14 08:00"]);
  });

  it("is refused with a first day more than a year ahead, from a Parent and from a Child", async () => {
    const f = await family(newTest());
    const far = { ...EVERY_OTHER, every: { days: 2, first: FIRST + 367 } };
    const medicationId = await added(f, { ...EVERY_OTHER, every: { days: 2, first: FIRST + 366 } });
    for (const who of [f.pat, f.sam]) {
      expect(await refusal(who.mutation(api.health.addMedication, { memberId: f.samId, ...far }))).toBe("The first day is more than a year ahead");
      expect(await refusal(edit(who, medicationId, far, "now"))).toBe("The first day is more than a year ahead");
    }
  });

  it("is not changed by an app that was open before there was such a thing, not even by its new name", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, EVERY_OTHER);
    // It reads no day of the week, so it shows none, and it knows no `every`.
    const { schedules: [{ days }] } = await f.pat.query(api.health.medication, { medicationId });
    expect(days).toEqual([]);
    const { every: _, ...known } = EVERY_OTHER;
    // With no day, as it opens the form, that app cannot save.
    expect(await refusal(edit(f.pat, medicationId, { ...known, name: "Oval tablet" }, "tomorrow"))).toBe("Pick at least one day of the week");
    for (const who of [f.pat, f.sam]) {
      expect(await refusal(edit(who, medicationId, { ...known, days: EVERY_DAY }, "tomorrow"))).toBe(
        "This Medication is taken every few days, which this open app does not know yet. Close the app and open it again to change it.",
      );
    }
    expect(await due(f)).toHaveLength(5);
    // What it knows of still works there: a mark, and a stop.
    vi.setSystemTime(at(8));
    expect(await f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" })).toEqual({ status: "marked" });
    expect(await f.pat.mutation(api.health.stopMedication, { medicationId, version: 1 })).toEqual({ status: "applied" });
  });

  it("reads with its days in an app that was open before there was such a thing, also where a Parent decides", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, EVERY_OTHER);
    // That app shows the amount beside the name, and "at 8:00 AM" with no day
    // before it, which reads like every day.
    const often = `${EVERY_OTHER.amount}, every other day`;
    const { amount: _, ...plain } = EVERY_OTHER;
    const { proposalId } = (await f.sam.mutation(api.health.addMedication, { memberId: f.samId, ...plain, every: { days: 3, first: FIRST } })) as { proposalId: Id<"proposals"> };
    const { proposalId: change } = (await edit(f.sam, medicationId, { ...EVERY_OTHER, amount: "20 mg" }, "tomorrow")) as { proposalId: Id<"proposals"> };
    const seen = async (knows: { knowsEvery?: boolean }) => {
      const { taken: [{ schedules }] } = await f.pat.query(api.health.medications, { memberId: f.samId, ...knows });
      const one = await f.pat.query(api.health.medication, { medicationId, ...knows });
      const asked = await f.pat.query(api.health.medicationsAsked, { memberId: f.samId, ...knows });
      const [added, changed] = [await f.pat.query(api.health.proposedMedication, { proposalId, ...knows }), await f.pat.query(api.health.proposedMedication, { proposalId: change, ...knows })];
      return [schedules[0], one.schedules[0], ...asked.map(({ then }) => then), added!.then, changed!.now, changed!.then].map((x) => x!.amount);
    };
    expect(await seen({})).toEqual([often, often, "every 3 days", "20 mg, every other day", "every 3 days", often, "20 mg, every other day"]);
    expect(await seen({ knowsEvery: true })).toEqual([EVERY_OTHER.amount, EVERY_OTHER.amount, undefined, "20 mg", undefined, EVERY_OTHER.amount, "20 mg"]);
    // Only what is read, and only for one of every few days.
    await f.pat.mutation(api.proposals.decide, { proposalId, approve: true, recordSeen: true });
    const { taken } = await f.pat.query(api.health.medications, { memberId: f.samId, knowsEvery: true });
    expect(taken.map(({ schedules: [{ amount }] }) => amount)).toEqual([EVERY_OTHER.amount, undefined]);
    await added(f, { ...DAILY, name: "Red tablet" });
    expect((await f.pat.query(api.health.medications, { memberId: f.samId })).taken[2].schedules[0].amount).toBe(DAILY.amount);
    // Stopped, it shows no times, and "Add again" starts with what was typed.
    await f.pat.mutation(api.health.stopMedication, { medicationId, version: 1 });
    expect((await f.pat.query(api.health.medications, { memberId: f.samId })).stopped[0].schedules[0].amount).toBe(EVERY_OTHER.amount);
  });

  it("waits for a Parent when a Child asks for it, who sees its days, however long the yes takes", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, DAILY);
    const { proposalId } = (await edit(f.sam, medicationId, EVERY_OTHER, "tomorrow")) as { proposalId: Id<"proposals"> };
    const then = { days: [], every: { days: 2, first: FIRST } };
    expect(await f.pat.query(api.health.proposedMedication, { proposalId })).toMatchObject({ now: { days: EVERY_DAY }, then, starts: "tomorrow" });
    expect(await f.sam.query(api.health.medicationsAsked, { memberId: f.samId })).toMatchObject([{ then }]);
    vi.setSystemTime(at(12, 0, 3));
    await f.pat.mutation(api.proposals.decide, { proposalId, approve: true, recordSeen: true });
    expect(await due(f, 2)).toEqual(["Wed 7 08:00", "Thu 8 08:00", "Fri 9 08:00", "Sun 11 08:00", "Tue 13 08:00", "Thu 15 08:00"]);
  });
});

describe("past Doses", () => {
  const past = async (as: As, memberId: string, from: number, until: number) => await as.query(api.health.pastDoses, { memberId, from, until });
  // The first three weeks: these are the days 0 to 20.
  const weeks = async (f: Family, who: As = f.pat) => await past(who, f.samId, at(0), at(0, 0, 21));
  const said = ({ dueAt, amount, dose }: { dueAt: number; amount?: string; dose?: { status: string; at: number; by: { name?: string } } }) =>
    `${date(dueAt)} ${amount}: ${dose ? `${dose.status} by ${dose.by.name} at ${date(dose.at)}` : "not marked"}`;

  it("say what was taken, missed and not marked, by whom and when, with the amount of that moment", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, { ...TABLET, times: [8 * 60] });
    const mark = async (as: As, d: number, status: "taken" | "missed") => {
      vi.setSystemTime(at(8, 5, d));
      await as.mutation(api.health.markDose, { medicationId, dueAt: at(8, 0, d), status });
    };
    await mark(f.sam, 0, "taken");
    await mark(f.pat, 1, "missed");
    await mark(f.alex, 3, "taken");
    await f.pat.mutation(api.health.editMedication, { medicationId, version: 1, starts: "now", ...TABLET, times: [8 * 60], amount: "20 mg" });
    vi.setSystemTime(at(12, 0, 30));
    for (const who of [f.pat, f.sam, f.alex]) {
      const { scheduled, asNeeded } = await weeks(f, who);
      expect(scheduled.slice(0, 5).map(said)).toEqual([
        "Mon 5 08:00 10 mg: taken by Sam at Mon 5 08:05",
        "Tue 6 08:00 10 mg: missed by Pat at Tue 6 08:05",
        "Wed 7 08:00 10 mg: not marked",
        "Thu 8 08:00 10 mg: taken by Alex at Thu 8 08:05",
        "Fri 9 08:00 20 mg: not marked",
      ]);
      expect([scheduled.length, asNeeded]).toEqual([21, []]);
    }
  });

  it("keep those of a Medication that was stopped long ago, and none of one that was deleted", async () => {
    const f = await family(newTest());
    const [stopped, deleted] = [await added(f, { ...TABLET, times: [8 * 60] }), await added(f, { ...TABLET, name: "Red tablet", times: [9 * 60] })];
    vi.setSystemTime(at(9));
    await f.pat.mutation(api.health.markDose, { medicationId: stopped, dueAt: at(8), status: "taken" });
    await f.pat.mutation(api.health.markDose, { medicationId: deleted, dueAt: at(9), status: "taken" });
    vi.setSystemTime(at(12, 0, 2));
    await f.pat.mutation(api.health.stopMedication, { medicationId: stopped, version: 1 });
    vi.setSystemTime(at(12, 0, 400));
    expect((await weeks(f)).scheduled.filter((d) => d.medicationId === stopped).map((d) => date(d.dueAt))).toEqual(["Mon 5 08:00", "Tue 6 08:00", "Wed 7 08:00"]);
    expect((await weeks(f)).scheduled).toHaveLength(3 + 21);
    await f.pat.mutation(api.health.removeMedication, { medicationId: deleted, version: 1 });
    expect((await weeks(f)).scheduled).toHaveLength(3);
  });

  it("have a Dose marked the day before its Medication was stopped", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, { ...TABLET, times: [8 * 60] });
    vi.setSystemTime(at(12));
    await f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(8, 0, 1), status: "taken" });
    await f.pat.mutation(api.health.stopMedication, { medicationId, version: 1 });
    vi.setSystemTime(at(12, 0, 9));
    expect((await past(f.pat, f.samId, at(0, 0, 1), at(0, 0, 9))).scheduled.map(said)).toEqual(["Tue 6 08:00 10 mg: taken by Pat at Mon 5 12:00"]);
  });

  it("have each Dose taken as needed at the time that it was taken, and none whose mark was taken back", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, DROPS);
    let last: string | undefined;
    const take = async (as: As, time: number) => {
      vi.setSystemTime(time);
      await as.mutation(api.health.markDose, { medicationId, status: "taken", last });
      const [dose] = (await day(f.pat, f.samId, time - HOUR, time + HOUR)).asNeeded[0].last;
      last = dose._id;
      return dose;
    };
    await take(f.sam, at(9));
    await take(f.pat, at(23, 59));
    const back = await take(f.pat, at(9, 0, 2));
    await f.pat.mutation(api.health.takeBackDose, { doseId: back._id, at: back.at });
    await f.pat.mutation(api.health.stopMedication, { medicationId, version: 1 });
    vi.setSystemTime(at(12, 0, 60));
    const { scheduled, asNeeded } = await weeks(f, f.sam);
    expect(scheduled).toEqual([]);
    expect(asNeeded.map(({ name, amount, dose }) => `${name}, ${amount}: ${dose.by.name} at ${date(dose.at)}`)).toEqual(["Blue drops, 2 drops: Sam at Mon 5 09:00", "Blue drops, 2 drops: Pat at Mon 5 23:59"]);
    // The window ends before its last instant.
    expect((await past(f.pat, f.samId, at(0), at(23, 59))).asNeeded).toHaveLength(1);
    expect((await past(f.pat, f.samId, at(23, 59), at(0, 0, 9))).asNeeded).toHaveLength(1);
  });

  it("come a few weeks at a time, and say whether there are any before", async () => {
    const f = await family(newTest());
    await added(f, { ...TABLET, times: [8 * 60] });
    vi.setSystemTime(at(12, 0, 60));
    const [last, first] = [await past(f.pat, f.samId, at(0, 0, 21), at(0, 0, 42)), await weeks(f)];
    expect([last.scheduled.length, last.olderUntil]).toEqual([21, at(0, 0, 21)]);
    expect([first.scheduled.length, first.olderUntil]).toEqual([21, undefined]);
    // Nothing in these weeks is not the same as nothing before them.
    const { taken: [{ _id: medicationId }] } = await medicationsOf(f.pat, f.samId);
    await f.pat.mutation(api.health.stopMedication, { medicationId, version: 1 });
    // The way back goes to where they end, and passes over the time between.
    expect(await past(f.pat, f.samId, at(0, 0, 380), at(0, 0, 401))).toMatchObject({ scheduled: [], olderUntil: at(12, 0, 61) });
    expect((await past(f.pat, f.samId, at(0, 0, 41), at(0, 0, 62))).scheduled).toHaveLength(20);
    // A Member without any Medication has none.
    expect(await past(f.pat, f.patId, at(0), at(0, 0, 21))).toEqual({ scheduled: [], asNeeded: [], mayMark: true, mayCorrect: true });
    // Three weeks with a longer day are given, and years are not.
    await past(f.pat, f.samId, at(0), at(1, 0, 21));
    for (const until of [at(0, 0, 366), Infinity, NaN]) expect(await refusal(past(f.pat, f.samId, at(0), until))).toBe("Past Doses are given for at most 22 days");
  });

  it("can be marked, and a mark be taken back, for three days, and stay as they are after that", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, { ...TABLET, times: [8 * 60] });
    const mark = (d: number) => f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(8, 0, d), status: "taken" });
    const back = (dose: { _id: string; at: number }) => f.sam.mutation(api.health.takeBackDose, { doseId: dose._id, at: dose.at });
    vi.setSystemTime(at(8, 0, 3));
    expect(await mark(0)).toEqual({ status: "marked" });
    expect(await mark(1)).toEqual({ status: "marked" });
    const [one, two] = (await weeks(f)).scheduled.map((d) => d.dose!);
    vi.setSystemTime(at(8, 1, 3));
    expect(await refusal(back(one))).toBe("A Dose of more than three days ago stays as it is");
    expect(await back(two)).toEqual({ status: "takenBack" });
    expect((await weeks(f)).scheduled.slice(0, 2).map((d) => d.dose!.status)).toEqual(["taken", "takenBack"]);
    expect(await refusal(mark(0))).toBe("no refusal");
    vi.setSystemTime(at(8, 1, 4));
    expect(await refusal(mark(1))).toBe("Only the Doses of these days can be marked");
  });

  it("stay as they are also for one taken as needed, three days after it was taken", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, DROPS);
    await f.pat.mutation(api.health.markDose, { medicationId, status: "taken" });
    const [{ dose }] = (await past(f.pat, f.samId, at(0), at(0, 0, 21))).asNeeded;
    vi.setSystemTime(at(7, 1, 3));
    expect(await refusal(f.pat.mutation(api.health.takeBackDose, { doseId: dose._id, at: dose.at }))).toBe("A Dose of more than three days ago stays as it is");
  });
});

describe("a mark that was wrong", () => {
  type Status = "taken" | "missed" | "notTaken";
  type Read = { _id: string; status: string; at: number; by: { name?: string }; corrections: { _id: string; status: string; at: number; by: { name?: string } }[]; asked?: string };
  const past = async (as: As, f: Family) => await as.query(api.health.pastDoses, { memberId: f.samId, from: at(0), until: at(0, 0, 21) });
  // "taken by Sam at Mon 5 08:05; missed by Pat at Mon 12 09:00": the first
  // mark, and each correction after it.
  const line = ({ corrections, ...first }: Read) => [first, ...corrections].map(({ status, by, at }) => `${status} by ${by.name} at ${date(at)}`).join("; ");
  const correct = async (as: As, dose: Read, status: Status) => await as.mutation(api.health.correctDose, { doseId: dose._id, at: dose.at, last: dose.corrections.at(-1)?._id, status });
  // Sam marked Monday's 8:00 as taken. It is a week later.
  async function wrong(t: T) {
    const f = await family(t);
    const medicationId = await added(f, { ...TABLET, times: [8 * 60] });
    vi.setSystemTime(at(8, 5));
    await f.sam.mutation(api.health.markDose, { medicationId, dueAt: at(8), status: "taken" });
    vi.setSystemTime(at(9, 0, 7));
    const dose = async (as: As = f.pat) => (await past(as, f)).scheduled[0].dose as Read;
    return { ...f, medicationId, dose };
  }

  it("is corrected by a Parent beside the first mark, which stays, with who and when for everyone", async () => {
    const f = await wrong(newTest());
    expect(await correct(f.pat, await f.dose(), "missed")).toEqual({ status: "applied" });
    for (const who of [f.pat, f.sam, f.alex]) expect(line(await f.dose(who))).toBe("taken by Sam at Mon 5 08:05; missed by Pat at Mon 12 09:00");
    // A Parent errs too: each word stays.
    vi.setSystemTime(at(9, 30, 7));
    expect(await correct(f.alex, await f.dose(), "taken")).toEqual({ status: "applied" });
    expect(line(await f.dose())).toBe("taken by Sam at Mon 5 08:05; missed by Pat at Mon 12 09:00; taken by Alex at Mon 12 09:30");
  });

  it("changes nothing else: no other Dose, no schedule, no Reminder, and nothing of the mark itself", async () => {
    const t = newTest();
    const f = await wrong(t);
    await f.pat.mutation(api.health.editMedication, { medicationId: f.medicationId, version: 1, starts: "now", ...TABLET, times: [8 * 60], remind: true });
    const all = async () =>
      await t.run(async (ctx) => ({
        doses: await ctx.db.query("doses").collect(),
        medications: await ctx.db.query("medications").collect(),
        reminders: await ctx.db.query("doseReminders").collect(),
        jobs: await ctx.db.system.query("_scheduled_functions").collect(),
      }));
    const [before, today, others] = [await all(), await day(f.pat, f.samId, at(0, 0, 7)), (await past(f.pat, f)).scheduled.slice(1)];
    await correct(f.pat, await f.dose(), "missed");
    expect(await all()).toEqual(before);
    expect(await day(f.pat, f.samId, at(0, 0, 7))).toEqual(today);
    expect((await past(f.pat, f)).scheduled.slice(1)).toEqual(others);
  });

  it("is one of more than three days ago, that someone marked and nobody took back", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, { ...TABLET, times: [8 * 60] });
    const mark = async (d: number) => await f.pat.mutation(api.health.markDose, { medicationId, dueAt: at(8, 0, d), status: "taken" });
    vi.setSystemTime(at(9));
    await mark(0);
    await mark(1);
    const doses = async () => (await past(f.pat, f)).scheduled.map((d) => d.dose as Read);
    await f.pat.mutation(api.health.takeBackDose, { doseId: (await doses())[1]._id, at: at(9) });
    vi.setSystemTime(at(8, 0, 3));
    const [marked, back] = await doses();
    expect(await refusal(correct(f.pat, marked, "missed"))).toBe("The mark of a Dose of the last three days can be taken back instead");
    vi.setSystemTime(at(8, 0, 3) + 1);
    expect(await correct(f.pat, marked, "missed")).toEqual({ status: "applied" });
    vi.setSystemTime(at(9, 0, 9));
    expect(await refusal(correct(f.pat, back, "missed"))).toBe("Nobody marked that Dose, so there is nothing to correct");
  });

  it("is corrected as the Parent saw it: the same one twice is one, and another one meanwhile is told", async () => {
    const f = await wrong(newTest());
    const seen = await f.dose();
    expect(await correct(f.pat, seen, "taken")).toEqual({ status: "unchanged" });
    expect(await correct(f.pat, seen, "missed")).toEqual({ status: "applied" });
    // A second tap, or the other Parent who saw the same.
    expect(await correct(f.alex, seen, "missed")).toEqual({ status: "unchanged" });
    expect((await f.dose()).corrections).toHaveLength(1);
    await correct(f.pat, await f.dose(), "taken");
    expect(await refusal(correct(f.alex, seen, "missed"))).toBe("That Dose changed since; look at it again");
    expect(await refusal(correct(f.pat, { ...(await f.dose()), at: 1 }, "missed"))).toBe("That Dose changed since; look at it again");
  });

  it("is corrected ten times at most", async () => {
    const f = await wrong(newTest());
    for (let i = 0; i < MAX_CORRECTIONS; i++) await correct(f.pat, await f.dose(), i % 2 === 0 ? "missed" : "taken");
    expect(await refusal(correct(f.pat, await f.dose(), "missed"))).toBe("That Dose was corrected 10 times, so it stays as it is");
  });

  it("of one taken as needed is taken or not taken, never missed, and stays among the past Doses", async () => {
    const f = await family(newTest());
    const medicationId = await added(f, DROPS);
    vi.setSystemTime(at(9, 7));
    await f.sam.mutation(api.health.markDose, { medicationId, status: "taken" });
    vi.setSystemTime(at(9, 0, 7));
    const dose = async () => (await past(f.pat, f)).asNeeded[0].dose as Read;
    expect(await refusal(correct(f.pat, await dose(), "missed"))).toBe("That Dose cannot be corrected to this");
    expect(await correct(f.pat, await dose(), "notTaken")).toEqual({ status: "applied" });
    expect(line(await dose())).toBe("taken by Sam at Mon 5 09:07; notTaken by Pat at Mon 12 09:00");
    // The page of today says it of the last one too, which still names the next mark.
    const [drops] = (await day(f.sam, f.samId, at(0, 0, 7))).asNeeded;
    expect(line(drops.last[0] as Read)).toBe("taken by Sam at Mon 5 09:07; notTaken by Pat at Mon 12 09:00");
    expect(await f.sam.mutation(api.health.markDose, { medicationId, status: "taken", last: drops.last[0]._id })).toEqual({ status: "marked" });
  });

  it("of one that was due is taken or missed", async () => {
    const f = await wrong(newTest());
    expect(await refusal(correct(f.pat, await f.dose(), "notTaken"))).toBe("That Dose cannot be corrected to this");
    for (const status of ["takenBack", "", "toString", 1, undefined]) {
      expect(await refusal(f.pat.mutation(api.health.correctDose, { doseId: (await f.dose())._id, at: at(8, 5), status: status as Status }))).toBe("A Dose is corrected to taken, missed or not taken");
    }
  });

  it("is what a Child asks a Parent to correct, who sees the Dose and answers for it", async () => {
    const t = newTest();
    const f = await wrong(t);
    const { status, proposalId } = (await correct(f.sam, await f.dose(), "missed")) as { status: string; proposalId: Id<"proposals"> };
    expect(status).toBe("proposed");
    for (const who of [f.pat, f.sam, f.alex]) {
      expect(line(await f.dose(who))).toBe("taken by Sam at Mon 5 08:05");
      expect((await f.dose(who)).asked).toBe("missed");
      expect(await who.query(api.health.proposedDose, { proposalId })).toMatchObject({ name: "White tablet", amount: "10 mg", dueAt: at(8), timeZone: NY, dose: { status: "taken", at: at(8, 5) }, then: "missed" });
    }
    expect(await refusal(correct(f.sam, await f.dose(), "missed"))).toBe("You already asked a Parent about this Dose. It waits for their answer.");
    expect(await refusal(f.pat.query(api.health.proposed, { proposalId }))).toBe("This is about a Dose. Close the app and open it again to see it.");
    expect(await refusal(f.pat.query(api.health.proposedMedication, { proposalId }))).toBe(NO_SUCH_RECORD);
    // The Medication itself can still be asked about.
    expect(await f.sam.mutation(api.health.stopMedication, { medicationId: f.medicationId, version: 1 })).toMatchObject({ status: "proposed" });
    vi.setSystemTime(at(18, 0, 7));
    await f.alex.mutation(api.proposals.decide, { proposalId, approve: true, recordSeen: true });
    expect(line(await f.dose(f.sam))).toBe("taken by Sam at Mon 5 08:05; missed by Alex at Mon 12 18:00");
    expect((await f.dose()).asked).toBeUndefined();
    expect(await f.pat.query(api.health.proposedDose, { proposalId })).toBeNull();
    const texts = JSON.stringify([await f.pat.query(api.activity.recent, {}), await f.pat.query(api.proposals.pending, {}), await f.sam.query(api.proposals.mine, {}), await t.run(async (ctx) => ctx.db.query("proposals").collect())]);
    expect(texts).toContain("Correct the mark of a Dose for Sam");
    expect(texts).not.toMatch(/tablet|10 mg|missed/i);
  });

  it("that a Parent corrects first, or whose Medication goes, ends what the Child asked", async () => {
    const f = await wrong(newTest());
    const ask = async (status: Status) => ((await correct(f.sam, await f.dose(), status)) as { proposalId: Id<"proposals"> }).proposalId;
    const first = await ask("missed");
    await correct(f.pat, await f.dose(), "missed");
    const second = await ask("taken");
    await f.pat.mutation(api.health.removeMedication, { medicationId: f.medicationId, version: 1 });
    for (const proposalId of [first, second]) {
      expect(await f.pat.query(api.health.proposedDose, { proposalId })).toBeNull();
      expect(await refusal(f.pat.mutation(api.proposals.decide, { proposalId, approve: true, recordSeen: true }))).toBe("What this is about changed or went since; decline it instead");
    }
  });

  it("leaves one line in the Activity for a Child's, and none for a Parent's own", async () => {
    const f = await wrong(newTest());
    const medicationId = await added(f, DROPS, f.patId);
    await f.pat.mutation(api.health.markDose, { medicationId, status: "taken" });
    vi.setSystemTime(at(9, 0, 14));
    const start = (await f.pat.query(api.activity.recent, {})).length;
    await correct(f.pat, await f.dose(), "missed");
    const [{ dose }] = (await f.pat.query(api.health.pastDoses, { memberId: f.patId, from: at(0), until: at(0, 0, 21) })).asNeeded;
    await correct(f.pat, dose as Read, "notTaken");
    const lines = (await f.alex.query(api.activity.recent, {})).slice(0, -start || undefined).map((e) => (e as { summary?: string }).summary);
    expect(lines).toEqual(["corrected the mark of a Dose for Sam"]);
  });

  it("goes with its Medication, and those of another one stay", async () => {
    const t = newTest();
    const f = await wrong(t);
    const other = await added(f, DROPS);
    await f.pat.mutation(api.health.markDose, { medicationId: other, status: "taken" });
    vi.setSystemTime(at(9, 0, 14));
    await correct(f.pat, await f.dose(), "missed");
    await correct(f.pat, (await past(f.pat, f)).asNeeded[0].dose as Read, "notTaken");
    await f.pat.mutation(api.health.removeMedication, { medicationId: f.medicationId, version: 1 });
    expect(await t.run(async (ctx) => (await ctx.db.query("doseCorrections").collect()).map((c) => c.medicationId))).toEqual([other]);
  });

  it("is corrected by a Parent whose changes wait, once they say yes, and by nobody who may only look", async () => {
    const f = await wrong(newTest());
    const set = async (level: "see" | "suggest") => await f.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.samId }, area: "health", level });
    expect(await past(f.sam, f)).toMatchObject({ mayMark: true, mayCorrect: true });
    await set("suggest");
    expect(await past(f.sam, f)).toMatchObject({ mayMark: false, mayCorrect: true });
    expect(await correct(f.sam, await f.dose(), "missed")).toMatchObject({ status: "proposed" });
    await set("see");
    expect(await past(f.sam, f)).toMatchObject({ mayMark: false, mayCorrect: false });
    // Also to what it is already, where nothing would change.
    for (const status of ["missed", "taken"] as const) expect(await refusal(correct(f.sam, await f.dose(), status))).toBe("Access to Health is See: no changes");
  });
});
