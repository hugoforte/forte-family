// The rules of the Shopping List (ADR-0015): what an Item may say, who does what
// with it, and what becomes of its row. Free of the database, so each rule is
// tested as a table (shoppingRules.test.ts); shopping.ts applies them.
import { ConvexError } from "convex/values";
import { decide, type AccessLevel, type CallerKind, type Change, type Decision } from "./accessRules";
import { thingsByName } from "./aisleWords";
import { asObject } from "./parse";
import { wordsOf } from "./taskRules";

export const MAX_ITEM_NAME = 80;
export const MAX_ITEM_AMOUNT = 120;
// On the list at once.
export const MAX_OPEN_ITEMS = 200;
// All rows, with those that left the list and wait to be put on again.
export const MAX_ITEMS = 1000;
// A Got Item leaves the list by itself after this.
export const GOT_SHOWN_MS = 24 * 60 * 60_000;

// One row for each thing, for as long as the app knows it. "open" is on the list
// and to buy, "got" is on it and taken, "away" is not on it. The database holds a
// string, so one that this code does not know is not on the list either.
export type Item = {
  name: string;
  // The name as wordsOf has it, by which the row is found.
  words: string;
  amount?: string;
  status: string;
  // When it was put on the list, which is its place there. The least bit later each time
  // that somebody asks for it while it is there (askedAgain).
  listedAt: number;
  addedBy?: string;
  byAgent?: boolean;
  gotAt?: number;
  gotBy?: string;
  timesBought: number;
  // One more each time that it is put on, changed or taken off. A tick is none, and
  // another Aisle is none.
  version: number;
  // Where somebody put it. Absent while the list of words says it (aisleWords.ts).
  aisle?: string;
  // Somebody does not want it offered again.
  isLeftOut?: boolean;
};

export type ItemFields = { name: string; amount?: string };

const cleaned = (raw: string) => raw.normalize("NFC").replace(/\s+/g, " ").trim();

export function parseItem(raw: unknown): ItemFields {
  const args = asObject(raw);
  const name = typeof args.name === "string" ? cleaned(args.name) : "";
  if (name === "") throw new ConvexError("An Item needs a name");
  if (name.length > MAX_ITEM_NAME) throw new ConvexError(`An Item's name is at most ${MAX_ITEM_NAME} characters`);
  if (args.amount === undefined || args.amount === null) return { name };
  if (typeof args.amount !== "string") throw new ConvexError("An Item's amount must be text");
  const amount = cleaned(args.amount);
  if (amount.length > MAX_ITEM_AMOUNT) throw new ConvexError(`An Item's amount is at most ${MAX_ITEM_AMOUNT} characters`);
  return amount === "" ? { name } : { name, amount };
}

export function parseGotIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length > MAX_ITEMS || !raw.every((id) => typeof id === "string" && id !== "")) throw new ConvexError("Expected the ids of Items");
  return [...new Set(raw as string[])];
}

// A pasted list, one Item a line.
export function parseItems(raw: unknown, least = 1): ItemFields[] {
  const { items } = asObject(raw);
  if (!Array.isArray(items) || items.length < least || items.length > MAX_ITEMS) throw new ConvexError(`Expected 1 to ${MAX_ITEMS} Items`);
  return items.map(parseItem);
}

// What an Agent puts on the list at once: as much as a person asks for in one sentence,
// or reads out of a Recipe.
export const MAX_SAID_ITEMS = 40;
export const SAID_TWICE = "The same Item is in this twice, with two amounts. Send it once, with the amount that is meant";
// One thing once, also as "lemon" and "lemons".
export function parseSaid(raw: unknown): ItemFields[] {
  const { items } = asObject(raw);
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_SAID_ITEMS) throw new ConvexError(`Expected 1 to ${MAX_SAID_ITEMS} Items at once`);
  const [things, said] = [thingsByName<ItemFields>(), [] as ItemFields[]];
  for (const one of items.map(parseItem)) {
    const same = things.find(one.name);
    if (!same) {
      things.add(one.name, one);
      said.push(one);
    } else if (same.amount === undefined) same.amount = one.amount;
    else if (one.amount !== undefined && one.amount !== same.amount) throw new ConvexError(SAID_TWICE);
  }
  return said;
}

// --- Who does what. -----------------------------------------------------------

export type Asker = { kind: CallerKind; memberId?: string };
export type Viewer = Asker & { role?: "parent" | "child"; level: AccessLevel };
export type Ask = "add" | "change" | "takeOff";

// To add is everyone's own part in the one list. To change or take off is that of
// whoever added the Item, but for an Agent, whose delete always waits. A Recipe goes by
// this rule too, with one more for an Agent (askAsRecipe in recipeRules.ts).
export function askAs(asker: Asker, ask: Ask, item: Pick<Item, "addedBy"> = {}): Change {
  if (ask === "add") return "doOwn";
  if (ask === "takeOff" && asker.kind !== "member") return "delete";
  if (asker.memberId !== undefined && item.addedBy === asker.memberId) return "doOwn";
  return ask === "change" ? "edit" : "delete";
}

export const decideItem = (viewer: Viewer, ask: Ask, item?: Pick<Item, "addedBy">): Decision =>
  decide(viewer.kind, viewer.level, askAs(viewer, ask, item), { area: "food", child: viewer.role === "child" });

// A tick says that somebody has the thing in their hand. So it is never a Proposal,
// which a Parent would read once everyone is home, and never an Agent's.
export const mayTick = ({ kind, level }: Pick<Viewer, "kind" | "level">): boolean => kind === "member" && level === "act";

// --- What becomes of a row. ---------------------------------------------------

export const isGotLately = (item: Pick<Item, "status" | "gotAt">, now: number): boolean => item.status === "got" && (item.gotAt ?? 0) > now - GOT_SHOWN_MS;

// Put on the list, or on it again: as it is typed now, and by whoever types it. It
// keeps the Aisle that somebody gave it, but not with another name.
export function putOn(was: Item | null, { name, amount, aisle }: ItemFields & { aisle?: string }, by: Pick<Item, "addedBy" | "byAgent">, listedAt: number): Item {
  const words = wordsOf(name);
  const where = aisle ?? (was?.words === words ? was.aisle : undefined);
  return {
    name,
    words,
    ...(amount !== undefined && { amount }),
    status: "open",
    listedAt,
    ...by,
    timesBought: was?.timesBought ?? 0,
    version: (was?.version ?? 0) + 1,
    ...(where !== undefined && { aisle: where }),
    ...(was?.isLeftOut && { isLeftOut: true }),
  };
}

// The least that a number of this size can grow by: 1/4096 of a millisecond until the year
// 2039, then twice that.
const leastStep = (time: number) => 2 ** (Math.floor(Math.log2(time)) - 52);
// Somebody asked for it while it is on the list, which stays as it is. It is no longer
// that of whoever put it there alone: takeBack and takeOff know that by when it was put there.
// The version stays, so a tick that is on its way from the shop counts. It keeps its place
// too: the Items of one list are a hundredth of a millisecond apart (putSorted), so one of
// them goes past the next only when it is asked for some 40 times before somebody gets it.
export const askedAgain = ({ listedAt }: Pick<Item, "listedAt">): Pick<Item, "listedAt"> => ({ listedAt: listedAt + leastStep(listedAt) });

// Bought this often, a thing is worth to be offered: twice may be chance.
export const OFTEN = 3;
// What was not on the list for this long is not bought often any more.
export const AGAIN_MS = 90 * 24 * 60 * 60_000;
export const MAX_AGAIN = 20;

// What the Family buys often and is not on the list, the most often first.
export const again = <T extends Item>(rows: readonly T[], now: number): T[] =>
  rows
    .filter((row) => row.timesBought >= OFTEN && !row.isLeftOut && row.status !== "open" && !isGotLately(row, now) && row.listedAt > now - AGAIN_MS)
    .sort((a, b) => b.timesBought - a.timesBought || a.words.localeCompare(b.words))
    .slice(0, MAX_AGAIN);

// Whether an Item on the list gets the amount that somebody typed for it: only one
// that has none, where nothing is lost.
export const takesAmount = (item: Pick<Item, "amount">, { amount }: Pick<Item, "amount">): boolean => item.amount === undefined && amount !== undefined;

// `version` is that of the Item on the screen of whoever ticks. In doubt the Item
// stays on the list: a late tick is not for one that was put on again since, or
// that somebody wants another amount of. `gotAt` names the tick to take back, and no
// other one is taken back then.
export type Tick = { version: number; got: boolean; gotAt?: number };
// "changed": it is still to buy, or, of a tick to take back, somebody else got it
// since. "gone": it is not on the list any more. With `gotAt` of the tick that this set,
// by which the page takes it back. Without it nothing changed: the tick is somebody
// else's.
export type Ticked = { status: "applied" | "changed" | "gone"; gotAt?: number };

export function ticked(was: Item | null, { version, got, gotAt }: Tick, by: string | undefined, now: number): Ticked & { row?: Item } {
  if (!was) return { status: "gone" };
  // It is so already.
  if (was.status === (got ? "got" : "open")) return { status: "applied" };
  if (was.version !== version) return { status: was.status === "open" ? "changed" : "gone" };
  if (!got && gotAt !== undefined && gotAt !== was.gotAt) return { status: "changed" };
  if (got) return was.status === "open" ? { status: "applied", gotAt: now, row: { ...was, status: "got", gotAt: now, gotBy: by, timesBought: was.timesBought + 1 } } : { status: "applied" };
  const { gotAt: _at, gotBy: _by, ...rest } = was;
  return { status: "applied", row: { ...rest, status: "open", timesBought: Math.max(0, was.timesBought - 1) } };
}

// Null for one that goes for good: what was never bought may be a slip of the thumb.
// With an Aisle that somebody gave it, it stays, or the next one would not have it.
export const takenOff = (was: Item): Item | null => (was.timesBought === 0 && was.aisle === undefined ? null : { ...was, status: "away", version: was.version + 1 });

// Which rows go so that there is room for so many more.
export function toForget<T extends Item>(rows: readonly T[], now: number, more = 1): T[] {
  const tooMany = rows.length + more - MAX_ITEMS;
  if (tooMany <= 0) return [];
  return rows
    .filter((row) => row.status !== "open" && !isGotLately(row, now))
    .sort((a, b) => a.listedAt - b.listedAt)
    .slice(0, tooMany);
}
