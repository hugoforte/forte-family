// The values of a report (health.ts, lib/reportValues.ts): all lines of one
// form at once, and what becomes of them with their report. Who may call each
// function is in health.test.ts, and how a result is read in
// lib/reportValueRules.test.ts. All Members, reports and values are made up.
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NO_SUCH_RECORD } from "./lib/healthAccess";
import { MAX_VALUES, type ValueLine } from "./lib/reportValueRules";
import { demoPdf } from "./seedFiles";
import { familyWithParentAndChild, newTest } from "./test.setup";

type T = ReturnType<typeof newTest>;
type As = Pick<T, "query" | "mutation" | "action">;

const AT = Date.UTC(2026, 0, 15, 12, 0);
const DAY = 24 * 60 * 60 * 1000;
const REPORT = { kind: "labReport", title: "Lipid panel", from: "Northside Lab", at: AT };
const LDL = { name: "LDL cholesterol", result: "98", unit: "mg/dL", range: "under 130" };
const CRP = { name: "CRP", result: "<5", unit: "mg/L", range: "0 to 5" };
const HEPATITIS = { name: "Hepatitis B antigen", result: "negative" };

async function family(t: T) {
  const { parentId: pat, childId: sam, asParent, asChild } = await familyWithParentAndChild(t);
  const alex = await t.run(async (ctx) => ctx.db.insert("members", { name: "Alex", email: "alex@example.org", role: "parent", workosUserId: "user_alex" }));
  const asAlex = t.withIdentity({ subject: "user_alex" });
  let files = 0;
  const report = async (memberId: string, over: Partial<typeof REPORT> = {}) => {
    await (memberId === alex ? asAlex : asParent).mutation(api.health.addDocument, { memberId, ...REPORT, ...over, file: demoPdf([[`Made up ${files++}`]]) });
    return (await t.run(async (ctx) => ctx.db.query("healthDocuments").order("desc").first()))!._id as string;
  };
  return { pat, sam, alex, asPat: asParent, asSam: asChild, asAlex, report };
}

const rowsOf = async (t: T) => await t.run(async (ctx) => ctx.db.query("observations").collect());
const all = async (t: T) =>
  await t.run(async (ctx) => ({ observations: await ctx.db.query("observations").collect(), documents: await ctx.db.query("healthDocuments").collect(), proposals: await ctx.db.query("proposals").collect(), activity: await ctx.db.query("activity").collect() }));
const valuesOf = async (as: As, documentId: string) => (await as.query(api.health.values, { documentId })).values;
// As the form does it: what it opened with, and the lines as they are then.
async function save(as: As, documentId: string, change: (there: ValueLine[]) => ValueLine[]) {
  const there = await valuesOf(as, documentId);
  return await as.mutation(api.health.saveValues, { documentId, seen: there.map(({ id, version }) => ({ id, version })), lines: change(there.map(({ version: _, ...line }) => line)) });
}
async function asked(as: As, documentId: string, lines: ValueLine[]) {
  const made = await save(as, documentId, (there) => [...there, ...lines]);
  if (made.status !== "proposed") throw new Error("expected a Proposal");
  return made.proposalId;
}
const decide = async (as: As, proposalId: Id<"proposals">, approve: boolean) => await as.mutation(api.proposals.decide, { proposalId, approve, recordSeen: true });

async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (err) {
    return err instanceof ConvexError ? err.data : (err as Error).message;
  }
  return "no refusal";
}

afterEach(() => vi.unstubAllEnvs());

describe("the values of a report", () => {
  it("are saved together, as the lab printed them, and lead back to their report", async () => {
    const t = newTest();
    const { pat, sam, asPat, report } = await family(t);
    const documentId = await report(sam);
    expect(await save(asPat, documentId, () => [LDL, CRP, HEPATITIS])).toEqual({ status: "applied" });
    expect(await rowsOf(t)).toMatchObject([
      { memberId: sam, kind: "reportValue", documentId, at: AT, name: "LDL cholesterol", text: "98", value: 98, unit: "mg/dL", rangeText: "under 130", version: 1 },
      { name: "CRP", text: "<5", unit: "mg/L", rangeText: "0 to 5" },
      { name: "Hepatitis B antigen", text: "negative" },
    ]);
    // What is no number is stored as none: nothing can count "<5" as 5.
    expect((await rowsOf(t)).map(({ value }) => value)).toEqual([98, undefined, undefined]);
    expect(await valuesOf(asPat, documentId)).toEqual([LDL, CRP, { ...HEPATITIS, unit: undefined, range: undefined }].map((line) => ({ id: expect.any(String), ...line, version: 1 })));
    const { values } = await asPat.query(api.health.memberValues, { memberId: sam });
    // In the order of the report, as whoever holds it beside the page reads it.
    expect(values.map((value) => [value.name, value.documentId, value.at])).toEqual([LDL, CRP, HEPATITIS].map(({ name }) => [name, documentId, AT]));
    expect((await asPat.query(api.health.memberValues, { memberId: pat })).values).toEqual([]);
  });

  it("are changed, added and taken away in one save, and only what changed is written", async () => {
    const t = newTest();
    const { pat, asPat, report } = await family(t);
    const documentId = await report(pat);
    await save(asPat, documentId, () => [LDL, CRP, HEPATITIS]);
    await save(asPat, documentId, ([ldl, crp]) => [ldl, { ...crp, result: "5,2" }, { name: "HDL cholesterol", result: "61" }]);
    expect((await valuesOf(asPat, documentId)).map(({ name, result, version }) => [name, result, version])).toEqual([
      ["LDL cholesterol", "98", 1],
      ["CRP", "5.2", 2],
      ["HDL cholesterol", "61", 1],
    ]);
    // A number that became none leaves no number behind.
    await save(asPat, documentId, ([ldl]) => [{ ...ldl, result: ">90", unit: "", range: " " }]);
    const [row, ...rest] = await rowsOf(t);
    expect([row.text, row.value, row.unit, row.rangeText, rest]).toEqual([">90", undefined, undefined, undefined, []]);
    await save(asPat, documentId, () => []);
    expect(await rowsOf(t)).toEqual([]);
  });

  it("are saved all or none, and a refusal repeats nothing of them", async () => {
    const t = newTest();
    const { pat, asPat, report } = await family(t);
    const documentId = await report(pat);
    await save(asPat, documentId, () => [LDL]);
    const start = await all(t);
    const bad: ValueLine[][] = [
      [LDL, { name: "Zinc 62.519", result: "62,519" }],
      [LDL, { name: "Zinc 62.519", result: "62.519 ug" }],
      [LDL, { name: " ", result: "62.519" }],
      Array.from({ length: MAX_VALUES + 1 }, () => LDL),
    ];
    for (const lines of bad) {
      const said = await refusal(save(asPat, documentId, () => lines));
      expect(said).toMatch(/\w/);
      expect(said).not.toMatch(/no refusal|Zinc|62[.,]519/);
    }
    expect(await all(t)).toEqual(start);
    expect(await save(asPat, documentId, (there) => [...there, ...Array.from({ length: MAX_VALUES - 1 }, () => LDL)])).toEqual({ status: "applied" });
  });

  it("are not saved over what someone else saved since, nor twice", async () => {
    const t = newTest();
    const { sam, asPat, asAlex, report } = await family(t);
    const documentId = await report(sam);
    const CHANGED = "The values of this report changed since; look at them again";
    const first = { documentId, seen: [], lines: [LDL] };
    await asPat.mutation(api.health.saveValues, first);
    // The other Parent's form was open before, and so was this one's second tap.
    expect(await refusal(asAlex.mutation(api.health.saveValues, { ...first, lines: [CRP] }))).toBe(CHANGED);
    expect(await refusal(asPat.mutation(api.health.saveValues, first))).toBe(CHANGED);
    const [value] = await valuesOf(asPat, documentId);
    const seen = [{ id: value.id, version: 1 }];
    await asPat.mutation(api.health.saveValues, { documentId, seen, lines: [{ ...LDL, id: value.id, result: "99" }] });
    expect(await refusal(asAlex.mutation(api.health.saveValues, { documentId, seen, lines: [] }))).toBe(CHANGED);
    expect(await valuesOf(asPat, documentId)).toMatchObject([{ result: "99", version: 2 }]);
  });

  it("that are saved unchanged do nothing", async () => {
    const t = newTest();
    const { sam, asPat, asSam, report } = await family(t);
    const documentId = await report(sam);
    await save(asPat, documentId, () => [LDL, CRP]);
    const start = await all(t);
    for (const as of [asPat, asSam]) expect(await save(as, documentId, ([ldl, crp]) => [{ ...ldl, name: " LDL  cholesterol " }, crp])).toEqual({ status: "unchanged" });
    expect(await all(t)).toEqual(start);
  });

  it("take no value of another report, or of another Member's", async () => {
    const t = newTest();
    const { pat, sam, asPat, asSam, report } = await family(t);
    const [mine, theirs] = [await report(pat), await report(sam)];
    await save(asPat, mine, () => [LDL]);
    await save(asPat, theirs, () => [CRP]);
    const [value] = await valuesOf(asPat, mine);
    const start = await all(t);
    // Not named as seen, named as seen, and named twice.
    const seen = (await valuesOf(asPat, theirs)).map(({ id, version }) => ({ id, version }));
    for (const as of [asPat, asSam]) {
      expect(await refusal(as.mutation(api.health.saveValues, { documentId: theirs, seen, lines: [{ ...LDL, id: value.id }] }))).toBe(NO_SUCH_RECORD);
      expect(await refusal(as.mutation(api.health.saveValues, { documentId: theirs, seen: [...seen, { id: value.id, version: 1 }], lines: [{ ...LDL, id: value.id }] }))).toMatch(/changed since/);
      expect(await refusal(as.mutation(api.health.saveValues, { documentId: theirs, seen, lines: [{ ...CRP, id: seen[0].id }, { ...LDL, id: seen[0].id }] }))).toBe(NO_SUCH_RECORD);
    }
    expect(await all(t)).toEqual(start);
    // A row that names a report of someone else, which no function makes.
    await t.run(async (ctx) => ctx.db.insert("observations", { memberId: pat, kind: "reportValue", at: AT, documentId: theirs, name: "Zinc", text: "7", version: 1 }));
    expect((await valuesOf(asSam, theirs)).map(({ name }) => name)).toEqual(["CRP"]);
  });

  it("are given for one Member at most a thousand, the newest reports first", async () => {
    const t = newTest();
    const { pat, asPat, report } = await family(t);
    const [older, newer] = [await report(pat, { at: AT - 300 * DAY }), await report(pat)];
    await t.run(async (ctx) => {
      for (let i = 0; i < 1000; i++) await ctx.db.insert("observations", { memberId: pat, kind: "reportValue", at: AT - 300 * DAY, documentId: older, name: `V${i}`, text: "1", value: 1, version: 1 });
    });
    expect((await asPat.query(api.health.memberValues, { memberId: pat })).more).toBe(false);
    await save(asPat, newer, () => [LDL]);
    const { values, more } = await asPat.query(api.health.memberValues, { memberId: pat });
    expect([values.length, values[0].name, more]).toEqual([1000, "LDL cholesterol", true]);
  });
});

describe("a report's values go with it", () => {
  it("when it is deleted, and those of another stay", async () => {
    const t = newTest();
    const { sam, asPat, report } = await family(t);
    const [gone, kept] = [await report(sam), await report(sam)];
    for (const documentId of [gone, kept]) await save(asPat, documentId, () => [LDL, CRP]);
    await asPat.mutation(api.health.addObservation, { memberId: sam, kind: "weight", at: AT, value: 60 });
    await asPat.mutation(api.health.removeDocument, { documentId: gone, version: 1 });
    expect((await rowsOf(t)).map(({ documentId }) => documentId)).toEqual([kept, kept, undefined]);
  });

  it("to its new day, and stay as they are for the rest", async () => {
    const t = newTest();
    const { sam, asPat, report } = await family(t);
    const documentId = await report(sam);
    await save(asPat, documentId, () => [LDL, CRP]);
    await asPat.mutation(api.health.editDocument, { documentId, version: 1, ...REPORT, title: "Lipids" });
    expect((await rowsOf(t)).map(({ at }) => at)).toEqual([AT, AT]);
    await asPat.mutation(api.health.editDocument, { documentId, version: 2, ...REPORT, at: AT - DAY });
    expect((await rowsOf(t)).map(({ at, version }) => [at, version])).toEqual([[AT - DAY, 1], [AT - DAY, 1]]);
    expect((await asPat.query(api.health.memberValues, { memberId: sam })).values.map(({ at }) => at)).toEqual([AT - DAY, AT - DAY]);
  });

  it("out of sight when older code deleted it without them", async () => {
    const t = newTest();
    const { pat, asPat, report } = await family(t);
    const documentId = await report(pat);
    await save(asPat, documentId, () => [LDL]);
    await t.run(async (ctx) => ctx.db.delete("healthDocuments", documentId as Id<"healthDocuments">));
    expect((await asPat.query(api.health.memberValues, { memberId: pat })).values).toEqual([]);
    expect(await refusal(asPat.query(api.health.values, { documentId }))).toBe(NO_SUCH_RECORD);
  });

  it("and a Parent who decides about its delete or its new day reads how many", async () => {
    const t = newTest();
    const { sam, asPat, asSam, report } = await family(t);
    const documentId = await report(sam);
    await save(asPat, documentId, () => [LDL, CRP]);
    const made = await asSam.mutation(api.health.removeDocument, { documentId, version: 1 });
    expect(await asPat.query(api.health.proposedDocument, { proposalId: (made as { proposalId: string }).proposalId })).toMatchObject({ documentId, values: 2 });
  });
});

describe("the values that a Child types in", () => {
  it("wait as one Proposal, which a Parent reads beside the file, and are there after a yes", async () => {
    const t = newTest();
    const { sam, asPat, asAlex, asSam, report } = await family(t);
    const documentId = await report(sam);
    await save(asPat, documentId, () => [LDL]);
    const [ldl] = await valuesOf(asSam, documentId);
    const { version: _, ...line } = ldl;
    const proposalId = await asked(asSam, documentId, [CRP, HEPATITIS]);
    expect((await valuesOf(asSam, documentId)).map(({ name }) => name)).toEqual(["LDL cholesterol"]);
    for (const as of [asPat, asAlex, asSam]) {
      expect(await as.query(api.health.proposedValues, { proposalId })).toEqual({ documentId, document: REPORT, now: [line], then: [line, CRP, HEPATITIS] });
      expect((await as.query(api.health.values, { documentId })).asked).toEqual({ proposalId, lines: [line, CRP, HEPATITIS] });
    }
    await decide(asAlex, proposalId, true);
    expect((await valuesOf(asSam, documentId)).map(({ name }) => name)).toEqual(["LDL cholesterol", "CRP", "Hepatitis B antigen"]);
    expect(await asSam.query(api.health.values, { documentId })).not.toHaveProperty("asked.lines");
  });

  it("are asked about once at a time, and a no leaves the report as it was", async () => {
    const t = newTest();
    const { sam, asPat, asSam, report } = await family(t);
    const documentId = await report(sam);
    const proposalId = await asked(asSam, documentId, [LDL]);
    expect(await refusal(asked(asSam, documentId, [CRP]))).toBe("You already sent the values of this report to a Parent. They wait for an answer.");
    // About the report itself they can still ask.
    expect(await asSam.mutation(api.health.editDocument, { documentId, version: 1, ...REPORT, title: "Lipids" })).toMatchObject({ status: "proposed" });
    await decide(asPat, proposalId, false);
    expect(await rowsOf(t)).toEqual([]);
    expect(await asked(asSam, documentId, [CRP])).toEqual(expect.any(String));
  });

  it("cannot be typed in while their report waits itself", async () => {
    const t = newTest();
    const { sam, asPat, asSam } = await family(t);
    await asSam.mutation(api.health.addDocument, { memberId: sam, ...REPORT, file: demoPdf([["Waits"]]) });
    const [{ _id: documentId }] = (await asSam.query(api.health.documents, { memberId: sam })).documents;
    for (const as of [asSam, asPat]) expect(await refusal(save(as, documentId, () => [LDL]))).toMatch(/^This report waits for a Parent/);
  });

  it("outlast a new title of the report, and take its new day", async () => {
    const t = newTest();
    const { sam, asPat, asSam, report } = await family(t);
    const documentId = await report(sam);
    const proposalId = await asked(asSam, documentId, [LDL]);
    await asPat.mutation(api.health.editDocument, { documentId, version: 1, ...REPORT, title: "Lipids", at: AT - DAY });
    expect(await asPat.query(api.health.proposedValues, { proposalId })).toMatchObject({ document: { title: "Lipids" }, then: [LDL] });
    await decide(asPat, proposalId, true);
    expect(await rowsOf(t)).toMatchObject([{ name: "LDL cholesterol", at: AT - DAY }]);
  });

  it.each([
    ["a Parent typed in others", async (as: As, documentId: string) => void (await save(as, documentId, () => [CRP]))],
    ["the report was deleted", async (as: As, documentId: string) => void (await as.mutation(api.health.removeDocument, { documentId, version: 1 }))],
  ])("are emptied from the Proposal once %s", async (_how, change) => {
    const t = newTest();
    const { sam, asPat, asSam, report } = await family(t);
    const documentId = await report(sam);
    const proposalId = await asked(asSam, documentId, [LDL]);
    await change(asPat, documentId);
    expect(await t.run(async (ctx) => (await ctx.db.get("proposals", proposalId))!.args)).toBe("{}");
    expect(await asPat.query(api.health.proposedValues, { proposalId })).toBeNull();
    expect(await refusal(decide(asPat, proposalId, true))).toMatch(/decline it instead/);
  });

  it("are the version that the Parent saw, also when the change did not empty the Proposal", async () => {
    const t = newTest();
    const { sam, asPat, asSam, report } = await family(t);
    const documentId = await report(sam);
    const proposalId = await asked(asSam, documentId, [LDL]);
    await t.run(async (ctx) => ctx.db.insert("observations", { memberId: sam, kind: "reportValue", at: AT, documentId, name: "Zinc", text: "7", version: 1 }));
    expect(await refusal(asPat.query(api.health.proposedValues, { proposalId }))).toMatch(/changed since/);
    expect(await refusal(decide(asPat, proposalId, true))).toMatch(/changed since/);
    expect(await rowsOf(t)).toHaveLength(1);
  });
});

describe("what others read of the values", () => {
  it("is that they are a Health Document's: no name, number, unit or range in the Activity or a Proposal", async () => {
    const t = newTest();
    const { pat, sam, asPat, asSam, report } = await family(t);
    const [mine, theirs] = [await report(pat), await report(sam)];
    const before = (await all(t)).activity.length;
    await save(asPat, mine, () => [LDL]);
    expect((await all(t)).activity).toHaveLength(before);
    const first = await asked(asSam, theirs, [LDL]);
    await decide(asPat, first, true);
    const second = await asked(asSam, theirs, [CRP]);
    await decide(asPat, second, false);
    await save(asPat, theirs, () => []);
    const { activity, proposals } = await all(t);
    expect(proposals.map(({ summary, args }) => [summary, args])).toEqual([
      ["Add the values of a Health Document for Sam", "{}"],
      ["Change the values of a Health Document for Sam", "{}"],
    ]);
    // Ids and times hold digits of their own.
    const said = JSON.stringify(activity.map(({ _id, _creationTime, actorId, ...entry }) => entry));
    expect(said).toContain("changed the values of a Health Document for Sam");
    expect(said).not.toMatch(/LDL|CRP|98|mg|130|Lipid/);
  });

  it("is nothing for an app from before them: it is told to open again", async () => {
    const t = newTest();
    const { sam, asPat, asSam, report } = await family(t);
    const proposalId = await asked(asSam, await report(sam), [LDL]);
    expect(await refusal(asPat.query(api.health.proposed, { proposalId }))).toBe("This is about a Health Document. Close the app and open it again to see it.");
    expect(await refusal(asPat.query(api.health.proposedDocument, { proposalId }))).toBe(NO_SUCH_RECORD);
  });
});

describe("the made-up Family", () => {
  it("has values that stand in the files of its reports", async () => {
    const t = newTest();
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    await t.mutation(internal.seed.preview, {});
    const { documents, observations } = await all(t);
    const values = observations.filter(({ kind }) => kind === "reportValue");
    expect(values.length).toBeGreaterThan(5);
    const texts = new Map(await Promise.all(documents.map(async ({ _id, storageId }) => [_id as string, await t.run(async (ctx) => await (await ctx.storage.get(storageId))!.text())] as const)));
    for (const { documentId, name, text, unit, rangeText, at } of values) {
      const line = new RegExp(`${name} \\.+ ${text}${unit === undefined ? "" : ` ${unit}`}${rangeText === undefined ? "" : ` \\\\\\(${rangeText}`}`);
      expect(texts.get(documentId!)).toMatch(line);
      expect(documents.find(({ _id }) => _id === documentId)!.at).toBe(at);
    }
    await t.mutation(internal.seed.preview, {});
    expect((await rowsOf(t)).length).toBe(observations.length);
  });
});
