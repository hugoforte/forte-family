// The Tasks Area's public functions, for Members in the app. Which Tasks a caller
// may see is decided in lib/taskAccess.ts, and tasks.test.ts calls every function
// here as every kind of caller, about a Task shown in every way.
//
// Convex logs the whole value when a validator refuses it (ADR-0012), so no
// validator here ever gets a title or a note: a change takes its arguments
// unchecked and lib/taskRules.ts parses them, with refusals that never repeat
// what was sent, and no function declares `returns`. An id is any string, so that
// no id gets another refusal than the rest.
import { v, type Validator } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { applyOrPropose } from "./lib/proposals";
import { hasTasks, listTasks, readTask, tasksThatGo } from "./lib/taskAccess";
import type { MakeChore } from "./lib/taskRules";
import { makeChore as makeChoreOf, tickTask, type AddTask, type ChangeTask } from "./lib/tasks";

// Arguments that the app's code sees as T and Convex does not check. A handler
// takes them as unknown, so the compiler lets it do nothing but parse them.
const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

// Whether to show the way to Tasks.
export const isShown = query({
  args: {},
  handler: async (ctx) => await hasTasks(ctx, await getCaller(ctx)),
});

// The caller's own list ("mine"), or "everyone".
export const list = query({
  args: { whose: v.string(), limit: v.number() },
  handler: async (ctx, args) => await listTasks(ctx, await getCaller(ctx), args),
});

export const task = query({
  args: { taskId: v.string() },
  handler: async (ctx, { taskId }) => await readTask(ctx, await getCaller(ctx), taskId),
});

// What goes with a Member whom a Parent is about to remove.
export const thatGo = query({
  args: { memberId: v.string() },
  handler: async (ctx, { memberId }) => await tasksThatGo(ctx, await getCaller(ctx), memberId),
});

export const add = mutation({
  args: unchecked<AddTask>(),
  handler: async (ctx, args: unknown) => await applyOrPropose(ctx, await getCaller(ctx), "task.add", args),
});

export const change = mutation({
  args: unchecked<ChangeTask>(),
  handler: async (ctx, args: unknown) => await applyOrPropose(ctx, await getCaller(ctx), "task.change", args),
});

// Finishes a Task or opens it again, or one of its subtasks. With the next one of
// a Task that repeats: after the tick, and after it is taken back when that one
// is still there. With dueDay it is refused once such a Task is due on another day.
// The answer has doneAt when this call finished the Task, and with it a take-back is
// refused once somebody else finished it again.
export const tick = mutation({
  args: { taskId: v.string(), subtaskId: v.optional(v.string()), done: v.boolean(), dueDay: v.optional(v.number()), doneAt: v.optional(v.number()) },
  handler: async (ctx, args) => await tickTask(ctx, await getCaller(ctx), args),
});

// Moves a Task that repeats on to its next day, and counts nothing as done.
export const skip = mutation({
  args: { taskId: v.string(), version: v.number() },
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "task.skip", args),
});

// Adds a Chore for the Child who has the Task, and finishes the Task. For a Parent.
export const makeChore = mutation({
  args: unchecked<MakeChore>(),
  handler: async (ctx, args: unknown) => {
    await makeChoreOf(ctx, await getCaller(ctx), args);
    return null;
  },
});

// Of one that repeats, it and all to come.
export const remove = mutation({
  args: { taskId: v.string(), version: v.number(), andAllToCome: v.optional(v.boolean()) },
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "task.delete", args),
});
