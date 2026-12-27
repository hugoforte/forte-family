// The Shopping List (glossary, ADR-0015): the only code that reads or writes its
// table. Everyone with Access to Food sees the one list. What an Item may say and
// who does what with it is in shoppingRules.ts.
//
// Two people who add the same thing in the same second make one row: Convex runs
// the later one again when both looked for a row and found none.
//
// Nothing here goes to a log, and no refusal names an Item: Convex logs a refusal.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { allMembers } from "../members";
import { levelFor, requireAccess, type Caller } from "./access";
import { recordChangeIn } from "./activity";
import { asObject, parseId, parseVersion } from "./parse";
import { applyOrPropose, type ProposalKind } from "./proposals";
import {
  askAs,
  decideItem,
  GOT_SHOWN_MS,
  MAX_ITEMS,
  MAX_OPEN_ITEMS,
  mayTick,
  parseGotIds,
  parseItem,
  putOn,
  takenOff,
  takesAmount,
  ticked,
  toForget,
  type Item,
  type ItemFields,
  type Ticked,
  type Viewer,
} from "./shoppingRules";
import { wordsOf } from "./taskRules";

type Row = Doc<"shoppingItems">;

// The caller's part of each change. `version` is that of the Item they saw.
export type AddItem = ItemFields;
export type ChangeItem = ItemFields & { itemId: string; version: number };
export type TakeOffItem = { itemId: string; version: number };
export type TickItem = { itemId: string; version: number; got: boolean };

export const NOT_ON_THE_LIST = "This Item is not on the Shopping List any more";
export const CHANGED_SINCE = "This Item changed since. Look at it again";
export const ON_IT_ALREADY = "Another Item has that name already";

// --- Reading. ----------------------------------------------------------------

export async function hasFood(ctx: QueryCtx, caller: Caller): Promise<boolean> {
  return (await levelFor(ctx, caller, "food")) !== "off";
}

const viewerOf = async (ctx: QueryCtx, caller: Caller): Promise<Viewer> => ({
  kind: caller.kind,
  level: await levelFor(ctx, caller, "food"),
  ...(caller.kind !== "familyAgent" && { memberId: caller.member._id, role: caller.member.role }),
});

const openItems = async (ctx: QueryCtx, most: number) =>
  await ctx.db
    .query("shoppingItems")
    .withIndex("by_status_gotAt", (q) => q.eq("status", "open"))
    .take(most);

// The whole list: what is to buy in the order it was put on, and what was got in
// the last day, the newest first. With what the caller may do with each.
export async function readList(ctx: QueryCtx, caller: Caller) {
  await requireAccess(ctx, caller, "food", "read");
  const viewer = await viewerOf(ctx, caller);
  const names = new Map((await allMembers(ctx)).map(({ _id, name }) => [_id, name]));
  const who = (id: Id<"members"> | undefined) => {
    const name = id && names.get(id);
    return id && name !== undefined ? { _id: id, name } : undefined;
  };
  // An Undo may bring back one more than the most that can be added.
  const open = (await openItems(ctx, MAX_ITEMS)).sort((a, b) => a.listedAt - b.listedAt);
  const got = await ctx.db
    .query("shoppingItems")
    .withIndex("by_status_gotAt", (q) => q.eq("status", "got").gt("gotAt", Date.now() - GOT_SHOWN_MS))
    .order("desc")
    .take(MAX_OPEN_ITEMS);
  const shown = (row: Row) => ({
    _id: row._id,
    version: row.version,
    name: row.name,
    amount: row.amount,
    listedAt: row.listedAt,
    addedBy: who(row.addedBy),
    byAgent: row.byAgent ?? false,
  });
  return {
    // Whoever may change an Item may take it off too: this is for the app, and an
    // Agent has none.
    open: open.map((row) => ({ ...shown(row), mayChange: decideItem(viewer, "change", row) === "allow" })),
    got: got.map((row) => ({ ...shown(row), gotAt: row.gotAt!, gotBy: who(row.gotBy) })),
    // Whether the caller adds, asks to, or neither.
    add: decideItem(viewer, "add"),
    mayTick: mayTick(viewer),
  };
}

// --- Writing. ----------------------------------------------------------------

const rowOf = async (ctx: QueryCtx, itemId: string): Promise<Row | null> => {
  const id = ctx.db.normalizeId("shoppingItems", itemId);
  return id && (await ctx.db.get("shoppingItems", id));
};

const byWords = async (ctx: QueryCtx, words: string): Promise<Row | null> =>
  await ctx.db
    .query("shoppingItems")
    .withIndex("by_words", (q) => q.eq("words", words))
    .first();

// The Item as the caller saw it, and still on the list.
async function openedItem(ctx: QueryCtx, { itemId, version }: { itemId: string; version: number }): Promise<Row> {
  const row = await rowOf(ctx, itemId);
  if (row?.status !== "open") throw new ConvexError(NOT_ON_THE_LIST);
  if (row.version !== version) throw new ConvexError(CHANGED_SINCE);
  return row;
}

type Fields = Omit<Row, "_id" | "_creationTime">;
// The rules know a Member's id as text.
const asFields = (item: Item) => item as Fields;

async function keep(ctx: MutationCtx, was: Row | null, item: Item): Promise<void> {
  if (was) return await ctx.db.replace("shoppingItems", was._id, asFields(item));
  const old = toForget(await ctx.db.query("shoppingItems").take(MAX_ITEMS + 1), Date.now());
  for (const { _id } of old) await ctx.db.delete("shoppingItems", _id);
  await ctx.db.insert("shoppingItems", asFields(item));
}

const withoutId = ({ _id, _creationTime, ...item }: Row): Item => item;

async function leave(ctx: MutationCtx, row: Row): Promise<void> {
  const left = takenOff(withoutId(row));
  if (left) await ctx.db.replace("shoppingItems", row._id, asFields(left));
  else await ctx.db.delete("shoppingItems", row._id);
}

const addedBy = (caller: Caller): Pick<Item, "addedBy" | "byAgent"> => ({
  ...(caller.kind !== "familyAgent" && { addedBy: caller.member._id }),
  ...(caller.kind !== "member" && { byAgent: true }),
});

async function requireRoom(ctx: QueryCtx): Promise<void> {
  if ((await openItems(ctx, MAX_OPEN_ITEMS)).length >= MAX_OPEN_ITEMS) throw new ConvexError(`The Shopping List has ${MAX_OPEN_ITEMS} Items, which is the most. Take some off first`);
}

const inWords = ({ name, amount }: ItemFields) => (amount === undefined ? name : `${name} (${amount})`);

// A line in the Activity: of what was taken off, and of all that an Agent did. An
// approved Proposal has its own line.
async function record(ctx: MutationCtx, caller: Caller, summary: string, proposalId?: Id<"proposals">): Promise<void> {
  if (proposalId === undefined) await recordChangeIn(ctx, "food", "food.changed", caller, undefined, summary);
}

const askerOf = (caller: Caller) => ({ kind: caller.kind, ...(caller.kind !== "familyAgent" && { memberId: caller.member._id }) });

const adderOf = ({ addedBy, byAgent }: Row): Pick<Item, "addedBy" | "byAgent"> => ({ ...(addedBy !== undefined && { addedBy }), ...(byAgent !== undefined && { byAgent }) });

// Puts an Item on the list. One that is there gets the amount if it has none: a
// Parent said yes to that.
export async function insertItem(ctx: MutationCtx, caller: Caller, fields: AddItem): Promise<void> {
  const was = await byWords(ctx, wordsOf(fields.name));
  if (was?.status === "open") {
    if (takesAmount(was, fields)) await keep(ctx, was, putOn(withoutId(was), { name: was.name, amount: fields.amount }, adderOf(was), was.listedAt));
    return;
  }
  await requireRoom(ctx);
  await keep(ctx, was, putOn(was && withoutId(was), fields, addedBy(caller), Date.now()));
}

const add: ProposalKind<AddItem> = {
  area: "food",
  operation: (_args, caller) => askAs(askerOf(caller), "add"),
  parse: parseItem,
  check: requireRoom,
  summarize: (args) => `Put ${inWords(args)} on the Shopping List`,
  apply: async (ctx, args, caller, proposalId) => {
    await insertItem(ctx, caller, args);
    if (caller.kind !== "member") await record(ctx, caller, `put ${inWords(args)} on the Shopping List`, proposalId);
  },
};

// Another name is another thing. So what was bought before keeps its row, off the
// list, and the other thing takes its place there.
const change: ProposalKind<ChangeItem> = {
  area: "food",
  operation: async (args, caller, ctx) => {
    await requireAccess(ctx, caller, "food", "read");
    return askAs(askerOf(caller), "change", await openedItem(ctx, args));
  },
  parse: (raw) => {
    const { itemId, version } = asObject(raw);
    return { itemId: parseId(itemId, "itemId"), version: parseVersion(version), ...parseItem(raw) };
  },
  check: async (ctx, args) => void (await otherOf(ctx, args)),
  summarize: async (args, ctx) => `Change ${inWords(await openedItem(ctx, args))} on the Shopping List to ${inWords(args)}`,
  apply: async (ctx, args, caller, proposalId) => {
    const { row, other } = await otherOf(ctx, args);
    const by = adderOf(row);
    if (other || (row.timesBought > 0 && row.words !== wordsOf(args.name))) {
      await leave(ctx, row);
      await keep(ctx, other, putOn(other && withoutId(other), args, by, row.listedAt));
    } else {
      await keep(ctx, row, putOn(withoutId(row), args, by, row.listedAt));
    }
    if (caller.kind !== "member") await record(ctx, caller, `changed ${inWords(row)} on the Shopping List to ${inWords(args)}`, proposalId);
  },
};

// The Item to change, and the row that its new name has already, off the list.
async function otherOf(ctx: QueryCtx, args: ChangeItem): Promise<{ row: Row; other: Row | null }> {
  const row = await openedItem(ctx, args);
  const words = wordsOf(args.name);
  const other = words === row.words ? null : await byWords(ctx, words);
  if (other?.status === "open") throw new ConvexError(ON_IT_ALREADY);
  return { row, other };
}

const takeOff: ProposalKind<TakeOffItem> = {
  area: "food",
  operation: async (args, caller, ctx) => {
    await requireAccess(ctx, caller, "food", "read");
    return askAs(askerOf(caller), "takeOff", await openedItem(ctx, args));
  },
  parse: (raw) => {
    const { itemId, version } = asObject(raw);
    return { itemId: parseId(itemId, "itemId"), version: parseVersion(version) };
  },
  summarize: async (args, ctx) => `Take ${inWords(await openedItem(ctx, args))} off the Shopping List`,
  apply: async (ctx, args, caller, proposalId) => {
    const row = await openedItem(ctx, args);
    await leave(ctx, row);
    await record(ctx, caller, `took ${inWords(row)} off the Shopping List`, proposalId);
  },
};

export const FOOD_KINDS = {
  "item.add": add,
  "item.change": change,
  "item.takeOff": takeOff,
} satisfies Record<string, ProposalKind<any>>;

// "already": it was on the list, and stays there as it was, so there is nothing
// to ask a Parent for either. "amended": it was, without an amount, and has the
// typed one now, because the caller may change it.
export async function addItem(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "applied" | "proposed" | "already" | "amended" }> {
  const { name, amount } = parseItem(raw);
  await requireAccess(ctx, caller, "food", "doOwn");
  const there = await byWords(ctx, wordsOf(name));
  if (there?.status === "open") {
    if (!takesAmount(there, { amount }) || decideItem(await viewerOf(ctx, caller), "change", there) !== "allow") return { status: "already" };
    await applyOrPropose(ctx, caller, "item.change", { itemId: there._id, version: there.version, name: there.name, amount });
    return { status: "amended" };
  }
  const { status } = await applyOrPropose(ctx, caller, "item.add", raw);
  return { status };
}

async function requireTicker(ctx: QueryCtx, caller: Caller): Promise<Extract<Caller, { kind: "member" }>> {
  const viewer = await viewerOf(ctx, caller);
  await requireAccess(ctx, caller, "food", "doOwn");
  if (caller.kind !== "member" || !mayTick(viewer)) throw new ConvexError("Only a Member with Act in Food can tick Items");
  return caller;
}

export async function tickItem(ctx: MutationCtx, asking: Caller, { itemId, version, got }: TickItem): Promise<Ticked> {
  const caller = await requireTicker(ctx, asking);
  const was = await rowOf(ctx, itemId);
  const { status, row } = ticked(was && withoutId(was), { version, got }, caller.member._id, Date.now());
  if (was && row) await keep(ctx, was, row);
  return { status };
}

// "Done shopping": what the caller saw as Got leaves the list. What somebody took
// back since is not Got, and stays.
export async function finishShopping(ctx: MutationCtx, asking: Caller, raw: unknown): Promise<{ left: number }> {
  await requireTicker(ctx, asking);
  let left = 0;
  for (const itemId of parseGotIds(raw)) {
    const row = await rowOf(ctx, itemId);
    if (row?.status !== "got") continue;
    await ctx.db.patch("shoppingItems", row._id, { status: "away" });
    left++;
  }
  return { left };
}

// --- The rest. -----------------------------------------------------------------

// A Member leaves the Family: what they put on the list is still to buy, and says
// nothing of them any more. The table holds MAX_ITEMS rows at most.
export async function releaseItemsOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  for (const row of await ctx.db.query("shoppingItems").take(MAX_ITEMS)) {
    if (row.addedBy !== memberId && row.gotBy !== memberId) continue;
    await ctx.db.patch("shoppingItems", row._id, {
      ...(row.addedBy === memberId && { addedBy: undefined, byAgent: undefined }),
      ...(row.gotBy === memberId && { gotBy: undefined }),
    });
  }
}

export async function isListEmpty(ctx: QueryCtx): Promise<boolean> {
  return (await ctx.db.query("shoppingItems").first()) === null;
}
