import { describe, expect, it } from "vitest";
import type { ValueLine } from "../../convex/lib/reportValueRules";
import { byTest, doubtsOf, isSameUnit, resultText, TEST_NAMES, unitFor, unitNote, unitsOf, type EarlierValue } from "./reportValues";

const NOW = new Date(2026, 11, 26, 10).getTime();
const at = new Date(2026, 2, 3, 12).getTime();
const last: EarlierValue[] = [
  { name: "LDL cholesterol", result: "142", unit: "mg/dL", at },
  { name: "Zinc", result: "80", unit: "ug/dL", at },
  { name: "CRP", result: "<5", unit: "mg/L", at },
];
const doubts = (name: string, result: string, unit?: string, range?: string, others: { name: string; result: string }[] = []) => doubtsOf({ name, result, unit, range }, { others, earlier: last, now: NOW });

describe("what a value makes the page ask", () => {
  it.each([
    ["one as last time", ["LDL cholesterol", "98", "mg/dL", "under 130"]],
    ["one above the lab's range, as an ill person has", ["CRP", "22", "mg/L", "under 5"]],
    ["one of a test it does not know", ["Selenium", "100000", "furlongs"]],
    ["words", ["Glucose", "negative"]],
    ["less than the lab can measure", ["CRP", "<5", "mg/L", "0 to 5"]],
    ["a unit written in another way", ["Ferritin", "38", "NG / ml"]],
    ["the other sign for micro, and mc for it", ["Zinc", "82", "mcg/dL"]],
    ["nought", ["CRP", "0", "mg/L", "0 to 5"]],
  ])("is nothing for %s", (_what, [name, result, unit, range]) => {
    expect(doubts(name, result, unit, range)).toEqual([]);
  });

  it.each([
    ["mmol/L typed as mg/dL", ["Glucose", "5.4", "mg/dL"], ["5.4 mg/dL is hardly possible for Glucose. Look at the point and at the unit."]],
    ["mg/dL typed as mmol/L", ["Glucose", "98", "mmol/L"], ["98 mmol/L is hardly possible for Glucose. Look at the point and at the unit."]],
    ["a unit that no lab prints for it", ["Ferritin", "38", "mg/dL"], ["Labs print Ferritin in ng/mL or µg/L, and this says mg/dL."]],
    ["no unit where labs print one", ["LDL", "98"], ["It has no unit. Labs print LDL in mg/dL or mmol/L."]],
    ["no unit for less than something", ["CRP", "<5"], ["It has no unit. Labs print CRP in mg/L or mg/dL."]],
    ["a slip of ten times, up", ["Zinc", "800", "µg/dL"], ["That is far from the last one, 80 ug/dL on Mar 3. Look at the point."]],
    ["a slip of ten times, down, under another name of the test", ["LDL-C", "15", "mg/dL"], ["That is far from the last one, 142 mg/dL on Mar 3. Look at the point."]],
    ["a slip beside the lab's range, with nothing before it", ["Selenium", "830", "µg/L", "70 to 120"], ["That is far from the range beside it. Look at the point, and at the range."]],
    ["the unit in the field of the range", ["Selenium", "80", "", "mcg/dL"], ["mcg/dL is a unit, and stands where the lab's range goes."]],
    ["the same, down", ["Selenium", "8.3", "µg/L", "> 70"], ["That is far from the range beside it. Look at the point, and at the range."]],
  ])("is to look twice for %s", (_what, [name, result, unit, range], said) => {
    expect(doubts(name, result, unit, range)).toEqual(said);
  });

  // 98 typed as 980: possible for a very ill person, so only what stands beside it can tell.
  it("is to look twice for a slip of ten times of a usual value, by its range or by the last one alone", () => {
    expect(doubtsOf({ name: "LDL", result: "980", unit: "mg/dL", range: "under 130" }, { now: NOW })).toEqual(["That is far from the range beside it. Look at the point, and at the range."]);
    for (const result of ["980", "15.1"]) {
      expect(doubts("LDL", result, "mg/dL")).toEqual(["That is far from the last one, 142 mg/dL on Mar 3. Look at the point."]);
    }
    for (const usual of [70, 85, 99]) {
      expect([usual, doubts("Selenium", String(usual), "µg/L", "70 to 99")]).toEqual([usual, []]);
      for (const slip of [usual * 10, usual / 10]) expect([slip, doubts("Selenium", String(slip), "µg/L", "70 to 99")]).toEqual([slip, ["That is far from the range beside it. Look at the point, and at the range."]]);
    }
  });

  it("is to look twice at a test that is in the list, under any of its names", () => {
    expect(doubts("ldl", "98", "mg/dL", undefined, [{ name: "LDL cholesterol", result: "98" }])).toEqual(["ldl is in the list already."]);
    expect(doubts("Selenium", "98", "µg/L", undefined, [{ name: "selenium", result: "98" }])).toEqual(["Selenium is in the list already."]);
  });

  it.each([
    ["1,000 to 1,500", "20000"],
    ["see page 2 of 3, or 4", "900"],
    ["reference 7", "900"],
  ])("does not read more from the range %s than is in it", (range, result) => {
    expect(doubts("Selenium", result, "µg/L", range)).toEqual([]);
  });

  // The words of the range that turn it around, and those that mean the same.
  it.each(["not over 130", "no more than 130", "not above 130", "max 130", "130 or lower", "lower than 130", "not to exceed 130"])("reads %s as the highest", (range) => {
    expect([doubts("Selenium", "980", "µg/L", range).length, doubts("Selenium", "20", "µg/L", range).length]).toEqual([1, 0]);
  });
  it.each(["not under 40", "no less than 40", "not below 40", "min 40", "40 or higher", "greater than 40"])("reads %s as the lowest", (range) => {
    expect([doubts("Selenium", "5", "µg/L", range).length, doubts("Selenium", "300", "µg/L", range).length]).toEqual([1, 0]);
  });
  it.each(["-2.0 to 2.0", "−2 - +2", "-3 to -1"])("does not lose the minus of the range %s", (range) => {
    expect(doubts("Base excess", "0.3", "mmol/L", range)).toEqual([]);
  });

  // 2.1 typed as 21 beside 0.4 to 4.5 is less than five times off.
  it("is to look twice for a slip of ten times of any value in the lab's range", () => {
    for (const usual of ["2.1", "1.6", "4.4"]) expect([usual, doubts("TSH", String(Number(usual) * 10), "mIU/L", "0.4 to 4.5").length]).toEqual([usual, 1]);
    for (const high of ["4.6", "8", "12"]) expect([high, doubts("TSH", high, "mIU/L", "0.4 to 4.5")]).toEqual([high, []]);
  });

  it("is to look twice for a slip against an earlier one in the same unit, when the last is in another", () => {
    const earlier = [{ name: "Zinc", result: "15", unit: "umol/L", at }, { name: "Zinc", result: "98", unit: "ug/dL", at: at - 1e10 }];
    expect(doubtsOf({ name: "Zinc", result: "980", unit: "ug/dL" }, { earlier, now: NOW })).toEqual([expect.stringMatching(/^That is far from an earlier one, 98 ug\/dL on .*\. Look at the point\.$/)]);
  });

  // The table is typed by hand: a pair of limits the wrong way round would ask at every value.
  it("knows each of its tests in units with room between their limits", () => {
    expect(new Set(TEST_NAMES).size).toBe(TEST_NAMES.length);
    for (const name of TEST_NAMES) {
      expect(unitsOf(name).length).toBeGreaterThan(0);
      for (const unit of unitsOf(name)) {
        const isAsked = (result: string) => doubtsOf({ name, result, unit }, { now: NOW }).length > 0;
        const usual = Array.from({ length: 400 }, (_, i) => String(Number((0.05 * 1.04 ** i).toPrecision(3)))).filter((result) => Number(result) < 1e5);
        const asked = usual.map(isAsked);
        expect([name, unit, asked.includes(false)]).toEqual([name, unit, true]);
        expect([name, unit, asked.at(-1)]).toEqual([name, unit, true]);
      }
    }
  });
});

// A blood count gives each kind of cell twice: how many, and how many of a hundred.
describe("a share and a count of the same name", () => {
  const share = { name: "Lymphocytes %", result: "33", unit: "%" };
  const count = { name: "Lymphocytes", result: "2.0", unit: "x10^9/L" };
  const plain = [{ name: "Neutrophils", result: "55", unit: "%", at }, { name: "Neutrophils", result: "3.4", unit: "x10^9/L", at }];
  it("are two tests", () => {
    const before = { ...count, result: "1.8" };
    expect(byTest<ValueLine>([share, count, ...plain, before])).toEqual([[share], [count, before], [plain[0]], [plain[1]]]);
    for (const [value, other] of [[share, count], [count, share], plain, [plain[1], plain[0]]]) expect(doubtsOf(value, { others: [other], now: NOW })).toEqual([]);
    expect(doubtsOf(share, { others: [{ ...share, name: "% lymphocytes" }], now: NOW })).toEqual(["Lymphocytes % is in the list already."]);
  });
  it("never lend each other their unit", () => {
    expect(unitFor("Lymphocytes %", [{ ...count, at }], undefined)).toBeNull();
    expect(unitFor("Lymphocytes", [{ ...share, at }], undefined)).toBeNull();
    expect(unitFor("Lymphocytes %", [{ ...count, at }, { ...share, at }], undefined)).toEqual({ unit: "%", from: { ...share, at } });
    // The name does not tell which of the two it is.
    expect(unitFor("Neutrophils", plain, undefined)).toBeNull();
    expect(unitNote({ ...plain[0], result: "57" }, plain)).toBeNull();
  });
  it("are one where labs print the test itself in %", () => {
    expect(byTest([{ name: "HbA1c", result: "5.6", unit: "%" }, { name: "Hemoglobin A1c %", result: "38", unit: "mmol/mol" }])).toHaveLength(1);
    expect(doubts("Body fat %", "24.1", "%")).toEqual([]);
    expect(doubts("Body fat %", "241", "%")).toEqual(["241% is hardly possible for Body fat %. Look at the point and at the unit."]);
    // A share of the proteins, and not the albumin that labs print in g/dL.
    expect(doubts("Albumin %", "58", "%")).toEqual([]);
  });
});

describe("another unit than last time", () => {
  it("is said, and that nothing is converted", () => {
    expect(unitNote({ name: "LDL", result: "3.7", unit: "mmol/L" }, last)).toBe("Last time it was in mg/dL. Nothing is converted.");
    expect(doubts("LDL", "3.7", "mmol/L")).toEqual([]);
  });
  it.each([
    [{ name: "LDL", result: "98", unit: "MG/DL" }],
    [{ name: "LDL", result: "negative" }],
    [{ name: "Selenium", result: "98", unit: "x" }],
  ])("is not found in %o", (value) => {
    expect(unitNote(value, last)).toBeNull();
  });
});

describe("the unit that is filled in", () => {
  it("is that of the same test in the newest report", () => {
    expect(unitFor("ldl-c", last, { unit: "mmol/L" })).toEqual({ unit: "mg/dL", from: last[0] });
  });
  it("is that of the value before, where labs print the test in it", () => {
    expect(unitFor("HDL", last, { unit: "mmol/L" })).toEqual({ unit: "mmol/L", from: "before" });
    expect(unitFor("Potassium", last, { unit: "mg/dL" })).toBeNull();
    expect(unitFor("Selenium", last, { unit: "mg/dL" })).toBeNull();
    expect(unitFor("HDL", last, undefined)).toBeNull();
  });
  it("is none for no name", () => {
    expect(unitFor(" - ", [{ name: "-", result: "1", unit: "g", at }], undefined)).toBeNull();
    expect(unitFor("", [{ name: "-", result: "1", unit: "g", at }], undefined)).toBeNull();
  });
});

describe("a value in words", () => {
  it.each([
    [{ result: "98", unit: "mg/dL" }, "98 mg/dL"],
    [{ result: "24.1", unit: "%" }, "24.1%"],
    [{ result: "negative" }, "negative"],
  ])("%o is %s", (value, text) => expect(resultText(value)).toBe(text));
  it("has units that are the same however they are written", () => {
    expect(isSameUnit("mL/min/1.73 m^2", "ml/min/1.73m2")).toBe(true);
    expect(isSameUnit(undefined, "")).toBe(true);
    expect(isSameUnit("mg/L", "mg/dL")).toBe(false);
  });
});
