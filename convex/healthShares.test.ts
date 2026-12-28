// Sharing in Health (health.ts, lib/shares.ts): who a share opens to, what it
// opens, and that nothing is left of it once it is stopped. That it opens
// nothing through any other function is in health.test.ts. All Members, values,
// reports and files are made up.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CANNOT_SHARE_WITH, MAX_SHARES, NO_SUCH_RECORD, SHARES_THEIR_OWN } from "./lib/healthAccess";
import { leaveShare, sharedFileOf, sharedObservationsOf, sharedOf, sharedWith } from "./lib/shares";
import { demoPdf } from "./seedFiles";
import { familyWithParentAndChild, newTest } from "./test.setup";

type T = ReturnType<typeof newTest>;
type As = Pick<T, "query" | "mutation" | "action">;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 5, 10, 12, 0, 30);
const page = { numItems: 50, cursor: null };
// No other text in the database holds these, so a leak is found by its digits.
const HIDDEN = /61[.,]?237/;
const FILE = "Ferritin 38 ng/mL";

const PEOPLE = ["pat", "alex", "sam", "robin"] as const;
type Who = (typeof PEOPLE)[number];
const WHATS = ["kind", "visit", "medication", "document"] as const;
type What = (typeof WHATS)[number];

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});
afterEach(() => vi.useRealTimers());

// Pat and Alex are Parents, Sam and Robin Children. Each has a Weight, a Visit
// with a note, a Medication with a marked Dose, and a report with its values.
async function family(t: T) {
  const { parentId, childId, asParent, asChild, asStranger } = await familyWithParentAndChild(t);
  const [alex, robin] = await t.run(async (ctx) => [
    await ctx.db.insert("members", { name: "Alex", email: "alex@example.org", role: "parent" as const, workosUserId: "user_alex" }),
    await ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" as const, workosUserId: "user_robin" }),
  ]);
  const ids: Record<Who, Id<"members">> = { pat: parentId, alex, sam: childId, robin };
  const as: Record<Who, As> & { stranger: As; signedOut: As } = {
    pat: asParent,
    alex: t.withIdentity({ subject: "user_alex" }),
    sam: asChild,
    robin: t.withIdentity({ subject: "user_robin" }),
    stranger: asStranger,
    signedOut: t,
  };
  const of = {} as Record<Who, Record<What, string>>;
  for (const who of PEOPLE) {
    const memberId = ids[who];
    // A Parent adds a Child's, whose own would wait.
    const by = who === "pat" || who === "alex" ? as[who] : as.pat;
    await by.mutation(api.health.addObservation, { memberId, kind: "weight", at: NOW - DAY, value: 61.237 });
    await by.mutation(api.health.addVisit, { memberId, kind: "dentist", with: `Dr. Ada for ${who}`, at: NOW + DAY, note: "Come back about 61.237." });
    await by.mutation(api.health.addMedication, { memberId, name: `Drops for ${who}`, amount: "2 drops", times: [8 * 60], days: [0, 1, 2, 3, 4, 5, 6], timeZone: "UTC", remind: true });
    await by.mutation(api.health.addDocument, { memberId, kind: "labReport", title: `Iron of ${who}`, from: "Example Lab", at: NOW - DAY, file: demoPdf([[FILE, who]]) });
    const [visit] = (await by.query(api.health.visitsSince, { memberId, since: NOW })).visits;
    const [medication] = (await by.query(api.health.medications, { memberId })).taken;
    const [document] = (await by.query(api.health.documents, { memberId })).documents;
    await by.mutation(api.health.saveValues, { documentId: document._id, seen: [], lines: [{ name: "Ferritin", result: "61.237" }] });
    await by.mutation(api.health.markDose, { medicationId: medication._id, dueAt: Date.UTC(2026, 5, 11, 8, 0), status: "taken" });
    of[who] = { kind: "weight", visit: visit._id, medication: medication._id, document: document._id };
  }
  return { ids, as, of };
}
type Family = Awaited<ReturnType<typeof family>>;

const argsFor = ({ ids, of }: Family, owner: Who, what: What, withs: Who[], version = what === "kind" ? undefined : 1) => ({
  memberId: ids[owner],
  what,
  of: of[owner][what],
  ...(version !== undefined && { version }),
  withIds: withs.map((who) => ids[who] as string),
});
const isChild = (who: Who) => who === "sam" || who === "robin";
const approve = async (as: As, proposalId: Id<"proposals">) => await as.mutation(api.proposals.decide, { proposalId, approve: true, recordSeen: true });

// Shares it, for a Child with a Parent's yes, and gives the id of each share.
async function share(f: Family, owner: Who, what: What, withs: Who[], version?: number): Promise<string[]> {
  const made = await f.as[owner].mutation(api.health.addShare, argsFor(f, owner, what, withs, version));
  if (made.status === "proposed") await approve(f.as.pat, made.proposalId);
  const { shares } = await f.as[owner].query(api.health.shares, { memberId: f.ids[owner] });
  const one = shares.find((shared) => shared.of === f.of[owner][what])!;
  const names: Record<Who, string> = { pat: "Pat", alex: "Alex", sam: "Sam", robin: "Robin" };
  return withs.map((who) => one.with.find(({ name }) => name === names[who])!.shareId);
}

async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (err) {
    return err instanceof ConvexError ? err.data : (err as Error).message;
  }
  return "no refusal";
}

// Every way that a share opens a record, and for which it opens it.
const WAYS: { name: string; ask: (as: As, shareId: string) => Promise<unknown>; opens: What[] }[] = [
  { name: "health.shared", ask: (as, shareId) => as.query(api.health.shared, { shareId }), opens: [...WHATS] },
  { name: "health.sharedObservations", ask: (as, shareId) => as.query(api.health.sharedObservations, { shareId, paginationOpts: page }), opens: ["kind"] },
  { name: "health.sharedFile", ask: (as, shareId) => as.action(api.health.sharedFile, { shareId }), opens: ["document"] },
  // What the last one runs, as whoever calls it.
  { name: "health.whereSharedFile", ask: (as, shareId) => as.query(internal.health.whereSharedFile, { shareId }), opens: ["document"] },
];
const isOpen = async (as: As, shareId: string) => (await refusal(as.query(api.health.shared, { shareId }))) === "no refusal";
const listed = async (as: As) => (await as.query(api.health.sharedWithMe, {})).map(({ shareId }) => shareId);
async function opensNothing(as: As, shareId: string) {
  for (const { name, ask } of WAYS) expect([name, await refusal(ask(as, shareId))]).toEqual([name, NO_SUCH_RECORD]);
  expect(await listed(as)).not.toContain(shareId);
}
const statesOf = async (f: Family, owner: Who, by: Who = owner) =>
  (await f.as[by].query(api.health.shares, { memberId: f.ids[owner] })).shares.flatMap((one) => one.with.map(({ name, state }) => `${one.seen.what} ${name} ${state}`));
const setAccess = async ({ as, ids }: Family, who: Who, level: "off" | "see" | "suggest" | "act") => await as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: ids[who] }, area: "health", level });
const pendingJobs = async (t: T) => await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("healthShares") && job.state.kind === "pending").length);
const rows = async (t: T) => await t.run(async (ctx) => await ctx.db.query("healthShares").collect());

// Who can share with whom: a Parent with everyone, a Child with the other one.
const PAIRS: [Who, Who][] = [["pat", "alex"], ["pat", "sam"], ["alex", "pat"], ["alex", "robin"], ["sam", "robin"], ["robin", "sam"]];

describe("a share", () => {
  for (const what of WHATS) {
    it(`of a ${what} opens it to the Member it is shared with, and to nobody else`, async () => {
      const t = newTest();
      const f = await family(t);
      for (const [owner, other] of PAIRS) {
        const [shareId] = await share(f, owner, what, [other]);
        for (const { name, ask, opens } of WAYS) {
          for (const who of PEOPLE) expect([owner, who, name, await refusal(ask(f.as[who], shareId))]).toEqual([owner, who, name, who === other && opens.includes(what) ? "no refusal" : NO_SUCH_RECORD]);
          for (const who of ["stranger", "signedOut"] as const) expect(await refusal(ask(f.as[who], shareId))).toMatch(/^Not signed in/);
        }
        for (const who of PEOPLE) expect([owner, who, await listed(f.as[who])]).toEqual([owner, who, who === other ? [shareId] : []]);
        await f.as[owner].mutation(api.health.stopShare, { shareId });
      }
    });
  }

  it("opens nothing by any other id, that of the record included", async () => {
    const t = newTest();
    const f = await family(t);
    await share(f, "pat", "document", ["alex"]);
    for (const id of [...Object.values(f.of.pat), f.ids.pat, f.ids.alex, "", "no such id", "a".repeat(1000)]) await opensNothing(f.as.alex, id);
  });

  it("opens nothing to an Agent, whatever its Access, also of a record shared with the whole Family", async () => {
    const t = newTest();
    const f = await family(t);
    const shareIds = (await Promise.all(WHATS.map(async (what) => await share(f, "pat", what, ["alex", "sam", "robin"])))).flat();
    for (const subject of [{ kind: "familyAgent" as const }, { kind: "agent" as const, memberId: f.ids.alex }]) await f.as.pat.mutation(api.access.set, { subject, area: "health", level: "act" });
    const alex = await t.run(async (ctx) => (await ctx.db.get("members", f.ids.alex))!);
    for (const caller of [{ kind: "familyAgent" as const }, { kind: "agent" as const, member: alex }]) {
      const ask = (run: Parameters<T["run"]>[0]) => refusal(t.run(run));
      expect(await ask(async (ctx) => await sharedWith(ctx, caller))).toBe("No Agent has Access to Health yet");
      for (const shareId of shareIds) {
        expect(await ask(async (ctx) => await sharedOf(ctx, caller, shareId))).toBe("No Agent has Access to Health yet");
        expect(await ask(async (ctx) => await sharedObservationsOf(ctx, caller, { shareId, paginationOpts: page }))).toBe("No Agent has Access to Health yet");
        expect(await ask(async (ctx) => await sharedFileOf(ctx, caller, shareId))).toBe("No Agent has Access to Health yet");
      }
    }
  });
});

describe("what goes along", () => {
  const seenBy = async (as: As, shareId: string) => await as.query(api.health.shared, { shareId });

  it("is a Visit without its note, and never that there is one", async () => {
    const t = newTest();
    const f = await family(t);
    const [shareId] = await share(f, "pat", "visit", ["alex"]);
    expect(await seenBy(f.as.alex, shareId)).toEqual({
      shareId,
      owner: "Pat",
      since: expect.any(Number),
      from: undefined,
      seen: { what: "visit", kind: "dentist", with: "Dr. Ada for pat", at: Math.floor((NOW + DAY) / MINUTE) * MINUTE },
    });
  });

  it("is a Medication without its marks and its Reminder, as it is taken now", async () => {
    const t = newTest();
    const f = await family(t);
    const [shareId] = await share(f, "pat", "medication", ["alex"]);
    const { seen } = await seenBy(f.as.alex, shareId);
    expect(seen).toEqual({ what: "medication", name: "Drops for pat", schedules: [expect.objectContaining({ amount: "2 drops", times: [480] })], stoppedAt: undefined });
    expect(JSON.stringify(seen)).not.toMatch(/remind|dose|taken|version/i);
    // How it was before a change is not told either, and what it becomes is.
    vi.setSystemTime(NOW + DAY);
    await f.as.pat.mutation(api.health.editMedication, { medicationId: f.of.pat.medication, version: 1, starts: "now", name: "Drops for pat", amount: "3 drops", times: [9 * 60], days: [1], timeZone: "UTC", remind: false });
    expect((await seenBy(f.as.alex, shareId)).seen).toMatchObject({ schedules: [{ amount: "3 drops", times: [540] }] });
    // Nor when it was changed: no page says it, so the answer does not either.
    expect((await seenBy(f.as.alex, shareId)).seen).toMatchObject({ schedules: [{ from: 0 }] });
    vi.setSystemTime(NOW + DAY + HOUR);
    await f.as.pat.mutation(api.health.stopMedication, { medicationId: f.of.pat.medication, version: 2 });
    expect((await seenBy(f.as.alex, shareId)).seen).toMatchObject({ schedules: [{ amount: "3 drops" }], stoppedAt: NOW + DAY + HOUR });
  });

  it("is a report with its file, and without what was typed in from it", async () => {
    const t = newTest();
    const f = await family(t);
    const [shareId] = await share(f, "pat", "document", ["alex"]);
    const { seen, ...about } = await seenBy(f.as.alex, shareId);
    // Nor where the file is kept.
    expect(about).toEqual({ shareId, owner: "Pat", since: expect.any(Number), from: undefined });
    expect(await f.as.alex.query(api.health.sharedWithMe, {})).toEqual([{ ...about, seen }]);
    expect(seen).toEqual({ what: "document", kind: "labReport", title: "Iron of pat", from: "Example Lab", at: expect.any(Number) });
    const file = await f.as.alex.action(api.health.sharedFile, { shareId });
    expect(Object.keys(file).sort()).toEqual(["bytes", "contentType"]);
    expect(file.contentType).toBe("application/pdf");
    expect(new TextDecoder().decode(file.bytes)).toContain(FILE);
  });

  it("is a kind from now on, whatever is typed in for a time before", async () => {
    const t = newTest();
    const f = await family(t);
    const memberId = f.ids.pat;
    const [shareId] = await share(f, "pat", "kind", ["alex"]);
    const values = async () => (await f.as.alex.query(api.health.sharedObservations, { shareId, paginationOpts: page })).page.map(({ value }) => value);
    expect(await seenBy(f.as.alex, shareId)).toMatchObject({ from: NOW - 30_000, seen: { what: "kind", kind: "weight" } });
    expect(await values()).toEqual([]);
    // In the minute of the share, which is what a form can say.
    await f.as.pat.mutation(api.health.addObservation, { memberId, kind: "weight", at: NOW - 30_000, value: 70 });
    await f.as.pat.mutation(api.health.addObservation, { memberId, kind: "weight", at: NOW - 30_001, value: 71 });
    await f.as.pat.mutation(api.health.addObservation, { memberId, kind: "pulse", at: NOW, value: 72 });
    vi.setSystemTime(NOW + DAY);
    await f.as.pat.mutation(api.health.addObservation, { memberId, kind: "weight", at: NOW + HOUR, value: 73 });
    expect(await values()).toEqual([73, 70]);
    const [newest] = (await f.as.alex.query(api.health.sharedObservations, { shareId, paginationOpts: page })).page;
    expect(Object.keys(newest).sort()).toEqual(["_id", "at", "value"]);
    // A page of them at most, whatever the caller asks for.
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) await ctx.db.insert("observations", { memberId, kind: "weight", at: NOW + i, value: 70, version: 1 });
    });
    expect((await f.as.alex.query(api.health.sharedObservations, { shareId, paginationOpts: { numItems: 1000, cursor: null } })).page).toHaveLength(50);
    await t.run(async (ctx) => {
      for (const { _id, at } of await ctx.db.query("observations").collect()) if (at >= NOW && at < NOW + 60) await ctx.db.delete("observations", _id);
    });
    await f.as.pat.mutation(api.health.addObservation, { memberId, kind: "pulse", at: NOW, value: 72 });
    // A value from a report never, were it of the same kind.
    await t.run(async (ctx) => void (await ctx.db.insert("observations", { memberId, kind: "weight", at: NOW + HOUR, text: "61.237", value: 61.237, version: 1 })));
    expect(await values()).toEqual([73, 70]);
  });

  it("is of a kind only what is added after the tap, not what was there: of the same minute, ahead of its time, or moved to a later one since", async () => {
    const t = newTest();
    const f = await family(t);
    const memberId = f.ids.pat;
    const add = async (at: number, value: number) => await f.as.pat.mutation(api.health.addObservation, { memberId, kind: "weight", at, value });
    // Typed in seconds before the tap, and one with a time later that day.
    await add(NOW - 30_000, 81);
    await add(NOW + HOUR, 82);
    vi.setSystemTime(NOW + 10_000);
    const [shareId] = await share(f, "pat", "kind", ["alex"]);
    const values = async () => (await f.as.alex.query(api.health.sharedObservations, { shareId, paginationOpts: page })).page.map(({ value }) => value);
    expect(await values()).toEqual([]);
    vi.setSystemTime(NOW + 20_000);
    await add(NOW - 30_000, 83);
    expect(await values()).toEqual([83]);
    // The date of an old one is corrected.
    vi.setSystemTime(NOW + DAY);
    const old = (await f.as.pat.query(api.health.observations, { memberId, kind: "weight", paginationOpts: page })).page.find(({ value }) => value === 61.237)!;
    await f.as.pat.mutation(api.health.editObservation, { observationId: old._id, version: old.version, at: NOW + 2 * HOUR, value: 61.237 });
    expect(await values()).toEqual([83]);
  });

  it("holds no note, no older value and no value of a report, whatever is shared", async () => {
    const t = newTest();
    const f = await family(t);
    for (const what of WHATS) await share(f, "pat", what, ["alex"]);
    const all = await f.as.alex.query(api.health.sharedWithMe, {});
    expect(all).toHaveLength(4);
    const kind = all.find(({ seen }) => seen.what === "kind")!;
    expect(JSON.stringify([all, await f.as.alex.query(api.health.sharedObservations, { shareId: kind.shareId, paginationOpts: page })])).not.toMatch(HIDDEN);
    // The Owner reads the same words before the tap.
    for (const what of WHATS) expect(JSON.stringify(await f.as.pat.query(api.health.toShare, { memberId: f.ids.pat, what, of: f.of.pat[what] }))).not.toMatch(HIDDEN);
  });

  it("follows the record as its Owner changes it, and ends with it", async () => {
    const t = newTest();
    const f = await family(t);
    const visit = await share(f, "pat", "visit", ["alex"]);
    const document = await share(f, "pat", "document", ["alex"]);
    const medication = await share(f, "pat", "medication", ["alex"]);
    await f.as.pat.mutation(api.health.editVisit, { visitId: f.of.pat.visit, version: 1, kind: "doctor", with: "Dr. Bo", at: NOW });
    expect((await seenBy(f.as.alex, visit[0])).seen).toMatchObject({ kind: "doctor", with: "Dr. Bo" });
    await f.as.pat.mutation(api.health.removeVisit, { visitId: f.of.pat.visit, version: 2 });
    await f.as.pat.mutation(api.health.removeDocument, { documentId: f.of.pat.document, version: 1 });
    await f.as.pat.mutation(api.health.removeMedication, { medicationId: f.of.pat.medication, version: 1 });
    for (const [shareId] of [visit, document, medication]) await opensNothing(f.as.alex, shareId);
    expect(await rows(t)).toEqual([]);
    expect(await pendingJobs(t)).toBe(0);
  });
});

describe("to stop", () => {
  it("takes it from one Member at once, by every way, and leaves the others theirs", async () => {
    const t = newTest();
    const f = await family(t);
    for (const what of WHATS) {
      const [withAlex, withSam] = await share(f, "pat", what, ["alex", "sam"]);
      expect(await isOpen(f.as.alex, withAlex)).toBe(true);
      expect(await f.as.pat.mutation(api.health.stopShare, { shareId: withAlex })).toEqual({ status: "stopped" });
      await opensNothing(f.as.alex, withAlex);
      expect(await isOpen(f.as.sam, withSam)).toBe(true);
      expect(await f.as.pat.query(api.health.toShare, { memberId: f.ids.pat, what, of: f.of.pat[what] })).toMatchObject({ people: [{ name: "Alex", isSharedWith: false }, { name: "Robin", isSharedWith: false }, { name: "Sam", isSharedWith: true }] });
      // A second tap finds nothing.
      expect(await refusal(f.as.pat.mutation(api.health.stopShare, { shareId: withAlex }))).toBe(NO_SUCH_RECORD);
    }
    expect(await pendingJobs(t)).toBe(4);
  });

  it("is for the Owner alone, and for a Parent of a Child: never for whom it is shared with", async () => {
    const t = newTest();
    const f = await family(t);
    const [pats] = await share(f, "pat", "visit", ["alex"]);
    const [sams] = await share(f, "sam", "visit", ["robin"]);
    for (const who of ["alex", "sam", "robin"] as const) expect(await refusal(f.as[who].mutation(api.health.stopShare, { shareId: pats }))).toBe(NO_SUCH_RECORD);
    expect(await refusal(f.as.robin.mutation(api.health.stopShare, { shareId: sams }))).toBe(NO_SUCH_RECORD);
    expect(await rows(t)).toHaveLength(2);
    expect(await f.as.alex.mutation(api.health.stopShare, { shareId: sams })).toEqual({ status: "stopped" });
    await opensNothing(f.as.robin, sams);
  });

  it("needs no yes, and no more Access than to see", async () => {
    const t = newTest();
    const f = await family(t);
    for (const level of ["act", "suggest", "see"] as const) {
      await setAccess(f, "sam", "act");
      const [shareId] = await share(f, "sam", "kind", ["robin"]);
      await setAccess(f, "sam", level);
      expect([level, await f.as.sam.mutation(api.health.stopShare, { shareId })]).toEqual([level, { status: "stopped" }]);
      await opensNothing(f.as.robin, shareId);
    }
  });
});

describe("to take what others share off one's own list", () => {
  const leave = async (as: As, shareId: string) => await as.mutation(api.health.leaveShare, { shareId });

  it("ends that share by every way, leaves the others theirs, and can be shared again", async () => {
    const t = newTest();
    const f = await family(t);
    for (const what of WHATS) {
      const [withAlex, withSam] = await share(f, "pat", what, ["alex", "sam"]);
      expect(await leave(f.as.alex, withAlex)).toEqual({ status: "left" });
      await opensNothing(f.as.alex, withAlex);
      expect(await isOpen(f.as.sam, withSam)).toBe(true);
      // The Owner reads that it ended, and nothing of theirs is gone.
      expect(await statesOf(f, "pat")).toEqual([`${what} Alex takenOff`, `${what} Sam seen`]);
      // A second tap, or one on another device.
      expect(await refusal(leave(f.as.alex, withAlex))).toBe(NO_SUCH_RECORD);
      expect((await f.as.pat.query(api.health.toShare, { memberId: f.ids.pat, what, of: f.of.pat[what] })).people).toMatchObject([{ name: "Alex", isSharedWith: false }, {}, { name: "Sam", isSharedWith: true }]);
      const [again] = await share(f, "pat", what, ["alex"]);
      expect(await isOpen(f.as.alex, again)).toBe(true);
      expect((await rows(t)).filter(({ of }) => of === f.of.pat[what])).toHaveLength(2);
      for (const shareId of [again, withSam]) await f.as.pat.mutation(api.health.stopShare, { shareId });
    }
  });

  it("is for the Member it is shared with alone, whatever their Access but Off", async () => {
    const t = newTest();
    const f = await family(t);
    for (const [owner, other] of PAIRS) {
      const [shareId] = await share(f, owner, "visit", [other]);
      const before = await rows(t);
      for (const who of PEOPLE) if (who !== other) expect([owner, who, await refusal(leave(f.as[who], shareId))]).toEqual([owner, who, NO_SUCH_RECORD]);
      for (const who of ["stranger", "signedOut"] as const) expect(await refusal(leave(f.as[who], shareId))).toMatch(/^Not signed in/);
      for (const id of [f.of[owner].visit, f.ids[owner], "", "no such id"]) expect(await refusal(leave(f.as[other], id))).toBe(NO_SUCH_RECORD);
      expect(await rows(t)).toEqual(before);
      if (isChild(other)) {
        await setAccess(f, other, "off");
        expect(await refusal(leave(f.as[other], shareId))).toBe("No Access to Health");
        expect(await rows(t)).toEqual(before);
        await setAccess(f, other, "see");
      }
      expect(await leave(f.as[other], shareId)).toEqual({ status: "left" });
      if (isChild(other)) await setAccess(f, other, "act");
      await f.as[owner].mutation(api.health.stopShare, { shareId });
    }
    expect(await rows(t)).toEqual([]);
  });

  it("is not for an Agent, whatever its Access", async () => {
    const t = newTest();
    const f = await family(t);
    const [shareId] = await share(f, "pat", "visit", ["alex"]);
    for (const subject of [{ kind: "familyAgent" as const }, { kind: "agent" as const, memberId: f.ids.alex }]) await f.as.pat.mutation(api.access.set, { subject, area: "health", level: "act" });
    const alex = await t.run(async (ctx) => (await ctx.db.get("members", f.ids.alex))!);
    for (const caller of [{ kind: "familyAgent" as const }, { kind: "agent" as const, member: alex }]) {
      expect(await refusal(t.run(async (ctx) => await leaveShare(ctx, caller, { shareId })))).toBe("No Agent has Access to Health yet");
    }
    expect(await isOpen(f.as.alex, shareId)).toBe(true);
  });

  it("holds: no job brings it back, and the Owner takes it off their list without a word to anyone", async () => {
    const t = newTest();
    const f = await family(t);
    const [shareId] = await share(f, "sam", "kind", ["robin"]);
    const said = (await f.as.pat.query(api.activity.recent, {})).length;
    const jobs = async () => await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).length);
    const set = await jobs();
    await leave(f.as.robin, shareId);
    // Neither the Activity nor a notification says that a Child did not keep it.
    expect(await jobs()).toBe(set);
    expect(await f.as.pat.query(api.activity.recent, {})).toHaveLength(said);
    expect(await pendingJobs(t)).toBe(0);
    vi.advanceTimersByTime(20 * DAY + 1);
    await t.finishInProgressScheduledFunctions();
    await opensNothing(f.as.robin, shareId);
    for (const who of ["sam", "pat", "alex"] as const) expect(await statesOf(f, "sam", who)).toEqual(["kind Robin takenOff"]);
    // Whatever the Access of either of the two is by then.
    await setAccess(f, "robin", "off");
    expect(await statesOf(f, "sam")).toEqual(["kind Robin takenOff"]);
    await f.as.sam.mutation(api.health.stopShare, { shareId });
    expect(await rows(t)).toEqual([]);
  });

  it("does not come back with a restore of an older Backup either", async () => {
    const t = newTest();
    const f = await family(t);
    const [shareId] = await share(f, "pat", "visit", ["alex"]);
    const [backedUp] = await rows(t);
    await leave(f.as.alex, shareId);
    await t.run(async (ctx) => ctx.db.patch("healthShares", backedUp._id, { jobId: backedUp.jobId }));
    await opensNothing(f.as.alex, shareId);
    expect(await statesOf(f, "pat")).toEqual(["visit Alex restored"]);
  });
});

describe("who is in the Family, and what their Access is", () => {
  it("does not open what is shared with the whole Family to someone who joins later", async () => {
    const t = newTest();
    const f = await family(t);
    await share(f, "pat", "visit", ["alex", "sam", "robin"]);
    const kim = await f.as.pat.mutation(api.members.add, { name: "Kim", email: "kim@example.org", role: "child" });
    await t.run(async (ctx) => ctx.db.patch("members", kim, { workosUserId: "user_kim" }));
    const asKim = t.withIdentity({ subject: "user_kim" });
    expect(await listed(asKim)).toEqual([]);
    for (const { _id } of await rows(t)) await opensNothing(asKim, _id);
    expect((await f.as.pat.query(api.health.toShare, { memberId: f.ids.pat, what: "visit", of: f.of.pat.visit })).people).toMatchObject([{ name: "Alex", isSharedWith: true }, { name: "Kim", isSharedWith: false }, { name: "Robin" }, { name: "Sam" }]);
  });

  it("tells a Parent and a Child of one name apart wherever it names them, so that nobody picks the wrong one", async () => {
    const t = newTest();
    const f = await family(t);
    await t.run(async (ctx) => ctx.db.patch("members", f.ids.robin, { name: "Alex" }));
    const people = async (who: Who) => (await f.as[who].query(api.health.toShare, { memberId: f.ids[who], what: "visit", of: f.of[who].visit })).people.map(({ name }) => name);
    expect(await people("pat")).toEqual(["Alex (a Parent)", "Alex (a Child)", "Sam"]);
    const made = await f.as.sam.mutation(api.health.addShare, argsFor(f, "sam", "visit", ["robin"]));
    if (made.status !== "proposed") throw new Error("expected a Proposal");
    expect(await f.as.pat.query(api.health.proposedShare, { proposalId: made.proposalId })).toMatchObject({ with: ["Alex (a Child)"] });
    expect(await f.as.sam.query(api.health.shares, { memberId: f.ids.sam })).toMatchObject({ asked: [{ with: ["Alex (a Child)"] }] });
    await approve(f.as.alex, made.proposalId);
    expect(await f.as.sam.query(api.health.shares, { memberId: f.ids.sam })).toMatchObject({ shares: [{ with: [{ name: "Alex (a Child)", by: "Alex (a Parent)" }] }] });
    await f.as.alex.mutation(api.health.addShare, argsFor(f, "alex", "visit", ["sam"]));
    const [shared] = await f.as.sam.query(api.health.sharedWithMe, {});
    expect(shared.owner).toBe("Alex (a Parent)");
    expect((await f.as.sam.query(api.health.shared, { shareId: shared.shareId })).owner).toBe("Alex (a Parent)");
  });

  it("ends every share of a Member who is removed, and every one with them", async () => {
    const t = newTest();
    const f = await family(t);
    const [ofAlex] = await share(f, "alex", "visit", ["sam"]);
    const [withAlex, withSam] = await share(f, "pat", "visit", ["alex", "sam"]);
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.alex });
    await opensNothing(f.as.sam, ofAlex);
    expect(await isOpen(f.as.sam, withSam)).toBe(true);
    expect((await rows(t)).map(({ _id }) => _id)).toEqual([withSam]);
    expect(await pendingJobs(t)).toBe(1);
    // Not to someone added again under the same sign-in either.
    const again = await f.as.pat.mutation(api.members.add, { name: "Alex", email: "alex@example.org", role: "parent" });
    await t.run(async (ctx) => ctx.db.patch("members", again, { workosUserId: "user_alex" }));
    await opensNothing(f.as.alex, withAlex);
  });

  it("opens nothing for a row whose Owner, record or Member is gone, were one left", async () => {
    const t = newTest();
    const f = await family(t);
    const [visit] = await share(f, "pat", "visit", ["sam"]);
    await t.run(async (ctx) => ctx.db.delete("visits", f.of.pat.visit as Id<"visits">));
    await opensNothing(f.as.sam, visit);
    expect((await f.as.pat.query(api.health.shares, { memberId: f.ids.pat })).shares).toEqual([]);
    const [kind] = await share(f, "alex", "kind", ["sam"]);
    await t.run(async (ctx) => ctx.db.delete("members", f.ids.alex));
    await opensNothing(f.as.sam, kind);
  });

  it("opens nothing while the Access of either of the two is Off, and says so to the Owner", async () => {
    const t = newTest();
    const f = await family(t);
    const [shareId] = await share(f, "sam", "kind", ["robin"]);
    expect(await statesOf(f, "sam")).toEqual(["kind Robin seen"]);
    await setAccess(f, "robin", "off");
    expect(await refusal(f.as.robin.query(api.health.shared, { shareId }))).toBe("No Access to Health");
    expect(await listed(f.as.robin)).toEqual([]);
    expect(await statesOf(f, "sam")).toEqual(["kind Robin theirAccessIsOff"]);
    for (const level of ["see", "suggest", "act"] as const) {
      await setAccess(f, "robin", level);
      expect([level, await isOpen(f.as.robin, shareId)]).toEqual([level, true]);
    }
    // A Child who cannot see that they share something shares nothing.
    await setAccess(f, "sam", "off");
    await opensNothing(f.as.robin, shareId);
    expect(await statesOf(f, "sam", "pat")).toEqual(["kind Robin ownersAccessIsOff"]);
    await setAccess(f, "sam", "see");
    expect(await isOpen(f.as.robin, shareId)).toBe(true);
  });

  it("offers nobody whose Access is Off, and refuses them", async () => {
    const t = newTest();
    const f = await family(t);
    await setAccess(f, "sam", "off");
    expect((await f.as.pat.query(api.health.toShare, { memberId: f.ids.pat, what: "kind", of: "weight" })).people.map(({ name }) => name)).toEqual(["Alex", "Robin"]);
    expect(await refusal(share(f, "pat", "kind", ["alex", "sam"]))).toBe(CANNOT_SHARE_WITH);
    // All of them, or none.
    expect(await rows(t)).toEqual([]);
  });
});

describe("after a restore", () => {
  // An import keeps each id, which convex-test cannot, so a stopped row comes
  // back as another one with the same fields.
  const putBack = async (t: T, { _id, _creationTime, ...row }: Awaited<ReturnType<typeof rows>>[number]) => await t.run(async (ctx) => await ctx.db.insert("healthShares", row));

  it("a share that was stopped after the Backup opens nothing, and its Owner reads why", async () => {
    const t = newTest();
    const f = await family(t);
    for (const what of WHATS) {
      const [shareId] = await share(f, "pat", what, ["alex"]);
      const [backedUp] = await rows(t);
      await f.as.pat.mutation(api.health.stopShare, { shareId });
      const restored = await putBack(t, backedUp);
      await opensNothing(f.as.alex, restored);
      expect(await statesOf(f, "pat")).toEqual([`${what} Alex restored`]);
      expect(await f.as.pat.query(api.health.toShare, { memberId: f.ids.pat, what, of: f.of.pat[what] })).toMatchObject({ people: [{ name: "Alex", isSharedWith: false }, {}, {}] });
      // Shared again it is a new share, of a kind from that moment on.
      vi.setSystemTime(Date.now() + HOUR);
      const [again] = await share(f, "pat", what, ["alex"]);
      expect(await rows(t)).toMatchObject([{ _id: again, ...(what === "kind" && { from: Math.floor(Date.now() / MINUTE) * MINUTE }) }]);
      expect(await isOpen(f.as.alex, again)).toBe(true);
      await f.as.pat.mutation(api.health.stopShare, { shareId: again });
    }
  });

  it("onto another deployment, which has none of the jobs, every share rests, and can be taken away", async () => {
    const t = newTest();
    const f = await family(t);
    const [shareId] = await share(f, "pat", "visit", ["alex"]);
    for (const jobId of [undefined, "not-a-job"]) {
      await t.run(async (ctx) => ctx.db.patch("healthShares", shareId as Id<"healthShares">, { jobId }));
      await opensNothing(f.as.alex, shareId);
    }
    expect(await f.as.pat.mutation(api.health.stopShare, { shareId })).toEqual({ status: "stopped" });
    expect(await rows(t)).toEqual([]);
  });

  it("one that nobody stopped goes on, and holds for as long as nobody does", async () => {
    const t = newTest();
    const f = await family(t);
    const [shareId] = await share(f, "pat", "kind", ["alex"]);
    const [backedUp] = await rows(t);
    vi.advanceTimersByTime(20 * DAY + 1);
    await t.finishInProgressScheduledFunctions();
    const [held] = await rows(t);
    expect(held.jobId).not.toBe(backedUp.jobId);
    expect(held).toEqual({ ...backedUp, jobId: held.jobId });
    expect(await isOpen(f.as.alex, shareId)).toBe(true);
    // From before the job it holds by: it rests, and that job revives nothing.
    await t.run(async (ctx) => ctx.db.patch("healthShares", held._id, { jobId: backedUp.jobId }));
    await opensNothing(f.as.alex, shareId);
    vi.advanceTimersByTime(20 * DAY + 1);
    await t.finishInProgressScheduledFunctions();
    await opensNothing(f.as.alex, shareId);
    await f.as.pat.mutation(api.health.stopShare, { shareId });
    expect(await pendingJobs(t)).toBe(0);
  });
});

describe("a Child's sharing", () => {
  const ask = async (f: Family, what: What, version?: number) => {
    const made = await f.as.sam.mutation(api.health.addShare, argsFor(f, "sam", what, ["robin"], version));
    if (made.status !== "proposed") throw new Error("expected a Proposal");
    return made.proposalId;
  };

  it("opens nothing until a Parent says yes, beside what would open and to whom", async () => {
    const t = newTest();
    const f = await family(t);
    for (const what of WHATS) {
      const before = await f.as.sam.query(api.health.toShare, { memberId: f.ids.sam, what, of: f.of.sam[what] });
      const proposalId = await ask(f, what);
      expect(await rows(t)).toEqual([]);
      expect(await listed(f.as.robin)).toEqual([]);
      const shows = { seen: before.seen, with: ["Robin"], ...(what === "document" && { documentId: f.of.sam.document }) };
      for (const who of ["pat", "alex", "sam"] as const) expect(await f.as[who].query(api.health.proposedShare, { proposalId })).toEqual(shows);
      expect(await refusal(f.as.robin.query(api.health.proposedShare, { proposalId }))).toBe(NO_SUCH_RECORD);
      expect((await f.as.sam.query(api.health.shares, { memberId: f.ids.sam })).asked).toEqual([{ proposalId, seen: before.seen, with: ["Robin"] }]);
      expect((await f.as.sam.query(api.health.toShare, { memberId: f.ids.sam, what, of: f.of.sam[what] })).isAsked).toBe(true);
      expect(await refusal(ask(f, what))).toBe("You already asked a Parent about sharing this. It waits for their answer.");
      expect(await refusal(f.as.alex.mutation(api.proposals.decide, { proposalId, approve: true }))).toMatch(/^Look at the record first/);
      await approve(f.as.alex, proposalId);
      const [{ shareId, seen }] = await f.as.robin.query(api.health.sharedWithMe, {});
      expect(seen).toEqual(before.seen);
      expect((await f.as.sam.query(api.health.shares, { memberId: f.ids.sam })).shares).toEqual([{ of: f.of.sam[what], seen: before.seen, with: [{ shareId, name: "Robin", since: expect.any(Number), by: "Alex", state: "seen" }] }]);
      expect(await f.as.sam.query(api.health.proposedShare, { proposalId })).toBeNull();
      await f.as.sam.mutation(api.health.stopShare, { shareId });
    }
  });

  it("opens nothing after a Parent's no, and can be asked for again", async () => {
    const t = newTest();
    const f = await family(t);
    await f.as.pat.mutation(api.proposals.decide, { proposalId: await ask(f, "visit"), approve: false });
    expect(await rows(t)).toEqual([]);
    expect((await f.as.sam.query(api.health.shares, { memberId: f.ids.sam })).asked).toEqual([]);
    await ask(f, "visit");
  });

  it("is theirs to ask for: a Parent shares nothing of a Child's, and sees all of it anyway", async () => {
    const t = newTest();
    const f = await family(t);
    for (const what of WHATS) {
      expect(await refusal(f.as.pat.mutation(api.health.addShare, argsFor(f, "sam", what, ["robin"])))).toBe(SHARES_THEIR_OWN);
      expect((await f.as.sam.query(api.health.toShare, { memberId: f.ids.sam, what, of: f.of.sam[what] })).people.map(({ name }) => name)).toEqual(["Robin"]);
      expect(await refusal(f.as.sam.mutation(api.health.addShare, argsFor(f, "sam", what, ["pat"])))).toBe(CANNOT_SHARE_WITH);
    }
    expect(await rows(t)).toEqual([]);
  });

  it("is of the record that the Parent saw, or not made", async () => {
    const t = newTest();
    const f = await family(t);
    const proposalId = await ask(f, "visit");
    await f.as.pat.mutation(api.health.editVisit, { visitId: f.of.sam.visit, version: 1, kind: "doctor", with: "Dr. Bo", at: NOW });
    expect(await f.as.pat.query(api.health.proposedShare, { proposalId })).toBeNull();
    expect(await refusal(approve(f.as.pat, proposalId))).toBe("What this is about changed or went since; decline it instead");
    // Also when the change did not end the ask.
    const second = await ask(f, "visit", 2);
    await t.run(async (ctx) => ctx.db.patch("visits", f.of.sam.visit as Id<"visits">, { with: "Dr. Cy", version: 3 }));
    expect(await refusal(f.as.pat.query(api.health.proposedShare, { proposalId: second }))).toBe("What this shares changed since; look at it again");
    expect(await refusal(approve(f.as.pat, second))).toBe("What this shares changed since; look at it again");
    // The list, on which shares are stopped, does not fail with it.
    expect((await f.as.sam.query(api.health.shares, { memberId: f.ids.sam })).asked).toMatchObject([{ seen: { with: "Dr. Cy" } }]);
    for (const [what, edit] of [
      ["medication", () => f.as.pat.mutation(api.health.editMedication, { medicationId: f.of.sam.medication, version: 1, starts: "now", name: "Other drops", amount: "2 drops", times: [8 * 60], days: [0, 1, 2, 3, 4, 5, 6], timeZone: "UTC" })],
      ["document", () => f.as.pat.mutation(api.health.editDocument, { documentId: f.of.sam.document, version: 1, kind: "labReport", title: "Another title", at: NOW - DAY })],
    ] as const) {
      const changed = await ask(f, what);
      await edit();
      expect([what, await f.as.pat.query(api.health.proposedShare, { proposalId: changed })]).toEqual([what, null]);
    }
    // The marks and the values do not go along, so they end no ask.
    const report = await ask(f, "document", 2);
    const { values } = await f.as.pat.query(api.health.values, { documentId: f.of.sam.document });
    await f.as.pat.mutation(api.health.saveValues, { documentId: f.of.sam.document, seen: values.map(({ id, version }) => ({ id, version })), lines: [] });
    await approve(f.as.pat, report);
    expect(await rows(t)).toHaveLength(1);
  });

  it("stands in the way of no other ask about the record, nor the other way round", async () => {
    const t = newTest();
    const f = await family(t);
    const share = await ask(f, "visit");
    expect((await f.as.sam.mutation(api.health.removeVisit, { visitId: f.of.sam.visit, version: 1 })).status).toBe("proposed");
    expect((await f.as.sam.mutation(api.health.removeMedication, { medicationId: f.of.sam.medication, version: 1 })).status).toBe("proposed");
    await ask(f, "medication");
    expect((await f.as.pat.query(api.health.visitsAsked, { memberId: f.ids.sam })).map(({ ask }) => ask)).toEqual(["delete"]);
    expect((await f.as.pat.query(api.health.shares, { memberId: f.ids.sam })).asked).toHaveLength(2);
    await approve(f.as.pat, share);
    expect(await rows(t)).toHaveLength(1);
  });

  it("is not made with someone who has left, or whose Access is Off by then", async () => {
    const t = newTest();
    const f = await family(t);
    const proposalId = await ask(f, "visit");
    await setAccess(f, "robin", "off");
    expect(await refusal(approve(f.as.pat, proposalId))).toBe(CANNOT_SHARE_WITH);
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.robin });
    expect(await f.as.pat.query(api.health.proposedShare, { proposalId })).toMatchObject({ with: ["Someone who left the Family"] });
    expect(await refusal(approve(f.as.pat, proposalId))).toBe(CANNOT_SHARE_WITH);
    expect(await rows(t)).toEqual([]);
  });

  it("is about sharing to an app from before it, which cannot show it", async () => {
    const t = newTest();
    const f = await family(t);
    expect(await refusal(f.as.pat.query(api.health.proposed, { proposalId: await ask(f, "visit") }))).toBe("This is about sharing. Close the app and open it again to see it.");
    const made = await f.as.sam.mutation(api.health.removeVisit, { visitId: f.of.sam.visit, version: 1 });
    if (made.status !== "proposed") throw new Error("expected a Proposal");
    expect(await refusal(f.as.pat.query(api.health.proposedShare, { proposalId: made.proposalId }))).toBe(NO_SUCH_RECORD);
  });
});

describe("what is said of a share elsewhere", () => {
  const texts = async (t: T) => await t.run(async (ctx) => ({ activity: await ctx.db.query("activity").collect(), proposals: (await ctx.db.query("proposals").collect()).map(({ summary }) => summary) }));

  it("is nothing at all of a Parent's own, so the other Parent does not learn of it", async () => {
    const t = newTest();
    const f = await family(t);
    const before = await texts(t);
    const seen = async () => [await f.as.alex.query(api.activity.recent, {}), await f.as.alex.query(api.proposals.pending, {}), await f.as.alex.query(api.health.people, {}), await f.as.alex.query(api.health.sharedWithMe, {})];
    const alexs = await seen();
    for (const what of WHATS) {
      const [shareId] = await share(f, "pat", what, ["sam"]);
      expect(await seen()).toEqual(alexs);
      if (what === "visit") await f.as.pat.mutation(api.health.stopShare, { shareId });
    }
    expect(await texts(t)).toEqual(before);
    expect(await seen()).toEqual(alexs);
  });

  it("is that a part of a Child's Health was shared, and not which part or with whom", async () => {
    const t = newTest();
    const f = await family(t);
    const before = await texts(t);
    const ids = [];
    for (const what of WHATS) ids.push(...(await share(f, "sam", what, ["robin"])));
    await f.as.sam.mutation(api.health.stopShare, { shareId: ids[0] });
    await f.as.alex.mutation(api.health.stopShare, { shareId: ids[1] });
    const after = await texts(t);
    const news = after.activity.slice(before.activity.length);
    expect(new Set(after.proposals.slice(before.proposals.length))).toEqual(new Set(["Share a part of Sam's Health"]));
    expect(new Set(news.map(({ action, summary }) => `${action}: ${summary}`))).toEqual(
      new Set([
        "proposal.made: Share a part of Sam's Health",
        "proposal.approved: Share a part of Sam's Health",
        "health.changed: shared a part of Health",
        "health.changed: stopped sharing a part of Health",
        "health.changed: stopped sharing a part of Health for Sam",
      ]),
    );
    expect(JSON.stringify(news)).not.toMatch(/Robin|Weight|Visit|Medication|Document|Drops|Iron|Dr\./i);
  });
});

describe("health.addShare", () => {
  it("shares one thing with many at once, and again only with whom it is not", async () => {
    const t = newTest();
    const f = await family(t);
    const add = async (withs: Who[]) => (await f.as.pat.mutation(api.health.addShare, argsFor(f, "pat", "visit", withs))).status;
    expect(await add(["alex"])).toBe("applied");
    const [first] = await rows(t);
    expect(await add(["alex"])).toBe("unchanged");
    expect(await add(["alex", "sam", "sam"])).toBe("applied");
    expect(await rows(t)).toMatchObject([first, { withId: f.ids.sam, byId: f.ids.pat }]);
    expect(await pendingJobs(t)).toBe(2);
  });

  it("refuses what is not there to share, and whoever cannot be shared with", async () => {
    const t = newTest();
    const f = await family(t);
    const waiting = await f.as.sam.mutation(api.health.addDocument, { memberId: f.ids.sam, kind: "labReport", title: "Waits", at: NOW, file: demoPdf([["Waits"]]) });
    expect(waiting.status).toBe("proposed");
    const waits = (await f.as.sam.query(api.health.documents, { memberId: f.ids.sam })).documents.find(({ isWaiting }) => isWaiting)!;
    const args = argsFor(f, "pat", "visit", ["alex"]);
    const NO_RECORD: [As, object][] = [
      // Another Member's, another table's, a value of a report's and no kind at all.
      [f.as.pat, { ...args, of: f.of.alex.visit }],
      [f.as.pat, { ...args, of: f.of.sam.visit }],
      ...(["medication", "document"] as const).flatMap((what): [As, object][] => (["alex", "sam"] as const).map((who) => [f.as.pat, { ...argsFor(f, "pat", what, ["alex"]), of: f.of[who][what] }])),
      [f.as.pat, { ...args, of: f.of.pat.document }],
      [f.as.pat, { ...args, of: "" }],
      [f.as.pat, { ...args, what: "kind", of: "reportValue" }],
      [f.as.pat, { ...args, what: "kind", of: "constructor" }],
      [f.as.pat, { ...args, memberId: f.ids.alex }],
      [f.as.sam, { ...argsFor(f, "sam", "document", ["robin"]), of: waits._id }],
    ];
    for (const [i, [as, wrong]] of NO_RECORD.entries()) expect([i, await refusal(as.mutation(api.health.addShare, wrong as never))]).toEqual([i, NO_SUCH_RECORD]);
    for (const withId of [f.ids.pat, f.of.pat.visit, "", "no such id"]) expect(await refusal(f.as.pat.mutation(api.health.addShare, { ...args, withIds: [f.ids.alex, withId] }))).toBe(CANNOT_SHARE_WITH);
    expect(await refusal(f.as.pat.mutation(api.health.addShare, { ...args, version: 2 }))).toBe("What this shares changed since; look at it again");
    expect(await refusal(f.as.pat.mutation(api.health.addShare, { ...args, version: undefined }))).toBe("version must be a whole number");
    expect(await refusal(f.as.pat.mutation(api.health.addShare, { ...args, withIds: [] }))).toBe("Choose who to share it with");
    for (const what of ["everything", "observation", undefined]) expect(await refusal(f.as.pat.mutation(api.health.addShare, { ...args, what } as never))).toMatch(/^One kind of Observation, one Visit/);
    expect(await rows(t)).toEqual([]);
  });

  it("keeps to as many shares as one page can hold", async () => {
    const t = newTest();
    const f = await family(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_SHARES - 1; i++) await ctx.db.insert("healthShares", { ownerId: f.ids.pat, what: "kind", of: "pulse", withId: f.ids.sam, from: NOW, byId: f.ids.pat });
    });
    expect(await refusal(f.as.pat.mutation(api.health.addShare, argsFor(f, "pat", "visit", ["alex", "sam"])))).toBe(`You share ${MAX_SHARES} things, which is as many as fit. Stop sharing one first.`);
    expect(await rows(t)).toHaveLength(MAX_SHARES - 1);
    expect((await f.as.pat.mutation(api.health.addShare, argsFor(f, "pat", "visit", ["alex"]))).status).toBe("applied");
    // One that a restore ended makes room for itself.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("healthShares").collect()) if (row.what === "visit") await ctx.db.patch("healthShares", row._id, { jobId: undefined });
    });
    expect((await f.as.pat.mutation(api.health.addShare, argsFor(f, "pat", "visit", ["alex"]))).status).toBe("applied");
    expect(await rows(t)).toHaveLength(MAX_SHARES);
  });
});

it("makes no share from a Parent to a Child wait, nor from one Parent to the other", async () => {
  const t = newTest();
  const f = await family(t);
  for (const [owner, other] of PAIRS) {
    const made = await f.as[owner].mutation(api.health.addShare, argsFor(f, owner, "visit", [other]));
    expect([owner, made.status]).toEqual([owner, isChild(owner) ? "proposed" : "applied"]);
  }
});
