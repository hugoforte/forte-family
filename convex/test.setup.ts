/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import schema from "./schema";

export const modules = import.meta.glob(["./**/*.ts", "./**/*.js", "!./**/*.test.ts", "!./**/*.d.ts"]);

export function newTest() {
  return convexTest(schema, modules);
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
