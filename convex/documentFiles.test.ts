// Health Documents and their files (health.ts, lib/documents.ts): what is
// stored, who gets it, and that a file is never there without its row. Who may
// call each function is in health.test.ts. All Members, reports and files are
// made up.
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_DOCUMENTS, MAX_FAMILY, MAX_FILE, MB } from "./lib/documentRules";
import { NO_ROOM, NO_ROOM_CHILD, NO_SUCH_RECORD, TOO_MUCH_WAITS } from "./lib/healthAccess";
import { demoPdf } from "./seedFiles";
import { familyWithParentAndChild, newTest } from "./test.setup";

type T = ReturnType<typeof newTest>;
type As = Pick<T, "query" | "mutation" | "action">;

const AT = Date.UTC(2026, 0, 15, 12, 0);
const REPORT = { kind: "labReport", title: "Lipid panel", from: "Northside Lab", at: AT };
const pdf = (line: string) => demoPdf([[line]]);
// A PDF of this many bytes, which `line` tells from any other.
const pdfOf = (size: number, line: string) => new TextEncoder().encode(`%PDF-1.4 ${line}`.padEnd(size, " ")).buffer as ArrayBuffer;

async function family(t: T) {
  const { parentId: pat, childId: sam, asParent, asChild } = await familyWithParentAndChild(t);
  const alex = await t.run(async (ctx) => ctx.db.insert("members", { name: "Alex", email: "alex@example.org", role: "parent", workosUserId: "user_alex" }));
  return { pat, sam, alex, asPat: asParent, asSam: asChild, asAlex: t.withIdentity({ subject: "user_alex" }) };
}

const stored = async (t: T) =>
  await t.run(async (ctx) => ({ rows: await ctx.db.query("healthDocuments").collect(), files: await ctx.db.system.query("_storage").collect() }));

async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (err) {
    return err instanceof ConvexError ? err.data : (err as Error).message;
  }
  return "no refusal";
}

const add = async (as: As, memberId: string, file = pdf("Made up"), fields: Partial<typeof REPORT> = {}) => await as.mutation(api.health.addDocument, { memberId, ...REPORT, ...fields, file });
const listed = async (as: As, memberId: string) => (await as.query(api.health.documents, { memberId })).documents;
const textOf = async (as: As, documentId: string) => new TextDecoder().decode((await as.action(api.health.file, { documentId })).bytes);
const decide = async (as: As, proposalId: Id<"proposals">, approve: boolean) => await as.mutation(api.proposals.decide, { proposalId, approve, recordSeen: true });
async function asked(as: As, memberId: string, file = pdf("Asked for")) {
  const made = await add(as, memberId, file);
  if (made.status !== "proposed") throw new Error("expected a Proposal");
  return made.proposalId;
}

afterEach(() => vi.unstubAllEnvs());

describe("a file that a Parent adds", () => {
  it("is kept with its row, and opens as it was", async () => {
    const t = newTest();
    const { pat, sam, asPat } = await family(t);
    const file = pdf("Ferritin 41");
    expect(await add(asPat, sam, file)).toEqual({ status: "applied" });
    const [document] = await listed(asPat, sam);
    // The app gets nothing of where the file is, nor of who added it.
    expect(document).toEqual({ _id: expect.any(String), ...REPORT, isPicture: false, isWaiting: false, version: 1 });
    const { rows, files } = await stored(t);
    expect(rows).toMatchObject([{ memberId: sam, status: "kept", contentType: "application/pdf", size: file.byteLength, uploadedById: pat }]);
    expect(files).toMatchObject([{ _id: rows[0].storageId, size: file.byteLength }]);
    const opened = await asPat.action(api.health.file, { documentId: document._id });
    expect(opened.contentType).toBe("application/pdf");
    expect(new Uint8Array(opened.bytes)).toEqual(new Uint8Array(file));
  });

  it("is stored as what it holds, whatever the request calls it", async () => {
    const t = newTest();
    const { pat, asPat } = await family(t);
    await asPat.mutation(api.health.addDocument, { memberId: pat, ...REPORT, file: pdf("a"), contentType: "text/html", status: "kept", size: 1, storageId: "x", uploadedById: "y", version: 7 } as never);
    expect((await stored(t)).rows).toMatchObject([{ contentType: "application/pdf", size: pdf("a").byteLength, uploadedById: pat, version: 1 }]);
  });

  it("is not stored when anything about it is refused, and the refusal repeats nothing", async () => {
    const t = newTest();
    const { pat, sam, asPat, asSam } = await family(t);
    const html = new TextEncoder().encode("<script>62.519</script>").buffer as ArrayBuffer;
    expect(await refusal(add(asPat, pat, html))).toBe("A report is a PDF or a picture");
    expect(await refusal(add(asPat, pat, pdf("a"), { title: " " }))).toBe("Give the report a title, such as what was tested");
    expect(await refusal(add(asPat, pat, pdfOf(MAX_FILE + 1, "a")))).toBe("A file is at most 5 MB");
    // A Child who may only look: refused after the file was stored, in the same transaction.
    await asPat.mutation(api.access.set, { subject: { kind: "member", memberId: sam }, area: "health", level: "see" });
    expect(await refusal(add(asSam, sam))).toBe("Access to Health is See: no changes");
    expect(await stored(t)).toEqual({ rows: [], files: [] });
  });

  it("is refused a second time for the same Member, and says nothing of another's", async () => {
    const t = newTest();
    const { pat, alex, asPat, asAlex } = await family(t);
    await add(asPat, pat);
    expect(await refusal(add(asPat, pat, pdf("Made up"), { title: "Again" }))).toBe("This file is already here: look for it in the list");
    // As long as the first one, and another file.
    expect(await add(asPat, pat, pdf("Made it"))).toEqual({ status: "applied" });
    expect(await add(asAlex, alex)).toEqual({ status: "applied" });
    const { rows, files } = await stored(t);
    expect([rows.length, files.length]).toEqual([3, 3]);
  });
});

describe("the room for files", () => {
  it("ends at 15 MB for the whole Family, and says how much is left once not every file fits", async () => {
    const t = newTest();
    const { pat, sam, alex, asPat, asAlex, asSam } = await family(t);
    const left = async (as: As, of: string) => (await as.query(api.health.documents, { memberId: of })).megabytesLeft;
    expect(await left(asPat, pat)).toBeUndefined();
    await add(asAlex, alex, pdfOf(MAX_FILE, "b"));
    // One that waits for a Parent takes its room too.
    await asked(asSam, sam, pdfOf(MAX_FILE, "c"));
    // 5 MB left: the other Parent's file shows nowhere.
    expect(await left(asPat, pat)).toBeUndefined();
    await add(asPat, pat, pdfOf(300_000, "d"));
    expect(await left(asPat, pat)).toBe(4);
    expect(await left(asSam, sam)).toBe(4);
    const before = await stored(t);
    expect(before.files.reduce((sum, { size }) => sum + size, 0)).toBe(2 * MAX_FILE + 300_000);
    expect(await refusal(add(asAlex, alex, pdfOf(4_700_001, "f")))).toBe(NO_ROOM);
    expect(await stored(t)).toEqual(before);
    await add(asAlex, alex, pdfOf(4_700_000, "g"));
    expect(await left(asPat, pat)).toBe(0);
    expect(await refusal(add(asPat, pat, pdfOf(20, "h")))).toBe(NO_ROOM);
    // A deleted one makes room again.
    const [mine] = await listed(asAlex, alex);
    await asAlex.mutation(api.health.removeDocument, { documentId: mine._id, version: 1 });
    expect(await add(asPat, pat, pdfOf(20, "h"))).toEqual({ status: "applied" });
    // 31 Backups of a full Family leave more than half of Convex's free 1 GB a month.
    expect(MAX_FAMILY).toBe(15 * MB);
    expect(31 * MAX_FAMILY).toBeLessThan(500 * MB);
  });

  it("is not filled by one Child's files that wait, so a Parent can still add one", async () => {
    const t = newTest();
    const { pat, sam, asPat, asSam } = await family(t);
    await asked(asSam, sam, pdfOf(3 * MB, "a"));
    const second = await asked(asSam, sam, pdfOf(2 * MB, "b"));
    const before = await stored(t);
    expect(await refusal(add(asSam, sam, pdf("c")))).toBe(TOO_MUCH_WAITS);
    expect(await stored(t)).toEqual(before);
    // What a Parent adds for the Child does not wait.
    expect(await add(asPat, sam, pdfOf(MAX_FILE, "d"))).toEqual({ status: "applied" });
    // An answer makes room for the next ask, a yes too.
    await decide(asPat, second, true);
    expect(await add(asSam, sam, pdf("c"))).toMatchObject({ status: "proposed" });
    // A full Family: each hears what they can do about it.
    await add(asPat, pat, pdfOf(4_999_000, "e"));
    expect(await refusal(add(asPat, pat, pdf("f")))).toBe(NO_ROOM);
    expect(await refusal(add(asSam, sam, pdf("f")))).toBe(NO_ROOM_CHILD);
  });

  it("ends at a number of files too, however small they are", { timeout: 30_000 }, async () => {
    const t = newTest();
    const { pat, asPat } = await family(t);
    await add(asPat, pat);
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.query("healthDocuments").first())!;
      for (let i = 1; i < MAX_DOCUMENTS; i++) await ctx.db.insert("healthDocuments", { ...row, size: 9 });
    });
    expect((await asPat.query(api.health.documents, { memberId: pat })).megabytesLeft).toBe(0);
    expect(await refusal(add(asPat, pat, pdf("one more")))).toBe(NO_ROOM);
  });
});

describe("a deleted Health Document", () => {
  it("is gone from the storage in the same moment, and its file opens for nobody", async () => {
    const t = newTest();
    const { pat, asPat } = await family(t);
    await add(asPat, pat);
    await add(asPat, pat, pdf("stays"));
    const { rows } = await stored(t);
    await asPat.mutation(api.health.removeDocument, { documentId: rows[0]._id, version: 1 });
    expect(await refusal(asPat.action(api.health.file, { documentId: rows[0]._id }))).toBe(NO_SUCH_RECORD);
    const left = await stored(t);
    expect(left.rows).toEqual([rows[1]]);
    expect(left.files.map(({ _id }) => _id)).toEqual([rows[1].storageId]);
  });

  it("can be deleted when its file is missing, which then opens as gone", async () => {
    const t = newTest();
    const { pat, asPat } = await family(t);
    await add(asPat, pat);
    const [row] = (await stored(t)).rows;
    await t.run(async (ctx) => await ctx.storage.delete(row.storageId));
    expect(await refusal(asPat.action(api.health.file, { documentId: row._id }))).toBe(NO_SUCH_RECORD);
    expect(await asPat.mutation(api.health.removeDocument, { documentId: row._id, version: 1 })).toEqual({ status: "applied" });
    expect((await stored(t)).rows).toEqual([]);
  });
});

describe("a change to a Health Document", () => {
  it("changes what was typed and never the file, and a save that changes nothing does nothing", async () => {
    const t = newTest();
    const { sam, asPat } = await family(t);
    await add(asPat, sam);
    const { rows, files } = await stored(t);
    const about = { documentId: rows[0]._id, version: 1 };
    expect(await asPat.mutation(api.health.editDocument, { ...about, ...REPORT })).toEqual({ status: "unchanged" });
    await asPat.mutation(api.health.editDocument, { ...about, ...REPORT, title: "Iron", from: undefined, file: pdf("other"), storageId: "x" } as never);
    const after = await stored(t);
    const { from: _, ...rest } = rows[0];
    expect(after.rows).toEqual([{ ...rest, title: "Iron", version: 2 }]);
    expect(after.files).toEqual(files);
    expect(await refusal(asPat.mutation(api.health.removeDocument, about))).toBe("That report changed since; look at it again");
  });
});

describe("a file that a Child adds", () => {
  it("waits, and only the Child and the Parents open it until a Parent says yes", async () => {
    const t = newTest();
    const { sam, asPat, asAlex, asSam } = await family(t);
    await t.run(async (ctx) => ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child", workosUserId: "user_robin" }));
    const asRobin = t.withIdentity({ subject: "user_robin" });
    const proposalId = await asked(asSam, sam);
    const [waiting] = await listed(asSam, sam);
    expect(waiting).toMatchObject({ ...REPORT, isWaiting: true });
    expect(await asSam.query(api.health.documentsAsked, { memberId: sam })).toEqual([{ proposalId, ask: "add", documentId: waiting._id }]);
    for (const as of [asPat, asAlex, asSam]) {
      expect(await textOf(as, waiting._id)).toContain("Asked for");
      expect(await as.query(api.health.proposedDocument, { proposalId })).toEqual({ documentId: waiting._id, then: REPORT, values: 0 });
    }
    expect(await refusal(asRobin.action(api.health.file, { documentId: waiting._id }))).toBe(NO_SUCH_RECORD);
    await decide(asAlex, proposalId, true);
    expect(await listed(asSam, sam)).toMatchObject([{ _id: waiting._id, isWaiting: false }]);
    expect(await textOf(asSam, waiting._id)).toContain("Asked for");
    expect(await asPat.query(api.health.proposedDocument, { proposalId })).toBeNull();
  });

  it("is gone with its row when a Parent says no, and when the Child leaves the Family first", async () => {
    const t = newTest();
    const { pat, sam, asPat, asSam } = await family(t);
    await add(asPat, pat, pdf("Pat's own"));
    const kept = await stored(t);
    await decide(asPat, await asked(asSam, sam), false);
    expect(await stored(t)).toEqual(kept);
    await asked(asSam, sam);
    expect((await stored(t)).files).toHaveLength(2);
    await asPat.mutation(api.members.remove, { memberId: sam });
    expect(await stored(t)).toEqual(kept);
  });

  it("stays as it was sent until the answer, for the Child and for a Parent", async () => {
    const t = newTest();
    const { sam, asPat, asSam } = await family(t);
    await asked(asSam, sam);
    const before = await stored(t);
    const about = { documentId: before.rows[0]._id, version: 1 };
    const already = "You already asked a Parent about this report. It waits for their answer.";
    const first = "This report waits for a Parent. Decide about it in Proposals first.";
    expect(await refusal(asSam.mutation(api.health.editDocument, { ...about, ...REPORT, title: "Iron" }))).toBe(already);
    expect(await refusal(asSam.mutation(api.health.removeDocument, about))).toBe(already);
    expect(await refusal(asPat.mutation(api.health.editDocument, { ...about, ...REPORT, title: "Iron" }))).toBe(first);
    expect(await refusal(asPat.mutation(api.health.removeDocument, about))).toBe(first);
    expect(await stored(t)).toEqual(before);
  });

  it("once kept, is changed and deleted by asking, once at a time, and a no leaves it", async () => {
    const t = newTest();
    const { sam, asPat, asSam } = await family(t);
    await decide(asPat, await asked(asSam, sam), true);
    const before = await stored(t);
    const about = { documentId: before.rows[0]._id, version: 1 };
    const change = await asSam.mutation(api.health.editDocument, { ...about, ...REPORT, title: "Iron" });
    if (change.status !== "proposed") throw new Error("expected a Proposal");
    expect(await asPat.query(api.health.proposedDocument, { proposalId: change.proposalId })).toEqual({ documentId: about.documentId, now: REPORT, then: { ...REPORT, title: "Iron" }, values: 0 });
    expect(await asPat.query(api.health.documentsAsked, { memberId: sam })).toEqual([{ proposalId: change.proposalId, ask: "change", documentId: about.documentId, then: { ...REPORT, title: "Iron" } }]);
    expect(await refusal(asSam.mutation(api.health.removeDocument, about))).toMatch(/^You already asked/);
    await decide(asPat, change.proposalId, false);
    expect(await stored(t)).toEqual(before);
    const removal = await asSam.mutation(api.health.removeDocument, about);
    if (removal.status !== "proposed") throw new Error("expected a Proposal");
    expect(await asPat.query(api.health.proposedDocument, { proposalId: removal.proposalId })).toEqual({ documentId: about.documentId, now: REPORT, values: 0 });
    expect(await stored(t)).toEqual(before);
    await decide(asPat, removal.proposalId, true);
    expect(await stored(t)).toEqual({ rows: [], files: [] });
  });

  it("is not kept by a tap on Approve after a Parent changed the record meanwhile", async () => {
    const t = newTest();
    const { sam, asPat, asSam } = await family(t);
    await decide(asPat, await asked(asSam, sam), true);
    const { documentId, version } = { documentId: (await stored(t)).rows[0]._id, version: 1 };
    const removal = await asSam.mutation(api.health.removeDocument, { documentId, version });
    if (removal.status !== "proposed") throw new Error("expected a Proposal");
    await asPat.mutation(api.health.editDocument, { documentId, version, ...REPORT, title: "Iron" });
    expect(await asPat.query(api.health.proposedDocument, { proposalId: removal.proposalId })).toBeNull();
    expect(await refusal(decide(asPat, removal.proposalId, true))).toBe("What this is about changed or went since; decline it instead");
    await decide(asPat, removal.proposalId, false);
    expect((await stored(t)).files).toHaveLength(1);
  });
});

describe("what is said of a Health Document elsewhere", () => {
  it("is only that it is one: no title, lab, date or file in the Activity or a Proposal", async () => {
    const t = newTest();
    const { pat, sam, asPat, asAlex, asSam } = await family(t);
    await add(asPat, pat, pdf("Pat's own"));
    // The other Parent reads nothing of it.
    expect(await asAlex.query(api.activity.recent, {})).toEqual([]);
    expect(await refusal(listed(asAlex, pat))).toBe(NO_SUCH_RECORD);
    const proposalId = await asked(asSam, sam);
    const { rows } = await stored(t);
    const waiting = await t.run(async (ctx) => await ctx.db.get("proposals", proposalId));
    expect(waiting).toMatchObject({ summary: "Add a Health Document for Sam", args: JSON.stringify({ documentId: rows[1]._id, version: 1 }) });
    await decide(asPat, proposalId, true);
    await asPat.mutation(api.health.editDocument, { documentId: rows[1]._id, version: 1, ...REPORT, title: "Iron" });
    await asPat.mutation(api.health.removeDocument, { documentId: rows[1]._id, version: 2 });
    const said = JSON.stringify(await t.run(async (ctx) => [await ctx.db.query("activity").collect(), await ctx.db.query("proposals").collect()]));
    for (const what of ["added a Health Document", "changed a Health Document for Sam", "deleted a Health Document for Sam"]) expect(said).toContain(what);
    expect(said).not.toMatch(/Lipid|Iron|Northside|Lab Report/);
    expect(said).not.toContain(String(AT));
  });

  it("is no more in what a Child asked for, once it is kept", async () => {
    const t = newTest();
    const { sam, asPat, asSam } = await family(t);
    await decide(asPat, await asked(asSam, sam), true);
    const about = { documentId: (await stored(t)).rows[0]._id, version: 1 };
    const change = await asSam.mutation(api.health.editDocument, { ...about, ...REPORT, title: "Iron" });
    if (change.status !== "proposed") throw new Error("expected a Proposal");
    await decide(asPat, change.proposalId, false);
    await asSam.mutation(api.health.removeDocument, about);
    const summaries = await t.run(async (ctx) => (await ctx.db.query("proposals").collect()).map(({ summary }) => summary));
    expect(summaries).toEqual(["Add a Health Document for Sam", "Change a Health Document for Sam", "Delete a Health Document for Sam"]);
  });

  it("tells an app that is too old to show one to open again", async () => {
    const t = newTest();
    const { sam, asPat, asSam } = await family(t);
    const proposalId = await asked(asSam, sam);
    expect(await refusal(asPat.query(api.health.proposed, { proposalId }))).toBe("This is about a Health Document. Close the app and open it again to see it.");
  });
});

describe("a preview", () => {
  it("says that it is for made-up reports only, and production does not", async () => {
    const t = newTest();
    const { pat, asPat } = await family(t);
    const says = async () => (await asPat.query(api.health.documents, { memberId: pat })).isMadeUpOnly;
    expect(await says()).toBe(false);
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    expect(await says()).toBe(true);
  });

  it("has made-up reports to open, and no more after a second seed", async () => {
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    const t = newTest();
    await t.mutation(internal.seed.preview, {});
    const first = await stored(t);
    expect(first.rows.length).toBeGreaterThan(1);
    expect(first.files).toHaveLength(first.rows.length);
    expect(first.rows.every(({ status }) => status === "kept")).toBe(true);
    await t.mutation(internal.seed.preview, {});
    expect(await stored(t)).toEqual(first);
  });
});

// A link of Convex's opens its file for anyone who has it, signed in or not,
// for as long as the file is there.
describe("no link to a file", () => {
  const sources = import.meta.glob<string>(["./**/*.ts", "../src/**/*.{ts,tsx}", "!./**/*.test.ts", "!../src/**/*.test.{ts,tsx}", "!./_generated/**"], { query: "?raw", import: "default", eager: true });
  // A name in brackets or in a string would be the same call.
  const LINKS = /getUrl|generateUploadUrl|api\/storage/;
  const STORAGE = /\bstorage\b\s*(\.|\?\.|\[|[,})])|_storage"/;
  const code = (text: string) => text.replace(/(^|\s)\/\/\s.*$/gm, "");

  it("is ever made, for an upload or to open one", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["./health.ts", "../src/App.tsx"]));
    expect(Object.keys(sources).filter((path) => LINKS.test(code(sources[path])))).toEqual([]);
  });

  it("and no other backend file touches the storage than the gate, the schema and the two ways to open a file: one's own, and by a share", () => {
    const backend = Object.keys(sources).filter((path) => path.startsWith("./"));
    expect(backend.filter((path) => STORAGE.test(code(sources[path]))).sort()).toEqual(["./health.ts", "./lib/documents.ts", "./lib/healthAccess.ts", "./lib/shares.ts", "./schema.ts"]);
    expect(sources["./health.ts"].match(/storage\.\w+/g)).toEqual(["storage.get"]);
    for (const lib of ["./lib/documents.ts", "./lib/shares.ts"]) expect(sources[lib]).not.toMatch(/ctx\.storage/);
  });

  it("would be noticed", () => {
    for (const link of ["ctx.storage.getUrl(id)", 'ctx.storage["getUrl"](id)', "const { getUrl } = ctx.storage", "await ctx.storage.generateUploadUrl()", "`${site}/api/storage/${id}`"]) expect([link, LINKS.test(link)]).toEqual([link, true]);
    for (const use of ["ctx.storage.get(id)", "const { storage } = ctx", "f(ctx.storage)", 'ctx.storage["get"](id)', 'v.id("_storage")']) expect([use, STORAGE.test(use)]).toEqual([use, true]);
  });
});

describe("a file that a Child takes back", () => {
  const takeBack = async (as: As, documentId: string, version = 1) => await as.mutation(api.health.takeBackDocument, { documentId, version });
  const toAnswer = async (parent: As) => (await parent.query(api.proposals.pending, {})).entries;

  it("is gone from the storage, the list and the Proposals at once, and can be sent again", async () => {
    const t = newTest();
    const { pat, sam, asPat, asSam } = await family(t);
    await add(asPat, pat, pdf("Pat's own"));
    const kept = await stored(t);
    const proposalId = await asked(asSam, sam);
    const [{ _id }] = await listed(asSam, sam);
    expect(await takeBack(asSam, _id)).toEqual({ status: "takenBack" });
    expect(await stored(t)).toEqual(kept);
    expect(await toAnswer(asPat)).toEqual([]);
    expect(await asSam.query(api.proposals.mine, {})).toEqual([]);
    expect(await refusal(decide(asPat, proposalId, true))).toBe("That Proposal is gone");
    expect(await refusal(asPat.action(api.health.file, { documentId: _id }))).toBe(NO_SUCH_RECORD);
    // The same file is no second one.
    expect((await add(asSam, sam, pdf("Asked for"))).status).toBe("proposed");
    const said = (await asPat.query(api.activity.recent, {})).map((e) => (e as { summary?: string }).summary);
    expect(said).toContain("took back a Health Document that waited");
    expect(JSON.stringify(said)).not.toMatch(/Lipid|Northside/);
  });

  it("is only their own, only while it waits, and only as they saw it", async () => {
    const t = newTest();
    const { sam, asPat, asAlex, asSam } = await family(t);
    await t.run(async (ctx) => ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child", workosUserId: "user_robin" }));
    const proposalId = await asked(asSam, sam);
    const [{ _id }] = await listed(asSam, sam);
    const before = await stored(t);
    for (const as of [asPat, asAlex]) expect(await refusal(takeBack(as, _id))).toBe("This report waits for a Parent. Decide about it in Proposals.");
    expect(await refusal(takeBack(t.withIdentity({ subject: "user_robin" }), _id))).toBe(NO_SUCH_RECORD);
    expect(await refusal(takeBack(asSam, _id, 2))).toMatch(/changed since/);
    expect(await stored(t)).toEqual(before);
    // The Parent was faster: the report is the Family's by now.
    await decide(asPat, proposalId, true);
    expect(await refusal(takeBack(asSam, _id))).toBe("A Parent has said yes to this report by now. Ask to delete it instead.");
    expect((await stored(t)).files).toHaveLength(1);
  });

  it("is gone once: a second tap finds nothing, and other files that wait stay", async () => {
    const t = newTest();
    const { sam, asPat, asSam } = await family(t);
    await asked(asSam, sam, pdf("First"));
    const second = await asked(asSam, sam, pdf("Second"));
    const documentId = (await asPat.query(api.health.proposedDocument, { proposalId: second }))!.documentId;
    await takeBack(asSam, documentId);
    expect(await refusal(takeBack(asSam, documentId))).toBe(NO_SUCH_RECORD);
    expect((await stored(t)).files).toHaveLength(1);
    expect(await toAnswer(asPat)).toHaveLength(1);
  });

  it("leaves room for another one", async () => {
    const t = newTest();
    const { sam, asSam } = await family(t);
    await asked(asSam, sam, pdfOf(MAX_FILE, "large"));
    expect(await refusal(add(asSam, sam, pdf("One more")))).toBe(TOO_MUCH_WAITS);
    await takeBack(asSam, (await listed(asSam, sam))[0]._id);
    expect((await add(asSam, sam, pdf("One more"))).status).toBe("proposed");
  });
});
