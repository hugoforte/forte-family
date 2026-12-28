import { useRef } from "react";
import { flushSync } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { toDateInput } from "../lib/time";
import { dayNumber, fullDayName, WEEK_DAYS, weekdayName, weekName, weekStart } from "../lib/week";

// What the pages of a week share: the Calendar and the Meal Plan.

// Which week it is, and the ways to the others: `page` is the address of the page. A
// screen reader hears the new one when it changes, and the keyboard stays where it was. The
// way back from the page is the same in each week.
export function WeekHead({ page, first, today }: { page: string; first: number; today: number }) {
  const name = useRef<HTMLHeadingElement>(null);
  const navigate = useNavigate();
  const { state } = useLocation();
  const isThisWeek = first === weekStart(today);
  const addressOf = (monday: number) => `${page}?week=${toDateInput(monday)}`;
  return (
    <div className="week-head">
      <h2 ref={name} tabIndex={-1} aria-live="polite">
        {isThisWeek && "This week, "}
        {weekName(first, today)}
      </h2>
      {!isThisWeek && (
        <Link
          to={page}
          state={state}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            // This link goes with the week it leaves, and the focus with it.
            e.preventDefault();
            flushSync(() => void navigate(page, { state }));
            name.current?.focus();
          }}
          className="btn btn-quiet week-today"
        >
          Back to today
        </Link>
      )}
      <nav aria-label="Weeks" className="week-moves">
        <Link to={addressOf(first - WEEK_DAYS)} state={state} className="btn btn-secondary">
          <span aria-hidden="true">‹</span> Last week
        </Link>
        <Link to={addressOf(first + WEEK_DAYS)} state={state} className="btn btn-secondary">
          Next week <span aria-hidden="true">›</span>
        </Link>
      </nav>
    </div>
  );
}

// The day at the side of what it has, or above it.
export function DayLabel({ day, today }: { day: number; today: number }) {
  return (
    <h3 className="day-label">
      <span aria-hidden="true" className="dow">
        {weekdayName(day)}
      </span>
      <span aria-hidden="true" className="dnum">
        {dayNumber(day)}
      </span>
      <span className="sr-only">
        {fullDayName(day)}
        {day === today && ", today"}
      </span>
    </h3>
  );
}
