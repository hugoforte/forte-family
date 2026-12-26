// Observations as a Member reads and types them. They are stored in one unit
// for each kind; a Member who weighs in pounds also measures in inches.
import { ConvexError } from "convex/values";
import { OBSERVATION_KINDS, type ObservationKind } from "../../convex/lib/observationRules";
import { KG_PER_LB, type WeightUnit } from "../../convex/lib/trainingRules";
import { trimmed, typedNumber } from "./numbers";

export type Value = { kind: string; value: number; second?: number };

const CM_PER_INCH = 2.54;

export const KINDS = Object.keys(OBSERVATION_KINDS) as ObservationKind[];
const isKnown = (kind: string): kind is ObservationKind => Object.hasOwn(OBSERVATION_KINDS, kind);

// Kinds are stored as strings, so a page left open can meet one it does not know.
export const kindName = (kind: string): string => (isKnown(kind) ? OBSERVATION_KINDS[kind].name : "Observation");

// The kinds a Member may type in another unit than the stored one: how much of
// the stored unit one of theirs is.
function measureOf(kind: ObservationKind, unit: WeightUnit): { size: number; short: string; long: string } | null {
  if (kind === "weight") return unit === "lb" ? { size: KG_PER_LB, short: "lb", long: "lb" } : { size: 1, short: "kg", long: "kg" };
  if (kind === "height") return unit === "lb" ? { size: CM_PER_INCH, short: "in", long: "inches" } : { size: 1, short: "cm", long: "cm" };
  return null;
}

// Each number of a value with its unit: "7" h, "30" min.
export function valueParts({ kind, value, second }: Value, unit: WeightUnit): { number: string; unit: string }[] {
  if (!isKnown(kind)) return [{ number: String(value), unit: "" }];
  const measure = measureOf(kind, unit);
  if (measure) return [{ number: trimmed(value / measure.size, 2), unit: measure.short }];
  if (kind === "sleep") {
    const [hours, minutes] = [Math.floor(value / 60), value % 60];
    return [...(hours > 0 ? [{ number: String(hours), unit: "h" }] : []), ...(minutes > 0 || hours === 0 ? [{ number: String(minutes), unit: "min" }] : [])];
  }
  return [{ number: second === undefined ? String(value) : `${value}/${second}`, unit: OBSERVATION_KINDS[kind].unit }];
}

// "61.2 kg", "118/76 mmHg", "21.4%", "7 h 30 min".
export function valueText(o: Value, unit: WeightUnit): string {
  return valueParts(o, unit)
    .map((part) => (part.unit === "%" || part.unit === "" ? part.number + part.unit : `${part.number} ${part.unit}`))
    .join(" ");
}

// What a form holds for a value: one text for each of its fields, the second
// empty for a kind of one field.
export type Typed = [string, string];

export function fieldsOf(kind: ObservationKind, unit: WeightUnit): { label: string; whole: boolean }[] {
  switch (kind) {
    case "bloodPressure":
      return [
        { label: "Upper (systolic)", whole: true },
        { label: "Lower (diastolic)", whole: true },
      ];
    case "sleep":
      return [
        { label: "Hours", whole: false },
        { label: "Minutes", whole: true },
      ];
    case "pulse":
      return [{ label: "Beats a minute", whole: true }];
    default:
      return [{ label: `${OBSERVATION_KINDS[kind].name} in ${measureOf(kind, unit)?.long ?? OBSERVATION_KINDS[kind].unit}`, whole: false }];
  }
}

export function toTyped(o: Value, unit: WeightUnit): Typed {
  if (o.kind === "sleep") return [String(Math.floor(o.value / 60)), String(o.value % 60)];
  const measure = isKnown(o.kind) ? measureOf(o.kind, unit) : null;
  return [measure ? trimmed(o.value / measure.size, 2) : String(o.value), o.second === undefined ? "" : String(o.second)];
}

// The value to store, or a ConvexError in the unit it was typed in, which
// never repeats what was typed. A field left as `stored` filled it keeps the
// exact value. The backend checks it all again.
export function fromTyped(kind: ObservationKind, typed: Typed, unit: WeightUnit, stored?: Value): { value: number; second?: number } {
  if (stored) {
    const [first, second] = toTyped(stored, unit);
    if (typed[0] === first && typed[1] === second) return { value: stored.value, ...(stored.second === undefined ? {} : { second: stored.second }) };
  }
  const { name, value: range } = OBSERVATION_KINDS[kind];
  if (kind === "sleep") {
    const [hours, minutes] = [typedNumber(typed[0], "Hours"), typedNumber(typed[1], "Minutes")];
    if (hours === undefined && minutes === undefined) throw new ConvexError("Type the hours, the minutes or both");
    const total = Math.round((hours ?? 0) * 60 + (minutes ?? 0));
    if ((hours ?? 0) < 0 || (minutes ?? 0) < 0 || total > range.max) throw new ConvexError("Sleep is from 0 to 24 hours");
    return { value: total };
  }
  const first = typedNumber(typed[0], name);
  if (kind === "bloodPressure") {
    const second = typedNumber(typed[1], name);
    if (first === undefined || second === undefined) throw new ConvexError("Type both numbers of the blood pressure");
    if (second >= first) throw new ConvexError(`${name}'s lower number is below its upper number`);
    return { value: first, second };
  }
  if (first === undefined) throw new ConvexError(`Type the ${name.toLowerCase()} first`);
  const measure = measureOf(kind, unit);
  if (measure) {
    // Rounded into the range, so that both ends said are taken.
    const [min, max] = [Math.ceil((range.min / measure.size) * 100) / 100, Math.floor((range.max / measure.size) * 100) / 100];
    if (first < min || first > max) throw new ConvexError(`${name} is from ${min} to ${max} ${measure.long}`);
    return { value: first * measure.size };
  }
  if (OBSERVATION_KINDS[kind].decimals === 0 && !Number.isInteger(first)) {
    throw new ConvexError(`${name} is a whole number from ${range.min} to ${range.max} ${OBSERVATION_KINDS[kind].unit}`);
  }
  return { value: first };
}
