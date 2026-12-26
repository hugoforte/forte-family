// What an Observation (glossary) may hold, free of the database, so the app
// shares it. No message here repeats what was typed: a refusal is logged, and
// a health value never is (ADR-0012).
import { ConvexError } from "convex/values";

type Range = { min: number; max: number };
type Kind = {
  name: string;
  // As it reads in a sentence: "added a Weight".
  one: string;
  // What it is stored in, whatever the Member types.
  unit: string;
  // Decimals kept; 0 takes whole numbers only.
  decimals: number;
  // The value, and for a kind made of two numbers, the second.
  value: Range;
  second?: Range;
};

// The kinds a Member types in. Wide enough for a newborn and for the largest
// person: a range catches a slip of the finger, and judges no one's health.
export const OBSERVATION_KINDS = {
  // To the gram, so a weight typed in pounds comes back as it was typed.
  weight: { name: "Weight", one: "a Weight", unit: "kg", decimals: 3, value: { min: 0.2, max: 700 } },
  bodyFat: { name: "Body fat", one: "a Body fat value", unit: "%", decimals: 1, value: { min: 1, max: 80 } },
  // The upper number (systolic), and the lower one (diastolic) as second.
  bloodPressure: { name: "Blood pressure", one: "a Blood pressure", unit: "mmHg", decimals: 0, value: { min: 40, max: 300 }, second: { min: 20, max: 200 } },
  pulse: { name: "Pulse", one: "a Pulse", unit: "bpm", decimals: 0, value: { min: 20, max: 300 } },
  sleep: { name: "Sleep", one: "a night's Sleep", unit: "minutes", decimals: 0, value: { min: 0, max: 1440 } },
  height: { name: "Height", one: "a Height", unit: "cm", decimals: 2, value: { min: 20, max: 260 } },
} as const satisfies Record<string, Kind>;
export type ObservationKind = keyof typeof OBSERVATION_KINDS;

// Between 2000 and a day from now, so a mistyped date is caught.
export const EARLIEST = Date.UTC(2000, 0, 1);
const DAY = 24 * 60 * 60 * 1000;

export type ObservationFields = { at: number; value: number; second?: number };

function kindFor(kind: unknown): Kind {
  if (typeof kind !== "string" || !Object.hasOwn(OBSERVATION_KINDS, kind)) {
    throw new ConvexError(`An Observation's kind is one of ${Object.keys(OBSERVATION_KINDS).join(", ")}`);
  }
  return OBSERVATION_KINDS[kind as ObservationKind];
}

// "a Weight", also for a kind this code does not know: kinds are stored as
// strings, so a row outlives the code that wrote it.
export function oneOf(kind: string): string {
  return Object.hasOwn(OBSERVATION_KINDS, kind) ? OBSERVATION_KINDS[kind as ObservationKind].one : "an Observation";
}

function numberIn(raw: unknown, what: string, range: Range, k: Kind): number {
  const whole = k.decimals === 0;
  if (typeof raw !== "number" || !(raw >= range.min && raw <= range.max) || (whole && !Number.isInteger(raw))) {
    throw new ConvexError(`${what} is a ${whole ? "whole number" : "number"} from ${range.min} to ${range.max} ${k.unit}`);
  }
  const scale = 10 ** k.decimals;
  // To the nearest, as a computer holds the number: 150.015 is held as a little
  // less, so it becomes 150.01. Adding 0 turns a negative zero into 0.
  return Math.round(raw * scale) / scale + 0;
}

// The fields of an Observation of this kind, as they are stored.
export function parseObservation(kind: unknown, raw: Record<string, unknown>, now = Date.now()): ObservationFields {
  const k = kindFor(kind);
  if (typeof raw.at !== "number" || !(raw.at >= EARLIEST && raw.at <= now + DAY)) {
    throw new ConvexError("An Observation's time is from the year 2000 to a day from now");
  }
  // To the minute, as the app shows and edits it.
  const at = Math.floor(raw.at / 60_000) * 60_000;
  const absent = raw.second === undefined || raw.second === null;
  if (!k.second) {
    if (!absent) throw new ConvexError(`${k.name} is one number, not two`);
    return { at, value: numberIn(raw.value, k.name, k.value, k) };
  }
  const value = numberIn(raw.value, `${k.name}'s upper number`, k.value, k);
  const second = numberIn(raw.second, `${k.name}'s lower number`, k.second, k);
  if (second >= value) throw new ConvexError(`${k.name}'s lower number is below its upper number`);
  return { at, value, second };
}
