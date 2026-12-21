// Weights, times and distances as a Member reads and types them. Workouts
// keep kilograms, seconds and meters.
import { KG_PER_LB, type WeightUnit } from "../../convex/lib/trainingRules";

export function fromKg(kg: number, unit: WeightUnit): number {
  return unit === "kg" ? kg : kg / KG_PER_LB;
}

export function toKg(value: number, unit: WeightUnit): number {
  return unit === "kg" ? value : value * KG_PER_LB;
}

// To a tenth, without a trailing ".0": 60 kg, 132.5 lb.
const tenth = (n: number) => String(Math.round(n * 10) / 10);

export function weightText(kg: number, unit: WeightUnit): string {
  return `${tenth(fromKg(kg, unit))} ${unit}`;
}

// What a weight field shows for a stored weight: the number in the unit.
export function weightInput(kg: number | undefined, unit: WeightUnit): string {
  return kg === undefined ? "" : tenth(fromKg(kg, unit));
}

// "45 s", "2:05", "1:02:05".
export function durationText(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function distanceText(meters: number): string {
  return meters >= 1000 ? `${tenth(meters / 1000)} km` : `${tenth(meters)} m`;
}

type SetLike = { kind: string; reps?: number; weightKg?: number; durationS?: number; distanceM?: number; done: boolean };

export function setText(set: SetLike, unit: WeightUnit): string {
  const parts = [
    ...(set.reps === undefined ? [] : [`${set.reps} reps`]),
    ...(set.weightKg === undefined ? [] : [weightText(set.weightKg, unit)]),
    ...(set.distanceM === undefined ? [] : [distanceText(set.distanceM)]),
    ...(set.durationS === undefined ? [] : [durationText(set.durationS)]),
  ];
  const text = parts.join(" × ") || "a Set";
  return set.kind === "normal" ? text : `${text} (${set.kind === "warmup" ? "warm-up" : set.kind})`;
}

// "5 × 5 at 60 kg" when every Set that was done is the same; otherwise each
// Set, as "5 reps × 60 kg, 3 reps × 62.5 kg". Sets not done are left out.
export function setsText(sets: SetLike[], unit: WeightUnit): string {
  const done = sets.filter((s) => s.done);
  if (done.length === 0) return "No Sets done";
  const [first] = done;
  const alike = done.every((s) => s.kind === first.kind && s.reps === first.reps && s.weightKg === first.weightKg && s.durationS === undefined && s.distanceM === undefined);
  if (alike && first.reps !== undefined && done.length > 1) {
    const kind = first.kind === "normal" ? "" : ` (${first.kind === "warmup" ? "warm-up" : first.kind})`;
    return `${done.length} × ${first.reps}${first.weightKg === undefined ? "" : ` at ${weightText(first.weightKg, unit)}`}${kind}`;
  }
  return done.map((s) => setText(s, unit)).join(", ");
}
