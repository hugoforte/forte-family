// What Training's records may hold, free of the database and of the bundled
// catalog, so the app shares them without loading either.
import { v } from "convex/values";

// What a Set of an Exercise records.
export const EXERCISE_TYPES = ["weightReps", "reps", "weightedBodyweight", "assistedBodyweight", "duration", "distanceDuration", "weightDistance"] as const;
export type ExerciseType = (typeof EXERCISE_TYPES)[number];
export const exerciseTypeValidator = v.union(...EXERCISE_TYPES.map((t) => v.literal(t)));

export const EXERCISE_TYPE_NAMES: Record<ExerciseType, string> = {
  weightReps: "Weight and reps",
  reps: "Reps",
  weightedBodyweight: "Bodyweight plus weight",
  assistedBodyweight: "Bodyweight with assistance",
  duration: "Time",
  distanceDuration: "Distance and time",
  weightDistance: "Weight and distance",
};

// The fields a Set of each type records.
export const SET_FIELDS: Record<ExerciseType, readonly ("reps" | "weightKg" | "durationS" | "distanceM")[]> = {
  weightReps: ["reps", "weightKg"],
  reps: ["reps"],
  weightedBodyweight: ["reps", "weightKg"],
  assistedBodyweight: ["reps", "weightKg"],
  duration: ["durationS"],
  distanceDuration: ["distanceM", "durationS"],
  weightDistance: ["weightKg", "distanceM"],
};

export const SET_KINDS = ["warmup", "normal", "drop", "failure"] as const;
export type SetKind = (typeof SET_KINDS)[number];

export const MAX_EXERCISES = 30;
export const MAX_SETS = 30;
// Workouts per page of the history, in the app and for Agents.
export const WORKOUTS_PAGE = 30;
// Workouts the history import takes per call; the page sends a long history in turns.
export const IMPORT_BATCH = 50;

export const WEIGHT_UNITS = ["kg", "lb"] as const;
export type WeightUnit = (typeof WEIGHT_UNITS)[number];
export const KG_PER_LB = 0.45359237;
