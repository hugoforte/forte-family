import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireParent } from "./lib/access";
import { recordChangeIn } from "./lib/activity";
import { describeChore, editedChoreFields } from "./lib/chores";
import { dropEarlierVersions } from "./lib/earlierVersions";
import { syncReminder } from "./lib/notify";
import { programWorkoutMoved } from "./lib/programs";
import { describeWorkout, editedWorkoutFields } from "./lib/workouts";
import { accessSubjectKindValidator, activityActionValidator, proposerKindValidator } from "./schema";
import { accessLevelValidator, areaValidator } from "./lib/accessRules";

const RECENT = 100;
// Older Agent edits a Parent can still put back, listed at most.
const KEPT_SHOWN = 50;

// The newest changes first, with the acting Member's name. Parents only.
// canPutBack marks an Agent's edit whose record is still as the edit left
// it; the newest of those older than the rest follow them.
export const recent = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("activity"),
      at: v.number(),
      action: activityActionValidator,
      actorName: v.optional(v.string()),
      subjectName: v.optional(v.string()),
      accessSubject: v.optional(accessSubjectKindValidator),
      area: v.optional(areaValidator),
      level: v.optional(accessLevelValidator),
      proposer: v.optional(proposerKindValidator),
      summary: v.optional(v.string()),
      canPutBack: v.optional(v.boolean()),
    }),
  ),
  handler: async (ctx) => {
    await requireParent(ctx);
    const newest = await ctx.db.query("activity").order("desc").take(RECENT);
    // An Agent's edit still to put back stays listed past the newest, after them.
    const shown = new Set(newest.map((e) => e._id));
    const older = [];
    // Each entry links at most one kept version, so past those already shown
    // there are always KEPT_SHOWN more to take, when there are that many.
    for (const kept of await ctx.db.query("earlierVersions").order("desc").take(RECENT + KEPT_SHOWN)) {
      if (older.length === KEPT_SHOWN) break;
      const entry = shown.has(kept.activityId) ? null : await ctx.db.get("activity", kept.activityId);
      if (entry) older.push(entry);
    }
    const entries = [...newest, ...older.sort((a, b) => b._creationTime - a._creationTime)];
    return await Promise.all(
      entries.map(async (e) => ({
        _id: e._id,
        at: e._creationTime,
        action: e.action,
        actorName: e.actorName ?? (e.actorId ? (await ctx.db.get("members", e.actorId))?.name : undefined),
        subjectName: e.subjectName,
        accessSubject: e.accessSubject,
        area: e.area,
        level: e.level,
        proposer: e.proposer,
        summary: e.summary,
        ...(e.earlierVersionId ? { canPutBack: true } : {}),
      })),
    );
  },
});

const GONE = "That change can no longer be put back";

// A Parent undoes an Agent's edit: the record goes back to what the edit
// replaced, as long as nothing changed it since. Recorded as the Parent's.
export const putBack = mutation({
  args: { activityId: v.id("activity") },
  returns: v.null(),
  handler: async (ctx, { activityId }) => {
    const parent = await requireParent(ctx);
    const entry = await ctx.db.get("activity", activityId);
    const earlier = entry?.earlierVersionId ? await ctx.db.get("earlierVersions", entry.earlierVersionId) : null;
    if (!earlier) throw new ConvexError(GONE);
    const asParent = { kind: "member" as const, member: parent };
    const fields: unknown = JSON.parse(earlier.fields);
    if (earlier.kind === "workout") {
      const id = ctx.db.normalizeId("workouts", earlier.recordId);
      const workout = id ? await ctx.db.get("workouts", id) : null;
      if (!workout || workout.version !== earlier.version) throw new ConvexError(GONE);
      // Every field the edit could change, so one the earlier version lacked is cleared.
      const e = fields as ReturnType<typeof editedWorkoutFields>;
      const back = { at: e.at, durationMin: e.durationMin, title: e.title, notes: e.notes, exercises: e.exercises, timeZone: e.timeZone, program: e.program };
      await dropEarlierVersions(ctx, "workout", workout._id);
      await ctx.db.patch("workouts", workout._id, { ...back, version: workout.version + 1 });
      await programWorkoutMoved(ctx, workout.memberId, [workout.program?.id, back.program?.id]);
      const member = await ctx.db.get("members", workout.memberId);
      await recordChangeIn(ctx, "training", "workout.putBack", asParent, workout.memberId, describeWorkout(back, member?.name));
    } else {
      const id = ctx.db.normalizeId("chores", earlier.recordId);
      const chore = id ? await ctx.db.get("chores", id) : null;
      if (!chore || chore.version !== earlier.version || chore.status === "confirmed") throw new ConvexError(GONE);
      const e = fields as ReturnType<typeof editedChoreFields>;
      const back = { title: e.title, points: e.points, dueAt: e.dueAt, dueMinutes: e.dueMinutes, repeats: e.repeats, timeZone: e.timeZone };
      await dropEarlierVersions(ctx, "chore", chore._id);
      await ctx.db.patch("chores", chore._id, { ...back, version: chore.version + 1 });
      await syncReminder(ctx, chore._id);
      const assignee = chore.assigneeId ? await ctx.db.get("members", chore.assigneeId) : null;
      await recordChangeIn(ctx, "choresAndRewards", "chore.putBack", asParent, chore.assigneeId, describeChore(back, assignee?.name));
    }
    return null;
  },
});

