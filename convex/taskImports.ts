// The lists of Tasks that a Parent brings in (lib/taskImports.ts), for Members in
// the app. As in tasks.ts, no validator gets a title to check, because Convex logs
// what it refuses.
import { v, type Validator } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import { bringIn as bringLinesIn, listImports, takeBack as takeListBack, whatGoes as whatGoesNow, whereItGoes } from "./lib/taskImports";
import type { Lines } from "./lib/taskRules";

const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

export const place = query({
  args: { projectId: v.optional(v.string()) },
  handler: async (ctx, { projectId }) => await whereItGoes(ctx, await getCaller(ctx), projectId),
});

export const bringIn = mutation({
  args: unchecked<Lines>(),
  handler: async (ctx, args: unknown) => await bringLinesIn(ctx, await getCaller(ctx), args),
});

export const list = query({
  args: {},
  handler: async (ctx) => await listImports(ctx, await getCaller(ctx)),
});

export const whatGoes = query({
  args: { importId: v.string() },
  handler: async (ctx, { importId }) => await whatGoesNow(ctx, await getCaller(ctx), importId),
});

export const takeBack = mutation({
  args: { importId: v.string(), which: v.string(), stays: v.number() },
  handler: async (ctx, args) => await takeListBack(ctx, await getCaller(ctx), args),
});
