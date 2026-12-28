// Every public function of Projects, called by every kind of caller about a
// Project shown in every way there is, and what a Project does to the Tasks in
// it. A new function is added to FUNCTIONS, or the first test here fails. All
// Members, Projects and Tasks are made up.
import { convexTest } from "convex-test";
import type { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS } from "./lib/accessRules";
import { releaseProjectsOf, sortSectionByDay, sweepProject, type AddProject, type ChangeProject } from "./lib/projects";
import { applyOrPropose } from "./lib/proposals";
import { listFinished, listProjects, listTasks, NO_SUCH_PROJECT, NO_SUCH_TASK, readProject } from "./lib/taskAccess";
import { markOf, MAX_IN_PROJECT, MAX_OPEN_IN_PROJECT, MAX_OPEN_PROJECTS, MAX_OPEN_TASKS, MAX_SECTIONS, MAX_SUBTASKS, MAX_TASK_NOTES, MAX_TASK_TITLE, sortAtOf } from "./lib/taskRules";
import { KEYS_AT_ONCE, moveTaskIn, PROJECT_AS_TASKS, RELEASED_AT_ONCE, releaseTasksOf, TASKS_AT_ONCE, type AddTask } from "./lib/tasks";
import schema from "./schema";
import { modules } from "./test.setup";
import {
  add,
  all,
  approve,
  change,
  everybody,
  everything,
  familyIn,
  form,
  lines,
  MILK,
  newest,
  NOBODY,
  NOW,
  PEOPLE,
  put,
  putProject,
  read,
  refusal,
  setAccess,
  TODAY,
  toldOf,
  waiting,
  type As,
  type Family,
  type Person,
  type Row,
  type T,
} from "./test.tasks";

// A Project of each Owner shown in each way, open and finished, and who may see
// it.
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

// Each with an open Task and a done one of its Owner.
async function family(status: "open" | "finished" = "open") {
  const f = await everybody();
  const made = {} as Record<Key, Id<"projects">>;
  for (const [i, key] of KEYS.entries()) {
    const [owner, shownTo] = SHOWN[key];
    const ownerId = f.ids[owner];
    made[key] = await putProject(f, key, { ownerId, shownTo, status, ...(status === "finished" && { finishedAt: NOW + i }) });
    await put(f, key, { ownerId, projectId: made[key], sectionId: "buy" });
    await put(f, `done-${key}`, { ownerId, projectId: made[key], status: "done", doneAt: NOW, doneById: ownerId });
  }
  return { ...f, made };
}

type ProjectFunction = {
  // As the app calls it, and what it does for any caller, an Agent too.
  call: (as: As, projectId: string) => Promise<unknown>;
  core: (ctx: MutationCtx, caller: Caller, projectId: string) => Promise<unknown>;
  // One that opens one Project refuses the rest; one that lists leaves them out;
  // and one is about no Project that is there.
  opens: "one" | "open" | "finished" | "none";
  changes?: true;
  // One that is no Proposal for anybody: null for whoever may do it, and else a
  // refusal. This is what it says to someone who sees the Project.
  says?: (person: Person, key: Key, level: "act" | "suggest") => string | null;
};
const SHED = { name: "New-name", color: "blue", sections: [] } as const;
const kind = (name: string, args: (projectId: string) => object) => (ctx: MutationCtx, caller: Caller, projectId: string) => applyOrPropose(ctx, caller, name, args(projectId));

const FUNCTIONS: Record<string, ProjectFunction> = {
  "projects:list": { call: (as) => as.query(api.projects.list, {}), core: (ctx, caller) => listProjects(ctx, caller), opens: "open" },
  "projects:finished": { call: (as) => as.query(api.projects.finished, { limit: 50 }), core: (ctx, caller) => listFinished(ctx, caller, 50), opens: "finished" },
  "projects:project": {
    call: (as, projectId) => as.query(api.projects.project, { projectId, doneLimit: 20 }),
    core: (ctx, caller, projectId) => readProject(ctx, caller, projectId, 20),
    opens: "one",
  },
  "projects:add": {
    call: (as) => as.mutation(api.projects.add, { ...SHED, sections: [], shownTo: "everyone" }),
    core: kind("project.add", () => ({ ...SHED, shownTo: "everyone" })),
    opens: "none",
    changes: true,
  },
  "projects:change": {
    call: (as, projectId) => as.mutation(api.projects.change, { ...SHED, sections: [], projectId, version: 1 }),
    core: kind("project.change", (projectId) => ({ ...SHED, projectId, version: 1 })),
    opens: "one",
    changes: true,
  },
  "projects:finish": {
    call: (as, projectId) => as.mutation(api.projects.finish, { projectId, finished: true }),
    core: kind("project.finish", (projectId) => ({ projectId, finished: true })),
    opens: "one",
    changes: true,
  },
  "projects:remove": {
    // Whoever may not read it says so all the same.
    call: async (as, projectId) => {
      const seen = await as.query(api.projects.project, { projectId, doneLimit: 20 }).catch(() => null);
      return await as.mutation(api.projects.remove, { projectId, version: 1, tasks: 2, which: seen ? markOf([...seen.tasks, ...seen.done].map(({ _id }) => _id)) : "unknown" });
    },
    core: kind("project.delete", (projectId) => ({ projectId, version: 1, tasks: 2 })),
    opens: "one",
    changes: true,
  },
  "projects:moveTask": {
    // The open Task in it, which is for Anyone, so that each who sees it moves it.
    call: async (as, projectId) => {
      const seen = await as.query(api.projects.project, { projectId, doneLimit: 20 }).catch(() => null);
      return await as.mutation(api.projects.moveTask, { projectId, taskId: seen?.tasks[0]._id ?? "unknown", sectionId: "do", timeZone: "UTC" });
    },
    core: (ctx, caller, projectId) => moveTaskIn(ctx, caller, { projectId, taskId: "unknown", timeZone: "UTC" }),
    opens: "one",
    changes: true,
    says: (_person, _key, level) => (level === "act" ? null : "This Task is not yours to move"),
  },
  "projects:sortByDay": {
    call: (as, projectId) => as.mutation(api.projects.sortByDay, { projectId, sectionId: "buy" }),
    core: (ctx, caller, projectId) => sortSectionByDay(ctx, caller, { projectId }),
    opens: "one",
    changes: true,
    says: (person, key, level) => (level === "act" && (["pat", "alex"].includes(person) || key.startsWith(person)) ? null : "Only a Parent, or whoever added this Project, does this"),
  },
};

const files = import.meta.glob<Record<string, unknown>>(["./**/project*.ts", "!./**/projectTemplates.ts", "!./**/*.test.ts"], { eager: true });
type Registered = { isPublic?: boolean; isInternal?: boolean; exportArgs: () => string; exportReturns: () => string };
const functions = Object.entries(files).flatMap(([path, exports]) =>
  Object.entries(exports)
    .filter(([, f]) => (f as Registered).isPublic === true || (f as Registered).isInternal === true)
    .map(([name, f]) => ({ name: `${path.slice(2, -3)}:${name}`, f: f as Registered })),
);

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  // Whatever a test did: no log holds a word of a Project or a Task.
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/Name-of|Title|Notes|Buy|milk|shed/i);
  vi.useRealTimers();
});

const settle = async (t: T) => await t.finishAllScheduledFunctions(vi.runAllTimers);
const projects = async (t: T) => await t.run(async (ctx) => await ctx.db.query("projects").collect());
const open = async (f: Family, projectId: string, as: Person = "pat", doneLimit = 20) => await f.as[as].query(api.projects.project, { projectId, doneLimit });
const counts = async (f: Family, projectId: string, as: Person = "pat") => {
  const { openCount, doneCount } = await open(f, projectId, as);
  return [openCount, doneCount];
};
const titles = async (f: Family, person: Person, whose: "mine" | "everyone" = "everyone") => (await f.as[person].query(api.tasks.list, { whose, limit: 100 })).tasks.map((task) => task.title);

const PAINT: AddProject = { name: "Paint the shed", color: "teal", sections: [{ name: "Buy" }, { name: "Do" }], shownTo: "everyone" };
const start = async (f: Family, as: Person, over: Partial<AddProject> = {}) => {
  expect(await f.as[as].mutation(api.projects.add, { ...PAINT, ...over })).toEqual({ status: "applied" });
  return (await projects(f.t)).at(-1)!;
};
// What the app sends to change one: all that its form holds.
const edit = async (f: Family, projectId: string, over: Partial<ChangeProject> = {}, as: Person = "pat"): Promise<ChangeProject> => {
  const { name, color, sections, version } = await open(f, projectId, as);
  return { projectId, version, name, color: color as ChangeProject["color"], sections, ...(over.shownTo && (await toldOf(f, projectId))), ...over };
};
const alter = async (f: Family, as: Person, projectId: string, over: Partial<ChangeProject>) => await f.as[as].mutation(api.projects.change, await edit(f, projectId, over, as));
const remove = async (f: Family, as: Person, projectId: string) => {
  const { version } = await open(f, projectId, as);
  return await f.as[as].mutation(api.projects.remove, { projectId, version, ...(await toldOf(f, projectId)) });
};
const SHOWN_CHANGED = "Who sees that Project changed since; look at it again";
const OTHER_TASKS = "There are other Tasks in this Project than when this was asked; decline it instead, and it can be asked again";
const ONLY_THE_OWNER = "Only the Owner says who sees this Task";

describe("every function of Projects", () => {
  it("is in the table above, and all but the one that cleans up are public", () => {
    expect(functions.filter(({ f }) => f.isPublic).map((p) => p.name).sort()).toEqual(Object.keys(FUNCTIONS).sort());
    expect(functions.filter(({ f }) => !f.isPublic).map((p) => p.name)).toEqual(["projects:sweep"]);
  });

  // Convex puts the whole value in the log when a validator refuses it.
  it("gives Convex no name to check, going in or out", () => {
    for (const { name, f } of functions) {
      expect([name, f.exportReturns()]).toEqual([name, "null"]);
      const args = JSON.parse(f.exportArgs()) as { type: string; value?: object };
      if (args.type === "any") continue;
      expect([name, Object.keys(args.value!).filter((arg) => !["limit", "doneLimit", "projectId", "sectionId", "finished", "version", "tasks", "which"].includes(arg))]).toEqual([name, []]);
    }
  });

  for (const [name, fn] of Object.entries(FUNCTIONS)) {
    describe(name, () => {
      for (const person of PEOPLE) {
        const seen = KEYS.filter((key) => maySee(person, key));
        if (fn.opens === "one") {
          it(`opens for ${person} ${seen.join(", ")}, and says the same of all others`, async () => {
            for (const key of KEYS) {
              const f = await family();
              const before = await everything(f.t);
              const result = await fn.call(f.as[person], f.made[key]).catch((err: ConvexError<string>) => ({ refused: err.data }));
              if (!maySee(person, key)) {
                expect([key, result]).toEqual([key, { refused: NO_SUCH_PROJECT }]);
                expect(await everything(f.t)).toBe(before);
              } else if (fn.says) {
                const said = fn.says(person, key, "act");
                expect([key, result]).toEqual([key, said && { refused: said }]);
                if (said) expect(await everything(f.t)).toBe(before);
              } else if (fn.changes) expect([key, result]).toEqual([key, expect.objectContaining({ status: expect.stringMatching(/^(applied|proposed)$/) })]);
              else for (const word of [`Name-of-${key}`, `Buy-of-${key}`, `Title-of-${key}`, `Title-of-done-${key}`]) expect(JSON.stringify(result)).toContain(word);
            }
          });
        }
        if (fn.opens === "open" || fn.opens === "finished") {
          it(`shows ${person} ${seen.join(", ")}, with their counts, and no word of the rest`, async () => {
            const f = await family(fn.opens as "open" | "finished");
            const shown = (await fn.call(f.as[person], "")) as { projects: { name: string; openCount: number; doneCount: number }[] };
            expect(shown.projects.map((p) => [p.name.replace("Name-of-", ""), p.openCount, p.doneCount]).sort()).toEqual(seen.map((key) => [key, 1, 1]).sort());
            for (const key of KEYS.filter((k) => !maySee(person, k))) expect([key, JSON.stringify(shown).includes(key), JSON.stringify(shown).includes(f.made[key])]).toEqual([key, false, false]);
            // The other list has none of them.
            const other = await family(fn.opens === "open" ? "finished" : "open");
            expect(await fn.call(other.as[person], "")).toMatchObject({ projects: [] });
          });
        }
      }

      it("does nothing for a removed Member, a stranger or someone signed out", async () => {
        const f = await family();
        const before = await everything(f.t);
        for (const who of NOBODY) {
          for (const key of KEYS) expect([who, key, await refusal(fn.call(f.as[who], f.made[key]))]).toEqual([who, key, "Not signed in, or not a Member of this Family"]);
        }
        expect(await everything(f.t)).toBe(before);
      });

      it("does nothing for any Agent, whatever its Access, and says so alike for every Project", async () => {
        const f = await family();
        for (const level of ACCESS_LEVELS) {
          for (const agent of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
            const memberId = agent === "parentsAgent" ? f.ids.pat : f.ids.sam;
            await f.as.pat.mutation(api.access.set, { subject: agent === "familyAgent" ? { kind: agent } : { kind: "agent", memberId }, area: "tasks", level });
            const before = await everything(f.t);
            for (const projectId of [...KEYS.map((key) => f.made[key]), "no such id"]) {
              const asked = f.t.run(async (ctx) => fn.core(ctx, agent === "familyAgent" ? { kind: agent } : { kind: "agent", member: (await ctx.db.get("members", memberId))! }, projectId));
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
            const said = await fn.call(f.as.sam, f.made[key]).catch((err: ConvexError<string>) => err.data);
            const expected =
              level === "off"
                ? "No Access to Tasks"
                : fn.opens === "one" && key === "patsOwn"
                  ? NO_SUCH_PROJECT
                  : !fn.changes
                    ? expect.anything()
                    : level === "see"
                      ? "Access to Tasks is See: no changes"
                      : fn.says
                        ? fn.says("sam", key, level)
                        : expect.objectContaining({ status: level === "suggest" || (fn.opens === "one" && key === "patsForEveryone") ? "proposed" : "applied" });
            expect([level, key, said]).toEqual([level, key, expected]);
          }
        }
      });
    });
  }

  it("has one answer for no: a Project that is not theirs, is gone, never was, or is no Project", async () => {
    const f = await family();
    const gone = await putProject(f, "gone", { ownerId: f.ids.pat, shownTo: "everyone" });
    await remove(f, "pat", gone);
    for (const projectId of [f.made.patsOwn, gone, f.ids.sam, "no such id", "x".repeat(60)]) {
      for (const [name, fn] of Object.entries(FUNCTIONS)) if (fn.opens === "one") expect([name, projectId, await refusal(fn.call(f.as.alex, projectId))]).toEqual([name, projectId, NO_SUCH_PROJECT]);
      // Also as a place for a Task, whatever else is wrong.
      for (const over of [{}, { shownTo: "owner" as const }, { sectionId: "none" }, { assigneeId: f.ids.robin }]) {
        expect(await refusal(f.as.alex.mutation(api.tasks.add, { ...MILK, projectId, ...over }))).toBe(NO_SUCH_PROJECT);
      }
      const own = await add(f, "alex");
      expect(await refusal(change(f, "alex", own, { projectId, shownTo: "everyone" }))).toBe(NO_SUCH_PROJECT);
    }
    for (const over of [{ version: 7 }, { shownTo: "everyone" as const }]) {
      expect(await refusal(f.as.alex.mutation(api.projects.change, { ...SHED, sections: [], projectId: f.made.patsOwn, version: 1, ...over }))).toBe(NO_SUCH_PROJECT);
    }
    expect(await refusal(f.as.alex.mutation(api.projects.remove, { projectId: f.made.patsOwn, version: 9, tasks: 0 }))).toBe(NO_SUCH_PROJECT);
  });
});

describe("the lists of Projects", () => {
  it("give the open ones by name, with what the app needs to offer one for a Task", async () => {
    const f = await everybody();
    for (const name of ["shed", "Attic", "Éclairs", "Garden"]) await start(f, "sam", { name });
    const { projects: listed, add } = await f.as.sam.query(api.projects.list, {});
    expect(listed.map((p) => p.name)).toEqual(["Attic", "Éclairs", "Garden", "shed"]);
    expect(add).toBe("allow");
    const [shed] = (await projects(f.t)).filter((p) => p.name === "shed");
    expect(listed.at(-1)).toEqual({
      _id: shed._id,
      name: "shed",
      color: "teal",
      sections: shed.sections,
      owner: { _id: f.ids.sam, name: "Sam" },
      ownerId: f.ids.sam,
      ownerRole: "child",
      shownTo: "everyone",
      openCount: 0,
      doneCount: 0,
      isFinished: false,
    });
    for (const [level, said] of [["suggest", "propose"], ["see", "refuse"]] as const) {
      await setAccess(f, "sam", level);
      expect((await f.as.sam.query(api.projects.list, {})).add).toBe(said);
    }
  });

  it("give the newest finished ones, as many as asked for, and say when there are more", async () => {
    const f = await everybody();
    // Of each way to be shown.
    for (let i = 0; i < 9; i++) await putProject(f, `f${i}`, { ownerId: i % 3 ? f.ids.pat : f.ids.sam, shownTo: (["everyone", "parents", "owner"] as const)[i % 3], status: "finished", finishedAt: NOW + i });
    const finished = async (limit: number, as: Person = "pat") => {
      const { projects, more } = await f.as[as].query(api.projects.finished, { limit });
      return [projects.map((p) => p.name.replace("Name-of-f", "")).join(""), more];
    };
    expect(await finished(3)).toEqual(["876", true]);
    expect(await finished(9)).toEqual(["876543210", false]);
    // A Child is told of no more than they may see.
    expect(await finished(3, "robin")).toEqual(["630", false]);
    expect(await finished(2, "robin")).toEqual(["63", true]);
    for (const limit of [0, 1.5, Number.NaN, 501]) expect(await refusal(finished(limit))).toBe("That is not a length for a list");
    // Newer ones of the same Child that a Parent may not see take no place.
    await putProject(f, "f9", { ownerId: f.ids.sam, shownTo: "owner", status: "finished", finishedAt: NOW + 9 });
    for (const key of ["f10", "f11"]) await putProject(f, key, { ownerId: f.ids.sam, shownTo: "neighbors", status: "finished", finishedAt: NOW + 10 });
    expect(await finished(1)).toEqual(["9", true]);
    expect(await finished(10)).toEqual(["9876543210", false]);
  });

  it("leave out no open one, however many there are, and none of their Tasks", async () => {
    const f = await everybody();
    const first = await putProject(f, "first", { ownerId: f.ids.pat, shownTo: "everyone" });
    const taskId = await put(f, "in-the-first", { ownerId: f.ids.pat, projectId: first });
    await f.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get("projects", first))!;
      for (let i = 0; i < 500; i++) await ctx.db.insert("projects", { ...row, name: `p${i}`, openCount: 0 });
    });
    expect((await f.as.robin.query(api.projects.list, {})).projects).toHaveLength(501);
    expect((await f.as.robin.query(api.tasks.list, { whose: "everyone", limit: 50 })).tasks.map((task) => task._id)).toEqual([taskId]);
  });

  it("are the same whatever is hidden, as are the lists of Tasks", async () => {
    const f = await everybody();
    await putProject(f, "shared", { ownerId: f.ids.pat, shownTo: "everyone" });
    await putProject(f, "ended", { ownerId: f.ids.pat, shownTo: "everyone", status: "finished", finishedAt: NOW });
    const of = async (as: As) => [
      await as.query(api.projects.list, {}),
      await as.query(api.projects.finished, { limit: 1 }),
      ...(await Promise.all((["mine", "everyone"] as const).map(async (whose) => await as.query(api.tasks.list, { whose, limit: 1 })))),
    ];
    const before = [await of(f.as.alex), await of(f.as.sam)];
    for (let i = 0; i < 5; i++) {
      const hidden = await putProject(f, `hidden-${i}`, { ownerId: f.ids.pat, shownTo: "owner" });
      const ended = await putProject(f, `ended-${i}`, { ownerId: f.ids.pat, shownTo: "owner", status: "finished", finishedAt: NOW + 1 });
      for (const projectId of [hidden, ended]) {
        await put(f, "hidden", { ownerId: f.ids.pat, projectId, dueDay: TODAY });
        await put(f, "hidden", { ownerId: f.ids.pat, projectId, status: "done", doneAt: NOW });
      }
    }
    expect([await of(f.as.alex), await of(f.as.sam)]).toEqual(before);
  });
});

describe("a Project", () => {
  it("is added with its sections, and has a line in the Activity only when others see it", async () => {
    const f = await everybody();
    const { _id, sections } = await start(f, "pat");
    expect(await open(f, _id, "robin")).toMatchObject({ name: "Paint the shed", color: "teal", shownTo: "everyone", owner: { name: "Pat" }, sections: [{ name: "Buy" }, { name: "Do" }], openCount: 0, doneCount: 0, isFinished: false, version: 1, tasks: [], done: [] });
    expect(new Set(sections.map((s) => s.id)).size).toBe(2);
    await start(f, "pat", { name: "A present", shownTo: "owner" });
    await start(f, "sam", { name: "Lego castle", shownTo: "owner" });
    expect(await lines(f)).toEqual(["Sam added the Project Lego castle", "Pat added the Project Paint the shed"]);
  });

  it("stops at a limit of the Owner's own, also when it is opened again", async () => {
    const f = await everybody();
    for (let i = 0; i < MAX_OPEN_PROJECTS; i++) await putProject(f, `p${i}`, { ownerId: f.ids.sam, shownTo: "owner" });
    const full = `One Member has at most ${MAX_OPEN_PROJECTS} open Projects. Finish or delete some first`;
    expect(await refusal(start(f, "sam"))).toBe(full);
    await start(f, "robin");
    await start(f, "pat");
    // One less makes room for one.
    const [first] = await projects(f.t);
    await f.as.sam.mutation(api.projects.finish, { projectId: first._id, finished: true });
    await start(f, "sam");
    // A Parent sees all that a Child has.
    for (const person of ["sam", "alex"] as const) expect(await refusal(f.as[person].mutation(api.projects.finish, { projectId: first._id, finished: false }))).toBe(full);
    // To say again what it is already is no change.
    expect(await f.as.sam.mutation(api.projects.finish, { projectId: (await projects(f.t))[1]._id, finished: false })).toEqual({ status: "applied" });
  });

  it("does not tell the other Parent by that limit how many one keeps", async () => {
    const f = await everybody();
    for (let i = 0; i < MAX_OPEN_PROJECTS; i++) await putProject(f, `p${i}`, { ownerId: f.ids.pat, shownTo: "owner" });
    const projectId = await putProject(f, "ended", { ownerId: f.ids.pat, shownTo: "parents", status: "finished", finishedAt: NOW });
    expect(await f.as.alex.mutation(api.projects.finish, { projectId, finished: false })).toEqual({ status: "applied" });
  });

  it("asked for by a Child at Suggest says what it holds and who sees it", async () => {
    const f = await everybody();
    await setAccess(f, "sam", "suggest");
    await f.as.sam.mutation(api.projects.add, PAINT);
    await f.as.sam.mutation(api.projects.add, { ...PAINT, name: "Lego", sections: [], shownTo: "owner" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Add the Project Paint the shed (sections “Buy, Do”, shown to everyone)", "Add the Project Lego (shown to the Parents only)"]);
    await approve(f);
    expect(await projects(f.t)).toMatchObject([{ name: "Paint the shed", ownerId: f.ids.sam }]);
    expect((await lines(f))[1]).toBe("Sam added the Project Paint the shed");
  });

  it("keeps the ids of its sections when they are renamed or moved, and gives a new one its own", async () => {
    const f = await everybody();
    const { _id, sections: [buy, act] } = await start(f, "pat");
    expect(await alter(f, "alex", _id, { name: "Shed", color: "red", sections: [{ id: act.id, name: "Paint" }, { name: "Check" }, { id: buy.id, name: "Buy" }, { id: buy.id, name: "Twice" }, { id: "never", name: "Never" }] })).toEqual({ status: "applied" });
    const now = await open(f, _id);
    expect(now).toMatchObject({ name: "Shed", color: "red", version: 2, shownTo: "everyone", owner: { name: "Pat" } });
    expect(now.sections.map((s) => s.name)).toEqual(["Paint", "Check", "Buy", "Twice", "Never"]);
    expect([now.sections[0].id, now.sections[2].id]).toEqual([act.id, buy.id]);
    expect(new Set(now.sections.map((s) => s.id)).size).toBe(5);
    expect(now.sections.map((s) => s.id)).not.toContain("never");
    // No line for it, as for a change of a Task.
    expect(await lines(f)).toEqual(["Pat added the Project Paint the shed"]);
  });

  it("is refused when somebody else changed it first, but not when a Task in it did", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat");
    const [pats, alexs] = [await edit(f, _id, { name: "Pat's" }), await edit(f, _id, { name: "Alex's" })];
    await add(f, "sam", { projectId: _id });
    await f.as.pat.mutation(api.projects.change, pats);
    expect(await refusal(f.as.alex.mutation(api.projects.change, alexs))).toBe("This Project changed since; look at it again");
  });

  it("asked for by a Child who does not own it says each thing that changes", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat");
    const taskId = await add(f, "pat", { projectId: _id });
    await alter(f, "sam", _id, { name: "Shed", color: "red", sections: [] });
    await alter(f, "sam", _id, {});
    await f.as.sam.mutation(api.projects.finish, { projectId: _id, finished: true });
    await f.as.sam.mutation(api.projects.finish, { projectId: _id, finished: false });
    await remove(f, "sam", _id);
    expect((await waiting(f)).map((p) => p.summary)).toEqual([
      "Change the Project Paint the shed: name Shed, color red, no sections",
      "Change the Project Paint the shed: nothing new",
      "Finish the Project Paint the shed",
      "Open the Project Paint the shed again",
      "Delete the Project Paint the shed with its 1 Task",
    ]);
    await approve(f);
    expect(await open(f, _id)).toMatchObject({ name: "Shed", color: "red", sections: [], version: 2 });
    expect(await refusal(approve(f))).toBe("This Project changed since; look at it again");
    // What they may ask for, the app offers as asking.
    expect(await open(f, _id, "sam")).toMatchObject({ change: "propose", show: "propose", finish: "propose", remove: "propose", mayChooseWhoSees: false, add: "allow" });
    expect(await open(f, _id, "alex")).toMatchObject({ change: "allow", show: "allow", finish: "allow", remove: "allow", mayChooseWhoSees: false });
    expect((await read(f, taskId)).project?.name).toBe("Shed");
  });
});

describe("who sees a Project", () => {
  it("is its Owner's to say, and a Parent's for a Child's", async () => {
    const f = await everybody();
    const pats = await start(f, "pat");
    expect(await refusal(alter(f, "alex", pats._id, { shownTo: "parents" }))).toBe("Only the Owner says who sees this Project");
    // What it is already is no choice.
    expect(await alter(f, "alex", pats._id, { shownTo: "everyone" })).toEqual({ status: "applied" });
    expect(await alter(f, "pat", pats._id, { shownTo: "parents" })).toEqual({ status: "applied" });
    expect(await refusal(open(f, pats._id, "sam"))).toBe(NO_SUCH_PROJECT);
    const sams = await start(f, "sam");
    expect(await refusal(alter(f, "robin", sams._id, { shownTo: "owner" }))).toBe("Only the Owner says who sees this Project");
    expect(await alter(f, "alex", sams._id, { shownTo: "owner" })).toEqual({ status: "applied" });
    expect(await refusal(open(f, sams._id, "robin"))).toBe(NO_SUCH_PROJECT);
    expect((await lines(f)).filter((line) => !/ added /.test(line))).toEqual([]);
  });

  it("changes only for as many Tasks as whoever changes it was told of", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat", { shownTo: "parents" });
    const told = await edit(f, _id, { shownTo: "everyone", tasks: 0 });
    // Alex reads that the Parents see it, while Pat still looks at the question.
    const present = await add(f, "alex", { projectId: _id, shownTo: "parents", title: "Hide the present" });
    const changed = "This Project changed since; look at it again";
    expect(await refusal(f.as.pat.mutation(api.projects.change, told))).toBe(changed);
    expect(await refusal(f.as.pat.mutation(api.projects.change, { ...told, tasks: undefined }))).toBe(changed);
    expect(await refusal(f.as.pat.mutation(api.projects.change, { ...told, tasks: 0.5 }))).toBe("tasks is a number");
    expect(await refusal(read(f, present, "sam"))).toBe(NO_SUCH_TASK);
    // No other change hangs on it.
    expect(await alter(f, "pat", _id, { name: "Shed" })).toEqual({ status: "applied" });
    expect(await f.as.pat.mutation(api.projects.change, { ...told, version: 2, ...(await toldOf(f, _id)) })).toEqual({ status: "applied" });
    // The same for a Parent's yes, which can come days later.
    const sams = await start(f, "sam", { shownTo: "owner" });
    await add(f, "pat", { projectId: sams._id, shownTo: "owner" });
    expect(await alter(f, "sam", sams._id, { shownTo: "everyone" })).toMatchObject({ status: "proposed" });
    const later = await add(f, "alex", { projectId: sams._id, shownTo: "owner", title: "Hide the present" });
    expect(await refusal(approve(f))).toBe(OTHER_TASKS);
    expect(await refusal(read(f, later, "robin"))).toBe(NO_SUCH_TASK);
  });

  it("tells a Parent to decline what was asked for other Tasks, and lets the Child ask again", async () => {
    const f = await everybody();
    const { _id } = await start(f, "sam", { shownTo: "owner" });
    const daily = { projectId: _id, shownTo: "owner", dueDay: TODAY, repeats: { every: "day", from: "due", timeZone: "UTC" } } as const;
    await add(f, "alex", daily);
    const asks = { show: async () => await alter(f, "sam", _id, { shownTo: "everyone" }), delete: async () => await remove(f, "sam", _id) };
    // One that waits since a version that said only how many: no page that is
    // loaded again makes a yes to it work.
    const fromBefore = async () =>
      await f.t.run(async (ctx) => {
        const { _id: asked, args } = (await ctx.db.query("proposals").order("desc").first())!;
        await ctx.db.patch("proposals", asked, { args: JSON.stringify({ ...JSON.parse(args), which: undefined }) });
      });
    const tickIt = async () => await f.as.sam.mutation(api.tasks.tick, { taskId: (await newest(f.t))._id, done: true });
    for (const ask of [asks.show, asks.delete]) {
      for (const meanwhile of [tickIt, fromBefore]) {
        expect(await ask()).toMatchObject({ status: "proposed" });
        await meanwhile();
        expect(await refusal(approve(f))).toBe(OTHER_TASKS);
        await approve(f, false);
      }
      expect(await ask()).toMatchObject({ status: "proposed" });
      expect(await refusal(approve(f))).toBe("no refusal");
    }
    expect(await projects(f.t)).toEqual([]);
  });

  it("changes only for the Tasks that whoever changes it was told of, also when there are as many others", async () => {
    const f = await everybody();
    const { _id } = await start(f, "sam", { shownTo: "owner" });
    const place = { projectId: _id, shownTo: "owner" as const };
    const first = await add(f, "alex", place);
    await add(f, "sam", place);
    // Sam asks. Before a Parent says yes, one Task goes and another one comes.
    expect(await alter(f, "sam", _id, { shownTo: "everyone" })).toMatchObject({ status: "proposed" });
    await f.as.alex.mutation(api.tasks.remove, { taskId: first, version: 1 });
    const present = await add(f, "alex", { ...place, title: "Hide the present" });
    const changed = "This Project changed since; look at it again";
    expect(await refusal(approve(f))).toBe(OTHER_TASKS);
    expect(await refusal(read(f, present, "robin"))).toBe(NO_SUCH_TASK);
    // The same for a page that was open meanwhile, and when one moves out and another in.
    const told = await edit(f, _id, { shownTo: "everyone" });
    await change(f, "alex", present, { projectId: null, shownTo: "parents" });
    await add(f, "alex", place);
    expect(await refusal(f.as.pat.mutation(api.projects.change, told))).toBe(changed);
    // A tick brings none in.
    const again = await edit(f, _id, { shownTo: "everyone" });
    await f.as.sam.mutation(api.tasks.tick, { taskId: (await newest(f.t))._id, done: true });
    expect(await f.as.pat.mutation(api.projects.change, again)).toEqual({ status: "applied" });
  });

  it("changes for no page of a version that said only how many Tasks, but where there are none", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat", { shownTo: "parents" });
    const old = async (over: Partial<ChangeProject>) => await f.as.pat.mutation(api.projects.change, { ...(await edit(f, _id, over)), which: undefined });
    expect(await old({ shownTo: "everyone" })).toEqual({ status: "applied" });
    await add(f, "pat", { projectId: _id });
    const updated = "The app was updated since. Load the page again, then ask for it once more";
    expect(await refusal(old({ shownTo: "parents" }))).toBe(updated);
    expect(await old({ name: "Shed" })).toEqual({ status: "applied" });
    expect(await refusal(f.as.pat.mutation(api.projects.remove, { projectId: _id, version: 3, tasks: 1 }))).toBe(updated);
  });

  it("is who sees each Task in it, at once, wider and narrower", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat", { shownTo: "owner" });
    const ids = [await add(f, "pat", { projectId: _id, shownTo: "owner", title: "One" }), await add(f, "pat", { projectId: _id, shownTo: "owner", title: "Two", assigneeId: f.ids.pat })];
    await f.as.pat.mutation(api.tasks.tick, { taskId: ids[0], done: true });
    const seenBy = async () => {
      const seen: Record<string, Person[]> = {};
      for (const id of ids) seen[(await read(f, id)).title] = [];
      for (const person of PEOPLE) {
        for (const id of ids) {
          const task = await read(f, id, person).catch(() => null);
          const { tasks, done } = await f.as[person].query(api.tasks.list, { whose: "everyone", limit: 50 });
          const mine = await f.as[person].query(api.tasks.list, { whose: "mine", limit: 50 });
          expect([person, id, [...tasks, ...done, ...mine.tasks, ...mine.done].some((row) => row._id === id)]).toEqual([person, id, task !== null]);
          if (task) seen[task.title].push(person);
        }
      }
      return seen;
    };
    for (const [shownTo, people] of [["owner", ["pat"]], ["everyone", [...PEOPLE]], ["parents", ["pat", "alex"]], ["owner", ["pat"]]] as const) {
      await alter(f, "pat", _id, { shownTo });
      expect([shownTo, await seenBy()]).toEqual([shownTo, { One: people, Two: people }]);
      expect((await read(f, ids[1])).shownTo).toBe(shownTo);
    }
    // No Task says anything of its own about it.
    expect((await all(f.t)).map((task) => task.shownTo)).toEqual([undefined, undefined]);
  });

  it("when fewer do, leaves nobody with a Task that they cannot see, and takes from nobody what they added", async () => {
    const f = await everybody();
    const { pat, alex, sam, robin } = f.ids;
    const { _id, sections: [buy] } = await start(f, "pat");
    const made: [Person, string | undefined][] = [["pat", sam], ["sam", sam], ["sam", undefined], ["robin", robin], ["alex", alex], ["pat", alex], ["pat", undefined], ["alex", undefined]];
    for (const [i, [person, assigneeId]] of made.entries()) await add(f, person, { title: `Number ${i}`, projectId: _id, sectionId: buy.id, assigneeId: assigneeId as Id<"members"> });
    const [ofSam] = (await all(f.t)).filter((task) => task.assigneeId === sam);
    await f.as.sam.mutation(api.tasks.tick, { taskId: ofSam._id, done: true });
    const now = async () => (await all(f.t)).map((task) => [task.ownerId, task.assigneeId, task.projectId === _id && task.sectionId === buy.id ? "in it" : [task.projectId, task.sectionId, task.shownTo], task.version]);
    const out = (shownTo: string) => [undefined, undefined, shownTo];
    await alter(f, "pat", _id, { shownTo: "parents" });
    const samsAndRobins = [
      [sam, sam, out("owner"), 2],
      [sam, undefined, out("owner"), 2],
      [robin, robin, out("owner"), 2],
    ];
    expect(await now()).toEqual([[pat, undefined, "in it", 2], ...samsAndRobins, [alex, alex, "in it", 1], [pat, alex, "in it", 1], [pat, undefined, "in it", 1], [alex, undefined, "in it", 1]]);
    expect(await counts(f, _id)).toEqual([4, 1]);
    await alter(f, "pat", _id, { shownTo: "owner" });
    expect(await now()).toEqual([[pat, undefined, "in it", 2], ...samsAndRobins, [alex, alex, out("parents"), 2], [pat, undefined, "in it", 2], [pat, undefined, "in it", 1], [alex, undefined, out("parents"), 2]]);
    expect(await counts(f, _id)).toEqual([2, 1]);
    // Each has what they added on their own list, and no word of the Project.
    for (const [person, mine] of [["alex", ["Number 4", "Number 7"]], ["sam", ["Number 1", "Number 2"]], ["robin", ["Number 3"]]] as const) {
      expect([person, await titles(f, person, "mine")]).toEqual([person, mine]);
      const { tasks } = await f.as[person].query(api.tasks.list, { whose: "mine", limit: 50 });
      expect(tasks.every((task) => task.project === undefined)).toBe(true);
    }
  });

  it("when fewer do, shows what leaves it to nobody who did not see it, with its notes, its steps and its tick", async () => {
    const f = await everybody();
    for (const [owner, was, will, author, seers] of [
      ["pat", "everyone", "owner", "alex", ["pat", "alex"]],
      ["pat", "everyone", "owner", "sam", ["pat", "alex", "sam"]],
      ["pat", "everyone", "parents", "sam", ["pat", "alex", "sam"]],
      ["pat", "parents", "owner", "alex", ["pat", "alex"]],
      ["sam", "everyone", "owner", "robin", ["pat", "alex", "robin"]],
    ] as const) {
      const { _id } = await start(f, owner, { shownTo: was });
      const taskId = await add(f, author, { title: "One", projectId: _id, shownTo: was, assigneeId: f.ids[author], dueDay: TODAY, notes: "By hand", subtasks: [{ title: "First" }] });
      const [step] = (await read(f, taskId, author)).subtasks;
      await f.as[author].mutation(api.tasks.tick, { taskId, subtaskId: step.id, done: true });
      await f.as[author].mutation(api.tasks.tick, { taskId, done: true });
      // A Parent may say so of a Child's, too.
      await alter(f, "pat", _id, { shownTo: will });
      for (const person of PEOPLE) {
        const task = await read(f, taskId, person).catch(() => null);
        expect([owner, was, will, author, person, task !== null]).toEqual([owner, was, will, author, person, (seers as readonly string[]).includes(person)]);
      }
      expect(await read(f, taskId, author)).toMatchObject({ title: "One", assignee: { _id: f.ids[author] }, dueDay: TODAY, notes: "By hand", subtasks: [{ title: "First", done: true }], isDone: true, change: "allow", mayChooseWhoSees: true });
    }
  });

  it("when fewer do, leaves a Task that goes out to whom it is for only when they see it there", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat");
    const [toAlex, toSam] = [await put(f, "one", { ownerId: f.ids.robin, projectId: _id, assigneeId: f.ids.alex }), await put(f, "two", { ownerId: f.ids.robin, projectId: _id, assigneeId: f.ids.sam })];
    await alter(f, "pat", _id, { shownTo: "owner" });
    expect([(await read(f, toAlex, "robin")).assignee?.name, (await read(f, toSam, "robin")).assignee]).toEqual(["Alex", undefined]);
  });

  it("when fewer do, takes nothing out for those who did not see it before", async () => {
    const f = await everybody();
    // A word of a later version, which shows the Project to its Owner alone.
    const _id = await putProject(f, "unknown", { ownerId: f.ids.pat, shownTo: "neighbors" });
    const sams = await put(f, "sams", { ownerId: f.ids.sam, projectId: _id });
    await alter(f, "pat", _id, { shownTo: "owner" });
    for (const person of ["alex", "sam", "robin"] as const) expect(await refusal(read(f, sams, person))).toBe(NO_SUCH_TASK);
    expect((await read(f, sams)).project?._id).toBe(_id);
  });

  it("when fewer do, is refused when somebody added one that would leave, and the two at once end alike", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat");
    await add(f, "sam", { projectId: _id });
    const told = await edit(f, _id, { shownTo: "owner" });
    const second = await add(f, "sam", { title: "Meanwhile", projectId: _id });
    expect(await refusal(f.as.pat.mutation(api.projects.change, told))).toBe("This Project changed since; look at it again");
    expect((await read(f, second)).project?._id).toBe(_id);
    const again = await edit(f, _id, { shownTo: "owner" });
    const both = await Promise.all([refusal(f.as.pat.mutation(api.projects.change, again)), refusal(f.as.sam.mutation(api.tasks.add, { ...MILK, projectId: _id }))]);
    // Whichever came first, the other one was refused.
    expect(both.filter((said) => said === "no refusal")).toHaveLength(1);
  });

  it("when fewer do, says so to a Parent whose Tasks left it, and names neither it nor them", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat");
    for (const person of ["alex", "alex", "sam", "pat"] as const) await add(f, person, { projectId: _id });
    const before = await lines(f);
    await alter(f, "pat", _id, { shownTo: "owner" });
    const said = await lines(f);
    // Sam reads no Activity, so a line would tell only the others.
    expect(said.slice(0, said.length - before.length)).toEqual(["Pat took 2 Tasks that Alex added out of a Project. Alex still has them"]);
  });

  it("when fewer do, tells the Parent who is asked which Tasks leave it", async () => {
    const f = await everybody();
    const { _id } = await start(f, "sam");
    for (const person of ["sam", "robin", "pat"] as const) await add(f, person, { projectId: _id });
    expect(await alter(f, "sam", _id, { shownTo: "owner" })).toMatchObject({ status: "proposed" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Project Paint the shed: shown to the Parents only with its 2 Tasks, without 1 Task that Robin added and keeps"]);
    await approve(f);
    expect(await titles(f, "robin", "mine")).toEqual(["Buy milk"]);
    expect(await counts(f, _id, "sam")).toEqual([2, 0]);
  });

  it("when fewer do, declines what they asked for about it and each Task in it, and of nobody else", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat");
    const taskId = await add(f, "pat", { projectId: _id });
    const own = await add(f, "sam", { title: "Mine" });
    const robins = await start(f, "robin", { name: "Lego" });
    await alter(f, "sam", _id, { name: "Sam's idea" });
    await change(f, "sam", taskId, { title: "Sam's idea" });
    await f.as.sam.mutation(api.tasks.add, { ...MILK, title: "Sam's idea", projectId: _id, assigneeId: f.ids.robin });
    await setAccess(f, "sam", "suggest");
    await change(f, "sam", own, { projectId: _id, shownTo: "everyone" });
    await change(f, "sam", own, { title: "Mine too" });
    await alter(f, "sam", robins._id, { name: "Duplo" });
    await alter(f, "pat", _id, { shownTo: "parents" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Task Mine: title Mine too", "Change the Project Lego: name Duplo"]);
  });

  it("when fewer do, declines what anyone asked for about a Task that leaves it, which is in another place now", async () => {
    const f = await everybody();
    const { _id } = await start(f, "sam");
    const robins = await add(f, "robin", { projectId: _id });
    const pats = await add(f, "pat", { projectId: _id });
    // Sam still sees the Project, and no longer this Task; Robin the other way.
    await change(f, "sam", robins, { title: "Sam's idea" });
    await change(f, "robin", robins, { title: "Robin's idea", assigneeId: f.ids.pat });
    await change(f, "sam", pats, { title: "Sam's other idea" });
    await alter(f, "pat", _id, { shownTo: "owner" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Task Buy milk: title Sam's other idea"]);
  });

  it("is a Child's to change alone only as long as no Task in it is someone else's", async () => {
    const f = await everybody();
    const { _id } = await start(f, "sam", { shownTo: "owner" });
    await add(f, "sam", { projectId: _id, shownTo: "owner", assigneeId: f.ids.sam });
    expect(await open(f, _id, "sam")).toMatchObject({ change: "allow", show: "allow", finish: "allow", remove: "allow", mayChooseWhoSees: true });
    expect(await alter(f, "sam", _id, { shownTo: "everyone" })).toEqual({ status: "applied" });
    const robins = await add(f, "robin", { projectId: _id });
    // A done one counts too.
    await f.as.robin.mutation(api.tasks.tick, { taskId: robins, done: true });
    expect(await open(f, _id, "sam")).toMatchObject({ change: "allow", show: "propose", finish: "allow", remove: "propose" });
    expect(await alter(f, "sam", _id, { name: "Lego" })).toEqual({ status: "applied" });
    expect(await alter(f, "sam", _id, { shownTo: "everyone", name: "Lego castle" })).toEqual({ status: "applied" });
    expect(await alter(f, "sam", _id, { shownTo: "owner" })).toMatchObject({ status: "proposed" });
    expect(await remove(f, "sam", _id)).toMatchObject({ status: "proposed" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Project Lego castle: shown to the Parents only with its 1 Task, without 1 Task that Robin added and keeps", "Delete the Project Lego castle with its 2 Tasks"]);
    await approve(f);
    expect(await refusal(open(f, _id, "robin"))).toBe(NO_SUCH_PROJECT);
    expect(await read(f, robins, "robin")).toMatchObject({ owner: { name: "Robin" }, doneBy: "Robin" });
    expect(await refusal(read(f, robins, "sam"))).toBe(NO_SUCH_TASK);
    // A Parent does it for them.
    await add(f, "alex", { projectId: _id, shownTo: "owner" });
    expect(await alter(f, "alex", _id, { shownTo: "parents" })).toEqual({ status: "applied" });
  });
});

describe("a Task in a Project", () => {
  it("goes in with its section, and is on the lists by whom it is for", async () => {
    const f = await everybody();
    const { _id, sections: [buy] } = await start(f, "pat");
    const taskId = await add(f, "sam", { projectId: _id, sectionId: buy.id });
    expect(await read(f, taskId, "sam")).toMatchObject({ project: { _id, name: "Paint the shed", color: "teal" }, sectionId: buy.id, shownTo: "everyone", owner: { name: "Sam" } });
    // For Anyone, it is on nobody's own list.
    expect([await titles(f, "sam", "mine"), await titles(f, "pat", "mine"), await titles(f, "robin")]).toEqual([[], [], ["Buy milk"]]);
    await change(f, "sam", taskId, { assigneeId: f.ids.sam });
    expect(await titles(f, "sam", "mine")).toEqual(["Buy milk"]);
    expect((await f.as.sam.query(api.tasks.list, { whose: "mine", limit: 5 })).tasks[0]).toMatchObject({ project: { name: "Paint the shed", color: "teal" }, sectionId: buy.id });
    expect(await open(f, _id, "robin")).toMatchObject({ openCount: 1, tasks: [{ title: "Buy milk", sectionId: buy.id }] });
    // A section without a Project says nothing.
    expect((await read(f, await add(f, "sam", { sectionId: buy.id }))).sectionId).toBeUndefined();
  });

  it("goes in only when the caller knows who sees the Project", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat", { shownTo: "parents" });
    const own = await add(f, "pat", { shownTo: "owner" });
    const asked = { ...(await form(f, own)), projectId: _id, shownTo: "parents" as const };
    // Pat widens it on another device, while the form is open.
    await alter(f, "pat", _id, { shownTo: "everyone" });
    expect(await refusal(f.as.pat.mutation(api.tasks.change, asked))).toBe(SHOWN_CHANGED);
    expect(await refusal(f.as.pat.mutation(api.tasks.add, { ...MILK, projectId: _id, shownTo: "parents" }))).toBe(SHOWN_CHANGED);
    expect(await refusal(f.as.pat.mutation(api.tasks.change, { ...asked, shownTo: undefined }))).toBe(SHOWN_CHANGED);
    expect(await refusal(read(f, own, "alex"))).toBe(NO_SUCH_TASK);
    expect(await f.as.pat.mutation(api.tasks.change, { ...asked, shownTo: "everyone" })).toEqual({ status: "applied" });
    expect((await read(f, own, "robin")).shownTo).toBe("everyone");
    // Once in, a form that still says what it was does not change it back.
    expect(await refusal(change(f, "pat", own, { shownTo: "parents" }))).toBe(SHOWN_CHANGED);
    expect(await counts(f, _id)).toEqual([1, 0]);
  });

  it("stays where it is when an app from before Projects saves it", async () => {
    const f = await everybody();
    const { _id, sections: [buy] } = await start(f, "pat");
    const taskId = await add(f, "pat", { projectId: _id, sectionId: buy.id });
    expect(await change(f, "alex", taskId, { title: "Buy paint" })).toEqual({ status: "applied" });
    expect(await read(f, taskId)).toMatchObject({ title: "Buy paint", project: { _id }, sectionId: buy.id });
    // One that names the Project says the section too.
    await change(f, "alex", taskId, { projectId: _id });
    expect((await read(f, taskId)).sectionId).toBeUndefined();
  });

  it("is moved to others' sight, or out of it, only by its Owner, and by a Parent for a Child's", async () => {
    const f = await everybody();
    const [everyones, parents, own] = [await start(f, "pat"), await start(f, "pat", { shownTo: "parents" }), await start(f, "alex", { shownTo: "owner" })];
    const pats = await add(f, "pat", { shownTo: "parents" });
    expect(await refusal(change(f, "alex", pats, { projectId: everyones._id, shownTo: "everyone" }))).toBe(ONLY_THE_OWNER);
    expect(await refusal(change(f, "alex", pats, { projectId: own._id, shownTo: "owner" }))).toBe(ONLY_THE_OWNER);
    // To where the same people see it, anyone who may change it may move it.
    expect(await change(f, "alex", pats, { projectId: parents._id, shownTo: "parents" })).toEqual({ status: "applied" });
    // Out of it, it has a word of its own again, which is the Owner's.
    expect(await refusal(change(f, "alex", pats, { projectId: null, shownTo: "parents" }))).toBe(ONLY_THE_OWNER);
    expect(await refusal(change(f, "pat", pats, { projectId: null }))).toBe("Say who sees this Task outside the Project");
    expect(await change(f, "pat", pats, { projectId: everyones._id, shownTo: "everyone" })).toEqual({ status: "applied" });
    expect(await change(f, "pat", pats, { projectId: null, shownTo: "owner" })).toEqual({ status: "applied" });
    expect(await read(f, pats)).toMatchObject({ shownTo: "owner", version: 4 });
    expect((await read(f, pats)).project).toBeUndefined();
    const sams = await add(f, "sam", { shownTo: "owner" });
    expect(await change(f, "alex", sams, { projectId: everyones._id, shownTo: "everyone" })).toEqual({ status: "applied" });
    expect(await refusal(change(f, "robin", sams, { projectId: null, shownTo: "everyone" }))).toBe(ONLY_THE_OWNER);
    expect(await change(f, "alex", sams, { projectId: null, shownTo: "owner" })).toEqual({ status: "applied" });
    expect(await Promise.all([everyones, parents, own].map(async ({ _id }) => (await projects(f.t)).find((p) => p._id === _id)?.openCount))).toEqual([0, 0, 0]);
  });

  it("does not go where whoever has it could not see it", async () => {
    const f = await everybody();
    const parents = await start(f, "pat", { shownTo: "parents" });
    const pats = await add(f, "pat", { assigneeId: f.ids.sam });
    const place = { projectId: parents._id, shownTo: "parents" as const };
    expect(await refusal(change(f, "pat", pats, place))).toBe("Sam could not see this Task. Show it to more people, or give it to someone else");
    expect(await refusal(f.as.pat.mutation(api.tasks.add, { ...MILK, ...place, assigneeId: f.ids.sam }))).toBe("Sam could not see this Task. Show it to more people, or give it to someone else");
    expect(await change(f, "pat", pats, { ...place, assigneeId: f.ids.alex })).toEqual({ status: "applied" });
    const sams = await add(f, "sam");
    expect(await refusal(change(f, "pat", sams, place))).toBe("Sam added this Task and could not see it in that Project");
  });

  it("declines, when it moves out of their sight, what others asked for about it", async () => {
    const f = await everybody();
    const [everyones, own] = [await start(f, "pat"), await start(f, "pat", { shownTo: "owner" })];
    const taskId = await add(f, "pat", { projectId: everyones._id });
    await change(f, "sam", taskId, { title: "Sam's idea" });
    await change(f, "pat", taskId, { projectId: own._id, shownTo: "owner" });
    expect(await waiting(f)).toEqual([]);
    expect((await lines(f)).filter((line) => line.includes("present"))).toEqual([]);
    // The same word for who sees it, but of another Owner: Sam sees one of the two.
    const [sams, pats] = [await start(f, "sam", { shownTo: "parents" }), await start(f, "pat", { shownTo: "parents" })];
    const inSams = await add(f, "pat", { projectId: sams._id, shownTo: "parents" });
    await change(f, "sam", inSams, { title: "Sam's idea" });
    expect(await waiting(f)).toHaveLength(1);
    await change(f, "pat", inSams, { projectId: pats._id, shownTo: "parents" });
    expect(await waiting(f)).toEqual([]);
  });

  it("asked for by a Child says where it goes and who sees it there", async () => {
    const f = await everybody();
    const { _id, sections: [buy] } = await start(f, "pat");
    const sams = await start(f, "sam", { name: "Lego", shownTo: "owner", sections: [] });
    await f.as.sam.mutation(api.tasks.add, { ...MILK, assigneeId: f.ids.robin, projectId: _id, sectionId: buy.id });
    await f.as.sam.mutation(api.tasks.add, { ...MILK, assigneeId: f.ids.pat, projectId: sams._id, shownTo: "owner" });
    const pats = await add(f, "pat");
    await change(f, "sam", pats, { projectId: _id, sectionId: buy.id, shownTo: "everyone" });
    // To another section of the Project that it is in.
    const inside = await put(f, "inside", { ownerId: f.ids.pat, projectId: _id });
    await change(f, "sam", inside, { projectId: _id, sectionId: buy.id });
    await setAccess(f, "sam", "suggest");
    const own = await put(f, "own", { ownerId: f.ids.sam, projectId: sams._id });
    await change(f, "sam", own, { projectId: null, shownTo: "everyone" });
    expect((await waiting(f)).map((p) => p.summary)).toEqual([
      "Add the Task Buy milk (for Robin, in the Project Paint the shed, under Buy)",
      "Add the Task Buy milk (for Pat, in the Project Lego, shown to the Parents only)",
      "Change the Task Buy milk: in the Project Paint the shed, under Buy",
      "Change the Task Title-of-inside: in the Project Paint the shed, under Buy",
      "Change the Task Title-of-own: in no Project, shown to everyone",
    ]);
    await f.as.pat.mutation(api.tasks.remove, { taskId: inside, version: 1 });
    await approve(f);
    expect(await open(f, _id)).toMatchObject({ openCount: 1, tasks: [{ title: "Buy milk", assignee: { name: "Robin" }, owner: { name: "Sam" } }] });
    expect((await lines(f))[1]).toBe("Sam gave Robin the Task Buy milk");
  });

  it("goes into no section that is gone, and the one who types is told so; one that was renamed takes it", async () => {
    const f = await everybody();
    const { _id, sections: [buy, act] } = await start(f, "pat");
    const [inBuy, inAct] = [await add(f, "sam", { projectId: _id, sectionId: buy.id }), await add(f, "sam", { projectId: _id, sectionId: act.id })];
    await f.as.sam.mutation(api.tasks.tick, { taskId: inBuy, done: true });
    const asked = await form(f, inBuy, { projectId: _id, sectionId: buy.id, title: "Buy paint" });
    await alter(f, "pat", _id, { sections: [{ id: act.id, name: "Paint it" }] });
    const gone = "That section is gone; pick another";
    expect(await refusal(f.as.sam.mutation(api.tasks.add, { ...MILK, projectId: _id, sectionId: buy.id }))).toBe(gone);
    // The Task that was in it is in none, a done one too, and says so to its open
    // form before anything about a version.
    expect((await read(f, inBuy)).sectionId).toBeUndefined();
    expect((await read(f, inAct)).sectionId).toBe(act.id);
    expect(await refusal(f.as.sam.mutation(api.tasks.change, asked))).toBe(gone);
    expect(await f.as.sam.mutation(api.tasks.change, { ...asked, sectionId: act.id })).toEqual({ status: "applied" });
    await add(f, "sam", { projectId: _id, sectionId: act.id });
    expect(await counts(f, _id)).toEqual([2, 1]);
  });

  it("is refused by a full Project, which counts apart from the Owner's own open ones", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat");
    const row: Row = { title: "x", ownerId: f.ids.pat, projectId: _id, status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: 1, version: 1 };
    await f.t.run(async (ctx) => {
      for (let i = 0; i < MAX_OPEN_IN_PROJECT; i++) await ctx.db.insert("tasks", row);
      const { projectId: _, ...loose } = row;
      for (let i = 1; i < MAX_OPEN_TASKS; i++) await ctx.db.insert("tasks", { ...loose, shownTo: "owner" });
      await ctx.db.patch("projects", _id, { openCount: MAX_OPEN_IN_PROJECT });
    });
    const full = `This Project has ${MAX_OPEN_IN_PROJECT} open Tasks, which is the most. Finish or delete some first`;
    const place = { projectId: _id, shownTo: "everyone" as const };
    // There is room for one more of Pat's own, for all of those in the Project.
    const own = await add(f, "pat");
    expect(await refusal(f.as.pat.mutation(api.tasks.add, MILK))).toBe(`Pat has ${MAX_OPEN_TASKS} open Tasks, which is the most. Finish or delete some first`);
    expect(await refusal(f.as.pat.mutation(api.tasks.add, { ...MILK, ...place }))).toBe(full);
    expect(await refusal(change(f, "pat", own, place))).toBe(full);
    // A done one still goes in, and can be opened there: an undo is never refused.
    await f.as.pat.mutation(api.tasks.tick, { taskId: own, done: true });
    expect(await change(f, "pat", own, place)).toEqual({ status: "applied" });
    expect(await f.as.pat.mutation(api.tasks.tick, { taskId: own, done: false })).toEqual({ status: "applied" });
    expect(await counts(f, _id)).toEqual([MAX_OPEN_IN_PROJECT + 1, 0]);
    // Nor does one come out when its Owner has no room for it.
    await add(f, "pat");
    expect(await refusal(change(f, "pat", own, { projectId: null, shownTo: "everyone" }))).toBe(`Pat has ${MAX_OPEN_TASKS} open Tasks, which is the most. Finish or delete some first`);
    // A done one takes no room, so it does.
    await f.as.pat.mutation(api.tasks.tick, { taskId: own, done: true });
    expect(await change(f, "pat", own, { projectId: null, shownTo: "everyone" })).toEqual({ status: "applied" });
    // The done ones count as well, up to what one change can write.
    await f.t.run(async (ctx) => await ctx.db.patch("projects", _id, { openCount: 0, doneCount: MAX_IN_PROJECT }));
    expect(await refusal(f.as.sam.mutation(api.tasks.add, { ...MILK, ...place }))).toBe(`This Project has ${MAX_IN_PROJECT} Tasks, which is the most. Start another one`);
  });
});

describe("a finished Project", () => {
  it("leaves the lists with its open Tasks, takes no new one, and comes back as it was", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat");
    const [first, second] = [await add(f, "pat", { projectId: _id, assigneeId: f.ids.sam }), await add(f, "pat", { projectId: _id, title: "Second", assigneeId: f.ids.sam })];
    await f.as.sam.mutation(api.tasks.tick, { taskId: first, done: true });
    const loose = await add(f, "sam", { title: "Loose" });
    expect(await f.as.alex.mutation(api.projects.finish, { projectId: _id, finished: true })).toEqual({ status: "applied" });
    vi.setSystemTime(NOW + 1000);
    // Twice is once.
    await f.as.pat.mutation(api.projects.finish, { projectId: _id, finished: true });
    expect(await open(f, _id)).toMatchObject({ isFinished: true, finishedAt: expect.toSatisfy((at: number) => at < NOW + 1000), openCount: 1, doneCount: 1, tasks: [{ title: "Second" }], done: [{ title: "Buy milk" }], version: 1 });
    expect((await f.as.pat.query(api.projects.list, {})).projects).toEqual([]);
    expect([await titles(f, "sam", "mine"), await titles(f, "sam")]).toEqual([["Loose"], ["Loose"]]);
    // What Sam did in it stays among what they did.
    expect((await f.as.sam.query(api.tasks.list, { whose: "mine", limit: 5 })).done).toMatchObject([{ title: "Buy milk", project: { name: "Paint the shed" } }]);
    const finished = "This Project is finished. Open it again first";
    expect(await refusal(f.as.pat.mutation(api.tasks.add, { ...MILK, projectId: _id }))).toBe(finished);
    expect(await refusal(change(f, "sam", loose, { projectId: _id, shownTo: "everyone" }))).toBe(finished);
    // A Task in it still opens, and can be ticked, changed and taken out.
    expect(await change(f, "pat", second, { title: "Second, better", projectId: _id })).toEqual({ status: "applied" });
    await f.as.sam.mutation(api.tasks.tick, { taskId: second, done: true });
    await f.as.sam.mutation(api.tasks.tick, { taskId: second, done: false });
    expect(await change(f, "pat", first, { projectId: null, shownTo: "everyone" })).toEqual({ status: "applied" });
    await f.as.alex.mutation(api.projects.finish, { projectId: _id, finished: false });
    const again = await open(f, _id);
    expect(again).toMatchObject({ isFinished: false, openCount: 1, doneCount: 0 });
    expect(again.finishedAt).toBeUndefined();
    expect(await titles(f, "sam", "mine")).toEqual(["Second, better", "Loose"]);
    expect((await lines(f)).filter((line) => line.includes("the Project"))).toEqual(["Alex opened the Project Paint the shed again", "Alex finished the Project Paint the shed", "Pat added the Project Paint the shed"]);
  });
});

describe("a deleted Project", () => {
  it("goes at once with all in it, declines what waits on it, and says how many Tasks went", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat");
    const [first] = [await add(f, "pat", { projectId: _id, notes: "Old", assigneeId: f.ids.sam }), await add(f, "sam", { projectId: _id })];
    const loose = await add(f, "pat", { title: "Loose", notes: "Kept" });
    await f.as.sam.mutation(api.tasks.tick, { taskId: first, done: true });
    await change(f, "robin", first, { title: "Robin's idea" });
    await alter(f, "robin", _id, { name: "Robin's idea" });
    await change(f, "robin", loose, { title: "Robin's idea" });
    expect(await remove(f, "alex", _id)).toEqual({ status: "applied" });
    // Before the cleaning up ran.
    for (const person of PEOPLE) {
      expect([person, await refusal(open(f, _id, person)), await refusal(read(f, first, person))]).toEqual([person, NO_SUCH_PROJECT, NO_SUCH_TASK]);
      const { tasks, done } = await f.as[person].query(api.tasks.list, { whose: "everyone", limit: 50 });
      expect([person, tasks.map((task) => task.title), done]).toEqual([person, ["Loose"], []]);
      expect((await f.as[person].query(api.tasks.list, { whose: "mine", limit: 50 })).done).toEqual([]);
    }
    expect(await refusal(f.as.pat.mutation(api.tasks.tick, { taskId: first, done: false }))).toBe(NO_SUCH_TASK);
    await settle(f.t);
    expect((await all(f.t)).map((task) => task.title)).toEqual(["Loose"]);
    expect((await f.t.run(async (ctx) => await ctx.db.query("taskDetails").collect())).map((d) => d.notes)).toEqual(["Kept"]);
    expect((await waiting(f)).map((p) => p.summary)).toEqual(["Change the Task Loose: title Robin's idea"]);
    expect((await lines(f))[0]).toBe("Alex deleted the Project Paint the shed with its 2 Tasks");
  });

  it("goes only with as many Tasks as whoever deletes it was told of", async () => {
    const f = await everybody();
    const { _id } = await start(f, "pat");
    const told = { projectId: _id, version: 1, tasks: 0 };
    await add(f, "sam", { projectId: _id });
    expect(await refusal(f.as.pat.mutation(api.projects.remove, told))).toBe("This Project changed since; look at it again");
    expect(await refusal(f.as.pat.mutation(api.projects.remove, { ...told, tasks: 1.5 }))).toBe("tasks is a number");
    // Nor when it is another one now than whoever deletes it was shown.
    await alter(f, "alex", _id, { name: "Paint the house" });
    expect(await refusal(f.as.pat.mutation(api.projects.remove, { ...told, tasks: 1 }))).toBe("This Project changed since; look at it again");
    // Nor another one in the place of the one that was named.
    const agreed = { projectId: _id, version: 2, ...(await toldOf(f, _id)) };
    await f.as.pat.mutation(api.tasks.remove, { taskId: (await newest(f.t))._id, version: 1 });
    await add(f, "sam", { projectId: _id, title: "Meanwhile" });
    expect(await refusal(f.as.pat.mutation(api.projects.remove, agreed))).toBe("This Project changed since; look at it again");
    expect((await newest(f.t)).title).toBe("Meanwhile");
    expect(await f.as.pat.mutation(api.projects.remove, { ...agreed, ...(await toldOf(f, _id)) })).toEqual({ status: "applied" });
    const empty = await start(f, "pat", { name: "Empty" });
    await remove(f, "pat", empty._id);
    expect((await lines(f))[0]).toBe("Pat deleted the Project Empty");
  });

  it("is a Child's own to delete, with what is theirs alone", async () => {
    const f = await everybody();
    const { _id } = await start(f, "sam", { shownTo: "owner" });
    const taskId = await add(f, "sam", { projectId: _id, shownTo: "owner" });
    await change(f, "pat", taskId, { assigneeId: f.ids.pat });
    // What somebody else has to do is not theirs alone.
    expect(await open(f, _id, "sam")).toMatchObject({ show: "propose", remove: "propose" });
    await change(f, "pat", taskId, { assigneeId: f.ids.sam });
    expect(await remove(f, "sam", _id)).toEqual({ status: "applied" });
    await settle(f.t);
    expect([await projects(f.t), await all(f.t)]).toEqual([[], []]);
  });

  it("is cleaned up in as many runs as it takes, and nothing cleans one up that is there", async () => {
    const f = await everybody();
    const [gone, there] = [await putProject(f, "gone", { ownerId: f.ids.pat, shownTo: "everyone" }), await putProject(f, "there", { ownerId: f.ids.pat, shownTo: "everyone" })];
    await f.t.run(async (ctx) => {
      const row: Row = { title: "x", ownerId: f.ids.pat, projectId: gone, status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: 1, version: 1 };
      for (let i = 0; i < 850; i++) await ctx.db.insert("tasks", { ...row, status: i % 2 ? "open" : "done" });
      await ctx.db.patch("projects", gone, { openCount: 425, doneCount: 425 });
    });
    await put(f, "kept", { ownerId: f.ids.pat, projectId: there });
    expect(await refusal(f.t.mutation(internal.projects.sweep, { projectId: there }))).toBe("This Project is still there: its Tasks stay");
    await remove(f, "pat", gone);
    await settle(f.t);
    expect((await all(f.t)).map((task) => task.title)).toEqual(["Title-of-kept"]);
    expect(await counts(f, there)).toEqual([1, 0]);
  });
});

describe("a Private Project", () => {
  it("leaves the other Parent no sign, whatever is done with it", async () => {
    const f = await everybody();
    const { as } = f;
    const seen = async () => await Promise.all([as.alex.query(api.activity.recent, {}), as.alex.query(api.proposals.pending, {}), as.alex.query(api.projects.list, {}), as.alex.query(api.projects.finished, { limit: 9 }), as.alex.query(api.tasks.list, { whose: "everyone", limit: 50 })]);
    const before = await seen();
    const { _id, sections: [buy] } = await start(f, "pat", { name: "A present", shownTo: "owner" });
    const place = { projectId: _id, shownTo: "owner" as const };
    const taskId = await add(f, "pat", { ...place, sectionId: buy.id, assigneeId: f.ids.pat });
    const loose = await add(f, "pat", { shownTo: "owner" });
    await change(f, "pat", loose, place);
    await as.pat.mutation(api.tasks.tick, { taskId, done: true });
    await alter(f, "pat", _id, { name: "A bike", sections: [] });
    for (const finished of [true, false]) await as.pat.mutation(api.projects.finish, { projectId: _id, finished });
    await as.pat.mutation(api.tasks.remove, { taskId, version: 1 });
    await remove(f, "pat", _id);
    await settle(f.t);
    expect(await seen()).toEqual(before);
  });
});

describe("the counts", () => {
  // Any change, by anyone, in any order, and some at the same moment. The seed is
  // printed with a failure.
  const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };

  it.each([1, 2, 3])("are right after 200 mixed changes, two at once included (%i)", async (seed) => {
    const f = await everybody();
    const next = random(seed);
    const one = <V,>(of: readonly V[]): V => of[Math.floor(next() * of.length)];
    const places = [await start(f, "pat"), await start(f, "alex", { shownTo: "parents" }), await start(f, "sam", { shownTo: "owner" }), await start(f, "pat", { shownTo: "owner" })].map((p) => p._id);
    const done: Record<string, number> = {};
    // As whoever, with what they see now. What is refused changes nothing.
    const act = async () => {
      const person = one(PEOPLE);
      const as = f.as[person];
      const [tasks, there] = [await all(f.t), await projects(f.t)];
      const [task, project, kind] = [one(tasks.length ? tasks : [undefined]), one(there), one(["add", "add", "add", "add", "add", "add", "tick", "tick", "tick", "move", "move", "move", "out", "delete", "show", "sections", "finish"] as const)];
      const place = { projectId: project._id, sectionId: one([undefined, ...project.sections.map((s) => s.id)]), shownTo: project.shownTo as AddTask["shownTo"] };
      const run = async (): Promise<unknown> => {
        if (kind === "add") return await as.mutation(api.tasks.add, { ...MILK, ...place, ...(next() < 0.3 && { assigneeId: f.ids[one(PEOPLE)] }) });
        if (kind === "show") return await alter(f, person, project._id, { shownTo: one(["owner", "parents", "everyone"] as const) });
        if (kind === "sections") return await alter(f, person, project._id, { sections: [...project.sections.slice(0, 1), { name: "New" }] });
        if (kind === "finish") return await as.mutation(api.projects.finish, { projectId: project._id, finished: project.status === "open" && next() < 0.5 });
        if (!task) return;
        if (kind === "tick") return await as.mutation(api.tasks.tick, { taskId: task._id, done: next() < 0.6 });
        if (kind === "move") return await change(f, person, task._id, place);
        if (kind === "out") return await change(f, person, task._id, { projectId: null, shownTo: "everyone" });
        return await as.mutation(api.tasks.remove, { taskId: task._id, version: task.version });
      };
      if ((await refusal(run())) === "no refusal") done[kind] = (done[kind] ?? 0) + 1;
    };
    for (let i = 0; i < 100; i++) {
      await Promise.all([act(), act()]);
      // What the Children asked for is approved, or declined when it is refused.
      if (i % 25 === 24) while ((await waiting(f)).length > 0) if ((await refusal(approve(f))) !== "no refusal") await approve(f, false);
    }
    // Each kind of change took place, so that this says something.
    expect(Object.keys(done).sort()).toEqual(["add", "delete", "finish", "move", "out", "sections", "show", "tick"]);
    const [tasks, there] = [await all(f.t), await projects(f.t)];
    expect(there.map((p) => p._id)).toEqual(places);
    for (const { _id, openCount, doneCount, sections, ownerId } of there) {
      const inIt = tasks.filter((task) => task.projectId === _id);
      expect([openCount, doneCount]).toEqual([inIt.filter((task) => task.status === "open").length, inIt.filter((task) => task.status === "done").length]);
      expect(inIt.every((task) => task.shownTo === undefined && (task.sectionId === undefined || sections.some((s) => s.id === task.sectionId)))).toBe(true);
      expect(ownerId).toBeDefined();
    }
    // And whoever has a Task can see it.
    for (const task of tasks) {
      for (const person of PEOPLE) if ([task.ownerId, task.assigneeId].includes(f.ids[person])) expect(await read(f, task._id, person)).toMatchObject({ title: "Buy milk" });
    }
    expect(tasks.filter((task) => task.projectId).length).toBeGreaterThan(5);
  });
});

// convex-test refuses here what Convex would.
describe("within what Convex lets one run read and write", () => {
  const MB = 1024 * 1024;
  // A Project of Pat's with so many Tasks, each as long as it can be, of letters
  // that take three bytes each.
  const full = async (count: number, hasDetails: boolean, by: Person = "sam") => {
    const f = await familyIn(convexTest({ schema, modules, transactionLimits: true }));
    const sections = Array.from({ length: MAX_SECTIONS }, (_, i) => ({ id: `s${i}`, name: `S${i}` }));
    const openCount = Math.min(count, MAX_OPEN_IN_PROJECT);
    const _id = await putProject(f, "full", { ownerId: f.ids.pat, shownTo: "everyone", sections, openCount, doneCount: count - openCount });
    const title = "あ".repeat(MAX_TASK_TITLE);
    const details = { notes: "あ".repeat(MAX_TASK_NOTES), subtasks: Array.from({ length: MAX_SUBTASKS }, (_, i) => ({ id: `t${i}`, title, done: false })) };
    for (let from = 0; from < count; from += 200) {
      await f.t.run(async (ctx) => {
        for (let i = from; i < Math.min(count, from + 200); i++) {
          const doneAt = i < openCount ? undefined : NOW - i;
          const taskId = await ctx.db.insert("tasks", {
            ...{ title, ownerId: f.ids[by], assigneeId: f.ids.robin, projectId: _id, sectionId: `s${i % MAX_SECTIONS}`, status: doneAt ? "done" : "open", doneAt },
            ...{ hasNotes: hasDetails, subtasksTotal: hasDetails ? MAX_SUBTASKS : 0, subtasksDone: 0, sortAt: sortAtOf({ doneAt }), version: 1 },
          });
          if (hasDetails) await ctx.db.insert("taskDetails", { taskId, ...details });
        }
      });
    }
    return { f, _id };
  };

  it("the largest Tasks of a deleted Project all go, well below the limit in each run", async () => {
    const { f, _id } = await full(TASKS_AT_ONCE + 50, true);
    await remove(f, "pat", _id);
    const { bytesRead } = await f.t.run(async (ctx) => {
      await sweepProject(ctx, _id);
      const used = await ctx.meta.getTransactionMetrics();
      expect((await ctx.db.query("tasks").collect()).length).toBe(50);
      return used;
    });
    expect(bytesRead.used).toBeLessThan(8 * MB);
    await settle(f.t);
    expect(await f.t.run(async (ctx) => [await ctx.db.query("tasks").first(), await ctx.db.query("taskDetails").first()].every((row) => row === null))).toBe(true);
  });

  it("a Project as full as it can be is read, shown to fewer, loses its sections, and is deleted", async () => {
    const { f, _id } = await full(MAX_IN_PROJECT, false);
    const used = await f.t.run(async (ctx) => {
      const member = (await ctx.db.get("members", f.ids.pat))!;
      await readProject(ctx, { kind: "member", member }, _id, 20);
      await listTasks(ctx, { kind: "member", member }, { whose: "everyone", limit: 100 });
      return (await ctx.meta.getTransactionMetrics()).bytesRead.used;
    });
    expect(used).toBeLessThan(1 * MB);
    expect(await alter(f, "pat", _id, { shownTo: "parents", sections: [] })).toEqual({ status: "applied" });
    const tasks = await f.t.run(async (ctx) => await ctx.db.query("tasks").collect());
    // All of them are Sam's, and were for Robin.
    expect(tasks.every((task: Doc<"tasks">) => task.ownerId === f.ids.sam && task.projectId === undefined && task.assigneeId === undefined && task.sectionId === undefined)).toBe(true);
    expect(await counts(f, _id)).toEqual([0, 0]);
  });

  it("a Project as full as it can be keeps its Owner's Tasks when it is shown to fewer, and is deleted with them", async () => {
    const { f, _id } = await full(MAX_IN_PROJECT, false, "pat");
    expect(await alter(f, "pat", _id, { shownTo: "parents", sections: [] })).toEqual({ status: "applied" });
    const tasks = await f.t.run(async (ctx) => await ctx.db.query("tasks").collect());
    expect(tasks.every((task: Doc<"tasks">) => task.projectId === _id && task.assigneeId === undefined && task.sectionId === undefined)).toBe(true);
    await remove(f, "pat", _id);
    await settle(f.t);
    expect(await all(f.t)).toHaveLength(0);
  });

  // A lower limit than that of Convex, for a test with fewer Tasks: less than what
  // is changed here in all, and more than one run may change.
  it("a Member leaves however much there is to give away, some at a time", async () => {
    const f = await familyIn(convexTest({ schema, modules, transactionLimits: { documentsWritten: 2800 } }));
    const { sam, pat, alex } = f.ids;
    const putMany = async (count: number, row: Partial<Row>) =>
      await f.t.run(async (ctx) => {
        for (let i = 0; i < count; i++) await ctx.db.insert("tasks", { title: "x", ownerId: sam, status: "done", doneAt: NOW + i, hasNotes: false, subtasksTotal: 0, subtasksDone: 0, sortAt: NOW + i, version: 1, ...row });
      });
    // Four Private Projects of Sam's, with what Alex added there.
    const own: Id<"projects">[] = [];
    for (let i = 0; i < 4; i++) {
      own.push(await putProject(f, `own${i}`, { ownerId: sam, shownTo: "owner", doneCount: 701 }));
      await putMany(700, { ownerId: alex, projectId: own[i] });
      await putMany(1, { projectId: own[i] });
    }
    const pats = await putProject(f, "pats", { ownerId: pat, shownTo: "everyone", doneCount: 800 });
    await putMany(800, { projectId: pats });
    await putMany(600, { shownTo: "everyone" });
    await putMany(600, { ownerId: pat, assigneeId: sam, shownTo: "everyone" });
    await putMany(1, { shownTo: "owner", assigneeId: sam });

    await f.as.pat.mutation(api.members.remove, { memberId: sam });
    const gone = async () => (await all(f.t)).filter((task) => task.ownerId === sam || task.assigneeId === sam);
    // Not all in one, and what waits is not seen by more than before.
    expect((await gone()).length).toBeGreaterThan(1000);
    expect(await f.t.run(async (ctx) => await ctx.db.get("members", sam))).toBeNull();
    expect((await f.as.alex.query(api.projects.list, {})).projects.map(({ name }) => name)).toEqual(["Name-of-pats"]);

    await settle(f.t);
    expect(await gone()).toEqual([]);
    const count = async (row: Partial<Row>) => (await all(f.t)).filter((task) => Object.entries(row).every(([key, value]) => task[key as keyof Row] === value)).length;
    expect(await all(f.t)).toHaveLength(4 * 700 + 800 + 600 + 600);
    expect(await count({ ownerId: alex, shownTo: "parents", projectId: undefined, version: 2 })).toBe(4 * 700);
    expect(await count({ ownerId: pat, projectId: pats, version: 2 })).toBe(800);
    expect(await count({ ownerId: pat, shownTo: "everyone", version: 2 })).toBe(600 + 600);
    expect((await projects(f.t)).map(({ _id }) => _id)).toEqual([pats]);
    expect((await lines(f)).filter((line) => line.startsWith("Pat took 700 Tasks that Alex added out of a Project"))).toHaveLength(4);
  }, 30_000);

  // Less than what is in the Projects, and more than one run may delete.
  it("a Parent leaves with however much somebody who is gone too added to their Private Projects", async () => {
    const f = await familyIn(convexTest({ schema, modules, transactionLimits: { documentsWritten: 280 } }));
    const { alex, robin } = f.ids;
    for (let i = 0; i < 3; i++) {
      const projectId = await putProject(f, `p${i}`, { ownerId: alex, shownTo: "owner", doneCount: 100 });
      for (let n = 0; n < 100; n++) await put(f, `t${i}-${n}`, { ownerId: robin, projectId, status: "done", doneAt: NOW });
    }
    await f.t.run(async (ctx) => await ctx.db.delete("members", robin));
    await f.as.pat.mutation(api.members.remove, { memberId: alex });
    await settle(f.t);
    expect([await all(f.t), await projects(f.t)]).toEqual([[], []]);
  });

  // As if they had brought in thousands of lists, and saved as many templates.
  it("a Member leaves however many keys are kept of theirs, and nobody else's go", async () => {
    const f = await familyIn(convexTest({ schema, modules, transactionLimits: { documentsWritten: 2 * KEYS_AT_ONCE + 10 } }));
    const { pat, alex } = f.ids;
    const putKeys = async (memberId: Id<"members">, from: number, to: number) =>
      await f.t.run(async (ctx) => {
        for (let i = from; i < to; i++) {
          await ctx.db.insert("taskImportKeys", { ownerId: memberId, key: `${i}` });
          await ctx.db.insert("projectTemplateUses", { memberId, key: `${i}`, status: "applied" });
        }
      });
    for (let i = 0; i < 2; i++) await putKeys(alex, i * KEYS_AT_ONCE, (i + 1) * KEYS_AT_ONCE);
    await putKeys(alex, 2 * KEYS_AT_ONCE, 2 * KEYS_AT_ONCE + 1);
    await putKeys(pat, 0, 1);
    const whose = async () =>
      await f.t.run(async (ctx) => [(await ctx.db.query("taskImportKeys").collect()).map((row) => row.ownerId), (await ctx.db.query("projectTemplateUses").collect()).map((row) => row.memberId)]);
    // Not of a Member who is there.
    await f.t.mutation(internal.members.forgetKeys, { memberId: alex });
    expect((await whose()).map((ids) => ids.length)).toEqual([2 * KEYS_AT_ONCE + 2, 2 * KEYS_AT_ONCE + 2]);
    await f.as.pat.mutation(api.members.remove, { memberId: alex });
    await settle(f.t);
    expect(await whose()).toEqual([[pat], [pat]]);
  });

  it("what a Member leaves goes to a Parent who is there when the one who removed them is gone too", async () => {
    const f = await everybody();
    const { sam, pat, alex } = f.ids;
    const shared = await putProject(f, "shared", { ownerId: sam, shownTo: "everyone" });
    await put(f, "in-shared", { ownerId: sam, projectId: shared });
    await put(f, "loose", { ownerId: sam, shownTo: "parents" });
    const rest = async () => void (await f.t.mutation(internal.members.releaseRest, { memberId: sam, role: "child", parentId: pat }));
    // Not of a Member who is there.
    await rest();
    expect((await all(f.t)).map((task) => task.ownerId)).toEqual([sam, sam]);
    await f.t.run(async (ctx) => {
      for (const id of [sam, pat]) await ctx.db.delete("members", id);
    });
    await rest();
    expect([...(await all(f.t)), ...(await projects(f.t))].map((row) => row.ownerId)).toEqual([alex, alex, alex]);
  });

  it("a Member leaves with more finished Projects than one run takes", async () => {
    const f = await everybody();
    const count = RELEASED_AT_ONCE / PROJECT_AS_TASKS + 5;
    for (let i = 0; i < count; i++) await putProject(f, `p${i}`, { ownerId: f.ids.sam, shownTo: "everyone", status: "finished", finishedAt: NOW + i });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    await settle(f.t);
    expect((await projects(f.t)).filter((project) => project.ownerId === f.ids.pat)).toHaveLength(count);
  });

  it("each Project that a Member added a Task to takes up room in a run, whatever is in it", async () => {
    const f = await everybody();
    for (let i = 0; i < 5; i++) await put(f, `t${i}`, { ownerId: f.ids.sam, projectId: await putProject(f, `p${i}`, { ownerId: f.ids.alex, shownTo: "everyone" }) });
    const left = await f.t.run(async (ctx) => {
      const [sam, pat] = [(await ctx.db.get("members", f.ids.sam))!, (await ctx.db.get("members", f.ids.pat))!];
      return await releaseTasksOf(ctx, sam, pat, 3 * PROJECT_AS_TASKS);
    });
    // Two Projects with a Task each, and no room for the Task of the third.
    expect(left).toBe(-2);
    expect((await all(f.t)).filter((task) => task.ownerId === f.ids.pat)).toHaveLength(2);
  });

  it("a Member who has as many Projects as they can leaves", async () => {
    const f = await familyIn(convexTest({ schema, modules, transactionLimits: true }));
    for (let i = 0; i < MAX_OPEN_PROJECTS; i++) {
      const projectId = await putProject(f, `p${i}`, { ownerId: f.ids.sam, shownTo: i % 2 ? "owner" : "everyone" });
      await put(f, `t${i}`, { ownerId: f.ids.sam, projectId, assigneeId: f.ids.sam });
    }
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    await settle(f.t);
    expect([(await projects(f.t)).length, (await all(f.t)).length]).toEqual([MAX_OPEN_PROJECTS / 2, MAX_OPEN_PROJECTS / 2]);
  });

  it("a Member who leaves takes their finished Private Projects along, and leaves the finished ones that others see", async () => {
    const f = await everybody();
    const finished = { ownerId: f.ids.sam, status: "finished", finishedAt: NOW };
    for (const shownTo of ["owner", "everyone"]) await put(f, shownTo, { ownerId: f.ids.sam, projectId: await putProject(f, shownTo, { ...finished, shownTo }) });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    await settle(f.t);
    expect((await projects(f.t)).map(({ name, ownerId, status }) => [name, ownerId, status])).toEqual([["Name-of-everyone", f.ids.pat, "finished"]]);
    expect((await all(f.t)).map(({ title, ownerId }) => [title, ownerId])).toEqual([["Title-of-everyone", f.ids.pat]]);
  });

  it("a Child who leaves takes along no Task that a Parent added to their Private Project", async () => {
    const f = await everybody();
    const { _id } = await start(f, "sam", { shownTo: "owner" });
    const place = { projectId: _id, shownTo: "owner" as const };
    const alexs = await add(f, "alex", { ...place, title: "Alex's", notes: "By hand", assigneeId: f.ids.sam });
    for (const person of ["sam", "pat"] as const) await add(f, person, { ...place, title: `Of ${person}` });
    const before = await lines(f);
    expect(await f.as.pat.query(api.tasks.thatGo, { memberId: f.ids.sam })).toEqual({ privateTasks: 1, privateProjects: 1, privateTemplates: 0 });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    await settle(f.t);
    expect((await all(f.t)).map((task) => [task.title, task.projectId, task.assigneeId, task.shownTo])).toEqual([["Alex's", undefined, undefined, "parents"], ["Of pat", undefined, undefined, "parents"]]);
    expect(await read(f, alexs, "alex")).toMatchObject({ owner: { name: "Alex" }, notes: "By hand" });
    const said = await lines(f);
    expect(said.slice(0, said.length - before.length)).toEqual(["Pat took 1 Task that Alex added out of a Project. Alex still has it"]);
  });

  // As between two runs of what somebody leaves who had thousands of Tasks.
  it("what somebody added there who has just left too goes to the Parent who removes the Child, and nothing else does", async () => {
    const f = await everybody();
    const { sam, pat, alex, robin } = f.ids;
    const [sams, robins] = [await putProject(f, "sams", { ownerId: sam, shownTo: "owner" }), await putProject(f, "robins", { ownerId: robin, shownTo: "owner" })];
    for (const [key, projectId] of [["in-sams", sams], ["in-robins", robins]] as const) await put(f, key, { ownerId: alex, projectId, assigneeId: pat });
    await put(f, "own", { ownerId: sam, projectId: sams });
    await put(f, "private", { ownerId: alex, shownTo: "owner" });
    await f.t.run(async (ctx) => await ctx.db.delete("members", alex));

    await f.as.pat.mutation(api.members.remove, { memberId: sam });
    await settle(f.t);
    expect((await all(f.t)).map(({ title, ownerId, projectId, shownTo, assigneeId }) => [title, ownerId, projectId, shownTo, assigneeId])).toEqual([
      ["Title-of-in-sams", pat, undefined, "parents", pat],
      ["Title-of-in-robins", alex, robins, undefined, pat],
      ["Title-of-private", alex, undefined, "owner", undefined],
    ]);
  });

  it("a Child who leaves while the rest of another one waits takes their own Private Tasks along, in a later run too", async () => {
    const f = await everybody();
    const { sam, alex, pat } = f.ids;
    const sams = await putProject(f, "sams", { ownerId: sam, shownTo: "owner" });
    await put(f, "own", { ownerId: sam, projectId: sams });
    await put(f, "alexs", { ownerId: alex, projectId: sams });
    await f.t.run(async (ctx) => {
      for (const id of [sam, alex]) await ctx.db.delete("members", id);
    });
    await f.t.mutation(internal.members.releaseRest, { memberId: sam, role: "child", parentId: pat });
    await settle(f.t);
    expect((await all(f.t)).map(({ title, ownerId }) => [title, ownerId])).toEqual([["Title-of-alexs", pat]]);
  });

  it("a Parent who leaves takes along what is in their Private Project, because no other Parent saw it", async () => {
    const f = await everybody();
    const { pat, alex, robin } = f.ids;
    await put(f, "robins", { ownerId: robin, projectId: await putProject(f, "alexs", { ownerId: alex, shownTo: "owner" }) });
    await f.t.run(async (ctx) => await ctx.db.delete("members", robin));
    await f.as.pat.mutation(api.members.remove, { memberId: alex });
    await settle(f.t);
    expect(await all(f.t)).toEqual([]);
    expect((await f.as.pat.query(api.members.list, {})).map(({ _id }) => _id)).toContain(pat);
  });

  // An open page asks again after every tick.
  it("a Child's own Project is read with no more reads for each done Task in it", async () => {
    const f = await everybody();
    const own = await putProject(f, "own", { ownerId: f.ids.sam, shownTo: "owner" });
    const reads = async () =>
      await f.t.run(async (ctx) => {
        const member = (await ctx.db.get("members", f.ids.sam))!;
        const at = (await ctx.meta.getTransactionMetrics()).documentsRead.used;
        expect(await readProject(ctx, { kind: "member", member }, own, 1)).toMatchObject({ remove: "allow" });
        return (await ctx.meta.getTransactionMetrics()).documentsRead.used - at;
      });
    const fill = async (count: number) => {
      for (let i = 0; i < count; i++) await put(f, `done${i}`, { ownerId: f.ids.sam, projectId: own, status: "done", doneAt: NOW });
    };
    await fill(3);
    const few = await reads();
    await fill(30);
    expect(await reads()).toBe(few);
  });

  // What goes with them is deleted right after, and what stays is read alone.
  it("a Member leaves with no more reads for each Task in their Private Projects", async () => {
    const readsToRemove = async (count: number) => {
      const f = await everybody();
      const [own, shared] = [await putProject(f, "own", { ownerId: f.ids.sam, shownTo: "owner" }), await putProject(f, "shared", { ownerId: f.ids.pat, shownTo: "everyone" })];
      await put(f, "stays", { ownerId: f.ids.sam, projectId: shared });
      for (let i = 0; i < count; i++) await put(f, `goes${i}`, { ownerId: f.ids.sam, projectId: own });
      const before = await f.t.run(async (ctx) => {
        const [sam, pat] = [(await ctx.db.get("members", f.ids.sam))!, (await ctx.db.get("members", f.ids.pat))!];
        const at = (await ctx.meta.getTransactionMetrics()).documentsRead.used;
        await releaseProjectsOf(ctx, sam, pat);
        await releaseTasksOf(ctx, sam, pat);
        return (await ctx.meta.getTransactionMetrics()).documentsRead.used - at;
      });
      await settle(f.t);
      expect((await all(f.t)).map((task) => [task.title, task.ownerId === f.ids.pat])).toEqual([["Title-of-stays", true]]);
      return before;
    };
    expect(await readsToRemove(30)).toBe(await readsToRemove(1));
  });

  it("a list of the newest finished Projects reads no more when there are more", async () => {
    const f = await everybody();
    const reads = async () =>
      await f.t.run(async (ctx) => {
        const member = (await ctx.db.get("members", f.ids.robin))!;
        const at = (await ctx.meta.getTransactionMetrics()).documentsRead.used;
        expect((await listFinished(ctx, { kind: "member", member }, 2)).projects).toHaveLength(2);
        return (await ctx.meta.getTransactionMetrics()).documentsRead.used - at;
      });
    const fill = async (count: number) => {
      for (let i = 0; i < count; i++) await putProject(f, `p${i}`, { ownerId: f.ids.pat, shownTo: "everyone", status: "finished", finishedAt: NOW });
    };
    await fill(4);
    const few = await reads();
    await fill(20);
    expect(await reads()).toBe(few);
  });

  it("a list of everyone's reads the first Task of each of many Projects, and not all of them", async () => {
    const f = await familyIn(convexTest({ schema, modules, transactionLimits: true }));
    const made: Id<"projects">[] = [];
    for (let i = 0; i < 100; i++) made.push(await putProject(f, `p${i}`, { ownerId: i % 2 ? f.ids.sam : f.ids.pat, shownTo: "everyone" }));
    await f.t.run(async (ctx) => {
      for (const [i, projectId] of made.entries()) {
        for (let n = 0; n < 20; n++) await ctx.db.insert("tasks", { title: `${i}-${n}`, ownerId: f.ids.pat, projectId, status: "open", hasNotes: false, subtasksTotal: 0, subtasksDone: 0, dueDay: n, sortAt: sortAtOf({ dueDay: n }), version: 1 });
      }
    });
    const [listed, metrics] = await f.t.run(async (ctx) => {
      const member = (await ctx.db.get("members", f.ids.robin))!;
      const { tasks } = await listTasks(ctx, { kind: "member", member }, { whose: "everyone", limit: 100 });
      return [tasks.map((task) => task.title), await ctx.meta.getTransactionMetrics()] as const;
    });
    expect(listed).toEqual(made.map((_, i) => `${i}-0`));
    // The Projects, the 100 Tasks, and at most one more of each; and for each of
    // the 100 whether it repeats.
    expect(metrics.documentsRead.used).toBeLessThan(330);
    expect(metrics.databaseQueries.used).toBeLessThan(350);
  });
});
