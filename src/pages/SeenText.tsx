import { goesAlong, type Seen } from "../lib/sharing";
import { schedulesAt } from "../lib/medications";
import { formatDate } from "../lib/time";
import { DocumentText } from "./DocumentText";
import { kindName } from "../lib/health";
import { MedicationText, NextSchedule } from "./MedicationText";
import { VisitText } from "./VisitText";

// A record as another Member reads it when it is shared with them. The Owner,
// before they share it, and a Parent who says yes read the very same.
export function SeenText({ seen, now }: { seen: Seen; now: number }) {
  if (seen.what === "visit") return <VisitText visit={seen} now={now} />;
  if (seen.what === "document") return <DocumentText document={seen} now={now} />;
  if (seen.what === "medication") return <SeenMedication {...seen} now={now} />;
  return (
    <div className="row-main">
      <p className="row-title">{kindName(seen.kind)}</p>
      <p className="meta">Each new value</p>
    </div>
  );
}

function SeenMedication({ name, schedules, stoppedAt, now }: Extract<Seen, { what: "medication" }> & { now: number }) {
  if (stoppedAt !== undefined) {
    const { amount } = schedules[schedules.length - 1];
    return (
      <div className="row-main">
        <p className="row-title">
          {name}
          {amount !== undefined && <span className="meta"> {amount}</span>}
        </p>
        <p className="meta">Stopped {formatDate(stoppedAt, now)}</p>
      </div>
    );
  }
  const { current, next } = schedulesAt({ schedules }, now);
  const shown = current ?? next!;
  return (
    <>
      <MedicationText medication={{ name, ...shown }} now={now} span={shown} />
      {next && next !== shown && <NextSchedule next={next} now={now} />}
    </>
  );
}

export const GoesAlong = ({ seen }: { seen: Seen }) => (
  <ul aria-label="What goes along" className="bullets">
    {goesAlong(seen).map((line) => (
      <li key={line}>{line}</li>
    ))}
  </ul>
);
