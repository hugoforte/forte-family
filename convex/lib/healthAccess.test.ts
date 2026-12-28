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
  "agendaByAgents",
  "agendaItems",
  "agendaTakenOff",
  "agentAreas",
  "agentUse",
  "aiWork",
  "calendarReads",
  "calendars",
  "chores",
  "connections",
  "earlierVersions",
  "enrollments",
  "events",
  "exercises",
  "family",
  "foodSettings",
  "mealWishes",
  "mealsListed",
  "meals",
  "meetingItems",
  "meetingLines",
  "meetingParts",
  "meetingReminders",
  "meetingSettings",
  "meetingTasks",
  "meetings",
  "members",
  "noteTexts",
  "notes",
  "pointEntries",
  "projectTemplates",
  "projectTemplateTasks",
  "projectTemplateUses",
  "projects",
  "proposals",
  "purchases",
  "pushSubscriptions",
  "recipeReads",
  "recipeSources",
  "recipeTexts",
  "recipes",
  "refusedWorkouts",
  "reminders",
  "rewards",
  "shoppingItems",
  "taskChores",
  "taskDetails",
  "taskImportKeys",
  "taskImports",
  "taskOrders",
  "taskReminders",
  "taskRepeats",
  "taskSeries",
  "taskTaken",
  "tasks",
  "tasksOfParents",
  "workouts",
];

// What a file does with the database that its text does not show: a call
// whose table is not named in place, or the database handed on. Those could
// reach a Health table without its name.
function hiddenReads(text: string): string[] {
  // A comment has a space on both sides of its slashes, and an address has not.
  const code = text.replace(/(^|\s)\/\/\s.*$/gm, "");
  // Each use is looked at on its own, however close it is behind another.
  const uses = [...code.matchAll(/\bdb\b/g)].map(({ index }) => code.slice(index, index + 100));
  const named = /^db\s*(\.\s*system\s*)?\.\s*(get|query|insert|patch|replace|delete|normalizeId)\(\s*"\w+"\s*[,)]/;
  // A system table is named, or read by an id it was just given.
  return uses.filter((use) => !named.test(use) && !/^db\s*\.\s*system\s*\.\s*(get|normalizeId)\(/.test(use));
}

const namesHealth = (text: string) => HEALTH_TABLES.some((table) => new RegExp(`["'\`]${table}["'\`]`).test(text));

describe("the way to a Health table", () => {
  it("reads the backend's own files", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["health.ts", "mcp.ts", "lib/healthAccess.ts", "lib/access.ts", "connectors/index.ts"]));
  });

  // The schema names one where a Dose says which Medication it is of.
  it("is lib/healthAccess.ts alone: no other file names one, but the schema that declares them", () => {
    expect(Object.keys(sources).filter((path) => namesHealth(sources[path])).sort()).toEqual(["lib/healthAccess.ts", "schema.ts"]);
    expect(sources["schema.ts"]).not.toMatch(/\bdb\b|ctx/);
  });

  it("cannot be hidden: every file names the table it reads, in place", () => {
    const hidden = Object.entries(sources).flatMap(([path, text]) => hiddenReads(text).map((use) => `${path}: ${use}`));
    expect(hidden).toEqual([]);
  });

  it("is asked for by these files only, so that each new one is looked at", () => {
    const importers = Object.keys(sources).filter((path) => /from "(\.\/|\.\.\/)*(lib\/)?(healthAccess|observations|visits|medications|documents|reportValues|shares|doseReminders)"/.test(sources[path]));
    expect(importers.sort()).toEqual([
      "doseReminders.ts",
      "health.ts",
      "healthShares.ts",
      "lib/documents.ts",
      "lib/doseReminders.ts",
      "lib/healthAsks.ts",
      "lib/medications.ts",
      "lib/observations.ts",
      "lib/proposals.ts",
      "lib/reportValues.ts",
      "lib/shares.ts",
      "lib/visits.ts",
      "members.ts",
      "push.ts",
      "seed.ts",
    ]);
  });

  it("knows every table: each holds Health or is known not to", () => {
    expect(Object.keys(schema.tables).sort()).toEqual([...HEALTH_TABLES, ...OTHER_TABLES].sort());
  });

  it("would notice a read in another file", () => {
    expect(namesHealth(`await ctx.db.query("observations").collect()`)).toBe(true);
    for (const hidden of [
      "ctx.db.get(id)",
      "ctx.db.query(table)",
      "const { db } = ctx;",
      "const { db: database } = ctx;",
      "const db = ctx.db;",
      "helper(ctx.db)",
      'ctx.db["query"](name)',
      'ctx.db.query("observ" + "ations")',
      // Close behind a read that names its table, or behind an address.
      'Promise.all([ctx.db.get("chores", a), ctx.db.get(id)])',
      'fetch("https://example.com", { body: await ctx.db.get(id) })',
    ]) {
      expect([hidden, hiddenReads(hidden).length > 0]).toEqual([hidden, true]);
    }
    expect(hiddenReads("// A comment on ctx.db.get(id)\nf(); // and on ctx.db too")).toEqual([]);
    expect(hiddenReads(`await ctx.db\n  .query("chores")\n  .take(1)`)).toEqual([]);
  });
});
