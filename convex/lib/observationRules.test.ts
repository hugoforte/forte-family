import { describe, expect, it } from "vitest";
import { EARLIEST, OBSERVATION_KINDS, oneOf, parseObservation, type ObservationKind } from "./observationRules";

const NOW = Date.UTC(2026, 5, 1, 12, 0, 30);
const DAY = 24 * 60 * 60 * 1000;
const at = NOW;

function refusal(kind: unknown, raw: Record<string, unknown>): string {
  try {
    parseObservation(kind, { at, ...raw }, NOW);
  } catch (err) {
    return String((err as { data: unknown }).data);
  }
  throw new Error("expected a refusal");
}

describe("parseObservation", () => {
  it("takes each kind at both ends of its range, and nothing past them", () => {
    for (const [kind, k] of Object.entries(OBSERVATION_KINDS)) {
      const step = 10 ** -k.decimals;
      const second = "second" in k ? { min: k.second.min, max: k.second.max } : undefined;
      const low = { value: k.value.min, ...(second ? { second: second.min } : {}) };
      const high = { value: k.value.max, ...(second ? { second: second.max } : {}) };
      expect(parseObservation(kind, { at, ...low }, NOW)).toMatchObject(low);
      expect(parseObservation(kind, { at, ...high }, NOW)).toMatchObject(high);
      const range = `from ${k.value.min} to ${k.value.max} ${k.unit}`;
      expect(refusal(kind, { ...low, value: k.value.min - step })).toContain(range);
      expect(refusal(kind, { ...high, value: k.value.max + step })).toContain(range);
    }
  });

  it("asks a blood pressure for both numbers, the lower one below the upper one", () => {
    expect(parseObservation("bloodPressure", { at, value: 118, second: 76 }, NOW)).toMatchObject({ value: 118, second: 76 });
    expect(refusal("bloodPressure", { value: 118 })).toBe("Blood pressure's lower number is a whole number from 20 to 200 mmHg");
    expect(refusal("bloodPressure", { value: 118, second: 201 })).toBe("Blood pressure's lower number is a whole number from 20 to 200 mmHg");
    expect(refusal("bloodPressure", { value: 90, second: 90 })).toBe("Blood pressure's lower number is below its upper number");
    expect(refusal("weight", { value: 61, second: 2 })).toBe("Weight is one number, not two");
  });

  it("keeps the decimals each kind is stored with, and refuses a fraction of a whole one", () => {
    expect(parseObservation("weight", { at, value: 68.03885555 }, NOW).value).toBe(68.039);
    expect(parseObservation("height", { at, value: 180.3401 }, NOW).value).toBe(180.34);
    expect(parseObservation("bodyFat", { at, value: 21.44 }, NOW).value).toBe(21.4);
    // A typed half goes to the nearer side of the number a computer holds for
    // it: 150.015 is held as 150.01499…, and 150.025 as 150.02500…
    expect(parseObservation("height", { at, value: 150.015 }, NOW).value).toBe(150.01);
    expect(parseObservation("height", { at, value: 150.025 }, NOW).value).toBe(150.03);
    expect(refusal("pulse", { value: 61.5 })).toBe("Pulse is a whole number from 20 to 300 bpm");
  });

  it("keeps a negative zero as zero, which Convex stores apart and a page shows as -0", () => {
    expect(Object.is(parseObservation("sleep", { at, value: -0 }, NOW).value, 0)).toBe(true);
  });

  it("takes a time from 2000 to a day from now, to the minute", () => {
    expect(parseObservation("pulse", { at, value: 60 }, NOW).at).toBe(Date.UTC(2026, 5, 1, 12, 0));
    expect(parseObservation("pulse", { at: EARLIEST, value: 60 }, NOW).at).toBe(EARLIEST);
    expect(parseObservation("pulse", { at: NOW + DAY, value: 60 }, NOW).at).toBeLessThanOrEqual(NOW + DAY);
    const time = "An Observation's time is from the year 2000 to a day from now";
    for (const bad of [EARLIEST - 1, NOW + DAY + 1, Number.NaN, Infinity, "2026-06-01", null, undefined]) {
      expect(refusal("pulse", { at: bad, value: 60 })).toBe(time);
    }
  });

  it("refuses a kind it does not know, one of an object's own names included", () => {
    for (const kind of ["mood-31337", "labResult", "constructor", "", 5, undefined]) {
      expect(refusal(kind, { value: 1 })).toBe("An Observation's kind is one of weight, bodyFat, bloodPressure, pulse, sleep, height");
    }
  });

  it("never repeats what was typed", () => {
    const typed = [31337.25, "31337.25", Number.NaN, Infinity, { secret: "31337.25" }, ["31337.25"], null, true];
    for (const kind of Object.keys(OBSERVATION_KINDS) as ObservationKind[]) {
      for (const value of typed) {
        expect(refusal(kind, { value, second: value })).not.toMatch(/31337|secret|NaN|Infinity/);
        expect(refusal(kind, { value: 100, second: value ?? "31337.25" })).not.toMatch(/31337|secret|NaN|Infinity/);
      }
    }
  });
});

describe("oneOf", () => {
  it("names a kind in a sentence, one it does not know too", () => {
    expect(oneOf("weight")).toBe("a Weight");
    expect(oneOf("labResult")).toBe("an Observation");
    expect(oneOf("constructor")).toBe("an Observation");
  });
});
