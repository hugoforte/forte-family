import { describe, expect, it } from "vitest";
import { axisOf, boxOf, dotsPath, HEIGHT, linePath, stretchesOf, WIDTH } from "./chart";

const DAY = 24 * 60 * 60_000;
const span = { from: 0, to: 30 * DAY };
const days = (...at: number[]) => at.map((day) => ({ at: day * DAY, value: 60 }));
const STEPS = [5, 10, 20, 50, 100];

describe("axisOf", () => {
  it("draws lines at whole steps, around every value", () => {
    expect(axisOf([58, 66], STEPS)).toEqual({ low: 50, step: 5, lines: [50, 55, 60, 65, 70] });
    expect(axisOf([58, 90], STEPS).lines).toEqual([50, 60, 70, 80, 90]);
  });

  it("puts one value, or several that are the same, in the middle", () => {
    expect(axisOf([60], STEPS).lines).toEqual([50, 55, 60, 65, 70]);
    expect(axisOf([60, 60, 60], STEPS).lines).toEqual([50, 55, 60, 65, 70]);
  });

  it("does not go below zero, and holds values that are far apart", () => {
    expect(axisOf([0, 3], STEPS).lines).toEqual([0, 5, 10, 15, 20]);
    expect(axisOf([20, 300], STEPS).lines).toEqual([0, 100, 200, 300, 400]);
    expect(axisOf([0.2, 700], [1, 2]).lines).toEqual([0, 256, 512, 768, 1024]);
  });

  it("holds every value there can be", () => {
    for (let least = 0; least < 120; least += 0.7) {
      for (let most = least; most < 400; most += 13.3) {
        const { lines, step } = axisOf([least, most], STEPS);
        expect([least, most, lines[0] <= least, lines[4] >= most, lines[4] - lines[0] === 4 * step]).toEqual([least, most, true, true, true]);
      }
    }
  });

  it("refuses what no lines can hold, rather than look for them forever", () => {
    for (const values of [[NaN, 60], [], [-1, 60]]) expect(() => axisOf(values, STEPS)).toThrow("No lines");
    expect(() => axisOf([60], [])).toThrow("No lines");
  });
});

describe("a line", () => {
  const axis = axisOf([50, 70], STEPS);

  it("runs from the left to the right, higher for more", () => {
    const points = [
      { at: 0, value: 50 },
      { at: 3 * DAY, value: 60 },
      { at: 6 * DAY, value: 70 },
    ];
    expect(linePath(stretchesOf(points, span), span, axis)).toBe(`M0 ${HEIGHT}L${WIDTH / 10} ${HEIGHT / 2}L${WIDTH / 5} 0`);
    expect(dotsPath(points.slice(0, 2), span, axis)).toBe(`M0 ${HEIGHT}h0.01M${WIDTH / 10} ${HEIGHT / 2}h0.01`);
  });

  it("breaks where there is no value for long", () => {
    expect(stretchesOf(days(0, 1, 2, 10, 11), span).map((s) => s.length)).toEqual([3, 2]);
    expect(stretchesOf(days(0, 1, 2, 5, 6), span).map((s) => s.length)).toEqual([5]);
    // Once a week is no gap when that is how often there is one.
    expect(stretchesOf(days(1, 8, 15, 22, 29), span)).toHaveLength(1);
    expect(stretchesOf(days(1, 2, 3, 20), span).map((s) => s.length)).toEqual([3, 1]);
  });

  it("breaks after two weeks without a value in a year too, unless that is usual", () => {
    const year = { from: 0, to: 365 * DAY };
    expect(stretchesOf(days(0, 1, 2, 16, 17), year).map((s) => s.length)).toEqual([5]);
    expect(stretchesOf(days(0, 1, 2, 17, 18), year).map((s) => s.length)).toEqual([3, 2]);
    // A Height every three months.
    expect(stretchesOf(days(0, 90, 185, 280), year)).toHaveLength(1);
  });

  it("has nothing to draw through no value or one", () => {
    expect(stretchesOf([], span)).toEqual([]);
    expect(linePath(stretchesOf(days(3), span), span, axis)).toBe("");
    expect(dotsPath(days(15), span, axis)).toBe(`M${WIDTH / 2} ${HEIGHT / 2}h0.01`);
  });
});

describe("boxOf", () => {
  const axis = axisOf([50, 70], STEPS);
  it("covers a range from one time to another, and stays in the drawing", () => {
    expect(boxOf({ low: 55, high: 65 }, span, span, axis)).toEqual({ x: 0, y: HEIGHT / 4, width: WIDTH, height: HEIGHT / 2 });
    expect(boxOf({ low: 55, high: 65 }, { from: -60 * DAY, to: 30 * DAY }, span, axis)).toMatchObject({ x: 0, width: WIDTH });
    expect(boxOf({ low: 60, high: 60 }, { from: 15 * DAY, to: 30 * DAY }, span, axis)).toMatchObject({ x: WIDTH / 2, width: WIDTH / 2, height: 0 });
  });
});
