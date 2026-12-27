// What of a pasted line is the name of an Item, and what its amount: "2 l milk" and
// "Milk, 2". It takes an amount only where nothing else can be meant, and leaves the
// line as it is otherwise: "7 Up" and "2 can openers" are names.
import { isKnownThing } from "../../convex/lib/aisleWords";
import type { ItemFields } from "../../convex/lib/shoppingRules";

// 2, 1.5, 1,5, 1/2, 1 1/2, 1½ and 2-3: no 00, which is a flour.
const WHOLE = String.raw`(?:[1-9]\d{0,4}(?:[.,]\d+)?|0[.,]\d+)`;
const PART = String.raw`(?:[1-9]\/[2-9]|[¼½¾⅓⅔])`;
const NUMBER = String.raw`(?:${PART}|${WHOLE} ?${PART}|${WHOLE}(?: ?[-–] ?${WHOLE})?)`;
// Short for a measure, and so never the first word of a name. No capital G alone.
const SHORT = "(?:ml|ML|cl|dl|l|L|g|kg|Kg|KG|oz|Oz|OZ|lbs?|Lbs?|LBS?|qt|pt|gal|dozen)";
// Of these one can be the first word of a name, as of a can opener.
const PACKS: Record<string, string> = {
  bag: "bags", bar: "bars", bottle: "bottles", box: "boxes", bunch: "bunches", can: "cans", carton: "cartons", gallon: "gallons", head: "heads", jar: "jars", liter: "liters", litre: "litres",
  loaf: "loaves", ounce: "ounces", pack: "packs", package: "packages", packet: "packets", piece: "pieces", pint: "pints", pound: "pounds", quart: "quarts", roll: "rolls", slice: "slices", stick: "sticks", tin: "tins", tub: "tubs",
};
const ignoringCase = (word: string) => `[${word[0]}${word[0].toUpperCase()}]${word.slice(1)}`;
const MANY = `(?:${Object.values(PACKS).map(ignoringCase).join("|")})`;
const ONE = `(?:${Object.keys(PACKS).map(ignoringCase).join("|")})`;

const MEASURE = String.raw`(?:[1-9]\d? ?[x×] ?)?${NUMBER} ?${SHORT}`;
// A name begins with no word that only joins it to the amount.
const NAME = String.raw`((?!of$)\S.*)`;
const AMOUNT = `(?:${MEASURE}|${NUMBER}(?: (?:${MANY}|${ONE}))?)`;

const BEFORE = [
  new RegExp(String.raw`^(?<amount>${MEASURE}) (?:of )?(?<name>${NAME})$`),
  new RegExp(String.raw`^(?<amount>${NUMBER} ${MANY}) (?:of )?(?<name>${NAME})$`),
  new RegExp(String.raw`^(?<amount>${NUMBER} ${ONE}) of (?<name>${NAME})$`),
  new RegExp(String.raw`^(?<amount>[1-9]\d?) ?[x×] (?<name>${NAME})$`),
];
const ONLY_NUMBER = new RegExp(String.raw`^(?<amount>${NUMBER}) (?<name>${NAME})$`);
const AFTER = [
  // "1,5 l" and "1:2" are one number.
  new RegExp(String.raw`^(?<name>\S.*?) ?(?:(?<!\d)[,:] ?|, )(?:[x×] ?)?(?<amount>${AMOUNT})$`),
  new RegExp(String.raw`^(?<name>\S.*?) ?\((?<amount>${AMOUNT})\)$`),
  new RegExp(String.raw`^(?<name>\S.*?) (?<amount>${MEASURE})$`),
  new RegExp(String.raw`^(?<name>\S.*?) [x×] ?(?<amount>[1-9]\d?)$`),
  new RegExp(String.raw`^(?<name>\S.*?) (?<amount>[1-9]\d?) ?[x×]$`),
];
const HAS_LETTER = /\p{L}/u;

export function splitAmount(line: string): ItemFields {
  for (const one of [...BEFORE, ONLY_NUMBER, ...AFTER]) {
    const { name, amount } = one.exec(line)?.groups ?? {};
    if (!name || !HAS_LETTER.test(name) || (one === ONLY_NUMBER && !isKnownThing(name))) continue;
    return { name, amount };
  }
  return { name: line };
}
