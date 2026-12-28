// What a Child asked for in Health and takes back before a Parent answers
// (health.takeBackAsk, lib/healthAsks.ts), of every kind there is. Who may call
// it is in health.test.ts. All Members, values, reports and files are made up.
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NO_SUCH_RECORD } from "./lib/healthAccess";
import { MAX_WAITING_PER_PROPOSER, proposalKinds } from "./lib/proposals";
import { demoPdf } from "./seedFiles";
import { familyWithParentAndChild, newTest } from "./test.setup";

type T = ReturnType<typeof newTest>;
type As = Pick<T, "query" | "mutation" | "action">;

const DAY = 24 * 60 * 60_000;
const NOW = Date.now();
const TODAY = Math.floor(NOW / DAY) * DAY;
const VISIT = { kind: "dentist", with: "Dr. Ada", at: NOW + DAY };
const MEDICATION = { name: "Blue drops", amount: "2 drops", times: [8 * 60], days: [0, 1, 2, 3, 4, 5, 6], timeZone: "UTC" };
const REPORT = { kind: "labReport", title: "Lipid panel", from: "Northside Lab", at: NOW - DAY };
// No word of these may be in what the Family reads of an ask.
const NAMES = /Ada|Blue|Lipid|Northside|Ferritin|41|Robin/;

// Pat and Alex are Parents, Sam and Robin Children. Sam has one of each record,
// and may only suggest changes, so that each of them waits.
async function family(t: T) {
  const { parentId: pat, childId: sam, asParent: asPat, asChild: asSam } = await familyWithParentAndChild(t);
  const [, robin] = await t.run(async (ctx) => [
    await ctx.db.insert("members", { name: "Alex", email: "alex@example.org", role: "parent" as const, workosUserId: "user_alex" }),
    await ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" as const, workosUserId: "user_robin" }),
  ]);
  const memberId = sam;
  await asPat.mutation(api.health.addObservation, { memberId, kind: "weight", at: NOW - DAY, value: 41 });
  await asPat.mutation(api.health.addVisit, { memberId, ...VISIT });
  await asPat.mutation(api.health.addMedication, { memberId, ...MEDICATION });
  await asPat.mutation(api.health.addDocument, { memberId, ...REPORT, file: demoPdf([["Kept"]]) });
  const [{ _id: observationId }] = await asPat.query(api.health.latest, { memberId });
  const [{ _id: visitId }] = (await asPat.query(api.health.visitsSince, { memberId, since: NOW })).visits;
  const [{ _id: medicationId }] = (await asPat.query(api.health.medications, { memberId })).taken;
  const [{ _id: documentId }] = (await asPat.query(api.health.documents, { memberId })).documents;
  // Taken for a month by now, so a mark of ten days ago can only be corrected.
  const doseId = await t.run(async (ctx) => {
    const { schedules } = (await ctx.db.get("medications", medicationId))!;
    await ctx.db.patch("medications", medicationId, { schedules: schedules.map((schedule) => ({ ...schedule, from: NOW - 30 * DAY })) });
    return await ctx.db.insert("doses", { memberId, medicationId, dueAt: TODAY - 10 * DAY + 8 * 60 * 60_000, status: "taken", at: NOW - 10 * DAY, byId: memberId });
  });
  const access = async (level: "off" | "see" | "suggest" | "act") => await asPat.mutation(api.access.set, { subject: { kind: "member", memberId }, area: "health", level });
  await access("suggest");
  return { t, pat, sam, robin, asPat, asAlex: t.withIdentity({ subject: "user_alex" }), asSam, asRobin: t.withIdentity({ subject: "user_robin" }), access, observationId, visitId, medicationId, documentId, doseId };
}
type Family = Awaited<ReturnType<typeof family>>;

// How Sam asks for each kind of change that there is.
const ASKS: Record<string, (f: Family) => Promise<{ status: string; proposalId?: Id<"proposals"> }>> = {
  "observation.add": ({ asSam, sam }) => asSam.mutation(api.health.addObservation, { memberId: sam, kind: "weight", at: NOW, value: 41 }),
  "observation.edit": ({ asSam, observationId }) => asSam.mutation(api.health.editObservation, { observationId, version: 1, at: NOW, value: 41.5 }),
  "observation.delete": ({ asSam, observationId }) => asSam.mutation(api.health.removeObservation, { observationId, version: 1 }),
  "visit.add": ({ asSam, sam }) => asSam.mutation(api.health.addVisit, { memberId: sam, ...VISIT }),
  "visit.edit": ({ asSam, visitId }) => asSam.mutation(api.health.editVisit, { visitId, version: 1, ...VISIT, kind: "doctor" }),
  "visit.delete": ({ asSam, visitId }) => asSam.mutation(api.health.removeVisit, { visitId, version: 1 }),
  "medication.add": ({ asSam, sam }) => asSam.mutation(api.health.addMedication, { memberId: sam, ...MEDICATION, name: "Blue tablet" }),
  "medication.edit": ({ asSam, medicationId }) => asSam.mutation(api.health.editMedication, { medicationId, version: 1, starts: "now", ...MEDICATION, amount: "3 drops" }),
  "medication.stop": ({ asSam, medicationId }) => asSam.mutation(api.health.stopMedication, { medicationId, version: 1 }),
  "medication.delete": ({ asSam, medicationId }) => asSam.mutation(api.health.removeMedication, { medicationId, version: 1 }),
  "dose.correct": ({ asSam, doseId }) => asSam.mutation(api.health.correctDose, { doseId, at: NOW - 10 * DAY, status: "missed" }),
  "document.add": ({ asSam, sam }) => asSam.mutation(api.health.addDocument, { memberId: sam, ...REPORT, file: demoPdf([["Waits"]]) }),
  "document.edit": ({ asSam, documentId }) => asSam.mutation(api.health.editDocument, { documentId, version: 1, ...REPORT, title: "Lipid values" }),
  "document.delete": ({ asSam, documentId }) => asSam.mutation(api.health.removeDocument, { documentId, version: 1 }),
  "values.save": ({ asSam, documentId }) => asSam.mutation(api.health.saveValues, { documentId, seen: [], lines: [{ name: "Ferritin", result: "41" }] }),
  "share.add": ({ asSam, sam, robin, visitId }) => asSam.mutation(api.health.addShare, { memberId: sam, what: "visit", of: visitId, version: 1, withIds: [robin] }),
};
async function ask(f: Family, kind: string): Promise<Id<"proposals">> {
  const { proposalId } = await ASKS[kind](f);
  if (!proposalId) throw new Error(`expected a Proposal of ${kind}`);
  return proposalId;
}

async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (err) {
    return err instanceof ConvexError ? err.data : (err as Error).message;
  }
  return "no refusal";
}
const takeBack = async (as: As, proposalId: string) => await as.mutation(api.health.takeBackAsk, { proposalId });
const decide = async (as: As, proposalId: Id<"proposals">, approve: boolean) => await as.mutation(api.proposals.decide, { proposalId, approve, recordSeen: true });
// All of Health, and the queue.
const everything = async (t: T) =>
  await t.run(async (ctx) => ({
    observations: await ctx.db.query("observations").collect(),
    visits: await ctx.db.query("visits").collect(),
    medications: await ctx.db.query("medications").collect(),
    corrections: await ctx.db.query("doseCorrections").collect(),
    documents: await ctx.db.query("healthDocuments").collect(),
    shares: await ctx.db.query("healthShares").collect(),
    files: await ctx.db.system.query("_storage").collect(),
    proposals: await ctx.db.query("proposals").collect(),
  }));

describe("an ask that a Child takes back", () => {
  it("can be each kind of change in Health", () => {
    expect(Object.keys(ASKS).sort()).toEqual(Object.entries(proposalKinds()).filter(([, { area }]) => area === "health").map(([kind]) => kind).sort());
  });

  for (const kind of Object.keys(ASKS)) {
    it(`leaves nothing of ${kind}, nobody can approve it, and it can be asked again`, async () => {
      const t = newTest();
      const f = await family(t);
      const before = await everything(t);
      const proposalId = await ask(f, kind);
      expect(await everything(t)).not.toEqual(before);

      expect(await takeBack(f.asSam, proposalId)).toEqual({ status: "takenBack" });
      // Its file too, where it was one to add.
      expect(await everything(t)).toEqual(before);
      expect((await f.asPat.query(api.proposals.pending, {})).entries).toEqual([]);
      expect(await f.asSam.query(api.proposals.mine, {})).toEqual([]);
      expect(await refusal(decide(f.asPat, proposalId, true))).toBe("That Proposal is gone");
      // A second tap, or one on another device.
      expect(await refusal(takeBack(f.asSam, proposalId))).toBe(NO_SUCH_RECORD);

      await decide(f.asPat, await ask(f, kind), true);
      expect(await everything(t)).not.toEqual(before);
      // The Parents may have seen it in the queue, so they read that it went.
      const said = (await f.asPat.query(api.activity.recent, {})).map((e) => (e as { summary?: string }).summary);
      expect(said).toContain("took back what they asked for in Health");
      expect(JSON.stringify(said)).not.toMatch(NAMES);
    });
  }

  it("is one of their own that nobody answered: no Parent, no other Child, and not after a yes or a no", async () => {
    const t = newTest();
    const f = await family(t);
    for (const approve of [true, false]) {
      const proposalId = await ask(f, approve ? "visit.edit" : "document.add");
      const before = await everything(t);
      for (const as of [f.asPat, f.asAlex]) expect(await refusal(takeBack(as, proposalId))).toBe("This waits for a Parent. Decide about it in Proposals.");
      expect(await refusal(takeBack(f.asRobin, proposalId))).toBe(NO_SUCH_RECORD);
      expect(await everything(t)).toEqual(before);
      await decide(f.asPat, proposalId, approve);
      const answered = await everything(t);
      for (const as of [f.asSam, f.asPat]) expect(await refusal(takeBack(as, proposalId))).toBe("A Parent has answered this by now.");
      expect(await everything(t)).toEqual(answered);
    }
  });

  it("takes along no other ask, and no report that a Parent said yes to", async () => {
    const t = newTest();
    const f = await family(t);
    const [share, edit] = [await ask(f, "share.add"), await ask(f, "visit.edit")];
    await takeBack(f.asSam, share);
    expect((await f.asPat.query(api.proposals.pending, {})).entries.map(({ _id }) => _id)).toEqual([edit]);
    await decide(f.asPat, await ask(f, "document.add"), true);
    const files = (await everything(t)).files;
    await takeBack(f.asSam, await ask(f, "document.delete"));
    expect((await everything(t)).files).toEqual(files);
  });

  it("can be one whose record changed since, which no Parent can approve any more", async () => {
    const t = newTest();
    const f = await family(t);
    const proposalId = await ask(f, "visit.delete");
    await f.asPat.mutation(api.health.editVisit, { visitId: f.visitId, version: 1, ...VISIT, kind: "doctor" });
    expect(await f.asPat.query(api.health.proposedVisit, { proposalId })).toBeNull();
    await takeBack(f.asSam, proposalId);
    expect((await everything(t)).proposals).toEqual([]);
  });

  it("takes no more Access than to see: it gives nothing, and changes no record", async () => {
    const t = newTest();
    const f = await family(t);
    const [first, second] = [await ask(f, "share.add"), await ask(f, "document.add")];
    const [document] = (await f.asSam.query(api.health.documents, { memberId: f.sam })).documents.filter(({ isWaiting }) => isWaiting);
    await f.access("off");
    expect(await refusal(takeBack(f.asSam, first))).toBe("No Access to Health");
    await f.access("see");
    await takeBack(f.asSam, first);
    // As a report that waits, by its own button.
    await f.asSam.mutation(api.health.takeBackDocument, { documentId: document._id, version: 1 });
    expect(await refusal(takeBack(f.asSam, second))).toBe(NO_SUCH_RECORD);
    expect((await everything(t)).proposals).toEqual([]);
  });

  it("is of Health only: one about a Chore stays in Proposals", async () => {
    const t = newTest();
    const f = await family(t);
    const proposalId = await t.run(async (ctx) => ctx.db.insert("proposals", { area: "choresAndRewards", kind: "chore.add", args: "{}", summary: "Add a Chore", proposerKind: "member", proposerId: f.sam, status: "pending" }));
    expect(await refusal(takeBack(f.asSam, proposalId))).toBe(NO_SUCH_RECORD);
    expect((await everything(t)).proposals).toHaveLength(1);
  });

  it("makes room for another where as many wait as may", async () => {
    const t = newTest();
    const f = await family(t);
    for (let i = 0; i < MAX_WAITING_PER_PROPOSER; i++) await ask(f, "visit.add");
    expect(await refusal(ask(f, "visit.add"))).toMatch(/already wait for a Parent/);
    const [{ _id }] = await f.asSam.query(api.proposals.mine, {});
    await takeBack(f.asSam, _id);
    await ask(f, "visit.add");
  });
});

it("a waiting correction of a Dose says which ask it is, to the Child and their Parents", async () => {
  const t = newTest();
  const f = await family(t);
  const proposalId = await ask(f, "dose.correct");
  for (const as of [f.asSam, f.asPat]) {
    const { scheduled } = await as.query(api.health.pastDoses, { memberId: f.sam, from: TODAY - 11 * DAY, until: TODAY - 9 * DAY });
    expect(scheduled.find(({ dose }) => dose?._id === f.doseId)?.dose).toMatchObject({ asked: "missed", askedIn: proposalId });
  }
  await takeBack(f.asSam, proposalId);
  const { scheduled } = await f.asSam.query(api.health.pastDoses, { memberId: f.sam, from: TODAY - 11 * DAY, until: TODAY - 9 * DAY });
  expect(scheduled.find(({ dose }) => dose?._id === f.doseId)?.dose?.asked).toBeUndefined();
});
