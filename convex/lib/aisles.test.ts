import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import words from "./aisleWords?raw";
import { aisleOf, isKnownThing, isSameThing } from "./aisleWords";
import { AISLES, aisleName, FIRST_ORDER, isAisle, moved, orderFrom, parseAisle, parseMove } from "./aisles";
import { wordsOf } from "./taskRules";

const refusal = (run: () => unknown): unknown => {
  try {
    run();
  } catch (err) {
    if (err instanceof ConvexError) return err.data;
    throw err;
  }
  return "no refusal";
};
const under = (name: string, aisle?: string) => aisleName(aisleOf({ words: wordsOf(name), aisle }));

describe("the Aisle of a thing", () => {
  it.each([
    ["Milk", "Dairy and eggs"],
    ["eggs", "Dairy and eggs"],
    ["OAT  MILK", "Dairy and eggs"],
    ["Strawberries", "Fruit and vegetables"],
    ["tomatoes", "Fruit and vegetables"],
    ["Peaches", "Fruit and vegetables"],
    ["cr\u00e8me fra\u00eeche", "Dairy and eggs"],
    ["Peanut butter", "Cans and dry food"],
    ["Coconut milk", "Cans and dry food"],
    ["Ice cream", "Frozen"],
    ["Dish soap", "Cleaning and paper"],
    ["Soap", "Bath and body"],
    ["Mints", "Snacks and sweets"],
    ["Peppers", "Fruit and vegetables"],
    ["Almond milk", "Dairy and eggs"],
    ["Half & half", "Dairy and eggs"],
    ["Baby wipes", "Bath and body"],
    // Of these there is one in two Aisles or more.
    ["Pepper", "Other"],
    ["Wipes", "Other"],
    ["Peas", "Other"],
    ["Corn", "Other"],
    // No part of a name counts: one that is wrong looks as sure as one that is right.
    ["Almond butter", "Other"],
    ["Milk frother", "Other"],
    ["Birthday candles for Mia", "Other"],
    ["", "Other"],
    ["constructor", "Other"],
  ])("%s is under %s by itself", (name, aisle) => {
    expect(under(name)).toBe(aisle);
  });

  it("is where somebody put it, whatever the words say", () => {
    expect(under("Milk", "drinks")).toBe("Drinks");
    expect(under("Milk", "other")).toBe("Other");
    // One of a later version of the app.
    expect(under("Milk", "pets")).toBe("Dairy and eggs");
    expect(under("Almond butter", "toString")).toBe("Other");
  });

  it("is one for each word of the list", () => {
    const listed = [...words.matchAll(/^ {4}"(.*)",$|^ {2}\w+: "(.*)",$/gm)].flatMap(([, a, b]) => (a ?? b).split(", "));
    expect(listed.length).toBeGreaterThan(250);
    const twice = listed.filter((word, i) => listed.some((other, j) => j < i && [other, `${other}s`, `${other}es`].includes(word)));
    expect(twice).toEqual([]);
    expect(listed.filter((word) => !isKnownThing(word))).toEqual([]);
    expect(isSameThing("Onion", "onions")).toBe(true);
    expect(isSameThing("Berries", "berry")).toBe(true);
    expect(isSameThing("Red onion", "onion")).toBe(false);
    expect(isSameThing("gochujang", "Gochujangs")).toBe(true);
    // Of these only the many are vegetables.
    expect(isSameThing("pepper", "peppers")).toBe(false);
    // Nothing in Food says that something is safe, or free from something.
    expect(listed.filter((word) => /free\b|safe|allerg|medicine/.test(word))).toEqual([]);
  });

  it("is one of those that there are, or a refusal without what was sent", () => {
    expect(parseAisle(undefined)).toBeUndefined();
    expect(parseAisle(null)).toBeUndefined();
    expect(parseAisle("other")).toBe("other");
    expect(parseAisle("frozen")).toBe("frozen");
    for (const raw of ["Milk", "toString", 7, {}, ""]) expect([raw, refusal(() => parseAisle(raw))]).toEqual([raw, "There is no such Aisle"]);
    expect(isAisle("other")).toBe(true);
  });
});

describe("the order of the Aisles", () => {
  it("has each once, also when it was kept by an older or a newer app", () => {
    expect(orderFrom(undefined)).toEqual(FIRST_ORDER);
    expect(orderFrom(["frozen", "pets", "other", "drinks", "frozen"])).toEqual(["frozen", "drinks", ...FIRST_ORDER.filter((a) => a !== "frozen" && a !== "drinks")]);
    expect(FIRST_ORDER).toHaveLength(Object.keys(AISLES).length);
  });

  it("changes by one Aisle at a time, before another or last", () => {
    const order = ["meat", "dairy", "drinks", "frozen"] as const;
    expect(moved(order, { aisle: "frozen", before: "dairy" })).toEqual(["meat", "frozen", "dairy", "drinks"]);
    expect(moved(order, { aisle: "meat", before: "drinks" })).toEqual(["dairy", "meat", "drinks", "frozen"]);
    expect(moved(order, { aisle: "meat", before: null })).toEqual(["dairy", "drinks", "frozen", "meat"]);
    const once = moved(order, { aisle: "frozen", before: "meat" });
    expect(moved(once, { aisle: "frozen", before: "meat" })).toEqual(once);
  });

  it("takes only the Aisles that there are, and never Other", () => {
    expect(parseMove({ aisle: "frozen", before: "meat" })).toEqual({ aisle: "frozen", before: "meat" });
    expect(parseMove({ aisle: "frozen" })).toEqual({ aisle: "frozen", before: null });
    for (const raw of [{}, { aisle: "other" }, { aisle: "frozen", before: "other" }, { aisle: "frozen", before: "frozen" }, { aisle: "Milk" }, { aisle: "frozen", before: 3 }]) {
      expect([raw, refusal(() => parseMove(raw))]).toEqual([raw, "There is no such Aisle"]);
    }
  });
});
