// The Aisles of the Shopping List (glossary): which ones there are, and the order in
// which the Family walks past them. Which Aisle a thing is in by itself is in
// aisleWords.ts.
import { ConvexError } from "convex/values";
import { asObject } from "./parse";

// In the order that they have until somebody changes it. OTHER is not in it: what
// nobody and no list of words has a place for comes last, always.
export const AISLES = {
  produce: "Fruit and vegetables",
  bakery: "Bread",
  meat: "Meat and fish",
  dairy: "Dairy and eggs",
  dry: "Cans and dry food",
  snacks: "Snacks and sweets",
  drinks: "Drinks",
  household: "Cleaning and paper",
  care: "Bath and body",
  frozen: "Frozen",
} as const;
export const OTHER = "other";
export type AisleInOrder = keyof typeof AISLES;
export type Aisle = AisleInOrder | typeof OTHER;

export const FIRST_ORDER = Object.keys(AISLES) as AisleInOrder[];
const isInOrder = (raw: unknown): raw is AisleInOrder => typeof raw === "string" && Object.hasOwn(AISLES, raw);
export const isAisle = (raw: unknown): raw is Aisle => raw === OTHER || isInOrder(raw);
export const aisleName = (aisle: Aisle): string => (aisle === OTHER ? "Other" : AISLES[aisle]);

const NO_AISLE = "There is no such Aisle";
export function parseAisle(raw: unknown): Aisle | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isAisle(raw)) throw new ConvexError(NO_AISLE);
  return raw;
}

// Every Aisle once, from an order that was kept: one that this code does not know is
// left out, and one that the order does not know comes at its end.
export function orderFrom(kept: readonly string[] | undefined): AisleInOrder[] {
  const known = [...new Set((kept ?? []).filter(isInOrder))];
  return [...known, ...FIRST_ORDER.filter((aisle) => !known.includes(aisle))];
}

// One Aisle put before another one, or at the end. It says where, not how far, so two
// people who order at the same time both get what they asked for, and one that is
// sent twice does the same.
export type AisleMove = { aisle: AisleInOrder; before: AisleInOrder | null };

export function parseMove(raw: unknown): AisleMove {
  const { aisle, before = null } = asObject(raw);
  if (!isInOrder(aisle) || (before !== null && !isInOrder(before)) || aisle === before) throw new ConvexError(NO_AISLE);
  return { aisle, before };
}

export function moved(order: readonly AisleInOrder[], { aisle, before }: AisleMove): AisleInOrder[] {
  const others = order.filter((one) => one !== aisle);
  const at = before === null ? others.length : others.indexOf(before);
  return [...others.slice(0, at), aisle, ...others.slice(at)];
}
