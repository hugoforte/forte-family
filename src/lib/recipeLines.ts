// What the text of a Recipe says, line by line: its Ingredients and steps for whoever
// cooks, and each Ingredient as an Item for the Shopping List. The text itself is kept
// as somebody typed it (ADR-0016), so all of this is worked out when it is read.
import { aisleOf, isKnownThing, thingsByName } from "../../convex/lib/aisleWords";
import { MAX_ITEM_AMOUNT, MAX_ITEM_NAME, type ItemFields } from "../../convex/lib/shoppingRules";
import { wordsOf } from "../../convex/lib/taskRules";
import { KITCHEN, sumOf, timesInWords, type Needed } from "./amounts";
import { NUMBER, SHORT, splitAmount } from "./itemLines";
import { readLines } from "./pastedLines";

// --- To read. --------------------------------------------------------------------

export type RecipeLine = { number: number; text: string };
// The lines under a heading, or those above the first one.
export type Part = { heading: string | null; lines: RecipeLine[] };

// A short line that ends with a colon, such as "For the sauce:".
const LONGEST_HEADING = 60;
export const isHeading = (text: string) => text.endsWith(":") && text.length <= LONGEST_HEADING;

// Without empty lines, and without the bullets, numbers and boxes in front unless
// somebody wants them (keepMarks). A box that is ticked is a line like any other here.
export function partsOf(text: string, keepMarks = false): Part[] {
  const { lines, done } = readLines(text, keepMarks, Infinity);
  const parts: Part[] = [{ heading: null, lines: [] }];
  for (const { number, title } of [...lines, ...done].sort((a, b) => a.number - b.number)) {
    if (isHeading(title)) parts.push({ heading: title.slice(0, -1).trim(), lines: [] });
    else parts.at(-1)!.lines.push({ number, text: title });
  }
  return parts.filter(({ heading, lines }) => heading !== null || lines.length > 0);
}

// --- To buy. ---------------------------------------------------------------------

// In a Recipe a number in front is an amount, and so are the measures of a kitchen.
const anyOf = (words: readonly string[]) => `(?:${[...words].sort((a, b) => b.length - a.length).join("|")})`;
const PACK = anyOf([...Object.values(KITCHEN), ...Object.keys(KITCHEN)]);
const SIZE = "(?:extra[- ]large|large|medium[- ]sized|medium|small|big|ripe|heaped|heaping|level|scant|good|generous|few)";
const MANY = `(?:${NUMBER}(?: (?:to|or) ${NUMBER})?)`;
// "1 t salt", "2 T. butter" and "1 c flour" are how a card writes spoons and cups.
const SHORTS = String.raw`(?:${SHORT}|fl\.? oz|tbsps?|tsps?|tbs|gr|mls|pkgs?|pts|qts|[ct])\.?`;
// "1 lb 4 oz" is one amount.
const TWO_UNITS = String.raw`(?:${NUMBER} ?(?:lbs?\.?|pounds?) ${NUMBER} ?(?:oz\.?|ounces?)|${NUMBER} ?(?:kg|kilos?) ${NUMBER} ?(?:gr?|grams?))`;
const UNIT = String.raw`(?:${TWO_UNITS}|(?:[1-9]\d? ?[x×] ?)?${MANY} ?${SHORTS}|(?:[1-9]\d? )?${NUMBER}-(?:${SHORTS}|ounce|pound|inch))`;
// "1 cup (240 ml)", "1 (14 oz) can" and "1 14-oz can" are one amount each.
const NOTE = String.raw`(?: \([^()]*\))?`;
const AMOUNT = `(?:${UNIT}(?: ${PACK})?|${MANY}(?: ${SIZE})? ${PACK}|${MANY} ${String.raw`\([^()]*\)`} ${PACK})${NOTE}`;
const NAME = String.raw`(?<name>(?!of$)\S.*)`;
const ONE = "(?:an?|one|half an?)";

const MEASURED = [
  new RegExp(`^(?<amount>${AMOUNT}) (?:of )?${NAME}$`, "i"),
  // Without a number, "of" says that it is an amount.
  new RegExp(`^(?<amount>(?:${ONE} )?(?:${SIZE} )?${PACK}) of ${NAME}$`, "i"),
];
const COUNTED = new RegExp(`^(?<amount>${MANY}(?: ${SIZE})?${NOTE}) (?:an? )?${NAME}$`, "i");
const IN_WORDS = new RegExp(`^(?<amount>${ONE}|two|three|four|five|six)(?<size> ${SIZE})? ${NAME}$`, "i");
const ONLY_PACK = new RegExp(`^(?:${PACK}|${SHORTS})$`, "i");
// What is left of "1 lb 4 oz beef" and "2 eggs + 1 yolk" holds one more amount. "2% milk"
// and "80/20 ground beef" do not.
const ONE_MORE = new RegExp(String.raw`(?:^|[\s,;+&(]|\p{L}/)${NUMBER}(?: ?${SHORTS})?(?![^\s,;)])`, "iu");
// "3 garlic cloves" is garlic.
const PART_LAST = /^(?<name>.+) (?<part>cloves?|stalks?|sprigs?|ears?)$/i;

// What to do with it in the kitchen, which nobody needs to know in a shop. Each word is
// known here, or the whole of it stays: tomatoes that are canned are another thing.
const DONE_TO_IT =
  "beaten|chopped|cooked|cooled|cored|crumbled|crushed|cubed|cut|defrosted|deseeded|de-seeded|diced|divided|drained|grated|halved|juiced|julienned|mashed|melted|minced|packed|peeled|quartered|rinsed|seeded|separated|shredded|sifted|sliced|smashed|softened|stemmed|thawed|toasted|torn|trimmed|warmed|washed|whisked|zested";
const HOW = "finely|roughly|coarsely|thinly|thickly|freshly|lightly|very|well";
const NOT_TO_BUY = new RegExp(
  `^(?:(?:(?:${HOW}) )*(?:${DONE_TO_IT})|(?:${HOW})|cold|warm|lukewarm|optional|cut in(?:to)? .+|in (?:chunks|cubes|halves|half|pieces|rings|slices|strips|wedges)|(?:at )?room temperature|to (?:garnish|serve|taste)|as needed|if (?:desired|needed|you like)|plus (?:extra|more)\\b.*|for (?:brushing|drizzling|dusting|frying|garnish|garnishing|greasing|serving|sprinkling|the (?:pan|tin|top)))$`,
  "i",
);
const isNotToBuy = (text: string) => text.split(/, ?| and | or /).every((part) => NOT_TO_BUY.test(part.trim()));
const FOR_LAST = /^(.+?) ((?:to (?:garnish|serve|taste)|as needed|if (?:desired|needed)|at room temperature|for (?:brushing|drizzling|dusting|frying|garnish|garnishing|greasing|serving|sprinkling))\b.*)$/i;
const DONE_FIRST = new RegExp(`^((?:(?:${HOW}) )*(?:${DONE_TO_IT})) (.+)$`, "i");
const IN_BRACKETS = /^(.+?) ?\(([^()]*)\)$/;
const ABOUT = /^(?:about|approx|ca\b|roughly|~|\d|[¼½¾⅓⅔])/i;

const HAS_LETTER = /\p{L}/u;

// The line without what is done to it, and what that was.
function withoutWork(line: string): { rest: string; work: string } {
  const [, first, note] = IN_BRACKETS.exec(line) ?? [];
  if (first && isNotToBuy(note)) return { rest: first, work: `(${note})` };
  for (let at = line.indexOf(","); at >= 0; at = line.indexOf(",", at + 1)) {
    const after = line.slice(at + 1).trim();
    if (after.length <= MAX_ITEM_AMOUNT && HAS_LETTER.test(line.slice(0, at)) && isNotToBuy(after)) return { rest: line.slice(0, at).trimEnd(), work: `, ${after}` };
  }
  const [, before, last] = FOR_LAST.exec(line) ?? [];
  return before && isNotToBuy(last) ? { rest: before, work: last } : { rest: line, work: "" };
}

// "7 Up" begins with a capital, and "7 onions" does not. "2 cups" names nothing.
const isCounted = (name: string) => (/^\p{Ll}/u.test(name) && !ONLY_PACK.test(name)) || isKnownThing(name);

function amountAndName(line: string): ItemFields {
  for (const form of MEASURED) {
    const { amount, name } = form.exec(line)?.groups ?? {};
    if (name && HAS_LETTER.test(name)) return { amount, name };
  }
  const { amount, name } = COUNTED.exec(line)?.groups ?? {};
  if (name && isCounted(name)) {
    const { name: whole, part } = PART_LAST.exec(name)?.groups ?? {};
    return whole && isKnownThing(whole) ? { amount: `${amount} ${part}`, name: whole } : { amount, name };
  }
  const { amount: word, size = "", name: thing } = IN_WORDS.exec(line)?.groups ?? {};
  if (thing && isKnownThing(thing)) return { amount: `${/^an?$/i.test(word) ? "1" : word.replace(/ an?$/i, "")}${size}`, name: thing };
  return splitAmount(line);
}

// Crushed tomatoes, minced beef and sliced turkey are bought as such.
const isBoughtSo = (work: string, thing: string) => /^crushed$/i.test(work) || aisleOf({ words: wordsOf(thing) }) === "meat";

// As much as an Item holds, cut between two words.
const cut = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1).replace(/\s+\S*$/, "")}…`);

// `work` is what was taken away from the line, for whoever looks whether that is right.
export type ToBuy = ItemFields & { work: string };
export const withoutComma = (work: string) => work.replace(/^[\s,]+/, "");

// "2 onions, chopped" is two onions. What this does not understand is the name as it
// stands, and so is a line with two amounts: half of them would be a wrong one.
export function toBuy(line: string): ToBuy {
  const { rest, work } = withoutWork(line);
  let { name, amount } = amountAndName(rest);
  let done = work;
  const [, doneFirst, thing] = DONE_FIRST.exec(name) ?? [];
  // Chopped tomatoes in a can are what is bought.
  if (thing && isKnownThing(thing) && !isKnownThing(name) && !isBoughtSo(doneFirst, thing) && !/\b(?:cans?|tins?|jars?|packs?|packages?|bags?)\b/i.test(amount ?? "")) {
    name = thing;
    done = [doneFirst, work].filter((one) => one !== "").join(work.startsWith(",") ? "" : " ");
  }
  const [, before, about] = IN_BRACKETS.exec(name) ?? [];
  if (before && ABOUT.test(about)) {
    name = before;
    amount = amount === undefined ? about : `${amount} (${about})`;
  }
  if (amount !== undefined && ONE_MORE.test(name)) return { name: cut(rest, MAX_ITEM_NAME), work };
  return { name: cut(name, MAX_ITEM_NAME), ...(amount !== undefined && { amount: cut(amount, MAX_ITEM_AMOUNT) }), work: done };
}

// The Ingredients of one Recipe, and how many times that is cooked: 1.5 for a Recipe for
// four when six eat.
export type Source = { ingredients: string; times: number };
// What a line of one of them wants, as it is written there.
export type Want = Needed & { source: number };
// `isCut` when an Item does not hold all of its amount.
export type Thing = ToBuy & { number: number; wants: Want[]; isCut?: boolean };

// All that these Recipes need, each thing once and with all that its lines need together
// (amounts.ts). One that is on the Shopping List goes by its name there.
export function thingsOf(sources: readonly Source[], onList: readonly string[]): Thing[] {
  const things: Thing[] = [];
  const [there, before] = [thingsByName<string>(), thingsByName<Thing>()];
  for (const name of onList) there.add(name, name);
  for (const [source, { ingredients, times }] of sources.entries()) {
    for (const { text } of partsOf(ingredients).flatMap(({ lines }) => lines)) {
      const { name, amount, work } = toBuy(text);
      const want = { source, times, ...(amount !== undefined && { amount }) };
      const listed = there.find(name);
      const was = before.find(listed ?? name);
      if (!was) {
        const thing: Thing = { name: listed ?? name, work, number: things.length + 1, wants: [want] };
        things.push(thing);
        before.add(thing.name, thing);
        continue;
      }
      was.wants.push(want);
      // "Onions" says both, one and many.
      if (listed === undefined && name.length > was.name.length) was.name = name;
      const more = withoutComma(work);
      if (more !== "" && !was.work.includes(more)) was.work = was.work === "" ? more : `${was.work}; ${more}`;
    }
  }
  return things.map((thing) => {
    const amount = sumOf(thing.wants) ?? timesOf(thing);
    if (amount === undefined) return thing;
    return { ...thing, amount: cut(amount, MAX_ITEM_AMOUNT), ...(amount.length > MAX_ITEM_AMOUNT && { isCut: true }) };
  });
}

// "2 eggs + 1 yolk", "⅛ tsp salt" and "a dozen eggs" are names that say how much, so
// nothing is worked out of them. Needed twice, they say so. "2% milk" and "5-spice powder"
// say no such thing.
const HOW_MANY = "half(?! (?:and|&) half)(?<!half (?:and|&) half)|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozens?|couple|few|several";
const HOLDS_NUMBER = new RegExp(String.raw`\p{N}(?!\p{N}*(?:%|-\p{L}))|\b(?:${HOW_MANY})\b|\p{N}-(?:${SHORTS}|${PACK})\b|^(?:an? )?(?:${SIZE} )?${PACK} `, "iu");
function timesOf({ name, wants }: Thing): string | undefined {
  const times = wants.reduce((all, one) => all + one.times, 0);
  return times !== 1 && HOLDS_NUMBER.test(name) ? `× ${timesInWords(times)}` : undefined;
}

export const needsSomething = (ingredients: string): boolean => partsOf(ingredients).some(({ lines }) => lines.length > 0);
// What one Recipe needs, as it is written.
export const thingsToBuy = (ingredients: string, onList: readonly string[]): Thing[] => thingsOf([{ ingredients, times: 1 }], onList);
