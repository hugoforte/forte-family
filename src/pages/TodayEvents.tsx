import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { dayOf } from "../../convex/lib/repeat";
import { EventLink, withCopies } from "../design/calendarUi";
import { Empty } from "../design/Empty";
import { useIsLost } from "../design/healthUi";
import { PagePart } from "../design/notices";
import { deviceTimeZone } from "../lib/time";
import { gapOn, ofDay, weekStart, type Gap } from "../lib/week";

// As many as leave room for the rest of Home on a phone.
const MOST = 5;

// Home's part of the Calendar: what is still to come today. Nothing at all for a
// Member without a calendar to see, and until that is known.
export function TodayEvents({ now }: { now: number }) {
  if (!useQuery(api.calendar.isShown, {})) return null;
  return (
    <PagePart what="Today's Events" failed={(message) => <Today>{message}</Today>}>
      <EventsLeft now={now} />
    </PagePart>
  );
}

function Today({ children }: { children: ReactNode }) {
  return (
    <div className="section home-side" data-area="calendar">
      <div className="section-head">
        <h2>Today</h2>
        <Link to="/calendar">Week</Link>
      </div>
      {children}
    </div>
  );
}

const NOTHING: Record<Gap | "none", string> = {
  none: "Nothing on the calendar today.",
  old: "Nothing today when the calendar was last read.",
  unknown: "What is on the calendar today is not known.",
};
const MAY_BE_MORE: Record<Gap, string> = { old: "The calendar may be out of date.", unknown: "There may be more." };

function EventsLeft({ now }: { now: number }) {
  const zone = deviceTimeZone();
  const today = dayOf(now, zone);
  // Asked as the page of the week asks it, so it is there when that opens.
  const week = useQuery(api.calendar.week, { first: weekStart(today) });
  const copies = useQuery(api.calendar.copies, {});
  const isLost = useIsLost();
  if (!week || !copies) return <Today><p className="meta">Loading…</p></Today>;
  const events = ofDay(week.events, today, zone);
  const left = events.filter((e) => e.allDay || e.endAt === undefined || e.endAt > now);
  const gap = gapOn({ week: { ...week, calendars: withCopies(week.calendars, copies) }, day: today, now, isLost, choresFailed: false });
  const more = left.length - MOST;
  return (
    <Today>
      {left.length === 0 ? (
        <Empty icon="calendar">{events.length > 0 && !gap ? "Nothing more on the calendar today." : NOTHING[gap ?? "none"]}</Empty>
      ) : (
        <ul aria-label="Today" className="day-list">
          {left.slice(0, MOST).map((e) => (
            <li key={e._id}>
              <EventLink e={e} calendars={week.calendars} day={today} zone={zone} />
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <Link to="/calendar" className="text-link">
          {more} more today
        </Link>
      )}
      {left.length > 0 && gap && <p className="meta">{MAY_BE_MORE[gap]}</p>}
    </Today>
  );
}
