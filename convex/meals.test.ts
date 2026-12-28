// Every public function of the Meal Plan and the Wishes, called by every kind of caller. A
// new function is added to CALLS, or the first test here fails. All of it is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS, type AccessLevel } from "./lib/accessRules";
import { KEPT_DAYS, MAX_DAYS_AHEAD, MAX_WISHES, PLAN_DAYS, SLOTS, type Food } from "./lib/mealRules";
import { addWish, changeMeal, MEAL_CHANGED, moveMeal, NO_SUCH_MEAL, NO_SUCH_WISH, PLANNED_SINCE, planMeal, readDinner, readNeeds, readPlan, readWishes, type ChangeMeal, type MoveMeal, type PlanMeal } from "./lib/meals";
import { applyOrPropose } from "./lib/proposals";
import { NO_SUCH_RECIPE } from "./lib/recipes";
import { describeActivity } from "../src/lib/activity";
import { everybody, NOBODY, NOW, refusal, TODAY, type As, type Family, type Person } from "./test.tasks";
import { newTest } from "./test.setup";

// Monday, January 4, 2027, which is the day of these tests.
const [MON, TUE, WED, THU] = [TODAY, TODAY + 1, TODAY + 2, TODAY + 3];
const say = (words: string): Food => ({ kind: "words", words });

const put = async ({ t }: Pick<Family, "t">, over: Partial<Doc<"meals">>): Promise<Id<"meals">> =>
  await t.run(async (ctx) => await ctx.db.insert("meals", { day: MON, slot: "dinner", kind: "words", words: "Stew-word", version: 1, ...over }));
const wishFor = async ({ t }: Pick<Family, "t">, memberId: Id<"members">, over: Partial<Doc<"mealWishes">> = {}): Promise<Id<"mealWishes">> =>
  await t.run(async (ctx) => await ctx.db.insert("mealWishes", { memberId, kind: "words", words: "Pizza-word", ...over }));

// Pat's stew is on Monday and Alex's tacos, a Recipe, on Tuesday. Sam wishes for pizza.
async function family() {
  const f = await everybody();
  const { recipeId } = await f.as.alex.mutation(api.recipes.add, { name: "Tacos-word" });
  const stew = await put(f, { plannedBy: f.ids.pat });
  const tacos = await put(f, { day: TUE, kind: "recipe", words: undefined, recipeId, plannedBy: f.ids.alex });
  return { ...f, recipeId: recipeId!, meals: { stew, tacos, pizza: await wishFor(f, f.ids.sam) } };
}
type Food_ = Awaited<ReturnType<typeof family>>;
type Meals = Food_["meals"];

const setAccess = async (f: Family, subject: { kind: "member" | "agent"; memberId: Id<"members"> } | { kind: "familyAgent" }, level: AccessLevel) => await f.as.pat.mutation(api.access.set, { subject, area: "food", level });
const waiting = async (f: Family) => (await f.as.pat.query(api.proposals.pending, {})).entries;
const decide = async (f: Family, summary: string, approve = true) => await f.as.pat.mutation(api.proposals.decide, { proposalId: (await waiting(f)).find((p) => p.summary === summary)!._id, approve });
const plan = async (f: Family, day: number, food: Food, over: Partial<PlanMeal> = {}, who: Person = "pat") => await f.as[who].mutation(api.meals.plan, { day, slot: "dinner", food, ...over });
const change = async (f: Family, args: ChangeMeal, who: Person = "pat") => await f.as[who].mutation(api.meals.change, args);
const move = async (f: Family, args: Omit<MoveMeal, "slot"> & Partial<MoveMeal>, who: Person = "pat") => await f.as[who].mutation(api.meals.move, { slot: "dinner", ...args });
const planOf = async (f: Family, who: Person = "pat", first = MON) => await f.as[who].query(api.meals.days, { first });
// "0 dinner Stew-word", by the days from Monday on.
const lookOf = async (f: Family) => (await planOf(f)).meals.map(({ day, slot, name }) => `${day - MON} ${slot} ${name}`);
// With what it does not have named, because Convex leaves that out.
type Shown = Awaited<ReturnType<typeof planOf>>["meals"][number];
const mealOn = async (f: Family, day: number): Promise<Shown> => ({ ...{ recipeId: undefined, servings: undefined, plannedBy: undefined }, ...(await planOf(f)).meals.find((meal) => meal.day === day)! });
const wishesOf = async (f: Family) => (await f.as.pat.query(api.meals.wishes, {})).wishes.map(({ name, by }) => `${by?.name}: ${name}`);
const lines = async (f: Family) => (await f.as.alex.query(api.activity.recent, {})).filter((e) => e.area === "food" && e.action === "food.changed").map((e) => describeActivity(e));
const everything = async (f: Pick<Family, "t">) =>
  JSON.stringify(await f.t.run(async (ctx) => [await ctx.db.query("meals").collect(), await ctx.db.query("mealWishes").collect(), await ctx.db.query("proposals").collect(), await ctx.db.query("activity").collect()]));
const asAgent = async <T>(f: Family, memberId: Id<"members"> | null, run: (ctx: MutationCtx, caller: Caller) => Promise<T>) =>
  await f.t.run(async (ctx) => await run(ctx, memberId ? { kind: "agent", member: (await ctx.db.get("members", memberId))! } : { kind: "familyAgent" }));

// --- Every function, for every caller. ------------------------------------------

type Call = {
  // As the app calls it, and what it does for any caller, an Agent too.
  call: (as: As, meals: Meals) => Promise<unknown>;
  core: (ctx: MutationCtx, caller: Caller, meals: Meals) => Promise<unknown>;
  // What a Parent and a Child at Act get, what a Parent's and a Child's Agent and
  // the Family Agent get at Act, and what anyone gets at Suggest, at See and at Off.
  parent: string;
  child: string;
  parentsAgent: string;
  childsAgent: string;
  familyAgent: string;
  suggest: string;
  see: string;
  off?: string;
  // The Family Agent at Suggest, where that is not what the others get.
  familyAgentSuggest?: string;
};
const NO_CHANGES = "refused: Access to Food is See: no changes";
const NO_ACCESS = "refused: No Access to Food";
const NO_MEMBER = "refused: Only a Member has Wishes";
const READ = { parent: "read", child: "read", parentsAgent: "read", childsAgent: "read", familyAgent: "read", suggest: "read", see: "read" };
// Of a Meal that is planned, and of a Wish that is Sam's.
const PLANNED = { parent: "applied", child: "proposed", parentsAgent: "proposed", childsAgent: "proposed", familyAgent: "proposed", suggest: "proposed", see: NO_CHANGES };

const FILL: PlanMeal = { day: WED, slot: "dinner", food: say("Curry-word") };
const CALLS: Record<string, Call> = {
  "days": { call: (as) => as.query(api.meals.days, { first: MON }), core: (ctx, caller) => readPlan(ctx, caller, MON), ...READ },
  "needs": { call: (as) => as.query(api.meals.needs, { first: MON }), core: (ctx, caller) => readNeeds(ctx, caller, MON), ...READ },
  // Home asks for it whoever looks.
  "dinner": { call: (as) => as.query(api.meals.dinner, { day: MON }), core: (ctx, caller) => readDinner(ctx, caller, MON), ...READ, off: "nothing" },
  "plan": {
    call: (as) => as.mutation(api.meals.plan, FILL),
    core: (ctx, caller) => planMeal(ctx, caller, FILL),
    ...{ parent: "applied", child: "proposed", parentsAgent: "applied", childsAgent: "proposed", familyAgent: "applied", suggest: "proposed", see: NO_CHANGES },
  },
  "change, the food": {
    call: (as, { stew }) => as.mutation(api.meals.change, { mealId: stew, version: 1, food: say("Curry-word") }),
    core: (ctx, caller, { stew }) => changeMeal(ctx, caller, { mealId: stew, version: 1, food: say("Curry-word") }),
    ...PLANNED,
  },
  "change, who eats": {
    call: (as, { stew }) => as.mutation(api.meals.change, { mealId: stew, version: 1, who: { servings: 6 } }),
    core: (ctx, caller, { stew }) => changeMeal(ctx, caller, { mealId: stew, version: 1, who: { servings: 6 } }),
    ...PLANNED,
  },
  "move": {
    call: (as, { stew }) => as.mutation(api.meals.move, { mealId: stew, version: 1, day: WED, slot: "dinner" }),
    core: (ctx, caller, { stew }) => moveMeal(ctx, caller, { mealId: stew, version: 1, day: WED, slot: "dinner" }),
    ...PLANNED,
  },
  "takeOff": {
    call: (as, { stew }) => as.mutation(api.meals.takeOff, { mealId: stew, version: 1 }),
    core: (ctx, caller, { stew }) => applyOrPropose(ctx, caller, "meal.takeOff", { mealId: stew, version: 1 }),
    ...PLANNED,
  },
  "wishes": { call: (as) => as.query(api.meals.wishes, {}), core: (ctx, caller) => readWishes(ctx, caller), ...READ },
  "wish": {
    call: (as) => as.mutation(api.meals.wish, say("Curry-word")),
    core: (ctx, caller) => addWish(ctx, caller, say("Curry-word")),
    ...{ parent: "applied", child: "applied", parentsAgent: "applied", childsAgent: "applied", familyAgent: NO_MEMBER, suggest: "proposed", see: NO_CHANGES, familyAgentSuggest: NO_MEMBER },
  },
  "takeBackWish, Sam's": {
    call: (as, { pizza }) => as.mutation(api.meals.takeBackWish, { wishId: pizza }),
    core: (ctx, caller, { pizza }) => applyOrPropose(ctx, caller, "wish.takeBack", { wishId: pizza }),
    ...PLANNED,
    child: "applied",
  },
};

const said = async (run: Promise<unknown>): Promise<string> => {
  try {
    const answer = (await run) as { status?: string } | null;
    return answer === null ? "nothing" : (answer.status ?? "read");
  } catch (err) {
    return `refused: ${await refusal(Promise.reject(err))}`;
  }
};

const modules = import.meta.glob<Record<string, unknown>>("./meals.ts", { eager: true });
type Registered = { isPublic?: boolean; isInternal?: boolean; exportArgs: () => string; exportReturns: () => string };
const functions = Object.entries(modules["./meals.ts"]).filter(([, f]) => (f as Registered).isPublic || (f as Registered).isInternal) as [string, Registered][];

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  // Whatever a test did: no log holds a word of a Meal.
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/-word/i);
  vi.useRealTimers();
});

describe("every function of the Meal Plan", () => {
  it("is in the table above, and is public", () => {
    expect(functions.map(([name]) => name).sort()).toEqual([...new Set(Object.keys(CALLS).map((name) => name.split(",")[0]))].sort());
    expect(functions.filter(([, f]) => !f.isPublic)).toEqual([]);
  });

  // Convex puts the whole value in the log when a validator refuses it.
  it("gives Convex nothing of a Meal to check, going in or out", () => {
    for (const [name, f] of functions) {
      expect([name, f.exportReturns()]).toEqual([name, "null"]);
      const args = JSON.parse(f.exportArgs()) as { type: string; value?: object };
      if (args.type !== "any") expect([name, Object.keys(args.value!).filter((arg) => !["first", "day", "mealId", "wishId", "version"].includes(arg))]).toEqual([name, []]);
    }
  });

  for (const [name, fn] of Object.entries(CALLS)) {
    describe(name, () => {
      it("does its part for each Member at Act", async () => {
        for (const [person, expected] of [["pat", fn.parent], ["alex", fn.parent], ["sam", fn.child]] as const) {
          const f = await family();
          expect([person, await said(fn.call(f.as[person], f.meals))]).toEqual([person, expected]);
        }
      });

      it("gives a Child what their Access is", async () => {
        for (const [level, expected] of [["off", fn.off ?? NO_ACCESS], ["see", fn.see], ["suggest", fn.suggest]] as const) {
          const f = await family();
          await setAccess(f, { kind: "member", memberId: f.ids.sam }, level);
          const before = await everything(f);
          expect([level, await said(fn.call(f.as.sam, f.meals))]).toEqual([level, expected]);
          if (expected !== "proposed") expect(await everything(f)).toBe(before);
        }
      });

      it("does nothing for a removed Member, a stranger or someone signed out", async () => {
        const f = await family();
        const before = await everything(f);
        for (const who of NOBODY) expect([who, await said(fn.call(f.as[who], f.meals))]).toEqual([who, "refused: Not signed in, or not a Member of this Family"]);
        expect(await everything(f)).toBe(before);
      });

      it("does nothing for an Agent until a Parent gives it Access, and then what the level says", async () => {
        for (const kind of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
          for (const level of ["none", ...ACCESS_LEVELS] as const) {
            const f = await family();
            const memberId = kind === "parentsAgent" ? f.ids.pat : f.ids.sam;
            if (level !== "none") await setAccess(f, kind === "familyAgent" ? { kind } : { kind: "agent", memberId }, level);
            const before = await everything(f);
            const asked = asAgent(f, kind === "familyAgent" ? null : memberId, async (ctx, caller) => await fn.core(ctx, caller, f.meals));
            const suggest = (kind === "familyAgent" && fn.familyAgentSuggest) || fn.suggest;
            const expected = level === "none" || level === "off" ? (fn.off ?? NO_ACCESS) : level === "act" ? fn[kind] : level === "see" ? fn.see : suggest;
            expect([kind, level, await said(asked)]).toEqual([kind, level, expected]);
            if (!["applied", "proposed"].includes(expected)) expect(await everything(f)).toBe(before);
          }
        }
      });
    });
  }

  it("refuses alike an id that is none, one of another table and one of what is no more", async () => {
    const f = await family();
    await f.as.pat.mutation(api.meals.takeOff, { mealId: f.meals.stew, version: 1 });
    await f.as.sam.mutation(api.meals.takeBackWish, { wishId: f.meals.pizza });
    for (const mealId of ["no such id", f.ids.pat, f.meals.stew]) {
      expect(await refusal(change(f, { mealId, version: 1, who: {} }))).toBe(NO_SUCH_MEAL);
      expect(await refusal(move(f, { mealId, version: 1, day: WED }))).toBe(NO_SUCH_MEAL);
      expect(await refusal(f.as.pat.mutation(api.meals.takeOff, { mealId, version: 1 }))).toBe(NO_SUCH_MEAL);
    }
    for (const wishId of ["no such id", f.ids.pat, f.meals.pizza]) expect(await refusal(f.as.pat.mutation(api.meals.takeBackWish, { wishId }))).toBe(NO_SUCH_WISH);
    for (const recipeId of ["no such id", f.ids.pat]) {
      expect(await refusal(plan(f, WED, { kind: "recipe", recipeId }))).toBe(NO_SUCH_RECIPE);
      expect(await refusal(f.as.sam.mutation(api.meals.wish, { kind: "recipe", recipeId }))).toBe(NO_SUCH_RECIPE);
    }
    for (const id of ["no such id", f.recipeId]) expect(await refusal(plan(f, WED, say("Soup"), { who: { eaters: [id] } }))).toBe("Choose Members of the Family");
  });

  it("never repeats what was sent, whatever is wrong with it", async () => {
    const f = await family();
    const before = await everything(f);
    const wrong = [[], {}, { food: "Pie" }, { food: { kind: "Pie" } }, { food: { kind: "words", words: ["Pie"] } }, { food: { kind: "words", words: "Pie".repeat(50) } }, { food: say("Pie"), day: "Pie" }, { food: say("Pie"), slot: "Pie" }, { food: say("Pie"), who: { servings: "Pie" } }];
    for (const args of wrong) {
      expect(await refusal(f.as.pat.mutation(api.meals.plan, (Array.isArray(args) ? args : { day: WED, slot: "dinner", ...args }) as never))).not.toMatch(/pie|no refusal/i);
      expect(await refusal(f.as.pat.mutation(api.meals.wish, args as never))).not.toMatch(/pie|no refusal/i);
      expect(await refusal(f.as.pat.mutation(api.meals.change, args as never))).not.toMatch(/pie|no refusal/i);
      expect(await refusal(f.as.pat.mutation(api.meals.move, args as never))).not.toMatch(/pie|no refusal/i);
    }
    expect(await refusal(change(f, { mealId: f.meals.stew, version: 1 }))).toBe("Say what changes: the food, or who eats");
    for (const first of [-1, 1.5]) expect(await refusal(planOf(f, "pat", first))).toBe("A plan starts on a day, by its number");
    expect(await refusal(f.as.pat.query(api.meals.needs, { first: 1.5 }))).toBe("A plan starts on a day, by its number");
    expect(await refusal(f.as.pat.query(api.meals.dinner, { day: 1.5 }))).toBe("Dinner is on a day, by its number");
    expect(await everything(f)).toBe(before);
  });
});

// --- What the Family does. -------------------------------------------------------

describe("the plan", () => {
  it("shows two weeks to everyone with Access, with who planned what and what the reader may do", async () => {
    const f = await family();
    await put(f, { day: MON + PLAN_DAYS - 1, slot: "lunch", kind: "eatingOut", words: undefined, eaters: [f.ids.sam], servings: 2, wishedBy: [f.ids.robin], byAgent: true });
    await put(f, { day: MON + PLAN_DAYS });
    await put(f, { day: MON - 1 });
    const { meals, ...may } = await planOf(f, "sam");
    expect(may).toEqual({ plan: "propose", change: "propose", takeOff: "propose", mayList: true });
    const none = { recipeId: undefined, eaters: [], servings: undefined, wishedBy: [], byAgent: false, isListed: false };
    expect(meals.map(({ _id, ...meal }) => meal)).toEqual([
      { ...none, version: 1, day: MON, slot: "dinner", kind: "words", name: "Stew-word", plannedBy: { _id: f.ids.pat, name: "Pat" } },
      { ...none, version: 1, day: TUE, slot: "dinner", kind: "recipe", name: "Tacos-word", recipeId: f.recipeId, plannedBy: { _id: f.ids.alex, name: "Alex" } },
      { ...none, version: 1, day: MON + PLAN_DAYS - 1, slot: "lunch", kind: "eatingOut", name: "Eating out", eaters: [{ _id: f.ids.sam, name: "Sam" }], servings: 2, wishedBy: [{ _id: f.ids.robin, name: "Robin" }], plannedBy: undefined, byAgent: true },
    ]);
    const { meals: _, ...parents } = await planOf(f, "alex");
    expect(parents).toEqual({ plan: "allow", change: "allow", takeOff: "allow", mayList: true });
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "see");
    expect(await planOf(f, "sam")).toMatchObject({ plan: "refuse", change: "refuse", takeOff: "refuse", mayList: false });
    // An Agent fills what is empty, and asks for the rest.
    await setAccess(f, { kind: "agent", memberId: f.ids.pat }, "act");
    expect(await asAgent(f, f.ids.pat, async (ctx, caller) => await readPlan(ctx, caller, MON))).toMatchObject({ plan: "allow", change: "propose", takeOff: "propose" });
  });

  it("keeps a new Meal with who eats it, for how many, and who planned it", async () => {
    const f = await family();
    const { status, meal } = await plan(f, WED, say(" Soup  and bread "), { slot: "lunch", who: { eaters: [f.ids.sam, f.ids.pat], servings: 5 } }, "alex");
    expect([status, meal?.version]).toEqual(["applied", 1]);
    expect(await mealOn(f, WED)).toMatchObject({ _id: meal!.mealId, slot: "lunch", kind: "words", name: "Soup and bread", eaters: [{ name: "Sam" }, { name: "Pat" }], servings: 5, plannedBy: { name: "Alex" }, byAgent: false });
    // A person's own word says itself who planned it.
    expect(await lines(f)).toEqual([]);
  });

  it("takes words that are the name of a Recipe as that Recipe, on the plan and as a Wish", async () => {
    const f = await family();
    await plan(f, WED, say("TACOS-word"));
    expect(await mealOn(f, WED)).toMatchObject({ kind: "recipe", recipeId: f.recipeId, name: "Tacos-word" });
    await f.as.robin.mutation(api.meals.wish, say("tacos-word"));
    expect((await f.as.pat.query(api.meals.wishes, {})).wishes.at(-1)).toMatchObject({ kind: "recipe", recipeId: f.recipeId });
  });

  it("has one Meal in a slot: the second of two people hears it, and nothing is written over", async () => {
    const f = await family();
    const answers = await Promise.all([said(plan(f, WED, say("Curry"))), said(plan(f, WED, say("Pasta"), {}, "alex"))]);
    expect(answers).toEqual(["applied", `refused: ${PLANNED_SINCE}`]);
    expect(await lookOf(f)).toEqual(["0 dinner Stew-word", "1 dinner Tacos-word", "2 dinner Curry"]);
    // The same food is what they both wanted, and the first one's stays as it is.
    const first = await mealOn(f, WED);
    // Alex gets no way to take back what Pat planned.
    expect(await plan(f, WED, say("curry"), {}, "alex")).toEqual({ status: "applied" });
    expect(await refusal(plan(f, WED, say("curry"), { who: { servings: 9 } }, "alex"))).toBe(PLANNED_SINCE);
    expect(await mealOn(f, WED)).toEqual({ ...first, version: 2 });
    // Breakfast and lunch are other Meals of the day.
    for (const slot of ["breakfast", "lunch"] as const) await plan(f, WED, say("Toast"), { slot });
    expect(await lookOf(f)).toHaveLength(5);
  });

  // Each way in which somebody wants the Curry that Pat planned for Wednesday.
  const WANTS: Record<string, (f: Awaited<ReturnType<typeof family>>, seen: { mealId: string; version: number }) => Promise<unknown>> = {
    "plans it": async (f) => expect(await plan(f, WED, say("curry"), {}, "alex")).toEqual({ status: "applied" }),
    "chooses it for the Meal that is there": async (f, seen) => expect(await change(f, { ...seen, food: say("curry") }, "alex")).toEqual({ status: "applied" }),
    "asked for it, and a Parent says yes": async (f) => await decide(f, "Plan Curry for dinner on Wed, Jan 6"),
    // The Agent of whoever planned it: they may not know what it did.
    "plans it as their Agent": async (f) => {
      await setAccess(f, { kind: "agent", memberId: f.ids.pat }, "act");
      await asAgent(f, f.ids.pat, async (ctx, caller) => await planMeal(ctx, caller, { day: WED, slot: "dinner", food: say("curry") }));
    },
  };
  it.each(Object.entries(WANTS))("is not taken back by whoever planned it once somebody else %s too", async (_, want) => {
    const f = await family();
    await plan(f, WED, say("Curry"), {}, "sam");
    const { meal } = await plan(f, WED, say("Curry"));
    await want(f, meal!);
    expect(await refusal(f.as.pat.mutation(api.meals.takeOff, meal!))).toBe(MEAL_CHANGED);
    expect(await mealOn(f, WED)).toMatchObject({ name: "Curry", plannedBy: { name: "Pat" } });
    // Whoever looks at it as it is now takes it off.
    await f.as.pat.mutation(api.meals.takeOff, { mealId: meal!.mealId, version: 2 });
    expect(await lookOf(f)).toHaveLength(2);
  });

  it("is taken back when whoever planned it says it twice, and when somebody else only looks or asks", async () => {
    const f = await family();
    const { meal } = await plan(f, WED, say("Curry"));
    expect(await plan(f, WED, say("curry"))).toEqual({ status: "applied" });
    expect(await change(f, { ...meal!, food: say("Curry") })).toEqual({ status: "applied" });
    await planOf(f, "alex");
    expect(await plan(f, WED, say("Curry"), {}, "sam")).toEqual({ status: "proposed" });
    // Who eats is no word on the food.
    expect(await change(f, { ...meal!, who: {} }, "alex")).toEqual({ status: "applied" });
    expect(await f.as.pat.mutation(api.meals.takeOff, meal!)).toEqual({ status: "applied" });
  });

  it("stays when somebody else chose the same food for it since it got that", async () => {
    const f = await family();
    const { meal } = await change(f, { mealId: f.meals.stew, version: 1, food: say("Curry") });
    expect(await change(f, { ...meal!, food: say("Curry") }, "alex")).toEqual({ status: "applied" });
    expect(await refusal(change(f, { ...meal!, food: say("Stew-word") }))).toBe(MEAL_CHANGED);
    expect((await lookOf(f))[0]).toBe("0 dinner Curry");
  });

  it("is made for today or later, as far ahead as the page goes", async () => {
    const f = await family();
    expect(await refusal(plan(f, MON - 2, say("Soup")))).toBe("That day is over");
    expect(await refusal(plan(f, MON + MAX_DAYS_AHEAD + 2, say("Soup")))).toBe("A Meal is planned at most 60 days ahead");
    expect(await refusal(move(f, { mealId: f.meals.stew, version: 1, day: MON - 2 }))).toBe("That day is over");
    await plan(f, MON + MAX_DAYS_AHEAD, say("Soup"));
  });

  it("forgets what was eaten more than a year ago, some at each new Meal", async () => {
    const f = await family();
    for (let i = 0; i < 25; i++) await put(f, { day: MON - KEPT_DAYS - 1 - i });
    await put(f, { day: MON - KEPT_DAYS });
    const old = async () => await f.t.run(async (ctx) => (await ctx.db.query("meals").collect()).filter(({ day }) => day < MON).length);
    await plan(f, WED, say("Soup"));
    expect(await old()).toBe(6);
    await plan(f, THU, say("Soup"));
    expect(await old()).toBe(1);
  });
});

describe("a change of a Meal", () => {
  it("is refused once its day is over, also of a Proposal from before, and no Wish comes true by it", async () => {
    const f = await family();
    const pizza = { mealId: f.meals.stew, version: 1, food: say("Pizza-word") };
    await change(f, pizza, "sam");
    await wishFor(f, f.ids.robin);
    const wishes = async () => await f.t.run(async (ctx) => (await ctx.db.query("mealWishes").collect()).length);
    const before = await wishes();
    vi.setSystemTime(NOW + 3 * 24 * 60 * 60_000);
    expect(await refusal(change(f, pizza))).toBe("That day is over");
    const [{ _id: proposalId }] = (await f.as.pat.query(api.proposals.pending, {})).entries;
    expect(await refusal(f.as.pat.mutation(api.proposals.decide, { proposalId, approve: true }))).toBe("That day is over");
    expect(await wishes()).toBe(before);
    expect(await f.t.run(async (ctx) => await ctx.db.get("meals", f.meals.stew))).toMatchObject({ words: "Stew-word", version: 1 });
  });

  it("gives it other food by whoever chose that, and the same people", async () => {
    const f = await family();
    await change(f, { mealId: f.meals.stew, version: 1, who: { eaters: [f.ids.sam], servings: 3 } }, "alex");
    // Who eats is another matter than who planned it.
    expect(await mealOn(f, MON)).toMatchObject({ version: 2, name: "Stew-word", eaters: [{ name: "Sam" }], servings: 3, plannedBy: { name: "Pat" } });
    await change(f, { mealId: f.meals.stew, version: 2, food: { kind: "leftovers" } }, "alex");
    expect(await mealOn(f, MON)).toMatchObject({ _id: f.meals.stew, version: 3, name: "Leftovers", kind: "leftovers", eaters: [{ name: "Sam" }], servings: 3, plannedBy: { name: "Alex" } });
    await change(f, { mealId: f.meals.stew, version: 3, who: {} });
    expect(await mealOn(f, MON)).toMatchObject({ version: 4, eaters: [], servings: undefined });
    const row = await f.t.run(async (ctx) => await ctx.db.get("meals", f.meals.stew));
    expect(row).not.toHaveProperty("words");
  });

  it("is refused to whoever saw the Meal as it was, and one of nothing changes nothing", async () => {
    const f = await family();
    const before = await everything(f);
    // Without the Meal: there is nothing to take back, and the next version is somebody else's.
    expect(await change(f, { mealId: f.meals.stew, version: 1, food: say("stew-WORD"), who: { eaters: [], servings: undefined } })).toEqual({ status: "applied" });
    expect(await everything(f)).toBe(before);
    expect(await change(f, { mealId: f.meals.stew, version: 1, food: say("Curry") }, "alex")).toEqual({ status: "applied", meal: { mealId: f.meals.stew, version: 2 } });
    for (const late of [change(f, { mealId: f.meals.stew, version: 1, food: say("Pasta") }), move(f, { mealId: f.meals.stew, version: 1, day: WED }), f.as.pat.mutation(api.meals.takeOff, { mealId: f.meals.stew, version: 1 })]) {
      expect(await refusal(late)).toBe(MEAL_CHANGED);
    }
    expect(await lookOf(f)).toEqual(["0 dinner Curry", "1 dinner Tacos-word"]);
  });

  it("that a Child asks for is in words for a Parent, and is refused when somebody changed the Meal before the yes", async () => {
    const f = await family();
    await plan(f, WED, say("Curry"), { who: { eaters: [f.ids.sam, f.ids.robin, f.ids.pat], servings: 1 } }, "sam");
    await plan(f, THU, { kind: "recipe", recipeId: f.recipeId }, {}, "sam");
    await change(f, { mealId: f.meals.stew, version: 1, food: { kind: "eatingOut" }, who: { servings: 6 } }, "sam");
    await change(f, { mealId: f.meals.stew, version: 1, who: {} }, "sam");
    await move(f, { mealId: f.meals.stew, version: 1, day: WED }, "sam");
    await move(f, { mealId: f.meals.stew, version: 1, day: TUE, other: { mealId: f.meals.tacos, version: 1 } }, "sam");
    await f.as.sam.mutation(api.meals.takeOff, { mealId: f.meals.stew, version: 1 });
    await setAccess(f, { kind: "member", memberId: f.ids.robin }, "suggest");
    await f.as.robin.mutation(api.meals.wish, say("Waffles"));
    await f.as.robin.mutation(api.meals.takeBackWish, { wishId: f.meals.pizza });
    expect((await waiting(f)).map(({ summary }) => summary)).toEqual([
      "Plan Curry for dinner on Wed, Jan 6, for Sam, Robin and Pat, 1 serving",
      "Plan Tacos-word for dinner on Thu, Jan 7",
      "Change dinner on Mon, Jan 4: Eating out and not Stew-word, 6 servings",
      "Change dinner on Mon, Jan 4: Stew-word, for everyone",
      "Move Stew-word from dinner on Mon, Jan 4 to dinner on Wed, Jan 6",
      "Move Stew-word from dinner on Mon, Jan 4 to dinner on Tue, Jan 5, and Tacos-word the other way",
      "Take Stew-word off the Meal Plan: dinner on Mon, Jan 4",
      "Wish for Waffles",
      "Delete the Wish for Pizza-word",
    ]);
    // Nothing is on the plan before the yes.
    expect(await lookOf(f)).toHaveLength(2);
    await decide(f, "Plan Tacos-word for dinner on Thu, Jan 7");
    expect(await mealOn(f, THU)).toMatchObject({ name: "Tacos-word", plannedBy: { name: "Sam" } });
    await decide(f, "Wish for Waffles");
    await decide(f, "Delete the Wish for Pizza-word");
    expect(await wishesOf(f)).toEqual(["Robin: Waffles"]);
    await decide(f, "Move Stew-word from dinner on Mon, Jan 4 to dinner on Tue, Jan 5, and Tacos-word the other way");
    expect((await lookOf(f)).slice(0, 2)).toEqual(["0 dinner Tacos-word", "1 dinner Stew-word"]);
    for (const late of ["Change dinner on Mon, Jan 4: Stew-word, for everyone", "Take Stew-word off the Meal Plan: dinner on Mon, Jan 4", "Move Stew-word from dinner on Mon, Jan 4 to dinner on Wed, Jan 6"]) expect(await refusal(decide(f, late))).toBe(MEAL_CHANGED);
    // Planned by somebody else before the yes.
    await plan(f, WED, say("Pasta"));
    expect(await refusal(decide(f, "Plan Curry for dinner on Wed, Jan 6, for Sam, Robin and Pat, 1 serving"))).toBe(PLANNED_SINCE);
    expect(await waiting(f)).toHaveLength(5);
  });
});

describe("what the page takes back", () => {
  it.each<[string, (f: Food_, seen: { mealId: string; version: number }) => Promise<unknown>]>([
    ["who eats", async (f, seen) => await change(f, { ...seen, who: { servings: 3 } })],
    ["the slot", async (f, seen) => await move(f, { ...seen, day: MON, slot: "lunch" })],
    ["the day", async (f, seen) => await move(f, { ...seen, day: WED })],
    ["the food", async (f, seen) => await change(f, { ...seen, food: say("Curry") })],
  ])("is a change of %s alone too", async (_, press) => {
    const f = await family();
    const meal = { mealId: f.meals.stew, version: 2 };
    expect(await press(f, { ...meal, version: 1 })).toEqual({ status: "applied", meal });
  });
});

describe("a move", () => {
  it("puts a Meal on an empty day as it is, and back", async () => {
    const f = await family();
    await change(f, { mealId: f.meals.stew, version: 1, who: { servings: 3 } });
    expect(await move(f, { mealId: f.meals.stew, version: 2, day: WED, slot: "lunch" })).toEqual({ status: "applied", meal: { mealId: f.meals.stew, version: 3 } });
    expect(await mealOn(f, WED)).toMatchObject({ _id: f.meals.stew, slot: "lunch", version: 3, servings: 3, plannedBy: { name: "Pat" } });
    await move(f, { mealId: f.meals.stew, version: 3, day: MON });
    expect(await lookOf(f)).toEqual(["0 dinner Stew-word", "1 dinner Tacos-word"]);
  });

  it("onto a day that has one makes the two change places", async () => {
    const f = await family();
    const [meal, other] = [{ mealId: f.meals.stew, version: 2 }, { mealId: f.meals.tacos, version: 2 }];
    expect(await move(f, { mealId: f.meals.stew, version: 1, day: TUE, other: { mealId: f.meals.tacos, version: 1 } })).toEqual({ status: "applied", meal, other });
    expect(await lookOf(f)).toEqual(["0 dinner Tacos-word", "1 dinner Stew-word"]);
    expect([(await mealOn(f, MON)).version, (await mealOn(f, TUE)).version]).toEqual([2, 2]);
  });

  it("onto a Meal that the caller did not see there is refused, and nothing is lost", async () => {
    const f = await family();
    for (const other of [undefined, { mealId: f.meals.tacos, version: 2 }, { mealId: f.meals.stew, version: 1 }]) expect(await refusal(move(f, { mealId: f.meals.stew, version: 1, day: TUE, other }))).toBe(PLANNED_SINCE);
    expect(await lookOf(f)).toEqual(["0 dinner Stew-word", "1 dinner Tacos-word"]);
    // One that is gone by now leaves its day free.
    await f.as.pat.mutation(api.meals.takeOff, { mealId: f.meals.tacos, version: 1 });
    expect(await move(f, { mealId: f.meals.stew, version: 1, day: TUE, other: { mealId: f.meals.tacos, version: 1 } })).toEqual({ status: "applied", meal: { mealId: f.meals.stew, version: 2 } });
    expect(await lookOf(f)).toEqual(["1 dinner Stew-word"]);
    const before = await everything(f);
    expect(await move(f, { mealId: f.meals.stew, version: 2, day: TUE })).toEqual({ status: "applied" });
    expect(await everything(f)).toBe(before);
    // So does one that somebody moved meanwhile, which this move did not change.
    const soup = await put(f, { day: THU, words: "Soup" });
    await move(f, { mealId: soup, version: 1, day: MON }, "alex");
    expect(await move(f, { mealId: f.meals.stew, version: 2, day: THU, other: { mealId: soup, version: 1 } })).toEqual({ status: "applied", meal: { mealId: f.meals.stew, version: 3 } });
  });

  it("brings one that nobody cooked to a day to come, but puts no other one on a day that is over", async () => {
    const f = await family();
    const missed = await put(f, { day: MON - 3, words: "Missed" });
    expect(await refusal(move(f, { mealId: missed, version: 1, day: MON, other: { mealId: f.meals.stew, version: 1 } }))).toBe("That day is over");
    await move(f, { mealId: missed, version: 1, day: WED });
    expect(await lookOf(f)).toEqual(["0 dinner Stew-word", "1 dinner Tacos-word", "2 dinner Missed"]);
  });
});

describe("a Wish", () => {
  const wish = async (f: Family, who: Person, food: Food) => (await f.as[who].mutation(api.meals.wish, food)).status;

  it("is there for everyone with whose it is, once for each Member, and theirs to take back", async () => {
    const f = await family();
    expect(await wish(f, "sam", say("pizza-WORD"))).toBe("already");
    expect(await wish(f, "robin", say("Pizza-word"))).toBe("applied");
    expect(await wish(f, "alex", { kind: "recipe", recipeId: f.recipeId })).toBe("applied");
    expect(await wishesOf(f)).toEqual(["Sam: Pizza-word", "Robin: Pizza-word", "Alex: Tacos-word"]);
    const seen = await f.as.sam.query(api.meals.wishes, {});
    expect(seen.add).toBe("allow");
    expect(seen.wishes.map(({ takeBack }) => takeBack)).toEqual(["allow", "propose", "propose"]);
    expect((await f.as.pat.query(api.meals.wishes, {})).wishes.map(({ takeBack }) => takeBack)).toEqual(["allow", "allow", "allow"]);
    await f.as.sam.mutation(api.meals.takeBackWish, { wishId: f.meals.pizza });
    expect(await wishesOf(f)).toEqual(["Robin: Pizza-word", "Alex: Tacos-word"]);
    // Whoever may not wish any more hears that, and not that they have it.
    await setAccess(f, { kind: "member", memberId: f.ids.robin }, "see");
    expect(await said(wish(f, "robin", say("Pizza-word")))).toBe(NO_CHANGES);
  });

  it(`is one of at most ${MAX_WISHES} for each Member, for a Proposal too`, async () => {
    const f = await family();
    const full = `A Member has at most ${MAX_WISHES} Wishes. Take one back first`;
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
    await wish(f, "sam", say("Early"));
    for (let i = 1; i < MAX_WISHES; i++) await wishFor(f, f.ids.sam, { words: `Wish ${i}` });
    expect(await refusal(wish(f, "sam", say("One more")))).toBe(full);
    expect(await refusal(decide(f, "Wish for Early"))).toBe(full);
    expect(await wish(f, "robin", say("One more"))).toBe("applied");
    expect(await wish(f, "sam", say("Wish 7"))).toBe("already");
  });

  it("is there once when a Parent says yes to one that the Member has by then", async () => {
    const f = await family();
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "suggest");
    expect(await wish(f, "sam", say("Waffles"))).toBe("proposed");
    await wishFor(f, f.ids.sam, { words: "waffles" });
    // Also when they have as many as they may by then: this yes adds none.
    for (let i = 2; i < MAX_WISHES; i++) await wishFor(f, f.ids.sam, { words: `Wish ${i}` });
    await decide(f, "Wish for Waffles");
    expect((await wishesOf(f)).slice(0, 3)).toEqual(["Sam: Pizza-word", "Sam: waffles", "Sam: Wish 2"]);
    expect(await wishesOf(f)).toHaveLength(MAX_WISHES);
  });

  it("in words and for the Recipe of that name is one Wish of a Member", async () => {
    const f = await family();
    const { recipeId } = await f.as.alex.mutation(api.recipes.add, { name: "Pizza-WORD" });
    const recipe: Food = { kind: "recipe", recipeId: recipeId! };
    for (const food of [recipe, say("pizza-word")]) expect(await wish(f, "sam", food)).toBe("already");
    expect(await wish(f, "robin", recipe)).toBe("applied");
    expect(await wishesOf(f)).toEqual(["Sam: Pizza-word", "Robin: Pizza-WORD"]);
    // One that comes back too, whichever of the two the Meal had.
    for (const over of [{ kind: "recipe", words: undefined, recipeId }, { words: "Pizza-word" }]) {
      const mealId = await put(f, { day: THU, wishedBy: [f.ids.sam, f.ids.robin], ...over });
      await f.as.pat.mutation(api.meals.takeOff, { mealId, version: 1 });
      expect(await wishesOf(f)).toEqual(["Sam: Pizza-word", "Robin: Pizza-WORD"]);
    }
    // And once that Recipe is deleted.
    await wishFor(f, f.ids.robin, { words: "pizza-word" });
    await f.as.alex.mutation(api.recipes.remove, { recipeId: recipeId!, version: 1 });
    expect(await wishesOf(f)).toEqual(["Sam: Pizza-word", "Robin: pizza-word"]);
  });

  it("is fulfilled by its food on the plan, whoever puts it there, and the Meal says whose it was", async () => {
    const f = await family();
    await wish(f, "robin", say("pizza-word"));
    await wish(f, "robin", say("Waffles"));
    await plan(f, WED, say("Pizza-word"));
    expect(await wishesOf(f)).toEqual(["Robin: Waffles"]);
    expect((await mealOn(f, WED)).wishedBy.map(({ name }) => name)).toEqual(["Sam", "Robin"]);
    // By a change too, and whoever wished for what was there still does.
    const { _id: mealId } = await mealOn(f, WED);
    await change(f, { mealId, version: 1, food: say("Waffles") });
    expect(await wishesOf(f)).toEqual(["Sam: Pizza-word", "Robin: Pizza-word"]);
    expect((await mealOn(f, WED)).wishedBy.map(({ name }) => name)).toEqual(["Robin"]);
    // Who eats and where changes nothing of it.
    await change(f, { mealId, version: 2, who: { servings: 2 } });
    await move(f, { mealId, version: 3, day: THU });
    expect((await mealOn(f, THU)).wishedBy.map(({ name }) => name)).toEqual(["Robin"]);
    expect(await wishesOf(f)).toHaveLength(2);
  });

  it("in words is fulfilled too once there is a Recipe of that name", async () => {
    const f = await family();
    const { recipeId } = await f.as.alex.mutation(api.recipes.add, { name: "Pizza-WORD" });
    await plan(f, WED, say("Pizza-word"));
    expect(await wishesOf(f)).toEqual([]);
    expect(await mealOn(f, WED)).toMatchObject({ recipeId, wishedBy: [{ name: "Sam" }] });
    // Words on the plan that become the Recipe of that name: the Wish does not come back.
    const mealId = await put(f, { day: THU, words: "Pizza-word", wishedBy: [f.ids.robin] });
    await change(f, { mealId, version: 1, food: { kind: "recipe", recipeId: recipeId! } });
    expect(await wishesOf(f)).toEqual([]);
    expect(await mealOn(f, THU)).toMatchObject({ recipeId, wishedBy: [{ name: "Robin" }] });
  });

  it("is there again when its Meal goes from the plan, once, but not after it was eaten", async () => {
    const f = await family();
    const planned = async () => (await plan(f, WED, say("Pizza-word"))).meal!;
    const meal = await planned();
    expect(await wishesOf(f)).toEqual([]);
    await f.as.pat.mutation(api.meals.takeOff, meal);
    expect(await wishesOf(f)).toEqual(["Sam: Pizza-word"]);
    // Also when the Member wished for it again meanwhile.
    const again = await planned();
    await wish(f, "sam", say("Pizza-word"));
    await f.as.pat.mutation(api.meals.takeOff, again);
    expect(await wishesOf(f)).toEqual(["Sam: Pizza-word"]);
    const eaten = await put(f, { day: MON - 2, wishedBy: [f.ids.robin] });
    await f.as.pat.mutation(api.meals.takeOff, { mealId: eaten, version: 1 });
    expect(await wishesOf(f)).toEqual(["Sam: Pizza-word"]);
  });

  it("comes back also to a Member who has as many as they may by then, and goes with them", async () => {
    const f = await family();
    const ofRobin = async () => (await wishesOf(f)).filter((one) => one.startsWith("Robin"));
    const [off, other] = [await put(f, { day: MON - 1, wishedBy: [f.ids.robin] }), await put(f, { day: WED, words: "Curry-word", wishedBy: [f.ids.robin] })];
    for (let i = 0; i < MAX_WISHES; i++) await wishFor(f, f.ids.robin, { words: `Wish ${i}` });
    await f.as.pat.mutation(api.meals.takeOff, { mealId: off, version: 1 });
    await change(f, { mealId: other, version: 1, food: say("Soup") });
    expect((await ofRobin()).slice(MAX_WISHES)).toEqual(["Robin: Stew-word", "Robin: Curry-word"]);
    // The last of them is one that they have, and a new one waits for room.
    expect(await wish(f, "robin", say("curry-word"))).toBe("already");
    expect(await refusal(wish(f, "robin", say("One more")))).toBe(`A Member has at most ${MAX_WISHES} Wishes. Take one back first`);
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.robin });
    expect(await wishesOf(f)).toEqual(["Sam: Pizza-word"]);
  });
});

describe("what the plan stands on", () => {
  it("is the Recipe as it is now, and its name as words once it is deleted", async () => {
    const f = await family();
    await f.as.sam.mutation(api.meals.wish, { kind: "recipe", recipeId: f.recipeId });
    await f.as.alex.mutation(api.recipes.change, { recipeId: f.recipeId, version: 1, name: "Fish tacos-word" });
    expect(await lookOf(f)).toEqual(["0 dinner Stew-word", "1 dinner Fish tacos-word"]);
    await f.as.alex.mutation(api.recipes.remove, { recipeId: f.recipeId, version: 2 });
    expect(await mealOn(f, TUE)).toMatchObject({ kind: "words", name: "Fish tacos-word", recipeId: undefined, version: 1 });
    expect(await wishesOf(f)).toEqual(["Sam: Pizza-word", "Sam: Fish tacos-word"]);
    expect(await f.as.pat.query(api.meals.dinner, { day: TUE })).toEqual({ name: "Fish tacos-word" });
  });

  it("may be a Recipe that older code deleted, which breaks nothing", async () => {
    const f = await family();
    await f.t.run(async (ctx) => await ctx.db.delete("recipes", f.recipeId));
    expect(await mealOn(f, TUE)).toMatchObject({ kind: "words", name: "A deleted Recipe", recipeId: undefined });
    await move(f, { mealId: f.meals.tacos, version: 1, day: WED });
    await change(f, { mealId: f.meals.tacos, version: 2, food: say("Soup") });
    expect(await lookOf(f)).toEqual(["0 dinner Stew-word", "2 dinner Soup"]);
  });

  it("is no Member who left: their Wishes go, and the Meals stay without them", async () => {
    const f = await family();
    const meal = await put(f, { day: WED, plannedBy: f.ids.sam, byAgent: true, eaters: [f.ids.sam], wishedBy: [f.ids.sam] });
    await put(f, { day: THU, plannedBy: f.ids.pat, eaters: [f.ids.sam, f.ids.robin], wishedBy: [f.ids.robin, f.ids.sam] });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    expect(await wishesOf(f)).toEqual([]);
    expect(await mealOn(f, WED)).toMatchObject({ _id: meal, name: "Stew-word", eaters: [], wishedBy: [], plannedBy: undefined, byAgent: false });
    expect(await mealOn(f, THU)).toMatchObject({ eaters: [{ name: "Robin" }], wishedBy: [{ name: "Robin" }], plannedBy: { name: "Pat" } });
    expect(await mealOn(f, MON)).toMatchObject({ plannedBy: { name: "Pat" }, version: 1 });
    // A page that was open since before still has their name.
    expect(await refusal(plan(f, MON + 4, say("Soup"), { who: { eaters: [f.ids.sam] } }))).toBe("Choose Members of the Family");
    expect(JSON.stringify(await f.t.run(async (ctx) => [await ctx.db.query("meals").collect(), await ctx.db.query("mealWishes").collect()]))).not.toContain(f.ids.sam);
  });

  it("shows nothing of a Member who was removed while older code ran", async () => {
    const f = await family();
    await put(f, { day: WED, plannedBy: f.ids.robin, eaters: [f.ids.robin, f.ids.pat], wishedBy: [f.ids.robin] });
    await wishFor(f, f.ids.robin);
    await f.t.run(async (ctx) => await ctx.db.delete("members", f.ids.robin));
    expect(await mealOn(f, WED)).toMatchObject({ eaters: [{ name: "Pat" }], wishedBy: [], plannedBy: undefined });
    expect((await f.as.pat.query(api.meals.wishes, {})).wishes[1].by).toBeUndefined();
  });
});

const readPlanOf = async (ctx: QueryCtx, on: number) => (await ctx.db.query("meals").collect()).filter(({ day, slot }) => day === on && slot === "dinner");
describe("the made-up Family of a preview", () => {
  it("has a dinner today and Wishes, once, and some of its Meals are its Recipes", async () => {
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    const t = newTest();
    await t.mutation(internal.seed.preview, {});
    await t.mutation(internal.seed.preview, {});
    const [meals, wishes] = await t.run(async (ctx) => [await ctx.db.query("meals").collect(), await ctx.db.query("mealWishes").collect()]);
    expect(meals.map(({ day, slot, kind }) => [day - TODAY, slot, kind])).toEqual([[0, "dinner", "recipe"], [1, "dinner", "words"], [3, "dinner", "recipe"], [5, "breakfast", "words"]]);
    expect(wishes.map(({ kind }) => kind)).toEqual(["recipe", "words"]);
    vi.unstubAllEnvs();
  });

  // The twin keeps its Family for weeks, and its browser tests look for tonight's dinner.
  it("has a dinner today and tomorrow on every later day too, and nobody's Meal is another one by it", async () => {
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    const t = newTest();
    const names = async (day: number) => await t.run(async (ctx) => (await readPlanOf(ctx, day)).map(({ kind, words, recipeId }) => (kind === "words" ? words : recipeId)));
    await t.mutation(internal.seed.preview, {});
    const own = await put({ t }, { day: TODAY + 10, words: "Our own" });
    for (const later of [1, 2, 3, 9, 30]) {
      vi.setSystemTime(NOW + later * 24 * 60 * 60_000);
      const before = await names(TODAY + later);
      await t.mutation(internal.seed.preview, {});
      for (const day of [TODAY + later, TODAY + later + 1]) expect([later, await names(day)]).toEqual([later, [expect.any(String)]]);
      if (before.length > 0) expect(await names(TODAY + later)).toEqual(before);
    }
    expect(await t.run(async (ctx) => await ctx.db.get("meals", own))).toMatchObject({ words: "Our own", version: 1 });
    vi.unstubAllEnvs();
  });
});

describe("Home's line", () => {
  it("is dinner alone, and says that nothing is planned only to a Family that uses the plan", async () => {
    const f = await everybody();
    const dinner = async (day: number, who: Person = "pat") => await f.as[who].query(api.meals.dinner, { day });
    expect(await dinner(MON)).toBeNull();
    await plan(f, MON, say("Toast"), { slot: "lunch" });
    expect(await dinner(MON)).toEqual({ name: null });
    await plan(f, MON, say("Stew"));
    expect(await dinner(MON, "sam")).toEqual({ name: "Stew" });
    expect(await dinner(TUE)).toEqual({ name: null });
    expect(await dinner(MON + 14)).toEqual({ name: null });
    // Two weeks without a Meal: they do not use it.
    expect(await dinner(MON + 15)).toBeNull();
  });
});

describe("the Activity", () => {
  it("has a line for each Meal and Wish that goes and for each that an Agent adds, and none for the rest", async () => {
    const f = await family();
    await setAccess(f, { kind: "agent", memberId: f.ids.pat }, "act");
    await setAccess(f, { kind: "familyAgent" }, "act");
    await plan(f, WED, say("Curry"));
    await change(f, { mealId: f.meals.stew, version: 1, food: say("Soup") });
    await move(f, { mealId: f.meals.stew, version: 2, day: THU });
    await f.as.pat.mutation(api.meals.takeOff, { mealId: f.meals.stew, version: 3 });
    await f.as.sam.mutation(api.meals.takeBackWish, { wishId: f.meals.pizza });
    await f.as.robin.mutation(api.meals.wish, say("Ramen"));
    await asAgent(f, null, async (ctx, caller) => await planMeal(ctx, caller, { day: THU, slot: "dinner", food: say("Pasta"), who: { servings: 6 } }));
    await asAgent(f, f.ids.pat, async (ctx, caller) => await addWish(ctx, caller, say("Waffles")));
    // What an Agent would change waits, and has the line of its Proposal.
    await asAgent(f, f.ids.pat, async (ctx, caller) => await applyOrPropose(ctx, caller, "meal.change", { mealId: f.meals.tacos, version: 1, food: say("Soup") }));
    await decide(f, "Change dinner on Tue, Jan 5: Soup and not Tacos-word");
    expect(await lines(f)).toEqual([
      "Pat's Agent wished for Waffles",
      "The Family Agent planned Pasta for dinner on Thu, Jan 7, 6 servings",
      "Sam deleted the Wish for Pizza-word",
      "Pat took Soup off the Meal Plan: dinner on Thu, Jan 7",
    ]);
    expect(await mealOn(f, TUE)).toMatchObject({ name: "Soup", plannedBy: { name: "Pat" }, byAgent: true });
    expect(await mealOn(f, THU)).toMatchObject({ plannedBy: undefined, byAgent: true });
    expect(await wishesOf(f)).toEqual(["Robin: Ramen", "Pat: Waffles"]);
  });
});

// Convex counts each document that a query reads. The plan is read again whenever a Meal
// of its two weeks changes, and Home's line whenever that dinner does.
describe("what a look costs", () => {
  const readsOf = async (f: Family, read: (ctx: QueryCtx, caller: Caller) => Promise<unknown>) =>
    await f.t.run(async (ctx) => {
      const caller: Caller = { kind: "member", member: (await ctx.db.get("members", f.ids.pat))! };
      const before = (await ctx.meta.getTransactionMetrics()).documentsRead.used;
      await read(ctx, caller);
      return (await ctx.meta.getTransactionMetrics()).documentsRead.used - before;
    });

  it("is one or two documents for Home, and for two weeks the Meals, the Members and each Recipe once", async () => {
    const f = await family();
    for (let i = 2; i < 200; i++) for (const slot of SLOTS) await put(f, { day: MON + i, slot, kind: "recipe", words: undefined, recipeId: f.recipeId });
    const home = async (day: number) => await readsOf(f, async (ctx, caller) => await readDinner(ctx, caller, day));
    expect([await home(MON), await home(TUE), await home(MON + 210)]).toEqual([1, 2, 1]);
    // 2 + 12 x 3 Meals, 1 Recipe and 4 Members.
    expect(await readsOf(f, async (ctx, caller) => await readPlan(ctx, caller, MON))).toBe(38 + 1 + 4);
    expect(await readsOf(f, async (ctx, caller) => await readWishes(ctx, caller))).toBe(1 + 4);
  });
});
