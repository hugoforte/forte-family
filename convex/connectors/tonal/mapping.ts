// How a Tonal activity becomes a Workout: its Sets grouped per Exercise in the
// order first done, each Tonal movement as an Exercise, and Tonal's pounds
// per arm as the kilograms the trainer's dial showed.
import { KG_PER_LB } from "../../lib/trainingRules";
import type { WorkoutSet } from "../../lib/workouts";
import type { ImportedExercise, ImportedExerciseRef, ImportedWorkout } from "../types";
import type { TonalActivity, TonalMovement, TonalSet } from "./api";

// Tonal movements that are a catalog Exercise under another name, by Tonal's
// name: the barbell lifts StrongLifts names.
export const TONAL_LINKS: Record<string, string> = {
  "Barbell Back Squat": "lib:Barbell_Squat",
  "Barbell Bench Press": "lib:Barbell_Bench_Press_-_Medium_Grip",
  "Barbell Bent Over Row": "lib:Bent_Over_Barbell_Row",
  "Standing Barbell Overhead Press": "lib:Standing_Military_Press",
  "Barbell Deadlift": "lib:Barbell_Deadlift",
};

// Tonal's word for how each Set was done on it.
export const EQUIPMENT = "tonal";

const positive = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined);

// How many of the trainer's arms a movement loads at once: Tonal's pounds
// are per arm, and the dial shows their sum.
export const armsOf = (movement: TonalMovement | undefined) => (movement?.onMachineInfo?.trainerArmsPulledAtSameTime === true ? 2 : 1);

export function exerciseRef(movementId: string, movement: TonalMovement | undefined): ImportedExerciseRef {
  const name = movement?.name?.trim() || `Tonal exercise ${movementId.slice(0, 8)}`;
  const catalogId = TONAL_LINKS[name];
  return {
    externalId: movementId,
    name,
    type: movement?.countReps === false ? "duration" : "weightReps",
    equipment: movement?.onMachineInfo?.accessory ? `Tonal ${movement.onMachineInfo.accessory}` : "Tonal",
    ...(catalogId ? { catalogId } : {}),
  };
}

// One Set from a Tonal set. Tonal reports 0, not nothing, for what it did
// not measure. A burnout is a set taken to failure.
export function setFrom(set: TonalSet, arms: number, timed: boolean): WorkoutSet {
  const kind = set.warmUp ? "warmup" : set.dropSet ? "drop" : set.burnout ? "failure" : "normal";
  const pounds = positive(set.avgWeight) ?? positive(set.baseWeight);
  const seconds = positive(set.duration);
  return {
    kind,
    done: true,
    ...(!timed && typeof set.repCount === "number" && set.repCount >= 0 ? { reps: Math.round(set.repCount) } : {}),
    ...(pounds !== undefined ? { weightKg: Math.round(pounds * arms * KG_PER_LB * 1000) / 1000 } : {}),
    ...(timed && seconds !== undefined ? { durationS: Math.round(seconds) } : {}),
  };
}

// What to call a Tonal workout Tonal gives no title: its kind.
export function fallbackTitle(workoutType: string | null | undefined): string {
  const titles: Record<string, string> = { Custom: "Custom workout", Linear: "Tonal program workout", DailyLift: "Daily Lift", PT: "Guided workout", FreeLift: "Free Lift" };
  return (workoutType && titles[workoutType]) || "Tonal workout";
}

function validZone(zone: string | null | undefined): string | undefined {
  if (!zone) return undefined;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
}

// A Workout from a Tonal activity, or undefined for one with no Sets (an
// activity Tonal started and nothing was done in). Tonal interleaves a
// superset's sets; they are grouped per Exercise, in the order each was
// first done, so a movement repeated in later blocks stays one Exercise.
export function workoutFrom(activity: TonalActivity, movements: Map<string, TonalMovement>, title?: string): ImportedWorkout | undefined {
  const exercises: ImportedExercise[] = [];
  const byMovement = new Map<string, ImportedExercise>();
  for (const set of activity.workoutSetActivity ?? []) {
    if (!set?.movementId) continue;
    const movement = movements.get(set.movementId);
    let entry = byMovement.get(set.movementId);
    if (!entry) {
      entry = { exercise: exerciseRef(set.movementId, movement), equipment: EQUIPMENT, sets: [] };
      byMovement.set(set.movementId, entry);
      exercises.push(entry);
    }
    entry.sets.push(setFrom(set, armsOf(movement), entry.exercise.type === "duration"));
  }
  if (exercises.length === 0) return undefined;
  const seconds = positive(activity.activeDuration) ?? positive(activity.totalDuration);
  const zone = validZone(activity.timezone);
  return {
    externalId: activity.id,
    at: Date.parse(activity.beginTime),
    ...(seconds !== undefined ? { durationMin: Math.max(1, Math.round(seconds / 60)) } : {}),
    title: title ?? fallbackTitle(activity.workoutType),
    exercises,
    ...(zone ? { timeZone: zone } : {}),
  };
}
