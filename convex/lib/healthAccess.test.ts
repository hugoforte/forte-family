import { describe, expect, it } from "vitest";
import schema from "../schema";
import { HEALTH_TABLES } from "./healthAccess";

// Every backend file but the tests and Convex's generated code, by its path
// from convex/.
const sources = Object.fromEntries(
  Object.entries(import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts", "!../_generated/**"], { query: "?raw", import: "default", eager: true })).map(
    ([path, text]) => [path.replace("../", "").replace("./", "lib/"), text],
  ),
);

// The tables that hold no Health. A new table goes here or in HEALTH_TABLES.
const OTHER_TABLES = [
  "access",
  "activity",
  "aiWork",
  "chores",
  "connections",
  "earlierVersions",
  "enrollments",
  "exercises",
  "family",
  "members",
  "pointEntries",
  "proposals",
  "purchases",
  "pushSubscriptions",
  "refusedWorkouts",
  "reminders",
  "rewards",
  "workouts",
];

// What a file does with the database that its text does not show: a call
// whose table is not named in place, or the database handed on. Those could
// reach a Health table without its name.
function hiddenReads(text: string): string[] {
  const uses = text.replace(/\/\/.*$/gm, "").match(/\bdb\b(?!\s*:)[^;]{0,60}/g) ?? [];
  const named = /^db\s*(\.\s*system\s*)?\.\s*(get|query|insert|patch|replace|delete|normalizeId)\(\s*"\w+"/;
  // A system table is named, or read by an id it was just given.
  return uses.filter((use) => !named.test(use) && !/^db\s*\.\s*system\s*\.\s*(get|normalizeId)\(/.test(use));
}

const namesHealth = (text: string) => HEALTH_TABLES.some((table) => new RegExp(`["'\`]${table}["'\`]`).test(text));

describe("the way to a Health table", () => {
  it("reads the backend's own files", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["health.ts", "mcp.ts", "lib/healthAccess.ts", "lib/access.ts", "connectors/index.ts"]));
  });

  it("is lib/healthAccess.ts alone: no other file names one", () => {
    expect(Object.keys(sources).filter((path) => namesHealth(sources[path]))).toEqual(["lib/healthAccess.ts"]);
  });

  it("cannot be hidden: every file names the table it reads, in place", () => {
    const hidden = Object.entries(sources).flatMap(([path, text]) => hiddenReads(text).map((use) => `${path}: ${use}`));
    expect(hidden).toEqual([]);
  });

  it("is asked for by these files only, so that each new one is looked at", () => {
    const importers = Object.keys(sources).filter((path) => /from "(\.\/|\.\.\/)*(lib\/)?(healthAccess|observations)"/.test(sources[path]));
    expect(importers.sort()).toEqual(["health.ts", "lib/observations.ts", "lib/proposals.ts", "seed.ts"]);
  });

  it("knows every table: each holds Health or is known not to", () => {
    expect(Object.keys(schema.tables).sort()).toEqual([...HEALTH_TABLES, ...OTHER_TABLES].sort());
  });

  it("would notice a read in another file", () => {
    expect(namesHealth(`await ctx.db.query("observations").collect()`)).toBe(true);
    for (const hidden of ["ctx.db.get(id)", "ctx.db.query(table)", "const { db } = ctx;", "const db = ctx.db;", "helper(ctx.db)", 'ctx.db["query"](name)']) {
      expect([hidden, hiddenReads(hidden).length > 0]).toEqual([hidden, true]);
    }
    expect(hiddenReads(`await ctx.db\n  .query("chores")\n  .take(1)`)).toEqual([]);
  });
});
