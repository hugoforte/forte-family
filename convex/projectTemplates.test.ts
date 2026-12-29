// Every public function of Project Templates, called by every kind of caller about a
// template shown in every way there is; what a template keeps of a Project, and what a
// Project gets of a template. A new function is added to FUNCTIONS, or the first test
// here fails. All Members, Projects and Tasks are made up.
import { convexTest } from "convex-test";
import type { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS } from "./lib/accessRules";
import { changeTemplate, deleteTemplate, saveAsTemplate, startProject, sweepTemplate } from "./lib/projectTemplates";
import { listTemplates, NO_SUCH_PROJECT, NO_SUCH_TEMPLATE, readKept, readTemplate } from "./lib/taskAccess";
import {
  MAX_IN_PROJECT,
  MAX_IN_TEMPLATE,
  MAX_NAME,
  MAX_OPEN_IN_PROJECT,
  MAX_OPEN_PROJECTS,
  MAX_OPEN_TASKS,
  MAX_SECTIONS,
  MAX_SUBTASKS,
  MAX_TASK_NOTES,
  MAX_TASK_TITLE,
  MAX_TEMPLATES,
  type ChangeTemplate,
  type SaveTemplate,
  type StartProject,
  type TaskShownTo,
} from "./lib/taskRules";
import { TASKS_AT_ONCE } from "./lib/tasks";
import schema from "./schema";
import { modules } from "./test.setup";
import {
  add,
  all,
  approve,
  change as changeTask,
  everybody,
  everything,
  familyIn,
  lines,
  newest,
  NOBODY,
  NOW,
  PEOPLE,
  put,
  putProject,
  refusal,
  setAccess,
  TODAY,
  toldOf,
  waiting,
  type As,
  type Family,
  type Person,
  type T,
} from "./test.tasks";

const SEEN_BY = {
  patsForEveryone: ["pat", "alex", "sam", "robin"],
  patsForParents: ["pat", "alex"],
  patsOwn: ["pat"],
  patsUnknown: ["pat"],
  samsForEveryone: ["pat", "alex", "sam", "robin"],
  samsForParents: ["pat", "alex", "sam"],
  samsOwn: ["pat", "alex", "sam"],
  samsUnknown: ["sam"],
} satisfies Record<string, Person[]>;
type Key = keyof typeof SEEN_BY;
const KEYS = Object.keys(SEEN_BY) as Key[];
const maySee = (person: Person, key: string) => (SEEN_BY[key as Key] as Person[]).includes(person);
const isParent = (person: Person) => person === "pat" || person === "alex";
const isTheirs = (person: Person, key: string) => key.startsWith(person);

const SHOWN: Record<Key, [owner: "pat" | "sam", shownTo: string]> = {
  patsForEveryone: ["pat", "everyone"],
  patsForParents: ["pat", "parents"],
  patsOwn: ["pat", "owner"],
  patsUnknown: ["pat", "neighbors"],
  samsForEveryone: ["sam", "everyone"],
  samsForParents: ["sam", "parents"],
  samsOwn: ["sam", "owner"],
  samsUnknown: ["sam", "neighbors"],
};

type TemplateRow = Omit<Doc<"projectTemplates">, "_id" | "_creationTime">;
// Puts a template there as it would be in the database, with a Task in its section.
const putTemplate = async ({ t }: Pick<Family, "t">, key: string, fields: Partial<TemplateRow> & Pick<TemplateRow, "ownerId" | "shownTo">) =>
  await t.run(async (ctx) => {
    const templateId = await ctx.db.insert("projectTemplates", { name: `Name-of-${key}`, sections: [{ id: "buy", name: `Buy-of-${key}` }], taskCount: 1, version: 1, ...fields });
    await ctx.db.insert("projectTemplateTasks", { templateId, sectionId: "buy", place: 0, title: `Title-of-${key}`, notes: `Notes-of-${key}`, subtasks: [`Subtask-of-${key}`] });
    return templateId;
  });

async function family() {
  const f = await everybody();
  const made = {} as Record<Key, Id<"projectTemplates">>;
  for (const key of KEYS) made[key] = await putTemplate(f, key, { ownerId: f.ids[SHOWN[key][0]], shownTo: SHOWN[key][1] });
  return { ...f, made };
}

let keys = 0;
const newKey = () => `key-${++keys}`;
const START = { name: "New-name", color: "blue", shownTo: "owner" } as const;
const CHANGE = { version: 1, name: "New-name", tasks: [], sections: [] };

type TemplateFunction = {
  // As the app calls it, and what it does for any caller, an Agent too.
  call: (as: As, templateId: string) => Promise<unknown>;
  core: (ctx: MutationCtx, caller: Caller, templateId: string) => Promise<unknown>;
  // One that opens one template refuses the rest, one that lists leaves them out, and
  // one is about a Project.
  opens: "one" | "all" | "none";
  changes?: true;
  // What it says to a Member who sees the template: null for a change that is made.
  says?: (person: Person, key: Key, level: "act" | "suggest") => unknown;
};
const onlyTheirs = (person: Person, key: Key, level: "act" | "suggest") => (level === "act" && (isParent(person) || isTheirs(person, key)) ? null : "Only a Parent, or whoever saved this template, does this");

const FUNCTIONS: Record<string, TemplateFunction> = {
  "projectTemplates:list": { call: (as) => as.query(api.projectTemplates.list, {}), core: (ctx, caller) => listTemplates(ctx, caller), opens: "all" },
  "projectTemplates:template": {
    call: (as, templateId) => as.query(api.projectTemplates.template, { templateId }),
    core: (ctx, caller, templateId) => readTemplate(ctx, caller, templateId),
    opens: "one",
  },
  "projectTemplates:kept": {
    call: (as, projectId) => as.query(api.projectTemplates.kept, { projectId, withDone: true, timeZone: "UTC" }),
    core: (ctx, caller, projectId) => readKept(ctx, caller, { projectId, withDone: true, timeZone: "UTC" }),
    opens: "none",
  },
  "projectTemplates:save": {
    call: (as, projectId) => as.mutation(api.projectTemplates.save, { projectId, key: newKey(), name: "New-name", shownTo: "owner", withDone: false, timeZone: "UTC" }),
    core: (ctx, caller, projectId) => saveAsTemplate(ctx, caller, { projectId, key: newKey(), name: "New-name", shownTo: "owner", timeZone: "UTC" }),
    opens: "none",
    changes: true,
  },
  "projectTemplates:start": {
    call: (as, templateId) => as.mutation(api.projectTemplates.start, { ...START, templateId, version: 1, key: newKey() }),
    core: (ctx, caller, templateId) => startProject(ctx, caller, { ...START, templateId, version: 1, key: newKey() }),
    opens: "one",
    changes: true,
    // Of one that Sam alone sees, not even they can have a Project that the Parents see.
    says: (_, key, level) => (key === "samsUnknown" ? "A Project starts with nobody who does not see its template; look at it again" : { status: level === "act" ? "applied" : "proposed" }),
  },
  "projectTemplates:change": {
    call: (as, templateId) => as.mutation(api.projectTemplates.change, { ...CHANGE, templateId }),
    core: (ctx, caller, templateId) => changeTemplate(ctx, caller, { ...CHANGE, templateId }),
    opens: "one",
    changes: true,
    says: onlyTheirs,
  },
  "projectTemplates:remove": {
    call: (as, templateId) => as.mutation(api.projectTemplates.remove, { templateId, version: 1 }),
    core: (ctx, caller, templateId) => deleteTemplate(ctx, caller, { templateId, version: 1 }),
    opens: "one",
    changes: true,
    says: onlyTheirs,
  },
};

const files = import.meta.glob<Record<string, unknown>>("./projectTemplates.ts", { eager: true });
type Registered = { isPublic?: boolean; isInternal?: boolean; exportArgs: () => string; exportReturns: () => string };
const functions = Object.values(files).flatMap((exports) => Object.entries(exports).map(([name, f]) => ({ name: `projectTemplates:${name}`, f: f as Registered })));

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  // Whatever a test did: no log holds a word of a template.
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/-of-|New-name|Trip|Pack|Tent/i);
  vi.useRealTimers();
});

const settle = async (t: T) => await t.finishAllScheduledFunctions(vi.runAllTimers);
const table = async <N extends "projects" | "projectTemplates" | "projectTemplateTasks" | "projectTemplateUses" | "taskDetails" | "taskSeries">(f: Pick<Family, "t">, name: N) =>
  (await f.t.run(async (ctx) => await ctx.db.query(name).collect())) as Doc<N>[];
const templates = async (f: Family, as: Person = "pat") => await f.as[as].query(api.projectTemplates.list, {});
const read = async (f: Family, templateId: string, as: Person = "pat") => await f.as[as].query(api.projectTemplates.template, { templateId });
const project = async (f: Family, projectId: string, as: Person = "pat") => await f.as[as].query(api.projects.project, { projectId, doneLimit: 20 });
const save = async (f: Family, as: Person, projectId: string, over: Partial<SaveTemplate> = {}) => {
  const args: SaveTemplate = { projectId, key: newKey(), name: "Trip packing", shownTo: "everyone", withDone: false, timeZone: "UTC", ...over };
  expect(await f.as[as].mutation(api.projectTemplates.save, args)).toEqual({ status: "applied" });
  return (await table(f, "projectTemplates")).at(-1)!._id;
};
const startArgs = (templateId: string, over: Partial<StartProject> = {}): StartProject => ({ templateId, version: 1, key: newKey(), name: "Trip to the lake", color: "teal", shownTo: "everyone", ...over });
const start = async (f: Family, as: Person, templateId: string, over: Partial<StartProject> = {}) => {
  expect(await f.as[as].mutation(api.projectTemplates.start, startArgs(templateId, over))).toEqual({ status: "applied" });
  return (await table(f, "projects")).at(-1)!._id;
};
// All that the form of a template holds.
const form = async (f: Family, templateId: string, over: Partial<ChangeTemplate> = {}, as: Person = "pat"): Promise<ChangeTemplate> => {
  const { version, name, sections, tasks } = await read(f, templateId, as);
  const of = (sectionId?: string) => tasks.filter((task) => task.sectionId === sectionId).map(({ _id, title }) => ({ id: _id, title }));
  return { templateId, version, name, tasks: of(), sections: sections.map((section) => ({ ...section, tasks: of(section.id) })), ...over };
};
const change = async (f: Family, as: Person, templateId: string, over: Partial<ChangeTemplate>) => await f.as[as].mutation(api.projectTemplates.change, await form(f, templateId, over, as));
const inOrder = async (f: Family, templateId: string, as: Person = "pat") => (await read(f, templateId, as)).tasks.map(({ title, sectionId }) => `${sectionId ?? "-"} ${title}`);
const word = (task: { title: string }) => task.title.replace("Title-of-", "");
const titles = async (f: Family, templateId: string) => (await read(f, templateId)).tasks.map(word);
// What would go in, as the form asks for it.
const kept = async (f: Family, projectId: string, over: { withDone?: boolean } = {}, as: Person = "pat") => await f.as[as].query(api.projectTemplates.kept, { projectId, withDone: true, timeZone: "UTC", ...over });

describe("every function of Project Templates", () => {
  it("is in the table above, and all but the one that cleans up are public", () => {
    expect(functions.filter(({ f }) => f.isPublic).map((p) => p.name).sort()).toEqual(Object.keys(FUNCTIONS).sort());
    expect(functions.filter(({ f }) => !f.isPublic).map((p) => p.name)).toEqual(["projectTemplates:sweep"]);
  });

  // Convex puts the whole value in the log when a validator refuses it.
  it("gives Convex no name to check, going in or out", () => {
    for (const { name, f } of functions) {
      expect([name, f.exportReturns()]).toEqual([name, "null"]);
      const args = JSON.parse(f.exportArgs()) as { type: string; value?: object };
      if (args.type !== "any") expect([name, Object.keys(args.value!).filter((arg) => !["templateId", "version", "projectId", "withDone", "timeZone"].includes(arg))]).toEqual([name, []]);
    }
  });

  for (const [name, fn] of Object.entries(FUNCTIONS)) {
    describe(name, () => {
      for (const person of PEOPLE) {
        if (fn.opens === "one") {
          it(`opens for ${person} what they see, and says the same of all others`, async () => {
            for (const key of KEYS) {
              const f = await family();
              const before = await everything(f.t);
              const result = await fn.call(f.as[person], f.made[key]).catch((err: ConvexError<string>) => err.data);
              if (!maySee(person, key)) expect([key, result]).toEqual([key, NO_SUCH_TEMPLATE]);
              else if (fn.says) expect([key, result]).toEqual([key, fn.says(person, key, "act")]);
              else for (const word of ["Name", "Buy", "Title", "Notes", "Subtask"]) expect(JSON.stringify(result)).toContain(`${word}-of-${key}`);
              if (typeof result === "string" || !fn.changes) expect(await everything(f.t)).toBe(before);
              else expect(await everything(f.t)).not.toBe(before);
            }
          });
        }
        if (fn.opens === "all") {
          it(`shows ${person} what they see, with its count, and no word of the rest`, async () => {
            const f = await family();
            const shown = (await fn.call(f.as[person], "")) as { name: string; taskCount: number }[];
            expect(shown.map((p) => [p.name.replace("Name-of-", ""), p.taskCount])).toEqual(KEYS.filter((key) => maySee(person, key)).sort().map((key) => [key, 1]));
            for (const key of KEYS.filter((k) => !maySee(person, k))) expect([key, JSON.stringify(shown).includes(f.made[key])]).toEqual([key, false]);
          });
        }
      }

      it("does nothing for a removed Member, a stranger or someone signed out", async () => {
        const f = await family();
        const before = await everything(f.t);
        for (const who of NOBODY) expect([who, await refusal(fn.call(f.as[who], f.made.patsForEveryone))]).toEqual([who, "Not signed in, or not a Member of this Family"]);
        expect(await everything(f.t)).toBe(before);
      });

      it("does nothing for any Agent, whatever its Access, and says so alike for every template", async () => {
        const f = await family();
        for (const level of ACCESS_LEVELS) {
          for (const agent of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
            const memberId = agent === "parentsAgent" ? f.ids.pat : f.ids.sam;
            await f.as.pat.mutation(api.access.set, { subject: agent === "familyAgent" ? { kind: agent } : { kind: "agent", memberId }, area: "tasks", level });
            const before = await everything(f.t);
            for (const templateId of [f.made.patsForEveryone, f.made.patsOwn, "no such id"]) {
              const asked = f.t.run(async (ctx) => fn.core(ctx, agent === "familyAgent" ? { kind: agent } : { kind: "agent", member: (await ctx.db.get("members", memberId))! }, templateId));
              expect([agent, level, await refusal(asked)]).toEqual([agent, level, "No Agent has Access to Tasks yet"]);
            }
            expect(await everything(f.t)).toBe(before);
          }
        }
      });

      it("gives a Child what their Access is, and one refusal at Off", async () => {
        for (const level of ACCESS_LEVELS) {
          for (const key of ["patsForEveryone", "samsOwn", "patsOwn"] as const) {
            const f = await family();
            await setAccess(f, "sam", level);
            const id = fn.opens === "none" ? await putProject(f, key, { ownerId: f.ids[SHOWN[key][0]], shownTo: SHOWN[key][1] }) : f.made[key];
            const said = await fn.call(f.as.sam, id).catch((err: ConvexError<string>) => err.data);
            const hidden = fn.opens === "none" ? NO_SUCH_PROJECT : NO_SUCH_TEMPLATE;
            const expected =
              level === "off"
                ? "No Access to Tasks"
                : fn.opens !== "all" && key === "patsOwn"
                  ? hidden
                  : !fn.changes
                    ? expect.anything()
                    : level === "see"
                      ? "Access to Tasks is See: no changes"
                      : fn.says
                        ? fn.says("sam", key, level)
                        : level === "act"
                          ? { status: "applied" }
                          : "Only whoever may show this Project to more people saves it as a template";
            expect([level, key, said]).toEqual([level, key, expected]);
          }
        }
      });
    });
  }

  it("has one answer for no: a template that is not theirs, is gone, never was, or is no template", async () => {
    const f = await family();
    const gone = await putTemplate(f, "gone", { ownerId: f.ids.pat, shownTo: "everyone" });
    await f.as.pat.mutation(api.projectTemplates.remove, { templateId: gone, version: 1 });
    for (const templateId of [f.made.patsOwn, gone, f.ids.sam, "no such id"]) {
      for (const [name, fn] of Object.entries(FUNCTIONS)) if (fn.opens === "one") expect([name, templateId, await refusal(fn.call(f.as.alex, templateId))]).toEqual([name, templateId, NO_SUCH_TEMPLATE]);
      // Whatever else is wrong.
      expect(await refusal(f.as.alex.mutation(api.projectTemplates.start, startArgs(templateId, { version: 7 })))).toBe(NO_SUCH_TEMPLATE);
      expect(await refusal(f.as.alex.mutation(api.projectTemplates.change, { ...CHANGE, templateId, version: 7, shownTo: "everyone" }))).toBe(NO_SUCH_TEMPLATE);
      expect(await refusal(f.as.alex.mutation(api.projectTemplates.remove, { templateId, version: 7 }))).toBe(NO_SUCH_TEMPLATE);
    }
  });

  it("gives another Parent no sign of a Private one, whatever is done with it", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "present", { ownerId: f.ids.pat, shownTo: "owner" });
    await put(f, "present", { ownerId: f.ids.pat, projectId });
    const of = async (as: Person) => JSON.stringify([await templates(f, as), await f.as[as].query(api.activity.recent, {}).catch(() => null), await f.as[as].query(api.projects.list, {})]);
    const before = [await of("alex"), await of("sam")];
    const templateId = await save(f, "pat", projectId, { shownTo: "owner" });
    await change(f, "pat", templateId, { name: "Another name" });
    await start(f, "pat", templateId, { version: 2, shownTo: "owner" });
    await f.as.pat.mutation(api.projectTemplates.remove, { templateId, version: 2 });
    await settle(f.t);
    expect([await of("alex"), await of("sam")]).toEqual(before);
  });
});

describe("what a template keeps", () => {
  // Three sections, one of them empty, with Tasks of three people.
  async function trip(f: Family, over: { shownTo?: string; owner?: "pat" | "sam" } = {}) {
    const ownerId = f.ids[over.owner ?? "pat"];
    const sections = [{ id: "clothes", name: "Clothes" }, { id: "gear", name: "Gear" }, { id: "food", name: "Food" }];
    const projectId = await putProject(f, "trip", { ownerId, shownTo: over.shownTo ?? "everyone", sections });
    return { projectId, putIn: async (key: string, fields: Partial<Doc<"tasks">> = {}, every?: string) => await put(f, key, { ownerId, projectId, ...fields }, every) };
  }

  it("is what the open Tasks say, and nothing of who, when, how often or what is ticked", async () => {
    const f = await everybody();
    const { projectId, putIn } = await trip(f);
    const tent = await putIn("tent", { sectionId: "gear", assigneeId: f.ids.sam, dueDay: TODAY, dueMinutes: 600, timeZone: "UTC", version: 4 }, "week");
    await f.as.sam.mutation(api.tasks.tick, { taskId: tent, subtaskId: "one", done: true });
    await putIn("packed", { sectionId: "gear", status: "done", doneAt: NOW, doneById: f.ids.pat });
    const plain = await add(f, "pat", { title: "Book the ferry", projectId });
    expect(plain).toBeDefined();
    const templateId = await save(f, "pat", projectId);
    const [row] = await table(f, "projectTemplates");
    expect(row).toEqual({ _id: templateId, _creationTime: expect.any(Number), name: "Trip packing", ownerId: f.ids.pat, shownTo: "everyone", sections: (await project(f, projectId)).sections, taskCount: 2, version: 1 });
    const [first, second] = (await table(f, "projectTemplateTasks")).map(({ _id, _creationTime, ...rest }) => rest);
    expect(first).toEqual({ templateId, place: 0, title: "Book the ferry", subtasks: [] });
    expect(second).toEqual({ templateId, place: 1, sectionId: "gear", title: "Title-of-tent", notes: "Notes-of-tent", subtasks: ["Subtask-of-tent"] });
    expect(await table(f, "projectTemplateTasks")).toHaveLength(2);
  });

  it("stands as on the page of whoever saves it: by section, then by the order that somebody gave, then by due day there", async () => {
    const f = await everybody();
    const { projectId, putIn } = await trip(f);
    await putIn("snacks", { sectionId: "food", dueDay: TODAY + 3 });
    await putIn("water", { sectionId: "food", dueDay: TODAY + 1 });
    await putIn("gone", { sectionId: "a section that is gone" });
    const tent = await putIn("tent", { sectionId: "gear" });
    const stove = await putIn("stove", { sectionId: "gear" });
    await putIn("rope", { sectionId: "gear" });
    await f.as.sam.mutation(api.projects.moveTask, { projectId, taskId: stove, beside: { taskId: tent, side: "before" }, timeZone: "UTC" });
    expect(await inOrder(f, await save(f, "pat", projectId))).toEqual(["- Title-of-gone", "gear Title-of-stove", "gear Title-of-tent", "gear Title-of-rope", "food Title-of-water", "food Title-of-snacks"]);
    // One hour before midnight in New York, which is the day after elsewhere.
    const clock = await trip(f);
    await clock.putIn("late", { sectionId: "food", dueDay: TODAY, dueMinutes: 23 * 60, timeZone: "America/New_York" });
    await clock.putIn("early", { sectionId: "food", dueDay: TODAY });
    const at = async (timeZone: string) => (await inOrder(f, await save(f, "pat", clock.projectId, { timeZone }))).map((line) => line.slice("food Title-of-".length));
    expect([await at("America/New_York"), await at("Asia/Tokyo")]).toEqual([["late", "early"], ["early", "late"]]);
    // Two that are due in the same minute stand as they were added.
    const same = await trip(f);
    await same.putIn("tokyo", { dueDay: TODAY, dueMinutes: 19 * 60, timeZone: "Asia/Tokyo" });
    await same.putIn("utc", { dueDay: TODAY, dueMinutes: 10 * 60, timeZone: "UTC" });
    expect(await inOrder(f, await save(f, "pat", same.projectId))).toEqual(["- Title-of-tokyo", "- Title-of-utc"]);
  });

  it("has the notes of a Task without subtasks, and the subtasks of one without notes", async () => {
    const f = await everybody();
    const { projectId } = await trip(f);
    await add(f, "pat", { title: "Book the ferry", projectId, notes: "Before June" });
    await add(f, "pat", { title: "Check the tent", projectId, subtasks: [{ title: "Pegs" }] });
    const templateId = await save(f, "pat", projectId);
    expect((await read(f, templateId)).tasks.map(({ notes, subtasks }) => [notes, subtasks])).toEqual([["Before June", []], [undefined, ["Pegs"]]]);
  });

  it("is a copy: what becomes of the Project changes nothing in it", async () => {
    const f = await everybody();
    const { projectId, putIn } = await trip(f);
    const tent = await putIn("tent", { sectionId: "gear" });
    const templateId = await save(f, "pat", projectId);
    const before = await read(f, templateId, "robin");
    await f.as.pat.mutation(api.tasks.tick, { taskId: tent, done: true });
    const { version, name, openCount, doneCount } = await project(f, projectId);
    expect([openCount, doneCount]).toEqual([0, 1]);
    await f.as.pat.mutation(api.projects.finish, { projectId, finished: true });
    const which = (await import("./lib/taskRules")).markOf([tent]);
    await f.as.pat.mutation(api.projects.change, { projectId, version, name, color: "red", sections: [], shownTo: "owner", tasks: 1, which });
    await f.as.pat.mutation(api.projects.remove, { projectId, version: version + 1, tasks: 1, which });
    await settle(f.t);
    expect(await read(f, templateId, "robin")).toEqual(before);
  });

  it("is refused with nothing to keep, and a section alone is enough", async () => {
    const f = await everybody();
    const empty = await putProject(f, "empty", { ownerId: f.ids.pat, shownTo: "everyone", sections: [] });
    await put(f, "done", { ownerId: f.ids.pat, projectId: empty, status: "done", doneAt: NOW });
    expect(await refusal(save(f, "pat", empty))).toBe("This Project has no section, and no Task goes in, so a template would keep nothing");
    expect(await titles(f, await save(f, "pat", empty, { withDone: true }))).toEqual(["done"]);
    const { projectId } = await trip(f);
    expect(await inOrder(f, await save(f, "pat", projectId))).toEqual([]);
  });

  describe("of a trip that is over", () => {
    // Ticked a minute after the one before it, as nobody ticks two at once.
    const tick = async (f: Family, taskId: string) => {
      vi.setSystemTime(Date.now() + 60_000);
      await f.as.pat.mutation(api.tasks.tick, { taskId, done: true });
    };
    // One that is due each day and was ticked so often; gives the open one.
    const daily = async (f: Family, projectId: string, title: string, times: number) => {
      let taskId = await add(f, "pat", { title, projectId, dueDay: TODAY, repeats: { every: "day", from: "due", timeZone: "UTC" } });
      for (let i = 0; i < times; i++) {
        await tick(f, taskId);
        taskId = (await newest(f.t))._id;
      }
      return taskId;
    };
    const remove = async (f: Family, taskId: string) => await f.as.pat.mutation(api.tasks.remove, { taskId, version: (await f.as.pat.query(api.tasks.task, { taskId })).version, andAllToCome: true });
    // What goes in, as the form says it, and as it is then: the two are the same.
    const both = async (f: Family, projectId: string) => {
      const { tasks, repeats, tooMany } = await kept(f, projectId);
      const templateId = await save(f, "pat", projectId, { withDone: true });
      expect((await read(f, templateId)).tasks.map(({ title, sectionId }) => [title, sectionId])).toEqual(tasks.map(({ title, sectionId }) => [title, sectionId]));
      expect((await table(f, "projectTemplates")).at(-1)).toMatchObject({ taskCount: tasks.length });
      return [tasks.map(word), repeats, tooMany];
    };

    it("has the done ones too when they are wanted, as open ones with nothing ticked, and else not", async () => {
      const f = await everybody();
      const { projectId, putIn } = await trip(f);
      const tent = await putIn("tent", { sectionId: "gear", dueDay: TODAY });
      await putIn("rope", { sectionId: "gear" });
      await f.as.pat.mutation(api.tasks.tick, { taskId: tent, subtaskId: "one", done: true });
      await tick(f, tent);
      expect((await kept(f, projectId, { withDone: false })).tasks.map(word)).toEqual(["rope"]);
      expect(await titles(f, await save(f, "pat", projectId))).toEqual(["rope"]);
      expect(await titles(f, await save(f, "pat", projectId, { withDone: "yes" as never }))).toEqual(["rope"]);
      const templateId = await save(f, "pat", projectId, { withDone: true });
      expect((await table(f, "projectTemplateTasks")).filter((row) => row.templateId === templateId).map(({ _id, _creationTime, ...rest }) => rest)).toEqual([
        { templateId, place: 0, sectionId: "gear", title: "Title-of-tent", notes: "Notes-of-tent", subtasks: ["Subtask-of-tent"] },
        { templateId, place: 1, sectionId: "gear", title: "Title-of-rope", notes: "Notes-of-rope", subtasks: ["Subtask-of-rope"] },
      ]);
      const next = await start(f, "pat", templateId);
      expect(await project(f, next)).toMatchObject({ openCount: 2, doneCount: 0, tasks: [{ subtasksDone: 0 }, { subtasksDone: 0 }] });
    });

    it("has them in the place that somebody gave them, and else where their due day puts them", async () => {
      const f = await everybody();
      const { projectId, putIn } = await trip(f);
      const ids: Record<string, string> = {};
      for (const key of ["tent", "stove", "rope"]) ids[key] = await putIn(key, { sectionId: "gear" });
      await putIn("water", { sectionId: "food", dueDay: TODAY + 1, status: "done", doneAt: NOW });
      await putIn("snacks", { sectionId: "food", dueDay: TODAY + 3 });
      await putIn("bread", { sectionId: "food", dueDay: TODAY + 2, status: "done", doneAt: NOW });
      await f.as.sam.mutation(api.projects.moveTask, { projectId, taskId: ids.rope, beside: { taskId: ids.tent, side: "before" }, timeZone: "UTC" });
      for (const key of ["stove", "tent", "rope"]) await tick(f, ids[key]);
      expect(await both(f, projectId)).toEqual([["rope", "tent", "stove", "water", "bread", "snacks"], 0, 0]);
    });

    it("has a Task that repeats once: the open one of it, and none of its done ones", async () => {
      const f = await everybody();
      const { projectId } = await trip(f);
      await daily(f, projectId, "Water the plants", 3);
      expect(await both(f, projectId)).toEqual([["Water the plants"], 3, 0]);
    });

    it("has it once when all of it is done, however its repeat ended", async () => {
      const f = await everybody();
      const { projectId, putIn } = await trip(f);
      // The last one was deleted.
      await remove(f, await daily(f, projectId, "Walk the dog", 3));
      expect(await both(f, projectId)).toEqual([["Walk the dog"], 2, 0]);
      // The repeat was taken out of the last one, and that is done since.
      const last = await daily(f, projectId, "Feed the cat", 1);
      await changeTask(f, "pat", last, { title: "Feed the cat well", repeats: null });
      await tick(f, last);
      // By the day on which each was due.
      expect(await both(f, projectId)).toEqual([["Feed the cat well", "Walk the dog"], 3, 0]);
      // It went on to another Project, and repeats there.
      const other = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone" });
      await changeTask(f, "pat", await daily(f, projectId, "Water the plants", 2), { projectId: other, shownTo: "everyone" });
      expect(await both(f, projectId)).toEqual([["Feed the cat well", "Water the plants", "Walk the dog"], 4, 0]);
      expect(await both(f, other)).toEqual([["Water the plants"], 0, 0]);
      // Two with the same words that are no series are two Tasks.
      for (let i = 0; i < 2; i++) await putIn("socks", { status: "done", doneAt: NOW });
      expect((await both(f, projectId))[0]).toEqual(["Feed the cat well", "Water the plants", "Walk the dog", "socks", "socks"]);
    });

    it("knows it as one where nothing is written down: its repeat ended before that was so, or its done ones went to another Project one by one", async () => {
      const f = await everybody();
      const { projectId, putIn } = await trip(f);
      const forget = async () => await f.t.run(async (ctx) => {
        for (const { _id } of await ctx.db.query("taskSeries").collect()) await ctx.db.delete("taskSeries", _id);
      });
      await remove(f, await daily(f, projectId, "Walk the dog", 4));
      await forget();
      expect(await both(f, projectId)).toEqual([["Walk the dog"], 3, 0]);
      // The last one is open, and repeats no more.
      await changeTask(f, "pat", await daily(f, projectId, "Air the tent", 2), { repeats: null });
      await forget();
      expect(await both(f, projectId)).toEqual([["Air the tent", "Walk the dog"], 5, 0]);
      const other = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone" });
      for (const { _id } of (await all(f.t)).filter(({ title }) => title === "Walk the dog")) await changeTask(f, "pat", _id, { projectId: other, shownTo: "everyone" });
      expect(await both(f, other)).toEqual([["Walk the dog"], 3, 0]);
      // One that was added by hand is another one, however soon after the tick of the first.
      const socks = await putIn("socks");
      await tick(f, socks);
      vi.setSystemTime(Date.now() + 2_000);
      await tick(f, await putIn("socks"));
      // So is one with other words, that came at that moment.
      await putIn("hats", { status: "done", doneAt: Date.now() });
      expect((await both(f, projectId))[0]).toEqual(["Air the tent", "socks", "socks", "hats"]);
    });

    it("has two that somebody ticked and added at one moment, as a phone sends them once it has a connection again", async () => {
      const f = await everybody();
      const { projectId } = await trip(f);
      const buy = async () => await add(f, "pat", { title: "Buy milk", projectId });
      await tick(f, await buy());
      await tick(f, await buy());
      expect(await both(f, projectId)).toEqual([["Buy milk", "Buy milk"], 0, 0]);
    });

    it("knows it as one also when it ended, went on and ended once more, or came back", async () => {
      const f = await everybody();
      const { projectId } = await trip(f);
      const other = await putProject(f, "home", { ownerId: f.ids.pat, shownTo: "everyone" });
      let taskId: string = await daily(f, projectId, "Walk the dog", 2);
      await changeTask(f, "pat", taskId, { repeats: null });
      await changeTask(f, "pat", taskId, { repeats: { every: "day", from: "due", timeZone: "UTC" } });
      await tick(f, taskId);
      await tick(f, (await newest(f.t))._id);
      taskId = (await newest(f.t))._id;
      expect(await both(f, projectId)).toEqual([["Walk the dog"], 4, 0]);
      await changeTask(f, "pat", taskId, { projectId: other, shownTo: "everyone" });
      expect(await both(f, projectId)).toEqual([["Walk the dog"], 3, 0]);
      await changeTask(f, "pat", taskId, { projectId, shownTo: "everyone" });
      expect(await both(f, projectId)).toEqual([["Walk the dog"], 4, 0]);
      await remove(f, taskId);
      expect(await both(f, projectId)).toEqual([["Walk the dog"], 3, 0]);
      // Written down as one, and not once for each end.
      expect(await table(f, "taskSeries")).toEqual([expect.objectContaining({ projectId, taskIds: expect.any(Array) })]);
    });

    it("writes nothing down where there is nothing to know by it, and forgets it with the Project", async () => {
      const f = await everybody();
      const { projectId } = await trip(f);
      await remove(f, await daily(f, projectId, "Walk the dog", 1));
      const loose = await add(f, "pat", { title: "Feed the cat", dueDay: TODAY, repeats: { every: "day", from: "due", timeZone: "UTC" } });
      await tick(f, loose);
      await tick(f, (await newest(f.t))._id);
      await remove(f, (await newest(f.t))._id);
      // A change of something else ends nothing.
      await changeTask(f, "pat", await daily(f, projectId, "Water the plants", 2), { title: "Water all plants" });
      expect(await table(f, "taskSeries")).toEqual([]);
      const ended = await daily(f, projectId, "Air the tent", 2);
      await remove(f, ended);
      expect(await table(f, "taskSeries")).toHaveLength(1);
      const { version } = await project(f, projectId);
      await f.as.pat.mutation(api.projects.remove, { projectId, version, ...(await toldOf(f, projectId)) });
      expect(await table(f, "taskSeries")).toEqual([]);
      // Nor is anything written down while its Tasks go, one by one.
      await settle(f.t);
      expect(await table(f, "taskSeries")).toEqual([]);
      expect((await all(f.t)).filter((task) => task.projectId === projectId)).toEqual([]);
    });

    it("leaves nothing behind of a Project whose repeat goes before those that were opened again", async () => {
      const f = await everybody();
      const { projectId } = await trip(f);
      const next = await daily(f, projectId, "Air the tent", 2);
      // Somebody wants the next one, so it stays with its rule when they are opened.
      await changeTask(f, "pat", next, { title: "Air the big tent" });
      const before = (await all(f.t)).filter(({ _id }) => _id !== next);
      for (const { _id } of before.reverse()) {
        await f.as.pat.mutation(api.tasks.tick, { taskId: _id, done: false });
        await changeTask(f, "pat", _id, { dueDay: TODAY + 30 });
      }
      const { version, openCount } = await project(f, projectId);
      expect(openCount).toBe(3);
      await f.as.pat.mutation(api.projects.remove, { projectId, version, ...(await toldOf(f, projectId)) });
      await settle(f.t);
      expect(await all(f.t)).toEqual([]);
      expect(await table(f, "taskSeries")).toEqual([]);
    });

    // As many can be open once each done one is opened again.
    const fill = async (f: Family, projectId: Id<"projects">, status: "open" | "done", from: number, count: number) =>
      await f.t.run(async (ctx) => {
        for (let i = from; i < from + count; i++) {
          const at = status === "done" ? { doneAt: NOW + i, sortAt: NOW + i } : { sortAt: 0 };
          await ctx.db.insert("tasks", { title: `${status} ${i}`, ownerId: f.ids.pat, projectId, status, ...at, hasNotes: false, subtasksTotal: 0, subtasksDone: 0, version: 1 });
        }
      });

    it("has the first 200, the open ones before the newest done ones, and says how many have no room", async () => {
      const f = await everybody();
      const full = await putProject(f, "full", { ownerId: f.ids.pat, shownTo: "everyone" });
      await fill(f, full, "done", 0, 5);
      await fill(f, full, "open", 0, MAX_IN_TEMPLATE - 3);
      const [tasks, repeats, tooMany] = await both(f, full);
      expect([(tasks as string[]).length, repeats, tooMany]).toEqual([MAX_IN_TEMPLATE, 0, 2]);
      // In the order in which they were added.
      expect((tasks as string[]).slice(0, 4)).toEqual(["done 2", "done 3", "done 4", "open 0"]);
      await fill(f, full, "open", MAX_IN_TEMPLATE - 3, 4);
      expect((await both(f, full)).slice(1)).toEqual([0, 6]);
      const { tasks: open, tooMany: more } = await kept(f, full, { withDone: false });
      expect([open.length, open.at(-1)!.title, more]).toEqual([MAX_IN_TEMPLATE, `open ${MAX_IN_TEMPLATE - 1}`, 1]);
      // The first ones on the page, and not those that are due first or were added first.
      const long = await putProject(f, "long", { ownerId: f.ids.pat, shownTo: "everyone" });
      await put(f, "last", { ownerId: f.ids.pat, projectId: long, sectionId: "do", dueDay: -1 });
      await fill(f, long, "open", 0, MAX_IN_TEMPLATE);
      expect((await kept(f, long)).tasks.map(word)).not.toContain("last");
    });
  });

  it("is refused when it is not what the page sends, with no word of it", async () => {
    const f = await everybody();
    const { projectId } = await trip(f);
    const before = await everything(f.t);
    const cases: [object, string][] = [
      [{ name: " " }, "A template needs a name"],
      [{ name: "a".repeat(MAX_NAME + 1) }, `A template's name is at most ${MAX_NAME} characters`],
      [{ key: "" }, "key must be an id"],
      [{ projectId: 7 }, "projectId must be an id"],
      [{ shownTo: "neighbors" }, "A Task is shown to its Owner, the Parents or everyone"],
      [{ timeZone: "Middle/Earth" }, "That is not a time zone"],
      [{ timeZone: undefined }, "That is not a time zone"],
    ];
    for (const [over, said] of cases) expect([over, await refusal(save(f, "pat", projectId, over))]).toEqual([over, said]);
    expect(await everything(f.t)).toBe(before);
  });

  it("is at most 30 for each Member, and the others' do not count", async () => {
    const f = await everybody();
    const { projectId } = await trip(f);
    for (let i = 0; i < MAX_TEMPLATES; i++) await putTemplate(f, `${i}`, { ownerId: f.ids.pat, shownTo: "owner" });
    expect(await refusal(save(f, "pat", projectId))).toBe(`One Member has at most ${MAX_TEMPLATES} templates. Delete some first`);
    await save(f, "alex", projectId);
  });

  it("has one line in the Activity, and tells nobody else", async () => {
    const f = await everybody();
    const { projectId } = await trip(f);
    await save(f, "pat", projectId);
    await save(f, "sam", projectId, { name: "Sam's trips", shownTo: "owner" });
    expect(await lines(f)).toEqual(["Sam saved the template Sam's trips", "Pat saved the template Trip packing"]);
    expect(await waiting(f)).toEqual([]);
  });
});

describe("who sees a template", () => {
  // Whose Project, shown how; who saves it; and whom they can show the template to.
  const TABLE: [Key, Person, TaskShownTo[] | "refused"][] = [
    ["patsForEveryone", "pat", ["owner", "parents", "everyone"]],
    ["patsForEveryone", "alex", ["owner", "parents", "everyone"]],
    ["patsForEveryone", "sam", ["owner", "parents", "everyone"]],
    ["patsForParents", "pat", ["owner", "parents"]],
    ["patsForParents", "alex", "refused"],
    ["patsOwn", "pat", ["owner"]],
    ["patsUnknown", "pat", ["owner"]],
    ["samsForEveryone", "robin", ["owner", "parents", "everyone"]],
    ["samsOwn", "sam", ["owner", "parents"]],
    ["samsOwn", "pat", ["owner", "parents"]],
    ["samsForParents", "alex", ["owner", "parents"]],
    ["samsUnknown", "sam", []],
  ];
  it.each(TABLE)("%s, saved by %s: no more people than see the Project", async (key, person, allowed) => {
    const f = await everybody();
    const projectId = await putProject(f, key, { ownerId: f.ids[SHOWN[key][0]], shownTo: SHOWN[key][1] });
    expect((await project(f, projectId, person)).maySaveAsTemplate).toBe(allowed !== "refused");
    for (const shownTo of ["owner", "parents", "everyone"] as const) {
      const said = await refusal(save(f, person, projectId, { shownTo }));
      if (allowed === "refused") expect(said).toBe("Only whoever may show this Project to more people saves it as a template");
      else expect([shownTo, said]).toEqual([shownTo, allowed.includes(shownTo) ? "no refusal" : "A template is shown to nobody who does not see the Project; look at it again"]);
    }
  });

  it("a Child saves no Project that others see less of, once it holds what somebody else wrote", async () => {
    const f = await everybody();
    const own = await putProject(f, "hut", { ownerId: f.ids.sam, shownTo: "owner" });
    await put(f, "sams", { ownerId: f.ids.sam, projectId: own });
    await save(f, "sam", own, { shownTo: "owner" });
    await put(f, "alexs", { ownerId: f.ids.alex, projectId: own });
    expect((await project(f, own, "sam")).maySaveAsTemplate).toBe(false);
    expect(await refusal(save(f, "sam", own, { shownTo: "owner" }))).toBe("Only whoever may show this Project to more people saves it as a template");
    await save(f, "pat", own, { shownTo: "parents" });
  });

  it("nor once somebody else wrote in one that is done, whether it would go in or not", async () => {
    const f = await everybody();
    for (const [key, over] of [["wrote", { ownerId: f.ids.alex }], ["given", { ownerId: f.ids.sam, assigneeId: f.ids.alex }]] as const) {
      const own = await putProject(f, key, { ownerId: f.ids.sam, shownTo: "owner" });
      await put(f, "sams", { ownerId: f.ids.sam, projectId: own });
      await put(f, key, { ...over, projectId: own, status: "done", doneAt: NOW });
      for (const withDone of [true, false]) {
        expect([key, withDone, await refusal(save(f, "sam", own, { shownTo: "owner", withDone }))]).toEqual([key, withDone, "Only whoever may show this Project to more people saves it as a template"]);
      }
    }
  });

  it("what goes in is said to whoever sees the Project, and to nobody else", async () => {
    const f = await everybody();
    for (const key of KEYS) {
      const projectId = await putProject(f, key, { ownerId: f.ids[SHOWN[key][0]], shownTo: SHOWN[key][1] });
      await put(f, key, { ownerId: f.ids[SHOWN[key][0]], projectId, status: "done", doneAt: NOW });
      for (const person of PEOPLE) {
        const said = await kept(f, projectId, {}, person).catch((err: ConvexError<string>) => err.data);
        expect([key, person, said]).toEqual([key, person, maySee(person, key) ? { tasks: [{ _id: expect.any(String), title: `Title-of-${key}` }], repeats: 0, tooMany: 0 } : NO_SUCH_PROJECT]);
      }
    }
    const projectId = await putProject(f, "zone", { ownerId: f.ids.pat, shownTo: "everyone" });
    expect(await refusal(f.as.pat.query(api.projectTemplates.kept, { projectId, withDone: true, timeZone: "Middle/Earth" }))).toBe("That is not a time zone");
  });

  it("is the Owner's to say, and a Parent's for a Child's, also when that is more people than before", async () => {
    const f = await family();
    const show = async (as: Person, key: Key, shownTo: TaskShownTo) => await refusal(change(f, as, f.made[key], { shownTo }));
    expect(await show("alex", "patsForParents", "everyone")).toBe("Only the Owner says who sees this template");
    expect(await show("pat", "patsForParents", "everyone")).toBe("no refusal");
    expect((await templates(f, "robin")).map(({ name }) => name)).toContain("Name-of-patsForParents");
    expect(await show("alex", "samsOwn", "everyone")).toBe("no refusal");
    expect(await show("sam", "samsForEveryone", "owner")).toBe("no refusal");
    expect((await templates(f, "robin")).map(({ name }) => name)).toEqual(["Name-of-patsForEveryone", "Name-of-patsForParents", "Name-of-samsOwn"]);
    // Whoever only changes what it says leaves that as it is.
    expect(await refusal(change(f, "alex", f.made.patsForEveryone, { name: "Better" }))).toBe("no refusal");
    expect(await read(f, f.made.patsForEveryone)).toMatchObject({ name: "Better", shownTo: "everyone", owner: { name: "Pat" }, version: 2 });
  });

  it("tells each Member what they may do with it", async () => {
    const f = await family();
    const may = async (as: Person, key: Key) => {
      const { start, mayChange, mayChooseWhoSees } = await read(f, f.made[key], as);
      return [start, mayChange, mayChooseWhoSees];
    };
    expect(await may("pat", "patsForEveryone")).toEqual(["allow", true, true]);
    expect(await may("alex", "patsForEveryone")).toEqual(["allow", true, false]);
    expect(await may("sam", "patsForEveryone")).toEqual(["allow", false, false]);
    expect(await may("sam", "samsOwn")).toEqual(["allow", true, true]);
    expect(await may("alex", "samsOwn")).toEqual(["allow", true, true]);
    await setAccess(f, "sam", "suggest");
    expect(await may("sam", "samsForEveryone")).toEqual(["propose", false, true]);
    await setAccess(f, "sam", "see");
    expect(await may("sam", "samsForEveryone")).toEqual(["refuse", false, true]);
  });
});

describe("a Project that starts from a template", () => {
  async function packing(f: Family, over: Partial<TemplateRow> = {}) {
    const sections = [{ id: "clothes", name: "Clothes" }, { id: "gear", name: "Gear" }];
    const templateId = await putTemplate(f, "ferry", { ownerId: f.ids.pat, shownTo: "everyone", name: "Trip packing", sections, taskCount: 4, ...over });
    await f.t.run(async (ctx) => {
      const [first] = await ctx.db.query("projectTemplateTasks").collect();
      await ctx.db.patch("projectTemplateTasks", first._id, { sectionId: undefined });
      for (const [i, [sectionId, title]] of [["gear", "Tent"], ["clothes", "Socks"], ["gear", "Rope"]].entries()) await ctx.db.insert("projectTemplateTasks", { templateId, sectionId, place: 9 - i, title, subtasks: [] });
    });
    return templateId;
  }

  it("is of the one who starts it, with each Task once: for Anyone, without a day, in the order of the template", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    const projectId = await start(f, "sam", templateId);
    const made = await project(f, projectId, "robin");
    expect(made).toMatchObject({ name: "Trip to the lake", color: "teal", shownTo: "everyone", owner: { name: "Sam" }, sections: [{ name: "Clothes" }, { name: "Gear" }], openCount: 4, doneCount: 0, isFinished: false, version: 1, orders: [] });
    const names = new Map(made.sections.map(({ id, name }) => [id, name]));
    expect(made.tasks.map((task) => [names.get(task.sectionId!) ?? "-", word(task)])).toEqual([["-", "ferry"], ["Gear", "Rope"], ["Clothes", "Socks"], ["Gear", "Tent"]]);
    // Sections of its own, so that a change of one changes no other.
    expect(made.sections.map(({ id }) => id)).not.toContain("gear");
    for (const task of await all(f.t)) {
      expect(task).toMatchObject({ ownerId: f.ids.sam, projectId, status: "open", version: 1, subtasksDone: 0 });
      for (const field of ["assigneeId", "dueDay", "dueMinutes", "timeZone", "shownTo", "doneAt"] as const) expect(task[field]).toBeUndefined();
    }
    const [ferry] = made.tasks;
    expect(ferry).toMatchObject({ hasNotes: true, subtasksTotal: 1, subtasksDone: 0 });
    expect(await f.as.sam.query(api.tasks.task, { taskId: ferry._id })).toMatchObject({ notes: "Notes-of-ferry", subtasks: [{ title: "Subtask-of-ferry", done: false }] });
  });

  it("and is saved again is the same template", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    const again = await save(f, "pat", await start(f, "pat", templateId), { name: "Trip packing" });
    const said = async (id: string) => {
      const { sections, tasks } = await read(f, id);
      return [undefined, ...sections].map((section) => [section?.name, tasks.filter((task) => task.sectionId === section?.id).map(({ title, notes, subtasks }) => [title, notes, subtasks])]);
    };
    expect(await said(again)).toEqual(await said(templateId));
  });

  it("starts once for each press, however often it is sent, also when the template or the Project went meanwhile", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    const args = startArgs(templateId);
    const send = async (as: Person = "pat") => await f.as[as].mutation(api.projectTemplates.start, args);
    expect(await Promise.all([send(), send()])).toEqual([{ status: "applied" }, { status: "applied" }]);
    expect([(await table(f, "projects")).length, (await all(f.t)).length]).toEqual([1, 4]);
    await f.as.pat.mutation(api.projectTemplates.remove, { templateId, version: 1 });
    expect(await send()).toEqual({ status: "applied" });
    expect(await table(f, "projects")).toHaveLength(1);
    // The same key of somebody else is another press.
    expect(await refusal(send("alex"))).toBe(NO_SUCH_TEMPLATE);
  });

  it("as another tab does it, is another Project with each Task once", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    const [one, two] = [await start(f, "pat", templateId), await start(f, "pat", templateId)];
    for (const projectId of [one, two]) expect((await project(f, projectId)).tasks).toHaveLength(4);
  });

  it("leaves nothing half way when it is refused, and the same press can be sent again then", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    for (let i = 0; i < MAX_OPEN_PROJECTS; i++) await putProject(f, `${i}`, { ownerId: f.ids.pat, shownTo: "owner" });
    const before = await everything(f.t);
    const args = startArgs(templateId);
    const send = async () => await f.as.pat.mutation(api.projectTemplates.start, args);
    expect(await refusal(send())).toBe(`One Member has at most ${MAX_OPEN_PROJECTS} open Projects. Finish or delete some first`);
    expect(await everything(f.t)).toBe(before);
    await f.as.pat.mutation(api.projects.finish, { projectId: (await table(f, "projects"))[0]._id, finished: true });
    expect(await send()).toEqual({ status: "applied" });
    expect(await all(f.t)).toHaveLength(4);
  });

  it("counts apart from the open Tasks that its Owner has elsewhere", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    await f.t.run(async (ctx) => {
      for (let i = 0; i < MAX_OPEN_TASKS; i++) await ctx.db.insert("tasks", { title: "Pay a bill", ownerId: f.ids.pat, shownTo: "owner", status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: 1, version: 1 });
    });
    expect((await project(f, await start(f, "pat", templateId))).openCount).toBe(4);
  });

  it("starts with no more people than see the template", async () => {
    const f = await family();
    const tries = async (as: Person, key: Key) => {
      const allowed: string[] = [];
      for (const shownTo of ["owner", "parents", "everyone"] as const) {
        const said = await refusal(f.as[as].mutation(api.projectTemplates.start, startArgs(f.made[key], { shownTo })));
        if (said === "no refusal") allowed.push(shownTo);
        else expect(said).toBe("A Project starts with nobody who does not see its template; look at it again");
      }
      return allowed.join(" ");
    };
    expect(await tries("robin", "patsForEveryone")).toBe("owner parents everyone");
    expect(await tries("alex", "patsForParents")).toBe("owner parents");
    expect(await tries("pat", "patsOwn")).toBe("owner");
    expect(await tries("sam", "samsOwn")).toBe("owner parents");
    expect(await tries("pat", "samsOwn")).toBe("owner parents");
    expect(await tries("sam", "samsUnknown")).toBe("");
  });

  it("is from the template as it was on the page, and changes nothing in it", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    const projectId = await start(f, "alex", templateId);
    const before = await project(f, projectId);
    await change(f, "pat", templateId, { name: "Camping", tasks: [], sections: [] });
    expect(await project(f, projectId)).toEqual(before);
    expect(await refusal(f.as.alex.mutation(api.projectTemplates.start, startArgs(templateId)))).toBe("This template changed since; look at it again");
    const after = await read(f, templateId);
    await f.as.pat.mutation(api.tasks.tick, { taskId: before.tasks[0]._id, done: true });
    expect(await read(f, templateId)).toEqual(after);
  });

  it("has one line in the Activity and no notice, and none at all when only its Owner sees it", async () => {
    const f = await everybody();
    for (const who of ["pat", "alex", "sam"] as const) await f.as[who].mutation(api.taskReminders.change, { onGiven: true });
    const templateId = await packing(f);
    await start(f, "pat", templateId);
    await start(f, "pat", templateId, { name: "A surprise", shownTo: "owner" });
    expect(await lines(f)).toEqual(["Pat added the Project Trip to the lake from the template Trip packing"]);
    expect(await f.t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).toEqual([]);
    expect(await f.t.run(async (ctx) => (await ctx.db.query("taskReminders").collect()).filter(({ given }) => given))).toEqual([]);
  });

  it("is refused when it is not what the page sends", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    const before = await everything(f.t);
    const cases: [object, string][] = [
      [{ name: "" }, "A Project needs a name"],
      [{ color: "mud" }, "That is not a color for a Project"],
      [{ version: 0 }, "version must be a whole number"],
      [{ key: undefined }, "key must be an id"],
      [{ templateId: undefined }, "templateId must be an id"],
      [{ shownTo: "neighbors" }, "A Task is shown to its Owner, the Parents or everyone"],
    ];
    for (const [over, said] of cases) expect([over, await refusal(f.as.pat.mutation(api.projectTemplates.start, { ...startArgs(templateId), ...over } as StartProject))]).toEqual([over, said]);
    expect(await everything(f.t)).toBe(before);
  });

  it("waits for a Parent when a Child may only suggest, once for each press, and starts whole on a yes", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    await setAccess(f, "sam", "suggest");
    const args = startArgs(templateId);
    for (let i = 0; i < 2; i++) expect(await f.as.sam.mutation(api.projectTemplates.start, args)).toEqual({ status: "proposed" });
    expect((await waiting(f)).map(({ summary }) => summary)).toEqual(["Add the Project Trip to the lake from the template Trip packing (4 Tasks, sections “Clothes, Gear”, shown to everyone)"]);
    expect(await all(f.t)).toEqual([]);
    await approve(f);
    const [made] = await table(f, "projects");
    expect(made).toMatchObject({ ownerId: f.ids.sam, openCount: 4 });
  });

  it("is done once for a press that is sent again, however many others came between, and for each Member", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    const projectId = await putProject(f, "trip", { ownerId: f.ids.pat, shownTo: "everyone" });
    const args = startArgs(templateId);
    await f.as.pat.mutation(api.projectTemplates.start, args);
    for (let i = 0; i < 25; i++) await save(f, "pat", projectId, { key: `${i}` });
    const before = await everything(f.t);
    expect(await f.as.pat.mutation(api.projectTemplates.start, args)).toEqual({ status: "applied" });
    expect(await everything(f.t)).toBe(before);
    await f.as.alex.mutation(api.projectTemplates.start, args);
    expect(await table(f, "projects")).toHaveLength(3);
  });

  it("is not asked for by a Child who has no room for one more Project", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    await setAccess(f, "sam", "suggest");
    for (let i = 0; i < MAX_OPEN_PROJECTS; i++) await putProject(f, `${i}`, { ownerId: f.ids.sam, shownTo: "owner" });
    expect(await refusal(f.as.sam.mutation(api.projectTemplates.start, startArgs(templateId)))).toBe(`One Member has at most ${MAX_OPEN_PROJECTS} open Projects. Finish or delete some first`);
    expect(await waiting(f)).toEqual([]);
  });

  it("is not asked for any more once the template is out of sight, or gone", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    const other = await packing(f, { name: "Birthday" });
    for (const who of ["sam", "robin"] as const) await setAccess(f, who, "suggest");
    for (const who of ["sam", "robin"] as const) await f.as[who].mutation(api.projectTemplates.start, startArgs(templateId));
    await f.as.sam.mutation(api.projectTemplates.start, startArgs(other, { name: "Party" }));
    // A new name leaves the questions, which a yes cannot carry out then.
    await change(f, "pat", templateId, { name: "Camping" });
    expect(await waiting(f)).toHaveLength(3);
    expect(await refusal(approve(f))).toBe("This template changed since this was asked; decline it instead, and it can be asked again");
    await change(f, "pat", templateId, { shownTo: "parents" });
    expect((await waiting(f)).map(({ summary }) => summary)).toEqual([expect.stringContaining("Party")]);
    await f.as.pat.mutation(api.projectTemplates.remove, { templateId: other, version: 1 });
    expect(await waiting(f)).toEqual([]);
  });

  it("can still be approved when the Owner of the template left: it says what it said, and is another Parent's", async () => {
    const f = await everybody();
    const templateId = await packing(f);
    await f.t.run(async (ctx) => await ctx.db.patch("projectTemplates", templateId as Id<"projectTemplates">, { ownerId: f.ids.alex }));
    await setAccess(f, "sam", "suggest");
    await f.as.sam.mutation(api.projectTemplates.start, startArgs(templateId));
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.alex });
    await approve(f);
    expect(await waiting(f)).toEqual([]);
    expect((await table(f, "projects")).filter(({ name }) => name === "Trip to the lake")).toEqual([expect.objectContaining({ ownerId: f.ids.sam, openCount: 4 })]);
  });
});

describe("a press that is sent again", () => {
  it("saves a template once, also when the Project is gone by then", async () => {
    const f = await everybody();
    const projectId = await putProject(f, "trip", { ownerId: f.ids.pat, shownTo: "everyone" });
    const args: SaveTemplate = { projectId, key: "one press", name: "Trip packing", shownTo: "everyone", withDone: false, timeZone: "UTC" };
    const send = async () => await f.as.pat.mutation(api.projectTemplates.save, args);
    await Promise.all([send(), send()]);
    await f.t.run(async (ctx) => await ctx.db.delete("projects", projectId));
    expect(await send()).toEqual({ status: "applied" });
    expect(await table(f, "projectTemplates")).toHaveLength(1);
    expect(await lines(f)).toHaveLength(1);
  });
});

describe("a change of a template", () => {
  const FERRY = "Title-of-camp";
  async function camping(f: Family) {
    const sections = [{ id: "clothes", name: "Clothes" }, { id: "gear", name: "Gear" }];
    const templateId = await putTemplate(f, "camp", { ownerId: f.ids.pat, shownTo: "everyone", sections, taskCount: 4 });
    await f.t.run(async (ctx) => {
      const [first] = await ctx.db.query("projectTemplateTasks").collect();
      await ctx.db.patch("projectTemplateTasks", first._id, { sectionId: "clothes" });
      for (const [i, title] of ["Tent", "Rope", "Stove"].entries()) await ctx.db.insert("projectTemplateTasks", { templateId, sectionId: "gear", place: i + 1, title, notes: `About the ${title}`, subtasks: ["Look at it"] });
    });
    return templateId;
  }

  it("gives a Task other words and another place, adds one and takes one out, and the others keep their notes and subtasks", async () => {
    const f = await everybody();
    const templateId = await camping(f);
    const { sections } = await form(f, templateId);
    const [tent, rope, stove] = sections[1].tasks;
    await change(f, "alex", templateId, { tasks: [stove], sections: [sections[1], { name: "Food", tasks: [{ title: "Bread" }] }].map((section) => (section.name === "Gear" ? { ...section, tasks: [{ title: "Lamp" }, { ...rope, title: "Long rope" }, tent] } : section)) });
    const after = await read(f, templateId);
    expect(after).toMatchObject({ taskCount: 5, version: 2, sections: [{ id: "gear", name: "Gear" }, { name: "Food" }] });
    const food = after.sections[1].id;
    expect(after.tasks.map(({ sectionId, title, notes, subtasks }) => [sectionId, title, notes, subtasks])).toEqual([
      [undefined, "Stove", "About the Stove", ["Look at it"]],
      ["gear", "Lamp", undefined, []],
      ["gear", "Long rope", "About the Rope", ["Look at it"]],
      ["gear", "Tent", "About the Tent", ["Look at it"]],
      [food, "Bread", undefined, []],
    ]);
    expect((await table(f, "projectTemplateTasks")).map(({ title }) => title)).not.toContain(FERRY);
    expect(await lines(f)).toEqual([]);
  });

  it("takes one out without another write to the others", async () => {
    const f = await everybody();
    const templateId = await camping(f);
    const before = await table(f, "projectTemplateTasks");
    const { sections } = await form(f, templateId);
    await change(f, "pat", templateId, { sections: [{ ...sections[0], tasks: [] }, sections[1]] });
    expect(await table(f, "projectTemplateTasks")).toEqual(before.slice(1));
  });

  it("is refused when somebody changed it since, or when it is not what the page sends", async () => {
    const f = await everybody();
    const templateId = await camping(f);
    const typed = await form(f, templateId);
    const other = (await form(f, await putTemplate(f, "other", { ownerId: f.ids.pat, shownTo: "owner" }))).sections[0].tasks[0];
    const line = { title: "Tent" };
    const cases: [object, string][] = [
      [{ version: 2 }, "This template changed since; look at it again"],
      [{ name: "" }, "A template needs a name"],
      [{ shownTo: "neighbors" }, "A Task is shown to its Owner, the Parents or everyone"],
      [{ tasks: undefined }, "Tasks are a list"],
      [{ sections: [{ name: "Gear" }] }, "Tasks are a list"],
      [{ sections: "Gear" }, "Sections are a list"],
      [{ sections: Array.from({ length: MAX_SECTIONS + 1 }, () => ({ name: "Gear", tasks: [] })) }, `A Project has at most ${MAX_SECTIONS} sections`],
      [{ tasks: [{ title: " " }] }, "A Task needs a title"],
      [{ tasks: [{ title: "a".repeat(MAX_TASK_TITLE + 1) }] }, `A Task's title is at most ${MAX_TASK_TITLE} characters`],
      [{ tasks: Array.from({ length: MAX_IN_TEMPLATE + 1 }, () => line) }, `A template has at most ${MAX_IN_TEMPLATE} Tasks`],
      [{ tasks: Array.from({ length: MAX_IN_TEMPLATE }, () => line), sections: [{ name: "Gear", tasks: [line] }] }, `A template has at most ${MAX_IN_TEMPLATE} Tasks`],
    ];
    const before = await everything(f.t);
    for (const [over, said] of cases) expect([over, await refusal(f.as.pat.mutation(api.projectTemplates.change, { ...typed, ...over } as ChangeTemplate))]).toEqual([over, said]);
    expect(await everything(f.t)).toBe(before);
    // A Task of another template, and the same one twice, are new ones here.
    await f.as.pat.mutation(api.projectTemplates.change, { ...typed, tasks: [other, typed.sections[1].tasks[0], typed.sections[1].tasks[0]], sections: [] });
    const { tasks } = await read(f, templateId);
    expect(tasks.map(({ title, notes }) => [title, notes])).toEqual([["Title-of-other", undefined], ["Tent", "About the Tent"], ["Tent", undefined]]);
    expect((await table(f, "projectTemplateTasks")).filter((row) => row.templateId !== templateId)).toHaveLength(1);
  });
});

describe("the end of a template", () => {
  it("takes its Tasks along, some at a time, and has a line that says so; nothing cleans up one that is there", async () => {
    const f = await everybody();
    const [templateId, other] = [await putTemplate(f, "trip", { ownerId: f.ids.pat, shownTo: "everyone" }), await putTemplate(f, "party", { ownerId: f.ids.pat, shownTo: "everyone" })];
    await f.t.run(async (ctx) => {
      for (let place = 1; place <= TASKS_AT_ONCE; place++) await ctx.db.insert("projectTemplateTasks", { templateId, place, title: "Tent", subtasks: [] });
    });
    expect(await refusal(f.as.pat.mutation(api.projectTemplates.remove, { templateId, version: 2 }))).toBe("This template changed since; look at it again");
    await f.as.alex.mutation(api.projectTemplates.remove, { templateId, version: 1 });
    expect((await table(f, "projectTemplateTasks")).length).toBe(TASKS_AT_ONCE + 2);
    await settle(f.t);
    expect((await table(f, "projectTemplateTasks")).map((row) => row.templateId)).toEqual([other]);
    expect(await lines(f)).toEqual(["Alex deleted the template Name-of-trip"]);
    expect(await refusal(f.t.run(async (ctx) => await sweepTemplate(ctx, other)))).toBe("This template is still there: its Tasks stay");
  });

  it("comes with its Owner's leaving when it was Private, and else it is the Parent's who removes them", async () => {
    const f = await family();
    for (const [i, key] of (["everyone", "parents"] as const).entries()) await putTemplate(f, `more${i}`, { ownerId: f.ids.alex, shownTo: key });
    await start(f, "sam", f.made.samsOwn, { shownTo: "owner" });
    expect(await f.as.alex.query(api.tasks.thatGo, { memberId: f.ids.sam })).toMatchObject({ privateTemplates: 2 });
    await f.as.alex.mutation(api.members.remove, { memberId: f.ids.sam });
    await settle(f.t);
    expect((await templates(f, "alex")).map(({ name, owner }) => [name, owner?.name])).toEqual([
      ["Name-of-more0", "Alex"],
      ["Name-of-more1", "Alex"],
      ["Name-of-patsForEveryone", "Pat"],
      ["Name-of-patsForParents", "Pat"],
      ["Name-of-samsForEveryone", "Alex"],
      ["Name-of-samsForParents", "Alex"],
    ]);
    const left = await table(f, "projectTemplates");
    expect(left).toHaveLength(8);
    expect(left.find(({ _id }) => _id === f.made.samsForEveryone)).toMatchObject({ ownerId: f.ids.alex, version: 1 });
    expect(await table(f, "projectTemplateTasks")).toHaveLength(8);
    expect(await table(f, "projectTemplateUses")).toEqual([]);
  });
});

describe("within what Convex lets one run read and write", () => {
  // Three bytes a letter, as long as each can be.
  const long = (length: number) => "あ".repeat(length);
  const biggest = async () => {
    const f = await familyIn(convexTest({ schema, modules, transactionLimits: true }));
    const sections = Array.from({ length: MAX_SECTIONS }, (_, i) => ({ id: `s${i}`, name: long(MAX_NAME) }));
    const projectId = await putProject(f, "full", { ownerId: f.ids.pat, shownTo: "everyone", sections, openCount: MAX_OPEN_IN_PROJECT });
    const subtasks = Array.from({ length: MAX_SUBTASKS }, (_, i) => ({ id: `t${i}`, title: long(MAX_TASK_TITLE), done: false }));
    await f.t.run(async (ctx) => {
      for (let i = 0; i < MAX_OPEN_IN_PROJECT; i++) {
        const row = { title: long(MAX_TASK_TITLE), ownerId: f.ids.sam, projectId, sectionId: `s${i % MAX_SECTIONS}`, status: "open", hasNotes: true, subtasksTotal: MAX_SUBTASKS, subtasksDone: 0, sortAt: 1, version: 1 };
        const taskId = await ctx.db.insert("tasks", row);
        await ctx.db.insert("taskDetails", { taskId, notes: long(MAX_TASK_NOTES), subtasks });
      }
    });
    return { f, projectId };
  };

  // Half of them done ones of series that go on, and the rest of series that ended.
  it("the fullest Project, all of it done but for what repeats, is looked at and saved", async () => {
    const { f, projectId } = await biggest();
    await f.t.run(async (ctx) => {
      const [first] = await ctx.db.query("tasks").take(1);
      const { _id, _creationTime, ...row } = first;
      for (const task of await ctx.db.query("tasks").collect()) await ctx.db.patch("tasks", task._id, { dueDay: TODAY });
      const series: { taskId: Id<"tasks">; doneAt: number }[][] = [];
      // A day after they were added, all of them.
      const doneAt = NOW + 86_400_000;
      for (let i = 0; i < MAX_IN_PROJECT - MAX_OPEN_IN_PROJECT; i++) {
        const taskId = await ctx.db.insert("tasks", { ...row, dueDay: TODAY, status: "done", doneAt: doneAt + i });
        (series[i % 100] ??= []).push({ taskId, doneAt: doneAt + i });
      }
      const open = await ctx.db.query("tasks").take(50);
      for (const [i, done] of series.entries()) {
        if (i < 50) await ctx.db.insert("taskRepeats", { taskId: open[i]._id, every: "day", from: "due", firstDay: TODAY, timeZone: "UTC", done });
        else await ctx.db.insert("taskSeries", { projectId, taskIds: done.map(({ taskId }) => taskId) });
      }
      for (const { _id } of (await ctx.db.query("tasks").take(MAX_OPEN_IN_PROJECT)).slice(50)) await ctx.db.patch("tasks", _id, { status: "done", doneAt });
    });
    const { tasks, repeats, tooMany } = await kept(f, projectId);
    // The 50 open ones, one of each of the 50 series that ended, and 100 of the 150 that never repeated.
    expect([tasks.length, repeats, tooMany]).toEqual([MAX_IN_TEMPLATE, MAX_IN_PROJECT - MAX_OPEN_IN_PROJECT - 50, 50]);
    expect((await read(f, await save(f, "pat", projectId, { withDone: true }))).tasks).toHaveLength(MAX_IN_TEMPLATE);
  });

  it("2,000 open ones with a day are looked at and saved too", async () => {
    const { f, projectId } = await biggest();
    await f.t.run(async (ctx) => {
      const [{ _id, _creationTime, ...row }] = await ctx.db.query("tasks").take(1);
      for (let i = 0; i < MAX_IN_PROJECT - MAX_OPEN_IN_PROJECT; i++) await ctx.db.insert("tasks", { ...row, dueDay: TODAY });
    });
    expect(await kept(f, projectId)).toMatchObject({ repeats: 0, tooMany: MAX_IN_PROJECT - MAX_IN_TEMPLATE });
    await save(f, "pat", projectId, { withDone: true });
  });

  it("the longest template is saved, read, started from, turned around and deleted", async () => {
    const { f, projectId } = await biggest();
    const templateId = await save(f, "pat", projectId);
    const made = await start(f, "sam", templateId);
    expect(await project(f, made)).toMatchObject({ openCount: MAX_OPEN_IN_PROJECT });
    expect(await table(f, "taskDetails").then((rows) => rows.length)).toBe(2 * MAX_OPEN_IN_PROJECT);
    const typed = await form(f, templateId);
    // Each Task gets another place, and other words.
    const sections = typed.sections.map((section) => ({ ...section, tasks: [...section.tasks].reverse().map((task) => ({ ...task, title: long(MAX_TASK_TITLE - 1) })) })).reverse();
    await f.as.pat.mutation(api.projectTemplates.change, { ...typed, sections });
    expect((await read(f, templateId)).tasks[0]._id).toBe(sections[0].tasks[0].id);
    await f.as.pat.mutation(api.projectTemplates.remove, { templateId, version: 2 });
    await settle(f.t);
    expect(await f.t.run(async (ctx) => await ctx.db.query("projectTemplateTasks").first())).toBeNull();
  });
});
