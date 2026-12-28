import type { ReactNode } from "react";
import { sameLine, type ValueLine } from "../../convex/lib/reportValueRules";
import { countText, doubtsOf, resultText } from "../lib/reportValues";

// A value of a report as it reads everywhere in Health: the lab's own words,
// and nothing said of them.
export function ReportValueText({ value, children }: { value: ValueLine; children?: ReactNode }) {
  return (
    <div className="row-main">
      <p className="row-title">
        {value.name} <span className="report-result">{resultText(value)}</span>
      </p>
      {value.range !== undefined && <p className="meta">The lab's range: {value.range}</p>}
      {children}
    </div>
  );
}

// What a change of a report's values adds, changes and takes away, for whoever
// asked for it and for the Parent who decides.
export function ValuesChange({ now, then, today, isDeciding = false }: { now: ValueLine[]; then: ValueLine[]; today: number; isDeciding?: boolean }) {
  const before = (line: ValueLine) => (line.id === undefined ? undefined : now.find(({ id }) => id === line.id));
  const added = then.filter((line) => before(line) === undefined);
  const changed = then.filter((line) => before(line) && !sameLine(before(line)!, line));
  const removed = now.filter(({ id }) => !then.some((line) => line.id === id));
  const same = then.length - added.length - changed.length;
  // The Parent looks twice where the page would have asked the Child to.
  const doubts = (line: ValueLine) => (isDeciding ? doubtsOf(line, { others: then.filter((other) => other !== line), now: today }) : []);
  const part = (label: string, lines: ValueLine[], more: (line: ValueLine) => ReactNode = () => null) =>
    lines.length > 0 && (
      <div>
        <p className="meta">{label}</p>
        <ul aria-label={label} className="list">
          {lines.map((line, i) => (
            <li key={i}>
              <ReportValueText value={line}>{more(line)}</ReportValueText>
            </li>
          ))}
        </ul>
      </div>
    );
  const twice = (line: ValueLine) =>
    doubts(line).map((doubt) => (
      <p key={doubt} className="meta look-twice">
        {doubt}
      </p>
    ));
  return (
    <>
      {part(`${countText(added.length)} to add`, added, twice)}
      {part(`${countText(changed.length)} to change`, changed, (line) => {
        const was = before(line)!;
        return (
          <>
            <p className="meta">
              It is now {was.name} {resultText(was)}
              {was.range !== undefined && `, the lab's range: ${was.range}`}
            </p>
            {twice(line)}
          </>
        );
      })}
      {part(`${countText(removed.length)} to delete`, removed)}
      {same > 0 && <p className="meta">{same === 1 ? "1 other value stays as it is." : `${same} other values stay as they are.`}</p>}
    </>
  );
}
