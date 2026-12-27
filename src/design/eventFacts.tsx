import type { EventRepeats } from "../../convex/lib/calendarRepeats";
import { firstNames } from "./calendarUi";
import { repeatsLines } from "../lib/eventRepeats";
import { timesThere, whenLines, type Occurrence } from "../lib/week";

// An Event in a few lines: beside the form of somebody who was too late with theirs, and
// in the list of what the app changed.

// `repeats` of a whole series, with the times of its first Event.
export type EventTold = Occurrence & { title?: string; place?: string; notes?: string; repeats?: EventRepeats; who: readonly { name: string }[] };

const factsOf = (e: EventTold, zone: string, now: number): { name: string; lines: string[] }[] => [
  { name: "What", lines: [e.title ?? "No title"] },
  { name: "When", lines: [...whenLines(e, zone, now), timesThere(e, zone) ?? []].flat() },
  { name: "Repeats", lines: e.repeats ? repeatsLines(e.repeats) : [] },
  { name: "Place", lines: [e.place ?? []].flat() },
  { name: "Note", lines: [e.notes ?? []].flat() },
  { name: "For", lines: [firstNames(e.who) || "the whole Family"] },
];

const Lines = ({ lines }: { lines: readonly string[] }) =>
  (lines.length === 0 ? ["none"] : lines).map((line) => (
    <span key={line} dir="auto" className="subline event-text">
      {line}{" "}
    </span>
  ));

// isTitled: under a heading that is its title already.
export function EventFacts({ e, zone, now, isTitled = false }: { e: EventTold; zone: string; now: number; isTitled?: boolean }) {
  return (
    <dl className="kv">
      {factsOf(e, zone, now)
        .filter(({ name, lines }) => lines.length > 0 && !(isTitled && name === "What"))
        .map(({ name, lines }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              <Lines lines={lines} />
            </dd>
          </div>
        ))}
    </dl>
  );
}

// What a change made different: before it, and after.
export function EventDifference({ was, is, zone, now }: { was: EventTold; is: EventTold; zone: string; now: number }) {
  const after = factsOf(is, zone, now);
  const pairs = factsOf(was, zone, now).map(({ name, lines }, i) => ({ name, before: lines, after: after[i].lines }));
  return (
    <dl className="kv">
      {pairs
        .filter(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after))
        .map(({ name, before, after }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              <span className="meta subline">Before: </span>
              <Lines lines={before} />
              <span className="meta subline">After: </span>
              <Lines lines={after} />
            </dd>
          </div>
        ))}
    </dl>
  );
}
