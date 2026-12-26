// How a value of a Lab Report or a Body Scan is read from what a Member typed,
// free of the database: the app shows with this what it understood before the
// save, and the backend stores what this says. No message here repeats what was
// typed: a refusal is logged, and a health value never is (ADR-0012).
//
// A wrong number is worse than none. So what can be read in two ways is not
// read at all, and nothing is ever rounded or converted.
import { ConvexError } from "convex/values";

// How such a value is stored (schema.ts), whatever the lab calls it.
export const VALUE_KIND = "reportValue";
export const MAX_VALUES = 100;
export const MAX_VALUE_NAME = 80;
export const MAX_VALUE_UNIT = 30;
export const MAX_VALUE_RANGE = 80;
// More digits than any lab prints, and few enough to be held exactly.
const MAX_DIGITS = 12;

// What a lab prints instead of a number. Only these: any other word could as
// well be a slip.
export const RESULT_WORDS = ["negative", "positive", "not detected", "detected", "non-reactive", "reactive", "none", "trace", "normal", "abnormal"] as const;

// One value as it is typed, sent and shown. `id` for one that is there already.
export type ValueLine = { id?: string; name: string; result: string; unit?: string; range?: string };
// A result as it is stored: the lab's words, and its number where it is one.
export type Result = { text: string; value?: number };

export const oneLine = (raw: unknown): string => (typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "");

const NOT_READ =
  "The app cannot read this result. Type a number as 5.6, or <5, or a word such as negative, with the unit in its own field. Leave out a line that does not fit: it can be read in the file.";
const TWO_WAYS = "This can be read in two ways. Type 1200 without the comma, or 1.2 with a point.";

// The number as it is kept, with a point and the lab's own zeros at the end.
function digitsOf(typed: string): string {
  if (/^\d+(\.\d+)?$/.test(typed)) return typed;
  if (/^\.\d+$/.test(typed)) return `0${typed}`;
  // 1,234,567 and 1,234.5 have one reading.
  if (/^\d{1,3}(,\d{3}){2,}(\.\d+)?$/.test(typed) || /^\d{1,3},\d{3}\.\d+$/.test(typed)) return typed.replaceAll(",", "");
  // 5,6 is 5.6 and 0,123 is 0.123, but 1,200 is 1200 to one lab and 1.2 to another.
  if (/^\d+,\d+$/.test(typed)) {
    if (/^[1-9]\d{0,2},\d{3}$/.test(typed)) throw new ConvexError(TWO_WAYS);
    return typed.replace(",", ".");
  }
  throw new ConvexError(NOT_READ);
}

// What a lab printed, or a ConvexError that says how to type it.
export function readResult(raw: unknown): Result {
  const typed = oneLine(raw).toLowerCase();
  if (typed === "") throw new ConvexError("Type the result");
  if ((RESULT_WORDS as readonly string[]).includes(typed)) return { text: typed };
  const [, sign, rest] = /^(<=|>=|[<>≤≥]|[-−+])?\s*(.*)$/.exec(typed)!;
  const digits = digitsOf(rest);
  // 0142: a digit too many, or a point left out.
  if (/^0\d/.test(digits)) throw new ConvexError(NOT_READ);
  if (digits.replace(".", "").length > MAX_DIGITS) throw new ConvexError("This number is too long for a result. Look at it again.");
  if (sign === undefined || sign === "+") return { text: digits, value: Number(digits) };
  if (sign === "-" || sign === "−") return { text: `-${digits}`, value: -Number(digits) + 0 };
  // Below or above what the lab can measure is no number to count with.
  return { text: `${{ "<=": "≤", ">=": "≥" }[sign] ?? sign}${digits}` };
}

// One line as it is kept: its result as the lab's words, which read as
// themselves when they are read again.
export function parseLine(raw: Record<string, unknown>): ValueLine & Result {
  const name = oneLine(raw.name);
  if (name === "") throw new ConvexError("Type what was measured, such as LDL cholesterol");
  if (name.length > MAX_VALUE_NAME) throw new ConvexError(`What was measured is at most ${MAX_VALUE_NAME} characters`);
  const result = readResult(raw.result);
  const unit = oneLine(raw.unit);
  if (unit.length > MAX_VALUE_UNIT) throw new ConvexError(`A unit is at most ${MAX_VALUE_UNIT} characters`);
  // The result in the field of the unit, or both in one.
  if (/^[-−+]?\d+([.,]\d+)?$/.test(unit)) throw new ConvexError("This is a number, not a unit");
  // The range, typed one field too early.
  if (/^(under|over|below|above|less|more|up to|at least|at most|[<>≤≥])/i.test(unit) || /^\d+([.,]\d+)?\s*(to|-|–)\s*\d+([.,]\d+)?$/i.test(unit)) throw new ConvexError("This is a range, not a unit");
  const range = oneLine(raw.range);
  if (range.length > MAX_VALUE_RANGE) throw new ConvexError(`The lab's range is at most ${MAX_VALUE_RANGE} characters`);
  return { name, result: result.text, ...result, unit: unit === "" ? undefined : unit, range: range === "" ? undefined : range };
}

export const sameLine = (a: ValueLine, b: ValueLine): boolean => a.name === b.name && a.result === b.result && a.unit === b.unit && a.range === b.range;
