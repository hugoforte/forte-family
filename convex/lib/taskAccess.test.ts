// Which files reach the tables of Tasks. healthAccess.test.ts keeps every file
// from reading a table that it does not name in place, so a name in a call to the
// database is enough to look for here ("tasks" is the name of the Area too).
import { describe, expect, it } from "vitest";
import schema from "../schema";
import { TASK_TABLES } from "./taskAccess";

// Every backend file but the tests and Convex's generated code, by its path
// from convex/.
const sources = Object.fromEntries(
  Object.entries(import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts", "!../_generated/**"], { query: "?raw", import: "default", eager: true })).map(
    ([path, text]) => [path.replace("../", "").replace("./", "lib/"), text],
  ),
);
const reaches = (text: string) => TASK_TABLES.some((table) => new RegExp(`\\bdb\\s*\\.\\s*\\w+\\(\\s*"${table}"`).test(text));

describe("the way to a table of Tasks", () => {
  it("is lib/taskAccess.ts to read and lib/tasks.ts to write: no other file reaches one", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["tasks.ts", "mcp.ts", "worker.ts", "seed.ts", "lib/taskRules.ts"]));
    expect(Object.keys(sources).filter((path) => reaches(sources[path])).sort()).toEqual(["lib/taskAccess.ts", "lib/tasks.ts"]);
  });

  it("changes nothing where it reads", () => {
    expect(sources["lib/taskAccess.ts"]).not.toMatch(/\.\s*(insert|patch|replace|delete)\(/);
  });

  // What an Agent, the Worker or the Activity would import to get at a Task. A
  // new file here is looked at.
  it("is asked for by these files only", () => {
    const importers = (name: string) => Object.keys(sources).filter((path) => new RegExp(`from "(\\./|\\.\\./)*(lib/)?${name}"`).test(sources[path]));
    expect(importers("taskAccess").sort()).toEqual(["lib/tasks.ts", "tasks.ts"]);
    expect(importers("tasks").sort()).toEqual(["lib/proposals.ts", "members.ts", "seed.ts", "tasks.ts"]);
    expect(Object.keys(sources).filter((path) => /\b(api|internal)\s*\.\s*tasks\b/.test(sources[path]))).toEqual([]);
  });

  it("writes nothing into a log, and no title or note into a refusal", () => {
    for (const path of ["tasks.ts", "lib/tasks.ts", "lib/taskAccess.ts", "lib/taskRules.ts"]) {
      expect([path, /\bconsole\b/.test(sources[path])]).toEqual([path, false]);
      // Each is a text of its own, with nothing in it but a limit or a Member's name.
      for (const [, said] of sources[path].matchAll(/new (?:Convex)?Error\((.*)\)/g)) {
        expect([path, said.replace(/\$\{(MAX_\w+|(member|owner)\.name)\}/g, "")]).toEqual([path, expect.stringMatching(/^("[^"]*"|`[^`$]*`|NO_SUCH_TASK)\)?/)]);
      }
    }
  });

  it("knows every table of Tasks", () => {
    expect(Object.keys(schema.tables).filter((table) => /task|project/i.test(table)).sort()).toEqual([...TASK_TABLES].sort());
  });
});
