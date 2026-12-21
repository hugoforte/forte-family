import { describe, expect, it } from "vitest";
import { durationText, distanceText, fromKg, setsText, toKg, weightInput, weightText } from "./training";

const set = (reps: number, weightKg: number, kind = "normal", done = true) => ({ kind, reps, weightKg, done });

describe("training text", () => {
  it("shows weights in the Member's unit, to a tenth, and reads them back in kilograms", () => {
    expect(weightText(60, "kg")).toBe("60 kg");
    expect(weightText(toKg(135, "lb"), "lb")).toBe("135 lb");
    expect(weightText(61.235, "kg")).toBe("61.2 kg");
    expect(weightInput(toKg(132.5, "lb"), "lb")).toBe("132.5");
    expect(weightInput(undefined, "kg")).toBe("");
    expect(fromKg(toKg(225, "lb"), "lb")).toBeCloseTo(225, 9);
  });

  it("shows times and distances", () => {
    expect(durationText(45)).toBe("45 s");
    expect(durationText(125)).toBe("2:05");
    expect(durationText(3725)).toBe("1:02:05");
    expect(distanceText(400)).toBe("400 m");
    expect(distanceText(5250)).toBe("5.3 km");
  });

  it("sums up Sets that are alike, lists the rest, and leaves out Sets not done", () => {
    expect(setsText([set(5, 60), set(5, 60), set(5, 60)], "kg")).toBe("3 × 5 at 60 kg");
    expect(setsText([set(5, 60), set(3, 62.5)], "kg")).toBe("5 reps × 60 kg, 3 reps × 62.5 kg");
    expect(setsText([set(5, 20, "warmup"), set(5, 60), set(5, 60, "normal", false)], "kg")).toBe("5 reps × 20 kg (warm-up), 5 reps × 60 kg");
    expect(setsText([{ kind: "normal", durationS: 60, done: true }], "kg")).toBe("1:00");
    expect(setsText([set(5, 60, "normal", false)], "kg")).toBe("No Sets done");
  });
});
