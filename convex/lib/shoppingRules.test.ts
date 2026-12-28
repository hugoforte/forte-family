import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { ACCESS_LEVELS } from "./accessRules";
import { again, AGAIN_MS, askAs, askedAgain, decideItem, GOT_SHOWN_MS, isGotLately, mayTick, MAX_AGAIN, MAX_ITEM_AMOUNT, MAX_ITEM_NAME, MAX_ITEMS, MAX_SAID_ITEMS, OFTEN, parseGotIds, parseItem, parseItems, parseSaid, putOn, SAID_TWICE, takenOff, ticked, toForget, type Asker, type Item } from "./shoppingRules";

const NOW = Date.UTC(2027, 0, 4, 12);
const DAY = 24 * 60 * 60_000;

// Milk as Dana put it on the list, and what became of it.
const open: Item = { name: "Milk", words: "milk", amount: "2 liters", status: "open", listedAt: NOW - DAY, addedBy: "dana", timesBought: 0, version: 1 };
const got: Item = { ...open, status: "got", gotAt: NOW - 60_000, gotBy: "kim", timesBought: 1 };
const away: Item = { ...got, status: "away" };

const refusal = (run: () => unknown): unknown => {
  try {
    run();
  } catch (err) {
    if (err instanceof ConvexError) return err.data;
    throw err;
  }
  return "no refusal";
};

describe("what an Item may say", () => {
  it.each([
    [{ name: "Milk" }, { name: "Milk" }],
    [{ name: "  Oat \n  milk ", amount: " 2   liters " }, { name: "Oat milk", amount: "2 liters" }],
    // The two ways to write an accent are one.
    [{ name: "Cre\u0300me", amount: "" }, { name: "Cr\u00e8me" }],
    [{ name: "Milk", amount: "   " }, { name: "Milk" }],
    [{ name: "Milk", amount: null }, { name: "Milk" }],
    [{ name: "x".repeat(MAX_ITEM_NAME), amount: "y".repeat(MAX_ITEM_AMOUNT) }, { name: "x".repeat(MAX_ITEM_NAME), amount: "y".repeat(MAX_ITEM_AMOUNT) }],
    // What it does not know is left out.
    [{ name: "Milk", status: "got", timesBought: 9 }, { name: "Milk" }],
  ])("%o is %o", (raw, item) => {
    expect(parseItem(raw)).toEqual(item);
  });

  it.each([
    [undefined, "Expected an object"],
    [{}, "An Item needs a name"],
    [{ name: 7 }, "An Item needs a name"],
    [{ name: " \n " }, "An Item needs a name"],
    [{ name: "x".repeat(MAX_ITEM_NAME + 1) }, "An Item's name is at most 80 characters"],
    [{ name: "Milk", amount: 2 }, "An Item's amount must be text"],
    [{ name: "Milk", amount: "y".repeat(MAX_ITEM_AMOUNT + 1) }, "An Item's amount is at most 120 characters"],
  ])("refuses %o without repeating it", (raw, said) => {
    expect(refusal(() => parseItem(raw))).toBe(said);
  });

  it("is the same in a pasted list, where one that is wrong refuses all", () => {
    expect(parseItems({ items: [{ name: " Milk ", amount: "2 l" }, { name: "Bread", status: "got" }] })).toEqual([{ name: "Milk", amount: "2 l" }, { name: "Bread" }]);
    for (const raw of [{}, { items: "Milk" }, { items: [] }, { items: Array.from({ length: MAX_ITEMS + 1 }, () => ({ name: "Milk" })) }]) expect(refusal(() => parseItems(raw))).toBe(`Expected 1 to ${MAX_ITEMS} Items`);
    expect(refusal(() => parseItems({ items: [{ name: "Milk" }, { name: "" }] }))).toBe("An Item needs a name");
  });

  it("takes the ids of Got Items and nothing else", () => {
    expect(parseGotIds(["a", "b", "a"])).toEqual(["a", "b"]);
    for (const raw of [undefined, "a", [7], [""], Array.from({ length: MAX_ITEMS + 1 }, (_, i) => `i${i}`)]) expect(refusal(() => parseGotIds(raw))).toBe("Expected the ids of Items");
  });
});

describe("what an Agent sends of one sentence", () => {
  const said = (...items: unknown[]) => parseSaid({ items });
  it("has one thing once, as one or as many of it, with the amount that one of them has", () => {
    expect(said({ name: "Lemon" }, { name: "Milk", amount: "1 l" }, { name: "lemons", amount: "2" }, { name: "MILK" }, { name: "milk", amount: "1 l" })).toEqual([{ name: "Lemon", amount: "2" }, { name: "Milk", amount: "1 l" }]);
    // Two things, for all that the list of words knows.
    expect(said({ name: "Pepper" }, { name: "Peppers" })).toHaveLength(2);
  });

  it("is refused whole with two amounts of one thing, when an Item is wrong, and with none or too many", () => {
    expect(refusal(() => said({ name: "Lemon", amount: "2" }, { name: "Lemons", amount: "3" }))).toBe(SAID_TWICE);
    expect(refusal(() => said({ name: "Milk" }, { name: "" }))).toBe("An Item needs a name");
    const count = `Expected 1 to ${MAX_SAID_ITEMS} Items at once`;
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Item ${i}` }));
    expect(said(...many(MAX_SAID_ITEMS))).toHaveLength(MAX_SAID_ITEMS);
    for (const items of [[], many(MAX_SAID_ITEMS + 1), "Milk", undefined]) expect(refusal(() => parseSaid({ items }))).toBe(count);
  });
});

describe("who does what", () => {
  const parent: Asker = { kind: "member", memberId: "dana" };
  const child: Asker = { kind: "member", memberId: "theo" };
  const childsAgent: Asker = { kind: "agent", memberId: "theo" };
  const familyAgent: Asker = { kind: "familyAgent" };
  const theirs = { addedBy: "theo" };
  const others = { addedBy: "dana" };
  const nobodys = {};

  it.each([
    [parent, "change", theirs, "edit"],
    [child, "change", theirs, "doOwn"],
    [child, "change", others, "edit"],
    // One of a Member who left is nobody's own.
    [child, "change", nobodys, "edit"],
    [child, "takeOff", theirs, "doOwn"],
    [child, "takeOff", others, "delete"],
    [child, "takeOff", nobodys, "delete"],
    [childsAgent, "change", theirs, "doOwn"],
    // A delete by an Agent is always a Proposal.
    [childsAgent, "takeOff", theirs, "delete"],
    [familyAgent, "change", nobodys, "edit"],
    [familyAgent, "takeOff", nobodys, "delete"],
  ] as const)("%o: to %s one of %o is %s", (asker, ask, item, change) => {
    expect(askAs(asker, ask, item)).toBe(change);
  });

  // Of a Child, at each level: add, change and take off their own, change and take
  // off someone else's, and tick.
  it.each([
    ["off", ["refuse", "refuse", "refuse", "refuse", "refuse"], false],
    ["see", ["refuse", "refuse", "refuse", "refuse", "refuse"], false],
    ["suggest", ["propose", "propose", "propose", "propose", "propose"], false],
    ["act", ["allow", "allow", "allow", "propose", "propose"], true],
  ] as const)("a Child at %s", (level, [add, changeOwn, takeOffOwn, changeOther, takeOffOther], ticks) => {
    const viewer = { ...child, role: "child" as const, level };
    expect(decideItem(viewer, "add")).toBe(add);
    expect(decideItem(viewer, "change", theirs)).toBe(changeOwn);
    expect(decideItem(viewer, "takeOff", theirs)).toBe(takeOffOwn);
    expect(decideItem(viewer, "change", others)).toBe(changeOther);
    expect(decideItem(viewer, "takeOff", others)).toBe(takeOffOther);
    expect(mayTick(viewer)).toBe(ticks);
  });

  it("a Parent does it all, and no Agent ticks, whatever its Access", () => {
    const viewer = { ...parent, role: "parent" as const, level: "act" as const };
    for (const ask of ["add", "change", "takeOff"] as const) expect(decideItem(viewer, ask, theirs)).toBe("allow");
    expect(mayTick(viewer)).toBe(true);
    for (const kind of ["agent", "familyAgent"] as const) for (const level of ACCESS_LEVELS) expect(mayTick({ kind, level })).toBe(false);
  });
});

describe("an Item that is put on the list", () => {
  it("is a new row the first time", () => {
    expect(putOn(null, { name: "Milk", amount: "2 liters" }, { addedBy: "dana" }, NOW)).toEqual({ name: "Milk", words: "milk", amount: "2 liters", status: "open", listedAt: NOW, addedBy: "dana", timesBought: 0, version: 1 });
    expect(putOn(null, { name: "Milk" }, { byAgent: true }, NOW)).toEqual({ name: "Milk", words: "milk", status: "open", listedAt: NOW, byAgent: true, timesBought: 0, version: 1 });
  });

  it.each([["got", got], ["away", away]] as const)("is the same row again after it was %s, as it is typed now, and nothing of the last time stays but how often it was bought", (_, was) => {
    expect(putOn(was, { name: "MILK" }, { addedBy: "theo" }, NOW)).toEqual({ name: "MILK", words: "milk", status: "open", listedAt: NOW, addedBy: "theo", timesBought: 1, version: 2 });
  });

  it("says another time each time that it is asked for again, and keeps its place in a list that came at once", () => {
    // The Items of one list are a hundredth of a millisecond apart. A number is coarser from the year 2039 on.
    for (const [at, asks] of [
      [NOW, 39],
      [Date.UTC(2040, 0, 1), 19],
      [Date.UTC(2200, 0, 1), 9],
    ]) {
      for (let place = 0; place < 100; place++) {
        const times = [at + place / 100];
        for (let i = 0; i < asks; i++) times.push(askedAgain({ listedAt: times.at(-1)! }).listedAt);
        expect(new Set(times).size).toBe(asks + 1);
        expect(times.at(-1)).toBeLessThan(at + (place + 1) / 100);
      }
    }
  });
});

describe("the Aisle that somebody gave an Item", () => {
  const frozen: Item = { ...away, aisle: "frozen", isLeftOut: true };
  it("stays with the thing, and does not go along to another one", () => {
    expect(putOn(frozen, { name: "MILK" }, {}, NOW)).toMatchObject({ aisle: "frozen", isLeftOut: true });
    expect(putOn(frozen, { name: "Milk", aisle: "drinks" }, {}, NOW)).toMatchObject({ aisle: "drinks" });
    expect(putOn(frozen, { name: "Bread" }, {}, NOW)).not.toHaveProperty("aisle");
    expect(putOn(away, { name: "Milk" }, {}, NOW)).not.toHaveProperty("isLeftOut");
    expect(ticked({ ...open, aisle: "frozen" }, { version: 1, got: true }, "theo", NOW).row).toMatchObject({ aisle: "frozen" });
  });
});

describe("what the Family buys often", () => {
  const bought = (words: string, timesBought: number, over: Partial<Item> = {}): Item => ({ ...away, name: words, words, timesBought, listedAt: NOW - DAY, ...over });
  const offered = (...rows: Item[]) => again(rows, NOW).map(({ words }) => words);

  it("is what was bought three times or more, the most often first", () => {
    expect(offered(bought("tape", OFTEN - 1), bought("bread", OFTEN), bought("milk", 9), bought("apples", OFTEN))).toEqual(["milk", "apples", "bread"]);
  });

  it("leaves out what is on the list, what was got today, what nobody wants offered, and what is long ago", () => {
    expect(
      offered(
        bought("milk", 9, { status: "open" }),
        bought("eggs", 9, { status: "got", gotAt: NOW - DAY + 1 }),
        bought("salt", 9, { isLeftOut: true }),
        bought("skates", 9, { listedAt: NOW - AGAIN_MS }),
        // Got yesterday, and nobody pressed "Done shopping".
        bought("bread", 3, { status: "got", gotAt: NOW - DAY }),
        bought("rice", 3, { listedAt: NOW - AGAIN_MS + 1 }),
      ),
    ).toEqual(["bread", "rice"]);
  });

  it(`is no more than ${MAX_AGAIN}`, () => {
    expect(offered(...Array.from({ length: MAX_AGAIN + 5 }, (_, i) => bought(`thing ${i}`, 3 + i)))).toHaveLength(MAX_AGAIN);
  });
});

describe("a tick", () => {
  // The row that was there, what is sent, what the page is told, and what the row
  // becomes; "as it was" where nothing is written. The page is told of a tick by its
  // time, and only of the one that this set.
  it.each([
    ["an open one", open, { version: 1, got: true }, "applied", { ...open, status: "got", gotAt: NOW, gotBy: "theo", timesBought: 1 }],
    ["one that somebody else got first", got, { version: 1, got: true }, "applied", "as it was"],
    ["one that left the list after somebody got it", away, { version: 1, got: true }, "applied", "as it was"],
    ["one that was put on again since", { ...open, version: 2 }, { version: 1, got: true }, "changed", "as it was"],
    ["one that was put on again and got since", { ...got, version: 2 }, { version: 1, got: true }, "applied", "as it was"],
    ["one that somebody took off", { ...away, version: 2 }, { version: 1, got: true }, "gone", "as it was"],
    ["one that is no more", null, { version: 1, got: true }, "gone", "as it was"],
    ["a Got one, taken back", got, { version: 1, got: false }, "applied", open],
    ["one that left the list, taken back", away, { version: 1, got: false }, "applied", open],
    ["an open one, taken back", open, { version: 1, got: false }, "applied", "as it was"],
    ["one that was put on again since, taken back", { ...open, version: 2 }, { version: 1, got: false }, "applied", "as it was"],
    ["one that was put on again and got since, taken back", { ...got, version: 2 }, { version: 1, got: false }, "gone", "as it was"],
    ["one that is no more, taken back", null, { version: 1, got: false }, "gone", "as it was"],
    ["the own tick, taken back by its time", got, { version: 1, got: false, gotAt: got.gotAt }, "applied", open],
    ["the own tick of one that left the list, taken back by its time", away, { version: 1, got: false, gotAt: got.gotAt }, "applied", open],
    ["one that somebody else got again since, taken back by its time", got, { version: 1, got: false, gotAt: NOW - 90_000 }, "changed", "as it was"],
    ["one that is to buy again, taken back by its time", open, { version: 1, got: false, gotAt: NOW - 90_000 }, "applied", "as it was"],
  ] as const)("on %s", (_, was, tick, status, becomes) => {
    const { row, ...said } = ticked(was as Item | null, tick, "theo", NOW);
    expect(said).toEqual({ status, ...(row?.status === "got" && { gotAt: NOW }) });
    expect(row ?? "as it was").toEqual(becomes);
  });

  it("counts a purchase, never below none", () => {
    expect(ticked({ ...open, timesBought: 7 }, { version: 1, got: true }, "theo", NOW).row?.timesBought).toBe(8);
    expect(ticked({ ...got, timesBought: 0 }, { version: 1, got: false }, "theo", NOW).row?.timesBought).toBe(0);
  });
});

describe("an Item that is taken off", () => {
  it("is deleted when it was never bought, and else kept for the next time", () => {
    expect(takenOff(open)).toBeNull();
    expect(takenOff({ ...open, timesBought: 3 })).toEqual({ ...open, timesBought: 3, status: "away", version: 2 });
  });

  it("is kept with the Aisle that somebody gave it, also when it was never bought", () => {
    expect(takenOff({ ...open, aisle: "frozen" })).toEqual({ ...open, aisle: "frozen", status: "away", version: 2 });
  });
});

describe("what is Got", () => {
  it("is shown for a day", () => {
    expect(isGotLately({ ...got, gotAt: NOW - GOT_SHOWN_MS + 1 }, NOW)).toBe(true);
    expect(isGotLately({ ...got, gotAt: NOW - GOT_SHOWN_MS }, NOW)).toBe(false);
    expect(isGotLately(open, NOW)).toBe(false);
    expect(isGotLately(away, NOW)).toBe(false);
  });
});

describe("the most Items that are kept", () => {
  const old = (listedAt: number, over: Partial<Item> = {}): Item => ({ ...away, listedAt, ...over });
  it("makes room for one more with those that were listed longest ago and are not on the list", () => {
    const rows = [
      old(1, { status: "open" }),
      old(2, { status: "got", gotAt: NOW }),
      old(5),
      old(3),
      // Got more than a day ago, so it has left the list.
      old(4, { status: "got", gotAt: NOW - 2 * DAY }),
      ...Array.from({ length: MAX_ITEMS - 5 }, () => old(9)),
    ];
    expect(toForget(rows.slice(1), NOW)).toEqual([]);
    expect(toForget(rows, NOW).map((r) => r.listedAt)).toEqual([3]);
    expect(toForget([...rows, old(9), old(9)], NOW).map((r) => r.listedAt)).toEqual([3, 4, 5]);
    expect(toForget(rows, NOW, 2).map((r) => r.listedAt)).toEqual([3, 4]);
    expect(toForget(rows, NOW, 0)).toEqual([]);
  });
});
