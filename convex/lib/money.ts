// An Allowance's money: a whole amount in the currency's smallest unit
// (cents for USD, yen for JPY) and its ISO 4217 code.
import { ConvexError } from "convex/values";

export type Money = { amount: number; currency: string };

// Counted in the smallest unit: a million dollars in cents, a hundred
// million yen.
const MAX_AMOUNT = 100_000_000;

let currencies: Set<string> | undefined;

function digitsOf(currency: string): number {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

// Intl formats any three capital letters, so only its list of currencies
// tells a real code from a typo.
export function isCurrency(code: string): boolean {
  currencies ??= new Set(Intl.supportedValuesOf("currency"));
  return currencies.has(code);
}

export function formatMoney(money: Money): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: money.currency }).format(
    money.amount / 10 ** digitsOf(money.currency),
  );
}

// "2.5" or "2,5" dollars is 250 cents. Refuses what is not a number, and
// digits the currency has no unit for, rather than rounding them away.
export function toMinorUnits(typed: string, currency: string): number {
  if (!isCurrency(currency)) throw new ConvexError("That is not a currency");
  const match = /^(\d+)(?:[.,](\d+))?$/.exec(typed.trim());
  if (!match) throw new ConvexError("Type the Allowance as a number, like 5 or 2.50");
  const digits = digitsOf(currency);
  const fraction = match[2] ?? "";
  if (fraction.length > digits) {
    throw new ConvexError(digits === 0 ? `An Allowance in ${currency} has no decimals` : `An Allowance in ${currency} has at most ${digits} decimals`);
  }
  return Number(match[1]) * 10 ** digits + Number(fraction.padEnd(digits, "0") || "0");
}

export function toMajorUnits(money: Money): string {
  return String(money.amount / 10 ** digitsOf(money.currency));
}

export function parseAllowance(raw: unknown): Money {
  if (typeof raw !== "object" || raw === null) throw new ConvexError("An Allowance has an amount and a currency");
  const { amount, currency } = raw as Record<string, unknown>;
  if (typeof currency !== "string" || !isCurrency(currency)) throw new ConvexError("That is not a currency");
  if (!Number.isInteger(amount) || (amount as number) <= 0 || (amount as number) > MAX_AMOUNT) {
    throw new ConvexError("An Allowance is more than nothing, in whole cents");
  }
  return { amount: amount as number, currency };
}
