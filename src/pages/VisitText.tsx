import { visitTitle, type VisitFields } from "../../convex/lib/visitRules";
import { dayText } from "../lib/time";

// A Visit as it reads everywhere in Health: with whom, when, and the note in
// the lines it was written in.
export function VisitText({ visit, now }: { visit: VisitFields; now: number }) {
  return (
    <>
      <div className="row-main">
        <p className="row-title">{visitTitle(visit)}</p>
        <p className="meta">{dayText(visit.at, now)}</p>
      </div>
      <VisitNote note={visit.note} />
    </>
  );
}

export function VisitNote({ note }: { note: string | undefined }) {
  return note === undefined ? null : <p className="note visit-note">{note}</p>;
}
