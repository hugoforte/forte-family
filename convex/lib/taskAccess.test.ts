// Which files reach the tables of Tasks. healthAccess.test.ts keeps every file
// from reading a table that it does not name in place, so a name in a call to the
// database is enough to look for here ("tasks" is the name of the Area too).
import { describe, expect, it } from "vitest";
import schema from "../schema";
import { TASK_TABLES } from "./taskAccess";

// Every backend file but the tests, what they share and Convex's generated code,
// by its path from convex/.
const sources = Object.fromEntries(
  Object.entries(import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts", "!../test.*.ts", "!../_generated/**"], { query: "?raw", import: "default", eager: true })).map(
    ([path, text]) => [path.replace("../", "").replace("./", "lib/"), text],
  ),
);
const reaches = (text: string) => TASK_TABLES.some((table) => new RegExp(`\\bdb\\s*\\.\\s*\\w+\\(\\s*"${table}"`).test(text));

describe("the way to a table of Tasks", () => {
  it("is lib/taskAccess.ts to read, and lib/tasks.ts, lib/projects.ts and lib/projectTemplates.ts to write: no other file reaches one", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["tasks.ts", "projects.ts", "mcp.ts", "worker.ts", "seed.ts", "lib/taskRules.ts"]));
    expect(Object.keys(sources).filter((path) => reaches(sources[path])).sort()).toEqual(["lib/meetingTasks.ts", "lib/projectTemplates.ts", "lib/projects.ts", "lib/taskAccess.ts", "lib/taskChores.ts", "lib/taskImports.ts", "lib/taskOrders.ts", "lib/taskReminders.ts", "lib/taskSeries.ts", "lib/tasks.ts"]);
    // A template is a copy, and its file reaches nothing but templates.
    expect([...sources["lib/projectTemplates.ts"].matchAll(/\bdb\s*\.\s*\w+\(\s*"(\w+)"/g)].map(([, table]) => table).filter((table) => !table.startsWith("projectTemplate"))).toEqual([]);
  });

  it("is not a file that keeps something beside them: what each Member settled and brought in, the order in a section, what was one that repeated, and what became a Chore. Each has its own tables alone, and alone has them", () => {
    const tables = (path: string) => new Set([...sources[path].matchAll(/\bdb\s*\.\s*\w+\(\s*"(\w+)"/g)].map(([, table]) => table));
    for (const own of [["taskReminders", "taskTaken"], ["taskImports", "taskImportKeys"], ["taskOrders"], ["taskSeries"], ["taskChores"]]) {
      expect([...tables(`lib/${own[0]}.ts`)].sort()).toEqual([...own].sort());
      for (const table of own) expect(Object.keys(sources).filter((path) => tables(path).has(table))).toEqual([`lib/${own[0]}.ts`]);
    }
    // What came of a Meeting: with whether a Proposal still waits, and never a Task itself.
    expect([...tables("lib/meetingTasks.ts")].sort()).toEqual(["meetingTasks", "proposals", "tasksOfParents"]);
    for (const table of ["meetingTasks", "tasksOfParents"]) expect(Object.keys(sources).filter((path) => tables(path).has(table))).toEqual(["lib/meetingTasks.ts"]);
  });

  it("changes nothing where it reads", () => {
    expect(sources["lib/taskAccess.ts"]).not.toMatch(/\.\s*(insert|patch|replace|delete)\(/);
  });

  // What an Agent, the Worker or the Activity would import to get at a Task. A
  // new file here is looked at.
  it("is asked for by these files only", () => {
    const importers = (name: string) => Object.keys(sources).filter((path) => new RegExp(`from "(\\./|\\.\\./)*(lib/)?${name}"`).test(sources[path]));
    // A Meeting asks for what all see who see the Meeting, and adds by the rules of Tasks.
    expect(importers("meetingTasks").sort()).toEqual(["lib/familyMeeting.ts", "lib/tasks.ts"]);
    expect(sources["lib/meetingTasks.ts"].match(/import \{([^}]*)\} from "\.\/taskAccess"/)?.[1].trim()).toBe("isTaskThere, taskForEveryone, taskForParents, type TaskForEveryone");
    expect(sources["lib/familyMeeting.ts"].match(/import \{([^}]*)\} from "\.\/taskAccess"/)?.[1].trim()).toBe("mayAddTasks, NO_SUCH_TASK, type AtTable, type TaskForEveryone");
    // Of a Member who leaves, the Notes go or stay by the rule of the Tasks.
    expect(sources["lib/notes.ts"].match(/import \{([^}]*)\} from "\.\/taskAccess"/)?.[1].trim()).toBe("goesWithItsOwner");
    expect(importers("taskAccess").sort()).toEqual(["lib/familyMeeting.ts", "lib/meetingParts.ts", "lib/meetingTasks.ts", "lib/notes.ts", "lib/projectTemplates.ts", "lib/projects.ts", "lib/taskImports.ts", "lib/taskReminders.ts", "lib/tasks.ts", "projectTemplates.ts", "projects.ts", "tasks.ts"]);
    expect(importers("projectTemplates").sort()).toEqual(["lib/proposals.ts", "members.ts", "projectTemplates.ts"]);
    expect(importers("taskReminders").sort()).toEqual(["lib/projects.ts", "lib/tasks.ts", "members.ts", "push.ts", "taskReminders.ts"]);
    expect(importers("taskImports").sort()).toEqual(["lib/tasks.ts", "members.ts", "taskImports.ts"]);
    expect(importers("taskOrders").sort()).toEqual(["lib/projects.ts", "lib/taskAccess.ts", "lib/tasks.ts"]);
    expect(importers("taskSeries").sort()).toEqual(["lib/projects.ts", "lib/taskAccess.ts", "lib/tasks.ts"]);
    expect(importers("taskChores").sort()).toEqual(["chores.ts", "lib/taskAccess.ts", "lib/tasks.ts"]);
    // Chores know nothing of Tasks: these two make one, and ask what became of it.
    expect(importers("chores").filter((path) => /task/.test(path)).sort()).toEqual(["lib/taskChores.ts", "lib/tasks.ts"]);
    // They only say which Chore came after which, and hear nothing back.
    expect((sources["lib/chores.ts"] + sources["chores.ts"]).match(/import .* from "[^"]*task.*/gi)).toEqual(['import { noteNext } from "./lib/taskChores";']);
    expect(sources["lib/taskChores.ts"]).toMatch(/export async function noteNext\(.*\): Promise<void> \{/);
    expect(importers("tasks").sort()).toEqual(["lib/familyMeeting.ts", "lib/projectTemplates.ts", "lib/projects.ts", "lib/proposals.ts", "lib/taskImports.ts", "members.ts", "projects.ts", "seed.ts", "tasks.ts"]);
    expect(importers("projects").sort()).toEqual(["lib/projectTemplates.ts", "lib/proposals.ts", "members.ts", "projects.ts", "seed.ts"]);
    // What is left of a Project is deleted by a function that they call by name.
    expect(Object.keys(sources).filter((path) => /\b(api|internal)\s*\.\s*(tasks|projects)\b/.test(sources[path]))).toEqual(["lib/projects.ts", "lib/tasks.ts"]);
    // What a notice says is asked for by the one that sends it, and by no other.
    expect(Object.keys(sources).filter((path) => /\binternal\s*\.\s*taskReminders\b/.test(sources[path])).sort()).toEqual(["crons.ts", "lib/taskReminders.ts", "pushNode.ts"]);
  });

  it("writes nothing into a log, and no title, name or note into a refusal", () => {
    const own = Object.keys(sources).filter((path) => /^(lib\/)?(task|project)\w*\.ts$/.test(path));
    expect(own).toHaveLength(17);
    for (const path of own) {
      expect([path, /\bconsole\b/.test(sources[path])]).toEqual([path, false]);
      // Each is a text of its own, or the name of one in this file or of the one
      // for a Task that is not there, with nothing in it but a limit or a Member's
      // name.
      const texts = ["NO_SUCH_TASK", ...[...sources[path].matchAll(/^(?:export )?const ([A-Z_]+) = "[^"$]*";$/gm)].map(([, name]) => name)];
      for (const [, said] of sources[path].matchAll(/new (?:Convex)?Error\((.*)\)/g)) {
        const isNamed = texts.some((name) => said.startsWith(`${name})`) || said === name);
        if (!isNamed) expect([path, said.replace(/\$\{(MAX_\w+|(member|owner)\.name)\}/g, "")]).toEqual([path, expect.stringMatching(/^("[^"]*"|`[^`$]*`)\)?/)]);
      }
    }
  });

  it("knows every table of Tasks", () => {
    expect(Object.keys(schema.tables).filter((table) => /task|project/i.test(table)).sort()).toEqual([...TASK_TABLES].sort());
  });
});
