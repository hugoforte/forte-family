// An Allowance's money: a whole amount in the currency's smallest unit
// (cents for USD, yen for JPY) and its ISO 4217 code.
import { ConvexError } from "convex/values";

export type Money = { amount: number; currency: string };

// A million dollars' worth of cents is no Allowance.
const MAX_AMOUNT = 100_000_000;

function digitsOf(currency: string): number {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function isCurrency(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try {
    digitsOf(code);
    return true;
  } catch {
    return false;
  }
}

export function formatMoney(money: Money): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: money.currency }).format(
    money.amount / 10 ** digitsOf(money.currency),
  );
}

// "2.5" dollars is 250 cents. NaN for what is not a number.
export function toMinorUnits(typed: string, currency: string): number {
  if (!/^\d+(\.\d+)?$/.test(typed.trim())) return NaN;
  return Math.round(Number(typed) * 10 ** digitsOf(currency));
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
