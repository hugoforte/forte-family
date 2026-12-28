// A Member following a Program (glossary), as an Enrollment. Where each of
// the Program's Exercises stands is replayed (lib/programRules.ts) from the
// Enrollment's baseline over the Program's Workouts logged and done since,
// so editing or deleting one of those moves the Program with it. A Workout
// done well before the baseline, logged or approved late, does not count; one
// done within BACKDATE_GRACE before it does, such as the session the Member
// started the Program at and logged after. A change
// to the weights or the next workout carries the replayed state forward as
// the new baseline, and so does logging a Program Workout once more than
// CARRY_AFTER follow it (only the older ones go in, and editing or deleting
// one of those no longer moves the Program, as after a change).
// Starting, changing and stopping are kinds of change for applyOrPropose,
// each one's own part (doOwn) for the Member themselves.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { Caller } from "./access";
import type { Change } from "./accessRules";
import { recordChangeIn } from "./activity";
import { dropEarlierVersions } from "./earlierVersions";
import { asObject, parseId, parseVersion } from "./parse";
import {
  nextWorkoutKey,
  plan,
  PROGRAM_EQUIPMENT,
  PROGRAM_IDS,
  PROGRAMS,
  programTitle,
  replay,
  roundTo,
  stateKey,
  type ExerciseStates,
  type PlannedExercise,
  type Program,
  type ProgramId,
} from "./programRules";
import type { ProposalKind } from "./proposals";
import { KG_PER_LB, WEIGHT_UNITS, type WeightUnit } from "./trainingRules";

// Program Workouts replayed at most; a change to the weights or the next
// workout starts the count again, and carryForward keeps it near CARRY_AFTER.
export const MAX_REPLAY = 1000;
const MAX_WEIGHT_KG = 1000;
export const BACKDATE_GRACE = 6 * 60 * 60 * 1000;
// Past this many Program Workouts since the baseline, logging one carries the
// older ones forward into the baseline (carryForward), keeping at least the
// newest KEEP_REPLAYED, so editing a recent one still moves the Program and
// a replay stays far below MAX_REPLAY and a transaction's read limit.
export const CARRY_AFTER = 100;
export const KEEP_REPLAYED = 20;

async function memberNamed(ctx: QueryCtx | MutationCtx, raw: string): Promise<Doc<"members">> {
  const id = ctx.db.normalizeId("members", raw);
  const member = id ? await ctx.db.get("members", id) : null;
  if (!member) throw new ConvexError("That Member is no longer in the Family");
  return member;
}

export async function enrollmentOf(ctx: QueryCtx | MutationCtx, memberId: string): Promise<Doc<"enrollments"> | null> {
  const id = ctx.db.normalizeId("members", memberId);
  return id ? await ctx.db.query("enrollments").withIndex("by_member", (q) => q.eq("memberId", id)).unique() : null;
}

// A Member leaving the Family stops their Program.
export async function dropEnrollmentOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const enrollment = await enrollmentOf(ctx, memberId);
  if (enrollment) await ctx.db.delete("enrollments", enrollment._id);
}

// A new Enrollment's version: the time it started. A stopped Enrollment's
// versions sit below it, unless changed more times than milliseconds passed
// before the next one started.
const firstVersion = () => Date.now();

// The Member's Enrollment, as the caller saw it when they gave its version.
async function enrollmentFor(ctx: QueryCtx | MutationCtx, memberId: string, version: number): Promise<Doc<"enrollments">> {
  const enrollment = await enrollmentOf(ctx, memberId);
  if (!enrollment) throw new ConvexError("That Member follows no Program");
  if (enrollment.version !== version) throw new ConvexError(`The ${PROGRAMS[enrollment.programId].name} changed since; look at it again`);
  return enrollment;
}

export type ProgramState = { program: Program; states: ExerciseStates; lastKey?: string; outcomes: ReturnType<typeof replay>["outcomes"] };

// Where each Exercise stands now, replayed over the Program's Workouts logged and done since the baseline.
export async function programState(ctx: QueryCtx | MutationCtx, enrollment: Doc<"enrollments">): Promise<ProgramState> {
  const program = PROGRAMS[enrollment.programId];
  const workouts = await ctx.db
    .query("workouts")
    .withIndex("by_member_program", (q) => q.eq("memberId", enrollment.memberId).eq("program.id", enrollment.programId).gt("_creationTime", enrollment.since))
    .take(MAX_REPLAY + 1);
  if (workouts.length > MAX_REPLAY) {
    throw new ConvexError(`More than ${MAX_REPLAY} ${program.name} Workouts since its weights were last set; stop it and start it again from the weights it shows`);
  }
  const replayed = replayOver(enrollment, workouts);
  return { program, states: replayed.states, lastKey: replayed.lastKey ?? enrollment.lastKey, outcomes: replayed.outcomes };
}

// The Workouts done late enough to count: from countsFrom when the baseline
// was carried forward, else within BACKDATE_GRACE before it was set.
const counts = (enrollment: Doc<"enrollments">, w: Doc<"workouts">) => w.at >= (enrollment.countsFrom ?? enrollment.since - BACKDATE_GRACE);

function replayOver(enrollment: Doc<"enrollments">, workouts: Doc<"workouts">[]) {
  const sessions = workouts.filter((w) => counts(enrollment, w)).map((w) => ({
    at: w.at,
    workoutKey: w.program!.workoutKey,
    exercises: w.exercises.map((e) => ({
      exerciseId: e.exerciseId,
      equipment: e.equipment,
      sets: e.sets.map((s) => ({ reps: s.reps, weightKg: s.weightKg, warmup: s.kind === "warmup", done: s.done })),
    })),
  }));
  const baseline = Object.fromEntries(enrollment.baseline.map((b) => [stateKey(b.exercise, b.equipment), { weight: b.weight, failures: b.failures }]));
  return replay(PROGRAMS[enrollment.programId], enrollment.unit, baseline, sessions, PROGRAM_EQUIPMENT);
}

const baselineOf = (states: ExerciseStates) =>
  Object.entries(states).map(([key, s]) => {
    const [exercise, equipment] = key.split(":");
    return { exercise, equipment, weight: s.weight, failures: s.failures };
  });

// What carrying forward patches onto the Enrollment, or nothing while few
// Program Workouts follow the baseline. Of the ones that count, in the order
// replay takes them (when each was done, then when logged), all but the
// newest KEEP_REPLAYED go into the baseline, never splitting Workouts done at
// the same time. The kept ones count from just after the last one carried,
// and never from before the old line, so a Workout that did not count still
// does not. since moves to just before the first kept one logged; what was
// logged after it and does not count stays read, and ignored.
async function carryForward(ctx: MutationCtx, enrollment: Doc<"enrollments">): Promise<Partial<Doc<"enrollments">>> {
  const workouts = await ctx.db
    .query("workouts")
    .withIndex("by_member_program", (q) => q.eq("memberId", enrollment.memberId).eq("program.id", enrollment.programId).gt("_creationTime", enrollment.since))
    .take(MAX_REPLAY + 1);
  if (workouts.length <= CARRY_AFTER) return {};
  const floor = enrollment.countsFrom ?? enrollment.since - BACKDATE_GRACE;
  let carried: Doc<"workouts">[];
  let since: number;
  let countsFrom: number;
  if (workouts.length > MAX_REPLAY) {
    // Not all were read, and one not read, logged late, may have been done
    // before any cut by time. So carry by when logged instead and leave the
    // line where it is: every Workout not read still counts, after these.
    const prefix = workouts.slice(0, workouts.length - KEEP_REPLAYED);
    carried = prefix.filter((w) => counts(enrollment, w));
    since = prefix[prefix.length - 1]._creationTime;
    countsFrom = floor;
  } else {
    const counting = workouts.filter((w) => counts(enrollment, w)).sort((a, b) => a.at - b.at || a._creationTime - b._creationTime);
    let cut = Math.max(counting.length - KEEP_REPLAYED, 0);
    while (cut > 0 && cut < counting.length && counting[cut - 1].at === counting[cut].at) cut--;
    carried = counting.slice(0, cut);
    const firstKeptLogged = Math.min(...counting.slice(cut).map((w) => w._creationTime));
    since = Math.max(enrollment.since, ...workouts.filter((w) => w._creationTime < firstKeptLogged).map((w) => w._creationTime));
    if (carried.length === 0 && since === enrollment.since) return {};
    countsFrom = carried.length > 0 ? Math.max(carried[carried.length - 1].at + 1, floor) : floor;
  }
  const replayed = replayOver(enrollment, carried);
  // A carried Workout no longer moves the Program, so putting back an
  // Agent's edit of it would leave the Program as the edit made it.
  for (const w of carried) await dropEarlierVersions(ctx, "workout", w._id);
  return {
    baseline: baselineOf(replayed.states),
    lastKey: replayed.lastKey ?? enrollment.lastKey,
    since,
    countsFrom,
  };
}

// A Program Workout of the Member was logged, changed or deleted: their
// Enrollment's version moves, so a change asked for before (a Proposal
// waiting, a form left open) is refused rather than applied over it, and the
// baseline is carried forward when Workouts pile up. was and is are the
// Programs the Workout was in before the change and after it, if any. Only one
// more Workout in the Program makes them pile up, so any other change reads none.
export async function programWorkoutMoved(ctx: MutationCtx, memberId: Id<"members">, was: string | undefined, is: string | undefined): Promise<void> {
  const enrollment = await enrollmentOf(ctx, memberId);
  if (!enrollment || ![was, is].includes(enrollment.programId)) return;
  const isOneMore = is === enrollment.programId && was !== is;
  await ctx.db.patch("enrollments", enrollment._id, { ...(isOneMore && (await carryForward(ctx, enrollment))), version: enrollment.version + 1 });
}

export type NextWorkout = { workoutKey: string; title: string; exercises: PlannedExercise[] };

export function nextWorkout(enrollment: Doc<"enrollments">, state: ProgramState): NextWorkout {
  const workoutKey = nextWorkoutKey(state.program, state.lastKey);
  return {
    workoutKey,
    title: programTitle(state.program, workoutKey),
    exercises: plan(state.program, enrollment.unit, workoutKey, enrollment.equipment, state.states, enrollment.warmUps),
  };
}

type Weights = { exercise: string; weight: number }[];

// Weights as a list of { exercise, weight }, at most one per Exercise.
function parseWeights(raw: unknown): Weights {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 20) throw new ConvexError("weights is a list of at most 20");
  const weights = raw.map((w) => {
    const o = asObject(w);
    if (typeof o.exercise !== "string" || o.exercise.length === 0 || o.exercise.length > 32) throw new ConvexError("Each weight names an Exercise of the Program by its key");
    if (typeof o.weight !== "number" || !Number.isFinite(o.weight) || o.weight <= 0) throw new ConvexError(`The weight for ${o.exercise} is a number above 0`);
    return { exercise: o.exercise, weight: o.weight };
  });
  if (new Set(weights.map((w) => w.exercise)).size < weights.length) throw new ConvexError("Give each Exercise at most one weight");
  return weights;
}

// The weights as the Program loads them, in the unit: each Exercise one of
// the Program's, rounded to its step, from the empty bar to 1000 kg.
function programWeights(program: Program, unit: WeightUnit, weights: Weights): Weights {
  const { round, barbell } = program.units[unit];
  const min = barbell.bar;
  const max = unit === "kg" ? MAX_WEIGHT_KG : MAX_WEIGHT_KG / KG_PER_LB;
  return weights.map((w) => {
    const exercise = program.exercises.find((l) => l.key === w.exercise);
    if (!exercise) throw new ConvexError(`${program.name} has no ${w.exercise}; its Exercises are ${program.exercises.map((l) => l.key).join(", ")}`);
    const weight = roundTo(w.weight, round);
    if (weight < min || weight > max) throw new ConvexError(`The weight for ${exercise.name} is from ${min} to ${Math.floor(max)} ${unit}`);
    return { exercise: w.exercise, weight };
  });
}

function parseProgramId(raw: unknown): ProgramId {
  if (typeof raw !== "string" || !(PROGRAM_IDS as readonly string[]).includes(raw)) throw new ConvexError(`A Program is one of ${PROGRAM_IDS.join(", ")}`);
  return raw as ProgramId;
}

const isOwn = (memberId: string, caller: Caller) => caller.kind !== "familyAgent" && caller.member._id === memberId;
const ownOr = (operation: Change) => (args: { memberId: string }, caller: Caller): Change => (isOwn(args.memberId, caller) ? "doOwn" : operation);

type StartArgs = { memberId: string; programId: ProgramId; unit: WeightUnit; warmUps: boolean; weights: Weights };
type ChangeArgs = { memberId: string; version: number; weights: Weights; warmUps?: boolean; nextKey?: string };
type StopArgs = { memberId: string; version: number };

async function checkStart(ctx: QueryCtx | MutationCtx, args: StartArgs) {
  await memberNamed(ctx, args.memberId);
  const enrollment = await enrollmentOf(ctx, args.memberId);
  if (enrollment) throw new ConvexError(`That Member already follows ${PROGRAMS[enrollment.programId].name}; stop it first`);
}

const start: ProposalKind<StartArgs> = {
  area: "training",
  operation: ownOr("add"),
  parse: (raw) => {
    const o = asObject(raw);
    const programId = parseProgramId(o.programId);
    if (typeof o.unit !== "string" || !(WEIGHT_UNITS as readonly string[]).includes(o.unit)) throw new ConvexError(`A Program's unit is one of ${WEIGHT_UNITS.join(", ")}`);
    if (o.warmUps !== undefined && typeof o.warmUps !== "boolean") throw new ConvexError("warmUps is true or false");
    const program = PROGRAMS[programId];
    const unit = o.unit as WeightUnit;
    const weights = programWeights(program, unit, parseWeights(o.weights));
    return { memberId: parseId(o.memberId, "memberId"), programId, unit, warmUps: o.warmUps ?? true, weights };
  },
  check: checkStart,
  summarize: async (args, ctx) => `Start ${PROGRAMS[args.programId].name} for ${(await memberNamed(ctx, args.memberId)).name}`,
  apply: async (ctx, args, proposer) => {
    await checkStart(ctx, args);
    const member = await memberNamed(ctx, args.memberId);
    const program = PROGRAMS[args.programId];
    const given = new Map(args.weights.map((w) => [w.exercise, w.weight]));
    // Only what was given; every other Exercise starts where the Program says.
    const baseline = PROGRAM_EQUIPMENT.flatMap((equipment) =>
      program.exercises.filter((l) => given.has(l.key)).map((l) => ({ exercise: l.key, equipment, weight: given.get(l.key)!, failures: 0 })),
    );
    await ctx.db.insert("enrollments", {
      memberId: member._id,
      programId: program.id,
      unit: args.unit,
      equipment: PROGRAM_EQUIPMENT[0],
      warmUps: args.warmUps,
      baseline,
      since: Date.now(),
      version: firstVersion(),
    });
    await recordChangeIn(ctx, "training", "program.started", proposer, member._id, `${program.name} (${member.name})`);
  },
};

export type CarriedOver = { warmUps: boolean; lastKey?: string; weights: { exercise: string; weight: number; failures: number }[] };

// What startCarriedOver would start, or why it would refuse, without
// starting it: the baseline, once the Member follows no Program and the
// workout, the Exercises and the misses are StrongLifts 5×5's.
export async function checkCarriedOver(ctx: QueryCtx, member: Doc<"members">, carried: CarriedOver) {
  const program = PROGRAMS.stronglifts;
  const enrollment = await enrollmentOf(ctx, member._id);
  if (enrollment) throw new ConvexError(`${member.name} already follows ${PROGRAMS[enrollment.programId].name}; stop it first`);
  if (carried.lastKey !== undefined && !Object.hasOwn(program.workouts, carried.lastKey)) {
    throw new ConvexError(`${program.name} has no workout ${carried.lastKey}; its workouts are ${Object.keys(program.workouts).join(", ")}`);
  }
  const weights = programWeights(program, "lb", carried.weights.map(({ exercise, weight }) => ({ exercise, weight })));
  return weights.map((w, i) => {
    const failures = carried.weights[i].failures;
    if (!Number.isInteger(failures) || failures < 0 || failures >= program.failuresToDeload) {
      throw new ConvexError(`Misses in a row are a whole number from 0 to ${program.failuresToDeload - 1}`);
    }
    return { exercise: w.exercise, equipment: PROGRAM_EQUIPMENT[0], weight: w.weight, failures };
  });
}

// Starts StrongLifts 5×5 for a Member where another planner left it, in
// pounds: each Exercise's working weight on the barbell and its misses in a
// row, and the last workout done. Applied straight, not as a Proposal: only
// the Member or a Parent brings history in (imports.ts).
export async function startCarriedOver(ctx: MutationCtx, caller: Caller, member: Doc<"members">, carried: CarriedOver): Promise<void> {
  const program = PROGRAMS.stronglifts;
  const baseline = await checkCarriedOver(ctx, member, carried);
  await ctx.db.insert("enrollments", {
    memberId: member._id,
    programId: program.id,
    unit: "lb",
    equipment: PROGRAM_EQUIPMENT[0],
    warmUps: carried.warmUps,
    baseline,
    ...(carried.lastKey !== undefined ? { lastKey: carried.lastKey } : {}),
    since: Date.now(),
    version: firstVersion(),
  });
  await recordChangeIn(ctx, "training", "program.started", caller, member._id, `${program.name} (${member.name}), carried over from the old planner`);
}

const change: ProposalKind<ChangeArgs> = {
  area: "training",
  operation: ownOr("edit"),
  parse: (raw) => {
    const o = asObject(raw);
    if (o.warmUps !== undefined && typeof o.warmUps !== "boolean") throw new ConvexError("warmUps is true or false");
    if (o.nextKey !== undefined && typeof o.nextKey !== "string") throw new ConvexError("nextKey names a workout");
    return {
      memberId: parseId(o.memberId, "memberId"),
      version: parseVersion(o.version),
      // Checked against the Program with the Enrollment, which says which it is.
      weights: parseWeights(o.weights),
      ...(o.warmUps === undefined ? {} : { warmUps: o.warmUps }),
      ...(o.nextKey === undefined ? {} : { nextKey: o.nextKey }),
    };
  },
  check: async (ctx, args) => {
    const enrollment = await enrollmentFor(ctx, args.memberId, args.version);
    checkChange(PROGRAMS[enrollment.programId], enrollment.unit, args);
  },
  summarize: async (args, ctx) => {
    const enrollment = await enrollmentFor(ctx, args.memberId, args.version);
    const program = PROGRAMS[enrollment.programId];
    const weights = checkChange(program, enrollment.unit, args);
    return `Change ${program.name} for ${(await memberNamed(ctx, args.memberId)).name}: ${describeChange(enrollment, { ...args, weights })}`;
  },
  apply: async (ctx, args, proposer) => {
    const enrollment = await enrollmentFor(ctx, args.memberId, args.version);
    const program = PROGRAMS[enrollment.programId];
    const weights = checkChange(program, enrollment.unit, args);
    const member = await ctx.db.get("members", enrollment.memberId);
    const record = () =>
      recordChangeIn(ctx, "training", "program.changed", proposer, enrollment.memberId, `${program.name} (${member?.name ?? "a removed Member"}): ${describeChange(enrollment, { ...args, weights })}`);
    // Warm-ups alone leave the baseline, so the Workouts since keep counting.
    if (weights.length === 0 && args.nextKey === undefined) {
      await ctx.db.patch("enrollments", enrollment._id, { warmUps: args.warmUps ?? enrollment.warmUps, version: enrollment.version + 1 });
      await record();
      return;
    }
    const state = await programState(ctx, enrollment);
    const states: ExerciseStates = { ...state.states };
    for (const w of weights) states[stateKey(w.exercise, enrollment.equipment)] = { weight: w.weight, failures: 0 };
    const keys = Object.keys(program.workouts);
    // The workout before the one asked for, so that one comes next.
    const lastKey = args.nextKey === undefined ? state.lastKey : keys[(keys.indexOf(args.nextKey) + keys.length - 1) % keys.length];
    await ctx.db.patch("enrollments", enrollment._id, {
      baseline: baselineOf(states),
      lastKey,
      since: Date.now(),
      countsFrom: undefined,
      warmUps: args.warmUps ?? enrollment.warmUps,
      version: enrollment.version + 1,
    });
    await record();
  },
};

// The weights asked for, rounded as the Program loads them, and the next workout checked.
function checkChange(program: Program, unit: WeightUnit, args: ChangeArgs): Weights {
  const weights = programWeights(program, unit, args.weights);
  if (args.nextKey !== undefined && !Object.keys(program.workouts).includes(args.nextKey)) {
    throw new ConvexError(`A ${program.name} workout is one of ${Object.keys(program.workouts).join(", ")}`);
  }
  if (weights.length === 0 && args.warmUps === undefined && args.nextKey === undefined) throw new ConvexError("Say what to change");
  return weights;
}

function describeChange(enrollment: Doc<"enrollments">, args: ChangeArgs): string {
  const program = PROGRAMS[enrollment.programId];
  const parts = args.weights.map((w) => `${program.exercises.find((l) => l.key === w.exercise)?.name ?? w.exercise} at ${w.weight} ${enrollment.unit}`);
  if (args.nextKey !== undefined) parts.push(`next is ${programTitle(program, args.nextKey)}`);
  if (args.warmUps !== undefined) parts.push(args.warmUps ? "warm-ups on" : "warm-ups off");
  return parts.join(", ");
}

const stop: ProposalKind<StopArgs> = {
  area: "training",
  // A Member stopping their own is their own part; an Agent's stop always
  // waits for a Parent, as deleting a Workout does.
  operation: (args, caller): Change => (caller.kind === "member" && isOwn(args.memberId, caller) ? "doOwn" : "delete"),
  parse: (raw) => {
    const o = asObject(raw);
    return { memberId: parseId(o.memberId, "memberId"), version: parseVersion(o.version) };
  },
  check: async (ctx, args) => {
    await enrollmentFor(ctx, args.memberId, args.version);
  },
  summarize: async (args, ctx) => {
    const enrollment = await enrollmentOf(ctx, args.memberId);
    return `Stop ${enrollment ? PROGRAMS[enrollment.programId].name : "the Program"} for ${(await memberNamed(ctx, args.memberId)).name}`;
  },
  apply: async (ctx, args, proposer) => {
    const enrollment = await enrollmentFor(ctx, args.memberId, args.version);
    await ctx.db.delete("enrollments", enrollment._id);
    const member = await ctx.db.get("members", enrollment.memberId);
    await recordChangeIn(ctx, "training", "program.stopped", proposer, enrollment.memberId, `${PROGRAMS[enrollment.programId].name} (${member?.name ?? "a removed Member"})`);
  },
};

export const PROGRAM_KINDS = {
  "program.start": start,
  "program.change": change,
  "program.stop": stop,
} satisfies Record<string, ProposalKind<any>>;
