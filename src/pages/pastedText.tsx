import type { Line } from "../lib/pastedLines";

// What the pages that take a pasted list say of its lines.

export const linesText = (count: number) => (count === 1 ? "1 line" : `${count} lines`);
export const count = (n: number) => n.toLocaleString("en-US");

const FEW = 3;
const SHORT = 60;
const inShort = (title: string) => (title.length > SHORT ? `${title.slice(0, SHORT).replace(/[\uD800-\uDBFF]$/, "")}…` : title);
// The first few of them.
export function Some({ lines, withLength = false }: { lines: Line[]; withLength?: boolean }) {
  return (
    <>
      {lines.slice(0, FEW).map(({ number, title }, i) => (
        <span key={number}>
          {i > 0 && ", "}line {number} “<bdi>{inShort(title)}</bdi>”{withLength && ` (${count(title.length)})`}
        </span>
      ))}
      {lines.length > FEW && ` and ${count(lines.length - FEW)} more`}.
    </>
  );
}

// What was taken away from a line, for whoever looks whether it is right.
export function takenText({ without, hidden }: Line): string {
  const taken = [...(without ? [`“${without}”`] : []), ...(hidden > 0 ? [hidden === 1 ? "a sign that cannot be seen" : `${hidden} signs that cannot be seen`] : [])];
  return taken.length > 0 ? `Without ${taken.join(" and ")}` : "";
}
