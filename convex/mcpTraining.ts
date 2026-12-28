// The MCP tools for Training (ADR-0005), as mcpChores.ts does them for Chores
// and Rewards: each acts as the Agent of the Member a verified token names,
// reading needs the Agent's Access to Training, and every change goes through
// applyOrPropose. Weights are in kilograms, times in seconds, distances in
// meters, whatever unit the Member sees in the app.
import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { agentFor, requireAccess, type Caller } from "./lib/access";
import { customExercises, EXERCISE_TYPES, LIBRARY } from "./lib/exercises";
import type { AgentTool } from "./lib/mcp";
import { parseArguments, parseIsoTime } from "./lib/mcpArgs";
import { parseVersion } from "./lib/parse";
import { PROGRAM_IDS } from "./lib/programRules";
import { enrollmentOf, nextWorkout, programState } from "./lib/programs";
import { applyOrPropose, waitingOf } from "./lib/proposals";
import { KG_PER_LB } from "./lib/trainingRules";
import { isSameBout, MAX_EXERCISES, MAX_SETS, parseWorkoutFields, sameWorkout, SET_KINDS, WORKOUT_KINDS, workoutFor } from "./lib/workouts";
import { allMembers } from "./members";
import { PAGE, workoutsNewestFirst } from "./workouts";

const signIn = { workosUserId: v.string() };
const toolArgs = { ...signIn, arguments: v.string() };
const MAX_FOUND = 25;

async function agentWithRead(ctx: QueryCtx | MutationCtx, workosUserId: string) {
  const agent = await agentFor(ctx, workosUserId);
  if (!agent) throw new ConvexError("This sign-in is no longer a Member of this Family");
  await requireAccess(ctx, agent, "training", "read");
  return agent;
}

// A Member by name, as the Agent knows them from list_members; the Agent's
// own Member when none is given.
async function memberNamed(ctx: QueryCtx | MutationCtx, name: unknown, own: Doc<"members">): Promise<Doc<"members">> {
  if (name === undefined || name === null || name === "") return own;
  if (typeof name !== "string") throw new ConvexError("member is a Member's name");
  const matches = (await allMembers(ctx)).filter((m) => m.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (matches.length === 0) throw new ConvexError(`No Member is called ${name}`);
  if (matches.length > 1) throw new ConvexError(`More than one Member is called ${name}`);
  return matches[0];
}

const AT_FORMAT = "at is an ISO 8601 time with its offset, such as 2026-12-20T07:30:00+01:00";

const parseAt = (raw: unknown) => parseIsoTime(raw, AT_FORMAT);

type AgentOutcome = { status: "done" } | { status: "proposed"; note: string } | { status: "unchanged"; note?: string };

function toAgent(outcome: { status: "applied" } | { status: "proposed" }): AgentOutcome {
  return outcome.status === "applied" ? { status: "done" } : { status: "proposed", note: "This waits for a Parent as a Proposal; my_proposals shows what they decide." };
}

const agentOutcome = v.union(v.object({ status: v.literal("done") }), v.object({ status: v.literal("proposed"), note: v.string() }), v.object({ status: v.literal("unchanged"), note: v.optional(v.string()) }));

const agentSet = v.object({
  kind: v.string(),
  reps: v.optional(v.number()),
  weightKg: v.optional(v.number()),
  durationS: v.optional(v.number()),
  distanceM: v.optional(v.number()),
  rpe: v.optional(v.number()),
  done: v.boolean(),
});

export const listWorkouts = internalQuery({
  args: toolArgs,
  returns: v.object({
    workouts: v.array(
      v.object({
        workoutId: v.string(),
        version: v.number(),
        member: v.string(),
        at: v.string(),
        durationMin: v.optional(v.number()),
        title: v.string(),
        notes: v.optional(v.string()),
        exercises: v.array(v.object({ exerciseId: v.string(), name: v.string(), equipment: v.optional(v.string()), notes: v.optional(v.string()), sets: v.array(agentSet) })),
        program: v.optional(v.object({ id: v.string(), workoutKey: v.string() })),
      }),
    ),
    cursor: v.optional(v.string()),
  }),
  handler: async (ctx, { workosUserId, arguments: json }) => {
    const a = parseArguments(json);
    const agent = await agentWithRead(ctx, workosUserId);
    const member = a.member === undefined ? undefined : await memberNamed(ctx, a.member, agent.member);
    if (a.cursor !== undefined && typeof a.cursor !== "string") throw new ConvexError("cursor is the cursor of the page before, from list_workouts");
    const result = await workoutsNewestFirst(ctx, member?._id).paginate({ cursor: a.cursor ?? null, numItems: PAGE });
    const names = new Map((await allMembers(ctx)).map((m) => [m._id as string, m.name]));
    return {
      workouts: result.page.map((w) => ({
        workoutId: w._id,
        version: w.version,
        member: names.get(w.memberId) ?? "a removed Member",
        at: new Date(w.at).toISOString(),
        durationMin: w.durationMin,
        title: w.title,
        notes: w.notes,
        exercises: w.exercises,
        program: w.program,
      })),
      ...(result.isDone ? {} : { cursor: result.continueCursor }),
    };
  },
});

// A Member's Program and its next workout, weights in kilograms as in Workouts.
export const getProgram = internalQuery({
  args: toolArgs,
  returns: v.union(
    v.object({ following: v.literal(false) }),
    v.object({
      following: v.literal(true),
      program: v.string(),
      next: v.object({
        title: v.string(),
        program: v.object({ id: v.string(), workoutKey: v.string() }),
        exercises: v.array(
          v.object({
            exerciseId: v.string(),
            name: v.string(),
            sets: v.number(),
            reps: v.number(),
            weightKg: v.number(),
            missedInARow: v.number(),
            warmUps: v.array(v.object({ reps: v.number(), weightKg: v.number() })),
          }),
        ),
      }),
    }),
  ),
  handler: async (ctx, { workosUserId, arguments: json }) => {
    const a = parseArguments(json);
    const agent = await agentWithRead(ctx, workosUserId);
    const member = await memberNamed(ctx, a.member, agent.member);
    const enrollment = await enrollmentOf(ctx, member._id);
    if (!enrollment) return { following: false as const };
    const state = await programState(ctx, enrollment);
    const next = nextWorkout(enrollment, state);
    const kg = (weight: number) => Math.round((enrollment.unit === "kg" ? weight : weight * KG_PER_LB) * 1000) / 1000;
    return {
      following: true as const,
      program: state.program.name,
      next: {
        title: next.title,
        program: { id: enrollment.programId, workoutKey: next.workoutKey },
        exercises: next.exercises.map((l) => ({
          exerciseId: l.exerciseId,
          name: l.name,
          sets: l.sets,
          reps: l.reps,
          weightKg: kg(l.weight),
          missedInARow: l.failures,
          warmUps: l.warmUps.map((w) => ({ reps: w.reps, weightKg: kg(w.weight) })),
        })),
      },
    };
  },
});

export const findExercises = internalQuery({
  args: toolArgs,
  returns: v.object({ exercises: v.array(v.object({ exerciseId: v.string(), name: v.string(), type: v.string(), equipment: v.optional(v.string()) })) }),
  handler: async (ctx, { workosUserId, arguments: json }) => {
    const a = parseArguments(json);
    await agentWithRead(ctx, workosUserId);
    if (typeof a.query !== "string" || a.query.trim() === "") throw new ConvexError("query is part of an Exercise's name, such as squat");
    const words = a.query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = [...(await customExercises(ctx)), ...LIBRARY].filter((e) => words.every((w) => e.name.toLowerCase().includes(w))).slice(0, MAX_FOUND);
    return { exercises: found.map((e) => ({ exerciseId: e.id, name: e.name, type: e.type, equipment: e.equipment })) };
  },
});

function workoutArgs(a: Record<string, unknown>, at: number) {
  return { at, durationMin: a.durationMin, title: a.title, notes: a.notes, exercises: a.exercises, timeZone: a.timeZone, program: a.program };
}

// Of one Member with one start: far more than anybody logs. The newest, because a call that
// comes again comes soon after the first.
const MAX_IN_A_MINUTE = 20;

// What an Agent asks to log and was logged or asked for already: a call may come twice,
// also in other words, and a second Workout would move a Program on once more. A person in
// the app may have two that are alike.
async function loggedAlready(ctx: MutationCtx, agent: Caller, raw: Record<string, unknown>, memberId: Id<"members">): Promise<"logged" | "waits" | null> {
  const fields = parseWorkoutFields(raw);
  const there = await ctx.db
    .query("workouts")
    .withIndex("by_member_at", (q) => q.eq("memberId", memberId).eq("at", fields.at))
    .order("desc")
    .take(MAX_IN_A_MINUTE);
  if (there.some((workout) => isSameBout(workout, fields))) return "logged";
  const { parse } = WORKOUT_KINDS["workout.add"];
  const asked = (await waitingOf(ctx, agent)).filter(({ kind }) => kind === "workout.add").map(({ args }) => parse(JSON.parse(args)));
  return asked.some((one) => one.memberId === memberId && isSameBout(one, fields)) ? "waits" : null;
}

export const logWorkout = internalMutation({
  args: toolArgs,
  returns: agentOutcome,
  handler: async (ctx, { workosUserId, arguments: json }) => {
    const a = parseArguments(json);
    const agent = await agentWithRead(ctx, workosUserId);
    const member = await memberNamed(ctx, a.member, agent.member);
    const fields = workoutArgs(a, parseAt(a.at));
    // First, so that an Agent that may not log is told that, and nothing of what is there.
    await requireAccess(ctx, agent, "training", member._id === agent.member._id ? "doOwn" : "add");
    const already = await loggedAlready(ctx, agent, fields, member._id);
    // This call may say other words than the one before: the Agent hears that they are not kept.
    const same = `a Workout of ${member.name} with this start and these Sets`;
    if (already === "logged") {
      return { status: "unchanged" as const, note: `There is ${same} already, so nothing was logged, and nothing of it changed. change_workout changes it, with its id from list_workouts.` };
    }
    if (already === "waits") return { status: "proposed" as const, note: `You asked for ${same} before, and that still waits for a Parent as it was. So nothing of this call was asked for; my_proposals shows what they decide.` };
    return toAgent(await applyOrPropose(ctx, agent, "workout.add", { ...fields, memberId: member._id }));
  },
});

// Changes only the fields given; exercises, when given, replaces them all.
export const changeWorkout = internalMutation({
  args: toolArgs,
  returns: agentOutcome,
  handler: async (ctx, { workosUserId, arguments: json }) => {
    const a = parseArguments(json);
    const agent = await agentWithRead(ctx, workosUserId);
    if (typeof a.workoutId !== "string") throw new ConvexError("workoutId is a Workout's id from list_workouts");
    const workout = await workoutFor(ctx, a.workoutId, parseVersion(a.version));
    const fields = {
      at: a.at === undefined ? workout.at : parseAt(a.at),
      durationMin: a.durationMin === undefined ? workout.durationMin : a.durationMin,
      title: a.title ?? workout.title,
      notes: a.notes === undefined ? workout.notes : a.notes,
      exercises: a.exercises ?? workout.exercises.map(({ name: _, ...e }) => e),
      timeZone: a.timeZone,
      program: a.program === undefined ? workout.program : a.program,
    };
    if (sameWorkout(parseWorkoutFields(fields), workout)) return { status: "unchanged" as const };
    return toAgent(await applyOrPropose(ctx, agent, "workout.edit", { ...fields, memberId: workout.memberId, workoutId: workout._id, version: workout.version }));
  },
});

export const deleteWorkout = internalMutation({
  args: toolArgs,
  returns: agentOutcome,
  handler: async (ctx, { workosUserId, arguments: json }) => {
    const a = parseArguments(json);
    const agent = await agentWithRead(ctx, workosUserId);
    if (typeof a.workoutId !== "string") throw new ConvexError("workoutId is a Workout's id from list_workouts");
    const workout = await workoutFor(ctx, a.workoutId);
    return toAgent(await applyOrPropose(ctx, agent, "workout.delete", { memberId: workout.memberId, workoutId: workout._id, version: a.version }));
  },
});

export const addExercise = internalMutation({
  args: toolArgs,
  returns: agentOutcome,
  handler: async (ctx, { workosUserId, arguments: json }) => {
    const a = parseArguments(json);
    const agent = await agentWithRead(ctx, workosUserId);
    return toAgent(await applyOrPropose(ctx, agent, "exercise.add", { name: a.name, type: a.type, equipment: a.equipment }));
  },
});

const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description, minimum: 0 });
const setSchema = {
  type: "object",
  properties: {
    kind: { type: "string", enum: [...SET_KINDS], description: "normal unless it was a warm-up, a drop set or taken to failure." },
    reps: { type: "integer", minimum: 0 },
    weightKg: num("The weight in kilograms."),
    durationS: { type: "integer", minimum: 0, description: "How long, in seconds." },
    distanceM: num("How far, in meters."),
    rpe: { type: "number", minimum: 1, maximum: 10, description: "How hard it felt, 1 to 10." },
    done: { type: "boolean", description: "False for a Set planned but not done. True when left out." },
  },
  additionalProperties: false,
};
const exercisesSchema = {
  type: "array",
  maxItems: MAX_EXERCISES,
  items: {
    type: "object",
    properties: {
      exerciseId: str("The Exercise's id, from find_exercises."),
      equipment: str("What it was done on, such as barbell."),
      notes: str("Anything to remember about it."),
      sets: { type: "array", maxItems: MAX_SETS, items: setSchema },
    },
    required: ["exerciseId", "sets"],
    additionalProperties: false,
  },
};
const workoutProperties = {
  at: str("When it started: ISO 8601 with its offset, such as 2026-12-20T07:30:00+01:00."),
  durationMin: { type: "integer", minimum: 1, maximum: 1440, description: "How long it took, in minutes." },
  title: str("A name for it, such as Push day."),
  notes: str("Anything to remember about it."),
  exercises: exercisesSchema,
  timeZone: str("Where it was done, as an IANA time zone such as Europe/Stockholm, so the Family sees the right day."),
  program: {
    type: "object",
    description: "The Program workout this was, from get_program, so the Program moves on from it.",
    properties: { id: { type: "string", enum: [...PROGRAM_IDS] }, workoutKey: str("Which of the Program's workouts, such as A.") },
    required: ["id", "workoutKey"],
    additionalProperties: false,
  },
};

export const TRAINING_TOOLS: readonly AgentTool[] = [
  {
    name: "list_workouts",
    description: `The newest Workouts, ${PAGE} at a time, of one Member or the whole Family, with their Exercises and Sets. Weights are in kilograms. A cursor in the answer means there are more.`,
    inputSchema: {
      type: "object",
      properties: {
        member: str("A Member's name, from list_members. Leave it out for the whole Family."),
        cursor: str("For the next page: the cursor the page before gave."),
      },
      additionalProperties: false,
    },
    area: "training",
    reads: internal.mcpTraining.listWorkouts,
  },
  {
    name: "get_program",
    description:
      "The Program a Member follows, such as StrongLifts 5×5, and its next workout: each Exercise's Sets, reps and weight in kilograms, with warm-ups. Log it with log_workout, its program included, each warm-up Set with kind warmup so it does not count as a missed work Set.",
    inputSchema: { type: "object", properties: { member: str("Whose, from list_members. Leave it out for your own Member's.") }, additionalProperties: false },
    area: "training",
    reads: internal.mcpTraining.getProgram,
  },
  {
    name: "find_exercises",
    description: "Exercises whose name holds every word of the query, the Family's own first, with the id log_workout needs and what a Set of each records.",
    inputSchema: { type: "object", properties: { query: str("Words of the name, such as bench press.") }, required: ["query"], additionalProperties: false },
    area: "training",
    reads: internal.mcpTraining.findExercises,
  },
  {
    name: "log_workout",
    description: "Log a Workout for the Member you are the Agent of, or for another Member. Logging someone else's waits as a Proposal for a Child's Agent and at Suggest. One with the same start and the same Exercises and Sets as a Workout of that Member, without any Set also the same title, is not logged again, so it does no harm to call this twice.",
    inputSchema: {
      type: "object",
      properties: { member: str("Whose Workout, from list_members. Leave it out for your own Member's."), ...workoutProperties },
      required: ["at", "title", "exercises"],
      additionalProperties: false,
    },
    area: "training",
    changes: internal.mcpTraining.logWorkout,
  },
  {
    name: "change_workout",
    description: "Change a Workout: only the fields you give change, and exercises replaces all of them.",
    inputSchema: {
      type: "object",
      properties: {
        workoutId: str("The Workout's id, from list_workouts."),
        version: { type: "integer", description: "Its version, from list_workouts, so a Workout changed since is not overwritten." },
        ...workoutProperties,
      },
      required: ["workoutId", "version"],
      additionalProperties: false,
    },
    area: "training",
    changes: internal.mcpTraining.changeWorkout,
  },
  {
    name: "delete_workout",
    description: "Ask to delete a Workout. It waits for a Parent as a Proposal, whatever your Access.",
    inputSchema: {
      type: "object",
      properties: { workoutId: str("The Workout's id, from list_workouts."), version: { type: "integer", description: "Its version, from list_workouts." } },
      required: ["workoutId", "version"],
      additionalProperties: false,
    },
    area: "training",
    changes: internal.mcpTraining.deleteWorkout,
  },
  {
    name: "add_exercise",
    description: "Add an Exercise the catalog lacks, for the whole Family.",
    inputSchema: {
      type: "object",
      properties: {
        name: str("Its name, such as Sled push."),
        type: { type: "string", enum: [...EXERCISE_TYPES], description: "What a Set of it records." },
        equipment: str("What it is done on, such as sled."),
      },
      required: ["name", "type"],
      additionalProperties: false,
    },
    area: "training",
    changes: internal.mcpTraining.addExercise,
  },
];
