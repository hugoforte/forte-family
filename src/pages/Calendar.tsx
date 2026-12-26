import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { dayOf } from "../../convex/lib/repeat";
import { CalendarDot, CalendarNotes, EventLink, firstNames, ForWhom, isFailure, unbroken, useWeek, type Week } from "../design/calendarUi";
import { PageMessage } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { NoConnection, useIsLost } from "../design/healthUi";
import { Icon } from "../design/Icon";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { agoText, deviceTimeZone, toDateInput } from "../lib/time";
import { choresOn, clock, dayNumber, fullDayName, gapOn, notesOn, ofDay, WEEK_DAYS, weekdayName, weekFrom, weekName, weekStart, type Gap } from "../lib/week";
import { useUnsavedEvent } from "./openEvent";
import { addressOfEdit, useUnsavedEventChange } from "./openEventChange";
import { ASKED_FOR, WISHES, type Done, type Wishes } from "./sentWrites";

const addressOf = (first: number) => `/calendar?week=${toDateInput(first)}`;

// The week: a list of days on a phone, seven columns where there is room. A day
// says "Nothing" only when the app knows that there is nothing (gapOn).
export function Calendar({ viewer }: { viewer: Doc<"members"> }) {
  const now = useNow();
  const zone = deviceTimeZone();
  const [params] = useSearchParams();
  const today = dayOf(now, zone);
  const first = weekFrom(params.get("week"), today);
  const { week, chores } = useWeek(first);
  const isLost = useIsLost();
  // Until it is known that there is a calendar at all, no week is drawn.
  const hasCalendar = useRef(false);
  if (week && !(week instanceof Error)) hasCalendar.current = week.calendars.length > 0;

  const page = (content: ReactNode) => (
    <section className="page page-wide">
      <div className="page-head">
        <h1>Calendar</h1>
      </div>
      <WhatWasDone />
      {content}
    </section>
  );
  if (week instanceof Error) return page(<p role="alert" className="refusal">{isFailure(week) ? "The Calendar could not load. Try again in a moment." : userMessage(week)}</p>);
  if (!hasCalendar.current) return page(week ? <Empty icon="calendar">No calendar is shown to you yet.</Empty> : <><NoConnection /><p className="meta">Loading…</p></>);

  const isThisWeek = first === weekStart(today);
  return page(
    <>
      <WeekHead first={first} today={today} isThisWeek={isThisWeek} />
      <NoConnection />
      {week && <Notes week={week} first={first} now={now} choresFailed={isFailure(chores)} />}
      <Days week={week} chores={chores} first={first} today={today} zone={zone} now={now} isLost={isLost} backTo={isThisWeek ? undefined : toDateInput(first)} />
      <AddLink isParent={viewer.role === "parent"} day={isThisWeek ? today : first} week={isThisWeek ? undefined : toDateInput(first)} />
      {week && <Key week={week} now={now} hasChores={chores !== undefined && !(chores instanceof Error)} />}
    </>,
  );
}

const DONE: Record<Done, string> = { added: "The Event was added.", changed: "The Event was changed.", deleted: "The Event was deleted." };

// Said once, in the week that shows what was done as soon as the calendar has it
// (sentWrites.tsx): the history forgets it, so a step back or a reload does not say
// it again.
function WhatWasDone() {
  const { state, pathname, search } = useLocation();
  const navigate = useNavigate();
  const [said] = useState(() => {
    const done = (state as { done?: Done } | null)?.done;
    return done && { words: DONE[done], search };
  });
  useEffect(() => {
    if (said) void navigate(`${pathname}${search}`, { replace: true });
  }, []);
  return <PageMessage message={said?.search === search ? said.words : null} takesFocus />;
}

// Not useQuery, which throws: without an answer the week still stands.
const ADD_TO: RequestForQueries = { addTo: { query: api.calendar.addTo, args: {} } };
const ADD_OR_ASK: RequestForQueries = { ...ADD_TO, ...WISHES };

// The way to a new Event on a day, for whoever may add one or ask for one; for a Parent
// to what the app has changed, and for a Child to what they asked for. `week` as for
// EventLink.
function AddLink({ isParent, day, week }: { isParent: boolean; day: number; week?: string }) {
  const { addTo, wishes } = useQueries(isParent ? ADD_TO : ADD_OR_ASK) as { addTo?: FunctionReturnType<typeof api.calendar.addTo> | Error; wishes?: Wishes | Error };
  const waits = useUnsavedEvent()?.unsaved === true;
  const changed = useUnsavedEventChange();
  const mayAdd = Array.isArray(addTo) && addTo.length > 0;
  // The answers stay there for a Child who may ask no more.
  const hasAsked = Array.isArray(wishes) && wishes.length > 0;
  const toList = isParent ? mayAdd && { to: "/calendar/changes", words: "What the app changed" } : hasAsked && { to: ASKED_FOR, words: "What you asked for" };
  if (!waits && !changed?.unsaved && !mayAdd && !toList) return null;
  return (
    <div className="week-add">
      {changed?.unsaved && (
        <p className="meta">
          You are still changing an Event.{" "}
          <Link to={addressOfEdit(changed.form!.opened!._id)} className="text-link">
            Go back to it
          </Link>
        </p>
      )}
      {waits && <p className="meta">You wrote an Event that is not added yet.</p>}
      {(waits || mayAdd) && (
        <Link to={`/calendar/new?day=${toDateInput(day)}`} state={week === undefined ? undefined : { week }} className="btn btn-primary btn-lg btn-block">
          Add an Event
        </Link>
      )}
      {toList && (
        <Link to={toList.to} state={week === undefined ? undefined : { week }} className="btn btn-quiet btn-accent btn-inline">
          {toList.words}
        </Link>
      )}
    </div>
  );
}

// Which week it is, and the ways to the others. A screen reader hears the new one
// when it changes, and the keyboard stays where it was.
function WeekHead({ first, today, isThisWeek }: { first: number; today: number; isThisWeek: boolean }) {
  const name = useRef<HTMLHeadingElement>(null);
  const navigate = useNavigate();
  return (
    <div className="week-head">
      <h2 ref={name} tabIndex={-1} aria-live="polite">
        {isThisWeek && "This week, "}
        {weekName(first, today)}
      </h2>
      {!isThisWeek && (
        <Link
          to="/calendar"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            // This link goes with the week it leaves, and the focus with it.
            e.preventDefault();
            flushSync(() => void navigate("/calendar"));
            name.current?.focus();
          }}
          className="btn btn-quiet week-today"
        >
          Back to today
        </Link>
      )}
      <nav aria-label="Weeks" className="week-moves">
        <Link to={addressOf(first - WEEK_DAYS)} className="btn btn-secondary">
          <span aria-hidden="true">‹</span> Last week
        </Link>
        <Link to={addressOf(first + WEEK_DAYS)} className="btn btn-secondary">
          Next week <span aria-hidden="true">›</span>
        </Link>
      </nav>
    </div>
  );
}

function Notes({ week, first, now, choresFailed }: { week: Week; first: number; now: number; choresFailed: boolean }) {
  const notes = [...notesOn({ week, first, now }), ...(choresFailed ? ["The Chores could not load, so they are missing here."] : [])];
  if (notes.length === 0) return null;
  return (
    <CalendarNotes>
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </CalendarNotes>
  );
}

const EMPTY: Record<Gap | "none", string> = { none: "Nothing", old: "Nothing when last read", unknown: "Not known" };

type DaysProps = Pick<ReturnType<typeof useWeek>, "chores"> & { week: Week | undefined; first: number; today: number; zone: string; now: number; isLost: boolean; backTo?: string };
function Days({ week, chores, first, today, zone, now, isLost, backTo }: DaysProps) {
  const days = useMemo(() => {
    const due = chores && !(chores instanceof Error) ? chores.chores : [];
    return Array.from({ length: WEEK_DAYS }, (_, i) => first + i).map((day) => ({ day, events: week ? ofDay(week.events, day, zone) : [], chores: choresOn(due, day, zone, now) }));
  }, [week, chores, first, zone, now]);
  return (
    <div className="week-box">
      <ol aria-label={`The week, ${weekName(first, today)}`} className="week">
        {days.map(({ day, events, chores: due }) => {
          const isEmpty = events.length + due.length === 0;
          // Loading, and not lost: what is not here yet is neither known nor unknown.
          const isLoading = !isLost && (!week || !chores);
          const gap = week ? gapOn({ week, day, now, isLost, choresFailed: !chores || isFailure(chores) }) : "unknown";
          return (
            <li key={day} aria-current={day === today ? "date" : undefined} className="day">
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
              <div className="day-items">
                {!isEmpty && (
                  <ul className="day-list">
                    {events.map((e) => (
                      <li key={e._id}>
                        <EventLink e={e} calendars={week!.calendars} day={day} zone={zone} week={backTo} />
                      </li>
                    ))}
                    {due.map((c) => (
                      <li key={c._id}>
                        <Link to="/chores" className="ev ev-chore">
                          <span dir="auto" className="ev-title">
                            {c.title}
                          </span>{" "}
                          <span className="meta subline">
                            <Icon name="chores" /> <span className="sr-only">Chore,</span>{" "}
                            {unbroken(`Due ${clock(c.dueAt, zone)}`)}
                            <ForWhom names={c.assigneeName ? firstNames([{ name: c.assigneeName }]) : ""} />
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {isLoading
                  ? <p className="meta-minor">Loading…</p>
                  : isEmpty
                    ? <p className="meta-minor">{EMPTY[gap ?? "none"]}</p>
                    : gap === "unknown" && <p className="meta-minor">There may be more</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// Which color is which calendar, and how old the oldest of them is.
function Key({ week, now, hasChores }: { week: Week; now: number; hasChores: boolean }) {
  const read = week.calendars.flatMap((c) => c.lastReadAt ?? []);
  return (
    <div className="week-key">
      <ul aria-label="What is shown" className="cal-key">
        {week.calendars.map((c) => (
          <li key={c._id}>
            <CalendarDot calendar={c} />
            {c.name}
          </li>
        ))}
        {hasChores && (
          <li>
            <Icon name="chores" />
            Chores
          </li>
        )}
      </ul>
      {read.length > 0 && <p className="meta-minor">Read {agoText(Math.min(...read), now)}</p>}
    </div>
  );
}
