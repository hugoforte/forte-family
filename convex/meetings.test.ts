// Every public function of the Family Meeting, called by every kind of caller, with a look
// at the whole answer. A new function is added to CALLS, or the first test here fails. All
// Members and Agenda Items are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS, PROPOSAL_ANSWERED, type AccessLevel } from "./lib/accessRules";
import { daysAhead, MAX_OPEN_OF_ONE, MAX_TALKED, SAY_TAKEN_OFF_MS, type AgendaFields, type AgendaMove } from "./lib/meetingRules";
import {
  addAgendaItem,
  AGENDA_ITEM_CHANGED,
  ASK_A_PARENT,
  changeAgendaItem,
  clearAgents,
  clearDay,
  DAY_CHANGED,
  hasMeetings,
  leaveOut,
  moveAgendaItem,
  NO_AGENT,
  NO_SUCH_AGENDA_ITEM,
  NOT_NOW,
  NOT_THEIRS,
  NOT_YOURS,
  ONLY_A_PARENT_DECIDES,
  ONLY_A_PARENT_SETS,
  readAgenda,
  readAsked,
  readTalked,
  sawTakenOff,
  setDay,
  takeBackAsk,
  takeOffAgendaItem,
} from "./lib/meetings";
import { describeActivity } from "../src/lib/activity";
import { everybody, NOBODY, NOW, refusal, type As, type Family, type Person } from "./test.tasks";

type Row = Omit<Doc<"agendaItems">, "_id" | "_creationTime">;
const DAY = { weekday: 0, minutes: 17 * 60, timeZone: "America/Chicago" };
const AHEAD = daysAhead(DAY, NOW);
const NOT_ASKED = "This Proposal is not about the agenda, or was decided already";

const put = async ({ t }: Pick<Family, "t">, key: string, row: Partial<Row> = {}) =>
  await t.run(async (ctx) => await ctx.db.insert("agendaItems", { key, text: `${key}-word`, shownTo: "everyone", status: "open", version: 1, ...row }));
const setAccess = async (f: Family, subject: { kind: "member" | "agent"; memberId: Id<"members"> } | { kind: "familyAgent" }, level: AccessLevel) => await f.as.pat.mutation(api.access.set, { subject, area: "meetings", level });
const levelOf = async (f: Family, who: "sam" | "robin", level: AccessLevel) => await setAccess(f, { kind: "member", memberId: f.ids[who] }, level);

// Sam and Pat each brought one for everyone and one for the Parents first, a Parent took
// one of Sam's out and deleted another, one of Sam's was talked about, and Robin asked for
// one while they could only suggest.
async function family() {
  const f = await everybody();
  const [sam, pat] = [{ addedBy: f.ids.sam }, { addedBy: f.ids.pat }];
  await put(f, "z-sam-all", sam);
  await put(f, "b-sam-first", { ...sam, shownTo: "parents" });
  await put(f, "c-sam-apart", { ...sam, shownTo: "parents", status: "apart", version: 2 });
  await put(f, "d-sam-talked", { ...sam, status: "talked", talkedAt: NOW - 1000, version: 2 });
  await put(f, "e-pat-all", pat);
  await put(f, "f-pat-first", { ...pat, shownTo: "parents" });
  await levelOf(f, "robin", "suggest");
  await add(f, "robin", "robin-ask-word", "parents");
  await levelOf(f, "robin", "act");
  await f.as.pat.mutation(api.meetings.setDay, { ...DAY, version: 0 });
  await f.t.run(async (ctx) => await ctx.db.insert("agendaTakenOff", { memberId: f.ids.sam, at: NOW - 1000 }));
  const proposalId = (await waiting(f))[0]._id as string;
  return { ...f, proposalId };
}

const add = async (f: Family, who: Person, text: string, shownTo: AgendaFields["shownTo"] = "everyone") => await f.as[who].mutation(api.meetings.add, { text, shownTo });
const agenda = async (f: Family, who: Person) => await f.as[who].query(api.meetings.agenda, {});
const talked = async (f: Family, who: Person) => await f.as[who].query(api.meetings.talked, {});
const move = async (f: Family, who: Person, key: string, deed: AgendaMove, version = 1) => await f.as[who].mutation(api.meetings.move, { key, version, deed });
const waiting = async (f: Family) => (await f.as.pat.query(api.proposals.pending, {})).entries;
const decide = async (f: Family, approve = true) => await f.as.pat.mutation(api.proposals.decide, { proposalId: (await waiting(f))[0]._id, approve });
const rows = async ({ t }: Pick<Family, "t">) => await t.run(async (ctx) => (await ctx.db.query("agendaItems").collect()).map(({ _id, _creationTime, ...row }) => row));
const rowOf = async (f: Pick<Family, "t">, key: string) => (await rows(f)).find((row) => row.key === key);
const activity = async (f: Family) => (await f.as.alex.query(api.activity.recent, {})).filter((e) => e.area === "meetings").map((e) => describeActivity(e));
const everything = async ({ t }: Pick<Family, "t">) =>
  JSON.stringify(await t.run(async (ctx) => [await ctx.db.query("agendaItems").collect(), await ctx.db.query("agendaTakenOff").collect(), await ctx.db.query("meetingSettings").collect(), await ctx.db.query("proposals").collect(), await ctx.db.query("activity").collect()]));

// --- Every function, for every caller. ------------------------------------------------

type Call = {
  // As the app calls it, and what it does for any caller, an Agent too.
  call: (as: As, proposalId: string) => Promise<unknown>;
  core: (ctx: MutationCtx, caller: Caller, proposalId: string) => Promise<unknown>;
  // What a Parent gets, Sam, Robin, and Sam at Suggest and at See.
  parent: string;
  child: string;
  sibling: string;
  suggest: string;
  see: string;
  off?: string;
};
const NO_CHANGES = "refused: Access to Meetings is See: no changes";
const no = (text: string) => `refused: ${text}`;
const READ = { parent: "read", child: "read", sibling: "read", suggest: "read", see: "read" };
const ADD = { parent: "applied", child: "applied", sibling: "applied", suggest: "proposed", see: NO_CHANGES };
const OWN = { parent: no(NOT_YOURS), child: "applied", suggest: "proposed", see: NO_CHANGES };
const PARENTS = { parent: "applied", child: no(NOT_NOW), suggest: no(ASK_A_PARENT), see: NO_CHANGES };
const DAYS = { parent: "applied", child: no(ONLY_A_PARENT_SETS), sibling: no(ONLY_A_PARENT_SETS), suggest: no(ONLY_A_PARENT_SETS), see: no(ONLY_A_PARENT_SETS) };
const HIDDEN = { sibling: no(NO_SUCH_AGENDA_ITEM) };

const moving = (key: string, deed: AgendaMove, version = 1): Pick<Call, "call" | "core"> => ({
  call: (as) => as.mutation(api.meetings.move, { key, version, deed }),
  core: (ctx, caller) => moveAgendaItem(ctx, caller, { key, version, deed }),
});
const changing = (key: string): Pick<Call, "call" | "core"> => {
  const args = { key, version: 1, text: "new-word", shownTo: "everyone" as const };
  return { call: (as) => as.mutation(api.meetings.change, args), core: (ctx, caller) => changeAgendaItem(ctx, caller, args) };
};
const adding = (shownTo: AgendaFields["shownTo"]): Pick<Call, "call" | "core"> => {
  const args = { text: "new-word", shownTo };
  return { call: (as) => as.mutation(api.meetings.add, args), core: (ctx, caller) => addAgendaItem(ctx, caller, args) };
};
const takingOff = (key: string, version = 1): Pick<Call, "call" | "core"> => ({
  call: (as) => as.mutation(api.meetings.takeOff, { key, version }),
  core: (ctx, caller) => takeOffAgendaItem(ctx, caller, { key, version }),
});

const CALLS: Record<string, Call> = {
  "isShown": { call: (as) => as.query(api.meetings.isShown, {}), core: (ctx, caller) => hasMeetings(ctx, caller), ...READ, off: "read" },
  "agenda": { call: (as) => as.query(api.meetings.agenda, {}), core: (ctx, caller) => readAgenda(ctx, caller), ...READ },
  "talked": { call: (as) => as.query(api.meetings.talked, {}), core: (ctx, caller) => readTalked(ctx, caller), ...READ },
  "add, for everyone": { ...adding("everyone"), ...ADD },
  "add, for the Parents": { ...adding("parents"), ...ADD },
  "change, Sam's for everyone": { ...changing("z-sam-all"), ...OWN, sibling: no(NOT_YOURS) },
  "change, Sam's for the Parents": { ...changing("b-sam-first"), ...OWN, ...HIDDEN },
  "change, Pat's for the Parents": { ...changing("f-pat-first"), parent: "applied", child: no(NO_SUCH_AGENDA_ITEM), ...HIDDEN, suggest: no(NO_SUCH_AGENDA_ITEM), see: NO_CHANGES },
  "takeOff, Sam's for everyone": { ...takingOff("z-sam-all"), ...OWN, sibling: no(NOT_YOURS) },
  "takeOff, Sam's for the Parents": { ...takingOff("b-sam-first"), ...OWN, ...HIDDEN },
  "takeOff, Sam's that was taken out": { ...takingOff("c-sam-apart", 2), ...OWN, ...HIDDEN },
  "move, talked": { ...moving("z-sam-all", "talked"), parent: "applied", child: "applied", sibling: no(NOT_THEIRS), suggest: no(ASK_A_PARENT), see: NO_CHANGES },
  "move, notYet": { ...moving("d-sam-talked", "notYet", 2), parent: "applied", child: "applied", sibling: no(NOT_THEIRS), suggest: no(ASK_A_PARENT), see: NO_CHANGES },
  "move, takeOut": { ...moving("z-sam-all", "takeOut"), ...PARENTS, sibling: no(NOT_THEIRS) },
  "move, letBack": { ...moving("c-sam-apart", "letBack", 2), ...PARENTS, ...HIDDEN },
  "move, settle": { ...moving("b-sam-first", "settle"), ...PARENTS, ...HIDDEN },
  "move, settle one that everyone sees": { ...moving("z-sam-all", "settle"), ...PARENTS, parent: no(NOT_NOW), sibling: no(NOT_THEIRS) },
  // What it takes off is in mcpMeetings.test.ts. Of these none is an Agent's.
  "clearAgents": {
    call: (as) => as.mutation(api.meetings.clearAgents, { items: [{ key: "z-sam-all", version: 1 }, { key: "f-pat-first", version: 1 }] }),
    core: (ctx, caller) => clearAgents(ctx, caller, { items: [] }),
    ...{ parent: "applied", child: "applied", sibling: "applied", suggest: no(ASK_A_PARENT), see: NO_CHANGES },
  },
  "asked": {
    call: (as, proposalId) => as.query(api.meetings.asked, { proposalId }),
    core: (ctx, caller, proposalId) => readAsked(ctx, caller, proposalId),
    ...{ parent: "read", child: no(ONLY_A_PARENT_DECIDES), sibling: no(ONLY_A_PARENT_DECIDES), suggest: no(ONLY_A_PARENT_DECIDES), see: no(ONLY_A_PARENT_DECIDES) },
  },
  "takeBackAsk": {
    call: (as, proposalId) => as.mutation(api.meetings.takeBackAsk, { proposalId }),
    core: (ctx, caller, proposalId) => takeBackAsk(ctx, caller, proposalId),
    ...{ parent: no(NOT_ASKED), child: no(NOT_ASKED), sibling: "takenBack", suggest: no(NOT_ASKED), see: no(NOT_ASKED) },
  },
  "sawTakenOff": { call: (as) => as.mutation(api.meetings.sawTakenOff, {}), core: (ctx, caller) => sawTakenOff(ctx, caller), parent: "applied", child: "applied", sibling: "applied", suggest: "applied", see: "applied" },
  "setDay": { call: (as) => as.mutation(api.meetings.setDay, { ...DAY, minutes: 600, version: 1 }), core: (ctx, caller) => setDay(ctx, caller, { ...DAY, minutes: 600, version: 1 }), ...DAYS },
  "clearDay": { call: (as) => as.mutation(api.meetings.clearDay, { version: 1 }), core: (ctx, caller) => clearDay(ctx, caller, { version: 1 }), ...DAYS },
  "leaveOut": { call: (as) => as.mutation(api.meetings.leaveOut, { day: AHEAD[0], isLeftOut: true }), core: (ctx, caller) => leaveOut(ctx, caller, { day: AHEAD[0], isLeftOut: true }), ...DAYS },
};

const outcome = async (run: Promise<unknown>): Promise<{ said: string; answer?: unknown }> => {
  try {
    const answer = await run;
    return { said: (answer as { status?: string }).status ?? "read", answer };
  } catch (err) {
    return { said: no((await refusal(Promise.reject(err))) as string) };
  }
};

const modules = import.meta.glob<Record<string, unknown>>("./meetings.ts", { eager: true });
type Registered = { isPublic?: boolean; isInternal?: boolean; exportArgs: () => string; exportReturns: () => string };
const functions = Object.entries(modules["./meetings.ts"]).filter(([, f]) => (f as Registered).isPublic || (f as Registered).isInternal) as [string, Registered][];

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  // Whatever a test did: no log holds a word of an Agenda Item.
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/-word/i);
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

// What no answer to a Child may hold: who somebody is, when something was, or a word of
// what is not theirs to see.
async function expectNothingOfOthers(f: Family, who: "sam" | "robin", answer: unknown): Promise<void> {
  const all = JSON.stringify(answer ?? null);
  for (const [name, id] of Object.entries(f.ids)) expect([name, all.includes(id)]).toEqual([name, false]);
  expect(all).not.toMatch(/"(Pat|Alex|Sam|Robin)"|_id|_creationTime|addedBy|talkedAt|"from"/);
  for (const row of await f.t.run(async (ctx) => await ctx.db.query("agendaItems").collect())) {
    expect(all.includes(row._id)).toBe(false);
    expect(all.includes(String(row._creationTime))).toBe(false);
    if (row.shownTo !== "everyone" && row.addedBy !== f.ids[who]) expect([row.key, all.includes(row.key)]).toEqual([row.key, false]);
  }
  if (who === "sam") expect(all).not.toContain("robin-ask");
  else expect(all).not.toContain("takenOff");
}

describe("every function of the Family Meeting", () => {
  it("is in the table above, and is public", () => {
    expect(functions.filter(([, f]) => f.isPublic).map(([name]) => name).sort()).toEqual([...new Set(Object.keys(CALLS).map((name) => name.split(",")[0]))].sort());
    expect(functions.filter(([, f]) => !f.isPublic)).toEqual([]);
  });

  // Convex puts the whole value in the log when a validator refuses it.
  it("gives Convex nothing of an Agenda Item to check, going in or out", () => {
    for (const [name, f] of functions) {
      expect([name, f.exportReturns()]).toEqual([name, "null"]);
      const args = JSON.parse(f.exportArgs()) as { type: string; value?: object };
      if (args.type !== "any") expect([name, Object.keys(args.value!).filter((arg) => arg !== "proposalId")]).toEqual([name, []]);
    }
  });

  for (const [name, fn] of Object.entries(CALLS)) {
    describe(name, () => {
      it("does its part for each Member at Act, and gives a Child nothing of others", async () => {
        for (const [person, expected] of [["pat", fn.parent], ["alex", name.startsWith("change, Pat's") ? no(NOT_YOURS) : fn.parent], ["sam", fn.child], ["robin", fn.sibling]] as const) {
          const f = await family();
          const before = await everything(f);
          const { said, answer } = await outcome(fn.call(f.as[person], f.proposalId));
          expect([person, said]).toEqual([person, expected]);
          if (expected === "read" || expected.startsWith("refused")) expect(await everything(f)).toBe(before);
          if (person === "sam" || person === "robin") await expectNothingOfOthers(f, person, answer);
        }
      });

      it("gives a Child what their Access is", async () => {
        for (const [level, expected] of [["off", fn.off ?? "refused: No Access to Meetings"], ["see", fn.see], ["suggest", fn.suggest]] as const) {
          const f = await family();
          await levelOf(f, "sam", level);
          const before = await everything(f);
          const { said, answer } = await outcome(fn.call(f.as.sam, f.proposalId));
          expect([level, said]).toEqual([level, expected]);
          if (expected !== "proposed" && expected !== "applied") expect(await everything(f)).toBe(before);
          await expectNothingOfOthers(f, "sam", answer);
        }
      });

      it("does nothing for a removed Member, a stranger or someone signed out", async () => {
        const f = await family();
        const before = await everything(f);
        for (const who of NOBODY) expect([who, (await outcome(fn.call(f.as[who], f.proposalId))).said]).toEqual([who, "refused: Not signed in, or not a Member of this Family"]);
        expect(await everything(f)).toBe(before);
      });

      it("does nothing for an Agent, whatever Access a Parent gave it", async () => {
        const f = await family();
        for (const kind of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
          const memberId = kind === "parentsAgent" ? f.ids.pat : f.ids.sam;
          for (const level of ACCESS_LEVELS) {
            await setAccess(f, kind === "familyAgent" ? { kind } : { kind: "agent", memberId }, level);
            const before = await everything(f);
            const run = f.t.run(async (ctx) => await fn.core(ctx, kind === "familyAgent" ? { kind } : { kind: "agent", member: (await ctx.db.get("members", memberId))! }, f.proposalId));
            expect([kind, level, (await outcome(run)).said]).toEqual([kind, level, no(NO_AGENT)]);
            expect(await everything(f)).toBe(before);
          }
        }
      });
    });
  }

  it("refuses alike an Item that is hidden, one that is no more and one that never was", async () => {
    const f = await family();
    await f.as.sam.mutation(api.meetings.takeOff, { key: "z-sam-all", version: 1 });
    // The version does not tell them apart either.
    for (const key of ["b-sam-first", "c-sam-apart", "f-pat-first", "z-sam-all", "never", f.ids.sam]) {
      for (const version of [1, 2, 9]) {
        expect(await refusal(f.as.robin.mutation(api.meetings.takeOff, { key, version }))).toBe(NO_SUCH_AGENDA_ITEM);
        expect(await refusal(f.as.robin.mutation(api.meetings.change, { key, version, text: "x", shownTo: "everyone" }))).toBe(NO_SUCH_AGENDA_ITEM);
        expect(await refusal(move(f, "robin", key, "settle", version))).toBe(NO_SUCH_AGENDA_ITEM);
      }
    }
  });

  it("never repeats what was sent, whatever is wrong with it", async () => {
    const f = await family();
    const wrong = [[], { text: "Pie" }, { text: ["Pie"], shownTo: "everyone" }, { text: "Pie".repeat(500), shownTo: "everyone" }, { text: "Pie", shownTo: "Pie" }];
    for (const args of wrong) {
      expect(await refusal(f.as.sam.mutation(api.meetings.add, args as never))).not.toMatch(/pie|no refusal/i);
      expect(await refusal(f.as.sam.mutation(api.meetings.change, { key: "z-sam-all", version: 1, ...args } as never))).not.toMatch(/pie|no refusal/i);
    }
    for (const deed of ["Pie", "change", "takeOff"]) expect(await refusal(move(f, "sam", "z-sam-all", deed as never))).toBe("No such thing to do with an Agenda Item");
  });
});

// --- What each of them sees. ------------------------------------------------------------

describe("the agenda", () => {
  const days = { ...DAY, leftOut: [], version: 1 };
  const PATS = { key: "e-pat-all", text: "e-pat-all-word", isYours: false };
  const SAMS = { key: "z-sam-all", text: "z-sam-all-word", isYours: false };

  it("is this to a sibling, and nothing more: no name, no time, no count and no sign of what is hidden", async () => {
    const f = await family();
    expect(await agenda(f, "robin")).toEqual({
      ...{ days, maySetDay: false, add: "allow" },
      open: [{ ...PATS, may: [] }, { ...SAMS, may: [] }],
      first: [],
      asks: [{ proposalId: f.proposalId, kind: "add", text: "robin-ask-word", shownTo: "parents" }],
    });
    expect(await talked(f, "robin")).toEqual({ items: [{ key: "d-sam-talked", text: "d-sam-talked-word", isYours: false, may: [] }], more: false });
  });

  it("is this to whoever brought some of it", async () => {
    const f = await family();
    expect(await agenda(f, "sam")).toEqual({
      ...{ days, maySetDay: false, add: "allow" },
      open: [{ ...PATS, may: [] }, { ...SAMS, isYours: true, may: ["change", "takeOff", "talked"], version: 1 }],
      first: [
        { key: "b-sam-first", text: "b-sam-first-word", isYours: true, may: ["change", "takeOff"], version: 1 },
        { key: "c-sam-apart", text: "c-sam-apart-word", isYours: true, may: ["takeOff"], version: 2, isApart: true },
      ],
      asks: [],
      takenOff: true,
    });
  });

  it("is this to a Parent, with a name only where it was written for them", async () => {
    const f = await family();
    expect(await agenda(f, "alex")).toEqual({
      ...{ days, maySetDay: true, add: "allow" },
      open: [{ ...PATS, may: ["talked", "takeOut"], version: 1 }, { ...SAMS, may: ["talked", "takeOut"], version: 1 }],
      first: [
        { key: "b-sam-first", text: "b-sam-first-word", isYours: false, may: ["settle"], version: 1, from: "Sam" },
        // A Parent took it out, and it was written with the word that nobody's name is shown.
        { key: "c-sam-apart", text: "c-sam-apart-word", isYours: false, may: ["letBack", "settle"], version: 2, isApart: true },
        { key: "f-pat-first", text: "f-pat-first-word", isYours: false, may: ["settle"], version: 1, from: "Pat" },
      ],
      asks: [],
    });
    expect((await talked(f, "alex")).items).toEqual([{ key: "d-sam-talked", text: "d-sam-talked-word", isYours: false, may: ["notYet", "takeOut"], version: 2 }]);
  });

  it("does not change for a sibling, whatever is done with what is hidden", async () => {
    const f = await family();
    const seen = async () => JSON.stringify([await agenda(f, "robin"), await talked(f, "robin"), await f.as.robin.query(api.proposals.mine, {}), await f.as.robin.query(api.meetings.isShown, {})]);
    const before = await seen();
    await add(f, "sam", "hidden-word", "parents");
    expect(await seen()).toBe(before);
    await f.as.sam.mutation(api.meetings.change, { key: "b-sam-first", version: 1, text: "other-word", shownTo: "parents" });
    expect(await seen()).toBe(before);
    await f.as.sam.mutation(api.meetings.takeOff, { key: "c-sam-apart", version: 2 });
    expect(await seen()).toBe(before);
    await move(f, "pat", "b-sam-first", "settle", 2);
    expect(await seen()).toBe(before);
    await levelOf(f, "sam", "suggest");
    await add(f, "sam", "asked-word", "parents");
    expect(await seen()).toBe(before);
    await decide(f, false);
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    // What everyone sees stays when somebody leaves, and says nothing of who that was.
    expect(JSON.parse(await seen())[0].open).toEqual(JSON.parse(before)[0].open);
  });

  // Convex runs a question again when a row that it read changes, and the app would show
  // that. So a Child's question may not even look where hidden ones are.
  it("is read for a Child without a look at what is hidden", async () => {
    const f = await family();
    for (const read of [readAgenda, readTalked]) {
      const looked = await f.t.run(async (ctx) => {
        const seen: [string, unknown][] = [];
        const db = new Proxy(ctx.db, {
          get: (target, name) => {
            const own = target[name as keyof typeof target] as (...args: unknown[]) => unknown;
            if (name !== "query") return typeof own === "function" ? own.bind(target) : own;
            return (table: string) => {
              const query = target.query(table as "agendaItems");
              if (table !== "agendaItems") return query;
              return {
                withIndex: (index: "by_key", range: (q: unknown) => unknown) => {
                  const recorder = { eq: (field: string, value: unknown) => (seen.push([field, value]), { eq: () => recorder }) };
                  range(recorder);
                  return query.withIndex(index, range as never);
                },
              };
            };
          },
        });
        await read({ ...ctx, db } as unknown as QueryCtx, { kind: "member", member: (await ctx.db.get("members", f.ids.robin))! });
        return seen;
      });
      expect(looked.length).toBeGreaterThan(0);
      for (const range of looked) expect([["shownTo", "everyone"], ["addedBy", f.ids.robin]]).toContainEqual(range);
    }
  });

  it("has an order that says nothing of who was first", async () => {
    const f = await everybody();
    const texts = Array.from({ length: 12 }, (_, i) => `word ${String(i).padStart(2, "0")}`);
    for (const text of texts) await add(f, "sam", text);
    const { open } = await agenda(f, "robin");
    const keys = open.map(({ key }) => key);
    expect(keys).toEqual([...keys].sort());
    expect(open.map(({ text }) => text)).not.toEqual(texts);
    expect([...open.map(({ text }) => text)].sort()).toEqual(texts);
  });
});

// --- What the Family does. ----------------------------------------------------------------

describe("an Agenda Item", () => {
  it("is there for everyone, or for the Parents first, as whoever wrote it said", async () => {
    const f = await everybody();
    expect(await add(f, "sam", "  Bed   at nine ")).toEqual({ status: "applied" });
    expect(await add(f, "sam", "Robin and me", "parents")).toEqual({ status: "applied" });
    expect((await agenda(f, "robin")).open.map(({ text }) => text)).toEqual(["Bed at nine"]);
    expect((await agenda(f, "robin")).first).toEqual([]);
    expect((await agenda(f, "pat")).first).toMatchObject([{ text: "Robin and me", from: "Sam" }]);
    // The one that everyone sees keeps its secret from the Parents too.
    expect((await agenda(f, "pat")).open[0]).not.toHaveProperty("from");
  });

  it("is changed by whoever wrote it, and goes to the Parents or to everyone with that", async () => {
    const f = await family();
    await f.as.sam.mutation(api.meetings.change, { key: "z-sam-all", version: 1, text: "Bed", shownTo: "parents" });
    expect((await agenda(f, "robin")).open.map(({ key }) => key)).toEqual(["e-pat-all"]);
    await f.as.sam.mutation(api.meetings.change, { key: "b-sam-first", version: 1, text: "Milk", shownTo: "everyone" });
    expect((await agenda(f, "robin")).open.map(({ text }) => text)).toEqual(["Milk", "e-pat-all-word"]);
    // The same again is no change, so nobody else's form is out of date.
    await f.as.sam.mutation(api.meetings.change, { key: "b-sam-first", version: 2, text: " Milk ", shownTo: "everyone" });
    expect(await rowOf(f, "b-sam-first")).toMatchObject({ version: 2 });
  });

  it("is not changed over what somebody else did since", async () => {
    const f = await family();
    await move(f, "pat", "z-sam-all", "talked");
    const late = { key: "z-sam-all", version: 1 };
    expect(await refusal(f.as.sam.mutation(api.meetings.change, { ...late, text: "Bed", shownTo: "everyone" }))).toBe(AGENDA_ITEM_CHANGED);
    expect(await refusal(f.as.sam.mutation(api.meetings.takeOff, late))).toBe(AGENDA_ITEM_CHANGED);
    expect(await refusal(move(f, "alex", "z-sam-all", "takeOut"))).toBe(AGENDA_ITEM_CHANGED);
    // Looked at again: it was talked about, so its words stay as they were.
    expect(await refusal(f.as.sam.mutation(api.meetings.change, { ...late, version: 2, text: "Bed", shownTo: "everyone" }))).toBe(NOT_NOW);
  });

  it("is taken out once when two Parents press it in the same second", async () => {
    const f = await family();
    const both = await Promise.all((["pat", "alex"] as const).map(async (who) => (await outcome(move(f, who, "z-sam-all", "takeOut"))).said));
    expect(both.sort()).toEqual(["applied", no(AGENDA_ITEM_CHANGED)]);
    expect((await activity(f)).filter((line) => line.includes("took something out"))).toHaveLength(1);
  });

  it("goes for good when whoever brought it takes it off, and the Activity never says so", async () => {
    const f = await family();
    const before = await activity(f);
    for (const [key, version] of [["z-sam-all", 1], ["b-sam-first", 1], ["c-sam-apart", 2], ["d-sam-talked", 2]] as const) await f.as.sam.mutation(api.meetings.takeOff, { key, version });
    expect((await rows(f)).map(({ key }) => key)).toEqual(["e-pat-all", "f-pat-first"]);
    expect(await activity(f)).toEqual(before);
  });

  it("is talked about, or was not after all", async () => {
    const f = await family();
    await move(f, "sam", "z-sam-all", "talked");
    expect((await talked(f, "robin")).items.map(({ key }) => key)).toEqual(["z-sam-all", "d-sam-talked"]);
    expect(await rowOf(f, "z-sam-all")).toMatchObject({ status: "talked", talkedAt: expect.any(Number) });
    await move(f, "alex", "z-sam-all", "notYet", 2);
    expect((await agenda(f, "robin")).open).toHaveLength(2);
    expect(await rowOf(f, "z-sam-all")).not.toHaveProperty("talkedAt");
  });

  it("is taken out by a Parent, who does not learn whose it is, and whoever brought it reads that", async () => {
    const f = await family();
    await move(f, "pat", "z-sam-all", "takeOut");
    expect((await agenda(f, "robin")).open.map(({ key }) => key)).toEqual(["e-pat-all"]);
    expect((await agenda(f, "sam")).first.find(({ key }) => key === "z-sam-all")).toMatchObject({ isYours: true, isApart: true });
    expect((await agenda(f, "pat")).first.find(({ key }) => key === "z-sam-all")).not.toHaveProperty("from");
    await move(f, "alex", "z-sam-all", "letBack", 2);
    expect((await agenda(f, "robin")).open.map(({ key }) => key)).toEqual(["e-pat-all", "z-sam-all"]);
  });

  it("is in the Activity only for what a Parent did with one that everyone saw, without a word of it", async () => {
    const f = await family();
    const before = (await activity(f)).length;
    await move(f, "pat", "z-sam-all", "talked");
    await move(f, "pat", "z-sam-all", "takeOut", 2);
    await move(f, "pat", "z-sam-all", "letBack", 3);
    await move(f, "pat", "b-sam-first", "settle");
    await move(f, "pat", "c-sam-apart", "settle", 2);
    const said = await activity(f);
    expect(said.slice(0, said.length - before)).toEqual([
      "Pat deleted something that was taken out of the Family Meeting",
      "Pat let something back into the Family Meeting",
      "Pat took something out of the Family Meeting, to talk about it first",
    ]);
    expect(JSON.stringify(await f.as.pat.query(api.activity.recent, {}))).not.toMatch(/-word/);
  });

  it(`stops at ${MAX_OPEN_OF_ONE} of one Member, and says nothing of what others brought`, async () => {
    const f = await everybody();
    for (let i = 0; i < MAX_OPEN_OF_ONE; i++) await put(f, `sam${i}`, { addedBy: f.ids.sam, ...(i % 2 && { shownTo: "parents" }) });
    const full = `${MAX_OPEN_OF_ONE} things of yours wait to be talked about, which is the most. Take one off first`;
    expect(await refusal(add(f, "sam", "one more"))).toBe(full);
    expect(await add(f, "robin", "one more")).toEqual({ status: "applied" });
    // One that was talked about waits no more.
    await move(f, "sam", "sam0", "talked");
    expect(await add(f, "sam", "one more")).toEqual({ status: "applied" });
  });

  // Else one Member could fill the list, of which only so many are read, and hide the others'.
  it("does not get past that by way of what was talked about, and a Parent reads nothing of it", async () => {
    const f = await everybody();
    await put(f, "old", { addedBy: f.ids.sam, status: "talked", talkedAt: NOW });
    for (let i = 0; i < MAX_OPEN_OF_ONE; i++) await put(f, `sam${i}`, { addedBy: f.ids.sam });
    expect(await refusal(move(f, "sam", "old", "notYet"))).toMatch(/which is the most/);
    // A Parent is not refused: over Sam's it would say that all of those are of one Member, and
    // Pat's own have nothing to do with it.
    for (let i = 0; i < MAX_OPEN_OF_ONE; i++) await put(f, `pat${i}`, { addedBy: f.ids.pat });
    expect(await move(f, "pat", "old", "notYet")).toEqual({ status: "applied" });
  });

  it(`shows the newest ${MAX_TALKED} of those that were talked about, and that there are more`, async () => {
    const f = await everybody();
    for (let i = 0; i <= MAX_TALKED; i++) await put(f, `t${i}`, { status: "talked", talkedAt: NOW + i });
    const { items, more } = await talked(f, "sam");
    expect([items.length, items[0].key, items.at(-1)!.key, more]).toEqual([MAX_TALKED, `t${MAX_TALKED}`, "t1", true]);
  });
});

describe("what a Child at Suggest asks for", () => {
  it("waits for a Parent, who reads it before the yes, and leaves no word behind", async () => {
    const f = await family();
    expect(await f.as.alex.query(api.meetings.asked, { proposalId: f.proposalId })).toEqual({ kind: "add", text: "robin-ask-word", shownTo: "parents" });
    const lists = JSON.stringify([await waiting(f), await f.as.robin.query(api.proposals.mine, {}), await f.as.alex.query(api.activity.recent, {})]);
    expect(lists).not.toMatch(/-word|Parents first/);
    await decide(f);
    expect((await agenda(f, "pat")).first.find(({ text }) => text === "robin-ask-word")).toMatchObject({ from: "Robin" });
    expect((await agenda(f, "robin")).asks).toEqual([]);
    expect(JSON.stringify(await f.t.run(async (ctx) => await ctx.db.query("proposals").collect()))).not.toMatch(/-word/);
    expect(await refusal(f.as.pat.query(api.meetings.asked, { proposalId: f.proposalId }))).toBe(NOT_ASKED);
  });

  it("reads the same in the summary and in the Activity, whoever it is for", async () => {
    const said: string[] = [];
    for (const shownTo of ["everyone", "parents"] as const) {
      const f = await everybody();
      await put(f, "a", { addedBy: f.ids.sam });
      await levelOf(f, "sam", "suggest");
      await add(f, "sam", "secret-word", shownTo);
      await f.as.sam.mutation(api.meetings.change, { key: "a", version: 1, text: "a-word", shownTo });
      said.push(JSON.stringify([(await waiting(f)).map(({ summary }) => summary).sort(), await activity(f)]));
    }
    expect(said[0]).toMatch(/Put something on the agenda/);
    expect(said[1]).toBe(said[0]);
  });

  it("goes with its words after a no", async () => {
    const f = await family();
    await decide(f, false);
    expect(JSON.stringify(await f.t.run(async (ctx) => await ctx.db.query("proposals").collect()))).not.toMatch(/-word/);
    expect((await rows(f)).filter(({ text }) => text === "robin-ask-word")).toEqual([]);
  });

  it("is also a change, or to take one off, and says what it is now", async () => {
    const f = await family();
    await f.as.robin.mutation(api.meetings.takeBackAsk, { proposalId: f.proposalId });
    await levelOf(f, "sam", "suggest");
    await f.as.sam.mutation(api.meetings.change, { key: "z-sam-all", version: 1, text: "new-word", shownTo: "everyone" });
    const [change] = await waiting(f);
    const asked = { kind: "change", text: "new-word", shownTo: "everyone", was: "z-sam-all-word" };
    expect(await f.as.pat.query(api.meetings.asked, { proposalId: change._id })).toEqual(asked);
    expect((await agenda(f, "sam")).asks).toEqual([{ proposalId: change._id, ...asked }]);
    expect((await agenda(f, "robin")).asks).toEqual([]);
    await decide(f);
    expect(await rowOf(f, "z-sam-all")).toMatchObject({ text: "new-word", version: 2 });
    await f.as.sam.mutation(api.meetings.takeOff, { key: "z-sam-all", version: 2 });
    expect(await f.as.pat.query(api.meetings.asked, { proposalId: (await waiting(f))[0]._id })).toEqual({ kind: "takeOff", text: "new-word", shownTo: "everyone" });
    await decide(f);
    expect(await rowOf(f, "z-sam-all")).toBeUndefined();
  });

  it("is not done over what somebody else did since: it waits, and can be declined", async () => {
    const f = await family();
    await f.as.robin.mutation(api.meetings.takeBackAsk, { proposalId: f.proposalId });
    await levelOf(f, "sam", "suggest");
    await f.as.sam.mutation(api.meetings.takeOff, { key: "z-sam-all", version: 1 });
    await move(f, "alex", "z-sam-all", "talked");
    expect(await refusal(decide(f))).toBe(AGENDA_ITEM_CHANGED);
    await decide(f, false);
    expect(await waiting(f)).toEqual([]);
  });

  it("is taken back by whoever asked, as long as it waits", async () => {
    const f = await family();
    expect(await f.as.robin.mutation(api.meetings.takeBackAsk, { proposalId: f.proposalId })).toEqual({ status: "takenBack" });
    expect(await f.t.run(async (ctx) => await ctx.db.query("proposals").collect())).toEqual([]);
    expect((await activity(f))[0]).toBe("Robin took back what they asked for in Meetings");
    await levelOf(f, "robin", "suggest");
    await add(f, "robin", "again-word");
    const [{ _id: proposalId }] = await waiting(f);
    await decide(f);
    expect(await refusal(f.as.robin.mutation(api.meetings.takeBackAsk, { proposalId }))).toBe(PROPOSAL_ANSWERED);
  });

  it("is nothing to their Agent, which reads only what it asked for itself", async () => {
    const f = await family();
    await levelOf(f, "sam", "suggest");
    await setAccess(f, { kind: "agent", memberId: f.ids.sam }, "act");
    await add(f, "sam", "asked-word", "parents");
    expect(await f.t.query(internal.mcp.myProposals, { workosUserId: "user_child" })).toEqual({ proposals: [] });
  });
});

describe("the phones of the Parents", () => {
  const pushes = async (f: Family) =>
    (await f.t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).filter((job) => job.name.startsWith("pushNode")).map((job) => job.args[0] as { memberIds: string[]; message: object });
  beforeEach(() => {
    vi.stubEnv("VAPID_PUBLIC_KEY", "public-key");
    vi.stubEnv("VAPID_PRIVATE_KEY", "private-key");
    vi.stubEnv("VAPID_SUBJECT", "mailto:parents@example.org");
  });

  it("say that something waits, and not what or from whom, and only when it is for the Parents", async () => {
    const f = await everybody();
    await add(f, "sam", "for-all-word");
    expect(await pushes(f)).toEqual([]);
    await add(f, "sam", "first-word", "parents");
    const message = { title: "Meetings", body: "Something is waiting in Meetings.", url: "/meetings", tag: "meetings" };
    expect(await pushes(f)).toEqual([{ memberIds: [f.ids.pat, f.ids.alex], message }]);
    // A Parent's own goes to the other one.
    await add(f, "pat", "second-word", "parents");
    expect((await pushes(f)).at(-1)).toEqual({ memberIds: [f.ids.alex], message });
  });

  it("say it when one for everyone becomes one for the Parents, and not for another word", async () => {
    const f = await everybody();
    await add(f, "sam", "for-all-word");
    const [{ key }] = await rows(f);
    const change = async (version: number, text: string, shownTo: AgendaFields["shownTo"]) => await f.as.sam.mutation(api.meetings.change, { key, version, text, shownTo });
    await change(1, "for-all-word", "parents");
    expect(await pushes(f)).toHaveLength(1);
    await change(2, "other-word", "parents");
    await change(3, "other-word", "everyone");
    expect(await pushes(f)).toHaveLength(1);
  });

  it("are quiet when a Parent said yes to it, who has read it", async () => {
    const f = await everybody();
    await levelOf(f, "sam", "suggest");
    await add(f, "sam", "first-word", "parents");
    const before = (await pushes(f)).filter(({ message }) => JSON.stringify(message).includes('"meetings"'));
    await decide(f);
    expect((await pushes(f)).filter(({ message }) => JSON.stringify(message).includes('"meetings"'))).toEqual(before);
  });
});

describe("what a Parent deletes of somebody else", () => {
  const kept = async ({ t }: Family) => await t.run(async (ctx) => (await ctx.db.query("agendaTakenOff").collect()).map(({ _id, _creationTime, ...row }) => row));
  const isTold = async (f: Family, who: Person) => "takenOff" in (await agenda(f, who));

  it("is said to whoever wrote it, once and without a word of it, and to nobody else", async () => {
    const f = await everybody();
    for (const key of ["one", "two"]) await put(f, key, { addedBy: f.ids.robin, shownTo: "parents" });
    await put(f, "three", { addedBy: f.ids.robin, shownTo: "parents", status: "apart" });
    await put(f, "four", { addedBy: f.ids.alex, shownTo: "parents" });
    const others = async () => JSON.stringify([await agenda(f, "sam"), await activity(f)]);
    const before = await others();
    await move(f, "pat", "one", "settle");
    await move(f, "pat", "two", "settle");
    expect(await kept(f)).toEqual([{ memberId: f.ids.robin, at: expect.any(Number) }]);
    expect(await agenda(f, "robin")).toMatchObject({ takenOff: true, first: [{ key: "three" }] });
    for (const who of ["sam", "pat", "alex"] as const) expect([who, await isTold(f, who)]).toEqual([who, false]);
    expect(await others()).toBe(before);
    await f.as.robin.mutation(api.meetings.sawTakenOff, {});
    expect(await kept(f)).toEqual([]);
    expect(await isTold(f, "robin")).toBe(false);
    // Also of one that a Parent had taken out, and of one of the other Parent.
    await move(f, "pat", "three", "settle");
    await move(f, "pat", "four", "settle");
    for (const who of ["robin", "alex"] as const) expect([who, await isTold(f, who)]).toEqual([who, true]);
  });

  it("is said to nobody when whoever wrote it takes it off, or left", async () => {
    const f = await family();
    await f.as.sam.mutation(api.meetings.sawTakenOff, {});
    await f.as.sam.mutation(api.meetings.takeOff, { key: "b-sam-first", version: 1 });
    expect(await kept(f)).toEqual([]);
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    await move(f, "pat", "c-sam-apart", "settle", 2);
    expect(await kept(f)).toEqual([]);
  });

  it("is not said any more after two weeks, and goes with its Member", async () => {
    const f = await family();
    vi.setSystemTime(NOW - 1000 + SAY_TAKEN_OFF_MS - 60_000);
    expect(await isTold(f, "sam")).toBe(true);
    vi.setSystemTime(NOW - 1000 + SAY_TAKEN_OFF_MS + 60_000);
    expect(await isTold(f, "sam")).toBe(false);
    // The next one is said again.
    await move(f, "pat", "b-sam-first", "settle");
    expect(await isTold(f, "sam")).toBe(true);
    expect(await kept(f)).toHaveLength(1);
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    expect(await kept(f)).toEqual([]);
  });
});

describe("a Member who leaves", () => {
  it("takes along what was for the Parents, and the rest stays and is nobody's", async () => {
    const f = await family();
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    const left = await rows(f);
    expect(left.map(({ key }) => key)).toEqual(["z-sam-all", "c-sam-apart", "d-sam-talked", "e-pat-all", "f-pat-first"]);
    expect(left.filter(({ addedBy }) => addedBy === undefined)).toHaveLength(3);
    // A Parent still brings each of them to an end.
    await move(f, "pat", "c-sam-apart", "settle", 2);
    await move(f, "pat", "z-sam-all", "takeOut");
    await move(f, "pat", "z-sam-all", "settle", 2);
    expect(await rowOf(f, "z-sam-all")).toBeUndefined();
  });

  it("leaves no Proposal with their words", async () => {
    const f = await family();
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.robin });
    expect(JSON.stringify(await f.t.run(async (ctx) => await ctx.db.query("proposals").collect()))).not.toMatch(/-word/);
  });
});

describe("the day of the Family Meeting", () => {
  const days = async (f: Family) => (await agenda(f, "robin")).days;
  const leave = async (f: Family, who: Person, day: number, isLeftOut: boolean) => await f.as[who].mutation(api.meetings.leaveOut, { day, isLeftOut });

  it("is none until a Parent sets it, and none after a Parent took it away", async () => {
    const f = await everybody();
    expect(await days(f)).toBeUndefined();
    await f.as.alex.mutation(api.meetings.setDay, { ...DAY, version: 0 });
    expect(await days(f)).toEqual({ ...DAY, leftOut: [], version: 1 });
    await f.as.pat.mutation(api.meetings.clearDay, { version: 1 });
    expect(await days(f)).toBeUndefined();
  });

  it("is not set over what the other Parent did since", async () => {
    const f = await everybody();
    const both = await Promise.all((["pat", "alex"] as const).map(async (who) => (await outcome(f.as[who].mutation(api.meetings.setDay, { ...DAY, version: 0 }))).said));
    expect(both.sort()).toEqual(["applied", no(DAY_CHANGED)]);
    await f.as.pat.mutation(api.meetings.setDay, { ...DAY, minutes: 600, version: 1 });
    expect(await refusal(f.as.alex.mutation(api.meetings.clearDay, { version: 1 }))).toBe(DAY_CHANGED);
    expect(await days(f)).toMatchObject({ minutes: 600, version: 2 });
    expect(await f.t.run(async (ctx) => (await ctx.db.query("meetingSettings").collect()).length)).toBe(1);
  });

  it("is left out once when two Parents press it, and can be put back", async () => {
    const f = await family();
    await Promise.all([leave(f, "pat", AHEAD[0], true), leave(f, "alex", AHEAD[0], true)]);
    expect(await days(f)).toMatchObject({ leftOut: [AHEAD[0]], version: 1 });
    await leave(f, "pat", AHEAD[2], true);
    await leave(f, "pat", AHEAD[0], false);
    expect(await days(f)).toMatchObject({ leftOut: [AHEAD[2]] });
  });

  it("is left out only on a day that is one, and those that are over are forgotten", async () => {
    const f = await family();
    for (const day of [AHEAD[0] + 1, AHEAD[0] - 7, AHEAD.at(-1)! + 7, "x", undefined]) expect(await refusal(leave(f, "pat", day as number, true))).toBe(DAY_CHANGED);
    await leave(f, "pat", AHEAD[0], true);
    vi.setSystemTime(NOW + 10 * 24 * 3_600_000);
    await leave(f, "pat", AHEAD[2], true);
    expect(await days(f)).toMatchObject({ leftOut: [AHEAD[2]] });
  });

  it("keeps the weeks that are left out when only the time changes, and not with another day", async () => {
    const f = await family();
    await leave(f, "pat", AHEAD[1], true);
    await f.as.pat.mutation(api.meetings.setDay, { ...DAY, minutes: 600, version: 1 });
    expect(await days(f)).toMatchObject({ leftOut: [AHEAD[1]] });
    await f.as.pat.mutation(api.meetings.setDay, { ...DAY, weekday: 3, version: 2 });
    expect(await days(f)).toMatchObject({ leftOut: [], version: 3 });
  });

  it("is refused without the version that was seen, or with a time that is none", async () => {
    const f = await everybody();
    for (const version of [undefined, -1, 0.5, "0"]) expect(await refusal(f.as.pat.mutation(api.meetings.setDay, { ...DAY, version } as never))).toBe("version must be a whole number");
    expect(await refusal(f.as.pat.mutation(api.meetings.setDay, { ...DAY, minutes: 5000, version: 0 }))).toBe("Pick a time");
  });
});
