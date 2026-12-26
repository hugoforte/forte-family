import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { OBSERVATION_KINDS, parseObservation, type ObservationKind } from "../../convex/lib/observationRules";
import { fieldsOf, fromTyped, kindName, toTyped, valueParts, valueText } from "./health";

const NOW = Date.UTC(2026, 0, 15);
const KINDS = Object.keys(OBSERVATION_KINDS) as ObservationKind[];
const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    return err instanceof ConvexError ? (err.data as string) : String(err);
  }
  return "no refusal";
};

describe("a value as the Member reads it", () => {
  it.each([
    [{ kind: "weight", value: 61.2 }, "61.2 kg", "134.92 lb"],
    [{ kind: "weight", value: 70 }, "70 kg", "154.32 lb"],
    [{ kind: "bodyFat", value: 21.4 }, "21.4%", "21.4%"],
    [{ kind: "bloodPressure", value: 118, second: 76 }, "118/76 mmHg", "118/76 mmHg"],
    [{ kind: "pulse", value: 58 }, "58 bpm", "58 bpm"],
    [{ kind: "sleep", value: 450 }, "7 h 30 min", "7 h 30 min"],
    [{ kind: "sleep", value: 480 }, "8 h", "8 h"],
    [{ kind: "sleep", value: 25 }, "25 min", "25 min"],
    [{ kind: "sleep", value: 0 }, "0 min", "0 min"],
    [{ kind: "height", value: 150 }, "150 cm", "59.06 in"],
  ])("%o is %s, or %s", (o, metric, imperial) => {
    expect(valueText(o, "kg")).toBe(metric);
    expect(valueText(o, "lb")).toBe(imperial);
  });

  it("keeps the number apart from its unit, for a card", () => {
    expect(valueParts({ kind: "sleep", value: 450 }, "kg")).toEqual([
      { number: "7", unit: "h" },
      { number: "30", unit: "min" },
    ]);
    expect(valueParts({ kind: "bodyFat", value: 21.4 }, "kg")).toEqual([{ number: "21.4", unit: "%" }]);
  });

  it("shows a kind that this app does not know as its bare number", () => {
    expect(valueText({ kind: "steps", value: 9000 }, "kg")).toBe("9000");
    expect(kindName("steps")).toBe("Observation");
    expect(kindName("bloodPressure")).toBe("Blood pressure");
    expect(kindName("constructor")).toBe("Observation");
  });
});

describe("a value as the Member types it", () => {
  it("has fields for every kind, that say the unit", () => {
    expect(Object.fromEntries(KINDS.map((kind) => [kind, fieldsOf(kind, "kg").map((f) => f.label)]))).toEqual({
      weight: ["Weight in kg"],
      bodyFat: ["Body fat in %"],
      bloodPressure: ["Upper (systolic)", "Lower (diastolic)"],
      pulse: ["Beats a minute"],
      sleep: ["Hours", "Minutes"],
      height: ["Height in cm"],
    });
    expect(fieldsOf("weight", "lb")[0].label).toBe("Weight in lb");
    expect(fieldsOf("height", "lb")[0].label).toBe("Height in inches");
  });

  it("comes back as it was typed, in either unit, however it is stored", () => {
    for (const unit of ["kg", "lb"] as const) {
      for (const [kind, from, to] of [["weight", 5, 400], ["height", 30, 90]] as const) {
        for (let hundredths = from * 100; hundredths <= to * 100; hundredths += 25) {
          const typed = String(hundredths / 100);
          const stored = parseObservation(kind, { at: NOW, ...fromTyped(kind, [typed, ""], unit) }, NOW);
          expect([kind, unit, toTyped({ kind, ...stored }, unit)[0]]).toEqual([kind, unit, typed]);
        }
      }
    }
  });

  it("is stored in the kind's own unit", () => {
    expect(fromTyped("weight", ["150", ""], "lb").value).toBeCloseTo(68.039, 3);
    expect(fromTyped("height", ["60", ""], "lb").value).toBeCloseTo(152.4, 5);
    expect(fromTyped("weight", [" 61,5 ", ""], "kg")).toEqual({ value: 61.5 });
    expect(fromTyped("bloodPressure", ["118", "76"], "kg")).toEqual({ value: 118, second: 76 });
    expect(fromTyped("sleep", ["7", "30"], "kg")).toEqual({ value: 450 });
    expect(fromTyped("sleep", ["7,5", ""], "kg")).toEqual({ value: 450 });
    expect(fromTyped("sleep", ["", "25"], "kg")).toEqual({ value: 25 });
  });

  it("keeps the exact stored value when the Member left it as it was", () => {
    const stored = { kind: "weight", value: 61.237 };
    expect(toTyped(stored, "kg")).toEqual(["61.24", ""]);
    expect(fromTyped("weight", ["61.24", ""], "kg", stored)).toEqual({ value: 61.237 });
    expect(fromTyped("weight", ["61.25", ""], "kg", stored)).toEqual({ value: 61.25 });
    expect(toTyped({ kind: "sleep", value: 450 }, "kg")).toEqual(["7", "30"]);
    expect(toTyped({ kind: "bloodPressure", value: 118, second: 76 }, "kg")).toEqual(["118", "76"]);
  });

  it("is refused in the unit it was typed in, without repeating it", () => {
    expect(refusal(() => fromTyped("weight", ["", ""], "kg"))).toBe("Type the weight first");
    expect(refusal(() => fromTyped("weight", ["62.519 x", ""], "kg"))).toBe("Weight is not a number");
    expect(refusal(() => fromTyped("weight", ["701", ""], "kg"))).toBe("Weight is from 0.2 to 700 kg");
    expect(refusal(() => fromTyped("weight", ["2000", ""], "lb"))).toBe("Weight is from 0.45 to 1543.23 lb");
    expect(refusal(() => fromTyped("height", ["5", ""], "lb"))).toBe("Height is from 7.88 to 102.36 inches");
    expect(refusal(() => fromTyped("bloodPressure", ["118", ""], "kg"))).toBe("Type both numbers of the blood pressure");
    expect(refusal(() => fromTyped("bloodPressure", ["76", "118"], "kg"))).toBe("Blood pressure's lower number is below its upper number");
    expect(refusal(() => fromTyped("pulse", ["58.5", ""], "kg"))).toBe("Pulse is a whole number from 20 to 300 bpm");
    expect(refusal(() => fromTyped("sleep", ["", ""], "kg"))).toBe("Type the hours, the minutes or both");
    expect(refusal(() => fromTyped("sleep", ["25", ""], "kg"))).toBe("Sleep is from 0 to 24 hours");
    expect(refusal(() => fromTyped("sleep", ["-1", "70"], "kg"))).toBe("Sleep is from 0 to 24 hours");
  });

  it("never says a range whose own ends it refuses", () => {
    for (const unit of ["kg", "lb"] as const) {
      for (const kind of ["weight", "height"] as const) {
        const [, low, high] = /from ([\d.]+) to ([\d.]+)/.exec(refusal(() => fromTyped(kind, ["99999", ""], unit)))!;
        for (const end of [low, high]) {
          expect(refusal(() => parseObservation(kind, { at: NOW, ...fromTyped(kind, [end, ""], unit) }, NOW))).toBe("no refusal");
        }
      }
    }
  });
});
