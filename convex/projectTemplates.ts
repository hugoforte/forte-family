// The Project Templates' public functions, for Members in the app. As in projects.ts:
// which ones a caller may see is decided in lib/taskAccess.ts, projectTemplates.test.ts
// calls every function here as every kind of caller, and no validator gets a name or a
// title to check, because Convex logs what it refuses.
import { v, type Validator } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { changeTemplate, deleteTemplate, saveAsTemplate, startProject, sweepTemplate } from "./lib/projectTemplates";
import { listTemplates, readKept, readTemplate } from "./lib/taskAccess";
import type { ChangeTemplate, SaveTemplate, StartProject } from "./lib/taskRules";

const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

// All that the caller may see, by name, without their Tasks.
export const list = query({
  args: {},
  handler: async (ctx) => await listTemplates(ctx, await getCaller(ctx)),
});

export const template = query({
  args: { templateId: v.string() },
  handler: async (ctx, { templateId }) => await readTemplate(ctx, await getCaller(ctx), templateId),
});

// Which Tasks of a Project would go into a template, with the done ones or without.
export const kept = query({
  args: { projectId: v.string(), withDone: v.boolean(), timeZone: v.string() },
  handler: async (ctx, args) => await readKept(ctx, await getCaller(ctx), args),
});

// Keeps those as a template of the caller's.
export const save = mutation({
  args: unchecked<SaveTemplate>(),
  handler: async (ctx, args: unknown) => await saveAsTemplate(ctx, await getCaller(ctx), args),
});

// Adds a Project of the caller's with all that a template holds.
export const start = mutation({
  args: unchecked<StartProject>(),
  handler: async (ctx, args: unknown) => await startProject(ctx, await getCaller(ctx), args),
});

export const change = mutation({
  args: unchecked<ChangeTemplate>(),
  handler: async (ctx, args: unknown) => await changeTemplate(ctx, await getCaller(ctx), args),
});

export const remove = mutation({
  args: { templateId: v.string(), version: v.number() },
  handler: async (ctx, args) => await deleteTemplate(ctx, await getCaller(ctx), args),
});

// Deletes what is left of a template that is gone.
export const sweep = internalMutation({
  args: { templateId: v.id("projectTemplates") },
  handler: async (ctx, { templateId }) => await sweepTemplate(ctx, templateId),
});
