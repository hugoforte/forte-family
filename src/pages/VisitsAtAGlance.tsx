import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { visitTitle } from "../../convex/lib/visitRules";
import type { Ask } from "../../convex/lib/visits";
import type { Person } from "../design/healthUi";
import { useNow } from "../design/notices";
import { dayText, startOfDay } from "../lib/time";
import { asksWhatCame, ASKS_FOR_DAYS, isOver } from "../lib/visits";
import { useOpenVisit, type Visit } from "./openVisit";

// How many Visits ask what came of them here. The page of Visits has them all.
const ASKING = 3;

// The next Visit, and what came of the last ones, on the Health page. A note
// is not shown here: whoever stands beside the screen could read it. Without
// anything to say it is not there.
export function VisitsAtAGlance({ of, person }: { of: string; person: Person }) {
  const now = useNow();
  // As the page of Visits reads them, and kept as the page opened.
  const [cut] = useState(() => startOfDay(now, ASKS_FOR_DAYS));
  const since = useQuery(api.health.visitsSince, { memberId: person._id, since: cut });
  const asked = useQuery(api.health.visitsAsked, { memberId: person._id });
  const { unsaved, open } = useOpenVisit();
  const next = since?.visits.find((visit) => !isOver(visit, now));
  const asking = asked && since ? toAskAbout(since.visits, asked, now) : [];
  if (!next && asking.length === 0 && !unsaved) return null;

  const whose = { whose: person._id };
  return (
    <div className="section gap-3">
      <div className="section-head">
        <h2>{`Visits${of}`}</h2>
        <Link to="/health/visits" state={whose} aria-label={`All Visits${of}`}>
          All
        </Link>
      </div>
      {unsaved && (
        <p className="form-msg status-msg lost-msg">
          You have not saved what you wrote about a Visit.{" "}
          <Link to="/health/visits" className="text-link">
            Go on with it
          </Link>
        </p>
      )}
      {(next || asking.length > 0) && (
        <ul aria-label={`Visits${of}`} className="list">
          {next && (
            <li>
              <VisitLine visit={next} now={now} />
            </li>
          )}
          {asking.map((visit) => (
            <li key={visit._id}>
              <VisitLine visit={visit} now={now} />
              <Link
                to="/health/visits"
                state={whose}
                onClick={() => open(person._id, visit, { toNote: true })}
                aria-label={`What came of it? ${visitTitle(visit)}, ${dayText(visit.at, now)}`}
                className="text-link"
              >
                What came of it?
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// The newest first. One that a Child asked about waits for a Parent.
function toAskAbout(visits: Visit[], asked: Ask[], now: number): Visit[] {
  return visits
    .filter((visit) => asksWhatCame(visit, now) && !asked.some((ask) => ask.visitId === visit._id))
    .reverse()
    .slice(0, ASKING);
}

const VisitLine = ({ visit, now }: { visit: Visit; now: number }) => (
  <div className="row-main">
    <p className="row-title">{visitTitle(visit)}</p>
    <p className="meta">{dayText(visit.at, now)}</p>
  </div>
);
