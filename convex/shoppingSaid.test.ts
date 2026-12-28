// What one sentence to an Agent puts on the Shopping List (addItems in lib/shopping.ts):
// all of it at once, and what became of each Item. All Members and Items are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { Caller } from "./lib/access";
import type { AccessLevel } from "./lib/accessRules";
import { addItems, type SaidItem } from "./lib/shopping";
import { GOT_SHOWN_MS, MAX_OPEN_ITEMS, SAID_TWICE } from "./lib/shoppingRules";
import { wordsOf } from "./lib/taskRules";
import { describeActivity } from "../src/lib/activity";
import { everybody, NOW, refusal, type Family } from "./test.tasks";

type Row = Omit<Doc<"shoppingItems">, "_id" | "_creationTime">;
type Agent = "pat" | "sam";

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

const put = async ({ t }: Pick<Family, "t">, name: string, over: Partial<Row> = {}): Promise<Id<"shoppingItems">> =>
  await t.run(async (ctx) => await ctx.db.insert("shoppingItems", { name, words: wordsOf(name), status: "open", listedAt: NOW - 1000, timesBought: 0, version: 1, ...over }));

// The Agents of Pat, a Parent, and of Sam, a Child.
async function family(level: AccessLevel = "act") {
  const f = await everybody();
  for (const memberId of [f.ids.pat, f.ids.sam]) await f.as.pat.mutation(api.access.set, { subject: { kind: "agent", memberId }, area: "food", level });
  return f;
}
const say = async (f: Family, who: Agent, ...items: { name: string; amount?: string }[]): Promise<SaidItem[]> =>
  await f.t.run(async (ctx) => {
    const caller: Caller = { kind: "agent", member: (await ctx.db.get("members", f.ids[who]))! };
    return await addItems(ctx, caller, { items });
  });
const became = (said: SaidItem[]) => said.map(({ item, became, there }) => [item.name, became, ...(there ? [there.amount ?? "no amount"] : [])]);
const open = async (f: Family) => (await f.as.pat.query(api.shopping.list, {})).open.map(({ name, amount, addedBy, byAgent }) => [name, amount, addedBy?.name, byAgent]);
const lines = async (f: Family) => (await f.as.alex.query(api.activity.recent, {})).filter((e) => e.area === "food" && e.action !== "access.changed").map((e) => describeActivity(e));
const waiting = async (f: Family) => (await f.as.pat.query(api.proposals.pending, {})).entries;
const decide = async (f: Family, approve = true) => await f.as.pat.mutation(api.proposals.decide, { proposalId: (await waiting(f))[0]._id, approve });

describe("one sentence", () => {
  it("puts all that it names on the list, in its order, with one line in the Activity", async () => {
    const f = await family();
    expect(became(await say(f, "sam", { name: "milk" }, { name: "lemons", amount: "2" }, { name: "Bread" }))).toEqual([["milk", "on"], ["lemons", "on"], ["Bread", "on"]]);
    expect(await open(f)).toEqual([["milk", undefined, "Sam", true], ["lemons", "2", "Sam", true], ["Bread", undefined, "Sam", true]]);
    expect(await lines(f)).toEqual(["Sam's Agent put milk, lemons (2) and Bread on the Shopping List"]);
  });

  it("said again changes nothing, and is told so", async () => {
    const f = await family();
    const items = [{ name: "milk" }, { name: "lemons", amount: "2" }];
    await say(f, "pat", ...items);
    const before = await open(f);
    expect(became(await say(f, "pat", ...items))).toEqual([["milk", "there", "no amount"], ["lemons", "there", "2"]]);
    expect(await open(f)).toEqual(before);
    expect(await lines(f)).toHaveLength(1);
  });

  it("knows a thing by the name that it has on the list, and says which amount is there", async () => {
    const f = await family();
    await put(f, "Lemon", { amount: "1", addedBy: f.ids.sam, listedAt: NOW - 2000 });
    await put(f, "Eggs", { addedBy: f.ids.sam });
    await put(f, "Peppers", { addedBy: f.ids.sam });
    expect(await say(f, "pat", { name: "lemons", amount: "2" }, { name: "EGG", amount: "12" }, { name: "pepper" })).toEqual([
      { item: { name: "lemons", amount: "2" }, became: "there", there: { name: "Lemon", amount: "1" } },
      { item: { name: "EGG", amount: "12" }, became: "amended", there: { name: "Eggs", amount: undefined } },
      // The list of words knows only one of the two.
      { item: { name: "pepper" }, became: "on" },
    ]);
    expect(await open(f)).toEqual([["Lemon", "1", "Sam", false], ["Eggs", "12", "Sam", false], ["Peppers", undefined, "Sam", false], ["pepper", undefined, "Pat", true]]);
    expect(await lines(f)).toEqual(["Pat's Agent put pepper on the Shopping List, and gave Eggs (12) its amount on the Shopping List"]);
  });

  it("leaves the exact name alone where there is another like it", async () => {
    const f = await family();
    await put(f, "Lemons", { amount: "a bag" });
    await put(f, "Lemon", { amount: "1" });
    expect(await say(f, "pat", { name: "lemon", amount: "2" })).toMatchObject([{ became: "there", there: { name: "Lemon", amount: "1" } }]);
  });

  // "mangos" and "mangoes" are both the "Mango" there, and not each other.
  it("is refused where two names are one thing on the list, so that no amount is lost", async () => {
    const both = [{ name: "mangos", amount: "2" }, { name: "mangoes", amount: "3" }];
    for (const was of [{ status: "got", gotAt: NOW - 1000 }, { status: "open" }] as const) {
      const f = await family();
      await put(f, "Mango", { ...was, addedBy: f.ids.pat });
      const before = await open(f);
      expect(await refusal(say(f, "pat", ...both))).toBe("Two of these are the same Item on the Shopping List. Send it once, with the amount that is meant");
      expect(await open(f)).toEqual(before);
    }
    expect(became(await say(await family(), "pat", ...both))).toEqual([["mangos", "on"], ["mangoes", "on"]]);
  });

  it("puts what was Got on the list again, by its name there, and says so for a day", async () => {
    const f = await family();
    const milk = await put(f, "Milk", { status: "got", gotAt: NOW - 1000, gotBy: f.ids.pat, timesBought: 3, amount: "2 l" });
    await put(f, "Tea", { status: "got", gotAt: NOW - GOT_SHOWN_MS, timesBought: 1 });
    expect(became(await say(f, "sam", { name: "milk" }, { name: "tea" }))).toEqual([["milk", "again"], ["tea", "on"]]);
    expect(await open(f)).toEqual([["Milk", undefined, "Sam", true], ["tea", undefined, "Sam", true]]);
    expect(await f.t.run(async (ctx) => await ctx.db.get("shoppingItems", milk))).toMatchObject({ timesBought: 3, version: 2, status: "open" });
  });

  it("gives an amount only where whoever the Agent is for may change the Item", async () => {
    const f = await family();
    await put(f, "Milk", { addedBy: f.ids.pat });
    expect(became(await say(f, "sam", { name: "milk", amount: "2 l" }))).toEqual([["milk", "there", "no amount"]]);
    expect(await open(f)).toEqual([["Milk", undefined, "Pat", false]]);
    expect(await lines(f)).toEqual([]);
  });

  it("is all or nothing when there is no room, when something is wrong, and for an Agent that may not", async () => {
    const f = await family();
    for (let i = 0; i < MAX_OPEN_ITEMS - 1; i++) await put(f, `Item ${i}`);
    expect(await refusal(say(f, "pat", { name: "milk" }, { name: "tea" }))).toBe(`The Shopping List has at most ${MAX_OPEN_ITEMS} Items, and no room for all of these. Nothing was put on it`);
    expect(await refusal(say(f, "pat", { name: "milk", amount: "1" }, { name: "milk", amount: "2" }))).toBe(SAID_TWICE);
    expect(await open(f)).toHaveLength(MAX_OPEN_ITEMS - 1);
    expect(became(await say(f, "pat", { name: "milk" }, { name: "item 7" }))).toEqual([["milk", "on"], ["item 7", "there", "no amount"]]);
    expect(await refusal(say(await family("see"), "pat", { name: "milk" }))).toBe("Access to Food is See: no changes");
    expect(await refusal(say(await family("off"), "pat", { name: "milk" }))).toBe("No Access to Food");
  });
});

describe("one sentence at Suggest", () => {
  it("asks a Parent once for all that is not on the list, and said again asks no more", async () => {
    const f = await family("suggest");
    await put(f, "Eggs");
    const items = [{ name: "milk" }, { name: "lemons", amount: "2" }, { name: "eggs", amount: "12" }];
    expect(became(await say(f, "sam", ...items))).toEqual([["milk", "waits"], ["lemons", "waits"], ["eggs", "there", "no amount"]]);
    expect(became(await say(f, "sam", ...items))).toEqual([["milk", "waiting"], ["lemons", "waiting"], ["eggs", "there", "no amount"]]);
    expect((await waiting(f)).map(({ summary }) => summary)).toEqual(["Put milk and lemons (2) on the Shopping List"]);
    expect(await open(f)).toEqual([["Eggs", undefined, undefined, false]]);
    // Only what is new, and what is meant in another amount.
    expect(became(await say(f, "sam", { name: "milk", amount: "2 l" }, { name: "lemons" }, { name: "tea" }))).toEqual([["milk", "waits"], ["lemons", "waiting"], ["tea", "waits"]]);
    expect((await waiting(f)).map(({ summary }) => summary)).toContain("Put milk (2 l) and tea on the Shopping List");
  });

  it("asks once too when the thing got another name on the list since", async () => {
    const f = await family("suggest");
    const lemons = { name: "lemons", amount: "2" };
    await say(f, "sam", lemons);
    await put(f, "Lemon", { status: "got", gotAt: NOW - 1000, gotBy: f.ids.pat, timesBought: 1 });
    expect(became(await say(f, "sam", lemons))).toEqual([["lemons", "waiting"]]);
    expect(became(await say(f, "sam", { ...lemons, amount: "3" }))).toEqual([["lemons", "waits"]]);
    expect(await waiting(f)).toHaveLength(2);
  });

  it("asks for each Agent apart, and again after a no", async () => {
    const f = await family("suggest");
    await say(f, "sam", { name: "milk" });
    expect(became(await say(f, "pat", { name: "milk" }))).toEqual([["milk", "waits"]]);
    await decide(f, false);
    await decide(f, false);
    expect(became(await say(f, "sam", { name: "milk" }))).toEqual([["milk", "waits"]]);
  });

  it("comes on the list with a yes, and what somebody put there since stays as it is", async () => {
    const f = await family("suggest");
    await say(f, "sam", { name: "milk", amount: "2 l" }, { name: "lemons", amount: "2" }, { name: "tea" });
    await put(f, "Milk", { addedBy: f.ids.pat });
    await put(f, "Lemon", { addedBy: f.ids.pat, amount: "1" });
    expect(await decide(f)).toBe("The Shopping List has Milk and Lemon (1) already, and those stay as they are.");
    expect(await open(f)).toEqual([["Milk", undefined, "Pat", false], ["Lemon", "1", "Pat", false], ["tea", undefined, "Sam", true]]);
    expect(await lines(f)).toEqual([expect.stringContaining("approved"), expect.stringContaining("proposed")]);
  });

  it("waits on when there is no room for all of it by then", async () => {
    const f = await family("suggest");
    await say(f, "sam", { name: "milk" }, { name: "tea" });
    for (let i = 0; i < MAX_OPEN_ITEMS - 1; i++) await put(f, `Item ${i}`);
    expect(await refusal(decide(f))).toMatch(/no room for all of these/);
    expect([(await waiting(f)).length, (await open(f)).length]).toEqual([1, MAX_OPEN_ITEMS - 1]);
  });
});
