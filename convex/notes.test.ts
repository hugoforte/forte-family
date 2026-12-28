// Every public function of the Notes, called by every kind of caller about every kind of
// Note. A new function is added to CALLS, or the first test here fails. All Members and
// Notes are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS, type AccessLevel } from "./lib/accessRules";
import { MAX_NOTES, noteFinds, UNDO_FOR, type NoteFields } from "./lib/noteRules";
import { ADDED_BEFORE, addNote, bringNoteBack, changeNote, deleteNote, hasNotes, NO_AGENT, NO_NOTE_ASKED, NO_SUCH_NOTE, NOT_UNDONE, NOT_YOURS, NOT_YOURS_TO_SHOW, NOTE_CHANGED, readAskedNote, readNote, readNotes } from "./lib/notes";
import { EMPTIED_ARGS } from "./lib/proposals";
import { describeActivity } from "../src/lib/activity";
import { everybody, NOBODY, NOW, refusal, type As, type Family, type Person } from "./test.tasks";

const MINUTE = 60_000;

// Puts a Note there as it would be in the database, whatever the rules say of it.
const put = async ({ t, ids }: Pick<Family, "t" | "ids">, title: string, owner: Person, shownTo: string, over: object = {}): Promise<Id<"notes">> =>
  await t.run(async (ctx) => {
    const text = `Text-of-${title}`;
    const noteId = await ctx.db.insert("notes", { title, finds: noteFinds(text), ownerId: ids[owner], shownTo, key: `key-of-${title}`, changedAt: NOW - MINUTE, changedBy: ids[owner], version: 1, ...over });
    await ctx.db.insert("noteTexts", { noteId, text });
    return noteId;
  });

// Pat and Alex are Parents, Sam and Robin Children. One Note of each kind, by whose it is
// and whom it is shown to; one that Alex deleted and Pat can see no more; and one that
// Robin, who may only suggest, asked for.
const KINDS = {
  "pat-everyone": ["pat", "everyone"],
  "pat-parents": ["pat", "parents"],
  "pat-owner": ["pat", "owner"],
  "sam-everyone": ["sam", "everyone"],
  "sam-owner": ["sam", "owner"],
  "robin-owner": ["robin", "owner"],
  "robin-odd": ["robin", "a word that no version knows"],
} as const;
type Kind = keyof typeof KINDS;
const kinds = Object.keys(KINDS) as Kind[];
type Notes = Record<Kind | "deleted" | "never", string> & { asked: string };

async function family(level: AccessLevel = "act") {
  const f = await everybody();
  const notes = {} as Record<string, string>;
  for (const kind of kinds) {
    const [owner, shownTo] = KINDS[kind];
    notes[kind] = await put(f, `${kind}-word`, owner, shownTo);
  }
  notes.deleted = await put(f, "deleted-word", "alex", "everyone", { takenOffAt: NOW - MINUTE, takenOffBy: f.ids.alex });
  notes.never = f.ids.pat;
  await setAccess(f, { kind: "member", memberId: f.ids.robin }, "suggest");
  await f.as.robin.mutation(api.notes.add, { title: "asked-word", text: "asked-text-word", shownTo: "owner", key: "key-asked" });
  notes.asked = (await waiting(f))[0]._id;
  await setAccess(f, { kind: "member", memberId: f.ids.robin }, "act");
  await setAccess(f, { kind: "member", memberId: f.ids.sam }, level);
  return { ...f, notes: notes as Notes };
}
type World = Awaited<ReturnType<typeof family>>;

const setAccess = async (f: Pick<Family, "as">, subject: { kind: "member" | "agent"; memberId: Id<"members"> } | { kind: "familyAgent" }, level: AccessLevel) => await f.as.pat.mutation(api.access.set, { subject, area: "notes", level });
const waiting = async (f: Pick<Family, "as">) => (await f.as.pat.query(api.proposals.pending, {})).entries;
const decide = async (f: Family, approve = true) => await f.as.pat.mutation(api.proposals.decide, { proposalId: (await waiting(f))[0]._id, approve });
const add = async (f: Pick<Family, "as">, who: Person, title: string, over: Partial<NoteFields & { key: string }> = {}) => (await f.as[who].mutation(api.notes.add, { title, text: `Text of ${title}`, shownTo: "everyone", key: `key of ${title}`, ...over })).noteId as string;
const read = async (f: Pick<Family, "as">, noteId: string, who: Person = "pat") => await f.as[who].query(api.notes.note, { noteId });
const change = async (f: Pick<Family, "as">, who: Person, noteId: string, over: Partial<NoteFields & { version: number }>) => {
  const { version, title, text, shownTo } = await read(f, noteId, who);
  return await f.as[who].mutation(api.notes.change, { noteId, version, title, text, shownTo, ...over });
};
const remove = async (f: Pick<Family, "as">, who: Person, noteId: string) => await f.as[who].mutation(api.notes.remove, { noteId, version: (await read(f, noteId, who)).version });
const titles = async (f: Pick<Family, "as">, who: Person) => (await f.as[who].query(api.notes.list, {})).notes.map(({ title }) => title).sort();
const takenOff = async (f: Pick<Family, "as">, who: Person) => (await f.as[who].query(api.notes.list, {})).takenOff;
const lines = async (f: Pick<Family, "as">) => (await f.as.alex.query(api.activity.recent, {})).filter((e) => e.area === "notes" && e.action !== "access.changed").map((e) => describeActivity(e));
const rows = async (f: Pick<Family, "t">) => await f.t.run(async (ctx) => ({ notes: await ctx.db.query("notes").collect(), texts: await ctx.db.query("noteTexts").collect() }));
const everything = async (f: Pick<Family, "t">) => JSON.stringify([await rows(f), await f.t.run(async (ctx) => [await ctx.db.query("proposals").collect(), await ctx.db.query("activity").collect()])]);

// --- Every function, for every caller. ------------------------------------------

type Call = {
  // As the app calls it, and what it does for any caller, an Agent too.
  call: (as: As, noteId: string, w: World) => Promise<unknown>;
  core: (ctx: MutationCtx, caller: Caller, noteId: string, w: World) => Promise<unknown>;
  // The Notes that it is called about, when it is about one.
  isAboutOne?: true;
};
const SENT = { title: "sent-word", text: "sent-text-word", shownTo: "everyone" } as const;
const CALLS: Record<string, Call> = {
  isShown: { call: (as) => as.query(api.notes.isShown, {}), core: (ctx, caller) => hasNotes(ctx, caller) },
  list: { call: (as) => as.query(api.notes.list, {}), core: (ctx, caller) => readNotes(ctx, caller) },
  note: { call: (as, noteId) => as.query(api.notes.note, { noteId }), core: (ctx, caller, noteId) => readNote(ctx, caller, noteId), isAboutOne: true },
  add: { call: (as) => as.mutation(api.notes.add, { ...SENT, key: "key-sent" }), core: (ctx, caller) => addNote(ctx, caller, { ...SENT, key: "key-sent" }) },
  change: { call: (as, noteId) => as.mutation(api.notes.change, { ...SENT, noteId, version: 1 }), core: (ctx, caller, noteId) => changeNote(ctx, caller, { ...SENT, noteId, version: 1 }), isAboutOne: true },
  remove: { call: (as, noteId) => as.mutation(api.notes.remove, { noteId, version: 1 }), core: (ctx, caller, noteId) => deleteNote(ctx, caller, { noteId, version: 1 }), isAboutOne: true },
  bringBack: { call: (as, noteId) => as.mutation(api.notes.bringBack, { noteId }), core: (ctx, caller, noteId) => bringNoteBack(ctx, caller, noteId), isAboutOne: true },
  asked: { call: (as, _, { notes }) => as.query(api.notes.asked, { proposalId: notes.asked }), core: (ctx, caller, _, { notes }) => readAskedNote(ctx, caller, notes.asked) },
};

const answerOf = async (run: Promise<unknown>): Promise<unknown> => {
  try {
    return await run;
  } catch (err) {
    return `refused: ${await refusal(Promise.reject(err))}`;
  }
};
// "read", "applied" or "proposed", or the refusal.
const said = async (run: Promise<unknown>): Promise<string> => {
  const answer = await answerOf(run);
  return typeof answer === "string" ? answer : ((answer as { status?: string } | null)?.status ?? "read");
};

const modules = import.meta.glob<Record<string, unknown>>("./notes.ts", { eager: true });
type Registered = { isPublic?: boolean; isInternal?: boolean; exportArgs: () => string; exportReturns: () => string };
const functions = Object.entries(modules["./notes.ts"]).filter(([, f]) => (f as Registered).isPublic || (f as Registered).isInternal) as [string, Registered][];

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  // Whatever a test did: no log holds a word of a Note.
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/-word/i);
  vi.useRealTimers();
});

const NO = (why: string) => `refused: ${why}`;
const NO_ACCESS = NO("No Access to Notes");
const NO_CHANGES = NO("Access to Notes is See: no changes");
// Whose each kind of Note is to see, and to write in.
const SEES: Record<Person, readonly Kind[]> = {
  pat: ["pat-everyone", "pat-parents", "pat-owner", "sam-everyone", "sam-owner", "robin-owner"],
  alex: ["pat-everyone", "pat-parents", "sam-everyone", "sam-owner", "robin-owner"],
  sam: ["pat-everyone", "sam-everyone", "sam-owner"],
  robin: ["pat-everyone", "sam-everyone", "robin-owner", "robin-odd"],
};
const WRITES: Record<Person, readonly Kind[]> = { pat: SEES.pat, alex: SEES.alex, sam: ["sam-everyone", "sam-owner"], robin: ["robin-owner", "robin-odd"] };
const CHOOSES: Record<Person, readonly Kind[]> = { pat: ["pat-everyone", "pat-parents", "pat-owner", "sam-everyone", "sam-owner", "robin-owner"], alex: ["sam-everyone", "sam-owner", "robin-owner"], sam: WRITES.sam, robin: WRITES.robin };
const PEOPLE = ["pat", "alex", "sam", "robin"] as const;

describe("every function of the Notes", () => {
  it("is in the table above, and is public but for the two that forget", () => {
    expect(functions.filter(([, f]) => f.isPublic).map(([name]) => name).sort()).toEqual(Object.keys(CALLS).sort());
    expect(functions.filter(([, f]) => !f.isPublic).map(([name]) => name)).toEqual(["forget", "forgetOld"]);
  });

  // Convex puts the whole value in the log when a validator refuses it.
  it("gives Convex nothing of a Note to check, going in or out", () => {
    for (const [name, f] of functions) {
      expect([name, f.exportReturns()]).toEqual([name, "null"]);
      const args = JSON.parse(f.exportArgs()) as { type: string; value?: object };
      if (args.type !== "any") expect([name, Object.keys(args.value!).filter((arg) => !["noteId", "proposalId", "version", "takenOffAt"].includes(arg))]).toEqual([name, []]);
    }
  });

  it("does nothing for a removed Member, a stranger or someone signed out", async () => {
    const f = await family();
    const before = await everything(f);
    for (const [name, fn] of Object.entries(CALLS)) {
      for (const who of NOBODY) expect([name, who, await answerOf(fn.call(f.as[who], f.notes["pat-everyone"], f))]).toEqual([name, who, NO("Not signed in, or not a Member of this Family")]);
    }
    expect(await everything(f)).toBe(before);
  });

  // No tool for an Agent asks for a Note, and one that did would get nothing.
  it("does nothing for any Agent, whatever its Access", async () => {
    for (const level of ["none", ...ACCESS_LEVELS] as const) {
      const f = await family();
      const subjects = [{ kind: "agent", memberId: f.ids.pat }, { kind: "agent", memberId: f.ids.sam }, { kind: "familyAgent" }] as const;
      if (level !== "none") for (const subject of subjects) await setAccess(f, subject, level);
      const before = await everything(f);
      for (const subject of subjects) {
        for (const [name, fn] of Object.entries(CALLS)) {
          const run = f.t.run(async (ctx) => await fn.core(ctx, subject.kind === "familyAgent" ? { kind: "familyAgent" } : { kind: "agent", member: (await ctx.db.get("members", subject.memberId))! }, f.notes["pat-everyone"], f));
          expect([level, subject.kind, name, await answerOf(run)]).toEqual([level, subject.kind, name, NO(NO_AGENT)]);
        }
      }
      expect(await everything(f)).toBe(before);
    }
  });

  it("gives a Child what their Access is", async () => {
    const levels = {
      off: { isShown: false, note: NO_ACCESS, add: NO_ACCESS, change: NO_ACCESS, remove: NO_ACCESS },
      see: { isShown: true, note: "read", add: NO_CHANGES, change: NO_CHANGES, remove: NO_CHANGES },
      suggest: { isShown: true, note: "read", add: "proposed", change: "proposed", remove: "proposed" },
      act: { isShown: true, note: "read", add: "applied", change: "applied", remove: "applied" },
    } as const;
    for (const [level, expected] of Object.entries(levels)) {
      for (const [name, result] of Object.entries(expected)) {
        const f = await family(level as AccessLevel);
        const before = await everything(f);
        const run = CALLS[name].call(f.as.sam, f.notes["sam-everyone"], f);
        expect([level, name, name === "isShown" ? await run : await said(run)]).toEqual([level, name, result]);
        if (["off", "see"].includes(level) || ["isShown", "note"].includes(name)) expect(await everything(f)).toBe(before);
      }
    }
  });
});

describe("who gets which Note", () => {
  it("each Member by the list, with nothing of the others and of nobody's text", async () => {
    const f = await family();
    for (const who of PEOPLE) {
      const { notes, takenOff } = await f.as[who].query(api.notes.list, {});
      expect([who, notes.map(({ title }) => title).sort()]).toEqual([who, SEES[who].map((kind) => `${kind}-word`).sort()]);
      const rest = JSON.stringify(notes);
      for (const kind of kinds.filter((kind) => !SEES[who].includes(kind))) expect(rest).not.toContain(kind);
      expect(rest).not.toContain("Text-of");
      expect([who, takenOff.length]).toEqual([who, who === "alex" ? 1 : 0]);
    }
  });

  // The refusal of a Note that is hidden, deleted or of another table is one, to a letter,
  // and nothing is written.
  it("each Member by its ID, and each other one is as if it never was", async () => {
    const f = await family();
    const about = Object.entries(CALLS).filter(([, fn]) => fn.isAboutOne);
    expect(about.map(([name]) => name)).toEqual(["note", "change", "remove", "bringBack"]);
    for (const who of PEOPLE) {
      const hidden = [...kinds.filter((kind) => !SEES[who].includes(kind)), "deleted", "never"] as const;
      expect(hidden.length).toBeGreaterThan(2);
      const before = await everything(f);
      for (const [name, fn] of about) {
        if (name === "bringBack" && who === "alex") continue;
        const never = await answerOf(fn.call(f.as[who], "no such id", f));
        expect(never).toBe(NO(name === "bringBack" ? NOT_UNDONE : NO_SUCH_NOTE));
        for (const kind of hidden) expect([who, name, kind, await answerOf(fn.call(f.as[who], f.notes[kind], f))]).toEqual([who, name, kind, never]);
      }
      expect(await everything(f)).toBe(before);
    }
  });

  it("writes in it only as its Owner or a Parent, and nobody else asks a Parent about it", async () => {
    for (const who of PEOPLE) {
      for (const kind of SEES[who]) {
        const f = await family();
        const { shownTo } = await read(f, f.notes[kind], who);
        const may = WRITES[who].includes(kind);
        expect([who, kind, (await read(f, f.notes[kind], who)).change]).toEqual([who, kind, may ? "allow" : "refuse"]);
        expect([who, kind, await said(change(f, who, f.notes[kind], { text: "new-word" }))]).toEqual([who, kind, may ? "applied" : NO(NOT_YOURS)]);
        const mayShow = CHOOSES[who].includes(kind);
        expect([who, kind, (await read(f, f.notes[kind], who)).mayChooseWhoSees]).toEqual([who, kind, mayShow]);
        const other = shownTo === "everyone" ? "owner" : "everyone";
        expect([who, kind, await said(change(f, who, f.notes[kind], { shownTo: other }))]).toEqual([who, kind, mayShow ? "applied" : may ? NO(NOT_YOURS_TO_SHOW) : NO(NOT_YOURS)]);
        if (!mayShow) expect(await said(remove(f, who, f.notes[kind]))).toBe(may ? "applied" : NO(NOT_YOURS));
        expect(await waiting(f)).toHaveLength(1);
      }
    }
  });

  // Whoever may see the Note sees who has written in it last: to them that is no secret.
  it("says whose it is, whom it is shown to and who changed it last", async () => {
    const f = await family();
    await change(f, "alex", f.notes["sam-owner"], { title: "Books-word" });
    const names = { pat: { _id: f.ids.pat, name: "Pat", role: "parent" }, alex: { _id: f.ids.alex, name: "Alex", role: "parent" }, sam: { _id: f.ids.sam, name: "Sam", role: "child" } };
    expect(await read(f, f.notes["sam-owner"], "sam")).toEqual({ _id: f.notes["sam-owner"], version: 2, title: "Books-word", text: "Text-of-sam-owner-word", shownTo: "owner", owner: names.sam, changedAt: expect.closeTo(NOW, -3), changedBy: names.alex, change: "allow", mayChooseWhoSees: true });
    expect(await read(f, f.notes["pat-everyone"], "sam")).toMatchObject({ shownTo: "everyone", owner: names.pat, changedBy: names.pat, change: "refuse", mayChooseWhoSees: false });
    // To its Owner a word that this version does not know is what it does.
    expect((await read(f, f.notes["robin-odd"], "robin")).shownTo).toBe("owner");
  });
});

// Two Families that are alike, but that in one of them there are Notes which the caller may
// not see. Whatever the caller does, every answer is the same.
describe("what a hidden Note gives away", () => {
  const HIDDEN: Record<"sam" | "robin" | "alex", readonly (Kind | "deleted")[]> = {
    sam: ["pat-parents", "pat-owner", "robin-owner", "robin-odd", "deleted"],
    robin: ["pat-parents", "pat-owner", "sam-owner", "deleted"],
    alex: ["pat-owner", "robin-odd"],
  };
  const without = async (f: World, gone: readonly (Kind | "deleted")[]) => {
    await f.t.run(async (ctx) => {
      for (const kind of gone) {
        const id = ctx.db.normalizeId("notes", f.notes[kind])!;
        const text = await ctx.db.query("noteTexts").withIndex("by_note", (q) => q.eq("noteId", id)).unique();
        await ctx.db.delete("noteTexts", text!._id);
        await ctx.db.delete("notes", id);
      }
    });
    return f;
  };

  it.each(
    (["sam", "robin", "alex"] as const).flatMap((who) => (who === "alex" ? (["act"] as const) : ACCESS_LEVELS).map((level) => [who, level] as const)),
  )("is nothing to %s at %s, by any function and by all that they see after it", async (who, level) => {
    const answers = async (isThere: boolean) => {
      const f = await family();
      if (who !== "alex") await setAccess(f, { kind: "member", memberId: f.ids[who] }, level);
      if (!isThere) await without(f, HIDDEN[who]);
      const found: unknown[] = [];
      const see = async () => {
        for (const name of ["isShown", "list"]) found.push([name, await answerOf(CALLS[name].call(f.as[who], "", f))]);
        found.push(await answerOf(f.as[who].query(api.proposals.mine, {})));
        if (who === "alex") found.push(await answerOf(f.as[who].query(api.activity.recent, {})), await answerOf(f.as[who].query(api.proposals.pending, {})));
        else found.push(await answerOf(f.as[who].query(api.activity.recent, {})));
      };
      await see();
      for (const [name, fn] of Object.entries(CALLS)) {
        for (const kind of [...HIDDEN[who], "never"] as const) {
          // What Robin asked for is theirs to read, and a Parent's.
          found.push([name, kind, await answerOf(fn.call(f.as[who], f.notes[kind], f))]);
          await see();
        }
      }
      // The key of somebody else's press is no way to it either.
      for (const kind of HIDDEN[who]) found.push(await answerOf(f.as[who].mutation(api.notes.add, { ...SENT, key: `key-of-${kind}-word` })));
      await see();
      return JSON.stringify(found);
    };
    const [there, not] = [await answers(true), await answers(false)];
    expect(there).toBe(not);
    for (const kind of HIDDEN[who]) expect(there).not.toMatch(new RegExp(`(Text-of-|"title":")${kind}`));
  });

  it("nor what others do with it meanwhile", async () => {
    const f = await family();
    const seen = async () => JSON.stringify([await f.as.sam.query(api.notes.list, {}), await f.as.sam.query(api.notes.isShown, {}), await f.as.sam.query(api.proposals.mine, {})]);
    const before = await seen();
    const noteId = await add(f, "pat", "hidden-word", { shownTo: "parents" });
    await change(f, "alex", noteId, { text: "other-word" });
    await remove(f, "alex", noteId);
    await f.as.alex.mutation(api.notes.bringBack, { noteId });
    await change(f, "robin", f.notes["robin-owner"], { text: "other-word" });
    await remove(f, "robin", f.notes["robin-owner"]);
    expect(await seen()).toBe(before);
  });
});

// --- What the Family does. -------------------------------------------------------

describe("a Note", () => {
  it("is kept as it was typed, is there for everyone at once, and has no line in the Activity", async () => {
    const f = await everybody();
    const noteId = await add(f, "sam", "  Shoe   sizes ", { text: "\nTheo:\n- 5, wide\n\n" });
    expect(await read(f, noteId, "robin")).toMatchObject({ title: "Shoe sizes", text: "Theo:\n- 5, wide", shownTo: "everyone", version: 1, owner: { name: "Sam" }, changedBy: { name: "Sam" } });
    expect((await f.as.robin.query(api.notes.list, {})).notes).toEqual([{ _id: noteId, title: "Shoe sizes", finds: "theo wide", shownTo: "everyone", owner: { _id: f.ids.sam, name: "Sam", role: "child" } }]);
    await change(f, "sam", noteId, { text: "Theo: 6" });
    await change(f, "pat", noteId, { title: "Shoes" });
    expect(await read(f, noteId, "sam")).toMatchObject({ title: "Shoes", text: "Theo: 6", version: 3, changedBy: { name: "Pat" } });
    expect((await f.as.robin.query(api.notes.list, {})).notes[0].finds).toBe("theo");
    expect(await lines(f)).toEqual([]);
  });

  it("is made once, however often the same press arrives", async () => {
    const f = await everybody();
    const noteId = await add(f, "sam", "Sizes");
    expect(await add(f, "sam", "Sizes")).toBe(noteId);
    expect(await titles(f, "sam")).toEqual(["Sizes"]);
    // "Added" would be untrue once it says something else, and would lose what was typed.
    expect(await refusal(add(f, "sam", "Sizes", { text: "Sam 36" }))).toBe(ADDED_BEFORE);
    expect(await refusal(add(f, "sam", "Sizes", { shownTo: "owner" }))).toBe(ADDED_BEFORE);
    await change(f, "pat", noteId, { title: "Shoes" });
    expect(await refusal(add(f, "sam", "Sizes"))).toBe(ADDED_BEFORE);
    expect(await titles(f, "sam")).toEqual(["Shoes"]);
    await change(f, "pat", noteId, { title: "Sizes" });
    await remove(f, "sam", noteId);
    expect(await refusal(add(f, "sam", "Sizes"))).toBe(ADDED_BEFORE);
    expect(await titles(f, "sam")).toEqual([]);
    // Somebody else's press with the same key is another one.
    expect(await add(f, "robin", "Sizes")).not.toBe(noteId);
  });

  it("is not written over by a form that is older than it is", async () => {
    const f = await everybody();
    const noteId = await add(f, "sam", "Sizes", { shownTo: "owner" });
    await change(f, "pat", noteId, { text: "5" });
    const late = { noteId, version: 1, title: "Sizes", text: "6", shownTo: "everyone" } as const;
    expect(await refusal(f.as.sam.mutation(api.notes.change, late))).toBe(NOTE_CHANGED);
    expect(await refusal(f.as.sam.mutation(api.notes.remove, { noteId, version: 1 }))).toBe(NOTE_CHANGED);
    // Also when all that the form changes is who sees it.
    expect(await refusal(f.as.sam.mutation(api.notes.change, { ...late, text: "Text of Sizes" }))).toBe(NOTE_CHANGED);
    expect(await read(f, noteId, "sam")).toMatchObject({ text: "5", shownTo: "owner", version: 2 });
  });

  it("is changed once when the same change arrives twice", async () => {
    const f = await everybody();
    const noteId = await add(f, "sam", "Sizes");
    const sent = { noteId, version: 1, title: "Sizes", text: "6", shownTo: "owner" } as const;
    for (let i = 0; i < 2; i++) expect(await f.as.sam.mutation(api.notes.change, sent)).toEqual({ status: "applied" });
    expect((await read(f, noteId)).version).toBe(2);
    // Whoever may not change it does not hear that they did.
    const { title, text, shownTo } = sent;
    const pats = await add(f, "pat", title, { text });
    expect(await refusal(f.as.sam.mutation(api.notes.change, { noteId: pats, version: 1, title, text, shownTo: "everyone" }))).toBe(NOT_YOURS);
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "see");
    expect(await refusal(f.as.sam.mutation(api.notes.change, { noteId, version: 2, title, text, shownTo }))).toBe("Access to Notes is See: no changes");
  });

  it("stays the Owner's when a Parent changes it, who chooses for a Child who sees it", async () => {
    const f = await everybody();
    const [sams, pats] = [await add(f, "sam", "Books", { shownTo: "owner" }), await add(f, "pat", "Filter", { shownTo: "parents" })];
    await change(f, "alex", sams, { shownTo: "everyone" });
    expect(await titles(f, "robin")).toEqual(["Books"]);
    await change(f, "sam", sams, { shownTo: "owner" });
    expect(await titles(f, "robin")).toEqual([]);
    expect(await refusal(change(f, "alex", pats, { shownTo: "everyone" }))).toBe(NOT_YOURS_TO_SHOW);
    expect(await said(change(f, "alex", pats, { title: "Water filter" }))).toBe("applied");
    expect((await read(f, pats)).owner?.name).toBe("Pat");
  });

  it("is one of at most a hundred of each Owner, whatever the others have", async () => {
    const f = await everybody();
    for (let i = 0; i < MAX_NOTES; i++) await put(f, `n${i}`, "sam", "owner");
    expect(await refusal(add(f, "sam", "One more"))).toBe("Whoever wrote this Note has 100 already, which is the most. Delete one first");
    await add(f, "robin", "Mine");
    // One that is deleted makes room, and comes back all the same.
    const first = (await rows(f)).notes[0]._id;
    await remove(f, "sam", first);
    await add(f, "sam", "One more");
    await f.as.sam.mutation(api.notes.bringBack, { noteId: first });
    expect((await titles(f, "sam")).length).toBe(MAX_NOTES + 2);
  });

  it("never comes back in a refusal, whatever is wrong with what was sent", async () => {
    const f = await everybody();
    const noteId = await add(f, "pat", "Sizes");
    const wrong = [[], { title: ["pie-word"] }, { title: "pie-word".repeat(20) }, { title: "a", text: { of: "pie-word" } }, { title: "a", text: "pie-word".repeat(2_000) }, { title: "a", shownTo: "pie-word" }, { title: "a", shownTo: "owner", key: ["pie-word"] }];
    for (const args of wrong) {
      expect(await refusal(f.as.pat.mutation(api.notes.add, args as never))).not.toMatch(/pie|no refusal/i);
      expect(await refusal(f.as.pat.mutation(api.notes.change, { noteId, version: "pie-word", ...args } as never))).not.toMatch(/pie|no refusal/i);
    }
    expect(await titles(f, "pat")).toEqual(["Sizes"]);
  });
});

describe("a Note that is deleted", () => {
  const after = async (f: Family, ms: number) => {
    vi.advanceTimersByTime(ms);
    await f.t.finishInProgressScheduledFunctions();
  };

  it("is off every list at once, and is back as it was within ten minutes for whoever deleted it", async () => {
    const f = await everybody();
    const noteId = await add(f, "sam", "Sizes");
    await remove(f, "pat", noteId);
    for (const who of PEOPLE) expect([who, await titles(f, who)]).toEqual([who, []]);
    for (const who of PEOPLE) expect(await refusal(read(f, noteId, who))).toBe(NO_SUCH_NOTE);
    // The page of whoever deleted it says so, also after a reload.
    expect(await takenOff(f, "pat")).toEqual([{ _id: noteId, title: "Sizes" }]);
    expect([await takenOff(f, "alex"), await takenOff(f, "sam")]).toEqual([[], []]);
    await after(f, 9 * MINUTE);
    for (const who of ["alex", "sam"] as const) expect(await refusal(f.as[who].mutation(api.notes.bringBack, { noteId }))).toBe(NOT_UNDONE);
    expect(await f.as.pat.mutation(api.notes.bringBack, { noteId })).toBeNull();
    // Of the same version: a form that somebody has open is as good as before.
    expect(await read(f, noteId, "robin")).toMatchObject({ title: "Sizes", text: "Text of Sizes", version: 1, owner: { name: "Sam" } });
    await after(f, 20 * MINUTE);
    expect(await titles(f, "robin")).toEqual(["Sizes"]);
    expect(await lines(f)).toEqual(["Pat brought back a Note of Sam", "Pat deleted a Note of Sam"]);
  });

  it("is gone after ten minutes, with its text", async () => {
    const f = await everybody();
    const noteId = await add(f, "sam", "Sizes");
    await remove(f, "sam", noteId);
    await after(f, 11 * MINUTE);
    expect(await rows(f)).toEqual({ notes: [], texts: [] });
    expect(await takenOff(f, "sam")).toEqual([]);
    expect(await refusal(f.as.sam.mutation(api.notes.bringBack, { noteId }))).toBe(NOT_UNDONE);
    expect(await lines(f)).toEqual([]);
  });

  it("cannot come back too late when its timer got lost, and is gone within the hour then", async () => {
    const f = await everybody();
    // As it is in a Backup, which holds no timers.
    const [old, young] = [await put(f, "old-word", "sam", "owner", { takenOffAt: NOW - UNDO_FOR, takenOffBy: f.ids.sam }), await put(f, "young-word", "sam", "owner", { takenOffAt: NOW - MINUTE, takenOffBy: f.ids.sam })];
    await add(f, "pat", "Sizes");
    expect((await takenOff(f, "sam")).map(({ _id }) => _id)).toEqual([young]);
    expect(await refusal(f.as.sam.mutation(api.notes.bringBack, { noteId: old }))).toBe(NOT_UNDONE);
    await f.t.mutation(internal.notes.forgetOld, {});
    expect((await rows(f)).notes.map(({ title }) => title)).toEqual(["young-word", "Sizes"]);
    expect((await rows(f)).texts).toHaveLength(2);
    // The young one has its ten minutes, and goes with the next look.
    vi.advanceTimersByTime(60 * MINUTE);
    await f.t.mutation(internal.notes.forgetOld, {});
    expect((await rows(f)).notes.map(({ title }) => title)).toEqual(["Sizes"]);
  });

  it("is gone then however many there are", async () => {
    const f = await everybody();
    for (let i = 0; i < 250; i++) await put(f, `old${i}`, "sam", "owner", { takenOffAt: NOW - 60 * MINUTE, takenOffBy: f.ids.sam });
    await f.t.mutation(internal.notes.forgetOld, {});
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await rows(f)).toEqual({ notes: [], texts: [] });
  });

  it("can be brought back also as the first of many", async () => {
    const f = await everybody();
    const first = await put(f, "first", "pat", "everyone", { takenOffAt: NOW - 9 * MINUTE, takenOffBy: f.ids.pat });
    for (let i = 0; i < 120; i++) await put(f, `then${i}`, "sam", "everyone", { takenOffAt: NOW - MINUTE, takenOffBy: f.ids.pat });
    expect(await takenOff(f, "pat")).toHaveLength(121);
    expect((await takenOff(f, "pat")).at(-1)).toEqual({ _id: first, title: "first" });
  });

  it("keeps its ten minutes when it was brought back and deleted once more", async () => {
    const f = await everybody();
    const noteId = await add(f, "sam", "Sizes");
    await remove(f, "sam", noteId);
    await after(f, 6 * MINUTE);
    await f.as.sam.mutation(api.notes.bringBack, { noteId });
    await remove(f, "sam", noteId);
    // The timer of the first time.
    await after(f, 5 * MINUTE);
    await f.as.sam.mutation(api.notes.bringBack, { noteId });
    expect(await titles(f, "robin")).toEqual(["Sizes"]);
  });

  // The list lies open on a phone.
  it("is named there only when everyone saw it", async () => {
    const f = await everybody();
    for (const [title, shownTo] of [["All", "everyone"], ["Few", "parents"], ["Mine", "owner"]] as const) await remove(f, "pat", await add(f, "pat", title, { shownTo }));
    expect((await takenOff(f, "pat")).map(({ title }) => title).sort()).toEqual(["All", undefined, undefined]);
  });

  it("does not come back for one whose Access is too low by then", async () => {
    const f = await everybody();
    const noteId = await add(f, "sam", "Sizes");
    await remove(f, "sam", noteId);
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "see");
    expect(await refusal(f.as.sam.mutation(api.notes.bringBack, { noteId }))).toBe("Access to Notes is See: no changes");
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
    expect(await f.as.sam.mutation(api.notes.bringBack, { noteId })).toBeNull();
  });
});

describe("what a Child at Suggest asks for", () => {
  const asking = async () => {
    const f = await everybody();
    const noteId = await add(f, "sam", "Sizes-word", { shownTo: "owner" });
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
    return { ...f, noteId };
  };
  const NEW = { title: "Books-word", text: "The lighthouse-word", shownTo: "owner", key: "k" } as const;

  it("waits without a word of it in the summary or the Activity, and is read by the Parents and by them", async () => {
    const f = await asking();
    expect(await f.as.sam.mutation(api.notes.add, NEW)).toEqual({ status: "proposed" });
    const [{ _id: proposalId, summary }] = await waiting(f);
    expect(summary).toBe("Add a Note");
    const { key: _, ...fields } = NEW;
    for (const who of ["pat", "alex", "sam"] as const) expect(await f.as[who].query(api.notes.asked, { proposalId })).toEqual(fields);
    for (const id of [proposalId, "no such id", f.noteId]) expect(await refusal(f.as.robin.query(api.notes.asked, { proposalId: id }))).toBe(NO_NOTE_ASKED);
    expect(JSON.stringify([await waiting(f), await f.as.sam.query(api.proposals.mine, {}), await f.as.pat.query(api.activity.recent, {})])).not.toMatch(/-word/);
    await decide(f);
    expect((await titles(f, "alex")).sort()).toEqual(["Books-word", "Sizes-word"]);
    expect(await read(f, (await f.as.sam.query(api.notes.list, {})).notes.find(({ title }) => title === "Books-word")!._id, "sam")).toMatchObject({ ...fields, owner: { name: "Sam" } });
    expect(await lines(f)).toEqual(["Pat approved what Sam proposed in Notes: Add a Note", "Sam proposed in Notes: Add a Note"]);
  });

  it.each([true, false])("leaves no word behind once a Parent said yes or no (%s)", async (approve) => {
    const f = await asking();
    await f.as.sam.mutation(api.notes.add, NEW);
    await f.as.sam.mutation(api.notes.change, { ...NEW, noteId: f.noteId, version: 1 });
    await decide(f, approve);
    await decide(f, approve);
    const decided = await f.t.run(async (ctx) => await ctx.db.query("proposals").collect());
    expect(decided.map(({ args }) => args)).toEqual([EMPTIED_ARGS, EMPTIED_ARGS]);
    // It says that it was decided, also on a page that was open meanwhile.
    for (const as of [f.as.sam, f.as.pat]) for (const { _id } of decided) expect(await refusal(as.query(api.notes.asked, { proposalId: _id }))).toBe(NO_NOTE_ASKED);
    expect(await titles(f, "sam")).toEqual(approve ? ["Books-word", "Books-word"] : ["Sizes-word"]);
  });

  it("is asked for once, however often the same press arrives", async () => {
    const f = await asking();
    for (let i = 0; i < 2; i++) {
      await f.as.sam.mutation(api.notes.add, NEW);
      await f.as.sam.mutation(api.notes.change, { ...NEW, noteId: f.noteId, version: 1 });
      expect(await f.as.sam.mutation(api.notes.remove, { noteId: f.noteId, version: 1 })).toEqual({ status: "proposed" });
    }
    expect((await waiting(f)).map(({ summary }) => summary).sort()).toEqual(["Add a Note", "Change a Note", "Delete a Note"]);
    // The yes came between two of them.
    for (let i = 0; i < 3; i++) if ((await waiting(f))[0]) await answerOf(decide(f, (await waiting(f))[0].summary === "Add a Note"));
    expect(await f.as.sam.mutation(api.notes.add, NEW)).toMatchObject({ status: "applied" });
    expect(await waiting(f)).toEqual([]);
  });

  it("waits on rather than lose other words that came with the same key", async () => {
    const f = await asking();
    await f.as.sam.mutation(api.notes.add, NEW);
    await f.as.sam.mutation(api.notes.add, { ...NEW, text: "longer" });
    await decide(f);
    expect(await refusal(decide(f))).toBe(ADDED_BEFORE);
    expect(await waiting(f)).toHaveLength(1);
  });

  it("tells the Parent who approves whose Notes are too many", async () => {
    const f = await asking();
    await f.as.sam.mutation(api.notes.add, NEW);
    for (let i = 1; i < MAX_NOTES; i++) await put(f, `n${i}`, "sam", "owner");
    expect(await refusal(decide(f))).toBe("Whoever wrote this Note has 100 already, which is the most. Delete one first");
    expect(await waiting(f)).toHaveLength(1);
  });

  it("shows a Parent the Note that would go, and is Undone by the Child who asked", async () => {
    const f = await asking();
    await f.as.sam.mutation(api.notes.remove, { noteId: f.noteId, version: 1 });
    const [{ _id: proposalId, summary }] = await waiting(f);
    expect(summary).toBe("Delete a Note");
    expect(await f.as.pat.query(api.notes.asked, { proposalId })).toEqual({ title: "Sizes-word", text: "Text of Sizes-word", shownTo: "owner" });
    await decide(f);
    expect(await titles(f, "sam")).toEqual([]);
    expect(await f.as.sam.mutation(api.notes.bringBack, { noteId: f.noteId })).toBeNull();
    expect(await titles(f, "pat")).toEqual(["Sizes-word"]);
  });

  it("waits on when the Note changed since, or is gone", async () => {
    const f = await asking();
    await f.as.sam.mutation(api.notes.change, { ...NEW, noteId: f.noteId, version: 1 });
    await change(f, "pat", f.noteId, { text: "other" });
    expect(await refusal(decide(f))).toBe(NOTE_CHANGED);
    await remove(f, "pat", f.noteId);
    expect(await refusal(decide(f))).toBe(NO_SUCH_NOTE);
    await decide(f, false);
    expect(await waiting(f)).toEqual([]);
  });
});

describe("a Member who leaves", () => {
  it("leaves what others saw to the Parent who removes them, and the rest goes", async () => {
    const f = await everybody();
    for (const who of ["sam", "alex"] as const) for (const shownTo of ["everyone", "parents", "owner"] as const) await add(f, who, `${who} ${shownTo}`, { shownTo });
    await put(f, "sam odd", "sam", "a word that no version knows");
    // One that they deleted a moment ago, and one of theirs that a Parent did.
    await remove(f, "sam", await add(f, "sam", "sam gone", { shownTo: "owner" }));
    const back = await add(f, "sam", "sam back");
    await remove(f, "pat", back);
    for (const memberId of [f.ids.sam, f.ids.alex]) await f.as.pat.mutation(api.members.remove, { memberId });
    expect(await titles(f, "pat")).toEqual(["alex everyone", "alex parents", "sam everyone", "sam parents"]);
    expect(await titles(f, "robin")).toEqual(["alex everyone", "sam everyone"]);
    await f.as.pat.mutation(api.notes.bringBack, { noteId: back });
    const { notes, texts } = await rows(f);
    expect(notes.map(({ title, ownerId }) => [title, ownerId === f.ids.pat]).sort()).toEqual([["alex everyone", true], ["alex parents", true], ["sam back", true], ["sam everyone", true], ["sam parents", true]]);
    expect(texts).toHaveLength(5);
    const { owner, changedBy } = await read(f, back, "robin");
    expect([owner?.name, changedBy]).toEqual(["Pat", undefined]);
  });

  it("leaves nothing that they kept for themselves, however much came to them from others who left", async () => {
    const f = await everybody();
    await add(f, "alex", "kept-word", { shownTo: "owner" });
    // The limit is on what a Member writes, and not on what they are left with.
    await f.t.run(async (ctx) => {
      for (let i = 0; i < 1_005; i++) {
        const noteId = await ctx.db.insert("notes", { title: `n${i}`, finds: "", ownerId: f.ids.alex, shownTo: "everyone", key: `k${i}`, changedAt: NOW, changedBy: f.ids.alex, version: 1 });
        await ctx.db.insert("noteTexts", { noteId, text: "" });
      }
    });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.alex });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    const { notes, texts } = await rows(f);
    expect(JSON.stringify([notes, texts])).not.toMatch(/kept-word/);
    expect([notes.length, texts.length, notes.every(({ ownerId }) => ownerId === f.ids.pat)]).toEqual([1_005, 1_005, true]);
  });

  it("takes what they asked for along, without a word left", async () => {
    const f = await everybody();
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
    await f.as.sam.mutation(api.notes.add, { ...SENT, key: "k" });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    expect(await everything(f)).not.toMatch(/sent-/);
  });
});

it("forgets nothing that is not deleted", async () => {
  const f = await everybody();
  const noteId = (await add(f, "sam", "Sizes")) as Id<"notes">;
  await f.t.mutation(internal.notes.forget, { noteId, takenOffAt: NOW });
  expect(await titles(f, "sam")).toEqual(["Sizes"]);
});
