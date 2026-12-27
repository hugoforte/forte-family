// The Projects' public functions, for Members in the app. As in tasks.ts: which
// Projects a caller may see is decided in lib/taskAccess.ts, projects.test.ts
// calls every function here as every kind of caller, and no validator gets a name
// to check, because Convex logs what it refuses.
import { v, type Validator } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { applyOrPropose } from "./lib/proposals";
import { sortSectionByDay, sweepProject, type AddProject, type ChangeProject } from "./lib/projects";
import { listFinished, listProjects, readProject } from "./lib/taskAccess";
import type { MoveTask } from "./lib/taskRules";
import { moveTaskIn } from "./lib/tasks";

const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

// The open ones, by name.
export const list = query({
  args: {},
  handler: async (ctx) => await listProjects(ctx, await getCaller(ctx)),
});

// The finished ones, the newest first.
export const finished = query({
  args: { limit: v.number() },
  handler: async (ctx, { limit }) => await listFinished(ctx, await getCaller(ctx), limit),
});

// One with its open Tasks, and as many of the done ones as asked for.
export const project = query({
  args: { projectId: v.string(), doneLimit: v.number() },
  handler: async (ctx, { projectId, doneLimit }) => await readProject(ctx, await getCaller(ctx), projectId, doneLimit),
});

export const add = mutation({
  args: unchecked<AddProject>(),
  handler: async (ctx, args: unknown) => await applyOrPropose(ctx, await getCaller(ctx), "project.add", args),
});

export const change = mutation({
  args: unchecked<ChangeProject>(),
  handler: async (ctx, args: unknown) => await applyOrPropose(ctx, await getCaller(ctx), "project.change", args),
});

// Finishes a Project or opens it again.
export const finish = mutation({
  args: { projectId: v.string(), finished: v.boolean() },
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "project.finish", args),
});

// With the Tasks that the caller was told go with it: how many, and which ones.
export const remove = mutation({
  args: { projectId: v.string(), version: v.number(), tasks: v.number(), which: v.optional(v.string()) },
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "project.delete", args),
});

// Moves a Task on the board: to another section, to a place beside another one, or
// both.
export const moveTask = mutation({
  args: unchecked<MoveTask>(),
  handler: async (ctx, args: unknown) => await moveTaskIn(ctx, await getCaller(ctx), args),
});

// Puts a section, or the Tasks in none, back in order of due day.
export const sortByDay = mutation({
  args: { projectId: v.string(), sectionId: v.optional(v.string()) },
  handler: async (ctx, args) => await sortSectionByDay(ctx, await getCaller(ctx), args),
});

// Deletes what is left of a Project that is gone.
export const sweep = internalMutation({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => await sweepProject(ctx, projectId),
});
