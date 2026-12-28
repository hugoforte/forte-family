// The Family's Recipes (glossary, ADR-0016): the only code that reads or writes their
// tables. Everyone with Access to Food sees all of them. What a Recipe may say and who
// does what with one is in recipeRules.ts.
//
// Nothing here goes to a log, and no refusal says what is in a Recipe: Convex logs a
// refusal.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { requireAccess, type Caller } from "./access";
import type { Decision } from "./accessRules";
import { addedBy, askerOf, membersByName, record, viewerOf } from "./foodCaller";
import { leaveRecipe } from "./meals";
import { asObject, parseId, parseVersion } from "./parse";
import { applyOrPropose, type ProposalKind } from "./proposals";
import { askAsRecipe, decideRecipe, findsOf, isSameRecipe, MAX_READS, MAX_RECIPES, parseRecipe, type RecipeFields } from "./recipeRules";
import { mayTick } from "./shoppingRules";
import { wordsOf } from "./taskRules";

type Row = Doc<"recipes">;

// The caller's part of each change. `version` is that of the Recipe they saw.
export type AddRecipe = { name: string; servings?: string; time?: string; link?: string; ingredients?: string; steps?: string };
export type ChangeRecipe = AddRecipe & { recipeId: string; version: number };
export type DeleteRecipe = { recipeId: string; version: number };

export const NO_SUCH_RECIPE = "This Recipe is not there any more";
export const RECIPE_CHANGED = "This Recipe changed since. Look at it again";
export const NAME_IS_TAKEN = "A Recipe has that name already. Give this one another name";
const ONLY_A_PARENT = "Only a Parent decides a Proposal";
export const ONLY_A_MEMBER_READS = "Only a Member who may add a Recipe has the app read a page";
export const ONLY_A_MEMBER_LINKS = "Only a Member gives a Recipe its link, in the app";
const NOT_ASKED = "This Proposal is not about a Recipe, or was decided already";

// --- Reading. ----------------------------------------------------------------

const rowOf = async (ctx: QueryCtx, recipeId: string): Promise<Row | null> => {
  const id = ctx.db.normalizeId("recipes", recipeId);
  return id && (await ctx.db.get("recipes", id));
};

const byWords = async (ctx: QueryCtx, name: string): Promise<Row | null> =>
  await ctx.db
    .query("recipes")
    .withIndex("by_words", (q) => q.eq("words", wordsOf(name)))
    .first();

async function textOf(ctx: QueryCtx, recipeId: Id<"recipes">): Promise<Doc<"recipeTexts">> {
  const text = await ctx.db
    .query("recipeTexts")
    .withIndex("by_recipe", (q) => q.eq("recipeId", recipeId))
    .unique();
  if (!text) throw new Error("A Recipe has no text");
  return text;
}

const sourceOf = async (ctx: QueryCtx, recipeId: Id<"recipes">): Promise<Doc<"recipeSources"> | null> =>
  await ctx.db
    .query("recipeSources")
    .withIndex("by_recipe", (q) => q.eq("recipeId", recipeId))
    .unique();

async function fieldsOf(ctx: QueryCtx, row: Row): Promise<RecipeFields> {
  const { ingredients, steps } = await textOf(ctx, row._id);
  const { time, link } = (await sourceOf(ctx, row._id)) ?? {};
  return { name: row.name, ...(row.servings !== undefined && { servings: row.servings }), ...(time !== undefined && { time }), ...(link !== undefined && { link }), ingredients, steps };
}

// All of them by name, with the words by which the page finds one: a document for each
// Recipe, and none of its text.
export async function readRecipes(ctx: QueryCtx, caller: Caller) {
  await requireAccess(ctx, caller, "food", "read");
  const rows = await ctx.db.query("recipes").withIndex("by_words").take(MAX_RECIPES);
  return {
    recipes: rows.map(({ _id, name, finds, servings }) => ({ _id, name, finds, servings })),
    add: decideRecipe(await viewerOf(ctx, caller), "add"),
  };
}

// One Recipe, and what the caller may do with it: do, ask for, or neither.
export async function readRecipe(ctx: QueryCtx, caller: Caller, recipeId: string) {
  await requireAccess(ctx, caller, "food", "read");
  const row = await rowOf(ctx, recipeId);
  if (!row) throw new ConvexError(NO_SUCH_RECIPE);
  const viewer = await viewerOf(ctx, caller);
  const who = await membersByName(ctx);
  return {
    _id: row._id,
    version: row.version,
    ...(await fieldsOf(ctx, row)),
    addedBy: who(row.addedBy),
    byAgent: row.byAgent ?? false,
    change: decideRecipe(viewer, "change", row),
    remove: decideRecipe(viewer, "takeOff", row),
    // Whether the caller puts its Ingredients on the Shopping List.
    mayList: mayTick(viewer),
  } satisfies { change: Decision; remove: Decision } & Record<string, unknown>;
}

// What a waiting Proposal would write, for the Parent who decides it. Its summary has
// the name of the Recipe, and not what is in it.
export async function readAsked(ctx: QueryCtx, caller: Caller, proposalId: string): Promise<RecipeFields> {
  await requireAccess(ctx, caller, "food", "read");
  if (caller.kind !== "member" || caller.member.role !== "parent") throw new ConvexError(ONLY_A_PARENT);
  const id = ctx.db.normalizeId("proposals", proposalId);
  const proposal = id && (await ctx.db.get("proposals", id));
  if (proposal?.status !== "pending" || !["recipe.add", "recipe.change"].includes(proposal.kind)) throw new ConvexError(NOT_ASKED);
  return parseRecipe(JSON.parse(proposal.args));
}

// For a Meal, which says which Recipe it is: the names that some have now. One that is no
// more is not among them.
export async function recipeNames(ctx: QueryCtx, recipeIds: readonly Id<"recipes">[]): Promise<Map<Id<"recipes">, string>> {
  const rows = await Promise.all([...new Set(recipeIds)].map(async (id) => await ctx.db.get("recipes", id)));
  return new Map(rows.flatMap((row) => (row ? [[row._id, row.name] as const] : [])));
}
// What each of these needs. The text of a Recipe holds its steps too, so this is not for
// a page that is open all day.
export type RecipeNeeds = Pick<RecipeFields, "servings" | "ingredients">;
export async function recipeNeeds(ctx: QueryCtx, recipeIds: readonly Id<"recipes">[]): Promise<Map<Id<"recipes">, RecipeNeeds>> {
  const rows = await Promise.all([...new Set(recipeIds)].map(async (id) => await ctx.db.get("recipes", id)));
  const needs = await Promise.all(rows.flatMap((row) => (row ? [textOf(ctx, row._id).then(({ ingredients }) => [row._id, { ...(row.servings !== undefined && { servings: row.servings }), ingredients }] as const)] : [])));
  return new Map(needs);
}
type NamedRecipe = Pick<Row, "_id" | "name">;
export async function requireRecipe(ctx: QueryCtx, recipeId: string): Promise<NamedRecipe> {
  const row = await rowOf(ctx, recipeId);
  if (!row) throw new ConvexError(NO_SUCH_RECIPE);
  return row;
}
export const recipeCalled = async (ctx: QueryCtx, name: string): Promise<NamedRecipe | null> => await byWords(ctx, name);

// --- Writing. ----------------------------------------------------------------

// The Recipe as the caller saw it.
async function openedRecipe(ctx: QueryCtx, { recipeId, version }: DeleteRecipe): Promise<Row> {
  const row = await rowOf(ctx, recipeId);
  if (!row) throw new ConvexError(NO_SUCH_RECIPE);
  if (row.version !== version) throw new ConvexError(RECIPE_CHANGED);
  return row;
}

const rowFields = ({ name, servings, ingredients }: RecipeFields) => ({ name, words: wordsOf(name), finds: findsOf(ingredients), servings });

async function requireRoom(ctx: QueryCtx, { name }: RecipeFields): Promise<void> {
  if (await byWords(ctx, name)) throw new ConvexError(NAME_IS_TAKEN);
  if ((await ctx.db.query("recipes").take(MAX_RECIPES)).length >= MAX_RECIPES) throw new ConvexError(`There are ${MAX_RECIPES} Recipes, which is the most. Delete one first`);
}

export async function insertRecipe(ctx: MutationCtx, caller: Caller, fields: RecipeFields): Promise<Id<"recipes">> {
  await requireRoom(ctx, fields);
  const recipeId = await ctx.db.insert("recipes", { ...rowFields(fields), ...addedBy(caller), version: 1 });
  await ctx.db.insert("recipeTexts", { recipeId, ingredients: fields.ingredients, steps: fields.steps });
  await writeSource(ctx, recipeId, fields);
  return recipeId;
}

async function writeSource(ctx: MutationCtx, recipeId: Id<"recipes">, { time, link }: Pick<RecipeFields, "time" | "link">): Promise<void> {
  const row = await sourceOf(ctx, recipeId);
  if (row) await ctx.db.delete("recipeSources", row._id);
  if (time !== undefined || link !== undefined) await ctx.db.insert("recipeSources", { recipeId, time, link });
}

// The address of a page can carry out what an Agent knows, once a person presses it
// (ADR-0017). So a link is from a person, and an Agent's change has that one or none.
function requireNoLink(caller: Caller, link: string | undefined, was?: string): void {
  if (caller.kind !== "member" && link !== undefined && link !== was) throw new ConvexError(ONLY_A_MEMBER_LINKS);
}

const add: ProposalKind<RecipeFields> = {
  area: "food",
  operation: (_args, caller) => askAsRecipe(askerOf(caller), "add"),
  parse: parseRecipe,
  check: async (ctx, args, caller) => {
    requireNoLink(caller, args.link);
    await requireRoom(ctx, args);
  },
  summarize: ({ name }) => `Add the Recipe ${name}`,
  apply: async (ctx, args, caller, proposalId) => {
    await insertRecipe(ctx, caller, args);
    if (caller.kind !== "member") await record(ctx, caller, `added the Recipe ${args.name}`, proposalId);
  },
};

type Change = RecipeFields & DeleteRecipe;

// Which parts of a Recipe become others, for whoever reads what was asked or done.
function partsInWords(was: RecipeFields, now: RecipeFields): string {
  const parts = [
    ...(was.name !== now.name ? [`the name to ${now.name}`] : []),
    ...(was.servings !== now.servings ? ["how many it serves"] : []),
    ...(was.time !== now.time ? ["how long it takes"] : []),
    ...(was.link !== now.link ? ["the link"] : []),
    ...(was.ingredients !== now.ingredients ? ["the Ingredients"] : []),
    ...(was.steps !== now.steps ? ["the steps"] : []),
  ];
  const last = parts.pop();
  return parts.length > 0 ? `${parts.join(", ")} and ${last}` : (last ?? "nothing");
}

const change: ProposalKind<Change> = {
  area: "food",
  operation: async (args, caller, ctx) => {
    await requireAccess(ctx, caller, "food", "read");
    return askAsRecipe(askerOf(caller), "change", await openedRecipe(ctx, args));
  },
  parse: (raw) => {
    const { recipeId, version } = asObject(raw);
    return { recipeId: parseId(recipeId, "recipeId"), version: parseVersion(version), ...parseRecipe(raw) };
  },
  check: async (ctx, args, caller) => {
    requireNoLink(caller, args.link, (await fieldsOf(ctx, await openedRecipe(ctx, args))).link);
    await requireFreeName(ctx, args);
  },
  summarize: async (args, ctx) => {
    const row = await openedRecipe(ctx, args);
    return `Change the Recipe ${row.name}: ${partsInWords(await fieldsOf(ctx, row), args)}`;
  },
  // No line in the Activity: that of an Agent always has the one of its Proposal.
  apply: async (ctx, args) => {
    const row = await openedRecipe(ctx, args);
    await requireFreeName(ctx, args);
    if (isSameRecipe(await fieldsOf(ctx, row), args)) return;
    await ctx.db.patch("recipes", row._id, { ...rowFields(args), version: row.version + 1 });
    await ctx.db.patch("recipeTexts", (await textOf(ctx, row._id))._id, { ingredients: args.ingredients, steps: args.steps });
    await writeSource(ctx, row._id, args);
  },
};

async function requireFreeName(ctx: QueryCtx, { recipeId, name }: Change): Promise<void> {
  const other = await byWords(ctx, name);
  if (other && other._id !== recipeId) throw new ConvexError(NAME_IS_TAKEN);
}

const remove: ProposalKind<DeleteRecipe> = {
  area: "food",
  operation: async (args, caller, ctx) => {
    await requireAccess(ctx, caller, "food", "read");
    return askAsRecipe(askerOf(caller), "takeOff", await openedRecipe(ctx, args));
  },
  parse: (raw) => {
    const { recipeId, version } = asObject(raw);
    return { recipeId: parseId(recipeId, "recipeId"), version: parseVersion(version) };
  },
  summarize: async (args, ctx) => `Delete the Recipe ${(await openedRecipe(ctx, args)).name}`,
  apply: async (ctx, args, caller, proposalId) => {
    const row = await openedRecipe(ctx, args);
    await ctx.db.delete("recipeTexts", (await textOf(ctx, row._id))._id);
    await writeSource(ctx, row._id, {});
    await ctx.db.delete("recipes", row._id);
    await leaveRecipe(ctx, row._id, row.name);
    await record(ctx, caller, `deleted the Recipe ${row.name}`, proposalId);
  },
};

export const RECIPE_KINDS = {
  "recipe.add": add,
  "recipe.change": change,
  "recipe.delete": remove,
} satisfies Record<string, ProposalKind<any>>;

// The same Recipe sent once more, because its answer got lost on the way, is the one
// that is there.
export async function addRecipe(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "applied" | "proposed"; recipeId?: Id<"recipes"> }> {
  const fields = parseRecipe(raw);
  await requireAccess(ctx, caller, "food", "doOwn");
  const there = await byWords(ctx, fields.name);
  if (there && there.addedBy === askerOf(caller).memberId && isSameRecipe(await fieldsOf(ctx, there), fields)) return { status: "applied", recipeId: there._id };
  const { status } = await applyOrPropose(ctx, caller, "recipe.add", raw);
  return status === "applied" ? { status, recipeId: (await byWords(ctx, fields.name))!._id } : { status };
}

// --- To read one from a page. --------------------------------------------------

// One page more for this Member today, before it is read. Only a Member themselves has
// the app read a page, and never an Agent, at any Access: the address of a page can
// carry out what an Agent knows. And only one who adds a Recipe without a Parent.
export async function countRead(ctx: MutationCtx, caller: Caller): Promise<void> {
  await requireAccess(ctx, caller, "food", "doOwn");
  if (caller.kind !== "member" || !mayTick(await viewerOf(ctx, caller))) throw new ConvexError(ONLY_A_MEMBER_READS);
  // Where the Family lives, this day may begin in the evening and go on tomorrow.
  const day = new Date().toISOString().slice(0, 10);
  const row = await readsOf(ctx, caller.member._id);
  const count = row?.day === day ? row.count : 0;
  if (count >= MAX_READS) throw new ConvexError(`You had ${MAX_READS} pages read today, which is the most. Paste the Recipe, or try again a day later`);
  if (row) await ctx.db.patch("recipeReads", row._id, { day, count: count + 1 });
  else await ctx.db.insert("recipeReads", { memberId: caller.member._id, day, count: 1 });
}

const readsOf = async (ctx: QueryCtx, memberId: Id<"members">): Promise<Doc<"recipeReads"> | null> =>
  await ctx.db
    .query("recipeReads")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .unique();

// --- The rest. -----------------------------------------------------------------

// A Member leaves the Family: their Recipes stay, and say nothing of them any more.
export async function releaseRecipesOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const rows = await ctx.db
    .query("recipes")
    .withIndex("by_addedBy", (q) => q.eq("addedBy", memberId))
    .take(MAX_RECIPES);
  for (const { _id } of rows) await ctx.db.patch("recipes", _id, { addedBy: undefined, byAgent: undefined });
  const reads = await readsOf(ctx, memberId);
  if (reads) await ctx.db.delete("recipeReads", reads._id);
}

export async function areThereRecipes(ctx: QueryCtx): Promise<boolean> {
  return (await ctx.db.query("recipes").first()) !== null;
}
