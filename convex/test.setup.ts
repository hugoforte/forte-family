/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { callTool, TOOLS } from "./mcpDoor";
import schema from "./schema";

export const modules = import.meta.glob(["./**/*.ts", "./**/*.js", "!./**/*.test.ts", "!./**/*.d.ts"]);

export function newTest() {
  return convexTest(schema, modules);
}

// What a tool of the MCP server answers the Agent of whoever has this sign-in. `ctx` is
// what the endpoint has.
export const endpointOf = (t: Pick<ReturnType<typeof newTest>, "query" | "mutation">) => ({ runQuery: t.query, runMutation: t.mutation }) as unknown as ActionCtx;
export async function useTool(ctx: ActionCtx, workosUserId: string, name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const tool = TOOLS.find((one) => one.name === name)!;
  return await callTool(ctx, workosUserId, await ctx.runQuery(internal.mcpDoor.look, { workosUserId, area: tool.area }), tool, args);
}

// A Family with one Parent and one Child, both signed in, as the tests' start.
export async function familyWithParentAndChild(t: ReturnType<typeof newTest>) {
  const ids = await t.run(async (ctx) => {
    await ctx.db.insert("family", { name: "Test Family" });
    const parentId = await ctx.db.insert("members", {
      name: "Pat",
      email: "pat@example.org",
      role: "parent",
      workosUserId: "user_parent",
    });
    const childId = await ctx.db.insert("members", {
      name: "Sam",
      email: "sam@example.org",
      role: "child",
      workosUserId: "user_child",
    });
    return { parentId, childId };
  });
  return {
    ...ids,
    asParent: t.withIdentity({ subject: "user_parent" }),
    asChild: t.withIdentity({ subject: "user_child" }),
    asStranger: t.withIdentity({ subject: "user_stranger" }),
  };
}
