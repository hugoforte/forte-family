import { describe, expect, it } from "vitest";
import { formatMoney, isCurrency, parseAllowance, toMinorUnits } from "./money";

describe("money", () => {
  it("writes an amount in the currency's own smallest unit", () => {
    expect(formatMoney({ amount: 500, currency: "USD" })).toBe("$5.00");
    expect(formatMoney({ amount: 500, currency: "JPY" })).toBe("¥500");
  });

  it("reads a typed amount into the smallest unit, with a dot or a comma", () => {
    expect(toMinorUnits("5", "USD")).toBe(500);
    expect(toMinorUnits("2.5", "USD")).toBe(250);
    expect(toMinorUnits("2,50", "SEK")).toBe(250);
    expect(toMinorUnits(" 0.07 ", "USD")).toBe(7);
    expect(toMinorUnits("500", "JPY")).toBe(500);
    expect(toMinorUnits("1.234", "KWD")).toBe(1234);
  });

  it("refuses what is not a number, and digits the currency has no unit for", () => {
    expect(() => toMinorUnits("abc", "USD")).toThrow("Type the Allowance as a number");
    expect(() => toMinorUnits("1e3", "USD")).toThrow("Type the Allowance as a number");
    expect(() => toMinorUnits("-5", "USD")).toThrow("Type the Allowance as a number");
    expect(() => toMinorUnits("2.999", "USD")).toThrow("An Allowance in USD has at most 2 decimals");
    expect(() => toMinorUnits("2.5", "JPY")).toThrow("An Allowance in JPY has no decimals");
    expect(() => toMinorUnits("5", "SKE")).toThrow("That is not a currency");
  });

  it("knows a real currency from three letters that only look like one", () => {
    expect(isCurrency("SEK")).toBe(true);
    expect(isCurrency("USD")).toBe(true);
    expect(isCurrency("ZZZ")).toBe(false);
    expect(isCurrency("SKE")).toBe(false);
    expect(isCurrency("usd")).toBe(false);
  });

  it("refuses an Allowance that is not a positive whole amount in a real currency", () => {
    expect(parseAllowance({ amount: 500, currency: "USD" })).toEqual({ amount: 500, currency: "USD" });
    expect(() => parseAllowance({ amount: 0, currency: "USD" })).toThrow("An Allowance is more than nothing");
    expect(() => parseAllowance({ amount: 1.5, currency: "USD" })).toThrow("An Allowance is more than nothing");
    expect(() => parseAllowance({ amount: 500, currency: "usd!" })).toThrow("That is not a currency");
    expect(() => parseAllowance({ amount: 500, currency: "ZZZ" })).toThrow("That is not a currency");
  });
});
