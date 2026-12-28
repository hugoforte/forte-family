// Every public function of the Recipes, called by every kind of caller. A new function
// is added to CALLS, or the first test here fails. All Members and Recipes are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Caller } from "./lib/access";
import { ACCESS_LEVELS, type AccessLevel } from "./lib/accessRules";
import { applyOrPropose } from "./lib/proposals";
import { findsOf, MAX_RECIPES } from "./lib/recipeRules";
import { addRecipe, NAME_IS_TAKEN, NO_SUCH_RECIPE, ONLY_A_MEMBER_LINKS, readAsked, readRecipe, readRecipes, RECIPE_CHANGED, type AddRecipe } from "./lib/recipes";
import { wordsOf } from "./lib/taskRules";
import { describeActivity } from "../src/lib/activity";
import { everybody, NOBODY, NOW, refusal, type As, type Family, type Person } from "./test.tasks";

const INGREDIENTS = "2 onions-word, chopped\n1 cup rice-word";
const STEPS = "Boil-word.\nServe-word.";

// Puts a Recipe there as it would be in the database.
const put = async ({ t }: Pick<Family, "t">, name: string, over: Partial<Doc<"recipes">> = {}): Promise<Id<"recipes">> =>
  await t.run(async (ctx) => {
    const recipeId = await ctx.db.insert("recipes", { name, words: wordsOf(name), finds: findsOf(INGREDIENTS), version: 1, ...over });
    await ctx.db.insert("recipeTexts", { recipeId, ingredients: INGREDIENTS, steps: STEPS });
    return recipeId;
  });

// The soup is Pat's and the waffles are Sam's. Robin, who may only suggest, asked for a pie.
async function family() {
  const f = await everybody();
  const soup = await put(f, "Soup-word", { addedBy: f.ids.pat, servings: "4" });
  const waffles = await put(f, "Waffles-word", { addedBy: f.ids.sam });
  await setAccess(f, { kind: "member", memberId: f.ids.robin }, "suggest");
  await add(f, "robin", { name: "Pie-word", ingredients: "6 apples-word", steps: "Bake-word." });
  const [pie] = await waiting(f);
  return { ...f, recipes: { soup, waffles, pie: pie._id as string } };
}
type Food = Awaited<ReturnType<typeof family>>;
type Recipes = Food["recipes"];

const setAccess = async (f: Family, subject: { kind: "member" | "agent"; memberId: Id<"members"> } | { kind: "familyAgent" }, level: AccessLevel) => await f.as.pat.mutation(api.access.set, { subject, area: "food", level });
const waiting = async (f: Family) => (await f.as.pat.query(api.proposals.pending, {})).entries;
const decide = async (f: Family, summary: string, approve = true) => await f.as.pat.mutation(api.proposals.decide, { proposalId: (await waiting(f)).find((p) => p.summary === summary)!._id, approve });
const add = async (f: Family, who: Person, fields: AddRecipe) => await f.as[who].mutation(api.recipes.add, fields);
const recipeOf = async (f: Family, recipeId: string, who: Person = "pat") => await f.as[who].query(api.recipes.recipe, { recipeId });
const names = async (f: Family) => (await f.as.pat.query(api.recipes.list, {})).recipes.map(({ name }) => name);
const lines = async (f: Family) => (await f.as.alex.query(api.activity.recent, {})).filter((e) => e.area === "food" && e.action === "food.changed").map((e) => describeActivity(e));
const everything = async (f: Pick<Family, "t">) =>
  JSON.stringify(await f.t.run(async (ctx) => [await ctx.db.query("recipes").collect(), await ctx.db.query("recipeTexts").collect(), await ctx.db.query("recipeSources").collect(), await ctx.db.query("proposals").collect(), await ctx.db.query("activity").collect()]));

// --- Every function, for every caller. ------------------------------------------

type Call = {
  // As the app calls it, and what it does for any caller, an Agent too.
  call: (as: As, recipes: Recipes) => Promise<unknown>;
  core: (ctx: MutationCtx, caller: Caller, recipes: Recipes) => Promise<unknown>;
  // What a Parent and a Child at Act get, what a Parent's and a Child's Agent and
  // the Family Agent get at Act, and what anyone gets at Suggest and at See.
  parent: string;
  child: string;
  parentsAgent: string;
  childsAgent: string;
  familyAgent: string;
  suggest: string;
  see: string;
};
const NO_CHANGES = "refused: Access to Food is See: no changes";
const NOT_A_PARENT = "refused: Only a Parent decides a Proposal";
const READ = { parent: "read", child: "read", parentsAgent: "read", childsAgent: "read", familyAgent: "read", suggest: "read", see: "read" };
const PIE = { name: "Radish pie-word", ingredients: "6 radishes-word" };

const changeOf = (recipeId: string) => ({ recipeId, version: 1, ...PIE });
const CALLS: Record<string, Call> = {
  "list": { call: (as) => as.query(api.recipes.list, {}), core: (ctx, caller) => readRecipes(ctx, caller), ...READ },
  "recipe": { call: (as, { soup }) => as.query(api.recipes.recipe, { recipeId: soup }), core: (ctx, caller, { soup }) => readRecipe(ctx, caller, soup), ...READ },
  "asked": {
    call: (as, { pie }) => as.query(api.recipes.asked, { proposalId: pie }),
    core: (ctx, caller, { pie }) => readAsked(ctx, caller, pie),
    ...{ parent: "read", child: NOT_A_PARENT, parentsAgent: NOT_A_PARENT, childsAgent: NOT_A_PARENT, familyAgent: NOT_A_PARENT, suggest: NOT_A_PARENT, see: NOT_A_PARENT },
  },
  "add": {
    call: (as) => as.mutation(api.recipes.add, PIE),
    core: (ctx, caller) => addRecipe(ctx, caller, PIE),
    ...{ parent: "applied", child: "applied", parentsAgent: "applied", childsAgent: "applied", familyAgent: "applied", suggest: "proposed", see: NO_CHANGES },
  },
  "change, Pat's": {
    call: (as, { soup }) => as.mutation(api.recipes.change, changeOf(soup)),
    core: (ctx, caller, { soup }) => applyOrPropose(ctx, caller, "recipe.change", changeOf(soup)),
    ...{ parent: "applied", child: "proposed", parentsAgent: "proposed", childsAgent: "proposed", familyAgent: "proposed", suggest: "proposed", see: NO_CHANGES },
  },
  "change, Sam's": {
    call: (as, { waffles }) => as.mutation(api.recipes.change, changeOf(waffles)),
    core: (ctx, caller, { waffles }) => applyOrPropose(ctx, caller, "recipe.change", changeOf(waffles)),
    ...{ parent: "applied", child: "applied", parentsAgent: "proposed", childsAgent: "proposed", familyAgent: "proposed", suggest: "proposed", see: NO_CHANGES },
  },
  "remove, Pat's": {
    call: (as, { soup }) => as.mutation(api.recipes.remove, { recipeId: soup, version: 1 }),
    core: (ctx, caller, { soup }) => applyOrPropose(ctx, caller, "recipe.delete", { recipeId: soup, version: 1 }),
    ...{ parent: "applied", child: "proposed", parentsAgent: "proposed", childsAgent: "proposed", familyAgent: "proposed", suggest: "proposed", see: NO_CHANGES },
  },
  "remove, Sam's": {
    call: (as, { waffles }) => as.mutation(api.recipes.remove, { recipeId: waffles, version: 1 }),
    core: (ctx, caller, { waffles }) => applyOrPropose(ctx, caller, "recipe.delete", { recipeId: waffles, version: 1 }),
    ...{ parent: "applied", child: "applied", parentsAgent: "proposed", childsAgent: "proposed", familyAgent: "proposed", suggest: "proposed", see: NO_CHANGES },
  },
};

const said = async (run: Promise<unknown>): Promise<string> => {
  try {
    return ((await run) as { status?: string }).status ?? "read";
  } catch (err) {
    return `refused: ${await refusal(Promise.reject(err))}`;
  }
};

const modules = import.meta.glob<Record<string, unknown>>("./recipes.ts", { eager: true });
type Registered = { isPublic?: boolean; isInternal?: boolean; exportArgs: () => string; exportReturns: () => string };
const functions = Object.entries(modules["./recipes.ts"]).filter(([, f]) => (f as Registered).isPublic || (f as Registered).isInternal) as [string, Registered][];

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  // Whatever a test did: no log holds a word of a Recipe.
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/-word/i);
  vi.useRealTimers();
});

describe("every function of the Recipes", () => {
  // recipePages.test.ts has the one that is not public.
  it("is in the table above, and is public", () => {
    expect(functions.filter(([, f]) => f.isPublic).map(([name]) => name).sort()).toEqual([...new Set(Object.keys(CALLS).map((name) => name.split(",")[0]))].sort());
    expect(functions.filter(([, f]) => !f.isPublic).map(([name]) => name)).toEqual(["countRead"]);
  });

  // Convex puts the whole value in the log when a validator refuses it.
  it("gives Convex nothing of a Recipe to check, going in or out", () => {
    for (const [name, f] of functions) {
      expect([name, f.exportReturns()]).toEqual([name, "null"]);
      const args = JSON.parse(f.exportArgs()) as { type: string; value?: object };
      if (args.type !== "any") expect([name, Object.keys(args.value!).filter((arg) => !["recipeId", "proposalId", "version"].includes(arg))]).toEqual([name, []]);
    }
  });

  for (const [name, fn] of Object.entries(CALLS)) {
    describe(name, () => {
      it("does its part for each Member at Act", async () => {
        for (const [person, expected] of [["pat", fn.parent], ["alex", fn.parent], ["sam", fn.child]] as const) {
          const f = await family();
          expect([person, await said(fn.call(f.as[person], f.recipes))]).toEqual([person, expected]);
        }
      });

      it("gives a Child what their Access is", async () => {
        for (const [level, expected] of [["off", "refused: No Access to Food"], ["see", fn.see], ["suggest", fn.suggest]] as const) {
          const f = await family();
          await setAccess(f, { kind: "member", memberId: f.ids.sam }, level);
          const before = await everything(f);
          expect([level, await said(fn.call(f.as.sam, f.recipes))]).toEqual([level, expected]);
          if (expected !== "proposed") expect(await everything(f)).toBe(before);
        }
      });

      it("does nothing for a removed Member, a stranger or someone signed out", async () => {
        const f = await family();
        const before = await everything(f);
        for (const who of NOBODY) expect([who, await said(fn.call(f.as[who], f.recipes))]).toEqual([who, "refused: Not signed in, or not a Member of this Family"]);
        expect(await everything(f)).toBe(before);
      });

      it("does nothing for an Agent until a Parent gives it Access, and then what the level says", async () => {
        for (const kind of ["parentsAgent", "childsAgent", "familyAgent"] as const) {
          for (const level of ["none", ...ACCESS_LEVELS] as const) {
            const f = await family();
            const memberId = kind === "parentsAgent" ? f.ids.pat : f.ids.sam;
            if (level !== "none") await setAccess(f, kind === "familyAgent" ? { kind } : { kind: "agent", memberId }, level);
            const before = await everything(f);
            const asked = f.t.run(async (ctx) => await fn.core(ctx, kind === "familyAgent" ? { kind } : { kind: "agent", member: (await ctx.db.get("members", memberId))! }, f.recipes));
            const expected = level === "none" || level === "off" ? "refused: No Access to Food" : level === "act" ? fn[kind] : fn[level];
            expect([kind, level, await said(asked)]).toEqual([kind, level, expected]);
            if (expected === "read" || expected.startsWith("refused")) expect(await everything(f)).toBe(before);
          }
        }
      });
    });
  }

  it("refuses alike an id that is none, one of another table and one of a Recipe that is no more", async () => {
    const f = await family();
    await f.as.pat.mutation(api.recipes.remove, { recipeId: f.recipes.soup, version: 1 });
    for (const recipeId of ["no such id", f.ids.pat, f.recipes.soup]) {
      expect(await refusal(recipeOf(f, recipeId))).toBe(NO_SUCH_RECIPE);
      expect(await refusal(f.as.pat.mutation(api.recipes.change, { recipeId, version: 1, name: "Pie" }))).toBe(NO_SUCH_RECIPE);
      expect(await refusal(f.as.pat.mutation(api.recipes.remove, { recipeId, version: 1 }))).toBe(NO_SUCH_RECIPE);
    }
  });

  it("never repeats what was sent, whatever is wrong with it", async () => {
    const f = await family();
    const wrong = [[], { name: ["Pie"] }, { name: "Pie".repeat(50) }, { name: "Pie", servings: "Pie".repeat(20) }, { name: "Pie", time: "Pie".repeat(20) }, { name: "Pie", link: "http://pie.example/" }, { name: "Pie", link: { of: "Pie" } }, { name: "Pie", ingredients: { of: "Pie" } },{ name: "Pie", steps: "Pie".repeat(20_000) }];
    for (const args of wrong) {
      expect(await refusal(add(f, "pat", args as never))).not.toMatch(/pie|no refusal/i);
      expect(await refusal(f.as.pat.mutation(api.recipes.change, { recipeId: f.recipes.soup, version: 1, ...args } as never))).not.toMatch(/pie|no refusal/i);
    }
    for (const args of [{ name: "Pie" }, { name: "Pie", recipeId: f.recipes.soup }, { name: "Pie", recipeId: 7, version: 1 }]) expect(await refusal(f.as.pat.mutation(api.recipes.change, args as never))).not.toMatch(/pie|no refusal/i);
    expect(await names(f)).toEqual(["Soup-word", "Waffles-word"]);
  });
});

// --- What the Family does. -------------------------------------------------------

describe("the Recipes", () => {
  it("are shown by name to everyone with Access, with the words to find one, and without what is in them", async () => {
    const f = await family();
    await put(f, "apple cake");
    const { recipes, add } = await f.as.sam.query(api.recipes.list, {});
    expect(add).toBe("allow");
    expect(recipes.map(({ name }) => name)).toEqual(["apple cake", "Soup-word", "Waffles-word"]);
    expect(recipes[1]).toEqual({ _id: f.recipes.soup, name: "Soup-word", finds: "onions word chopped cup rice", servings: "4" });
    expect((await f.as.robin.query(api.recipes.list, {})).add).toBe("propose");
  });

  it("say to an Agent that a change of any of them waits for a Parent, whatever its Access", async () => {
    const f = await family();
    await setAccess(f, { kind: "agent", memberId: f.ids.pat }, "act");
    const seen = await f.t.run(async (ctx) => await readRecipe(ctx, { kind: "agent", member: (await ctx.db.get("members", f.ids.pat))! }, f.recipes.soup));
    expect(seen).toMatchObject({ change: "propose", remove: "propose", mayList: false });
  });

  it("say on their page who added one, and what the reader may do with it", async () => {
    const f = await family();
    expect(await recipeOf(f, f.recipes.soup, "sam")).toEqual({
      ...{ _id: f.recipes.soup, version: 1, name: "Soup-word", servings: "4", ingredients: INGREDIENTS, steps: STEPS },
      ...{ addedBy: { _id: f.ids.pat, name: "Pat" }, byAgent: false, change: "propose", remove: "propose", mayList: true },
    });
    expect(await recipeOf(f, f.recipes.waffles, "sam")).toMatchObject({ change: "allow", remove: "allow" });
    expect(await recipeOf(f, f.recipes.waffles, "alex")).toMatchObject({ change: "allow", remove: "allow" });
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "see");
    expect(await recipeOf(f, f.recipes.waffles, "sam")).toMatchObject({ change: "refuse", remove: "refuse", mayList: false });
  });
});

describe("a new Recipe", () => {
  it("keeps the text as it was typed, and is there for everyone", async () => {
    const f = await everybody();
    const { status, recipeId } = await add(f, "sam", { name: " Fried   rice ", servings: "4 to 6", ingredients: "1 cup rice\n\nFor the top:\n1 egg\n", steps: "Fry it." });
    expect(status).toBe("applied");
    expect(await recipeOf(f, recipeId!, "alex")).toMatchObject({ name: "Fried rice", servings: "4 to 6", ingredients: "1 cup rice\n\nFor the top:\n1 egg", steps: "Fry it.", addedBy: { name: "Sam" } });
    // A Member's own says itself who added it.
    expect(await lines(f)).toEqual([]);
  });

  it("keeps how long it takes and its link, in a row of their own only when there is one", async () => {
    const f = await everybody();
    const sources = async () => await f.t.run(async (ctx) => (await ctx.db.query("recipeSources").collect()).map(({ recipeId, time, link }) => ({ recipeId, time, link })));
    await add(f, "pat", { name: "Rice", time: " ", link: "" });
    expect(await sources()).toEqual([]);
    const pie = { name: "Pie", time: " 1 h  30 min ", link: "https://www.example.com/pie?utm_source=a&id=7#steps" };
    const { recipeId } = await add(f, "sam", pie);
    const kept = { time: "1 h 30 min", link: "https://www.example.com/pie?id=7" };
    expect(await recipeOf(f, recipeId!)).toMatchObject(kept);
    expect(await sources()).toEqual([{ recipeId, ...kept }]);
    // Sent again it is the same one, and not with another link.
    expect(await add(f, "sam", pie)).toEqual({ status: "applied", recipeId });
    expect(await refusal(add(f, "sam", { ...pie, link: "https://example.com/other" }))).toBe(NAME_IS_TAKEN);

    const change = async (version: number, over: Partial<AddRecipe>) => await f.as.sam.mutation(api.recipes.change, { recipeId: recipeId!, version, name: "Pie", ...over });
    await change(1, { time: "2 h", link: kept.link });
    expect(await sources()).toEqual([{ recipeId, time: "2 h", link: kept.link }]);
    await change(2, { link: kept.link });
    expect(await recipeOf(f, recipeId!)).not.toHaveProperty("time");
    await change(3, {});
    expect(await sources()).toEqual([]);
    await change(4, { time: "2 h" });
    expect(await recipeOf(f, recipeId!)).toMatchObject({ time: "2 h", version: 5 });
    await f.as.sam.mutation(api.recipes.remove, { recipeId: recipeId!, version: 5 });
    expect(await sources()).toEqual([]);
  });

  it("is one when it is sent again, and no second one gets its name", async () => {
    const f = await everybody();
    const rice = { name: "Rice", servings: "2", ingredients: "1 cup rice", steps: "Boil it." };
    const first = await add(f, "pat", rice);
    expect(await add(f, "pat", rice)).toEqual(first);
    // Another text, or another person, is another Recipe.
    for (const [who, fields] of [["pat", { ...rice, steps: "Fry it." }], ["pat", { ...rice, name: "RICE" }], ["sam", rice]] as const) expect(await refusal(add(f, who, fields))).toBe(NAME_IS_TAKEN);
    expect(await names(f)).toEqual(["Rice"]);
    // Whoever may not add any more hears that, and not that it is there.
    await add(f, "sam", { name: "Oats" });
    await setAccess(f, { kind: "member", memberId: f.ids.sam }, "see");
    expect(await said(add(f, "sam", { name: "Oats" }))).toBe(NO_CHANGES);
  });

  it("is one when two people add the name in the same second", async () => {
    const f = await everybody();
    const answers = await Promise.all([said(add(f, "pat", { name: "Rice" })), said(add(f, "sam", { name: "rice" }))]);
    expect(answers.sort()).toEqual(["applied", `refused: ${NAME_IS_TAKEN}`]);
  });

  it(`stops at ${MAX_RECIPES}, for a Proposal too`, async () => {
    const f = await family();
    const full = `There are ${MAX_RECIPES} Recipes, which is the most. Delete one first`;
    for (let i = 0; i < MAX_RECIPES - 2; i++) await put(f, `Recipe ${i}`);
    expect(await refusal(add(f, "pat", { name: "One more" }))).toBe(full);
    expect(await refusal(add(f, "robin", { name: "One more" }))).toBe(full);
    // Asked while there was room, and full when a Parent says yes.
    expect(await refusal(decide(f, "Add the Recipe Pie-word"))).toBe(full);
    await f.as.pat.mutation(api.recipes.remove, { recipeId: f.recipes.soup, version: 1 });
    expect(await add(f, "pat", { name: "One more" })).toMatchObject({ status: "applied" });
  });

  it("from a Child who may only suggest waits, and a Parent sees all of it before the yes", async () => {
    const f = await family();
    const { pie } = f.recipes;
    expect(await names(f)).not.toContain("Pie-word");
    expect(await f.as.alex.query(api.recipes.asked, { proposalId: pie })).toEqual({ name: "Pie-word", ingredients: "6 apples-word", steps: "Bake-word." });
    await decide(f, "Add the Recipe Pie-word");
    const { recipes } = await f.as.pat.query(api.recipes.list, {});
    expect(await recipeOf(f, recipes[0]._id)).toMatchObject({ name: "Pie-word", ingredients: "6 apples-word", addedBy: { name: "Robin" } });
    // Decided, about something else, or nothing at all.
    await setAccess(f, { kind: "member", memberId: f.ids.robin }, "suggest");
    await f.as.robin.mutation(api.shopping.add, { name: "Milk" });
    await f.as.robin.mutation(api.recipes.remove, { recipeId: f.recipes.soup, version: 1 });
    for (const proposalId of [pie, ...(await waiting(f)).map(({ _id }) => _id), f.ids.pat, "none"]) expect(await refusal(f.as.pat.query(api.recipes.asked, { proposalId }))).toBe("This Proposal is not about a Recipe, or was decided already");
  });
});

describe("a change", () => {
  const change = async (f: Family, who: Person, recipeId: string, over: Partial<AddRecipe>, version = 1) => await f.as[who].mutation(api.recipes.change, { recipeId, version, name: "Soup-word", servings: "4", ingredients: INGREDIENTS, steps: STEPS, ...over });

  it("is found by its new words, stays that of whoever added it, and makes an open page an old one", async () => {
    const f = await family();
    await change(f, "alex", f.recipes.soup, { name: "Leek soup", servings: undefined, ingredients: "3 leeks" });
    expect(await recipeOf(f, f.recipes.soup)).toMatchObject({ version: 2, name: "Leek soup", ingredients: "3 leeks", steps: STEPS, addedBy: { name: "Pat" } });
    expect(await recipeOf(f, f.recipes.soup)).not.toHaveProperty("servings");
    expect((await f.as.pat.query(api.recipes.list, {})).recipes[0]).toEqual({ _id: f.recipes.soup, name: "Leek soup", finds: "leeks" });
    expect(await refusal(change(f, "pat", f.recipes.soup, { steps: "Fry." }))).toBe(RECIPE_CHANGED);
    expect(await refusal(f.as.pat.mutation(api.recipes.remove, { recipeId: f.recipes.soup, version: 1 }))).toBe(RECIPE_CHANGED);
    expect(await recipeOf(f, f.recipes.soup)).toMatchObject({ steps: STEPS });
  });

  it("of nothing changes nothing, and one of the name alone may be its own in other capitals", async () => {
    const f = await family();
    const before = await everything(f);
    await change(f, "pat", f.recipes.soup, {});
    expect(await everything(f)).toBe(before);
    await change(f, "pat", f.recipes.soup, { name: "SOUP-word" });
    expect(await names(f)).toEqual(["SOUP-word", "Waffles-word"]);
    expect(await refusal(change(f, "pat", f.recipes.soup, { name: "waffles-WORD" }, 2))).toBe(NAME_IS_TAKEN);
  });

  it("that a Child asks for says which parts, and is refused when somebody changed the Recipe before the yes", async () => {
    const f = await family();
    await change(f, "sam", f.recipes.soup, { name: "Stew-word", servings: "6", time: "1 h", link: "https://example.com/stew-word", ingredients: "3 leeks", steps: "Fry." });
    await change(f, "sam", f.recipes.soup, { steps: "Fry." });
    await change(f, "sam", f.recipes.soup, { ingredients: "3 leeks", steps: "Fry." });
    const all = "Change the Recipe Soup-word: the name to Stew-word, how many it serves, how long it takes, the link, the Ingredients and the steps";
    expect((await waiting(f)).slice(1).map(({ summary }) => summary)).toEqual([all, "Change the Recipe Soup-word: the steps", "Change the Recipe Soup-word: the Ingredients and the steps"]);
    await decide(f, "Change the Recipe Soup-word: the steps");
    expect(await recipeOf(f, f.recipes.soup)).toMatchObject({ steps: "Fry.", version: 2 });
    expect(await refusal(decide(f, all))).toBe(RECIPE_CHANGED);
    expect(await waiting(f)).toHaveLength(3);
    await decide(f, all, false);
    expect(await recipeOf(f, f.recipes.soup)).toMatchObject({ name: "Soup-word", version: 2 });
  });

  it("is refused when its name is taken by the time a Parent says yes", async () => {
    const f = await family();
    // Taken already: whoever asks hears it, and no Parent gets the question.
    expect(await refusal(change(f, "sam", f.recipes.soup, { name: "waffles-word" }))).toBe(NAME_IS_TAKEN);
    expect(await waiting(f)).toHaveLength(1);
    await change(f, "sam", f.recipes.soup, { name: "Stew" });
    await put(f, "stew");
    expect(await refusal(decide(f, "Change the Recipe Soup-word: the name to Stew"))).toBe(NAME_IS_TAKEN);
  });
});

// ADR-0017: whoever presses a link sends its address out.
describe("a link", () => {
  it("is never from an Agent, whatever its Access, and a change that it asks for leaves the one of a person", async () => {
    const link = "https://example.com/pie?what-the-agent-knows";
    for (const level of ["suggest", "act"] as const) {
      for (const kind of ["agent", "familyAgent"] as const) {
        const f = await family();
        await setAccess(f, kind === "familyAgent" ? { kind } : { kind, memberId: f.ids.pat }, level);
        const own = "https://example.com/soup";
        await f.as.pat.mutation(api.recipes.change, { recipeId: f.recipes.soup, version: 1, name: "Soup-word", link: own });
        const asAgent = async (run: (ctx: MutationCtx, caller: Caller) => Promise<unknown>) => await f.t.run(async (ctx) => await run(ctx, kind === "familyAgent" ? { kind } : { kind, member: (await ctx.db.get("members", f.ids.pat))! }));
        const change = async (over: object) => await said(asAgent(async (ctx, caller) => await applyOrPropose(ctx, caller, "recipe.change", { recipeId: f.recipes.soup, version: 2, name: "Soup-word", ...over })));
        const before = await everything(f);
        expect(await said(asAgent(async (ctx, caller) => await addRecipe(ctx, caller, { name: "Pie", link })))).toBe(`refused: ${ONLY_A_MEMBER_LINKS}`);
        expect(await change({ link })).toBe(`refused: ${ONLY_A_MEMBER_LINKS}`);
        expect(await everything(f)).toBe(before);
        expect([await change({ link: own, steps: "Fry." }), await change({})]).toEqual(["proposed", "proposed"]);
      }
    }
  });
});

describe("the Activity", () => {
  it("has a line for each Recipe that goes and for each that an Agent adds, and none for the rest", async () => {
    const f = await family();
    await f.as.pat.mutation(api.recipes.change, { recipeId: f.recipes.soup, version: 1, name: "Soup-word" });
    await f.as.sam.mutation(api.recipes.remove, { recipeId: f.recipes.waffles, version: 1 });
    await setAccess(f, { kind: "agent", memberId: f.ids.pat }, "act");
    await setAccess(f, { kind: "familyAgent" }, "act");
    const asAgent = async (run: (ctx: MutationCtx, caller: Caller) => Promise<unknown>) => await f.t.run(async (ctx) => await run(ctx, { kind: "agent", member: (await ctx.db.get("members", f.ids.pat))! }));
    await asAgent(async (ctx, caller) => await addRecipe(ctx, caller, { name: "Pie" }));
    await asAgent(async (ctx, caller) => await applyOrPropose(ctx, caller, "recipe.change", { recipeId: f.recipes.soup, version: 2, name: "Soup-word", steps: "Fry." }));
    await f.t.run(async (ctx) => await addRecipe(ctx, { kind: "familyAgent" }, { name: "Cake" }));
    // What an Agent would write over waits, and has the line of its Proposal.
    expect(await recipeOf(f, f.recipes.soup)).toMatchObject({ version: 2, steps: "" });
    await decide(f, "Change the Recipe Soup-word: the steps");
    expect(await recipeOf(f, f.recipes.soup)).toMatchObject({ version: 3, steps: "Fry.", byAgent: false });
    expect(await lines(f)).toEqual(["The Family Agent added the Recipe Cake", "Pat's Agent added the Recipe Pie", "Sam deleted the Recipe Waffles-word"]);
    // Both rows of it went.
    expect(await f.t.run(async (ctx) => (await ctx.db.query("recipeTexts").collect()).length)).toBe(3);
    const { recipes } = await f.as.pat.query(api.recipes.list, {});
    expect(await recipeOf(f, recipes[1]._id)).toMatchObject({ name: "Pie", addedBy: { name: "Pat" }, byAgent: true });
    expect(await recipeOf(f, recipes[0]._id)).toMatchObject({ name: "Cake", byAgent: true });
  });
});

// Convex counts each document that a query reads, and the list is read again whenever
// any Recipe changes.
describe("what a look costs", () => {
  const readsOf = async (f: Family, read: (ctx: QueryCtx, caller: Caller) => Promise<unknown>) =>
    await f.t.run(async (ctx) => {
      const caller: Caller = { kind: "member", member: (await ctx.db.get("members", f.ids.pat))! };
      const before = (await ctx.meta.getTransactionMetrics()).documentsRead.used;
      const answer = await read(ctx, caller);
      return { reads: (await ctx.meta.getTransactionMetrics()).documentsRead.used - before, bytes: JSON.stringify(answer).length };
    });

  it("is one document for each Recipe in the list, and at most seven for one Recipe however many there are", async () => {
    const f = await everybody();
    const none = await readsOf(f, readRecipes);
    for (let i = 0; i < MAX_RECIPES; i++) await put(f, `Recipe ${i}`);
    const [first] = await f.t.run(async (ctx) => await ctx.db.query("recipes").take(1));
    const all = await readsOf(f, readRecipes);
    expect([none.reads, all.reads]).toEqual([0, MAX_RECIPES]);
    expect(all.bytes).toBeLessThan(100_000);
    const one = async () => (await readsOf(f, async (ctx, caller) => await readRecipe(ctx, caller, first._id))).reads;
    expect(await one()).toBe(6);
    await f.as.pat.mutation(api.recipes.change, { recipeId: first._id, version: 1, name: "Pie", time: "1 h" });
    expect(await one()).toBe(7);
  });
});

describe("a Member who leaves", () => {
  it("leaves their Recipes there, without their name, and nobody's own any more", async () => {
    const f = await family();
    await put(f, "Pie", { addedBy: f.ids.sam, byAgent: true });
    await f.as.pat.mutation(api.members.remove, { memberId: f.ids.sam });
    const { recipes } = await f.as.pat.query(api.recipes.list, {});
    expect(recipes.map(({ name }) => name)).toEqual(["Pie", "Soup-word", "Waffles-word"]);
    for (const { _id } of [recipes[0], recipes[2]]) {
      expect(await recipeOf(f, _id)).toMatchObject({ byAgent: false, ingredients: INGREDIENTS });
      expect((await recipeOf(f, _id)).addedBy).toBeUndefined();
    }
    expect((await recipeOf(f, f.recipes.soup)).addedBy).toMatchObject({ name: "Pat" });
    expect(JSON.stringify(await f.t.run(async (ctx) => await ctx.db.query("recipes").collect()))).not.toContain(f.ids.sam);
  });
});
