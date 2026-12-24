// Workouts that come from outside ForteFamily, written as a Member's own:
// those a Connection polls in (connections.ts) and the old planner's history
// (imports.ts). Each comes in once, keyed by where it came from and its id
// there, and goes through the same Training rules as one logged by hand.
import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import type { ExerciseFinder, OutsideExercise } from "./exercises";
import { sha256Hex } from "./sha256";
import { MAX_EXERCISES, MAX_SETS, MAX_WORKOUT_BYTES, parseWorkoutFields } from "./workouts";

export type OutsideService = { id: string; name: string };

export type BringIn = {
  member: Doc<"members">;
  // Where the Workouts came from, as their source names it, and in words.
  sourceId: string;
  from: string;
  // The service that names an Exercise, and the Exercise as it names it.
  exerciseOf: (raw: unknown) => { service: OutsideService; ref: OutsideExercise };
  // What becomes of the Program workout a Workout says it was: "keep" it;
  // "drop" it, counted in `untagged`; or "ignore" it, for a Connector, whose
  // Workouts never move a Program.
  programTags: "keep" | "drop" | "ignore";
};

// A Workout's Exercises are checked for shape and count before any is looked
// up, so a Workout the rules refuse adds no Exercise.
function checkSizes(exercises: unknown): asserts exercises is { exercise: unknown; sets?: unknown }[] {
  if (!Array.isArray(exercises)) throw new ConvexError("A Workout's Exercises are a list");
  if (exercises.length > MAX_EXERCISES) throw new ConvexError(`A Workout has at most ${MAX_EXERCISES} Exercises`);
  for (const item of exercises) {
    if (!item || typeof item !== "object") throw new ConvexError("Each of a Workout's Exercises is an object");
    if (Array.isArray(item.sets) && item.sets.length > MAX_SETS) throw new ConvexError(`An Exercise has at most ${MAX_SETS} Sets`);
  }
}

// One Workout the Training rules refused, with its id where it came from and
// the Workout as given, so it can be kept and brought in again. One with no
// id goes by its title and time instead, so the same one is kept once; it,
// and one too large to keep, never can be brought in, so has no `workout`.
export type Refusal = { externalId: string; title: string; reason: string; workout?: Record<string, unknown> };

// Writes the Workouts not brought in before. Each is checked alone: one the
// Training rules refuse is skipped and named in `refused` and `refusals`, not
// written half, though an Exercise added for it stays, ready for the next.
// `addedIds` are the ids of those written.
export async function bringInWorkouts(
  ctx: MutationCtx,
  finder: ExerciseFinder,
  batch: BringIn,
  workouts: unknown[],
): Promise<{ added: number; untagged: number; refused: string[]; refusals: Refusal[]; addedIds: string[] }> {
  let added = 0;
  let untagged = 0;
  const refused: string[] = [];
  const refusals: Refusal[] = [];
  const addedIds: string[] = [];
  for (const raw of workouts) {
    const w = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const title = typeof w.title === "string" ? w.title.slice(0, 60) : "A Workout";
    const refuse = (externalId: string, reason: string, workout?: Record<string, unknown>) => {
      refused.push(`${title}: ${reason}`);
      refusals.push({ externalId, title, reason, workout });
    };
    if (typeof w.externalId !== "string" || w.externalId.length === 0) {
      // Of the whole title, not the part shown, and short enough for an index.
      refuse(`no id: ${await sha256Hex(JSON.stringify([w.title, w.at]))}`, `it has no id at ${batch.from}`);
      continue;
    }
    const source = { connectorId: batch.sourceId, externalId: w.externalId.slice(0, 200) };
    const seen = await ctx.db
      .query("workouts")
      .withIndex("by_source", (q) => q.eq("memberId", batch.member._id).eq("source.connectorId", source.connectorId).eq("source.externalId", source.externalId))
      .first();
    if (seen) continue;
    if (w.tooLarge) {
      refuse(source.externalId, `it is more than ${MAX_WORKOUT_BYTES / 1024} KB`);
      continue;
    }
    try {
      const { externalId: _, tooLarge: __, program, exercises: given, ...rest } = w;
      checkSizes(given);
      const exercises = [];
      for (const { exercise, ...entry } of given) {
        const { service, ref } = batch.exerciseOf(exercise);
        exercises.push({ ...entry, exerciseId: await finder.find(service, ref) });
      }
      const fields = parseWorkoutFields({ ...rest, exercises });
      const tagged = program !== undefined && batch.programTags === "keep" ? parseWorkoutFields({ ...rest, program, exercises }).program : undefined;
      const named = fields.exercises.map((e) => ({ ...e, name: finder.nameOf(e.exerciseId) }));
      await ctx.db.insert("workouts", { ...fields, ...(tagged ? { program: tagged } : {}), memberId: batch.member._id, exercises: named, source, version: 1 });
      added += 1;
      addedIds.push(source.externalId);
      if (program !== undefined && batch.programTags === "drop") untagged += 1;
    } catch (err) {
      if (!(err instanceof ConvexError)) throw err;
      refuse(source.externalId, String(err.data), w);
    }
  }
  return { added, untagged, refused, refusals, addedIds };
}
