// A trend, a Baseline and an Alert in the words and the unit the Member reads.
import type { Alert, Baseline, Range } from "../../convex/lib/healthRules";
import { OBSERVATION_KINDS, type ObservationKind } from "../../convex/lib/observationRules";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import type { Axis, Point } from "./chart";
import { kindName, measureOf, valueText, type Value } from "./health";
import { trimmed } from "./numbers";
import { formatDate, formatDayNumber } from "./time";

const HOUR = 60;
// How far apart the lines across a chart may be, in the unit shown. The first
// is as close as it gets, so that a usual day's difference stays a small one.
const STEPS: Record<ObservationKind, number[]> = {
  weight: [1, 2, 5, 10, 20, 50],
  bodyFat: [1, 2, 5, 10, 20],
  bloodPressure: [10, 20, 50],
  pulse: [5, 10, 20, 50],
  sleep: [HOUR, 2 * HOUR, 4 * HOUR, 6 * HOUR],
  height: [1, 2, 5, 10, 20, 50],
};
// A pound is less than half a kilogram, so lines a pound apart would make the
// same difference look twice as large.
const POUNDS = [2, 5, 10, 20, 50];
export function stepsOf(kind: string, unit: WeightUnit): number[] {
  if (kind === "weight" && unit === "lb") return POUNDS;
  return Object.hasOwn(STEPS, kind) ? STEPS[kind as ObservationKind] : [1, 2, 5, 10, 20, 50, 100];
}

// A stored number as it is drawn: in the unit shown, Sleep in minutes.
export const drawn = (kind: string, stored: number, unit: WeightUnit): number => stored / (measureOf(kind, unit)?.size ?? 1);

// The line of a trend, and for a blood pressure the lower number's under it.
export function linesThrough(kind: string, points: (Omit<Value, "kind"> & { at: number })[], unit: WeightUnit): Point[][] {
  const upper = points.map((p) => ({ at: p.at, value: drawn(kind, p.value, unit) }));
  const lower = points.flatMap((p) => (p.second === undefined ? [] : [{ at: p.at, value: drawn(kind, p.second, unit) }]));
  return lower.length > 0 ? [upper, lower] : [upper];
}

// What stands beside the lines across a chart, the unit once above them.
export function unitOf(kind: string, unit: WeightUnit): string {
  if (kind === "sleep") return "hours";
  return measureOf(kind, unit)?.short ?? (Object.hasOwn(OBSERVATION_KINDS, kind) ? OBSERVATION_KINDS[kind as ObservationKind].unit : "");
}
export const linesOf = (kind: string, axis: Axis): string[] => axis.lines.map((n) => String(kind === "sleep" ? n / HOUR : n));

// To a tenth at most: a Baseline is no sharper than that.
function oneNumber(kind: string, stored: number, unit: WeightUnit): string {
  const decimals = kind === "weight" || kind === "height" || kind === "bodyFat" ? 1 : 0;
  return trimmed(drawn(kind, stored, unit), decimals);
}

// "58 to 63 bpm", "7 h 10 min to 8 h", and "60 bpm" when both ends read alike.
export function rangeText(kind: string, { low, high }: Range, unit: WeightUnit): string {
  if (kind === "sleep") {
    const [from, to] = [low, high].map((value) => valueText({ kind, value: Math.round(value) }, unit));
    return from === to ? from : `${from} to ${to}`;
  }
  const [from, to] = [low, high].map((value) => oneNumber(kind, value, unit));
  const after = unitOf(kind, unit);
  return `${from === to ? from : `${from} to ${to}`}${after === "%" || after === "" ? after : ` ${after}`}`;
}

// The same for a pair: "upper 112 to 124, lower 70 to 78 mmHg".
export function rangesText(kind: string, { value, second }: Baseline, unit: WeightUnit): string {
  if (!second) return rangeText(kind, value, unit);
  const upper = rangeText(kind, value, unit).replace(` ${unitOf(kind, unit)}`, "");
  return `upper ${upper}, lower ${rangeText(kind, second, unit)}`;
}

// From the lowest to the highest of some values.
export function spreadOf(values: Omit<Value, "kind">[]): Baseline {
  const spread = (of: number[]) => ({ low: Math.min(...of), high: Math.max(...of) });
  const seconds = values.flatMap((o) => (o.second === undefined ? [] : [o.second]));
  return { value: spread(values.map((o) => o.value)), ...(seconds.length > 0 ? { second: spread(seconds) } : {}) };
}

// "Up 2.2 cm", "Down 35 min", "The same", and for a pair "Upper up 4, lower
// down 2 mmHg". Subtracted as the Member reads them, so it agrees with them.
export function changeText(kind: string, from: Omit<Value, "kind">, to: Omit<Value, "kind">, unit: WeightUnit): string {
  const measure = measureOf(kind, unit);
  const read = (value: number) => (measure ? Number(trimmed(value / measure.size, 2)) * measure.size : value);
  const by = (a: number, b: number) => {
    const change = read(b) - read(a);
    const size = valueText({ kind, value: Number(Math.abs(change).toFixed(4)) }, unit);
    return Number(trimmed(Math.abs(change) / (measure?.size ?? 1), 2)) === 0 ? "the same" : `${change > 0 ? "up" : "down"} ${size}`;
  };
  const upper = by(from.value, to.value);
  if (from.second === undefined || to.second === undefined) return upper[0].toUpperCase() + upper.slice(1);
  return `Upper ${upper.replace(` ${unitOf(kind, unit)}`, "")}, lower ${by(from.second, to.second)}`;
}

// What a chart shows, for someone who does not see it. The values themselves
// are in the list under it.
export function chartSentence(kind: string, points: (Omit<Value, "kind"> & { at: number })[], baseline: Baseline | undefined, unit: WeightUnit, now: number): string {
  const [first, last] = [points[0], points[points.length - 1]];
  const name = kindName(kind);
  const latest = valueText({ kind, value: last.value, second: last.second }, unit);
  const usual = baseline ? ` The Baseline is ${rangesText(kind, baseline, unit)}.` : "";
  if (points.length === 1) return `${name}: one Observation, ${latest} on ${formatDate(last.at, now)}.${usual}`;
  return `${name}: ${points.length} Observations from ${formatDate(first.at, now)} to ${formatDate(last.at, now)}, ${rangesText(kind, spreadOf(points), unit)}. The latest is ${latest}.${usual}`;
}

// Whom an Alert is about, and who reads it: the Member themselves, a Child
// among them, or a Parent, who then sees the Child's name.
export type Reader = { who: "me" | "childThemselves" | { name: string } };

// What is seen and over which days. No cause and no advice: the app knows
// neither. A Child reads what happened in plainer words.
export function alertWords(kind: string, { part, side, from, to, usual }: Alert, { who }: Reader, unit: WeightUnit): { title: string; text: string } {
  const pair = kind === "bloodPressure" ? (part === "value" ? " (upper number)" : " (lower number)") : "";
  const whose = typeof who === "string" ? "your" : `${who.name}'s`;
  const range = rangeText(kind, usual, unit);
  const days = `on ${to - from + 1} days in a row, ${formatDayNumber(from)} to ${formatDayNumber(to)}`;
  if (who === "childThemselves") {
    return {
      title: `Your ${kindName(kind)}${pair} is ${side === "above" ? "higher" : "lower"} than usual for you`,
      text: `It was ${side} ${range} ${days}. Your Parents see this too.`,
    };
  }
  return { title: `${kindName(kind)}${pair} ${side} ${whose} Baseline`, text: `It was ${side} ${whose} usual ${range} ${days}.` };
}

export function alertNote({ who }: Reader): string {
  const whose = typeof who === "string" ? "your" : `${who.name}'s`;
  // The Baseline moves along, so an Alert can go while the values stay.
  const says =
    who === "childThemselves"
      ? "The app only compares your numbers with your own earlier ones. This goes when they are back to usual, or once the new ones have become your usual."
      : `An Alert only compares ${whose} last days with ${whose} own Baseline. It goes when they are back in it, or once they have stayed long enough to count as usual.`;
  return `${says} It does not know why they differ, and it is not medical advice.`;
}
