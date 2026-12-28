// The Shopping List (glossary, ADR-0015): the only code that reads or writes its
// tables. Everyone with Access to Food sees the one list. What an Item may say and
// who does what with it is in shoppingRules.ts.
//
// Two people who add the same thing in the same second make one row: Convex runs
// the later one again when both looked for a row and found none.
//
// Nothing here goes to a log, and no refusal names an Item: Convex logs a refusal.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { levelFor, requireAccess, type Caller } from "./access";
import { aisleName, moved, orderFrom, parseAisle, parseMove, type Aisle, type AisleInOrder, type AisleMove } from "./aisles";
import { aisleOf, isSameThing, thingsByName } from "./aisleWords";
import { addedBy, askerOf, membersByName, record, viewerOf } from "./foodCaller";
import { parseToList, type ListedMeal, type ToList } from "./mealRules";
import { lastListed, markListed, seenMeals, takeBackListed } from "./meals";
import { asObject, parseId, parseVersion } from "./parse";
import { applyOrPropose, waitingOf, type ProposalKind } from "./proposals";
import {
  again,
  askAs,
  askedAgain,
  decideItem,
  GOT_SHOWN_MS,
  isGotLately,
  MAX_ITEMS,
  MAX_OPEN_ITEMS,
  mayTick,
  OFTEN,
  parseGotIds,
  parseItem,
  parseItems,
  parseSaid,
  putOn,
  takenOff,
  takesAmount,
  ticked,
  toForget,
  type Item,
  type ItemFields,
  type Tick,
  type Ticked,
  type Viewer,
} from "./shoppingRules";
import { wordsOf } from "./taskRules";

type Row = Doc<"shoppingItems">;

// The caller's part of each change. `version` is that of the Item they saw.
export type AddItem = ItemFields;
export type ChangeItem = ItemFields & { itemId: string; version: number; aisle?: Aisle };
export type TakeOffItem = { itemId: string; version: number };
// An Item as it was when it came, or as the caller saw it. Without `listedAt` from a page
// that does not know of it yet, which is refused with a sentence.
export type CameItem = TakeOffItem & { listedAt?: number };
export type TickItem = { itemId: string } & Tick;
// With the Meals of the Meal Plan that need these Items, and `onList`: the Items there
// that the caller counted on, as they saw them. Whoever left something out because it is
// at home says with `listedLast` which Meals they knew of by then, as readNeeds has it, or
// 0 where there were none.
export type BringIn = { items: ItemFields[]; meals?: ToList[]; onList?: TakeOffItem[]; listedLast?: number };
// An amount that an Item did not take, because it has its own (`there`), or because the
// caller may not change it.
export type Kept = { name: string; there?: string; amount: string };

export const LIST_CHANGED = "Something that these Meals need left the Shopping List or changed there just now. Look at it again, then press once more";
export const HOME_CHANGED = "Somebody put other Meals on the list just now, which may need what is at home too. Look at it again, then press once more";
export const NOT_ON_THE_LIST = "This Item is not on the Shopping List any more";
export const CHANGED_SINCE = "This Item changed since. Look at it again";
export const ASKED_SINCE = "Somebody asked for this Item since, so it stays on the list. Look at it again";
// From before the Item said when it was put there (CameItem).
export const OLD_PAGE = "This page is from before an update, so nothing left the list. Load the page again, then take off what should not be there";
export const OLD_PROPOSAL = "This is from before an update, and somebody may have asked for the Item since; decline it instead, and take the Item off the list yourself";
export const ON_IT_ALREADY = "Another Item has that name already";

// --- Reading. ----------------------------------------------------------------

export async function hasFood(ctx: QueryCtx, caller: Caller): Promise<boolean> {
  return (await levelFor(ctx, caller, "food")) !== "off";
}

const openItems = async (ctx: QueryCtx, most: number) =>
  await ctx.db
    .query("shoppingItems")
    .withIndex("by_status_gotAt", (q) => q.eq("status", "open"))
    .take(most);

// How many Items are to buy, counted up to `most`, for the Family Meeting, and null while
// the caller's Access is Off. No name of one.
export async function countToBuy(ctx: QueryCtx, caller: Caller, most: number): Promise<{ count: number; more: boolean } | null> {
  if (!(await hasFood(ctx, caller))) return null;
  const { length } = await openItems(ctx, most + 1);
  return { count: Math.min(length, most), more: length > most };
}

// The whole list: what is to buy in the order it was put on, and what was got in
// the last day, the newest first. With what the caller may do with each.
export async function readList(ctx: QueryCtx, caller: Caller) {
  await requireAccess(ctx, caller, "food", "read");
  const viewer = await viewerOf(ctx, caller);
  const who = await membersByName(ctx);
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
    aisle: aisleOf(row),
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

const keptOrder = async (ctx: QueryCtx) => await ctx.db.query("foodSettings").first();

// The one order for the Family, which to change is nobody's own part.
export async function readAisles(ctx: QueryCtx, caller: Caller): Promise<{ order: AisleInOrder[]; mayOrder: boolean }> {
  await requireAccess(ctx, caller, "food", "read");
  return { order: orderFrom((await keptOrder(ctx))?.aisles), mayOrder: decideItem(await viewerOf(ctx, caller), "change") === "allow" };
}

// What the Family buys often and is not on the list, with how much it was the last
// time. The most often bought are read first, so those that somebody left out or that
// nobody wants any more cost a few documents each, and no more than this many.
const AGAIN_READ = 100;
export async function readAgain(ctx: QueryCtx, caller: Caller) {
  await requireAccess(ctx, caller, "food", "read");
  const viewer = await viewerOf(ctx, caller);
  const often = async (status: string) =>
    await ctx.db
      .query("shoppingItems")
      .withIndex("by_status_timesBought", (q) => q.eq("status", status).gte("timesBought", OFTEN))
      .order("desc")
      .take(AGAIN_READ);
  const rows = [...(await often("away")), ...(await often("got"))];
  const shown = (row: Row) => ({ _id: row._id, name: row.name, amount: row.amount, mayLeaveOut: mayLeaveOut(viewer, row) });
  // What is left out is there for whoever may want it back, however long ago it was.
  return { often: again(rows, Date.now()).map(shown), leftOut: rows.filter((row) => row.isLeftOut).map(shown).filter((one) => one.mayLeaveOut) };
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

async function requireRoom(ctx: QueryCtx): Promise<void> {
  if ((await openItems(ctx, MAX_OPEN_ITEMS)).length >= MAX_OPEN_ITEMS) throw new ConvexError(`The Shopping List has ${MAX_OPEN_ITEMS} Items, which is the most. Take some off first`);
}

const inWords = ({ name, amount }: ItemFields) => (amount === undefined ? name : `${name} (${amount})`);

const adderOf = ({ addedBy, byAgent }: Row): Pick<Item, "addedBy" | "byAgent"> => ({ ...(addedBy !== undefined && { addedBy }), ...(byAgent !== undefined && { byAgent }) });

// An Item that is on the list gets this amount, and is as it was otherwise.
const amend = async (ctx: MutationCtx, was: Row, amount: string | undefined) => await keep(ctx, was, putOn(withoutId(was), { name: was.name, amount }, adderOf(was), was.listedAt));

// Somebody asked for an Item that is on the list, so takeBack leaves it (askedAgain). An
// Agent that says again what it put there itself changes nothing: a call may come twice.
async function askAgain(ctx: MutationCtx, caller: Caller, row: Row): Promise<void> {
  if (caller.kind !== "member" && row.byAgent && row.addedBy === addedBy(caller).addedBy) return;
  await ctx.db.patch("shoppingItems", row._id, askedAgain(row));
}

// Puts an Item on the list. One that is there gets the amount if it has none: a
// Parent said yes to that. The answer says what the list holds now, where that is not
// just what was asked for.
export async function insertItem(ctx: MutationCtx, caller: Caller, fields: AddItem): Promise<string | undefined> {
  const was = await byWords(ctx, wordsOf(fields.name));
  if (was?.status === "open") {
    if (takesAmount(was, fields)) {
      await amend(ctx, was, fields.amount);
      return `The Shopping List had ${was.name} without an amount, and has ${inWords({ name: was.name, amount: fields.amount })} now.`;
    }
    await askAgain(ctx, caller, was);
    return stayInWords([was]);
  }
  await requireRoom(ctx);
  const alike = (await openItems(ctx, MAX_OPEN_ITEMS)).filter(({ name }) => isSameThing(name, fields.name));
  await keep(ctx, was, putOn(was && withoutId(was), fields, addedBy(caller), Date.now()));
  return alike.length === 0 ? undefined : `The Shopping List has ${allInWords([...alike, fields])} now.`;
}
const stayInWords = (there: readonly ItemFields[]) =>
  there.length === 0 ? undefined : `The Shopping List has ${allInWords(there)} already, and ${there.length === 1 ? "that stays as it is" : "those stay as they are"}.`;

const add: ProposalKind<AddItem> = {
  area: "food",
  operation: (_args, caller) => askAs(askerOf(caller), "add"),
  parse: parseItem,
  check: requireRoom,
  summarize: (args) => `Put ${inWords(args)} on the Shopping List`,
  apply: async (ctx, args, caller, proposalId) => {
    const said = await insertItem(ctx, caller, args);
    if (caller.kind !== "member") await record(ctx, caller, `put ${inWords(args)} on the Shopping List`, proposalId);
    return said;
  },
};

// Of one sentence to an Agent (addItems): all of them or none, with one line for a Parent
// to say yes to. What somebody put on the list since stays as it is, also without an amount:
// the Parent reads what comes on the list, and nothing of a change to what is there.
const addMany: ProposalKind<BringIn> = {
  area: "food",
  operation: (_args, caller) => askAs(askerOf(caller), "add"),
  parse: (raw) => ({ items: parseSaid(raw) }),
  summarize: ({ items }) => `Put ${allInWords(items)} on the Shopping List`,
  apply: async (ctx, { items }, caller) => {
    const sorted = sortedAll(await rowsFor(ctx, items), items, () => false);
    await putSorted(ctx, caller, sorted, Date.now());
    return stayInWords(sorted.flatMap(({ fate, was }) => (fate === "there" && was ? [was] : [])));
  },
};

const isSameText = (row: Row, { name, amount }: ItemFields) => row.name === name && row.amount === amount;
function changeInWords(row: Row, args: ChangeItem, change: string, put: string): string {
  const under = args.aisle === undefined ? "" : ` under ${aisleName(args.aisle)}`;
  if (under !== "" && isSameText(row, args)) return `${put} ${inWords(row)}${under} on the Shopping List`;
  return `${change} ${inWords(row)} on the Shopping List to ${inWords(args)}${under && `,${under}`}`;
}

// Another name is another thing. So what was bought before keeps its row, off the
// list, and the other thing takes its place there. Another Aisle alone leaves the
// version as it is: it is the same thing to buy, so a tick that comes late counts.
const change: ProposalKind<ChangeItem> = {
  area: "food",
  operation: async (args, caller, ctx) => {
    await requireAccess(ctx, caller, "food", "read");
    return askAs(askerOf(caller), "change", await openedItem(ctx, args));
  },
  parse: (raw) => {
    const { itemId, version, aisle: rawAisle } = asObject(raw);
    const aisle = parseAisle(rawAisle);
    return { itemId: parseId(itemId, "itemId"), version: parseVersion(version), ...parseItem(raw), ...(aisle !== undefined && { aisle }) };
  },
  check: async (ctx, args) => void (await otherOf(ctx, args)),
  summarize: async (args, ctx) => changeInWords(await openedItem(ctx, args), args, "Change", "Put"),
  apply: async (ctx, args, caller, proposalId) => {
    const { row, other } = await otherOf(ctx, args);
    const by = adderOf(row);
    if (args.aisle !== undefined && isSameText(row, args)) {
      await ctx.db.patch("shoppingItems", row._id, { aisle: args.aisle });
    } else if (other || (row.timesBought > 0 && row.words !== wordsOf(args.name))) {
      await leave(ctx, row);
      await keep(ctx, other, putOn(other && withoutId(other), args, by, row.listedAt));
    } else {
      await keep(ctx, row, putOn(withoutId(row), args, by, row.listedAt));
    }
    if (caller.kind !== "member") await record(ctx, caller, changeInWords(row, args, "changed", "put"), proposalId);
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

// The Item to take off, which nobody asked for since the caller saw it: they read that it
// is there, and count on it. Without the time that they saw, nobody can tell.
async function unaskedItem(ctx: QueryCtx, args: CameItem, askedBy: "page" | "proposal"): Promise<Row> {
  const row = await openedItem(ctx, args);
  if (args.listedAt === undefined && askedBy === "proposal") throw new ConvexError(OLD_PROPOSAL);
  if (args.listedAt === undefined) throw new ConvexError(OLD_PAGE);
  if (row.listedAt !== args.listedAt) throw new ConvexError(ASKED_SINCE);
  return row;
}

const takeOff: ProposalKind<CameItem> = {
  area: "food",
  operation: async (args, caller, ctx) => {
    await requireAccess(ctx, caller, "food", "read");
    return askAs(askerOf(caller), "takeOff", await unaskedItem(ctx, args, "page"));
  },
  parse: (raw) => {
    const { itemId, version, listedAt } = asObject(raw);
    return { itemId: parseId(itemId, "itemId"), version: parseVersion(version), ...(typeof listedAt === "number" && { listedAt }) };
  },
  summarize: async (args, ctx) => `Take ${inWords(await unaskedItem(ctx, args, "page"))} off the Shopping List`,
  apply: async (ctx, args, caller, proposalId) => {
    const row = await unaskedItem(ctx, args, "proposal");
    await leave(ctx, row);
    await record(ctx, caller, `took ${inWords(row)} off the Shopping List`, proposalId);
  },
};

const moveInWords = ({ aisle, before }: AisleMove) => `${aisleName(aisle)} ${before === null ? "last" : `before ${aisleName(before)}`} on the Shopping List`;

const orderAisles: ProposalKind<AisleMove> = {
  area: "food",
  operation: (_args, caller) => askAs(askerOf(caller), "change"),
  parse: parseMove,
  summarize: (args) => `Put ${moveInWords(args)}`,
  apply: async (ctx, args, caller, proposalId) => {
    const was = await keptOrder(ctx);
    const aisles = moved(orderFrom(was?.aisles), args);
    if (was) await ctx.db.patch("foodSettings", was._id, { aisles });
    else await ctx.db.insert("foodSettings", { aisles });
    if (caller.kind !== "member") await record(ctx, caller, `put ${moveInWords(args)}`, proposalId);
  },
};

export const FOOD_KINDS = {
  "item.add": add,
  "items.add": addMany,
  "item.change": change,
  "item.takeOff": takeOff,
  "aisles.order": orderAisles,
} satisfies Record<string, ProposalKind<any>>;

// "already": it was on the list, and stays there as it was, so there is nothing
// to ask a Parent for either. "amended": it was, without an amount, and has the
// typed one now, because the caller may change it. One that came says in which Aisle
// it is. Whoever may only suggest does not ask for it by this.
export async function addItem(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "applied" | "proposed" | "already" | "amended"; aisle?: Aisle }> {
  const { name, amount } = parseItem(raw);
  await requireAccess(ctx, caller, "food", "doOwn");
  const there = await byWords(ctx, wordsOf(name));
  if (there?.status === "open") {
    const viewer = await viewerOf(ctx, caller);
    if (!takesAmount(there, { amount }) || decideItem(viewer, "change", there) !== "allow") {
      if (decideItem(viewer, "add") === "allow") await askAgain(ctx, caller, there);
      return { status: "already" };
    }
    await applyOrPropose(ctx, caller, "item.change", { itemId: there._id, version: there.version, name: there.name, amount });
    return { status: "amended" };
  }
  const { status } = await applyOrPropose(ctx, caller, "item.add", raw);
  return status === "applied" ? { status, aisle: aisleOf((await byWords(ctx, wordsOf(name)))!) } : { status };
}

// What is never a Proposal, and never an Agent's.
async function requireActor(ctx: QueryCtx, caller: Caller): Promise<Extract<Caller, { kind: "member" }>> {
  const viewer = await viewerOf(ctx, caller);
  await requireAccess(ctx, caller, "food", "doOwn");
  if (caller.kind !== "member" || !mayTick(viewer)) throw new ConvexError("Only a Member with Act in Food can do that");
  return caller;
}

export async function tickItem(ctx: MutationCtx, asking: Caller, { itemId, ...tick }: TickItem): Promise<Ticked> {
  const caller = await requireActor(ctx, asking);
  const was = await rowOf(ctx, itemId);
  const { row, ...answer } = ticked(was && withoutId(was), tick, caller.member._id, Date.now());
  if (was && row) await keep(ctx, was, row);
  return answer;
}

// "Done shopping": what the caller saw as Got leaves the list. What somebody took
// back since is not Got, and stays.
export async function finishShopping(ctx: MutationCtx, asking: Caller, raw: unknown): Promise<{ left: number }> {
  await requireActor(ctx, asking);
  let left = 0;
  for (const itemId of parseGotIds(raw)) {
    const row = await rowOf(ctx, itemId);
    if (row?.status !== "got") continue;
    await ctx.db.patch("shoppingItems", row._id, { status: "away" });
    left++;
  }
  return { left };
}

// Whether a thing is offered again: whoever may change it may say so.
const mayLeaveOut = (viewer: Viewer, row: Row): boolean => decideItem(viewer, "change", row) === "allow";

// "already": somebody did that before, so there is nothing of the caller's to undo.
export async function leaveOut(ctx: MutationCtx, asking: Caller, { itemId, isLeftOut }: { itemId: string; isLeftOut: boolean }): Promise<{ status: "applied" | "already" | "gone" }> {
  const caller = await requireActor(ctx, asking);
  const row = await rowOf(ctx, itemId);
  if (!row) return { status: "gone" };
  if (!mayLeaveOut(await viewerOf(ctx, caller), row)) throw new ConvexError("Only a Parent, or whoever put it on the list last, can do that");
  if ((row.isLeftOut ?? false) === isLeftOut) return { status: "already" };
  await ctx.db.patch("shoppingItems", row._id, { isLeftOut: isLeftOut || undefined });
  return { status: "applied" };
}

function parseSeen(raw: unknown): TakeOffItem[] {
  if (!Array.isArray(raw) || raw.length > MAX_ITEMS) throw new ConvexError("Expected the ids of Items");
  return raw.map((one) => {
    const { itemId, version } = asObject(one);
    return { itemId: parseId(itemId, "itemId"), version: parseVersion(version) };
  });
}

// A pasted list, all of it at once or nothing. What is on the list already stays there,
// so a list that is sent twice makes no second line. It gets the amount where addItem
// would give it, and `amended` is how many did. `came` is what takeBack asks for, and
// `over` how many there was no room for.
//
// With Meals, their Ingredients: the Meals are on the list from then on, all of them or
// none, and none of them where one Item had no room. Nothing may be left to buy. Nor do
// they go there when an Item that they count on left the list or is another one by now:
// nobody would buy it then. An Item that they count on from here on was asked for again,
// as one that is in the list itself. And what somebody said is at home is refused once
// other Meals went on the list since, which use it up.
export async function bringIn(ctx: MutationCtx, asking: Caller, raw: unknown): Promise<{ came: CameItem[]; there: number; amended: number; over: number; kept: Kept[]; meals: ListedMeal[] }> {
  const caller = await requireActor(ctx, asking);
  const meals = await seenMeals(ctx, parseToList(asObject(raw).meals ?? []));
  const countedOn = parseSeen(asObject(raw).onList ?? []);
  const { listedLast } = asObject(raw);
  if (listedLast !== undefined && typeof listedLast !== "number") throw new ConvexError("Expected when Meals were listed last");
  if (listedLast !== undefined && ((await lastListed(ctx)) ?? 0) > listedLast) throw new ConvexError(HOME_CHANGED);
  const viewer = await viewerOf(ctx, caller);
  const now = Date.now();
  const rows = await allRows(ctx);
  const versions = new Map(rows.flatMap(({ _id, status, version }) => (status === "open" ? [[_id as string, version] as const] : [])));
  if (!countedOn.every(({ itemId, version }) => versions.get(itemId) === version)) throw new ConvexError(LIST_CHANGED);
  const sorted = sortItems(rows, parseItems(raw, meals.length > 0 ? 0 : 1), (row) => decideItem(viewer, "change", row) === "allow");
  const came = await putSorted(ctx, caller, sorted, now, rows);
  const count = (fate: Fate) => sorted.filter((one) => one.fate === fate).length;
  const over = count("over");
  const marked = over > 0 ? [] : await markListed(ctx, meals, now);
  const needed = new Set(countedOn.map(({ itemId }) => itemId));
  // One that putSorted wrote gets the same time again.
  if (marked.length > 0) for (const row of rows) if (needed.has(row._id)) await askAgain(ctx, caller, row);
  return { came, there: count("there"), amended: count("amended"), over, kept: keptOf(sorted), meals: marked };
}

// The amounts that an Item on the list did not take, beside the one that it has now.
function keptOf(sorted: readonly Sorted[]): Kept[] {
  const given = new Map(sorted.flatMap(({ fate, was, fields }) => (fate === "amended" ? [[was!._id, fields.amount] as const] : [])));
  return sorted.flatMap(({ fate, was, fields: { amount } }) => {
    if (fate !== "there" || was?.status !== "open" || amount === undefined) return [];
    const there = given.get(was._id) ?? was.amount;
    return [{ name: was.name, amount, ...(there !== undefined && { there }) }];
  });
}

const allRows = async (ctx: QueryCtx) => await ctx.db.query("shoppingItems").take(MAX_ITEMS + 1);

// What becomes of each of many Items: it comes on the list, gives its amount to the one
// there, is there already, or finds no room. `was` is its row, on the list or off it.
type Fate = "comes" | "amended" | "there" | "over";
type Sorted = { fields: ItemFields; was: Row | undefined; fate: Fate };
function sortItems(rows: readonly Row[], items: readonly ItemFields[], mayAmend: (row: Row) => boolean): Sorted[] {
  const byWord = new Map(rows.map((row) => [row.words, row]));
  const onIt = new Set(rows.filter(({ status }) => status === "open").map(({ words }) => words));
  const amended = new Set<Row>();
  return items.map((fields) => {
    const words = wordsOf(fields.name);
    const was = byWord.get(words);
    if (onIt.has(words)) {
      if (was?.status !== "open" || amended.has(was) || !takesAmount(was, fields) || !mayAmend(was)) return { fields, was, fate: "there" };
      amended.add(was);
      return { fields, was, fate: "amended" };
    }
    if (onIt.size >= MAX_OPEN_ITEMS) return { fields, was, fate: "over" };
    onIt.add(words);
    return { fields, was, fate: "comes" };
  });
}

// Writes that, and gives back what takeBack asks for.
async function putSorted(ctx: MutationCtx, caller: Caller, sorted: readonly Sorted[], now: number, all?: readonly Row[]): Promise<CameItem[]> {
  // Each a moment after the one before it, which is its place in its Aisle.
  const come = sorted.filter(({ fate }) => fate === "comes").map(({ was, fields }, i) => ({ was, item: putOn(was ? withoutId(was) : null, fields, addedBy(caller), now + i / 100) }));
  const isComing = new Set(come.map(({ was }) => was?._id));
  // A thing that has a row takes no more room, and then nobody has to look at all of them.
  const rows = come.some(({ was }) => !was) ? (all ?? (await allRows(ctx))) : [];
  for (const { _id } of toForget(rows.filter((row) => !isComing.has(row._id)), now, come.length)) await ctx.db.delete("shoppingItems", _id);
  const came: CameItem[] = [];
  for (const { was, item } of come) {
    if (was) await ctx.db.replace("shoppingItems", was._id, asFields(item));
    const itemId = was?._id ?? (await ctx.db.insert("shoppingItems", asFields(item)));
    came.push({ itemId, version: item.version, listedAt: item.listedAt });
  }
  for (const { was, fields, fate } of sorted) if (fate === "amended") await amend(ctx, was!, fields.amount);
  const there = new Set(sorted.flatMap(({ was, fate }) => (fate === "there" && was?.status === "open" ? [was] : [])));
  for (const was of there) await askAgain(ctx, caller, was);
  return came;
}

// --- Of one sentence to an Agent. ------------------------------------------------

// The rows that a sentence can be about: what is on the list, what was Got in the last day,
// and each thing that was on it before by the name that is said. Not all that the Family
// ever bought, which can be five times as many.
async function rowsFor(ctx: QueryCtx, items: readonly ItemFields[]): Promise<Row[]> {
  const got = await ctx.db
    .query("shoppingItems")
    .withIndex("by_status_gotAt", (q) => q.eq("status", "got").gt("gotAt", Date.now() - GOT_SHOWN_MS))
    .take(MAX_ITEMS);
  const shown = [...(await openItems(ctx, MAX_ITEMS)), ...got];
  const words = new Set(shown.map((row) => row.words));
  const others = await Promise.all([...new Set(items.map(({ name }) => wordsOf(name)))].filter((word) => !words.has(word)).map(async (word) => await byWords(ctx, word)));
  return [...shown, ...others.flatMap((row) => row ?? [])];
}

// An Item by the name that it has on the list, or had until it was Got: "lemons" is the
// "Lemon" there. Two names for one Item, "mangos" and "mangoes" for the "Mango", are
// refused: one of the two amounts would be lost.
const TWO_NAMES = "Two of these are the same Item on the Shopping List. Send it once, with the amount that is meant";
function asOnTheList(rows: readonly Row[], items: readonly ItemFields[]): ItemFields[] {
  const now = Date.now();
  const shown = [...rows.filter(({ status }) => status === "open"), ...rows.filter((row) => isGotLately(row, now))];
  const byWord = new Map(shown.map((row) => [row.words, row.name]));
  const things = thingsByName<string>();
  for (const { name } of shown) things.add(name, name);
  const named = items.map((fields) => ({ ...fields, name: byWord.get(wordsOf(fields.name)) ?? things.find(fields.name) ?? fields.name }));
  if (new Set(named.map(({ name }) => wordsOf(name))).size < named.length) throw new ConvexError(TWO_NAMES);
  return named;
}

function sortedAll(rows: readonly Row[], items: readonly ItemFields[], mayAmend: (row: Row) => boolean): Sorted[] {
  const sorted = sortItems(rows, asOnTheList(rows, items), mayAmend);
  if (sorted.some(({ fate }) => fate === "over")) throw new ConvexError(`The Shopping List has at most ${MAX_OPEN_ITEMS} Items, and no room for all of these. Nothing was put on it`);
  return sorted;
}

function allInWords(items: readonly ItemFields[]): string {
  const words = items.map(inWords);
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}
function changesInWords(sorted: readonly Sorted[]): string {
  const of = (fate: Fate) => allInWords(sorted.filter((one) => one.fate === fate).map(({ fields }) => fields));
  const [came, amended] = [of("comes"), of("amended")];
  return [...(came ? [`put ${came} on the Shopping List`] : []), ...(amended ? [`gave ${amended} its amount on the Shopping List`] : [])].join(", and ");
}

// What became of one Item of a sentence. "again": it was Got lately. "waits" for a Parent
// since now, and "waiting" since before. `there` is the Item on the list as it was.
export type SaidItem = { item: ItemFields; became: "on" | "again" | "amended" | "there" | "waits" | "waiting"; there?: ItemFields };

// Puts many on the list in one go, or asks a Parent once for all of them. All or none.
// What is on the list already stays as it is, but for an amount where it has none and the
// caller may change it, as when one Item is added.
export async function addItems(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<SaidItem[]> {
  const said = parseSaid(raw);
  const decision = await requireAccess(ctx, caller, "food", askAs(askerOf(caller), "add"));
  const viewer = await viewerOf(ctx, caller);
  const now = Date.now();
  const sorted = sortedAll(await rowsFor(ctx, said), said, (row) => decideItem(viewer, "change", row) === "allow");
  const asked = decision === "propose" ? await askedItems(ctx, caller) : [];
  if (decision === "propose") {
    const items = sorted.filter(({ fate, fields }) => fate === "comes" && !isAsked(asked, fields)).map(({ fields }) => fields);
    if (items.length > 0) await applyOrPropose(ctx, caller, "items.add", { items });
  } else {
    await putSorted(ctx, caller, sorted, now);
    const did = changesInWords(sorted);
    if (caller.kind !== "member" && did !== "") await record(ctx, caller, did);
  }
  return sorted.map(({ fields, was, fate }, i) => {
    const item = said[i];
    if (fate !== "comes") return { item, became: fate === "amended" ? fate : "there", there: { name: was!.name, amount: was!.amount } };
    if (decision === "propose") return { item, became: isAsked(asked, fields) ? "waiting" : "waits" };
    return { item, became: was && isGotLately(was, now) ? "again" : "on" };
  });
}

// What the caller asked a Parent for already, so that a sentence sent twice asks once.
async function askedItems(ctx: QueryCtx, caller: Caller): Promise<ItemFields[]> {
  const waiting = (await waitingOf(ctx, caller)).filter(({ kind }) => kind === "items.add");
  return waiting.flatMap(({ args }) => parseSaid(JSON.parse(args)));
}
const isAsked = (asked: readonly ItemFields[], { name, amount }: ItemFields) => asked.some((one) => isSameThing(one.name, name) && (amount === undefined || one.amount === amount));

// What the caller brought in leaves the list again, but for what somebody got, changed,
// took off or asked for since. The Meals that it was for are to be put on the list again, but for
// `mealsStay`, which somebody did since. What an Agent put there leaves it this way too,
// for whoever may take each Item off.
export async function takeBack(ctx: MutationCtx, asking: Caller, came: readonly CameItem[], meals: readonly ListedMeal[] = []): Promise<{ gone: number; stays: number; mealsStay: number }> {
  const caller = await requireActor(ctx, asking);
  if (came.length > MAX_OPEN_ITEMS) throw new ConvexError("Expected the ids of Items");
  if (came.some(({ listedAt }) => listedAt === undefined)) throw new ConvexError(OLD_PAGE);
  const mealsStay = await takeBackListed(ctx, meals);
  const [viewer, who] = [await viewerOf(ctx, caller), await membersByName(ctx)];
  const whose = new Set<string>();
  let gone = 0;
  for (const { itemId, version, listedAt } of came) {
    const row = await rowOf(ctx, itemId);
    if (row?.status !== "open" || row.version !== version || row.listedAt !== listedAt) continue;
    if (row.addedBy !== caller.member._id && !(row.byAgent && decideItem(viewer, "takeOff", row) === "allow")) continue;
    await leave(ctx, row);
    whose.add(!row.byAgent ? "a list" : row.addedBy ? `${who(row.addedBy)?.name}'s Agent` : "the Family Agent");
    gone++;
  }
  if (gone > 0) await record(ctx, caller, `took ${gone === 1 ? "1 Item" : `${gone} Items`} of ${[...whose].join(" and ")} off the Shopping List`);
  return { gone, stays: came.length - gone, mealsStay };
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

// Whether the thing has its row: on the list, just got, or bought at some time.
export async function isItemKnown(ctx: QueryCtx, name: string): Promise<boolean> {
  return (await byWords(ctx, wordsOf(name))) !== null;
}
