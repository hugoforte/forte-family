// The one-time import of training history from the old planner
// (yuvomi-modules), from the file scripts/import/export-planner-training.mjs
// writes (docs/guides/training-import.md). The app's /training/import page
// sends its Workouts here in batches, then where StrongLifts stood. A Member
// brings in their own history and a Parent anyone's; Agents cannot, since
// only the app calls these. Each Workout comes in once, however often the
// file is brought in.
//
// The cli* functions are the same import from the command line
// (scripts/import/bring-in-planner-training.mjs), with the deployment's
// admin login: internal, so no app session or Agent token reaches them. A
// first batch for a Member who has the planner's Workouts already is
// refused, so that import runs once.
import { ConvexError, v, type Infer } from "convex/values";
import { internalMutation, internalQuery, mutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { getCaller, requireAccess, type Caller } from "./lib/access";
import { recordChangeIn } from "./lib/activity";
import { ExerciseFinder, type OutsideExercise } from "./lib/exercises";
import { bringInWorkouts, type OutsideService } from "./lib/outsideWorkouts";
import { nextWorkoutKey, PROGRAM_EQUIPMENT, PROGRAMS } from "./lib/programRules";
import { checkCarriedOver, enrollmentOf, startCarriedOver, type CarriedOver } from "./lib/programs";
import { IMPORT_BATCH } from "./lib/trainingRules";

export { IMPORT_BATCH };
// Where these Workouts come from, as their source, and the service that
// named the planner's own Exercises.
const PLANNER: OutsideService = { id: "yuvomi", name: "Yuvomi" };
const FROM = "the old planner";
const FROM_CLI = "the old planner, from the command line";
// The planner kept Tonal's exercises under Tonal's ids, as the Tonal
// Connector does, so both find the same Exercise.
const TONAL: OutsideService = { id: "tonal", name: "Tonal" };

// The caller, when they may bring in this Member's history.
async function importer(ctx: MutationCtx, memberId: Id<"members">): Promise<{ caller: Caller & { kind: "member" }; member: Doc<"members"> }> {
  const caller = (await getCaller(ctx)) as Caller & { kind: "member" };
  const member = await ctx.db.get("members", memberId);
  if (!member) throw new ConvexError("That Member is no longer in the Family");
  if (caller.member._id === member._id) {
    const decision = await requireAccess(ctx, caller, "training", "doOwn");
    if (decision !== "allow") throw new ConvexError("Bringing history in logs Workouts as yours, so it needs Act in Training");
  } else if (caller.member.role !== "parent") {
    throw new ConvexError("Only a Parent brings in another Member's history");
  }
  return { caller, member };
}

// An Exercise as the planner names it: lib:<id> for the catalog's,
// tonal:<id> for Tonal's, custom:<id> for the household's own.
function exerciseOf(raw: unknown): { service: OutsideService; ref: OutsideExercise } {
  const e = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const id = typeof e.id === "string" ? e.id : "";
  const named = { name: e.name as string, type: e.type as string, ...(typeof e.equipment === "string" ? { equipment: e.equipment } : {}) };
  if (id.startsWith("lib:")) return { service: PLANNER, ref: { externalId: id, catalogId: id, ...named } };
  if (id.startsWith("tonal:") && id.length > 6) return { service: TONAL, ref: { externalId: id.slice(6), ...named } };
  if (id.startsWith("custom:") && id.length > 7) return { service: PLANNER, ref: { externalId: id, ...named } };
  throw new ConvexError(`The old planner's Exercise ${id.slice(0, 80) || "with no id"} is not lib:, tonal: or custom:`);
}

const broughtIn = v.object({ added: v.number(), untagged: v.number(), refused: v.array(v.string()) });

// Brings a batch of the planner's Workouts in as the Member's own; `told`
// names where they came from in the Family's Activity.
async function bringInBatch(ctx: MutationCtx, caller: Caller, member: Doc<"members">, workouts: unknown[], mayAdd: boolean, told: string) {
  if (workouts.length > IMPORT_BATCH) throw new ConvexError(`Send at most ${IMPORT_BATCH} Workouts at a time`);
  const finder = await ExerciseFinder.load(ctx, member._id, { mayAdd });
  // A Program the Member already follows reads every tagged Workout logged
  // since its baseline, and would count those done from then a second time:
  // the planner's sessions come in untagged while one is followed.
  const programTags = (await enrollmentOf(ctx, member._id)) ? "drop" : "keep";
  const result = await bringInWorkouts(ctx, finder, { member, sourceId: PLANNER.id, from: FROM, exerciseOf, programTags }, workouts);
  await finder.recordAdded(caller, told);
  if (result.added > 0) {
    await recordChangeIn(ctx, "training", "workout.imported", caller, member._id, `${result.added} Workout${result.added === 1 ? "" : "s"} from ${told}`);
  }
  return { added: result.added, untagged: result.untagged, refused: result.refused };
}

export const workouts = mutation({
  args: { memberId: v.id("members"), workouts: v.array(v.any()) },
  returns: broughtIn,
  handler: async (ctx, args) => {
    const { caller, member } = await importer(ctx, args.memberId);
    // The file names any Exercises its maker likes, so it adds them only for
    // a caller who may add Exercises for the Family (not a Child).
    const mayAdd = (await requireAccess(ctx, caller, "training", "add")) === "allow";
    return await bringInBatch(ctx, caller, member, args.workouts, mayAdd, FROM);
  },
});

const carriedWeight = v.object({ exercise: v.string(), equipment: v.string(), weightLb: v.number(), failures: v.number() });
const carriedProgram = v.object({ id: v.string(), warmUps: v.boolean(), lastKey: v.optional(v.string()), nextKey: v.optional(v.string()), weights: v.array(carriedWeight) });

// Starts StrongLifts where the planner left it. The barbell's weights carry
// over, none below the empty bar; ForteFamily's StrongLifts keeps no Tonal
// weights yet. What did not carry over as it was is named in leftOut.
export const program = mutation({
  args: { memberId: v.id("members"), program: carriedProgram },
  returns: v.object({ leftOut: v.array(v.string()) }),
  handler: async (ctx, args) => {
    const { caller, member } = await importer(ctx, args.memberId);
    return await carryOver(ctx, caller, member, args.program);
  },
});

// How many of the Member's Workouts came in from the planner.
async function plannerWorkouts(ctx: QueryCtx, memberId: Id<"members">): Promise<number> {
  const rows = await ctx.db
    .query("workouts")
    .withIndex("by_source", (q) => q.eq("memberId", memberId).eq("source.connectorId", PLANNER.id))
    .collect();
  return rows.length;
}

// The Member, for a command-line import: the history is theirs, so it is
// recorded as theirs, as a Connector's is.
async function cliMember(ctx: MutationCtx, memberId: Id<"members">): Promise<{ caller: Caller; member: Doc<"members"> }> {
  const member = await ctx.db.get("members", memberId);
  if (!member) throw new ConvexError("That Member is no longer in the Family");
  return { caller: { kind: "member", member }, member };
}

// CLI only: each Member, with how many Workouts came in from the planner and
// the Program they follow, for the command line to match people to Members
// and to check the import against the file.
export const cliMembers = internalQuery({
  args: {},
  returns: v.array(v.object({ memberId: v.id("members"), name: v.string(), role: v.string(), plannerWorkouts: v.number(), follows: v.union(v.null(), v.string()) })),
  handler: async (ctx) => {
    const members = await ctx.db.query("members").collect();
    return await Promise.all(
      members.map(async (m) => ({
        memberId: m._id,
        name: m.name,
        role: m.role,
        plannerWorkouts: await plannerWorkouts(ctx, m._id),
        follows: (await enrollmentOf(ctx, m._id))?.programId ?? null,
      })),
    );
  },
});

// CLI only: the ids the planner gave the Member's Workouts that came in from
// it, so a run that stopped partway can be finished with the same file.
export const cliPlannerIds = internalQuery({
  args: { memberId: v.id("members") },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("workouts")
      .withIndex("by_source", (q) => q.eq("memberId", args.memberId).eq("source.connectorId", PLANNER.id))
      .collect();
    return rows.map((w) => w.source?.externalId ?? "");
  },
});

// CLI only: a batch of the planner's Workouts. `first` marks the first batch
// of a run, refused when the Member has any of the planner's Workouts; a run
// finishing one that stopped sends none marked. As on the page, only a
// Parent's history adds the Exercises the Family lacks: a Child's file names
// whatever its maker wrote, so a Workout that needs one is refused and named.
export const cliWorkouts = internalMutation({
  args: { memberId: v.id("members"), workouts: v.array(v.any()), first: v.boolean() },
  returns: broughtIn,
  handler: async (ctx, args) => {
    const { caller, member } = await cliMember(ctx, args.memberId);
    if (args.first) {
      const one = await ctx.db
        .query("workouts")
        .withIndex("by_source", (q) => q.eq("memberId", member._id).eq("source.connectorId", PLANNER.id))
        .first();
      if (one) throw new ConvexError(`${member.name} has Workouts from the old planner already, so it was brought in before; refusing to run again`);
    }
    return await bringInBatch(ctx, caller, member, args.workouts, member.role === "parent", FROM_CLI);
  },
});

// CLI only: where StrongLifts stood, as the page carries it over.
export const cliProgram = internalMutation({
  args: { memberId: v.id("members"), program: carriedProgram },
  returns: v.object({ leftOut: v.array(v.string()) }),
  handler: async (ctx, args) => {
    const { caller, member } = await cliMember(ctx, args.memberId);
    return await carryOver(ctx, caller, member, args.program);
  },
});

// CLI only: what cliProgram would carry over and leave out, or why it would
// refuse, without starting anything, so the command line refuses before it
// writes a Workout.
export const cliCheckProgram = internalQuery({
  args: { memberId: v.id("members"), program: carriedProgram },
  returns: v.object({ leftOut: v.array(v.string()) }),
  handler: async (ctx, args) => {
    const member = await ctx.db.get("members", args.memberId);
    if (!member) throw new ConvexError("That Member is no longer in the Family");
    const { carried, leftOut } = carriedFrom(args.program);
    await checkCarriedOver(ctx, member, carried);
    return { leftOut };
  },
});

async function carryOver(ctx: MutationCtx, caller: Caller, member: Doc<"members">, given: Infer<typeof carriedProgram>): Promise<{ leftOut: string[] }> {
  const { carried, leftOut } = carriedFrom(given);
  await startCarriedOver(ctx, caller, member, carried);
  return { leftOut };
}

// What carries over of the planner's StrongLifts, and what is left out.
function carriedFrom(given: Infer<typeof carriedProgram>): { carried: CarriedOver; leftOut: string[] } {
  if (given.id !== "stronglifts") throw new ConvexError(`The old planner's Program ${given.id.slice(0, 40)} is not one ForteFamily has`);
  const program = PROGRAMS.stronglifts;
  const keys = Object.keys(program.workouts);
  // The workout skipped to wins over the last one done: the one before it was last.
  let lastKey = given.lastKey;
  if (given.nextKey !== undefined) {
    if (!keys.includes(given.nextKey)) throw new ConvexError(`${program.name} has no workout ${given.nextKey.slice(0, 20)}`);
    lastKey = keys.find((k) => nextWorkoutKey(program, k) === given.nextKey);
  }
  const tracked = new Set<string>(PROGRAM_EQUIPMENT);
  const carried = given.weights.filter((w) => tracked.has(w.equipment));
  const leftOut = given.weights.filter((w) => !tracked.has(w.equipment)).map((w) => `${w.exercise} on the ${w.equipment} at ${w.weightLb} lb`);
  // The planner let a deload go below the empty bar; StrongLifts here starts there.
  const bar = program.units.lb.barbell.bar;
  for (const w of carried) if (w.weightLb < bar) leftOut.push(`${w.exercise} at ${w.weightLb} lb, raised to the ${bar} lb bar`);
  return {
    carried: {
      warmUps: given.warmUps,
      ...(lastKey !== undefined ? { lastKey } : {}),
      weights: carried.map((w) => ({ exercise: w.exercise, weight: Math.max(w.weightLb, bar), failures: w.failures })),
    },
    leftOut,
  };
}
