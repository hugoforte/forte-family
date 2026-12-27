import { useNavigate } from "react-router-dom";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { dayOf } from "../../convex/lib/repeat";
import { blankEventAt, startsFor } from "../lib/newEvent";
import { deviceTimeZone } from "../lib/time";
import { FILLED, FROM_VISIT, useOpenEvent } from "./openEvent";

type Calendars = FunctionReturnType<typeof api.calendar.addTo>;

// Not useQuery, which throws: without an answer the Visits still stand.
const ADD_TO: RequestForQueries = { addTo: { query: api.calendar.addTo, args: {} } };

// The one way from Health to the Calendar: the form of a new Event, with the day and the
// time of a Visit. They go there in the memory of this page alone, and nothing says
// afterwards that they came from a Visit (ADR-0013). The form picks no calendar, nor the
// whole Family: whoever is told of a Visit, the Member picked. `name` is what the button
// is called here, and goes nowhere.
export function PutOnCalendar({ viewer, at, name }: { viewer: Doc<"members">; at: number; name: string }) {
  const { addTo } = useQueries(ADD_TO) as { addTo?: Calendars | Error };
  const { open } = useOpenEvent();
  const navigate = useNavigate();
  if (!Array.isArray(addTo) || addTo.length === 0) return null;
  const zone = deviceTimeZone();
  const day = dayOf(at, zone);
  if (!addTo.some(({ readTo }) => readTo !== undefined && day <= readTo)) return <p className="meta self-center">Too far ahead for the Calendar</p>;
  function put() {
    open(viewer._id, null, { opener: FROM_VISIT, start: startsFor(viewer, blankEventAt(at, zone)) });
    void navigate("/calendar/new", { state: FILLED });
  }
  return (
    <button type="button" aria-label={`Put on the Calendar: ${name}`} onClick={put} className="btn btn-quiet btn-accent">
      Put on the Calendar
    </button>
  );
}
