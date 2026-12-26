import type { ReactNode } from "react";
import type { Range } from "../../convex/lib/healthRules";
import { axisOf, boxOf, dotsPath, HEIGHT, linePath, stretchesOf, WIDTH, type Axis, type Point, type Span } from "../lib/chart";

// The app's own charts, drawn as SVG and stretched over the room there is. The
// words of one are HTML, so they grow with the Member's text and not with the
// drawing. A line through one or two numbers needs no library.

// Above so many points a dot on each would hide the line.
const DOTS = 60;

function Drawing({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

// One number over time; a blood pressure has two.
function Line({ points, span, axis }: { points: Point[]; span: Span; axis: Axis }) {
  const stretches = stretchesOf(points, span);
  // A value on its own has no line, so it always has its dot.
  const dotted = points.length <= DOTS ? points : stretches.flatMap((stretch) => (stretch.length === 1 ? stretch : []));
  return (
    <>
      <path className="chart-line" d={linePath(stretches, span, axis)} />
      <path className="chart-dots" d={dotsPath(dotted, span, axis)} />
      <path className="chart-newest" d={dotsPath(points.slice(-1), span, axis)} />
    </>
  );
}

// `lines` holds each number's points, oldest first, and `bands` the usual
// range of each, for the time of `usual`. `says` is all of it in a sentence:
// a screen reader hears that and not the marks.
export function Chart({
  says,
  lines,
  bands,
  span,
  usual,
  steps,
  unit,
  marksOf,
  dates,
}: {
  says: string;
  lines: Point[][];
  bands: Range[];
  span: Span;
  usual: Span;
  steps: number[];
  unit: string;
  marksOf: (axis: Axis) => string[];
  dates: string[];
}) {
  const axis = axisOf([...lines.flatMap((points) => points.map((p) => p.value)), ...bands.flatMap(({ low, high }) => [low, high])], steps);
  return (
    <div role="img" aria-label={says} className="chart">
      <p className="chart-unit">{unit}</p>
      <div className="chart-marks">
        {marksOf(axis)
          .reverse()
          .map((mark) => (
            <span key={mark}>{mark}</span>
          ))}
      </div>
      <div className="chart-plot">
        <Drawing>
          <path className="chart-grid" d={axis.lines.map((_, i) => `M0 ${(i * HEIGHT) / (axis.lines.length - 1)}H${WIDTH}`).join("")} />
          {bands.map((band, i) => {
            const { x, y, width, height } = boxOf(band, usual, span, axis);
            return (
              <g key={i}>
                <rect className="chart-band" x={x} y={y} width={width} height={height} />
                <path className="chart-edge" d={`M${x} ${y}h${width}M${x} ${y + height}h${width}`} />
              </g>
            );
          })}
          {lines.map((points, i) => (
            <Line key={i} points={points} span={span} axis={axis} />
          ))}
        </Drawing>
      </div>
      <div className="chart-dates">
        {dates.map((date) => (
          <span key={date}>{date}</span>
        ))}
      </div>
    </div>
  );
}

// The shape of a trend on a card that says the value itself, so a screen
// reader skips it. Nothing to draw with fewer than two values.
export function Spark({ lines, span, steps }: { lines: Point[][]; span: Span; steps: number[] }) {
  if (lines[0].length < 2) return null;
  const axis = axisOf(lines.flatMap((points) => points.map((p) => p.value)), steps);
  return (
    <span className="spark">
      <Drawing>
        {lines.map((points, i) => (
          <g key={i}>
            <path className="chart-line" d={linePath(stretchesOf(points, span), span, axis)} />
            <path className="chart-newest" d={dotsPath(points.slice(-1), span, axis)} />
          </g>
        ))}
      </Drawing>
    </span>
  );
}
