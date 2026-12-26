import { describe, expect, it } from "vitest";
import type { Alert } from "../../convex/lib/healthRules";
import { OBSERVATION_KINDS } from "../../convex/lib/observationRules";
import { KG_PER_LB } from "../../convex/lib/trainingRules";
import { axisOf } from "./chart";
import { alertNote, alertWords, changeText, chartSentence, drawn, linesOf, rangesText, rangeText, spreadOf, stepsOf, unitOf, type Reader } from "./trends";

// All values are made up.
const NOW = new Date(2026, 11, 25, 20, 0).getTime();
const DAY = 24 * 60 * 60_000;

describe("a range as the Member reads it", () => {
  it.each([
    ["pulse", { low: 57.7, high: 63.2 }, "58 to 63 bpm", "58 to 63 bpm"],
    ["pulse", { low: 60, high: 60.3 }, "60 bpm", "60 bpm"],
    ["weight", { low: 60.94, high: 62.37 }, "60.9 to 62.4 kg", "134.3 to 137.5 lb"],
    ["height", { low: 150, high: 152.4 }, "150 to 152.4 cm", "59.1 to 60 in"],
    ["bodyFat", { low: 21.44, high: 22 }, "21.4 to 22%", "21.4 to 22%"],
    ["sleep", { low: 430.4, high: 480 }, "7 h 10 min to 8 h", "7 h 10 min to 8 h"],
    ["sleep", { low: 480, high: 480 }, "8 h", "8 h"],
    ["steps", { low: 1, high: 2 }, "1 to 2", "1 to 2"],
  ])("%s %o is %s, or %s", (kind, range, metric, imperial) => {
    expect(rangeText(kind, range, "kg")).toBe(metric);
    expect(rangeText(kind, range, "lb")).toBe(imperial);
  });

  it("says both numbers of a blood pressure", () => {
    expect(rangesText("bloodPressure", { value: { low: 112, high: 124 }, second: { low: 70, high: 78 } }, "kg")).toBe("upper 112 to 124, lower 70 to 78 mmHg");
    expect(rangesText("pulse", { value: { low: 58, high: 63 } }, "kg")).toBe("58 to 63 bpm");
    expect(spreadOf([{ value: 118, second: 80 }, { value: 124, second: 76 }])).toEqual({ value: { low: 118, high: 124 }, second: { low: 76, high: 80 } });
  });
});

describe("a change", () => {
  it.each([
    ["height", { value: 150.2 }, { value: 152.4 }, "Up 2.2 cm", "Up 0.87 in"],
    ["weight", { value: 62.4 }, { value: 61.2 }, "Down 1.2 kg", "Down 2.65 lb"],
    ["weight", { value: 61.2 }, { value: 61.2 }, "The same", "The same"],
    // Less apart than the Member reads.
    ["weight", { value: 61.201 }, { value: 61.202 }, "The same", "The same"],
    ["sleep", { value: 480 }, { value: 415 }, "Down 1 h 5 min", "Down 1 h 5 min"],
    ["bodyFat", { value: 21.4 }, { value: 21.9 }, "Up 0.5%", "Up 0.5%"],
    ["bloodPressure", { value: 118, second: 78 }, { value: 122, second: 76 }, "Upper up 4, lower down 2 mmHg", "Upper up 4, lower down 2 mmHg"],
    ["bloodPressure", { value: 118, second: 78 }, { value: 118, second: 80 }, "Upper the same, lower up 2 mmHg", "Upper the same, lower up 2 mmHg"],
  ])("of %s from %o to %o is %s, or %s", (kind, from, to, metric, imperial) => {
    expect(changeText(kind, from, to, "kg")).toBe(metric);
    expect(changeText(kind, from, to, "lb")).toBe(imperial);
  });
});

describe("the lines across a chart", () => {
  it("stand at whole numbers of the unit shown, for every kind", () => {
    for (const kind of Object.keys(OBSERVATION_KINDS)) {
      const { value } = OBSERVATION_KINDS[kind as keyof typeof OBSERVATION_KINDS];
      for (const unit of ["kg", "lb"] as const) {
        const lines = linesOf(kind, axisOf([drawn(kind, value.min, unit), drawn(kind, value.max, unit)], stepsOf(kind, unit)));
        expect([kind, unit, lines.every((line) => /^\d+$/.test(line))]).toEqual([kind, unit, true]);
      }
    }
    expect(linesOf("sleep", axisOf([420, 480], stepsOf("sleep", "kg")))).toEqual(["6", "7", "8", "9", "10"]);
    expect(linesOf("weight", axisOf([drawn("weight", 150 * KG_PER_LB, "lb")], stepsOf("weight", "lb")))).toEqual(["146", "148", "150", "152", "154"]);
  });

  // A pound is less than half a kilogram: with lines a pound apart, the same
  // day's difference would look twice as large to one who reads pounds.
  it("make a small change of weight look about as small in pounds as in kilograms", () => {
    const share = (unit: "kg" | "lb") => {
      const [from, to] = [61, 61.8].map((kg) => drawn("weight", kg, unit));
      const { lines } = axisOf([from, to], stepsOf("weight", unit));
      return (to - from) / (lines[4] - lines[0]);
    };
    expect(share("kg")).toBeCloseTo(0.2);
    expect(share("lb") / share("kg")).toBeCloseTo(1.1, 1);
  });

  it("have their unit once", () => {
    expect(["weight", "height", "sleep", "pulse", "bodyFat", "steps"].map((kind) => unitOf(kind, "lb"))).toEqual(["lb", "in", "hours", "bpm", "%", ""]);
  });
});

describe("a chart, said in a sentence", () => {
  const points = [61, 64, 62].map((value, i) => ({ at: NOW - (2 - i) * DAY, value }));
  it("says how many, from when to when, between what, the latest and the Baseline", () => {
    expect(chartSentence("pulse", points, { value: { low: 58, high: 63 } }, "kg", NOW)).toBe(
      "Pulse: 3 Observations from Dec 23 to Dec 25, 61 to 64 bpm. The latest is 62 bpm. The Baseline is 58 to 63 bpm.",
    );
    expect(chartSentence("pulse", points.slice(2), undefined, "kg", NOW)).toBe("Pulse: one Observation, 62 bpm on Dec 25.");
    expect(chartSentence("bloodPressure", points.map((p) => ({ ...p, second: 40 })), undefined, "kg", NOW)).toBe(
      "Blood pressure: 3 Observations from Dec 23 to Dec 25, upper 61 to 64, lower 40 mmHg. The latest is 62/40 mmHg.",
    );
  });
});

describe("an Alert", () => {
  const day = Date.UTC(2026, 11, 25) / DAY;
  const alert: Alert = { part: "value", side: "above", from: day - 3, to: day, usual: { low: 57.7, high: 63.2 } };
  const words = (kind: string, over: Partial<Alert>, who: Reader["who"]) => Object.values(alertWords(kind, { ...alert, ...over }, { who }, "kg"));

  it("says what is seen and over which days, to the Member, a Child and a Parent", () => {
    expect(words("pulse", {}, "me")).toEqual(["Pulse above your Baseline", "It was above your usual 58 to 63 bpm on 4 days in a row, Dec 22 to Dec 25."]);
    expect(words("pulse", { side: "below" }, { name: "Theo" })).toEqual(["Pulse below Theo's Baseline", "It was below Theo's usual 58 to 63 bpm on 4 days in a row, Dec 22 to Dec 25."]);
    expect(words("pulse", {}, "childThemselves")).toEqual([
      "Your Pulse is higher than usual for you",
      "It was above 58 to 63 bpm on 4 days in a row, Dec 22 to Dec 25. Your Parents see this too.",
    ]);
  });

  it("says which number of a blood pressure", () => {
    expect(words("bloodPressure", {}, "me")[0]).toBe("Blood pressure (upper number) above your Baseline");
    expect(words("bloodPressure", { part: "second", side: "below" }, "childThemselves")[0]).toBe("Your Blood pressure (lower number) is lower than usual for you");
  });

  // The days of a drift count in the Baseline too. After 22 to 27 days with a
  // value an Alert stands for one day, however long the drift goes on.
  it("says that its end is not always a return to what was usual", () => {
    expect(alertNote({ who: "me" })).toContain("It goes when they are back in it, or once they have stayed long enough to count as usual.");
    expect(alertNote({ who: { name: "Theo" } })).toContain("It goes when they are back in it, or once they have stayed long enough to count as usual.");
    expect(alertNote({ who: "childThemselves" })).toContain("This goes when they are back to usual, or once the new ones have become your usual.");
  });

  it("names no cause, gives no advice and frightens nobody", () => {
    for (const who of ["me", "childThemselves", { name: "Theo" }] as const) {
      expect(alertNote({ who })).toContain("It does not know why");
      expect(alertNote({ who })).toContain("not medical advice");
      const all = [...words("pulse", {}, who), ...words("sleep", { side: "below" }, who), alertNote({ who })].join(" ");
      expect(all).not.toMatch(/because|should|doctor|risk|danger|warning|abnormal|too (high|low)|!/i);
    }
  });
});
