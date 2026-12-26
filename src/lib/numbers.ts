import { ConvexError } from "convex/values";

// A number the Member typed, a comma read as a decimal point, or undefined
// when the field is empty.
export function typedNumber(raw: string, what: string): number | undefined {
  const text = raw.trim().replace(",", ".");
  if (text === "") return undefined;
  const n = Number(text);
  if (!Number.isFinite(n)) throw new ConvexError(`${what} is not a number`);
  return n;
}

// To so many decimals, without a zero at the end: 60, 61.25.
export function trimmed(n: number, decimals: number): string {
  const scale = 10 ** decimals;
  return String(Math.round(n * scale) / scale);
}
