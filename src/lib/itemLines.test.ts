// What of a pasted line is the amount (itemLines.ts). All lines are made up.
import { describe, expect, it } from "vitest";
import { splitAmount } from "./itemLines";

const split = (line: string) => {
  const { name, amount } = splitAmount(line);
  return amount === undefined ? name : [name, amount];
};

describe("the amount in a line", () => {
  it.each([
    // Before the name, with a unit.
    ["2 l milk", "milk", "2 l"],
    ["2 L milk", "milk", "2 L"],
    ["500g flour", "flour", "500g"],
    ["1.5 l oat drink", "oat drink", "1.5 l"],
    ["1,5 l oat drink", "oat drink", "1,5 l"],
    ["0.5 kg grapes", "grapes", "0.5 kg"],
    ["1/2 lb butter", "butter", "1/2 lb"],
    ["1 1/2 lb beef", "beef", "1 1/2 lb"],
    ["½ lb butter", "butter", "½ lb"],
    ["1½ lbs of beef", "beef", "1½ lbs"],
    ["2-3 lb potatoes", "potatoes", "2-3 lb"],
    ["2 dozen eggs", "eggs", "2 dozen"],
    ["2 l 7 Up", "7 Up", "2 l"],
    ["6 x 330 ml cola", "cola", "6 x 330 ml"],
    // A pack or a bottle: many of them, or one "of" something.
    ["2 cans tomato soup", "tomato soup", "2 cans"],
    ["2 cans of beans", "beans", "2 cans"],
    ["1 can of beans", "beans", "1 can"],
    ["3 Bags chips", "chips", "3 Bags"],
    // How many times.
    ["2x milk", "milk", "2"],
    ["2 x milk", "milk", "2"],
    ["2 × milk", "milk", "2"],
    // Only a number, before something that the app knows.
    ["3 onions", "onions", "3"],
    ["12 eggs", "eggs", "12"],
    ["2-3 lemons", "lemons", "2-3"],
    // After the name.
    ["Milk, 2", "Milk", "2"],
    ["Milk,2", "Milk", "2"],
    ["Milk: 2 l", "Milk", "2 l"],
    ["Milk (2 l)", "Milk", "2 l"],
    ["Eggs (12)", "Eggs", "12"],
    ["Beans, 2 cans", "Beans", "2 cans"],
    ["Beans, 1 can", "Beans", "1 can"],
    ["Milk 2 l", "Milk", "2 l"],
    ["Milk 1,5 l", "Milk", "1,5 l"],
    ["Flour 500g", "Flour", "500g"],
    ["Milk x2", "Milk", "2"],
    ["Milk x 2", "Milk", "2"],
    ["Milk 2x", "Milk", "2"],
    ["Milk, x2", "Milk", "2"],
    ["Diapers size 4, 2 packs", "Diapers size 4", "2 packs"],
    ["Eggs - 12", "Eggs", "12"],
    ["Milk – 2 l", "Milk", "2 l"],
    // A pack of so much of it.
    ["2 lb bag of rice", "rice", "2 lb bag"],
    ["12 oz can of beans", "beans", "12 oz can"],
  ])("%s", (line, name, amount) => expect(split(line)).toEqual([name, amount]));

  it.each([
    "Milk",
    // Part of the name.
    "7 Up",
    "2% milk",
    "00 flour",
    "4 cheese pizza",
    "2 in 1 shampoo",
    "7 grain bread",
    "5 spice",
    "WD-40",
    "Vitamin B12",
    "Batteries 9 V",
    "Size 4 diapers",
    "Chips (salt and vinegar)",
    "Mix 1:2",
    "24/7 bars",
    // One of something, or another thing: nobody can tell.
    "1 can opener",
    "2 can openers",
    "1 roll on deodorant",
    "2 packs",
    "2 cans of",
    // Milk of 2 percent, or two of it.
    "Milk 2",
    // Two amounts, of which none is left in a name.
    "2 x 6 eggs",
    "2 x 4 lumber",
    "1 gal freezer bags, 2",
    "2 cans of beans, 400 g",
    "Bananas 2 - 3",
    // Nothing but an amount.
    "2 l",
    "500 g",
    "2x",
    "x2",
    ", 2",
    "(2 l)",
    "2",
    "2, 3",
    "2 x 3",
  ])("%s stays as it is", (line) => expect(split(line)).toBe(line));
});
