// Every public function of the Shopping List, called by every kind of caller. A new
// function is added to CALLS, or the first test here fails. All Members and Items
// are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS, type AccessLevel } from "./lib/accessRules";
import { applyOrPropose } from "./lib/proposals";
import { FIRST_ORDER } from "./lib/aisles";
import { addItem, addItems, ASKED_SINCE, bringIn, CHANGED_SINCE, finishShopping, hasFood, leaveOut, NOT_ON_THE_LIST, OLD_PAGE, OLD_PROPOSAL, ON_IT_ALREADY, readAgain, readAisles, readList, releaseItemsOf, takeBack, tickItem } from "./lib/shopping";
import { GOT_SHOWN_MS, MAX_ITEMS, MAX_OPEN_ITEMS } from "./lib/shoppingRules";
import { wordsOf } from "./lib/taskRules";
import { describeActivity } from "../src/lib/activity";
import { everybody, NOBODY, NOW, refusal, type As, type Family, type Person } from "./test.tasks";

// convex-test moves the clock on by a few milliseconds.
const JUST_NOW = expect.closeTo(NOW, -2);

type Row = Omit<import("./_generated/dataModel").Doc<"shoppingItems">, "_id" | "_creationTime">;

// Puts an Item there as it would be in the database.
const put = async ({ t }: Pick<Family, "t">, name: string, over: Partial<Row> = {}): Promise<Id<"shoppingItems">> =>
  await t.run(async (ctx) => await ctx.db.insert("shoppingItems", { name, words: wordsOf(name), status: "open", listedAt: NOW - 1000, timesBought: 0, version: 1, ...over }));

// Plums are Pat's, sultanas are Sam's, and Alex got the garlic.
async function family() {
  const f = await everybody();
  const { pat, alex, sam } = f.ids;
  const items = {
    plums: await put(f, "Plums-word", { addedBy: pat, listedAt: NOW - 3000 }),
    sultanas: await put(f, "Sultanas-word", { addedBy: sam, listedAt: NOW - 2000 }),
    garlic: await put(f, "Garlic-word", { addedBy: pat, status: "got", gotAt: NOW - 500, gotBy: alex, timesBought: 1 }),
  };
  return { ...f, items };
}
type Food = Awaited<ReturnType<typeof family>>;
type Items = Food["items"];

const rows = async (f: Pick<Family, "t">) => await f.t.run(async (ctx) => await ctx.db.query("shoppingItems").collect());
const everything = async (f: Pick<Family, "t">) =>
  JSON.stringify(await f.t.run(async (ctx) => [await ctx.db.query("shoppingItems").collect(), await ctx.db.query("foodSettings").collect(), await ctx.db.query("proposals").collect(), await ctx.db.query("activity").collect()]));
const lines = async (f: Family) => (await f.as.alex.query(api.activity.recent, {})).filter((e) => e.area === "food").map((e) => describeActivity(e));
const waiting = async (f: Family) => (await f.as.pat.query(api.proposals.pending, {})).entries;
const decide = async (f: Family, approve = true) => await f.as.pat.mutation(api.proposals.decide, { proposalId: (await waiting(f))[0]._id, approve });
const setAccess = async (f: Family, subject: { kind: "member" | "agent"; memberId: Id<"members"> } | { kind: "familyAgent" }, level: AccessLevel) => await f.as.pat.mutation(api.access.set, { subject, area: "food", level });

const list = async (f: Family, who: Person = "pat") => await f.as[who].query(api.shopping.list, {});
const names = async (f: Family) => (await list(f)).open.map((item) => item.name);
const add = async (f: Family, who: Person, name: string, amount?: string) => await f.as[who].mutation(api.shopping.add, { name, amount });
const tick = async (f: Family, who: Person, itemId: string, version = 1, got = true) => await f.as[who].mutation(api.shopping.tick, { itemId, version, got });

// --- Every function, for every caller. ------------------------------------------

type Call = {
  // As the app calls it, and what it does for any caller, an Agent too.
  call: (as: As, items: Items) => Promise<unknown>;
  core: (ctx: MutationCtx, caller: Caller, items: Items) => Promise<unknown>;
  // What a Parent and a Child at Act get, what a Parent's and a Child's Agent and
  // the Family Agent get at Act, and what anyone gets at Suggest and at See.
  parent: string;
  child: string;
  parentsAgent: string;
  childsAgent: string;
  familyAgent: string;
  suggest: string;
  see: string;
};
const NO_CHANGES = "refused: Access to Food is See: no changes";
const NO_TICK = "refused: Only a Member with Act in Food can do that";
const READ = { parent: "read", child: "read", parentsAgent: "read", childsAgent: "read", familyAgent: "read", suggest: "read", see: "read" };
const TICK = { parent: "applied", child: "applied", parentsAgent: NO_TICK, childsAgent: NO_TICK, familyAgent: NO_TICK, suggest: NO_TICK, see: NO_CHANGES };

const CALLS: Record<string, Call> = {
  "isShown": { call: (as) => as.query(api.shopping.isShown, {}), core: (ctx, caller) => hasFood(ctx, caller), ...READ, parent: "true", child: "true", parentsAgent: "true", childsAgent: "true", familyAgent: "true", suggest: "true", see: "true" },
  "list": { call: (as) => as.query(api.shopping.list, {}), core: (ctx, caller) => readList(ctx, caller), ...READ },
  "add": {
    call: (as) => as.mutation(api.shopping.add, { name: "Radish-word" }),
    core: (ctx, caller) => addItem(ctx, caller, { name: "Radish-word" }),
    ...{ parent: "applied", child: "applied", parentsAgent: "applied", childsAgent: "applied", familyAgent: "applied", suggest: "proposed", see: NO_CHANGES },
  },
  "add, what is on it": {
    call: (as) => as.mutation(api.shopping.add, { name: "plums-WORD" }),
    core: (ctx, caller) => addItem(ctx, caller, { name: "plums-WORD" }),
    ...{ parent: "already", child: "already", parentsAgent: "already", childsAgent: "already", familyAgent: "already", suggest: "already", see: NO_CHANGES },
  },
  "change, Pat's": {
    call: (as, { plums }) => as.mutation(api.shopping.change, { itemId: plums, version: 1, name: "Radish-word" }),
    core: (ctx, caller, { plums }) => applyOrPropose(ctx, caller, "item.change", { itemId: plums, version: 1, name: "Radish-word" }),
    ...{ parent: "applied", child: "proposed", parentsAgent: "applied", childsAgent: "proposed", familyAgent: "applied", suggest: "proposed", see: NO_CHANGES },
  },
  "change, Sam's": {
    call: (as, { sultanas }) => as.mutation(api.shopping.change, { itemId: sultanas, version: 1, name: "Radish-word" }),
    core: (ctx, caller, { sultanas }) => applyOrPropose(ctx, caller, "item.change", { itemId: sultanas, version: 1, name: "Radish-word" }),
    ...{ parent: "applied", child: "applied", parentsAgent: "applied", childsAgent: "applied", familyAgent: "applied", suggest: "proposed", see: NO_CHANGES },
  },
  "takeOff, Pat's": {
    call: (as, { plums }) => as.mutation(api.shopping.takeOff, { itemId: plums, version: 1, listedAt: NOW - 3000 }),
    core: (ctx, caller, { plums }) => applyOrPropose(ctx, caller, "item.takeOff", { itemId: plums, version: 1, listedAt: NOW - 3000 }),
    ...{ parent: "applied", child: "proposed", parentsAgent: "proposed", childsAgent: "proposed", familyAgent: "proposed", suggest: "proposed", see: NO_CHANGES },
  },
  "takeOff, Sam's": {
    call: (as, { sultanas }) => as.mutation(api.shopping.takeOff, { itemId: sultanas, version: 1, listedAt: NOW - 2000 }),
    core: (ctx, caller, { sultanas }) => applyOrPropose(ctx, caller, "item.takeOff", { itemId: sultanas, version: 1, listedAt: NOW - 2000 }),
    ...{ parent: "applied", child: "applied", parentsAgent: "proposed", childsAgent: "proposed", familyAgent: "proposed", suggest: "proposed", see: NO_CHANGES },
  },
  "tick": { call: (as, { plums }) => as.mutation(api.shopping.tick, { itemId: plums, version: 1, got: true }), core: (ctx, caller, { plums }) => tickItem(ctx, caller, { itemId: plums, version: 1, got: true }), ...TICK },
  "tick, back": { call: (as, { garlic }) => as.mutation(api.shopping.tick, { itemId: garlic, version: 1, got: false }), core: (ctx, caller, { garlic }) => tickItem(ctx, caller, { itemId: garlic, version: 1, got: false }), ...TICK },
  "done": { call: (as, { garlic }) => as.mutation(api.shopping.done, { itemIds: [garlic] }), core: (ctx, caller, { garlic }) => finishShopping(ctx, caller, [garlic]), ...TICK, parent: "1 left", child: "1 left" },
  "aisles": { call: (as) => as.query(api.shopping.aisles, {}), core: (ctx, caller) => readAisles(ctx, caller), ...READ },
  "orderAisles": {
    call: (as) => as.mutation(api.shopping.orderAisles, { aisle: "frozen", before: "produce" }),
    core: (ctx, caller) => applyOrPropose(ctx, caller, "aisles.order", { aisle: "frozen", before: "produce" }),
    ...{ parent: "applied", child: "proposed", parentsAgent: "applied", childsAgent: "proposed", familyAgent: "applied", suggest: "proposed", see: NO_CHANGES },
  },
  "again": { call: (as) => as.query(api.shopping.again, {}), core: (ctx, caller) => readAgain(ctx, caller), ...READ },
  "leaveOut, Pat's": {
    call: (as, { garlic }) => as.mutation(api.shopping.leaveOut, { itemId: garlic, isLeftOut: true }),
    core: (ctx, caller, { garlic }) => leaveOut(ctx, caller, { itemId: garlic, isLeftOut: true }),
    ...TICK,
    child: "refused: Only a Parent, or whoever put it on the list last, can do that",
  },
  "leaveOut, Sam's": { call: (as, { sultanas }) => as.mutation(api.shopping.leaveOut, { itemId: sultanas, isLeftOut: true }), core: (ctx, caller, { sultanas }) => leaveOut(ctx, caller, { itemId: sultanas, isLeftOut: true }), ...TICK },
  "bringIn": { call: (as) => as.mutation(api.shopping.bringIn, { items: [{ name: "Radish-word" }] }), core: (ctx, caller) => bringIn(ctx, caller, { items: [{ name: "Radish-word" }] }), ...TICK, parent: "1 came", child: "1 came" },
  // Of what each brought in themselves; here that is nobody's but Sam's.
  "takeBack": { call: (as, { sultanas }) => as.mutation(api.shopping.takeBack, { came: [{ itemId: sultanas, version: 1, listedAt: NOW - 2000 }] }), core: (ctx, caller, { sultanas }) => takeBack(ctx, caller, [{ itemId: sultanas, version: 1, listedAt: NOW - 2000 }]), ...TICK, parent: "0 gone", child: "1 gone" },
};
const READS = ["isShown", "list", "aisles", "again"];

const said = async (run: Promise<unknown>): Promise<string> => {
  try {
    const result = (await run) as boolean | { status?: string; left?: number; gone?: number; came?: unknown[]; open?: unknown; order?: unknown; often?: unknown };
    if (typeof result === "boolean") return String(result);
    if (result.open || result.order || result.often) return "read";
    if (result.came) return `${result.came.length} came`;
    return result.status ?? (result.gone === undefined ? `${result.left} left` : `${result.gone} gone`);
  } catch (err) {
    return `refused: ${await refusal(Promise.reject(err))}`;
  }
};

const modules = import.meta.glob<Record<string, unknown>>("./shopping.ts", { eager: true });
type Registered = { isPublic?: boolean; isInternal?: boolean; exportArgs: () => string; exportReturns: () => string };
const functions = Object.entries(modules["./shopping.ts"]).filter(([, f]) => (f as Registered).isPublic || (f as Registered).isInternal) as [string, Registered][];

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  // Whatever a test did: no log holds a word of an Item.
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/-word|milk|bread/i);
  vi.useRealTimers();
});

describe("every function of the Shopping List", () => {
  it("is in the table above, and is public", () => {
    expect(functions.map(([name]) => name).sort()).toEqual([...new Set(Object.keys(CALLS).map((name) => name.split(",")[0]))].sort());
    expect(functions.filter(([, f]) => !f.isPublic)).toEqual([]);
  });

  // Convex puts the whole value in the log when a validator refuses it.
  it("gives Convex no name or amount to check, going in or out", () => {
    for (const [name, f] of functions) {
      expect([name, f.exportReturns()]).toEqual([name, "null"]);
      const args = JSON.parse(f.exportArgs()) as { type: string; value?: object };
      if (args.type !== "any") expect([name, Object.keys(args.value!).filter((arg) => !["itemId", "itemIds", "version", "listedAt", "got", "gotAt", "aisle", "before", "isLeftOut", "came", "meals"].includes(arg))]).toEqual([name, []]);
    }
  });

  for (const [name, fn] of Object.entries(CALLS)) {
    describe(name, () => {
      it("does its part for each Member at Act, a Parent's own Access whatever a row says", async () => {
        for (const [person, expected] of [["pat", fn.parent], ["alex", fn.parent], ["sam", fn.child]] as const) {
          const f = await family();
          expect([person, await said(fn.call(f.as[person], f.items))]).toEqual([person, expected]);
        }
      });

      it("gives a Child what their Access is", async () => {
        for (const [level, expected] of [["off", "refused: No Access to Food"], ["see", fn.see], ["suggest", fn.suggest]] as const) {
          const f = await family();
          await setAccess(f, { kind: "member", memberId: f.ids.sam }, level);
          const before = await everything(f);
          expect([level, await said(fn.call(f.as.sam, f.items))]).toEqual([level, name === "isShown" && level === "off" ? "false" : expected]);
          if (expected !== "proposed") expect(await everything(f)).toBe(before);
        }
      });

      it("does nothing for a removed Member, a stranger or someone signed out", async () => {
        const f = await family();
        const before = await everything(f);
        for (const who of NOBODY) expect([who, await said(fn.call(f.as[who], f.items))]).toEqual([who, "refused: Not signed in, or not a Member of this Family"]);
        expect(await everything(f)).toBe(before);
      });

      it("does nothing for an Agent until a Parent gives it Access, and then what the level says", async () => {
        for (const kind of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
          for (const level of ["none", ...ACCESS_LEVELS] as const) {
            const f = await family();
            const memberId = kind === "parentsAgent" ? f.ids.pat : f.ids.sam;
            if (level !== "none") await setAccess(f, kind === "familyAgent" ? { kind } : { kind: "agent", memberId }, level);
            const before = await everything(f);
            const asked = f.t.run(async (ctx) => await fn.core(ctx, kind === "familyAgent" ? { kind } : { kind: "agent", member: (await ctx.db.get("members", memberId))! }, f.items));
            const isOff = level === "none" || level === "off";
            const expected = isOff ? (name === "isShown" ? "false" : "refused: No Access to Food") : level === "act" ? fn[kind] : fn[level];
            expect([kind, level, await said(asked)]).toEqual([kind, level, expected]);
            // At Act it asks for the Item again, which its row keeps (askedAgain in shoppingRules.ts).
            if (READS.includes(name) || (expected === "already" && level !== "act") || expected.startsWith("refused")) expect(await everything(f)).toBe(before);
          }
        }
      });
    });
  }

  it("refuses alike an id that is none, one of another table and one of an Item that is no more", async () => {
    const f = await family();
    await f.t.run(async (ctx) => await ctx.db.delete("shoppingItems", f.items.plums));
    for (const itemId of ["no such id", f.ids.pat, f.items.plums]) {
      expect(await refusal(f.as.pat.mutation(api.shopping.change, { itemId, version: 1, name: "Milk" }))).toBe(NOT_ON_THE_LIST);
      expect(await refusal(f.as.pat.mutation(api.shopping.takeOff, { itemId, version: 1 }))).toBe(NOT_ON_THE_LIST);
      expect(await tick(f, "pat", itemId)).toEqual({ status: "gone" });
      expect(await f.as.pat.mutation(api.shopping.done, { itemIds: [itemId] })).toEqual({ left: 0 });
    }
  });

  it("never repeats what was sent, whatever is wrong with it", async () => {
    const f = await family();
    const run = async (name: "add" | "change", args: unknown) => await refusal(f.as.pat.mutation(api.shopping[name] as typeof api.shopping.add, args as { name: string }));
    const wrong = [[], { name: ["Milk"] }, { name: "Milk".repeat(50) }, { name: "Bread", amount: "Milk".repeat(50) }, { name: "Bread", amount: { of: "Milk" } }];
    for (const args of wrong) expect(await run("add", args)).not.toMatch(/milk|bread|no refusal/i);
    for (const args of wrong) expect(await run("change", { itemId: f.items.plums, version: 1, ...args })).not.toMatch(/milk|bread|no refusal/i);
    for (const args of [{}, { items: "Milk" }, ...wrong.map((one) => ({ items: [{ name: "Tea" }, one] }))]) expect(await refusal(f.as.pat.mutation(api.shopping.bringIn, args as never))).not.toMatch(/milk|bread|no refusal/i);
    expect(await refusal(f.as.pat.mutation(api.shopping.change, { itemId: f.items.plums, version: 1, name: "Tea", aisle: "Milk" } as never))).toBe("There is no such Aisle");
    expect(await names(f)).toEqual(["Plums-word", "Sultanas-word"]);
    for (const args of [{ name: "Milk" }, { name: "Milk", itemId: f.items.plums }, { name: "Milk", itemId: 7, version: 1 }]) expect(await run("change", args)).not.toMatch(/milk|no refusal/i);
  });
});

// --- What the Family does. -------------------------------------------------------

describe("the list", () => {
  it("shows what is to buy in the order it was put on, and what was got with who got it, the newest first", async () => {
    const f = await family();
    await put(f, "Milk", { listedAt: NOW - 2500, amount: "2 liters", byAgent: true });
    await put(f, "Bread", { status: "got", gotAt: NOW - 100, gotBy: f.ids.sam, timesBought: 4 });
    await put(f, "Yesterday's", { status: "got", gotAt: NOW - GOT_SHOWN_MS });
    await put(f, "Gone", { status: "away" });
    await put(f, "Of a later version", { status: "next week" });
    const { open, got, ...rest } = await list(f, "sam");
    expect(rest).toEqual({ add: "allow", mayTick: true });
    expect(open).toEqual([
      { _id: f.items.plums, version: 1, name: "Plums-word", listedAt: NOW - 3000, addedBy: { _id: f.ids.pat, name: "Pat" }, byAgent: false, aisle: "other", mayChange: false },
      { _id: expect.any(String), version: 1, name: "Milk", amount: "2 liters", listedAt: NOW - 2500, byAgent: true, aisle: "dairy", mayChange: false },
      expect.objectContaining({ name: "Sultanas-word", addedBy: { _id: f.ids.sam, name: "Sam" }, mayChange: true }),
    ]);
    expect(got.map((item) => [item.name, item.gotBy?.name, item.gotAt])).toEqual([["Bread", "Sam", NOW - 100], ["Garlic-word", "Alex", NOW - 500]]);
    expect((await list(f, "alex")).open.every((item) => item.mayChange)).toBe(true);
  });

  it("says what each level may do, so that the page offers no more", async () => {
    const f = await family();
    for (const [level, add] of [["see", "refuse"], ["suggest", "propose"], ["act", "allow"]] as const) {
      await setAccess(f, { kind: "member", memberId: f.ids.sam }, level);
      const shown = await list(f, "sam");
      expect([shown.add, shown.mayTick, shown.open.some((item) => item.mayChange)]).toEqual([add, level === "act", level === "act"]);
    }
  });
});

describe("adding", () => {
  it("keeps one line for one thing, however it is typed", async () => {
    const f = await everybody();
    expect(await add(f, "pat", " Oat   milk ", "2 liters")).toEqual({ status: "applied", aisle: "dairy" });
    expect(await add(f, "sam", "OAT MILK", "one")).toEqual({ status: "already" });
    expect(await rows(f)).toMatchObject([{ name: "Oat milk", amount: "2 liters", addedBy: f.ids.pat, version: 1, listedAt: JUST_NOW }]);
  });

  it("gives the typed amount to an Item that has none, from whoever may change it, and else says that it did not", async () => {
    const f = await family();
    expect(await add(f, "alex", "PLUMS-word", "2 bags")).toEqual({ status: "amended" });
    expect((await rows(f))[0]).toMatchObject({ _id: f.items.plums, name: "Plums-word", amount: "2 bags", addedBy: f.ids.pat, listedAt: NOW - 3000, version: 2 });
    // It is another thing to look for now: a tick from before is not for it.
    expect(await tick(f, "pat", f.items.plums)).toEqual({ status: "changed" });
    expect(await add(f, "pat", "Plums-word", "3 bags")).toEqual({ status: "already" });
    expect(await add(f, "sam", "Sultanas-word", "a box")).toEqual({ status: "amended" });
    await put(f, "Milk", { addedBy: f.ids.pat });
    expect(await add(f, "sam", "Milk", "2 liters")).toEqual({ status: "already" });
    expect((await rows(f)).at(-1)).not.toHaveProperty("amount");
    const before = await everything(f);
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
    expect(await add(f, "sam", "Milk", "2 liters")).toEqual({ status: "already" });
    expect(await waiting(f)).toEqual([]);
    expect(await rows(f)).toEqual(JSON.parse(before)[0]);
  });

  it("keeps one line when two people add it in the same second", async () => {
    const f = await everybody();
    const answers = await Promise.all([add(f, "pat", "Milk"), add(f, "sam", "milk"), add(f, "alex", "MILK")]);
    expect(answers.map((a) => a.status).sort()).toEqual(["already", "already", "applied"]);
    expect(await rows(f)).toHaveLength(1);
  });

  it("puts what was got or left the list on it again: the same row, last on the list, as it is typed now", async () => {
    const f = await family();
    await put(f, "Milk", { status: "away", amount: "2 liters", addedBy: f.ids.pat, gotAt: NOW - 9 * GOT_SHOWN_MS, gotBy: f.ids.alex, timesBought: 7, version: 4, byAgent: true });
    expect(await add(f, "sam", "milk")).toEqual({ status: "applied", aisle: "dairy" });
    expect(await add(f, "sam", "garlic-word", "a string")).toEqual({ status: "applied", aisle: "other" });
    const [, , garlic, milk] = await rows(f);
    expect(garlic).toMatchObject({ _id: f.items.garlic, name: "garlic-word", amount: "a string", status: "open", addedBy: f.ids.sam, version: 2, timesBought: 1 });
    expect(milk).toEqual({ _id: milk._id, _creationTime: milk._creationTime, name: "milk", words: "milk", status: "open", listedAt: JUST_NOW, addedBy: f.ids.sam, timesBought: 7, version: 5 });
    expect((await names(f)).slice(0, 2)).toEqual(["Plums-word", "Sultanas-word"]);
  });

  it(`stops at ${MAX_OPEN_ITEMS} on the list, for a Proposal too, but an Undo always finds room`, async () => {
    const f = await everybody();
    const got = await put(f, "Milk", { status: "got", gotAt: NOW, timesBought: 1 });
    for (let i = 0; i < MAX_OPEN_ITEMS - 1; i++) await put(f, `Item ${i}`);
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
    const full = `The Shopping List has ${MAX_OPEN_ITEMS} Items, which is the most. Take some off first`;
    // Asked while there was room, and full when a Parent says yes.
    expect(await add(f, "sam", "Asked for")).toEqual({ status: "proposed" });
    expect(await add(f, "pat", "One more")).toEqual({ status: "applied", aisle: "other" });
    expect(await refusal(decide(f))).toBe(full);
    expect(await refusal(add(f, "pat", "And one"))).toBe(full);
    expect(await refusal(add(f, "sam", "And one"))).toBe(full);
    expect(await refusal(add(f, "pat", "Milk"))).toBe(full);
    expect(await add(f, "pat", "item 7")).toEqual({ status: "already" });
    expect(await tick(f, "pat", got, 1, false)).toEqual({ status: "applied" });
    expect((await list(f)).open).toHaveLength(MAX_OPEN_ITEMS + 1);
  });

  it(`forgets what left the list longest ago when there are ${MAX_ITEMS}`, async () => {
    const f = await everybody();
    for (let i = 0; i < MAX_ITEMS; i++) await put(f, `Item ${i}`, { status: i === 1 ? "open" : "away", listedAt: i });
    await add(f, "pat", "One more");
    const left = await rows(f);
    expect(left).toHaveLength(MAX_ITEMS);
    expect(left.slice(0, 2).map((row) => row.name)).toEqual(["Item 1", "Item 2"]);
  });
});

describe("a tick", () => {
  it("says who got it and when, counts it, and is no change that another phone must know of", async () => {
    const f = await family();
    expect(await tick(f, "sam", f.items.plums)).toMatchObject({ status: "applied" });
    expect((await rows(f))[0]).toMatchObject({ status: "got", gotAt: JUST_NOW, gotBy: f.ids.sam, timesBought: 1, version: 1 });
    // Both had it in their hand: whoever was first stays.
    expect(await tick(f, "alex", f.items.plums)).toEqual({ status: "applied" });
    expect((await rows(f))[0]).toMatchObject({ gotBy: f.ids.sam, timesBought: 1 });
    expect(await tick(f, "sam", f.items.plums, 1, false)).toEqual({ status: "applied" });
    const back = (await rows(f))[0];
    expect(back).toMatchObject({ status: "open", timesBought: 0, version: 1, listedAt: NOW - 3000 });
    expect(back).not.toHaveProperty("gotBy");
  });

  it("is named only to whoever set it, and what names it takes back no tick of somebody else", async () => {
    const f = await family();
    const undo = async (who: Person, gotAt: number | undefined) => await f.as[who].mutation(api.shopping.tick, { itemId: f.items.plums, version: 1, got: false, gotAt });
    const sams = await tick(f, "sam", f.items.plums);
    expect(sams).toEqual({ status: "applied", gotAt: (await rows(f))[0].gotAt });
    expect(await tick(f, "alex", f.items.plums)).toEqual({ status: "applied" });
    // Alex puts it back and gets it again: Sam's own tick is no more.
    vi.setSystemTime(NOW + 1000);
    expect(await tick(f, "alex", f.items.plums, 1, false)).toEqual({ status: "applied" });
    const alexs = await tick(f, "alex", f.items.plums);
    const before = await everything(f);
    expect(await undo("sam", sams.gotAt)).toEqual({ status: "changed" });
    expect(await everything(f)).toBe(before);
    expect(await undo("alex", alexs.gotAt)).toEqual({ status: "applied" });
    expect(await undo("sam", sams.gotAt)).toEqual({ status: "applied" });
    expect(await names(f)).toContain("Plums-word");
  });

  it("that comes late leaves alone what was put on the list again since", async () => {
    const f = await family();
    await tick(f, "pat", f.items.plums);
    await add(f, "sam", "Plums-word");
    expect(await tick(f, "alex", f.items.plums)).toEqual({ status: "changed" });
    expect(await names(f)).toContain("Plums-word");
  });

  it("that comes late leaves alone what somebody wants more of since", async () => {
    const f = await family();
    await f.as.pat.mutation(api.shopping.change, { itemId: f.items.plums, version: 1, name: "Plums-word", amount: "3 bags" });
    expect(await tick(f, "alex", f.items.plums)).toEqual({ status: "changed" });
    expect(await tick(f, "alex", f.items.plums, 2)).toMatchObject({ status: "applied" });
  });

  it("taken back brings an Item back at its place, also after somebody was done shopping", async () => {
    const f = await family();
    await tick(f, "pat", f.items.plums);
    await f.as.alex.mutation(api.shopping.done, { itemIds: [f.items.plums] });
    expect(await tick(f, "pat", f.items.plums, 1, false)).toEqual({ status: "applied" });
    expect(await names(f)).toEqual(["Plums-word", "Sultanas-word"]);
  });
});

describe("done shopping", () => {
  it("takes what the page showed as Got off the list, and nothing that is to buy", async () => {
    const f = await family();
    const late = await put(f, "Milk", { status: "got", gotAt: NOW, gotBy: f.ids.sam });
    expect(await f.as.pat.mutation(api.shopping.done, { itemIds: [f.items.garlic, f.items.plums, f.items.garlic] })).toEqual({ left: 1 });
    expect((await list(f)).got.map((item) => item._id)).toEqual([late]);
    expect(await names(f)).toEqual(["Plums-word", "Sultanas-word"]);
    expect((await rows(f)).find((row) => row._id === f.items.garlic)).toMatchObject({ status: "away", version: 1, timesBought: 1 });
  });
});

describe("a change", () => {
  const change = async (f: Food, who: Person, itemId: string, name: string, amount?: string, version = 1) => await f.as[who].mutation(api.shopping.change, { itemId, version, name, amount });

  it("keeps the place and who added it, and makes one of the page's Items an old one", async () => {
    const f = await family();
    await change(f, "alex", f.items.plums, "Plums-word", "a bag");
    expect((await rows(f))[0]).toMatchObject({ _id: f.items.plums, amount: "a bag", addedBy: f.ids.pat, listedAt: NOW - 3000, version: 2 });
    expect(await refusal(change(f, "pat", f.items.plums, "Plums-word", "two bags"))).toBe(CHANGED_SINCE);
    expect(await refusal(f.as.pat.mutation(api.shopping.takeOff, { itemId: f.items.plums, version: 1 }))).toBe(CHANGED_SINCE);
    expect((await rows(f))[0].amount).toBe("a bag");
    // Without an amount it has none.
    await change(f, "pat", f.items.plums, "Plums-word", undefined, 2);
    expect((await rows(f))[0]).not.toHaveProperty("amount");
  });

  it("does not make two lines of one thing", async () => {
    const f = await family();
    expect(await refusal(change(f, "pat", f.items.plums, "SULTANAS-word"))).toBe(ON_IT_ALREADY);
    // Its own name in another way is no other thing.
    await change(f, "pat", f.items.plums, "PLUMS-word");
    expect(await names(f)).toEqual(["PLUMS-word", "Sultanas-word"]);
  });

  it("to another name gives a slip of the thumb that name", async () => {
    const f = await family();
    await change(f, "pat", f.items.plums, "Milk");
    expect((await rows(f)).map((row) => [row.name, row.status])).toEqual([["Milk", "open"], ["Sultanas-word", "open"], ["Garlic-word", "got"]]);
  });

  it("to another name keeps what was bought before for the next time, and counts nothing of it for the other", async () => {
    const f = await family();
    const bread = await put(f, "Bread", { timesBought: 5, listedAt: NOW - 2500, addedBy: f.ids.sam });
    await change(f, "pat", bread, "Milk");
    expect((await rows(f)).slice(-2)).toMatchObject([
      { _id: bread, name: "Bread", status: "away", timesBought: 5, version: 2 },
      { name: "Milk", status: "open", timesBought: 0, listedAt: NOW - 2500, addedBy: f.ids.sam },
    ]);
    // And the other way about, into the row that is there.
    const milk = (await rows(f)).at(-1)!;
    await change(f, "pat", milk._id, "bread");
    expect((await rows(f)).filter((row) => row.words === "bread" || row.words === "milk")).toMatchObject([{ _id: bread, name: "bread", status: "open", timesBought: 5, version: 3, listedAt: NOW - 2500 }]);
  });

  it("is refused for what is Got or left the list", async () => {
    const f = await family();
    expect(await refusal(change(f, "pat", f.items.garlic, "Milk"))).toBe(NOT_ON_THE_LIST);
    expect(await refusal(f.as.pat.mutation(api.shopping.takeOff, { itemId: f.items.garlic, version: 1 }))).toBe(NOT_ON_THE_LIST);
  });
});

describe("a Proposal", () => {
  const atSuggest = async () => {
    const f = await family();
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
    return f;
  };

  it("to add says what and how much, and a yes puts it on for whoever asked", async () => {
    const f = await atSuggest();
    expect(await add(f, "sam", "Milk", "2 liters")).toEqual({ status: "proposed" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Put Milk (2 liters) on the Shopping List"]);
    await decide(f);
    expect((await rows(f)).at(-1)).toMatchObject({ name: "Milk", amount: "2 liters", addedBy: f.ids.sam });
  });

  it("to add what somebody put on the list since makes no second line", async () => {
    const f = await atSuggest();
    await add(f, "sam", "Milk");
    await add(f, "pat", "milk", "3 liters");
    await decide(f);
    expect((await rows(f)).filter((row) => row.words === "milk")).toMatchObject([{ name: "milk", amount: "3 liters" }]);
  });

  it("to add with an amount gives that to an Item that somebody put on the list since without one", async () => {
    const f = await atSuggest();
    await add(f, "sam", "Milk", "2 liters");
    await put(f, "milk", { addedBy: f.ids.pat, listedAt: NOW - 4000 });
    await decide(f);
    expect((await rows(f)).filter((row) => row.words === "milk")).toMatchObject([{ name: "milk", amount: "2 liters", addedBy: f.ids.pat, listedAt: NOW - 4000, version: 2 }]);
  });

  it("to add tells the Parent who says yes what the list holds of that thing, and nothing when it is new", async () => {
    const f = await atSuggest();
    await put(f, "Lemon", { amount: "1", addedBy: f.ids.pat });
    await add(f, "sam", "lemons", "2");
    // The words are not the same, so these are two Items (ADR-0015).
    expect(await decide(f)).toBe("The Shopping List has Lemon (1) and lemons (2) now.");
    expect((await list(f)).open.map(({ name }) => name).slice(-2).sort()).toEqual(["Lemon", "lemons"]);

    // Somebody else was quicker with the same words.
    await add(f, "sam", "Milk", "2 liters");
    await add(f, "sam", "Bread", "a loaf");
    await put(f, "milk", { amount: "3 liters", addedBy: f.ids.pat });
    await put(f, "Bread", { addedBy: f.ids.pat });
    expect(await decide(f)).toBe("The Shopping List has milk (3 liters) already, and that stays as it is.");
    expect(await decide(f)).toBe("The Shopping List had Bread without an amount, and has Bread (a loaf) now.");

    await add(f, "sam", "Tea");
    expect(await decide(f)).toBeNull();
    await add(f, "sam", "Rice");
    expect(await decide(f, false)).toBeNull();
    await f.as.sam.mutation(api.shopping.takeOff, { itemId: f.items.plums, version: 1, listedAt: NOW - 3000 });
    expect(await decide(f)).toBeNull();
  });

  it("to change or take off names both, and waits when the Item changed since", async () => {
    const f = await atSuggest();
    await f.as.sam.mutation(api.shopping.change, { itemId: f.items.plums, version: 1, name: "Plums-word", amount: "a bag" });
    expect((await waiting(f))[0].summary).toBe("Change Plums-word on the Shopping List to Plums-word (a bag)");
    await decide(f);
    expect((await rows(f))[0]).toMatchObject({ amount: "a bag", addedBy: f.ids.pat });
    await f.as.sam.mutation(api.shopping.takeOff, { itemId: f.items.plums, version: 2, listedAt: NOW - 3000 });
    expect((await waiting(f))[0].summary).toBe("Take Plums-word (a bag) off the Shopping List");
    await f.as.pat.mutation(api.shopping.change, { itemId: f.items.plums, version: 2, name: "Plums-word" });
    expect(await refusal(decide(f))).toBe(CHANGED_SINCE);
    expect(await waiting(f)).toHaveLength(1);
    await decide(f, false);
    expect(await names(f)).toContain("Plums-word");
  });

  it("to give an Item the name of another one is refused at once", async () => {
    const f = await atSuggest();
    const asked = f.as.sam.mutation(api.shopping.change, { itemId: f.items.plums, version: 1, name: "Sultanas-word" });
    expect(await refusal(asked)).toBe(ON_IT_ALREADY);
    expect(await waiting(f)).toEqual([]);
  });
});

describe("an Aisle", () => {
  const give = async (f: Family, who: Person, itemId: string, name: string, aisle: "frozen" | "other", version = 1) => await f.as[who].mutation(api.shopping.change, { itemId, version, name, aisle });
  const where = async (f: Family) => Object.fromEntries((await list(f)).open.map(({ name, aisle }) => [name, aisle]));

  it("is known by the words, and is where somebody put the thing the next time too", async () => {
    const f = await everybody();
    expect(await add(f, "pat", "Milk")).toEqual({ status: "applied", aisle: "dairy" });
    expect(await add(f, "pat", "Oat cakes")).toEqual({ status: "applied", aisle: "other" });
    const [milk, cakes] = await rows(f);
    // Nothing is written of what the words say.
    expect(milk).not.toHaveProperty("aisle");
    await give(f, "pat", milk._id, "Milk", "other");
    await give(f, "pat", cakes._id, "Oat cakes", "frozen");
    expect(await where(f)).toEqual({ Milk: "other", "Oat cakes": "frozen" });
    await tick(f, "alex", cakes._id);
    await f.as.alex.mutation(api.shopping.done, { itemIds: [cakes._id] });
    expect(await add(f, "sam", "oat CAKES")).toEqual({ status: "applied", aisle: "frozen" });
    // Milk was never bought.
    await f.as.pat.mutation(api.shopping.takeOff, { itemId: milk._id, version: 1, listedAt: milk.listedAt });
    expect(await add(f, "sam", "Milk")).toEqual({ status: "applied", aisle: "other" });
  });

  it("alone is no change that makes a tick late, and with an amount it is", async () => {
    const f = await family();
    await give(f, "pat", f.items.plums, "Plums-word", "frozen");
    expect((await rows(f))[0]).toMatchObject({ version: 1, aisle: "frozen", addedBy: f.ids.pat, listedAt: NOW - 3000 });
    expect(await tick(f, "alex", f.items.plums)).toMatchObject({ status: "applied" });
    await tick(f, "alex", f.items.plums, 1, false);
    await f.as.pat.mutation(api.shopping.change, { itemId: f.items.plums, version: 1, name: "Plums-word", amount: "a bag", aisle: "other" });
    expect((await rows(f))[0]).toMatchObject({ version: 2, aisle: "other", amount: "a bag" });
    expect(await refusal(give(f, "pat", f.items.plums, "Plums-word", "frozen"))).toBe(CHANGED_SINCE);
  });

  it("does not go along to another name, which has its own", async () => {
    const f = await family();
    await give(f, "pat", f.items.plums, "Plums-word", "frozen");
    await f.as.pat.mutation(api.shopping.change, { itemId: f.items.plums, version: 1, name: "Milk" });
    expect(await where(f)).toEqual({ Milk: "dairy", "Sultanas-word": "other" });
    await f.as.pat.mutation(api.shopping.change, { itemId: f.items.plums, version: 2, name: "Bread", aisle: "frozen" });
    expect(await where(f)).toEqual({ Bread: "frozen", "Sultanas-word": "other" });
  });

  it("for somebody else's Item waits for a Parent when a Child asks, and says which", async () => {
    const f = await family();
    expect(await give(f, "sam", f.items.sultanas, "Sultanas-word", "frozen")).toEqual({ status: "applied" });
    expect(await give(f, "sam", f.items.plums, "Plums-word", "frozen")).toMatchObject({ status: "proposed" });
    expect((await waiting(f))[0].summary).toBe("Put Plums-word under Frozen on the Shopping List");
    await decide(f);
    await f.as.sam.mutation(api.shopping.change, { itemId: f.items.plums, version: 1, name: "Plums-word", amount: "a bag", aisle: "other" });
    expect((await waiting(f))[0].summary).toBe("Change Plums-word on the Shopping List to Plums-word (a bag), under Other");
    expect(await where(f)).toEqual({ "Plums-word": "frozen", "Sultanas-word": "frozen" });
  });
});

describe("the order of the Aisles", () => {
  const order = async (f: Family, who: Person = "pat") => await f.as[who].query(api.shopping.aisles, {});
  const move = async (f: Family, who: Person, aisle: string, before?: string) => await f.as[who].mutation(api.shopping.orderAisles, { aisle, before });

  it("is one for the Family, which a Parent changes, and nothing is kept of it before", async () => {
    const f = await everybody();
    expect(await order(f)).toEqual({ order: FIRST_ORDER, mayOrder: true });
    expect(await order(f, "sam")).toEqual({ order: FIRST_ORDER, mayOrder: false });
    await move(f, "pat", "frozen", "produce");
    expect((await order(f, "sam")).order).toEqual(["frozen", ...FIRST_ORDER.filter((a) => a !== "frozen")]);
    await move(f, "alex", "produce");
    expect((await order(f)).order.at(-1)).toBe("produce");
    expect(await f.t.run(async (ctx) => await ctx.db.query("foodSettings").collect())).toHaveLength(1);
  });

  it("has what both Parents asked for when they order at the same time, the first time too", async () => {
    const f = await everybody();
    await Promise.all([move(f, "pat", "frozen", "produce"), move(f, "alex", "drinks", "bakery")]);
    expect((await order(f)).order.slice(0, 4)).toEqual(["frozen", "produce", "drinks", "bakery"]);
    expect(await f.t.run(async (ctx) => await ctx.db.query("foodSettings").collect())).toHaveLength(1);
  });

  it("waits for a Parent when a Child asks", async () => {
    const f = await everybody();
    expect(await move(f, "sam", "frozen", "produce")).toMatchObject({ status: "proposed" });
    expect(await move(f, "sam", "bakery")).toMatchObject({ status: "proposed" });
    expect((await waiting(f)).map((p) => p.summary).sort()).toEqual(["Put Bread last on the Shopping List", "Put Frozen before Fruit and vegetables on the Shopping List"]);
    expect((await order(f)).order).toEqual(FIRST_ORDER);
    // Somebody else moved another one meanwhile, which stays.
    await move(f, "pat", "drinks", "produce");
    for (const { _id: proposalId } of await waiting(f)) await f.as.pat.mutation(api.proposals.decide, { proposalId, approve: true });
    const now = (await order(f)).order;
    expect([now.slice(0, 3), now.at(-1)]).toEqual([["drinks", "frozen", "produce"], "bakery"]);
  });
});

describe("what is offered again", () => {
  const DAY = GOT_SHOWN_MS;
  const again = async (f: Family, who: Person = "pat") => await f.as[who].query(api.shopping.again, {});
  const offered = async (f: Family, who: Person = "pat") => (await again(f, who)).often;

  it("is what was bought often, with the last amount, and not what is on the list", async () => {
    const f = await family();
    const milk = await put(f, "Milk", { status: "away", timesBought: 9, amount: "2 liters", addedBy: f.ids.pat });
    await put(f, "Bread", { status: "got", gotAt: NOW - 2 * DAY, timesBought: 4, addedBy: f.ids.sam });
    await put(f, "Tea", { timesBought: 8 });
    await put(f, "Tape", { status: "away", timesBought: 2 });
    await put(f, "Skates", { status: "away", timesBought: 5, listedAt: NOW - 100 * DAY });
    expect(await offered(f)).toEqual([
      { _id: milk, name: "Milk", amount: "2 liters", mayLeaveOut: true },
      expect.objectContaining({ name: "Bread", mayLeaveOut: true }),
    ]);
    expect((await offered(f, "sam")).map(({ mayLeaveOut }) => mayLeaveOut)).toEqual([false, true]);
    await add(f, "sam", "milk");
    expect((await offered(f)).map(({ name }) => name)).toEqual(["Bread"]);
  });

  it("is never again what somebody left out, however often it is bought, until they want it back", async () => {
    const f = await family();
    const milk = await put(f, "Milk", { status: "away", timesBought: 9 });
    const leave = async (isLeftOut: boolean) => await f.as.pat.mutation(api.shopping.leaveOut, { itemId: milk, isLeftOut });
    expect(await leave(true)).toEqual({ status: "applied" });
    // Nobody undoes with it what somebody else did.
    expect(await f.as.alex.mutation(api.shopping.leaveOut, { itemId: milk, isLeftOut: true })).toEqual({ status: "already" });
    expect(await offered(f)).toEqual([]);
    await add(f, "pat", "Milk");
    const version = (await rows(f)).at(-1)!.version;
    await tick(f, "pat", milk, version);
    await f.as.pat.mutation(api.shopping.done, { itemIds: [milk] });
    expect((await rows(f)).at(-1)).toMatchObject({ timesBought: 10, status: "away", version });
    expect(await offered(f)).toEqual([]);
    // Whoever may want it back finds it, also a year later.
    expect((await again(f)).leftOut).toEqual([{ _id: milk, name: "Milk", mayLeaveOut: true }]);
    await f.t.run(async (ctx) => await ctx.db.patch("shoppingItems", milk, { listedAt: NOW - 400 * DAY }));
    expect((await again(f)).leftOut).toHaveLength(1);
    expect((await again(f, "sam")).leftOut).toEqual([]);
    await f.t.run(async (ctx) => await ctx.db.patch("shoppingItems", milk, { listedAt: NOW }));
    expect(await leave(false)).toEqual({ status: "applied" });
    expect(await leave(false)).toEqual({ status: "already" });
    expect((await again(f)).leftOut).toEqual([]);
    expect((await offered(f)).map(({ name }) => name)).toEqual(["Milk"]);
    expect((await rows(f)).at(-1)).not.toHaveProperty("isLeftOut");
    await f.t.run(async (ctx) => await ctx.db.delete("shoppingItems", milk));
    expect(await leave(true)).toEqual({ status: "gone" });
    expect(await lines(f)).toEqual([]);
  });
});

describe("a pasted list", () => {
  const paste = async (f: Family, who: Person, ...items: { name: string; amount?: string }[]) => await f.as[who].mutation(api.shopping.bringIn, { items });
  const back = async (f: Family, who: Person, came: { itemId: string; version: number }[]) => await f.as[who].mutation(api.shopping.takeBack, { came });

  it("comes in at once and in its order, one line for one thing, and what is on the list stays as it is", async () => {
    const f = await family();
    const tea = await put(f, "Tea", { status: "away", timesBought: 5, version: 4, aisle: "drinks" });
    const said = await paste(f, "sam", { name: "Milk", amount: "2 l" }, { name: "plums-WORD", amount: "9" }, { name: "TEA" }, { name: "milk", amount: "4 l" }, { name: "Bread" });
    expect(said).toMatchObject({ there: 2, over: 0 });
    expect(said.came).toEqual([{ itemId: expect.any(String), version: 1 }, { itemId: tea, version: 5 }, { itemId: expect.any(String), version: 1 }].map((one) => ({ ...one, listedAt: JUST_NOW })));
    expect((await list(f)).open.map(({ name, amount, aisle }) => [name, amount, aisle])).toEqual([["Plums-word", undefined, "other"], ["Sultanas-word", undefined, "other"], ["Milk", "2 l", "dairy"], ["TEA", undefined, "drinks"], ["Bread", undefined, "bakery"]]);
    expect((await rows(f)).filter(({ addedBy }) => addedBy === f.ids.sam)).toHaveLength(4);
    // Sent twice, it adds nothing.
    expect(await paste(f, "sam", { name: "Milk" }, { name: "Tea" }, { name: "Bread" })).toEqual({ came: [], there: 3, amended: 0, over: 0, kept: [], meals: [] });
    expect(await lines(f)).toEqual([]);
  });

  it("brings its amount to what is on the list without one, as the field to add does, for whoever may change it", async () => {
    const f = await family();
    await put(f, "Milk", { amount: "2 liters", addedBy: f.ids.sam });
    const mine = [{ name: "sultanas-WORD", amount: "2 bags" }, { name: "Sultanas-word", amount: "9" }, { name: "Milk", amount: "9" }, { name: "Plums-word", amount: "9" }];
    const kept = [{ name: "Sultanas-word", there: "2 bags", amount: "9" }, { name: "Milk", there: "2 liters", amount: "9" }, { name: "Plums-word", amount: "9" }];
    expect(await paste(f, "sam", ...mine)).toEqual({ came: [], there: 3, amended: 1, over: 0, kept, meals: [] });
    // As it was typed first, in its place, of whoever put it there; and a new version for the new amount alone.
    expect((await rows(f)).filter(({ status }) => status === "open").map(({ name, amount, version, listedAt }) => [name, amount, version, listedAt])).toEqual([
      ["Plums-word", undefined, 1, expect.closeTo(NOW - 3000)],
      ["Sultanas-word", "2 bags", 2, expect.any(Number)],
      ["Milk", "2 liters", 1, expect.any(Number)],
    ]);
    expect(await paste(f, "sam", ...mine)).toMatchObject({ came: [], there: 4, amended: 0, over: 0 });
    expect(await paste(f, "alex", { name: "Plums-word", amount: "a bag" })).toMatchObject({ amended: 1 });
    expect((await rows(f))[0]).toMatchObject({ amount: "a bag", addedBy: f.ids.pat });
  });

  it(`stops at ${MAX_OPEN_ITEMS} on the list, and forgets the oldest rows for the new ones`, async () => {
    const f = await everybody();
    for (let i = 0; i < MAX_ITEMS; i++) await put(f, `Item ${i}`, { status: i < MAX_OPEN_ITEMS - 3 ? "open" : "away", listedAt: i });
    // Its row would be the first to go, and comes back instead.
    const first = `Item ${MAX_OPEN_ITEMS - 3}`;
    const said = await paste(f, "pat", { name: "A" }, { name: first }, { name: "B" }, { name: "C" }, { name: "Item 1" });
    expect([said.came.length, said.there, said.over]).toEqual([3, 1, 1]);
    const left = await rows(f);
    expect(left).toHaveLength(MAX_ITEMS);
    const has = (name: string) => left.some((row) => row.name === name);
    expect([first, `Item ${MAX_OPEN_ITEMS - 2}`, `Item ${MAX_OPEN_ITEMS - 1}`, `Item ${MAX_OPEN_ITEMS}`].map(has)).toEqual([true, false, false, true]);
    expect(await paste(f, "pat", { name: "C" })).toEqual({ came: [], there: 0, amended: 0, over: 1, kept: [], meals: [] });
  });

  it("is taken back by whoever brought it in, but for what somebody got, changed or put on again since", async () => {
    const f = await family();
    const tea = await put(f, "Tea", { status: "away", timesBought: 5 });
    const { came } = await paste(f, "sam", { name: "Milk" }, { name: "Tea" }, { name: "Bread" }, { name: "Rice" });
    const [, , bread, rice] = came;
    await tick(f, "pat", bread.itemId);
    await f.as.pat.mutation(api.shopping.change, { itemId: rice.itemId, version: 1, name: "Rice", amount: "2 bags" });
    expect(await back(f, "pat", came)).toMatchObject({ gone: 0, stays: 4 });
    expect(await back(f, "sam", came)).toMatchObject({ gone: 2, stays: 2 });
    expect(await names(f)).toEqual(["Plums-word", "Sultanas-word", "Rice"]);
    // Milk was never bought; tea was.
    expect((await rows(f)).map((row) => [row.name, row.status])).toEqual([["Plums-word", "open"], ["Sultanas-word", "open"], ["Garlic-word", "got"], ["Tea", "away"], ["Bread", "got"], ["Rice", "open"]]);
    expect((await rows(f)).find((row) => row._id === tea)).toMatchObject({ timesBought: 5 });
    expect(await back(f, "sam", came)).toMatchObject({ gone: 0, stays: 4 });
    expect(await lines(f)).toEqual(["Sam took 2 Items of a list off the Shopping List"]);
    expect(await refusal(back(f, "sam", Array.from({ length: MAX_OPEN_ITEMS + 1 }, () => came[0])))).toBe("Expected the ids of Items");
  });
});

// Whoever asks for a thing that is on the list reads that it is there, and counts on it.
describe("an Item that somebody asked for again since it came", () => {
  const back = async (f: Family, who: Person, came: { itemId: string; version: number; listedAt?: number }[]) => await f.as[who].mutation(api.shopping.takeBack, { came });
  const AGAIN: Record<string, (f: Food) => Promise<unknown>> = {
    "with the field to add": async (f) => expect(await add(f, "alex", "milk")).toEqual({ status: "already" }),
    "with an amount that it did not take": async (f) => expect(await add(f, "alex", "Milk", "9 l")).toEqual({ status: "already" }),
    "with a list or a Recipe": async (f) => expect(await f.as.alex.mutation(api.shopping.bringIn, { items: [{ name: "MILK" }] })).toMatchObject({ there: 1 }),
    "in one sentence to an Agent": async (f) => {
      await setAccess(f, { kind: "agent", memberId: f.ids.alex }, "act");
      await f.t.run(async (ctx) => await addItems(ctx, { kind: "agent", member: (await ctx.db.get("members", f.ids.alex))! }, { items: [{ name: "Milk" }] }));
    },
  };

  for (const [how, ask] of Object.entries(AGAIN)) {
    it(`stays when the list that brought it is taken back: ${how}`, async () => {
      const f = await family();
      const { came } = await f.as.sam.mutation(api.shopping.bringIn, { items: [{ name: "Milk", amount: "2 l" }, { name: "Bread" }] });
      const shown = (await list(f)).open.map(({ listedAt: _, ...item }) => item);
      await ask(f);
      // Nobody reads another list.
      expect((await list(f)).open.map(({ listedAt: _, ...item }) => item)).toEqual(shown);
      expect(await back(f, "sam", came)).toMatchObject({ gone: 1, stays: 1 });
      expect(await names(f)).toEqual(["Plums-word", "Sultanas-word", "Milk"]);
    });

    // In the shop somebody ticks what they see, often on a bad line.
    it(`is got with the tick that was on its way, and changed with the form that was open: ${how}`, async () => {
      const f = await family();
      const { came } = await f.as.sam.mutation(api.shopping.bringIn, { items: [{ name: "Milk", amount: "2 l" }] });
      const { itemId, version } = came[0];
      await ask(f);
      expect(await tick(f, "sam", itemId, version)).toMatchObject({ status: "applied", gotAt: expect.any(Number) });
      expect(await tick(f, "sam", itemId, version, false)).toEqual({ status: "applied" });
      await ask(f);
      expect(await f.as.pat.mutation(api.shopping.change, { itemId, version, name: "Milk", amount: "3 l" })).toMatchObject({ status: "applied" });
    });

    // Whoever asked reads that it is there, and would miss it at home.
    it(`stays when somebody who did not see that takes it off, or a Parent says yes to that: ${how}`, async () => {
      const f = await family();
      await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
      await add(f, "pat", "Milk", "2 l");
      const seen = async () => {
        const { _id: itemId, version, listedAt } = (await list(f)).open.find(({ name }) => name === "Milk")!;
        return { itemId, version, listedAt };
      };
      const before = await seen();
      expect(await f.as.sam.mutation(api.shopping.takeOff, before)).toMatchObject({ status: "proposed" });
      const [{ _id: proposalId }] = (await f.as.pat.query(api.proposals.pending, {})).entries;
      await ask(f);
      expect(await refusal(f.as.pat.mutation(api.shopping.takeOff, before))).toBe(ASKED_SINCE);
      expect(await refusal(f.as.pat.mutation(api.proposals.decide, { proposalId, approve: true }))).toBe(ASKED_SINCE);
      expect(await names(f)).toContain("Milk");
      expect(await f.as.pat.mutation(api.shopping.takeOff, await seen())).toEqual({ status: "applied" });
      expect(await names(f)).not.toContain("Milk");
    });
  }

  it("goes from an Agent's go only when nobody asked for it since the page showed it", async () => {
    const f = await family();
    for (const name of ["Milk", "Bread"]) await put(f, name, { addedBy: f.ids.sam, byAgent: true });
    const shown = (await list(f)).open.filter(({ byAgent }) => byAgent).map(({ _id, version, listedAt }) => ({ itemId: _id as string, version, listedAt }));
    await add(f, "alex", "milk");
    expect(await back(f, "pat", shown)).toMatchObject({ gone: 1, stays: 1 });
    expect(await names(f)).toEqual(["Plums-word", "Sultanas-word", "Milk"]);
  });

  // They do not say when they saw it, so nobody can tell whether somebody asked since.
  it("stays when a page from before that takes it off, or a Parent says yes to a Proposal from then", async () => {
    const f = await family();
    const { came } = await f.as.pat.mutation(api.shopping.bringIn, { items: [{ name: "Milk" }, { name: "Bread" }] });
    const before = came.map(({ itemId, version }) => ({ itemId, version }));
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
    await f.as.sam.mutation(api.shopping.takeOff, came[0]);
    await f.t.run(async (ctx) => {
      const [{ _id }] = await ctx.db.query("proposals").collect();
      await ctx.db.patch("proposals", _id, { args: JSON.stringify(before[0]) });
    });
    for (const who of ["pat", "sam"] as const) expect(await refusal(f.as[who].mutation(api.shopping.takeOff, before[0]))).toBe(OLD_PAGE);
    // Nothing of a list, also when the page knows it of one of them.
    expect(await refusal(back(f, "pat", [came[0], before[1]]))).toBe(OLD_PAGE);
    expect(await refusal(decide(f))).toBe(OLD_PROPOSAL);
    expect(await names(f)).toEqual(["Plums-word", "Sultanas-word", "Milk", "Bread"]);
    await decide(f, false);
    expect(await waiting(f)).toEqual([]);
    expect(await back(f, "pat", came)).toMatchObject({ gone: 2, stays: 0 });
  });

  it("stays too when a Parent said yes to the one that was asked for", async () => {
    const f = await family();
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
    expect([await add(f, "sam", "Milk"), await add(f, "sam", "Bread", "a loaf")]).toEqual([{ status: "proposed" }, { status: "proposed" }]);
    const { came } = await f.as.pat.mutation(api.shopping.bringIn, { items: [{ name: "Milk" }, { name: "Bread" }, { name: "Rice" }] });
    for (const { _id: proposalId } of await waiting(f)) await f.as.pat.mutation(api.proposals.decide, { proposalId, approve: true });
    expect(await back(f, "pat", came)).toMatchObject({ gone: 1, stays: 2 });
    expect((await list(f)).open.map(({ name, amount }) => [name, amount])).toEqual([["Plums-word", undefined], ["Sultanas-word", undefined], ["Milk", undefined], ["Bread", "a loaf"]]);
  });

  it("goes when nobody asked for it: a no of a Parent, a Suggest and a look change nothing", async () => {
    const f = await family();
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
    await add(f, "sam", "Milk");
    const { came } = await f.as.pat.mutation(api.shopping.bringIn, { items: [{ name: "Milk" }] });
    await decide(f, false);
    expect(await add(f, "sam", "Milk")).toEqual({ status: "already" });
    await list(f, "alex");
    expect(await back(f, "pat", came)).toMatchObject({ gone: 1, stays: 0 });
  });
});

describe("what an Agent put on the list", () => {
  it("is taken off in one go by whoever may take each off, but for what somebody got or changed since", async () => {
    const f = await family();
    const [milk, tea, bread, rice] = [
      await put(f, "Milk", { addedBy: f.ids.sam, byAgent: true }),
      await put(f, "Tea", { addedBy: f.ids.sam, byAgent: true, timesBought: 5 }),
      await put(f, "Bread", { addedBy: f.ids.sam, byAgent: true, version: 2 }),
      await put(f, "Rice", { addedBy: f.ids.pat, byAgent: true }),
    ];
    const back = async (who: Person, ...ids: string[]) => {
      const all = await rows(f);
      const came = ids.map((itemId) => ({ itemId, version: 1, listedAt: all.find(({ _id }) => _id === itemId)!.listedAt }));
      const { gone, stays } = await f.as[who].mutation(api.shopping.takeBack, { came });
      return { gone, stays };
    };
    // Sam's own Item is not of an Agent, and Robin, a Child, takes off nothing of Sam's.
    expect(await back("robin", milk, tea, rice)).toEqual({ gone: 0, stays: 3 });
    expect(await back("alex", milk, tea, bread, f.items.sultanas)).toEqual({ gone: 2, stays: 2 });
    expect(await names(f)).toEqual(["Plums-word", "Sultanas-word", "Bread", "Rice"]);
    expect(await back("sam", rice)).toEqual({ gone: 0, stays: 1 });
    expect(await back("alex", rice)).toEqual({ gone: 1, stays: 0 });
    await put(f, "Oil", { byAgent: true });
    expect(await back("pat", (await rows(f)).at(-1)!._id)).toEqual({ gone: 1, stays: 0 });
    expect(await lines(f)).toEqual(["Pat took 1 Item of the Family Agent off the Shopping List", "Alex took 1 Item of Pat's Agent off the Shopping List", "Alex took 2 Items of Sam's Agent off the Shopping List"]);
  });
});

// Each open phone asks for the list again at every tick, of anyone. The Members, the
// Access of the viewer, and the Items: nothing for the Aisles or for what is offered.
describe("what a tick costs each open phone", () => {
  const readsOf = async (f: Family, read: (ctx: MutationCtx, caller: Caller) => Promise<unknown>) =>
    await f.t.run(async (ctx) => {
      const caller: Caller = { kind: "member", member: (await ctx.db.get("members", f.ids.pat))! };
      const before = (await ctx.meta.getTransactionMetrics()).documentsRead.used;
      await read(ctx, caller);
      return (await ctx.meta.getTransactionMetrics()).documentsRead.used - before;
    });

  it("is one document for each Item on the list, and none more for its Aisle", async () => {
    const f = await everybody();
    const none = await readsOf(f, readList);
    for (let i = 0; i < 40; i++) await put(f, `Item ${i}`, { aisle: "frozen" });
    for (let i = 0; i < 60; i++) await put(f, `Gone ${i}`, { status: "away", timesBought: i % 6 });
    await f.as.pat.mutation(api.shopping.orderAisles, { aisle: "frozen", before: "meat" });
    expect([none, await readsOf(f, readList)]).toEqual([4, 44]);
    // Once when the page opens.
    expect(await readsOf(f, readAisles)).toBe(1);
    expect(await readsOf(f, readAgain)).toBe(30);
    // However many the Family bought often in all its time, or left out.
    for (let i = 0; i < 100; i++) await put(f, `Old ${i}`, { status: "away", timesBought: 9, isLeftOut: true });
    expect(await readsOf(f, readAgain)).toBe(100);
  });
});

describe("the Activity", () => {
  it("says what was taken off, and nothing of what people add, change or tick", async () => {
    const f = await family();
    await add(f, "sam", "Milk");
    await f.as.sam.mutation(api.shopping.change, { itemId: f.items.sultanas, version: 1, name: "Bread" });
    await tick(f, "sam", f.items.plums);
    await f.as.sam.mutation(api.shopping.done, { itemIds: [f.items.plums] });
    expect(await lines(f)).toEqual([]);
    await f.as.sam.mutation(api.shopping.takeOff, { itemId: f.items.sultanas, version: 2, listedAt: NOW - 2000 });
    expect(await lines(f)).toEqual(["Sam took Bread off the Shopping List"]);
  });

  it("says all that an Agent did, and an approved Proposal once", async () => {
    const f = await family();
    await setAccess(f, { kind: "agent", memberId: f.ids.pat }, "act");
    await f.t.run(async (ctx) => {
      const caller: Caller = { kind: "agent", member: (await ctx.db.get("members", f.ids.pat))! };
      await addItem(ctx, caller, { name: "Milk", amount: "2 liters" });
      await applyOrPropose(ctx, caller, "item.change", { itemId: f.items.sultanas, version: 1, name: "Bread" });
      await applyOrPropose(ctx, caller, "item.takeOff", { itemId: f.items.plums, version: 1, listedAt: NOW - 3000 });
      await applyOrPropose(ctx, caller, "item.change", { itemId: f.items.sultanas, version: 2, name: "Bread", aisle: "frozen" });
      await applyOrPropose(ctx, caller, "aisles.order", { aisle: "frozen" });
    });
    expect((await rows(f)).at(-1)).toMatchObject({ name: "Milk", addedBy: f.ids.pat, byAgent: true });
    await decide(f);
    expect((await lines(f)).reverse()).toEqual([
      "Pat set the Access of Pat's Agent in Food to Act",
      "Pat's Agent put Milk (2 liters) on the Shopping List",
      "Pat's Agent changed Sultanas-word on the Shopping List to Bread",
      expect.stringContaining("proposed in Food: Take Plums-word off the Shopping List"),
      "Pat's Agent put Bread under Frozen on the Shopping List",
      "Pat's Agent put Frozen last on the Shopping List",
      expect.stringContaining("Pat approved what"),
    ]);
  });
});

describe("a Member who leaves", () => {
  it("leaves what they put on the list there, without their name", async () => {
    const f = await family();
    await put(f, "Milk", { addedBy: f.ids.sam, byAgent: true, status: "got", gotAt: NOW, gotBy: f.ids.sam });
    await put(f, "Bread", { addedBy: f.ids.pat, byAgent: true, gotBy: f.ids.sam, status: "away" });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    const after = await rows(f);
    expect(JSON.stringify(after)).not.toContain(f.ids.sam);
    expect(after.map((row) => [row.name, row.addedBy, row.byAgent])).toEqual([["Plums-word", f.ids.pat, undefined], ["Sultanas-word", undefined, undefined], ["Garlic-word", f.ids.pat, undefined], ["Milk", undefined, undefined], ["Bread", f.ids.pat, true]]);
    expect(await names(f)).toEqual(["Plums-word", "Sultanas-word"]);
    // One who has nothing there changes nothing.
    await f.t.run(async (ctx) => await releaseItemsOf(ctx, f.ids.robin));
    expect(await rows(f)).toEqual(after);
  });
});
