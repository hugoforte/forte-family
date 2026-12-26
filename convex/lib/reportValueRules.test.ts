import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { MAX_VALUE_NAME, MAX_VALUE_RANGE, MAX_VALUE_UNIT, parseLine, readResult, RESULT_WORDS, sameLine } from "./reportValueRules";

const refusal = (run: () => unknown): string => {
  try {
    run();
  } catch (err) {
    if (err instanceof ConvexError) return String(err.data);
    throw err;
  }
  return "no refusal";
};

describe("a result", () => {
  it.each([
    ["98", "98", 98],
    [" 5.60 ", "5.60", 5.6],
    ["0.5", "0.5", 0.5],
    [".5", "0.5", 0.5],
    ["0", "0", 0],
    // A comma for the point, as many countries print it.
    ["5,6", "5.6", 5.6],
    ["13,25", "13.25", 13.25],
    ["0,123", "0.123", 0.123],
    ["1,2345", "1.2345", 1.2345],
    ["1234,567", "1234.567", 1234.567],
    // Commas between the thousands, where nothing else can be meant.
    ["1,234,567", "1234567", 1234567],
    ["1,234.5", "1234.5", 1234.5],
    ["-2.5", "-2.5", -2.5],
    ["−2.5", "-2.5", -2.5],
    ["+0.4", "0.4", 0.4],
    // As a lab prints a hormone.
    ["1.234", "1.234", 1.234],
  ])("%s is the number %s", (typed, text, value) => {
    expect(readResult(typed)).toEqual({ text, value });
  });

  it.each([
    ["<5", "<5"],
    ["< 0,3", "<0.3"],
    [">90", ">90"],
    ["<=5", "≤5"],
    [">= 5", "≥5"],
    ["≤5", "≤5"],
    ["Negative", "negative"],
    ["NOT  DETECTED", "not detected"],
  ])("%s is kept as %s, and counts as no number", (typed, text) => {
    expect(readResult(typed)).toEqual({ text });
  });

  it.each(["1,200", "12,345", "999,999", "<1,200", "-1,200"])("%s could be two numbers, so it is none", (typed) => {
    expect(refusal(() => readResult(typed))).toMatch(/^This can be read in two ways/);
  });

  it.each(["5.6.7", "5,6,7", "1.200,5", "1O2", "5 6", "5-10", "0-2", "5.6 H", "5.6*", "5.6%", "98 mg/dL", "4.5e3", "10^3", "007", "0142", "<", ">", "-", ".", "5.", "5,", "<<5", "--5", "neg", "O+", "1+", "Infinity", "NaN", "٥", "1/2"])(
    "%s is not guessed",
    (typed) => {
      expect(refusal(() => readResult(typed))).toMatch(/^The app cannot read this result/);
    },
  );

  it("is typed, and has no more digits than a lab prints", () => {
    for (const nothing of ["", "  ", undefined, null, 5.6, {}, ["5"]]) expect(refusal(() => readResult(nothing))).toBe("Type the result");
    expect(readResult("123456789.123")).toEqual({ text: "123456789.123", value: 123456789.123 });
    expect(refusal(() => readResult("1234567890.123"))).toMatch(/too long/);
  });

  it("reads as itself when it is read again, as a Child's is on approval", () => {
    for (const typed of ["5,60", "<=0,3", "1,234,567", "-2,5", ".5", "+7", ...RESULT_WORDS]) {
      const once = readResult(typed);
      expect(readResult(once.text)).toEqual(once);
    }
  });
});

describe("a line", () => {
  const LINE = { name: " LDL   cholesterol ", result: "98,0", unit: " mg/dL ", range: " under  130 " };

  it("keeps the lab's words, on one line each", () => {
    expect(parseLine(LINE)).toEqual({ name: "LDL cholesterol", result: "98.0", text: "98.0", value: 98, unit: "mg/dL", range: "under 130" });
    expect(parseLine({ name: "pH", result: "5.5" })).toEqual({ name: "pH", result: "5.5", text: "5.5", value: 5.5, unit: undefined, range: undefined });
  });

  it("says what is missing or too long, and never what was typed", () => {
    const long = (n: number) => "62.519 ".repeat(20).slice(0, n + 1).replaceAll(" ", "x");
    expect(refusal(() => parseLine({ ...LINE, name: " " }))).toBe("Type what was measured, such as LDL cholesterol");
    const refusals = [
      { name: long(MAX_VALUE_NAME) },
      { unit: long(MAX_VALUE_UNIT) },
      { range: long(MAX_VALUE_RANGE) },
      { result: "62.519 mg/dL" },
      { unit: "<62,519" },
      { unit: "62.519" },
    ].map((over) => refusal(() => parseLine({ ...LINE, ...over })));
    for (const said of refusals) expect(said).not.toMatch(/62[.,]?519|no refusal/);
    expect(refusals.at(-1)).toBe("This is a number, not a unit");
  });

  it.each(["under 62.519", "< 130", "≥40 mg/dL", "65 to 99", "65-99", "65,5 – 99"])("takes no range such as %s for a unit", (unit) => {
    expect(refusal(() => parseLine({ ...LINE, unit }))).toBe("This is a range, not a unit");
  });

  it("takes a unit with a number in it", () => {
    for (const unit of ["10^3/uL", "x10E3/µL", "mL/min/1.73", "g/cm²", "%"]) expect(parseLine({ ...LINE, unit }).unit).toBe(unit);
  });

  it("is the same only when all of it is", () => {
    const line = parseLine(LINE);
    expect(sameLine(line, { ...line, id: "x" })).toBe(true);
    for (const over of [{ name: "HDL" }, { result: "98" }, { unit: undefined }, { range: "under 100" }]) expect([over, sameLine(line, { ...line, ...over })]).toEqual([over, false]);
  });
});
