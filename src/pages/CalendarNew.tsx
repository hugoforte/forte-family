import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { parseAsked, parseRepeating, type AskedEvent } from "../../convex/lib/calendarAsks";
import type { EventRepeats } from "../../convex/lib/calendarRepeats";
import { isWaiting, MAX_TIMES_ALONE } from "../../convex/lib/calendarRules";
import { dayOf } from "../../convex/lib/repeat";
import { CalendarDot, seenByNames, seenByWords } from "../design/calendarUi";
import { Empty } from "../design/Empty";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage } from "../design/notices";
import { userMessage } from "../lib/errors";
import { NOT_KNOWN } from "../lib/eventWrites";
import { askedFrom, blankEvent, comesTwice, isForNobodyYet, repeatsFrom, startsFor, type TypedEvent } from "../lib/newEvent";
import { deviceTimeZone } from "../lib/time";
import { addressOfWeek, dayFrom } from "../lib/week";
import { EventFields, SendButtons } from "./EventFields";
import { FILLED, FROM_VISIT, useOpenEvent } from "./openEvent";
import { RepeatsFields } from "./RepeatsFields";
import { useSending } from "./sentWrites";

type Calendars = FunctionReturnType<typeof api.calendar.addTo>;
type Members = FunctionReturnType<typeof api.members.list>;

// A new Event, on one of the calendars that the app may add to, or a Child's question to
// a Parent for one. It starts on the day in the address, or at the time of a Visit
// (PutOnCalendar.tsx). What is typed lives above the page (openEvent.tsx).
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
  const isFilled = useIsFilled();
  // Before the browser draws a form with nothing typed in it from the last time. One
  // with something in it stays (openForm.tsx).
  useLayoutEffect(() => {
    if (!members || !calendars || calendars.length === 0 || (isFilled && form)) return;
    const zone = deviceTimeZone();
    const now = Date.now();
    open(viewer._id, null, { start: startsFor(viewer, blankEvent(dayFrom(params.get("day")) ?? dayOf(now, zone), now, zone, calendars[0]._id)) });
  }, [members, calendars]);

  if (calendars && members && form) return <EventForm viewer={viewer} calendars={calendars} members={members} isKept={isKept} />;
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

// Whether the page before this one opened the form (PutOnCalendar.tsx).
const useIsFilled = (): boolean => (useLocation().state as Partial<typeof FILLED> | null)?.isFilled === true;

const LOST_CALENDAR = "The calendar you picked takes no Events from the app any more. Pick another one.";
// Where the form starts with neither picked (PutOnCalendar.tsx).
const NO_CALENDAR = "Pick the calendar that it goes on.";
const FOR_NOBODY = "Say who it is for: the whole Family, or some of you by name.";

// How the Event repeats as it is typed, or what to change; nothing for one that does not.
function readRepeats(typed: TypedEvent, zone: string): EventRepeats | string | undefined {
  const asked = repeatsFrom(typed.repeats);
  if (!asked) return undefined;
  try {
    return parseRepeating(askedFrom(typed, zone).when, asked).repeats;
  } catch (err) {
    return userMessage(err);
  }
}

function EventForm({ viewer, calendars, members, isKept }: { viewer: Doc<"members">; calendars: Calendars; members: Members; isKept: boolean }) {
  const store = useOpenEvent();
  const { unsaved, change, close } = store;
  const { typed, error, saving, opener } = store.form!;
  const isFromVisit = opener === FROM_VISIT;
  const isFilled = useIsFilled();
  const { isSending, isNotKnown, send, sendAgain } = useSending(store);
  const isLocked = isSending || isNotKnown;
  const add = useMutation(api.calendar.add);
  const navigate = useNavigate();
  const { state } = useLocation();
  const zone = deviceTimeZone();
  const calendar = calendars.find(({ _id }) => _id === typed.calendarId);
  const seen = useId();
  // Those that left the Family since are not picked any more.
  const memberIds = typed.memberIds.filter((id) => members.some(({ _id }) => _id === id));
  const isForNobody = isForNobodyYet({ ...typed, memberIds });
  const repeats = readRepeats(typed, zone);
  const times = typeof repeats === "object" ? repeats.times : undefined;
  const isWish = calendar !== undefined && !isForNobody && isWaiting(calendar.waits, viewer._id, memberIds, times);
  const isTooOften = isWish && !isWaiting(calendar.waits, viewer._id, memberIds);

  // It opens at its top, and the heading takes the focus, not the first field,
  // which would bring up a phone's keyboard over the form.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, []);

  const type = (what: Partial<TypedEvent>) => change({ typed: { ...typed, ...what } });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (isSending) return;
    if (isNotKnown) {
      sendAgain();
      return;
    }
    let event: AskedEvent;
    try {
      event = parseAsked({ ...askedFrom({ ...typed, memberIds }, zone), repeats: repeatsFrom(typed.repeats) });
    } catch (err) {
      change({ error: userMessage(err) });
      return;
    }
    if (!calendar) change({ error: typed.calendarId === "" ? NO_CALENDAR : LOST_CALENDAR });
    else if (isForNobody) change({ error: FOR_NOBODY });
    else send(() => add({ calendarId: calendar._id, event, ...(isWish && { ask: true }) }));
  }

  function cancel() {
    const question = isNotKnown ? "The Event may be on the calendar, or not. Leave this all the same?" : "Leave this without adding what you wrote?";
    if (unsaved && !window.confirm(question)) return;
    close();
    if (isFilled) {
      void navigate(-1);
      return;
    }
    // To the week it was opened from.
    const day = dayFrom((state as { week?: string } | null)?.week ?? null);
    void navigate(day === undefined ? "/calendar" : addressOfWeek(day, dayOf(Date.now(), zone)));
  }

  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>
          Add an Event
        </h1>
      </div>
      <form onSubmit={submit} autoComplete="off" aria-label="Add an Event" className="form card gap-4">
        {isKept && !isLocked && (
          <p role="status" className="form-msg status-msg lost-msg">
            You wrote this and did not add it yet.{isFilled && " Its day and time are as you left them."}
          </p>
        )}
        {isFromVisit && (
          <p className="meta">
            Only the day and the time are from the Visit. Everyone who sees the calendar can read what you write here, maybe on a locked phone too. The Event is a copy: it stays as it is when the Visit is
            changed or deleted.
          </p>
        )}
        <EventFields
          typed={typed}
          type={type}
          isLocked={isLocked}
          members={members}
          zone={zone}
          isTwice={[typed.starts, typed.ends].some((time) => comesTwice(time, zone))}
          waits={viewer.role === "child" && calendar && !isForNobody && !isNotKnown ? isWish : undefined}
          because={isTooOften ? `, because it repeats more than ${MAX_TIMES_ALONE} times` : undefined}
          // A Visit is one appointment.
          repeats={!isFromVisit && <RepeatsFields typed={typed.repeats} type={(to) => type({ repeats: to })} read={repeats} isLocked={isLocked} />}
          calendar={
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
                    <CalendarDot calendar={calendar} /> Seen by{" "}
                    {isFromVisit ? `${seenByNames(calendar.seenBy, members)}, and by anyone who can open this calendar in Google Calendar` : seenByWords(calendar.seenBy)}
                  </>
                ) : (
                  !isLocked && (typed.calendarId === "" ? "Pick one, and it says here who sees it." : LOST_CALENDAR)
                )}
              </p>
            </div>
          }
        />
        <SendButtons isSending={isSending} isSaving={saving} notKnown={isNotKnown ? NOT_KNOWN.add : undefined} error={error} on={calendar?.name} submit={{ word: "Add", sending: "Adding…" }} isWish={isWish} onCancel={cancel} />
      </form>
    </>
  );
}
