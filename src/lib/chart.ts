// Where a chart's lines run. The drawing is a box as wide as WIDTH and as high
// as HEIGHT, stretched over whatever room the page has, so nothing here is in
// pixels; design/Chart.tsx draws it.
export const WIDTH = 1000;
export const HEIGHT = 400;

export type Point = { at: number; value: number };
export type Span = { from: number; to: number };
// From the lowest line across the chart to the highest, a step apart.
export type Axis = { low: number; step: number; lines: number[] };

// Between the lowest line and the highest.
const STEPS = 4;

// Lines at whole steps around every value, the values about in the middle.
// The first step is as small as it gets, so that a small change does not look
// like a large one.
export function axisOf(values: number[], steps: number[]): Axis {
  const [least, most] = [Math.min(...values), Math.max(...values)];
  // Doubled so often, a step holds any value there can be.
  for (let i = 0; i < steps.length + 64; i++) {
    // Past the last one it goes on by doubling.
    const step = steps[i] ?? steps[steps.length - 1] * 2 ** (i - steps.length + 1);
    const low = Math.max(0, (Math.round((least + most) / 2 / step) - STEPS / 2) * step);
    if (low <= least && low + STEPS * step >= most) return { low, step, lines: Array.from({ length: STEPS + 1 }, (_, n) => low + n * step) };
  }
  // Without the values: the browser's log would keep them (ADR-0012).
  throw new Error(`No lines across a chart hold these ${values.length} values, with ${steps.length} steps to pick from`);
}

const tidy = (n: number) => Math.round(n * 10) / 10;
const xOf = (at: number, { from, to }: Span) => tidy(((at - from) / (to - from)) * WIDTH);
const yOf = (value: number, { low, step }: Axis) => tidy((1 - (value - low) / (STEPS * step)) * HEIGHT);

const TWO_WEEKS = 14 * 24 * 60 * 60_000;

// The stretches of a line: it breaks where there is no value for much longer
// than is usual here, so that nobody reads a value where there is none. A
// tenth of the time shown is no break, but in a year two weeks are the most.
// The points are oldest first.
export function stretchesOf(points: Point[], { from, to }: Span): Point[][] {
  const apart = points.slice(1).map((p, i) => p.at - points[i].at);
  const usual = [...apart].sort((a, b) => a - b)[Math.floor(apart.length / 2)] ?? 0;
  const joined = Math.max(3 * usual, Math.min((to - from) / 10, TWO_WEEKS));
  const stretches: Point[][] = [];
  points.forEach((p, i) => {
    if (i > 0 && apart[i - 1] <= joined) stretches[stretches.length - 1].push(p);
    else stretches.push([p]);
  });
  return stretches;
}

// The line through each stretch, as an SVG path. One of a single point is
// left to dotsPath.
export function linePath(stretches: Point[][], span: Span, axis: Axis): string {
  return stretches
    .filter((stretch) => stretch.length > 1)
    .map((stretch) => stretch.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.at, span)} ${yOf(p.value, axis)}`).join(""))
    .join("");
}

// A dot on each point: a line of no length, whose round ends make a dot that
// stays round however far the drawing is stretched.
export function dotsPath(points: Point[], span: Span, axis: Axis): string {
  return points.map((p) => `M${xOf(p.at, span)} ${yOf(p.value, axis)}h0.01`).join("");
}

// What is between two values from one time to another, within the drawing.
export function boxOf({ low, high }: { low: number; high: number }, of: Span, span: Span, axis: Axis) {
  const [x, end] = [Math.max(0, xOf(of.from, span)), Math.min(WIDTH, xOf(of.to, span))];
  const y = yOf(high, axis);
  return { x, y, width: tidy(end - x), height: tidy(yOf(low, axis) - y) };
}
