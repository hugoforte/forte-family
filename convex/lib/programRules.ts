// Programs (glossary) as pure functions, free of the database, so the app and
// the backend share one tested set of rules. StrongLifts 5×5 is the first:
// two workouts, A and B, taken in turn; each lift keeps a working weight per
// equipment, in the unit the Member enrolled in. A session that hits every
// work set's reps moves the lift up; a miss holds it; the third miss in a row
// takes 10% off. Warm-ups never count.
import { KG_PER_LB, type WeightUnit } from "./trainingRules";

export const PROGRAM_IDS = ["stronglifts"] as const;
export type ProgramId = (typeof PROGRAM_IDS)[number];

export type Lift = { key: string; name: string; exerciseId: string; sets: number; reps: number; increment: Record<WeightUnit, number> };

export type Barbell = { bar: number; plates: number[]; start: Record<string, number> };

export type Program = {
  id: ProgramId;
  name: string;
  lifts: Lift[];
  workouts: Record<string, string[]>;
  deloadFraction: number;
  failuresToDeload: number;
  restSeconds: number;
  // Per unit: what a weight rounds to, and the barbell, whose empty bar is
  // the least any weight goes to.
  units: Record<WeightUnit, { round: number; barbell: Barbell; warmUpJump: number; warmUpGap: number }>;
};

export const STRONGLIFTS: Program = {
  id: "stronglifts",
  name: "StrongLifts 5×5",
  lifts: [
    { key: "squat", name: "Squat", exerciseId: "lib:Barbell_Squat", sets: 5, reps: 5, increment: { lb: 5, kg: 2.5 } },
    { key: "bench", name: "Bench press", exerciseId: "lib:Barbell_Bench_Press_-_Medium_Grip", sets: 5, reps: 5, increment: { lb: 5, kg: 2.5 } },
    { key: "row", name: "Barbell row", exerciseId: "lib:Bent_Over_Barbell_Row", sets: 5, reps: 5, increment: { lb: 5, kg: 2.5 } },
    { key: "press", name: "Overhead press", exerciseId: "lib:Standing_Military_Press", sets: 5, reps: 5, increment: { lb: 5, kg: 2.5 } },
    { key: "deadlift", name: "Deadlift", exerciseId: "lib:Barbell_Deadlift", sets: 1, reps: 5, increment: { lb: 10, kg: 5 } },
  ],
  workouts: { A: ["squat", "bench", "row"], B: ["squat", "press", "deadlift"] },
  deloadFraction: 0.1,
  failuresToDeload: 3,
  restSeconds: 180,
  units: {
    // Each lift starts at the empty bar; the deadlift with a plate a side so
    // the bar sits at the right height.
    lb: { round: 5, barbell: { bar: 45, plates: [45, 35, 25, 10, 5, 2.5], start: { deadlift: 95 } }, warmUpJump: 45, warmUpGap: 10 },
    kg: { round: 2.5, barbell: { bar: 20, plates: [20, 15, 10, 5, 2.5, 1.25], start: { deadlift: 40 } }, warmUpJump: 20, warmUpGap: 5 },
  },
};

export const PROGRAMS: Record<ProgramId, Program> = { stronglifts: STRONGLIFTS };

// What a Program's Exercises are done on; each keeps its own working weights.
export const PROGRAM_EQUIPMENT = ["barbell"] as const;

export function programTitle(program: Program, workoutKey: string): string {
  return `${program.id === "stronglifts" ? "StrongLift" : program.name} ${workoutKey}`;
}

export function liftByKey(program: Program, key: string): Lift {
  const lift = program.lifts.find((l) => l.key === key);
  if (!lift) throw new Error(`No lift ${key} in ${program.name}; it has ${program.lifts.map((l) => l.key).join(", ")}`);
  return lift;
}

// The workout after lastKey, in the order the Program lists them; the first
// when there is none.
export function nextWorkoutKey(program: Program, lastKey: string | undefined): string {
  const keys = Object.keys(program.workouts);
  if (lastKey === undefined) return keys[0];
  const at = keys.indexOf(lastKey);
  if (at === -1) throw new Error(`No workout ${lastKey} in ${program.name}; it has ${keys.join(", ")}`);
  return keys[(at + 1) % keys.length];
}

export const roundTo = (value: number, step: number) => Math.round(value / step) * step;

// Where a lift starts with a barbell.
export function startWeight(program: Program, lift: Lift, unit: WeightUnit): number {
  const { barbell } = program.units[unit];
  return barbell.start[lift.key] ?? barbell.bar;
}

export type LiftState = { weight: number; failures: number };
export type Outcome = "success" | "failure" | "absent";
export type PerformedSet = { reps?: number; weightKg?: number; warmup: boolean };

// How a session went for one lift at the working weight, in the unit: as
// many work sets as it prescribes, each at its reps and at least that
// weight (less half a rounding step, for the unit's conversion); anything
// short of that is a failure. A Set with no weight counts as at the working
// weight. No work set is absent.
export function judgeLift(program: Program, lift: Lift, unit: WeightUnit, working: number, sets: PerformedSet[]): Outcome {
  const work = sets.filter((s) => !s.warmup);
  if (work.length === 0) return "absent";
  if (work.length < lift.sets) return "failure";
  const least = working - program.units[unit].round / 2;
  const heavyEnough = (s: PerformedSet) => s.weightKg === undefined || (unit === "kg" ? s.weightKg : s.weightKg / KG_PER_LB) >= least;
  return work.every((s) => (s.reps ?? 0) >= lift.reps && heavyEnough(s)) ? "success" : "failure";
}

// The weight a lift was done at, in the unit: the median of its work sets,
// so one odd set does not drag it. Undefined when no work set has a weight.
export function liftedWeight(sets: PerformedSet[], unit: WeightUnit): number | undefined {
  const weights = sets
    .filter((s) => !s.warmup && (s.weightKg ?? 0) > 0)
    .map((s) => (unit === "kg" ? s.weightKg! : s.weightKg! / KG_PER_LB))
    .sort((a, b) => a - b);
  if (weights.length === 0) return undefined;
  const middle = Math.floor(weights.length / 2);
  return weights.length % 2 ? weights[middle] : (weights[middle - 1] + weights[middle]) / 2;
}

// The lift after a session, never below the empty bar: a success adds the
// increment to the working weight, or to the weight lifted when that was
// heavier, and clears the misses; a failure holds the working weight and
// counts one, and the count reaching the limit takes the deload off.
export function advance(program: Program, lift: Lift, unit: WeightUnit, state: LiftState, outcome: Outcome, lifted?: number): LiftState {
  if (outcome === "absent") return state;
  const { round, barbell } = program.units[unit];
  const at = (w: number) => Math.max(barbell.bar, roundTo(w, round));
  if (outcome === "success") return { weight: at(Math.max(state.weight, lifted ?? 0) + lift.increment[unit]), failures: 0 };
  const failures = state.failures + 1;
  if (failures < program.failuresToDeload) return { weight: at(state.weight), failures };
  return { weight: at(state.weight * (1 - program.deloadFraction)), failures: 0 };
}

// A lift's warm-up sets before work sets at `work`, lightest first: the
// start load (twice, the deadlift once, since squats came first), then the
// fewest even jumps of at most warmUpJump, the last two at 3 and 2 reps. A
// warm-up no more than warmUpGap below the work weight is dropped.
export function warmUpSets(program: Program, lift: Lift, unit: WeightUnit, work: number): { weight: number; reps: number }[] {
  const { round, warmUpJump, warmUpGap } = program.units[unit];
  const start = startWeight(program, lift, unit);
  const first = Array.from({ length: lift.key === "deadlift" ? 1 : 2 }, () => ({ weight: start, reps: 5 }));
  const gap = work - start;
  const count = Math.max(0, Math.ceil(gap / warmUpJump) - 1);
  const lastReps = [3, 2];
  const steps = Array.from({ length: count }, (_, i) => ({
    weight: roundTo(start + (gap * (i + 1)) / (count + 1), round),
    reps: lastReps[lastReps.length - (count - i)] ?? 5,
  }));
  return [...first, ...steps].filter((s) => work - s.weight > warmUpGap);
}

// The plates a side that load `weight` on the bar, heaviest first; what
// the plates cannot make is loaded as close below as they allow.
export function platesPerSide(weight: number, barbell: Barbell): { perSide: number[]; short: number } {
  const perSide: number[] = [];
  let left = Math.max(0, (weight - barbell.bar) / 2);
  for (const plate of [...barbell.plates].sort((a, b) => b - a)) {
    while (left + 1e-9 >= plate) {
      perSide.push(plate);
      left -= plate;
    }
  }
  const loaded = barbell.bar + 2 * perSide.reduce((sum, p) => sum + p, 0);
  return { perSide, short: Math.round((Math.max(weight, barbell.bar) - loaded) * 100) / 100 };
}

export function platesText(weight: number, program: Program, unit: WeightUnit): string {
  const { perSide } = platesPerSide(weight, program.units[unit].barbell);
  return perSide.length ? `${perSide.join(" + ")} ${unit} a side` : "the empty bar";
}

// A session of the Program as replay needs it: when, which workout, and
// each Exercise's done Sets, with the equipment it was done on.
export type Session = { at: number; workoutKey: string; exercises: { exerciseId: string; equipment?: string; sets: (PerformedSet & { done: boolean })[] }[] };

// Each lift's state per equipment, keyed `${lift}:${equipment}`.
export type LiftStates = Record<string, LiftState>;
export const stateKey = (liftKey: string, equipment: string) => `${liftKey}:${equipment}`;

// The equipment a session's Sets of a lift were done on: the barbell when
// the Exercise names none, what it names when the Program knows it, and
// undefined for equipment the Program does not track, such as a Smith
// machine, whose weights say nothing of the barbell's.
export function equipmentOf(equipment: string | undefined, known: readonly string[]): string | undefined {
  const name = equipment?.trim().toLowerCase();
  if (!name) return "barbell";
  return known.includes(name) ? name : undefined;
}

// The lifts after every session since the baseline, oldest first, each lift
// judged on the equipment it was done on, and the last workout done. A
// session with none of its lifts done is not one of the Program's.
export function replay(
  program: Program,
  unit: WeightUnit,
  baseline: LiftStates,
  sessions: Session[],
  known: readonly string[],
): { states: LiftStates; lastKey?: string; outcomes: { at: number; workoutKey: string; lifts: { key: string; equipment: string; outcome: Outcome; from: number; to: number }[] }[] } {
  const states: LiftStates = { ...baseline };
  const outcomes = [];
  let lastKey: string | undefined;
  for (const session of [...sessions].sort((a, b) => a.at - b.at)) {
    const liftKeys = program.workouts[session.workoutKey];
    if (!liftKeys) continue;
    const lifts = [];
    for (const key of liftKeys) {
      const lift = liftByKey(program, key);
      const entries = session.exercises.filter((e) => e.exerciseId === lift.exerciseId);
      const equipment = equipmentOf(entries.find((e) => e.equipment)?.equipment, known);
      if (equipment === undefined) continue;
      const k = stateKey(key, equipment);
      const state = states[k] ?? { weight: startWeight(program, lift, unit), failures: 0 };
      const sets = entries.flatMap((e) => e.sets.filter((s) => s.done));
      const outcome = judgeLift(program, lift, unit, state.weight, sets);
      if (outcome === "absent") continue;
      const next = advance(program, lift, unit, state, outcome, liftedWeight(sets, unit));
      states[k] = next;
      lifts.push({ key, equipment, outcome, from: state.weight, to: next.weight });
    }
    if (lifts.length === 0) continue;
    lastKey = session.workoutKey;
    outcomes.push({ at: session.at, workoutKey: session.workoutKey, lifts });
  }
  return { states, lastKey, outcomes };
}

export type PlannedLift = {
  key: string;
  name: string;
  exerciseId: string;
  sets: number;
  reps: number;
  weight: number;
  failures: number;
  warmUps: { weight: number; reps: number }[];
  plates?: string;
};

// The next workout's lifts on the equipment, at their working weights.
export function plan(program: Program, unit: WeightUnit, workoutKey: string, equipment: string, states: LiftStates, withWarmUps: boolean): PlannedLift[] {
  return program.workouts[workoutKey].map((key) => {
    const lift = liftByKey(program, key);
    const state = states[stateKey(key, equipment)] ?? { weight: startWeight(program, lift, unit), failures: 0 };
    return {
      key,
      name: lift.name,
      exerciseId: lift.exerciseId,
      sets: lift.sets,
      reps: lift.reps,
      weight: state.weight,
      failures: state.failures,
      warmUps: withWarmUps && equipment === "barbell" ? warmUpSets(program, lift, unit, state.weight) : [],
      ...(equipment === "barbell" ? { plates: platesText(state.weight, program, unit) } : {}),
    };
  });
}
