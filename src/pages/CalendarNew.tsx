import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { parseAsked, type AskedEvent } from "../../convex/lib/calendarAsks";
import { dayOf } from "../../convex/lib/repeat";
import { CalendarDot, firstNames, seenByWords } from "../design/calendarUi";
import { Empty } from "../design/Empty";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage } from "../design/notices";
import { userMessage } from "../lib/errors";
import { askedFrom, blankEvent, comesTwice, withAllDay, withStarts, type TypedEvent } from "../lib/newEvent";
import { deviceTimeZone } from "../lib/time";
import { addressOfWeek, dayFrom, placeOf } from "../lib/week";
import { useOpenEvent, useSent } from "./openEvent";

type Calendars = FunctionReturnType<typeof api.calendar.addTo>;
type Members = FunctionReturnType<typeof api.members.list>;

// A new Event, on one of the calendars that the app may add to. It starts on the day
// in the address. What is typed lives above the page (openEvent.tsx).
export function CalendarNew({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page">
      <ShowErrorMessage>
        <Content viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function Content({ viewer }: { viewer: Doc<"members"> }) {
  const calendars = useQuery(api.calendar.addTo, {});
  const members = useQuery(api.members.list, {});
  const [params] = useSearchParams();
  const { form, unsaved, open } = useOpenEvent();
  // Shown again to a Member who had left it.
  const [isKept] = useState(unsaved);
  // Before the browser draws a form with nothing typed in it from the last time. One
  // with something in it stays (openForm.tsx).
  useLayoutEffect(() => {
    if (!members || !calendars || calendars.length === 0) return;
    const zone = deviceTimeZone();
    const now = Date.now();
    const start = blankEvent(dayFrom(params.get("day")) ?? dayOf(now, zone), now, zone, calendars[0]._id);
    open(viewer._id, null, { start });
  }, [members, calendars]);

  if (calendars && members && form) return <EventForm calendars={calendars} members={members} isKept={isKept} />;
  const isNone = calendars?.length === 0;
  return (
    <>
      <div className="page-head">
        <h1>Add an Event</h1>
      </div>
      <NoConnection />
      {isNone ? <Empty icon="calendar">There is no calendar that you can add an Event to.</Empty> : <p role="status" className="meta">Loading…</p>}
    </>
  );
}

const LOST_CALENDAR = "The calendar you picked takes no Events from the app any more. Pick another one.";

function EventForm({ calendars, members, isKept }: { calendars: Calendars; members: Members; isKept: boolean }) {
  const { form: open, unsaved, change, close } = useOpenEvent();
  const { typed, error, saving } = open!;
  const add = useMutation(api.calendar.add);
  const tryAgain = useMutation(api.calendar.tryAgain);
  const navigate = useNavigate();
  const { state } = useLocation();
  const zone = deviceTimeZone();
  const { stands } = useSent(typed.changeId);
  // From the tap until the calendar's answer is known, whatever it is.
  const isSending = saving || stands === "waiting" || stands === "sent";
  // Asked to add it as it stands here, and it may be there: it can be sent again as
  // it is, and in no other way.
  const isNotKnown = !isSending && stands === "notKnown";
  const isLocked = isSending || isNotKnown;
  const calendar = calendars.find(({ _id }) => _id === typed.calendarId);
  const seen = useId();

  // It opens at its top, and the heading takes the focus, not the first field,
  // which would bring up a phone's keyboard over the form.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, []);

  const type = (what: Partial<TypedEvent>) => change({ typed: { ...typed, ...what } });

  async function send(ask: () => Promise<{ changeId: string }>) {
    change({ saving: true, error: null });
    try {
      const { changeId } = await ask();
      change({ saving: false, typed: { ...typed, changeId } });
    } catch (err) {
      change({ saving: false, error: userMessage(err) });
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (isSending) return;
    if (isNotKnown) {
      void send(() => tryAgain({ changeId: typed.changeId! }));
      return;
    }
    let event: AskedEvent;
    try {
      event = parseAsked(askedFrom({ ...typed, memberIds: typed.memberIds.filter((id) => members.some(({ _id }) => _id === id)) }, zone));
    } catch (err) {
      change({ error: userMessage(err) });
      return;
    }
    if (!calendar) change({ error: LOST_CALENDAR });
    else void send(() => add({ calendarId: calendar._id, event }));
  }

  function cancel() {
    const question = isNotKnown ? "The Event may be on the calendar, or not. Leave this all the same?" : "Leave this without adding what you wrote?";
    if (unsaved && !window.confirm(question)) return;
    close();
    // To the week it was opened from.
    const day = dayFrom((state as { week?: string } | null)?.week ?? null);
    void navigate(day === undefined ? "/calendar" : addressOfWeek(day, dayOf(Date.now(), zone)));
  }

  const [starts, ends] = typed.allDay ? [typed.firstDay, typed.lastDay] : [typed.starts, typed.ends];
  const timeType = typed.allDay ? "date" : "datetime-local";
  const twice = !typed.allDay && [typed.starts, typed.ends].some((time) => comesTwice(time, zone));
  const isFor = members.filter(({ _id }) => typed.memberIds.includes(_id));
  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>
          Add an Event
        </h1>
      </div>
      <form onSubmit={submit} autoComplete="off" aria-label="Add an Event" className="form card gap-4">
        {isKept && !isLocked && <p role="status" className="form-msg status-msg lost-msg">You wrote this and did not add it yet.</p>}
        <label className="field">
          <span>What</span>
          <input autoComplete="off" dir="auto" value={typed.title} onChange={(e) => type({ title: e.target.value })} readOnly={isLocked} className="input" />
        </label>
        <div className="flex flex-col gap-1">
          <label className="check">
            <input type="checkbox" checked={typed.allDay} onChange={(e) => type(withAllDay(typed, e.target.checked))} disabled={isLocked} />
            <span>All day</span>
          </label>
          {/* Keyed by its kind: a browser keeps half a value from one kind to the other. */}
          <div key={timeType} className="field-row">
            <label className="field">
              <span>{typed.allDay ? "First day" : "Starts"}</span>
              <input type={timeType} autoComplete="off" value={starts} onChange={(e) => type(withStarts(typed, e.target.value))} readOnly={isLocked} className="input" />
            </label>
            <label className="field">
              <span>{typed.allDay ? "Last day" : "Ends"}</span>
              <input type={timeType} autoComplete="off" value={ends} onChange={(e) => type(typed.allDay ? { lastDay: e.target.value } : { ends: e.target.value })} readOnly={isLocked} className="input" />
            </label>
          </div>
          {!typed.allDay && (
            <p className="meta">
              By the clock {placeOf(zone)}.{twice && " The clocks go back that night, so a time comes twice: the first of the two counts."}
            </p>
          )}
        </div>
        <label className="field">
          <span>Place</span>
          <input autoComplete="off" dir="auto" value={typed.place} onChange={(e) => type({ place: e.target.value })} readOnly={isLocked} className="input" />
        </label>
        <label className="field">
          <span>Note</span>
          <textarea rows={3} autoComplete="off" dir="auto" value={typed.notes} onChange={(e) => type({ notes: e.target.value })} readOnly={isLocked} className="textarea" />
        </label>
        <div className="flex flex-col gap-2">
          <label className="field">
            <span>Calendar</span>
            <select value={calendar?._id ?? ""} onChange={(e) => type({ calendarId: e.target.value })} disabled={isLocked} aria-describedby={seen} className="select">
              {!calendar && <option value="">Pick a calendar</option>}
              {calendars.map(({ _id, name }) => (
                <option key={_id} value={_id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <p id={seen} className="meta">
            {calendar ? (
              <>
                <CalendarDot calendar={calendar} /> Seen by {seenByWords(calendar.seenBy)}
              </>
            ) : (
              !isLocked && LOST_CALENDAR
            )}
          </p>
        </div>
        <fieldset disabled={isLocked} className="flex min-w-0 flex-col gap-2">
          <legend className="legend">Who it is for</legend>
          <div className="radios">
            {members.map(({ _id, name }) => (
              <label key={_id}>
                <input type="checkbox" checked={typed.memberIds.includes(_id)} onChange={(e) => type({ memberIds: e.target.checked ? [...typed.memberIds, _id] : typed.memberIds.filter((id) => id !== _id) })} />
                <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
              </label>
            ))}
          </div>
          <p className="meta">{isFor.length === 0 ? "Nobody picked: it is for the whole Family." : `For ${firstNames(isFor)}. Nobody gets a mail.`}</p>
        </fieldset>
        {isNotKnown && (
          <p role="alert" className="form-msg alert-msg">
            The calendar gave no answer, so nobody knows whether it has the Event. Try again: it is never added twice.
          </p>
        )}
        {error !== null && (
          <p role="alert" className="form-msg alert-msg">
            {error}
          </p>
        )}
        <p role="status" className="form-msg empty:hidden">
          {isSending && `On its way to ${calendar ? `“${calendar.name}”` : "the calendar"}…`}
        </p>
        <NoConnection saving={isSending && (saving || "No connection. The Event is on its way, and this page says what came of it once there is one.")} />
        <div className="btn-row">
          <button type="submit" aria-disabled={isSending} className="btn btn-primary btn-lg">
            {isSending ? "Adding…" : isNotKnown ? "Try again" : "Add"}
          </button>
          <button type="button" disabled={isSending} onClick={cancel} className="btn btn-secondary btn-lg">
            Cancel
          </button>
        </div>
      </form>
    </>
  );
}
