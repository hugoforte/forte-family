// What the page knows of the values of a Lab Report or a Body Scan, to ask a
// Member to look twice before a slip is saved: a point in the wrong place, or
// another unit. It says nothing of whether a value is well or ill, and it never
// changes or converts one.
import { oneLine, readResult, type ValueLine } from "../../convex/lib/reportValueRules";
import { formatDate } from "./time";

// A value of the same name in another report of this Member.
export type EarlierValue = ValueLine & { at: number };

// The units that labs print a test in, each with the numbers a living person
// can have, or nearly so. Wide on purpose: far wider than what is usual.
type Units = Record<string, readonly [number, number]>;
const salt = (low: number, high: number): Units => ({ "mmol/L": [low, high], "mEq/L": [low, high] });
const CHOLESTEROL: Units = { "mg/dL": [15, 1200], "mmol/L": [0.3, 14] };
const GLUCOSE: Units = { "mg/dL": [15, 1100], "mmol/L": [0.8, 60] };
const ENZYME: Units = { "U/L": [1, 20000], "IU/L": [1, 20000] };

// The first name is the one that the page offers.
const TESTS: [names: string[], units: Units][] = [
  [["Total cholesterol", "Cholesterol", "Cholesterol, total"], { "mg/dL": [40, 1200], "mmol/L": [1, 31] }],
  [["LDL cholesterol", "LDL", "LDL-C", "LDL chol calc", "LDL calculated"], CHOLESTEROL],
  [["HDL cholesterol", "HDL", "HDL-C"], { "mg/dL": [6, 200], "mmol/L": [0.15, 5] }],
  [["Triglycerides"], { "mg/dL": [15, 6000], "mmol/L": [0.2, 70] }],
  [["Glucose", "Blood glucose"], GLUCOSE],
  [["Glucose, fasting", "Fasting glucose"], GLUCOSE],
  [["Hemoglobin A1c", "HbA1c", "A1c"], { "%": [3, 20], "mmol/mol": [9, 195] }],
  [["Creatinine"], { "mg/dL": [0.1, 25], "µmol/L": [9, 2200] }],
  [["Urea nitrogen", "BUN"], { "mg/dL": [1, 250], "mmol/L": [0.3, 90] }],
  [["Uric acid"], { "mg/dL": [0.3, 25], "µmol/L": [18, 1500], "mmol/L": [0.01, 1.5] }],
  [["Sodium"], salt(90, 200)],
  [["Potassium"], salt(1, 12)],
  [["Chloride"], salt(50, 160)],
  [["Calcium"], { "mg/dL": [3, 20], "mmol/L": [0.7, 5] }],
  [["Magnesium"], { "mg/dL": [0.3, 12], "mmol/L": [0.1, 5], "mEq/L": [0.2, 10] }],
  [["ALT", "ALT (SGPT)"], ENZYME],
  [["AST", "AST (SGOT)"], ENZYME],
  [["Alkaline phosphatase", "ALP"], ENZYME],
  [["GGT"], ENZYME],
  [["Bilirubin, total", "Total bilirubin", "Bilirubin"], { "mg/dL": [0.05, 60], "µmol/L": [0.8, 1030] }],
  [["Albumin"], { "g/dL": [0.5, 8], "g/L": [5, 80] }],
  [["Total protein", "Protein, total"], { "g/dL": [2, 15], "g/L": [20, 150] }],
  [["CRP", "C-reactive protein"], { "mg/L": [0, 700], "mg/dL": [0, 70] }],
  [["Hemoglobin"], { "g/dL": [2, 25], "g/L": [20, 250], "mmol/L": [1.2, 15.5] }],
  [["Hematocrit"], { "%": [8, 75], "L/L": [0.08, 0.75] }],
  [["MCV"], { fL: [40, 160] }],
  [["Ferritin"], { "ng/mL": [1, 50000], "µg/L": [1, 50000] }],
  [["Iron"], { "µg/dL": [5, 1000], "µmol/L": [1, 180] }],
  [["Vitamin D", "Vitamin D, 25-OH", "25-OH vitamin D"], { "ng/mL": [2, 250], "nmol/L": [5, 625] }],
  [["Vitamin B12", "B12"], { "pg/mL": [40, 6000], "pmol/L": [30, 4500] }],
  [["TSH"], { "mIU/L": [0, 600], "µIU/mL": [0, 600], "mU/L": [0, 600] }],
  [["Free T4", "T4, free"], { "ng/dL": [0.1, 12], "pmol/L": [1, 155] }],
  [["Body fat"], { "%": [2, 75] }],
  [["Lean mass"], { lb: [15, 400], kg: [7, 180] }],
  [["Fat mass"], { lb: [1, 700], kg: [0.5, 320] }],
];

// "LDL-C" and "ldl c" are one name.
export const nameKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
// "mcg/dl" and "µg/dL" are one unit, and so are the two signs for micro.
const unitKey = (unit: string): string =>
  unit
    .toLowerCase()
    .replace(/[\s^]/g, "")
    .replace(/[µμ]|mc(?=g)/g, "u");

const BY_NAME = new Map(TESTS.flatMap(([names, units]) => names.map((name) => [nameKey(name), { name: names[0], units }] as const)));
const UNITS = new Set(TESTS.flatMap(([, units]) => Object.keys(units).map(unitKey)));
export const TEST_NAMES = TESTS.map(([[name]]) => name);
export const isSameUnit = (a: string | undefined, b: string | undefined): boolean => unitKey(a ?? "") === unitKey(b ?? "");

// A blood count prints "Lymphocytes" twice, as a share in % and as a count, and
// those are two tests. A test that labs print in % itself, as Hematocrit, is
// one, with the sign in its name or without.
type Named = Pick<ValueLine, "name" | "unit">;
const isInShares = (name: string) => "%" in (BY_NAME.get(nameKey(name))?.units ?? {});
const isShare = ({ name, unit }: Named) => name.includes("%") || unitKey(unit ?? "") === "%";
// One test under two of its names is one.
const baseKey = (name: string): string => BY_NAME.get(nameKey(name))?.name ?? nameKey(name);
const testKey = (value: Named): string => (isShare(value) && !isInShares(value.name) ? `${baseKey(value.name)} %` : baseKey(value.name));
const limitsFor = (name: string): Units | undefined => (name.includes("%") && !isInShares(name) ? undefined : BY_NAME.get(nameKey(name))?.units);
export const unitsOf = (name: string): string[] => Object.keys(limitsFor(name) ?? {});

// The values of each test together, in the order they come.
export function byTest<T extends ValueLine>(values: T[]): T[][] {
  const tests = new Map<string, T[]>();
  for (const value of values) {
    const key = testKey(value);
    const same = tests.get(key);
    if (same) same.push(value);
    else tests.set(key, [value]);
  }
  return [...tests.values()];
}

// "98 mg/dL", "24.1%", "negative": as it reads everywhere.
export const resultText = ({ result, unit }: Pick<ValueLine, "result" | "unit">): string => (unit === undefined ? result : unit === "%" ? `${result}%` : `${result} ${unit}`);
export const valueLine = (value: ValueLine): string => `${value.name} ${resultText(value)}`;
export const countText = (n: number): string => (n === 1 ? "1 value" : `${n} values`);

const either = (words: string[]) => new Intl.ListFormat("en", { type: "disjunction" }).format(words);
const units = (unit: string) => unit || "no unit";

// The values of the same test, newest first as they come.
const sameTest = (value: Named, earlier: EarlierValue[]): EarlierValue[] => (nameKey(value.name) === "" ? [] : earlier.filter((other) => testKey(other) === testKey(value)));

// The unit to fill in once the name is typed, and where it is from. Only what
// this Member's reports say: a guess that is wrong would be read over. None
// where the name alone does not tell a share from a count.
export function unitFor(name: string, earlier: EarlierValue[], before: Pick<ValueLine, "unit"> | undefined): { unit: string; from: EarlierValue | "before" } | null {
  const same = name.includes("%") ? sameTest({ name }, earlier) : nameKey(name) === "" ? [] : earlier.filter((other) => baseKey(other.name) === baseKey(name) && (isInShares(name) || !other.name.includes("%")));
  const [last] = same;
  if (same.some(({ at, unit }) => at === last.at && !isSameUnit(unit, last.unit))) return null;
  if (last?.unit !== undefined) return { unit: last.unit, from: last };
  const unit = before?.unit;
  if (last === undefined && unit !== undefined && unitsOf(name).some((known) => isSameUnit(known, unit))) return { unit, from: "before" };
  return null;
}

// The lab's own limits, where its words have them: "65 to 99", "< 130".
function limitsOf(range: string): { low?: number; high?: number } {
  // 1,200 has two readings here too.
  if (/\d,\d{3}/.test(range)) return {};
  // "-2 to 2": a minus, not a dash, and how many times off nought means nothing.
  if (/(^|to|[-–−])\s*[-−]\s*\d/i.test(range)) return {};
  const numbers = (range.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(",", ".")));
  if (numbers.length === 2) return { low: Math.min(...numbers), high: Math.max(...numbers) };
  if (numbers.length !== 1) return {};
  const isFrom = />|≥|\b(over|above|more|exceed|higher|greater|at least|min|minimum)\b/i.test(range);
  const isUpTo = /<|≤|\b(under|below|less|lower|up to|at most|max|maximum)\b/i.test(range);
  if (isFrom === isUpTo) return {};
  // "not over 130" is up to 130.
  return isFrom === /\b(not|no)\b/i.test(range) ? { high: numbers[0] } : { low: numbers[0] };
}

// How many times apart two numbers are before one of them looks like a slip of
// ten times. Five, and not ten: 98 typed as 980 is less than ten times off its
// range of up to 130, and off 142 the last time.
const FAR = 5;
const isFar = (a: number, b: number) => a > 0 && b > 0 && (a >= b * FAR || b >= a * FAR);

// Beside a range with two ends, three times are enough when the number would be
// in it with its point one place over: 2.1 typed as 21 beside 0.4 to 4.5.
const NEAR = 3;
function isFarFrom(number: number, { low, high }: { low?: number; high?: number }): boolean {
  if (high !== undefined && number > high && isFar(number, high)) return true;
  if (low !== undefined && number < low && isFar(number, low)) return true;
  if (low === undefined || high === undefined) return false;
  const isIn = (n: number) => n >= low && n <= high;
  return !isIn(number) && ((number >= high * NEAR && isIn(number / 10)) || (number <= low / NEAR && isIn(number * 10)));
}

// What makes the page ask to look at this value again, in words that say where
// to look. Nothing for one that looks as others do. `value` is one that can be
// read (parseLine).
export function doubtsOf(value: ValueLine, { others = [], earlier = [], now }: { others?: ValueLine[]; earlier?: EarlierValue[]; now: number }): string[] {
  const { name, result, unit = "", range = "" } = value;
  const number = readResult(result).value;
  const isNumber = /\d/.test(result);
  const doubts: string[] = [];
  const known = limitsFor(name);
  if (known && isNumber) {
    const prints = Object.keys(known);
    const [, limits] = Object.entries(known).find(([one]) => isSameUnit(one, unit)) ?? [];
    if (!limits) doubts.push(unit === "" ? `It has no unit. Labs print ${name} in ${either(prints)}.` : `Labs print ${name} in ${either(prints)}, and this says ${unit}.`);
    else if (number !== undefined && (number < limits[0] || number > limits[1])) {
      doubts.push(`${resultText(value)} is hardly possible for ${name}. Look at the point and at the unit.`);
    }
  }
  if (number !== undefined) {
    const same = sameTest(value, earlier);
    const before = same.find((one) => isSameUnit(one.unit, unit) && readResult(one.result).value !== undefined);
    if (before && isFar(number, readResult(before.result).value!)) {
      doubts.push(`That is far from ${before === same[0] ? "the last one" : "an earlier one"}, ${resultText(before)} on ${formatDate(before.at, now)}. Look at the point.`);
    }
    if (isFarFrom(number, limitsOf(range))) doubts.push("That is far from the range beside it. Look at the point, and at the range.");
  }
  // The unit, typed one field too late.
  if (UNITS.has(unitKey(range))) doubts.push(`${range} is a unit, and stands where the lab's range goes.`);
  if (others.some((other) => testKey(other) === testKey(value))) doubts.push(`${name} is in the list already.`);
  return doubts;
}

// Another unit than last time is common, and no slip by itself: it is said, and
// the numbers stand as they are.
export function unitNote({ name, unit, result }: ValueLine, earlier: EarlierValue[]): string | null {
  const [last] = sameTest({ name, unit }, earlier);
  if (!last || !/\d/.test(result) || !/\d/.test(last.result) || isSameUnit(last.unit, unit)) return null;
  return `Last time it was in ${units(last.unit ?? "")}. Nothing is converted.`;
}

export type LineField = "name" | "result" | "unit" | "range";
export const asLine = ({ name, result, unit, range }: Record<LineField, string>): ValueLine => ({ name, result, unit: oneLine(unit) || undefined, range: oneLine(range) || undefined });
