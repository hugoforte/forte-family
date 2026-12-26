import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQueries, useQuery, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { parseChange } from "../../convex/lib/calendarAsks";
import { isWaiting } from "../../convex/lib/calendarRules";
import type { ChangeArgs } from "../../convex/lib/calendarWishes";
import { CalendarDot, OpenInCalendar, seenByWords } from "../design/calendarUi";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { EventFacts } from "../design/eventFacts";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { changeOf, clocksOf, withMine, type TypedChange } from "../lib/changedEvent";
import { userMessage } from "../lib/errors";
import { NOT_KNOWN } from "../lib/eventWrites";
import { comesTwice } from "../lib/newEvent";
import { deviceTimeZone } from "../lib/time";
import { timesThere, whenLines } from "../lib/week";
import { EventFields, SendButtons } from "./EventFields";
import { addressOfEdit, addressOfEvent, mayBeChanged, useOpenEventChange } from "./openEventChange";
import { useSending } from "./sentWrites";

type Event = FunctionReturnType<typeof api.calendar.event>;
type Members = FunctionReturnType<typeof api.members.list>;

// An Event that is there, or one occurrence of a series, to change it. What is typed
// lives above the page (openEventChange.tsx).
export function CalendarEventEdit({ viewer }: { viewer: Doc<"members"> }) {
  const { id = "" } = useParams();
  return (
    <section className="page">
      <ShowErrorMessage key={id}>
        <Content id={id} viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function Content({ id, viewer }: { id: string; viewer: Doc<"members"> }) {
  const members = useQuery(api.members.list, {});
  // Not useQuery, which throws: what is typed stays in sight when the Event is gone.
  const queries = useMemo((): RequestForQueries => ({ live: { query: api.calendar.event, args: { eventId: id } } }), [id]);
  const { live } = useQueries(queries) as { live?: Event | Error };
  const { form, unsaved, open } = useOpenEventChange();
  // Shown again to a Member who had left it.
  const [isKept] = useState(unsaved);
  const event = live instanceof Error ? undefined : live;
  const isReady = members !== undefined && event !== undefined;
  // As in CalendarNew.tsx.
  useLayoutEffect(() => {
    if (isReady && mayBeChanged(event)) open(viewer._id, event);
  }, [isReady]);

  const openId = form?.opened?._id;
  // A form that closes leads to another page, and until that is there no refusal is
  // shown in its place.
  const [wasOpen, setWasOpen] = useState(false);
  useLayoutEffect(() => {
    if (openId === id) setWasOpen(true);
  }, [openId, id]);
  // What was typed over another Event is not lost for this one.
  if (openId && openId !== id && unsaved) return <Navigate to={addressOfEdit(openId)} replace />;
  if (members && openId === id) return <ChangeForm viewer={viewer} live={live} members={members} isKept={isKept} />;
  if (live instanceof Error && !wasOpen) throw live;
  return (
    <>
      <div className="page-head">
        <h1>Change an Event</h1>
      </div>
      <NoConnection />
      {isReady && !mayBeChanged(event) ? (
        <>
          <p className="meta">This Event cannot be changed here.</p>
          <OpenInCalendar link={event.link} />
        </>
      ) : (
        <p role="status" className="meta">Loading…</p>
      )}
    </>
  );
}

function ChangeForm({ viewer, live, members, isKept }: { viewer: Doc<"members">; live: Event | Error | undefined; members: Members; isKept: boolean }) {
  const store = useOpenEventChange();
  const { unsaved, change, load, close } = store;
  const { start, typed, error, saving, loads } = store.form!;
  const opened = store.form!.opened!;
  const { isSending, isNotKnown, send, sendAgain } = useSending(store);
  const isLocked = isSending || isNotKnown;
  const edit = useMutation(api.calendar.edit);
  const navigate = useNavigate();
  const { state } = useLocation();
  const device = deviceTimeZone();
  const now = useNow();

  const current = live && !(live instanceof Error) ? live : opened;
  const isGone = live instanceof ConvexError && !isLocked;
  const isClosed = !mayBeChanged(current) && !isLocked;
  const isChanged = mayBeChanged(current) && current.edit.version !== opened.edit.version;
  const isWish = isWaiting((current.edit ?? opened.edit).calendar.waits, viewer._id, typed.memberIds);

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, []);

  const type = (what: Partial<TypedChange>) => change({ typed: { ...typed, ...what } });

  function startAgain(isMine: boolean) {
    if (!mayBeChanged(current)) return;
    load(current);
    if (isMine) change({ typed: withMine(current, start, typed, device) });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (isSending) return;
    if (isNotKnown) {
      sendAgain();
      return;
    }
    let event: ChangeArgs["event"];
    try {
      event = changeOf(start, typed, members.map(({ _id }) => _id));
      const { memberIds, timeZone } = opened.edit;
      const { fields } = parseChange(event, { ...opened, memberIds }, timeZone);
      if (Object.keys(fields).length === 0) throw new ConvexError("You changed nothing yet.");
    } catch (err) {
      change({ error: userMessage(err) });
      return;
    }
    // The version the form opened with: a change by somebody else since is not lost.
    send(() => edit({ eventId: opened._id, version: opened.edit.version, event, ...(isWish && { ask: true }) }));
  }

  function cancel() {
    const question = isNotKnown ? "The calendar may have your change, or not. Leave this all the same?" : "Leave this without saving what you changed?";
    if (unsaved && !window.confirm(question)) return;
    close();
    void navigate(isGone ? "/calendar" : addressOfEvent(opened._id), { state });
  }

  const { calendar } = opened.edit;
  const others = opened.calendars.filter(({ _id }) => _id !== calendar._id).map(({ name }) => `“${name}”`);
  const canSave = !isGone && !isClosed;
  const there = timesThere(opened, device);
  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>
          Change an Event
        </h1>
      </div>
      <form onSubmit={submit} autoComplete="off" aria-label="Change an Event" className="form card gap-4">
        {loads > 0 && <LoadedCurrent key={loads} changed={isChanged || isLocked} hasMine={unsaved} />}
        {isKept && !isLocked && <p role="status" className="form-msg status-msg lost-msg">You changed this and did not save it yet.</p>}
        {opened.edit.isOccurrence && <p className="meta">This changes only this one of a series. The others stay as they are.</p>}
        <EventFields
          typed={typed}
          type={type}
          isLocked={isLocked}
          members={members}
          zone={typed.zone}
          // One that nobody touched stays which of the two it is.
          isTwice={(["starts", "ends"] as const).some((end) => typed[end] !== start[end] && comesTwice(typed[end], typed.zone))}
          times={
            clocksOf(opened) === "two" ? (
              <div className="flex flex-col gap-1">
                <p className="legend">When</p>
                <p>{whenLines(opened, device, now).join(" ")}</p>
                {there && <p className="meta">{there}</p>}
                <p className="meta">It starts and ends by the clocks of two places. Its times can only be changed in Google Calendar.</p>
              </div>
            ) : undefined
          }
          waits={viewer.role === "child" && !isNotKnown ? isWish : undefined}
          calendar={
            <div className="flex flex-col gap-1">
              <p className="legend">Calendar</p>
              <p>
                <CalendarDot calendar={calendar} /> {calendar.name} <span className="meta">Seen by {seenByWords(calendar.seenBy)}</span>
              </p>
              {others.length > 0 && <p className="meta">It is on {others.join(" and ")} too. There it stays as it is.</p>}
            </div>
          }
        />
        {isGone && (
          <p role="alert" className="form-msg alert-msg">
            This Event is not on the calendar any more, or you may not open it. What you wrote is still here until you leave.
          </p>
        )}
        {isClosed && !isGone && (
          <p role="alert" className="form-msg alert-msg">
            This Event can no longer be changed here. What you wrote is still here until you leave.
          </p>
        )}
        {canSave && (
          <SaveProblem what="Event" changed={isChanged} pending={isLocked} error={isLocked ? null : error} onLoad={() => startAgain(false)} onKeep={unsaved ? () => startAgain(true) : undefined}>
            <EventFacts e={current} zone={device} now={now} />
          </SaveProblem>
        )}
        <SendButtons
          isSending={isSending}
          isSaving={saving}
          notKnown={isNotKnown ? NOT_KNOWN.change : undefined}
          error={isNotKnown ? error : null}
          on={calendar.name}
          submit={canSave ? { word: "Save", sending: "Saving…" } : undefined}
          isWish={isWish}
          onCancel={cancel}
        />
      </form>
    </>
  );
}
