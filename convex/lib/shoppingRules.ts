// The rules of the Shopping List (ADR-0015): what an Item may say, who does what
// with it, and what becomes of its row. Free of the database, so each rule is
// tested as a table (shoppingRules.test.ts); shopping.ts applies them.
import { ConvexError } from "convex/values";
import { decide, type AccessLevel, type CallerKind, type Change, type Decision } from "./accessRules";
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
  // When it was put on the list, which is its place there.
  listedAt: number;
  addedBy?: string;
  byAgent?: boolean;
  gotAt?: number;
  gotBy?: string;
  timesBought: number;
  // One more each time that it is put on, changed or taken off. A tick is none.
  version: number;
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

// --- Who does what. -----------------------------------------------------------

export type Asker = { kind: CallerKind; memberId?: string };
export type Viewer = Asker & { role?: "parent" | "child"; level: AccessLevel };
export type Ask = "add" | "change" | "takeOff";

// To add is everyone's own part in the one list. To change or take off is that of
// whoever added the Item, but for an Agent, whose delete always waits.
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

// Put on the list, or on it again: as it is typed now, and by whoever types it.
export const putOn = (was: Item | null, { name, amount }: ItemFields, by: Pick<Item, "addedBy" | "byAgent">, listedAt: number): Item => ({
  name,
  words: wordsOf(name),
  ...(amount !== undefined && { amount }),
  status: "open",
  listedAt,
  ...by,
  timesBought: was?.timesBought ?? 0,
  version: (was?.version ?? 0) + 1,
});

// Whether an Item on the list gets the amount that somebody typed for it: only one
// that has none, where nothing is lost.
export const takesAmount = (item: Pick<Item, "amount">, { amount }: Pick<Item, "amount">): boolean => item.amount === undefined && amount !== undefined;

// `version` is that of the Item on the screen of whoever ticks. In doubt the Item
// stays on the list: a late tick is not for one that was put on again since, or
// that somebody wants another amount of.
export type Tick = { version: number; got: boolean };
// "changed": it is still to buy. "gone": it is not on the list any more.
export type Ticked = { status: "applied" | "changed" | "gone" };

export function ticked(was: Item | null, { version, got }: Tick, by: string | undefined, now: number): Ticked & { row?: Item } {
  if (!was) return { status: "gone" };
  // It is so already.
  if (was.status === (got ? "got" : "open")) return { status: "applied" };
  if (was.version !== version) return { status: was.status === "open" ? "changed" : "gone" };
  if (got) return was.status === "open" ? { status: "applied", row: { ...was, status: "got", gotAt: now, gotBy: by, timesBought: was.timesBought + 1 } } : { status: "applied" };
  const { gotAt: _at, gotBy: _by, ...rest } = was;
  return { status: "applied", row: { ...rest, status: "open", timesBought: Math.max(0, was.timesBought - 1) } };
}

// Null for one that goes for good: what was never bought is a slip of the thumb,
// and should not come back as a suggestion.
export const takenOff = (was: Item): Item | null => (was.timesBought === 0 ? null : { ...was, status: "away", version: was.version + 1 });

// Which rows go so that there is room for one more.
export function toForget<T extends Item>(rows: readonly T[], now: number): T[] {
  const tooMany = rows.length + 1 - MAX_ITEMS;
  if (tooMany <= 0) return [];
  return rows
    .filter((row) => row.status !== "open" && !isGotLately(row, now))
    .sort((a, b) => a.listedAt - b.listedAt)
    .slice(0, tooMany);
}
