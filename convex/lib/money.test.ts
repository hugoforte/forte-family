import { describe, expect, it } from "vitest";
import { formatMoney, parseAllowance, toMinorUnits } from "./money";

describe("money", () => {
  it("writes an amount in the currency's own smallest unit", () => {
    expect(formatMoney({ amount: 500, currency: "USD" })).toBe("$5.00");
    expect(formatMoney({ amount: 500, currency: "JPY" })).toBe("¥500");
  });

  it("reads a typed amount into the smallest unit", () => {
    expect(toMinorUnits("5", "USD")).toBe(500);
    expect(toMinorUnits("2.5", "USD")).toBe(250);
    expect(toMinorUnits("500", "JPY")).toBe(500);
    expect(toMinorUnits("abc", "USD")).toBeNaN();
  });

  it("refuses an Allowance that is not a positive whole amount in a real currency", () => {
    expect(parseAllowance({ amount: 500, currency: "USD" })).toEqual({ amount: 500, currency: "USD" });
    expect(() => parseAllowance({ amount: 0, currency: "USD" })).toThrow("An Allowance is more than nothing");
    expect(() => parseAllowance({ amount: 1.5, currency: "USD" })).toThrow("An Allowance is more than nothing");
    expect(() => parseAllowance({ amount: 500, currency: "usd!" })).toThrow("That is not a currency");
  });
});
