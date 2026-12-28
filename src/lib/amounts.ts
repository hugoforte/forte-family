// How much of one thing several lines need together: "500 g" and "1 kg" are "1.5 kg".
// Only amounts of the same kind are added up: g and kg, ml and l, tsp, tbsp and cup, oz
// and lb, plain numbers, or packs of one kind. Never cups to grams. The others stand side
// by side: "200 g + 1 can". A sum is rounded up, so that nobody buys too little, and what
// this does not understand stays as somebody typed it.
import { PACKS } from "./itemLines";

// The measures of a kitchen, which a list of shopping seldom has.
export const KITCHEN: Record<string, string> = {
  clove: "cloves", cup: "cups", dash: "dashes", drop: "drops", ear: "ears", envelope: "envelopes", gram: "grams", handful: "handfuls", kilo: "kilos", kilogram: "kilograms", knob: "knobs", pinch: "pinches", splash: "splashes", sprig: "sprigs", stalk: "stalks", tablespoon: "tablespoons", teaspoon: "teaspoons", ...PACKS,
};

// --- To read one. ----------------------------------------------------------------

// The sizes that a line can have twice. "A few" is none: nobody knows how many that is.
const SIZE = "(?:extra[- ]large|large|medium[- ]sized|medium|small|big|ripe|heaped|heaping|level|scant|good|generous)";
const SIGNS: Record<string, number> = { "¼": 1 / 4, "½": 1 / 2, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3 };
const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, half: 1 / 2, "half a": 1 / 2, "half an": 1 / 2, two: 2, three: 3, four: 4, five: 5, six: 6 };
const ONE_NUMBER = String.raw`(?:\d+ ?[¼½¾⅓⅔]|[¼½¾⅓⅔]|\d+ \d\/\d|\d\/\d|\d+(?:[.,]\d+)?)`;
const SOME = `(?:${ONE_NUMBER}(?:(?: ?[-–] ?| to | or )${ONE_NUMBER})?|half an?|half|an?|one|two|three|four|five|six)`;

function numberOf(text: string): number {
  // A thousand and a half in one country, and one and a half in another.
  if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(text)) return NaN;
  const [, whole = "", sign] = /^(\d*) ?([¼½¾⅓⅔])$/.exec(text) ?? [];
  if (sign) return Number(whole) + SIGNS[sign];
  const [, before = "0", above, below] = /^(?:(\d+) )?(\d)\/(\d)$/.exec(text) ?? [];
  return above ? Number(before) + Number(above) / Number(below) : Number(text.replace(",", "."));
}

type Range = { low: number; high: number };
function rangeOf(text: string): Range | null {
  const word = WORDS[text.toLowerCase()];
  const [low, high = low] = word === undefined ? text.split(/ ?[-–] ?| to | or /).map(numberOf) : [word];
  return low > 0 && high >= low && Number.isFinite(high) ? { low, high } : null;
}

// `size` counts in the smallest unit of its kind, and `parts` are the parts of one that a
// person can measure. As few as `least` and as many as `most` are said in it.
type Unit = { kind: string; size: number; one: string; many: string; parts: readonly number[]; least?: number; most?: number };
const WHOLE = [1];
const QUARTERS = [1 / 4, 1 / 2, 3 / 4, 1];
const THIRDS = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1];
const same = (name: string) => ({ one: name, many: name });
const GRAM: Unit = { kind: "weight", size: 1, ...same("g"), parts: WHOLE };
const ML: Unit = { kind: "volume", size: 1, ...same("ml"), parts: WHOLE };
// The biggest first: a sum is written in the biggest one that a line has, or in a
// smaller one that says it better.
const SPOONS: Unit[] = [
  { kind: "spoons", size: 48, one: "cup", many: "cups", parts: THIRDS, least: 1 / 4 },
  { kind: "spoons", size: 3, ...same("tbsp"), parts: [1 / 2, 1], least: 1, most: 12 },
  { kind: "spoons", size: 1, ...same("tsp"), parts: THIRDS, most: 12 },
];
const POUNDS: Unit[] = [
  { kind: "pounds", size: 16, ...same("lb"), parts: QUARTERS, least: 1 / 4 },
  { kind: "pounds", size: 1, ...same("oz"), parts: QUARTERS, most: 15 },
];
const COUNT: Unit = { kind: "count", size: 1, ...same(""), parts: WHOLE };
const LADDERS: Record<string, Unit[]> = { spoons: SPOONS, pounds: POUNDS, count: [COUNT] };

const ofSize = (unit: Unit, size: number): Unit => ({ ...unit, size });
const measure = (one: string, many = `${one}s`): Unit => ({ kind: one, size: 1, one, many, parts: QUARTERS });
const [CUP, TBSP, TSP] = SPOONS;
const [LB, OZ] = POUNDS;
const [KG, CL, DL, L] = [ofSize(GRAM, 1000), ofSize(ML, 10), ofSize(ML, 100), ofSize(ML, 1000)];
const [PINT, QUART, GALLON, FL_OZ] = [measure("pint"), measure("quart"), measure("gallon"), measure("fl oz", "fl oz")];
const UNITS: Record<string, Unit> = {
  g: GRAM, gr: GRAM, gram: GRAM, grams: GRAM, kg: KG, kilo: KG, kilos: KG, kilogram: KG, kilograms: KG,
  ml: ML, mls: ML, cl: CL, dl: DL, l: L, liter: L, liters: L, litre: L, litres: L,
  t: TSP, tsp: TSP, tsps: TSP, teaspoon: TSP, teaspoons: TSP, tbs: TBSP, tbsp: TBSP, tbsps: TBSP, tablespoon: TBSP, tablespoons: TBSP, c: CUP, cup: CUP, cups: CUP,
  oz: OZ, ounce: OZ, ounces: OZ, lb: LB, lbs: LB, pound: LB, pounds: LB,
  "fl oz": FL_OZ, "fl. oz": FL_OZ, pt: PINT, pts: PINT, pint: PINT, pints: PINT, qt: QUART, qts: QUART, quart: QUART, quarts: QUART, gal: GALLON, gallon: GALLON, gallons: GALLON,
  dozen: ofSize(COUNT, 12),
};
const PACK_OF = new Map(Object.entries({ ...KITCHEN, pkg: "packages" }).flatMap(([one, many]) => [one, many].map((word) => [word, { one: one === "pkg" ? "package" : one, many }] as const)));
PACK_OF.set("pkgs", PACK_OF.get("pkg")!);

function unitOf(word: string): Unit | undefined {
  if (word === "T" || word === "T.") return TBSP;
  const name = word.toLowerCase().replace(/\.$/, "");
  if (Object.hasOwn(UNITS, name)) return UNITS[name];
  const pack = PACK_OF.get(name);
  return pack && { kind: pack.one, size: 1, ...pack, parts: WHOLE };
}
const isPack = (unit: Unit) => PACK_OF.has(unit.one) && unit.parts === WHOLE && unit.kind === unit.one;

type Read = Range & { unit: Unit };
const of = ({ low, high }: Range, unit: Unit, times = 1): Read => ({ low: low * unit.size * times, high: high * unit.size * times, unit });

const TWO = new RegExp(`^(${ONE_NUMBER}) ?([a-z]+) (${ONE_NUMBER}) ?([a-z]+)$`, "i");
const TIMES = new RegExp(`^(\\d{1,2}) ?[x×] ?(${ONE_NUMBER}) ?([a-z]+)$`, "i");
// 400 g tin, 2 x 400 g tins and 1 14-oz can. The 1 of "1 1/2 lb bag" counts no bags.
const EACH_FIRST = new RegExp(`^(?:(\\d{1,2})(?: ?[x×] | (?!\\d\\/\\d|[¼½¾⅓⅔])))?(${ONE_NUMBER})[ -]?([a-z]+) ([a-z]+)$`, "i");
const EACH_INSIDE = new RegExp(`^(\\d{1,2}) \\((${ONE_NUMBER})[ -]?([a-z]+)\\) ([a-z]+)$`, "i");
const EACH_LAST = new RegExp(`^(1|an?|one) ([a-z]+) \\((${ONE_NUMBER})[ -]?([a-z]+)\\)$`, "i");
const PLAIN = new RegExp(`^(?:(${SOME})(?: |(?=[a-z]+\\.?$)|$))?(?:(${SIZE})(?: |$))?(fl\\.? oz|[a-z]+\\.?)?$`, "i");
const WITH_NOTE = new RegExp(`^(.+?) \\(${ONE_NUMBER}[ -]?[a-z]+\\)$`, "i");

function packsOf(count: string, each: string, eachWord: string, packWord: string): Read | null {
  const [eachUnit, pack] = [unitOf(eachWord), unitOf(packWord)];
  const [many, one] = [rangeOf(count), rangeOf(each)];
  if (!eachUnit || !pack || !isPack(pack) || isPack(eachUnit) || eachUnit.kind === "count" || !many || !one) return null;
  const note = `${each.replace(",", ".")} ${eachUnit.size === 1000 ? (eachUnit.kind === "weight" ? "kg" : "l") : eachWord.toLowerCase()}`;
  return of(many, { ...pack, kind: `${pack.one} ${note}`, one: `${pack.one} (${note})`, many: `${pack.many} (${note} each)` });
}

function readAmount(text: string): Read | null {
  const [, times, each, word] = TIMES.exec(text) ?? [];
  if (times) {
    const [range, unit] = [rangeOf(each), unitOf(word)];
    return range && unit && !isPack(unit) && unit.kind !== "count" ? of(range, unit, Number(times)) : null;
  }
  // 1 lb 4 oz.
  const [, n1, u1, n2, u2] = TWO.exec(text) ?? [];
  // "1 to 2 lb" is no such one.
  const big = n1 && unitOf(u1);
  if (big) {
    const small = unitOf(u2);
    const [a, b] = [rangeOf(n1), rangeOf(n2)];
    if (!small || !a || !b || big.kind !== small.kind || big.size <= small.size) return null;
    const all = a.low * big.size + b.low * small.size;
    return { low: all, high: all, unit: big };
  }
  const [, count, eachFirst, eachWord, packWord] = EACH_FIRST.exec(text) ?? [];
  // "200 g slices" does not say how many.
  if (packWord && unitOf(packWord) && unitOf(eachWord)) return count || KITCHEN[packWord.toLowerCase()] ? packsOf(count ?? "1", eachFirst, eachWord, packWord) : null;
  const inside = EACH_INSIDE.exec(text);
  if (inside) return packsOf(inside[1], inside[2], inside[3], inside[4]);
  const last = EACH_LAST.exec(text);
  const packs = last && packsOf(last[1], last[3], last[4], last[2]);
  if (packs) return packs;
  // "1 cup (240 ml)" says one amount in two ways. "2 cans (800 g)" does not say whether
  // that is each of them.
  const [, noted] = WITH_NOTE.exec(text) ?? [];
  if (noted) {
    const read = readAmount(noted);
    return read && (read.unit.parts !== WHOLE || read.unit.kind in METRIC) ? read : null;
  }
  const [whole, some, size, unitWord] = PLAIN.exec(text) ?? [];
  if (!whole) return null;
  const unit = unitWord === undefined ? COUNT : unitOf(unitWord);
  // "Pinch" is one, and "g" or "large" is nothing.
  const range = some !== undefined ? rangeOf(some) : unit && isPack(unit) ? { low: 1, high: 1 } : null;
  if (!unit || !range) return null;
  if (size === undefined) return of(range, unit);
  // A scant liter is no thousand scant milliliters, and a good dozen no twelve good ones.
  if (unit.size !== 1 && (unit.kind in METRIC || unit.kind === "count")) return null;
  const words = size.toLowerCase();
  const name = (one: string) => (one === "" ? words : `${words} ${one}`);
  return of(range, { ...unit, kind: `${words} ${unit.one}`, size: 1, one: name(unit.one), many: name(unit.many), parts: unit.kind === "count" || isPack(unit) ? WHOLE : QUARTERS });
}

// --- To write one. ---------------------------------------------------------------

// 0.1 + 0.2 is a little more than 0.3 for a computer.
const NEARLY = 1e-6;
const upTo = (value: number, step: number) => Math.ceil(value / step - NEARLY) * step;
function upToPart(value: number, parts: readonly number[]): number {
  const whole = Math.floor(value + NEARLY);
  const rest = value - whole;
  return rest < NEARLY ? whole : whole + parts.find((part) => part >= rest - NEARLY)!;
}

const PART_NAMES: readonly [number, string][] = [[1 / 4, "1/4"], [1 / 3, "1/3"], [1 / 2, "1/2"], [2 / 3, "2/3"], [3 / 4, "3/4"]];
function inWords(value: number): string {
  const whole = Math.floor(value + NEARLY);
  const part = PART_NAMES.find(([size]) => Math.abs(value - whole - size) < NEARLY)?.[1];
  return [whole > 0 && String(whole), part].filter(Boolean).join(" ");
}

function written(low: string, high: string, { one, many }: { one: string; many: string }, isMany: boolean): string {
  const range = low === high ? high : `${low}${/\//.test(low + high) ? " to " : "-"}${high}`;
  return `${range} ${isMany ? many : one}`.trimEnd();
}

const METRIC: Record<string, string> = { weight: "kg", volume: "l" };
function inMetric({ low, high }: Range, { kind, one }: Unit): string {
  const step = (value: number) => (value >= 1000 || (value >= 100 && Math.abs(value - Math.round(value)) > NEARLY) ? 10 : value < 10 ? 0.5 : 1);
  const most = upTo(high, step(high));
  // Its step can be the bigger one: 200.5 to 202 g is no 210 to 202 g.
  const least = Math.min(upTo(low, step(low)), most);
  const isBig = most >= 1000;
  // To half a gram, which is the smallest step.
  const said = (value: number) => String(Number((isBig ? value / 1000 : value).toFixed(4)));
  return written(said(least), said(most), same(isBig ? METRIC[kind] : one), false);
}

function inUnits(range: Range, biggest: Unit): string {
  const ladder = LADDERS[biggest.kind] ?? [biggest];
  const from = ladder.filter(({ size }) => size <= biggest.size);
  const first = Math.max(0, from.findIndex(({ size, least = 0 }) => range.high / size >= least - NEARLY));
  const fits = from.slice(first).filter(({ size, most = Infinity }, i) => i === 0 || range.high / size <= most + NEARLY);
  const up = (value: number, { size, parts }: Unit) => upToPart(value / size, parts);
  const best = fits.reduce((a, b) => (up(range.high, b) * b.size < up(range.high, a) * a.size - NEARLY ? b : a));
  const high = up(range.high, best);
  return written(inWords(up(range.low, best)), inWords(high), best, high > 1 + NEARLY);
}

// How many times something is needed: "1 1/2", and "1.17" where no such part says it.
export function timesInWords(times: number): string {
  const said = inWords(times);
  const whole = Math.floor(times + NEARLY);
  return Math.abs(times - whole) < NEARLY || said.includes("/") ? said : String(Number(upTo(times, 0.01).toFixed(2)));
}

// --- The sum. --------------------------------------------------------------------

// What one line says, and how many times that is needed.
export type Needed = { amount?: string; times: number };
type Sum = Range & { unit: Unit | null; text: string; isAsTyped: boolean };

// Of each kind by itself, and not of the lines without an amount.
function sumsOf(needed: readonly Needed[]): Map<string, Sum> {
  const sums = new Map<string, Sum>();
  for (const { amount, times } of needed) {
    if (amount === undefined) continue;
    const read = readAmount(amount);
    const { low, high, unit } = read ?? { low: 1, high: 1, unit: null };
    const key = unit ? unit.kind : `as typed: ${amount.toLowerCase()}`;
    const was = sums.get(key);
    const biggest = was?.unit && unit && was.unit.size > unit.size ? was.unit : unit;
    sums.set(key, { low: (was?.low ?? 0) + low * times, high: (was?.high ?? 0) + high * times, unit: biggest, text: was?.text ?? amount, isAsTyped: !was && times === 1 });
  }
  return sums;
}

// Whether as much as the one is no less than the other. Of kinds that cannot be added up
// nobody can tell, so each has to be there. A line without an amount counts as a time.
export function isEnough(had: readonly Needed[], needed: readonly Needed[]): boolean {
  const bare = (lines: readonly Needed[]) => lines.reduce((all, { amount, times }) => (amount === undefined ? all + times : all), 0);
  const there = sumsOf(had);
  return bare(needed) <= bare(had) + NEARLY && [...sumsOf(needed)].every(([kind, { high }]) => high <= (there.get(kind)?.high ?? 0) + NEARLY);
}

export function sumOf(needed: readonly Needed[]): string | undefined {
  const sums = sumsOf(needed);
  if (sums.size === 0) return undefined;
  const all = [...sums.values()].map((sum) => {
    if (sum.isAsTyped) return sum.text;
    if (!sum.unit) return `${sum.text} × ${timesInWords(sum.high)}`;
    return sum.unit.kind in METRIC ? inMetric(sum, { ...sum.unit, one: sum.unit.kind === "weight" ? "g" : "ml" }) : inUnits(sum, sum.unit);
  });
  return [...all, ...(needed.some(({ amount }) => amount === undefined) ? ["some"] : [])].join(" + ");
}
