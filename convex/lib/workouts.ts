// Workouts (glossary): one bout of training by one Member, made of Exercises
// and their Sets. Logging, changing and deleting a Workout are kinds of change
// for applyOrPropose. A Member's own Workout is their own part (doOwn), so a
// Child logs and changes their own at Act and every other change they make
// waits as a Proposal (CHILD_MAY_ONLY); an Agent's deleting one always waits
// (ALWAYS_PROPOSALS), even its own Member's.
import { ConvexError, v, type Infer } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import type { Caller } from "./access";
import type { Change } from "./accessRules";
import { recordChangeIn } from "./activity";
import { dropEarlierVersions, keepEarlierVersion } from "./earlierVersions";
import { exerciseFor } from "./exercises";
import { asObject, parseId, parseTitle, parseVersion } from "./parse";
import { PROGRAM_IDS, PROGRAMS, type ProgramId } from "./programRules";
import { programWorkoutMoved } from "./programs";
import type { ProposalKind } from "./proposals";
import { isTimeZone } from "./repeat";
import { MAX_EXERCISES, MAX_SETS, SET_KINDS, type SetKind } from "./trainingRules";

export { MAX_EXERCISES, MAX_SETS, SET_KINDS };

const MAX_TITLE = 100;
const MAX_NOTES = 1000;
const MAX_EQUIPMENT = 50;
const MAX_REPS = 1000;
const MAX_WEIGHT_KG = 1000;
const MAX_DURATION_S = 24 * 60 * 60;
const MAX_DISTANCE_M = 1_000_000;
// Between 2000 and a day from now, so a mistyped date is caught.
const EARLIEST = 946684800000;
const DAY = 24 * 60 * 60 * 1000;
// A Workout as JSON, at most: a Proposal keeps its arguments, and a Parent's
// queue reads up to 50 a proposer, so it must stay far below a query's reads.
export const MAX_WORKOUT_BYTES = 64 * 1024;

export const setValidator = v.object({
  kind: v.union(...SET_KINDS.map((k) => v.literal(k))),
  reps: v.optional(v.number()),
  weightKg: v.optional(v.number()),
  durationS: v.optional(v.number()),
  distanceM: v.optional(v.number()),
  rpe: v.optional(v.number()),
  done: v.boolean(),
});
export type WorkoutSet = Infer<typeof setValidator>;

// An Exercise in a Workout. Its name is copied from the catalog, so the
// Workout still reads if a Family's own Exercise goes.
export const workoutExerciseValidator = v.object({
  exerciseId: v.string(),
  name: v.string(),
  equipment: v.optional(v.string()),
  notes: v.optional(v.string()),
  sets: v.array(setValidator),
});

export const workoutExerciseInput = v.object({
  exerciseId: v.string(),
  equipment: v.optional(v.string()),
  notes: v.optional(v.string()),
  sets: v.array(setValidator),
});

// The Program workout a Workout was, such as StrongLifts 5×5's A;
// lib/programs.ts replays these to say what comes next.
export const workoutProgramValidator = v.object({ id: v.union(...PROGRAM_IDS.map((id) => v.literal(id))), workoutKey: v.string() });
export type WorkoutProgram = { id: ProgramId; workoutKey: string };

export type ExerciseInput = { exerciseId: string; equipment?: string; notes?: string; sets: WorkoutSet[] };
// timeZone is the device's, so the Activity and Proposals say the day it was where it was done.
export type WorkoutFields = { at: number; durationMin?: number; title: string; notes?: string; exercises: ExerciseInput[]; timeZone?: string; program?: WorkoutProgram };

function optionalNumber(raw: unknown, what: string, min: number, max: number, whole: boolean): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < min || raw > max || (whole && !Number.isInteger(raw))) {
    throw new ConvexError(`${what} is ${whole ? "a whole number " : ""}from ${min} to ${max}`);
  }
  return raw;
}

function optionalText(raw: unknown, what: string, max: number): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") throw new ConvexError(`${what} is text`);
  const text = raw.trim();
  if (text.length > max) throw new ConvexError(`${what} is at most ${max} characters`);
  return text || undefined;
}

function parseSet(raw: unknown): WorkoutSet {
  const o = asObject(raw);
  const kind = o.kind ?? "normal";
  if (typeof kind !== "string" || !(SET_KINDS as readonly string[]).includes(kind)) throw new ConvexError(`A Set's kind is one of ${SET_KINDS.join(", ")}`);
  if (o.done !== undefined && typeof o.done !== "boolean") throw new ConvexError("A Set's done is true or false");
  const set: WorkoutSet = { kind: kind as SetKind, done: o.done ?? true };
  const reps = optionalNumber(o.reps, "A Set's reps", 0, MAX_REPS, true);
  // To the gram, so a weight saved unchanged in the app is not a change.
  const weightKg = optionalNumber(o.weightKg, "A Set's weight in kg", 0, MAX_WEIGHT_KG, false);
  const durationS = optionalNumber(o.durationS, "A Set's time in seconds", 0, MAX_DURATION_S, true);
  const distanceM = optionalNumber(o.distanceM, "A Set's distance in meters", 0, MAX_DISTANCE_M, false);
  const rpe = optionalNumber(o.rpe, "A Set's RPE", 1, 10, false);
  if (reps !== undefined) set.reps = reps;
  if (weightKg !== undefined) set.weightKg = Math.round(weightKg * 1000) / 1000;
  if (durationS !== undefined) set.durationS = durationS;
  if (distanceM !== undefined) set.distanceM = Math.round(distanceM * 100) / 100;
  if (rpe !== undefined) set.rpe = rpe;
  return set;
}

function parseExercise(raw: unknown): ExerciseInput {
  const o = asObject(raw);
  const exerciseId = parseId(o.exerciseId, "exerciseId");
  if (!Array.isArray(o.sets)) throw new ConvexError("An Exercise's sets is a list");
  if (o.sets.length > MAX_SETS) throw new ConvexError(`An Exercise has at most ${MAX_SETS} Sets`);
  const equipment = optionalText(o.equipment, "Equipment", MAX_EQUIPMENT);
  const notes = optionalText(o.notes, "An Exercise's notes", MAX_NOTES);
  return { exerciseId, ...(equipment ? { equipment } : {}), ...(notes ? { notes } : {}), sets: o.sets.map(parseSet) };
}

function parseProgram(raw: unknown): WorkoutProgram | undefined {
  if (raw === undefined || raw === null) return undefined;
  const o = asObject(raw);
  if (typeof o.id !== "string" || !(PROGRAM_IDS as readonly string[]).includes(o.id)) throw new ConvexError(`A Workout's Program is one of ${PROGRAM_IDS.join(", ")}`);
  const program = PROGRAMS[o.id as ProgramId];
  const keys = Object.keys(program.workouts);
  if (typeof o.workoutKey !== "string" || !keys.includes(o.workoutKey)) throw new ConvexError(`A ${program.name} workout is one of ${keys.join(", ")}`);
  return { id: program.id, workoutKey: o.workoutKey };
}

export function parseWorkoutFields(o: Record<string, unknown>, now = Date.now()): WorkoutFields {
  const title = parseTitle(o.title, "A Workout", MAX_TITLE);
  if (typeof o.at !== "number" || !Number.isFinite(o.at) || o.at < EARLIEST || o.at > now + DAY) throw new ConvexError("That is not when the Workout was");
  // To the minute, as the app shows and edits it.
  const at = Math.floor(o.at / 60_000) * 60_000;
  const durationMin = optionalNumber(o.durationMin, "A Workout's length in minutes", 1, 24 * 60, true);
  const notes = optionalText(o.notes, "A Workout's notes", MAX_NOTES);
  if (!Array.isArray(o.exercises)) throw new ConvexError("A Workout's exercises is a list");
  if (o.exercises.length > MAX_EXERCISES) throw new ConvexError(`A Workout has at most ${MAX_EXERCISES} Exercises`);
  if (o.timeZone !== undefined && o.timeZone !== null && (typeof o.timeZone !== "string" || !isTimeZone(o.timeZone))) throw new ConvexError("That is not a time zone");
  const program = parseProgram(o.program);
  const fields: WorkoutFields = {
    at,
    ...(durationMin === undefined ? {} : { durationMin }),
    title,
    ...(notes ? { notes } : {}),
    exercises: o.exercises.map(parseExercise),
    ...(typeof o.timeZone === "string" ? { timeZone: o.timeZone } : {}),
    ...(program ? { program } : {}),
  };
  if (new TextEncoder().encode(JSON.stringify(fields)).length > MAX_WORKOUT_BYTES) {
    throw new ConvexError(`A Workout is at most ${MAX_WORKOUT_BYTES / 1024} KB; split it in two or shorten its notes`);
  }
  return fields;
}

// The Exercises with their names from the catalog; refuses an id that names none.
export async function withNames(ctx: QueryCtx | MutationCtx, exercises: ExerciseInput[]): Promise<Infer<typeof workoutExerciseValidator>[]> {
  const out = [];
  for (const e of exercises) out.push({ ...e, name: (await exerciseFor(ctx, e.exerciseId)).name });
  return out;
}

// JSON with each object's keys sorted, since a stored document's keys need
// not come back in the order they were written.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    return `{${entries
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

// A save that changes nothing makes no Proposal and no Activity. Where it was
// saved from is no change.
export function sameWorkout(fields: WorkoutFields, workout: Doc<"workouts">): boolean {
  const strip = (exercises: { exerciseId: string; equipment?: string; notes?: string; sets: WorkoutSet[] }[]) =>
    exercises.map(({ exerciseId, equipment, notes, sets }) => ({ exerciseId, equipment, notes, sets }));
  return (
    fields.at === workout.at &&
    fields.durationMin === workout.durationMin &&
    fields.title === workout.title &&
    fields.notes === workout.notes &&
    canonical(fields.program ?? null) === canonical(workout.program ?? null) &&
    canonical(strip(fields.exercises)) === canonical(strip(workout.exercises))
  );
}

type Bout = { at: number; title: string; exercises: { exerciseId: string; sets: WorkoutSet[] }[] };

// The same bout of training, in other words perhaps: the same start with the same Sets of
// the same Exercises. Without any Set its title has to be the same too.
export function isSameBout(one: Bout, other: Bout): boolean {
  const done = ({ exercises }: Bout) => canonical(exercises.map(({ exerciseId, sets }) => ({ exerciseId, sets })));
  const title = (bout: Bout) => bout.title.trim().toLowerCase();
  return one.at === other.at && done(one) === done(other) && (one.exercises.some(({ sets }) => sets.length > 0) || title(one) === title(other));
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// "Push day (Sam, Dec 20, 3 Exercises, 15 Sets)", the day where it was done.
export function describeWorkout(fields: Pick<WorkoutFields, "title" | "at" | "exercises" | "timeZone">, memberName: string | undefined): string {
  const sets = fields.exercises.reduce((n, e) => n + e.sets.length, 0);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: fields.timeZone ?? "UTC", month: "short", day: "numeric" }).format(new Date(fields.at));
  return `${fields.title} (${[memberName ?? "a removed Member", day, plural(fields.exercises.length, "Exercise"), plural(sets, "Set")].join(", ")})`;
}

// The Member whose Workout it is.
export async function memberFor(ctx: QueryCtx | MutationCtx, raw: string): Promise<Doc<"members">> {
  const id = ctx.db.normalizeId("members", raw);
  const member = id ? await ctx.db.get("members", id) : null;
  if (!member) throw new ConvexError("That Member is no longer in the Family");
  return member;
}

// The Workout, as the caller saw it when they gave its version, and as the
// Workout of the Member they named.
export async function workoutFor(ctx: QueryCtx | MutationCtx, raw: string, version?: number, memberId?: string): Promise<Doc<"workouts">> {
  const id = ctx.db.normalizeId("workouts", raw);
  const workout = id ? await ctx.db.get("workouts", id) : null;
  if (!workout) throw new ConvexError("That Workout is gone");
  if (memberId !== undefined && workout.memberId !== memberId) throw new ConvexError(`The Workout ${workout.title} is someone else's`);
  if (version !== undefined && workout.version !== version) throw new ConvexError(`The Workout ${workout.title} changed since; look at it again`);
  return workout;
}

// The fields a Workout's edit changes, as an Agent's edit keeps them to put back.
export function editedWorkoutFields(workout: Doc<"workouts">) {
  const { at, durationMin, title, notes, exercises, timeZone, program } = workout;
  return { at, durationMin, title, notes, exercises, timeZone, program };
}

const isOwn = (memberId: string, caller: Caller) => caller.kind !== "familyAgent" && caller.member._id === memberId;

type AddArgs = WorkoutFields & { memberId: string };
type EditArgs = WorkoutFields & { memberId: string; workoutId: string; version: number };
type DeleteArgs = { memberId: string; workoutId: string; version: number };

const add: ProposalKind<AddArgs> = {
  area: "training",
  operation: (args, caller): Change => (isOwn(args.memberId, caller) ? "doOwn" : "add"),
  parse: (raw) => {
    const o = asObject(raw);
    return { ...parseWorkoutFields(o), memberId: parseId(o.memberId, "memberId") };
  },
  check: async (ctx, args) => {
    await memberFor(ctx, args.memberId);
    await withNames(ctx, args.exercises);
  },
  summarize: async (args, ctx) => `Log the Workout ${describeWorkout(args, (await memberFor(ctx, args.memberId)).name)}`,
  apply: async (ctx, args, proposer) => {
    const member = await memberFor(ctx, args.memberId);
    const { memberId: _, ...fields } = args;
    await ctx.db.insert("workouts", { ...fields, memberId: member._id, exercises: await withNames(ctx, fields.exercises), version: 1 });
    await programWorkoutMoved(ctx, member._id, undefined, fields.program?.id);
    await recordChangeIn(ctx, "training", "workout.added", proposer, member._id, describeWorkout(args, member.name));
  },
};

const edit: ProposalKind<EditArgs> = {
  area: "training",
  operation: (args, caller): Change => (isOwn(args.memberId, caller) ? "doOwn" : "edit"),
  parse: (raw) => {
    const o = asObject(raw);
    return { ...parseWorkoutFields(o), memberId: parseId(o.memberId, "memberId"), workoutId: parseId(o.workoutId, "workoutId"), version: parseVersion(o.version) };
  },
  check: async (ctx, args) => {
    await workoutFor(ctx, args.workoutId, args.version, args.memberId);
    await withNames(ctx, args.exercises);
  },
  summarize: async (args, ctx) => `Change the Workout ${describeWorkout(args, (await memberFor(ctx, args.memberId)).name)}`,
  apply: async (ctx, args, proposer) => {
    const workout = await workoutFor(ctx, args.workoutId, args.version, args.memberId);
    const { memberId: _, workoutId: __, version: ___, ...fields } = args;
    await ctx.db.patch("workouts", workout._id, {
      at: fields.at,
      durationMin: fields.durationMin,
      title: fields.title,
      notes: fields.notes,
      exercises: await withNames(ctx, fields.exercises),
      timeZone: fields.timeZone ?? workout.timeZone,
      program: fields.program,
      version: workout.version + 1,
    });
    await programWorkoutMoved(ctx, workout.memberId, workout.program?.id, fields.program?.id);
    const member = await ctx.db.get("members", workout.memberId);
    const activityId = await recordChangeIn(ctx, "training", "workout.changed", proposer, workout.memberId, describeWorkout({ ...fields, timeZone: fields.timeZone ?? workout.timeZone }, member?.name));
    await keepEarlierVersion(ctx, proposer, activityId, "workout", workout._id, workout.version + 1, editedWorkoutFields(workout));
  },
};

const remove: ProposalKind<DeleteArgs> = {
  area: "training",
  // A Member deleting their own Workout is their own part; an Agent's delete
  // always waits for a Parent.
  operation: (args, caller): Change => (caller.kind === "member" && isOwn(args.memberId, caller) ? "doOwn" : "delete"),
  parse: (raw) => {
    const o = asObject(raw);
    return { memberId: parseId(o.memberId, "memberId"), workoutId: parseId(o.workoutId, "workoutId"), version: parseVersion(o.version) };
  },
  check: async (ctx, args) => {
    await workoutFor(ctx, args.workoutId, args.version, args.memberId);
  },
  summarize: async (args, ctx) => {
    const workout = await workoutFor(ctx, args.workoutId);
    return `Delete the Workout ${describeWorkout(workout, (await ctx.db.get("members", workout.memberId))?.name)}`;
  },
  apply: async (ctx, args, proposer) => {
    const workout = await workoutFor(ctx, args.workoutId, args.version, args.memberId);
    await ctx.db.delete("workouts", workout._id);
    await dropEarlierVersions(ctx, "workout", workout._id);
    await programWorkoutMoved(ctx, workout.memberId, workout.program?.id, undefined);
    const member = await ctx.db.get("members", workout.memberId);
    await recordChangeIn(ctx, "training", "workout.deleted", proposer, workout.memberId, describeWorkout(workout, member?.name));
  },
};

export const WORKOUT_KINDS = {
  "workout.add": add,
  "workout.edit": edit,
  "workout.delete": remove,
} satisfies Record<string, ProposalKind<any>>;
