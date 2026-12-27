// Finds the Recipe in a page of the open web: the one that the page itself describes
// for machines, as schema.org says, in application/ld+json. The page is a stranger's
// (readPage.ts), so it is never run or shown, nothing here takes longer than the page is
// long, and what comes out is plain text for the form of a Recipe, with no tag in it and
// no sign that nobody can see.
//
// It gives what the app keeps, and nothing else that a page says: no picture, no
// description, no review, and no claim of what somebody can eat (ADR-0017).
import { MAX_INGREDIENTS, MAX_RECIPE_NAME, MAX_SERVINGS, MAX_STEPS, type RecipeFields } from "./recipeRules";

export type FoundRecipe = Pick<RecipeFields, "name" | "servings" | "time" | "ingredients" | "steps">;

// --- Plain text. -----------------------------------------------------------------

const SIGNS: Record<string, string> = {
  ...{ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", hellip: "…", bull: "•", middot: "·" },
  ...{ frac12: "½", frac13: "⅓", frac23: "⅔", frac14: "¼", frac34: "¾", frac18: "⅛", frac38: "⅜", frac58: "⅝", frac78: "⅞", frasl: "/", times: "×", deg: "°" },
  ...{ ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„", laquo: "«", raquo: "»" },
  ...{ szlig: "ß", aelig: "æ", AElig: "Æ", oelig: "œ", OElig: "Œ", oslash: "ø", Oslash: "Ø", shy: "", zwj: "", zwnj: "" },
};
// "eacute" is an e and its accent.
const ACCENTS: Record<string, string> = { grave: "\u0300", acute: "\u0301", circ: "\u0302", tilde: "\u0303", uml: "\u0308", ring: "\u030A", cedil: "\u0327" };

function signOf(whole: string, name: string): string {
  if (name[0] === "#") {
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : "";
  }
  const [, letter, accent] = /^([a-z])(grave|acute|circ|tilde|uml|ring|cedil)$/i.exec(name) ?? [];
  return (Object.hasOwn(SIGNS, name) ? SIGNS[name] : undefined) ?? (letter ? (letter + ACCENTS[accent]).normalize("NFC") : whole);
}

// Signs that nobody sees, which could hide words from whoever reads: those of no width,
// those that turn the text after them around, of control, of private use, and half ones.
const UNSEEN = /(?![\n\t])[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}\p{Co}\p{Cs}\p{Cn}]/gu;
const seen = (text: string): string => text.replace(/\r\n?/g, "\n").replace(UNSEEN, "").replaceAll("\u2044", "/");

const withoutTags = (text: string): string =>
  text
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<(script|style)\b[^<>]*>[\s\S]*?(?:<\/\1[^<>]*>|$)/gi, "")
    .replace(/<\/?(?:br|p|div|li|ul|ol|h[1-6]|tr|table|section)\b[^<>]*>/gi, "\n")
    .replace(/<[a-z/!?][^<>]*>/gi, "");

// A page can write a tag as "&lt;b&gt;", and also that once more, so all of it is done
// twice. What still looks like the beginning of a tag after that loses its "<".
function plain(raw: unknown): string {
  let text = typeof raw === "string" ? raw : typeof raw === "number" ? String(raw) : "";
  for (let i = 0; i < 2; i++) text = withoutTags(seen(text)).replace(/&(#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]{1,9});/gi, signOf);
  return withoutTags(seen(text)).replace(/<(?=[a-z/!?])/gi, "");
}

const oneLine = (raw: unknown): string => plain(raw).replace(/\s+/g, " ").trim();
const linesOf = (raw: unknown): string[] =>
  plain(raw)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line !== "");

const cut = (text: string, length: number): string => text.slice(0, length).replace(/\p{Cs}$/u, "").trim();
// One sign more than a Recipe may have, so that whoever saves it hears that it is too
// long, and does not lose the end of it unseen.
const cutAfter = (text: string, length: number): string => text.slice(0, length + 1);

// --- What a page says for machines. ------------------------------------------------

type Thing = Record<string, unknown>;
const isThing = (value: unknown): value is Thing => typeof value === "object" && value !== null && !Array.isArray(value);
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);
const isOfType = (thing: Thing, type: string): boolean => listOf(thing["@type"]).some((one) => typeof one === "string" && one.replace(/^https?:\/\/schema\.org\//, "") === type);

const MAX_DEPTH = 8;
const MAX_THINGS = 10_000;

// A line end inside of a text is wrong in JSON, and pages have it.
function mended(json: string): string {
  let [text, isInText] = ["", false];
  for (let i = 0; i < json.length; i++) {
    const sign = json[i];
    if (sign === '"') isInText = !isInText;
    text += sign >= " " ? sign : isInText && sign === "\n" ? "\\n" : " ";
    if (isInText && sign === "\\") text += json[++i] ?? "";
  }
  return text;
}

function parsed(json: string): unknown {
  for (const text of [() => json, () => mended(json)]) {
    try {
      return JSON.parse(text());
    } catch {
      // Not in this way.
    }
  }
  return undefined;
}

// Each script is passed over as a whole, so a text inside of one begins no other.
function* scriptsOf(html: string): Generator<string> {
  const begins = /<script\b([^<>]*)>/gi;
  const ends = /<\/script/gi;
  for (let begin = begins.exec(html); begin; begin = begins.exec(html)) {
    ends.lastIndex = begins.lastIndex;
    const end = ends.exec(html);
    if (!end) return;
    if (/\btype\s*=\s*["']?\s*application\/ld(?:\+|&#x2b;|&#43;)json/i.test(begin[1].slice(0, 1_000))) yield html.slice(begins.lastIndex, end.index);
    begins.lastIndex = ends.lastIndex;
  }
}

const INSIDE = ["@graph", "mainEntity", "mainEntityOfPage", "itemListElement", "item"];

// All things that a page describes, those outside first.
function* thingsOf(root: unknown): Generator<Thing> {
  let level = [root];
  let left = MAX_THINGS;
  for (let depth = 0; depth < MAX_DEPTH && level.length > 0; depth++) {
    const next: unknown[] = [];
    for (const value of level) {
      if (left-- === 0) return;
      if (isThing(value)) {
        yield value;
        for (const key of INSIDE) if (key in value) next.push(value[key]);
      } else if (Array.isArray(value)) for (const one of value.slice(0, MAX_THINGS)) next.push(one);
    }
    level = next;
  }
}

// --- A Recipe. ---------------------------------------------------------------------

function ingredientsOf({ recipeIngredient, ingredients }: Thing): string[] {
  const all = (raw: unknown) => (typeof raw === "string" ? linesOf(raw) : listOf(raw).map((one) => oneLine(isThing(one) ? (one.text ?? one.name) : one))).filter((line) => line !== "");
  const lines = all(recipeIngredient);
  return lines.length > 0 ? lines : all(ingredients);
}

// The steps, one a line, and a part of them under its name as somebody would type it.
function stepsOf(raw: unknown, depth = 0): string[] {
  if (depth > MAX_DEPTH) return [];
  if (Array.isArray(raw)) return raw.flatMap((one) => stepsOf(one, depth + 1));
  if (!isThing(raw)) return linesOf(raw);
  const inside = stepsOf(raw.itemListElement ?? raw.steps ?? raw.item, depth + 1);
  if (inside.length === 0) return linesOf(raw.text || raw.name);
  const name = isOfType(raw, "HowToSection") ? oneLine(raw.name).replace(/\s*:$/, "") : "";
  return name === "" ? inside : ["", `${name}:`, ...inside];
}

// "PT1H30M", in minutes.
function minutesOf(raw: unknown): number {
  const [, days = 0, hours = 0, minutes = 0] = /^P(?:0+Y)?(?:0+M)?(?:(\d{1,3})D)?(?:T(?:(\d{1,4}(?:\.\d{1,2})?)H)?(?:(\d{1,5})M)?(?:[\d.]{1,9}S)?)?$/i.exec(oneLine(raw)) ?? [];
  return Math.round(Number(days) * 24 * 60 + Number(hours) * 60 + Number(minutes));
}

function timeOf({ totalTime, prepTime, cookTime }: Thing): string {
  const all = minutesOf(totalTime) || minutesOf(prepTime) + minutesOf(cookTime);
  const [days, hours, minutes] = [Math.floor(all / (24 * 60)), Math.floor(all / 60) % 24, all % 60];
  return [days && `${days} ${days === 1 ? "day" : "days"}`,hours && `${hours} h`, minutes && `${minutes} min`].filter(Boolean).join(" ");
}

// A page often has both "12" and "12 muffins", and the longer one says more.
function servingsOf({ recipeYield, yield: old }: Thing): string {
  const all = listOf(recipeYield ?? old).map((one) => (isThing(one) ? oneLine(`${plain(one.value)} ${plain(one.unitText)}`) : oneLine(one)));
  return all.reduce((longest, one) => (one.length > longest.length && one.length <= MAX_SERVINGS ? one : longest), "");
}

function recipeOf(thing: Thing, title: string): FoundRecipe | null {
  const [ingredients, steps] = [ingredientsOf(thing).join("\n"), stepsOf(thing.recipeInstructions).join("\n").trim()];
  if (ingredients === "" && steps === "") return null;
  const [servings, time] = [servingsOf(thing), timeOf(thing)];
  return {
    name: cut(oneLine(thing.name), MAX_RECIPE_NAME) || title,
    ...(servings !== "" && { servings }),
    ...(time !== "" && { time }),
    ingredients: cutAfter(ingredients, MAX_INGREDIENTS),
    steps: cutAfter(steps, MAX_STEPS),
  };
}

// What the page calls itself, for a Recipe that somebody pastes by hand.
function titleOf(html: string): string {
  for (const [tag] of html.matchAll(/<meta\b[^<>]*>/gi)) {
    const [, , title] = (/\bproperty\s*=\s*["']?og:title\b/i.test(tag) && /\bcontent\s*=\s*(["'])(.*?)\1/is.exec(tag)) || [];
    if (title) return cut(oneLine(title), MAX_RECIPE_NAME);
  }
  return cut(oneLine(/<title\b[^<>]*>([^<]*)/i.exec(html)?.[1]), MAX_RECIPE_NAME);
}

// The first Recipe of the page that says something, and the page's title in any case.
export function findRecipe(html: string): { title: string; recipe: FoundRecipe | null } {
  const title = titleOf(html);
  for (const json of scriptsOf(html)) {
    for (const thing of thingsOf(parsed(json))) {
      const recipe = isOfType(thing, "Recipe") ? recipeOf(thing, title) : null;
      if (recipe) return { title, recipe };
    }
  }
  return { title, recipe: null };
}
