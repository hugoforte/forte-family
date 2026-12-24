// Programs (glossary) as pure functions, free of the database, so the app and
// the backend share one tested set of rules. StrongLifts 5×5 is the first:
// two workouts, A and B, taken in turn; each Exercise keeps a working weight per
// equipment, in the unit the Member enrolled in. A session that hits every
// work set's reps moves the Exercise up; a miss holds it; the third miss in a row
// takes 10% off. Warm-ups never count.
import { KG_PER_LB, type WeightUnit } from "./trainingRules";

export const PROGRAM_IDS = ["stronglifts"] as const;
export type ProgramId = (typeof PROGRAM_IDS)[number];

export type ProgramExercise = { key: string; name: string; exerciseId: string; sets: number; reps: number; increment: Record<WeightUnit, number> };

export type Barbell = { bar: number; plates: number[]; start: Record<string, number> };

export type Program = {
  id: ProgramId;
  name: string;
  exercises: ProgramExercise[];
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
  exercises: [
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
    // Each Exercise starts at the empty bar; the deadlift with a plate a side so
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

export function exerciseByKey(program: Program, key: string): ProgramExercise {
  const exercise = program.exercises.find((l) => l.key === key);
  if (!exercise) throw new Error(`No Exercise ${key} in ${program.name}; it has ${program.exercises.map((l) => l.key).join(", ")}`);
  return exercise;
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

// Where an Exercise starts with a barbell.
export function startWeight(program: Program, exercise: ProgramExercise, unit: WeightUnit): number {
  const { barbell } = program.units[unit];
  return barbell.start[exercise.key] ?? barbell.bar;
}

export type ExerciseState = { weight: number; failures: number };
export type Outcome = "success" | "failure" | "absent";
export type PerformedSet = { reps?: number; weightKg?: number; warmup: boolean };

// How a session went for one Exercise at the working weight, in the unit: as
// many work sets as it prescribes, each at its reps and at least that
// weight (less half a rounding step, for the unit's conversion); anything
// short of that is a failure. A Set with no weight counts as at the working
// weight. No work set is absent.
export function judgeExercise(program: Program, exercise: ProgramExercise, unit: WeightUnit, working: number, sets: PerformedSet[]): Outcome {
  const work = sets.filter((s) => !s.warmup);
  if (work.length === 0) return "absent";
  if (work.length < exercise.sets) return "failure";
  const least = working - program.units[unit].round / 2;
  const heavyEnough = (s: PerformedSet) => s.weightKg === undefined || (unit === "kg" ? s.weightKg : s.weightKg / KG_PER_LB) >= least;
  return work.every((s) => (s.reps ?? 0) >= exercise.reps && heavyEnough(s)) ? "success" : "failure";
}

// The weight an Exercise was done at, in the unit: the median of its work sets,
// so one odd set does not drag it. Undefined when no work set has a weight.
export function workWeight(sets: PerformedSet[], unit: WeightUnit): number | undefined {
  const weights = sets
    .filter((s) => !s.warmup && (s.weightKg ?? 0) > 0)
    .map((s) => (unit === "kg" ? s.weightKg! : s.weightKg! / KG_PER_LB))
    .sort((a, b) => a - b);
  if (weights.length === 0) return undefined;
  const middle = Math.floor(weights.length / 2);
  return weights.length % 2 ? weights[middle] : (weights[middle - 1] + weights[middle]) / 2;
}

// The Exercise after a session, never below the empty bar: a success adds the
// increment to the working weight, or to the weight done when that was
// heavier, and clears the misses; a failure holds the working weight and
// counts one, and the count reaching the limit takes the deload off.
export function advance(program: Program, exercise: ProgramExercise, unit: WeightUnit, state: ExerciseState, outcome: Outcome, doneWeight?: number): ExerciseState {
  if (outcome === "absent") return state;
  const { round, barbell } = program.units[unit];
  const at = (w: number) => Math.max(barbell.bar, roundTo(w, round));
  if (outcome === "success") return { weight: at(Math.max(state.weight, doneWeight ?? 0) + exercise.increment[unit]), failures: 0 };
  const failures = state.failures + 1;
  if (failures < program.failuresToDeload) return { weight: at(state.weight), failures };
  return { weight: at(state.weight * (1 - program.deloadFraction)), failures: 0 };
}

// An Exercise's warm-up sets before work sets at `work`, lightest first: the
// start load (twice, the deadlift once, since squats came first), then the
// fewest even jumps of at most warmUpJump, the last two at 3 and 2 reps. A
// warm-up no more than warmUpGap below the work weight is dropped.
export function warmUpSets(program: Program, exercise: ProgramExercise, unit: WeightUnit, work: number): { weight: number; reps: number }[] {
  const { round, warmUpJump, warmUpGap } = program.units[unit];
  const start = startWeight(program, exercise, unit);
  const first = Array.from({ length: exercise.key === "deadlift" ? 1 : 2 }, () => ({ weight: start, reps: 5 }));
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

// Each Exercise's state per equipment, keyed `${exercise}:${equipment}`.
export type ExerciseStates = Record<string, ExerciseState>;
export const stateKey = (exerciseKey: string, equipment: string) => `${exerciseKey}:${equipment}`;

// The equipment a session's Sets of an Exercise were done on: the barbell when
// the Exercise names none, what it names when the Program knows it, and
// undefined for equipment the Program does not track, such as a Smith
// machine, whose weights say nothing of the barbell's.
export function equipmentOf(equipment: string | undefined, known: readonly string[]): string | undefined {
  const name = equipment?.trim().toLowerCase();
  if (!name) return "barbell";
  return known.includes(name) ? name : undefined;
}

// The Exercises after every session since the baseline, oldest first, each Exercise
// judged on the equipment it was done on, and the last workout done. A
// session with none of its Exercises done is not one of the Program's.
export function replay(
  program: Program,
  unit: WeightUnit,
  baseline: ExerciseStates,
  sessions: Session[],
  known: readonly string[],
): { states: ExerciseStates; lastKey?: string; outcomes: { at: number; workoutKey: string; exercises: { key: string; equipment: string; outcome: Outcome; from: number; to: number }[] }[] } {
  const states: ExerciseStates = { ...baseline };
  const outcomes = [];
  let lastKey: string | undefined;
  for (const session of [...sessions].sort((a, b) => a.at - b.at)) {
    const exerciseKeys = program.workouts[session.workoutKey];
    if (!exerciseKeys) continue;
    const exercises = [];
    for (const key of exerciseKeys) {
      const exercise = exerciseByKey(program, key);
      // Each tracked equipment's Sets are judged apart; others are left out.
      const byEquipment = new Map<string, Session["exercises"][number]["sets"]>();
      for (const e of session.exercises) {
        if (e.exerciseId !== exercise.exerciseId) continue;
        const equipment = equipmentOf(e.equipment, known);
        if (equipment !== undefined) byEquipment.set(equipment, [...(byEquipment.get(equipment) ?? []), ...e.sets.filter((s) => s.done)]);
      }
      for (const [equipment, sets] of byEquipment) {
        const state = stateOf(program, exercise, unit, equipment, states);
        const outcome = judgeExercise(program, exercise, unit, state.weight, sets);
        if (outcome === "absent") continue;
        const next = advance(program, exercise, unit, state, outcome, workWeight(sets, unit));
        states[stateKey(key, equipment)] = next;
        exercises.push({ key, equipment, outcome, from: state.weight, to: next.weight });
      }
    }
    if (exercises.length === 0) continue;
    lastKey = session.workoutKey;
    outcomes.push({ at: session.at, workoutKey: session.workoutKey, exercises });
  }
  return { states, lastKey, outcomes };
}

export type PlannedExercise = {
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

// Where an Exercise stands on the equipment: at its start when never set or done.
const stateOf = (program: Program, exercise: ProgramExercise, unit: WeightUnit, equipment: string, states: ExerciseStates): ExerciseState =>
  states[stateKey(exercise.key, equipment)] ?? { weight: startWeight(program, exercise, unit), failures: 0 };

// The working weight of each of the Program's Exercises on the equipment.
export const workingWeights = (program: Program, unit: WeightUnit, equipment: string, states: ExerciseStates): { key: string; name: string; weight: number }[] =>
  program.exercises.map((e) => ({ key: e.key, name: e.name, weight: stateOf(program, e, unit, equipment, states).weight }));

// The next workout's Exercises on the equipment, at their working weights.
export function plan(program: Program, unit: WeightUnit, workoutKey: string, equipment: string, states: ExerciseStates, withWarmUps: boolean): PlannedExercise[] {
  return program.workouts[workoutKey].map((key) => {
    const exercise = exerciseByKey(program, key);
    const state = stateOf(program, exercise, unit, equipment, states);
    return {
      key,
      name: exercise.name,
      exerciseId: exercise.exerciseId,
      sets: exercise.sets,
      reps: exercise.reps,
      weight: state.weight,
      failures: state.failures,
      warmUps: withWarmUps && equipment === "barbell" ? warmUpSets(program, exercise, unit, state.weight) : [],
      ...(equipment === "barbell" ? { plates: platesText(state.weight, program, unit) } : {}),
    };
  });
}
