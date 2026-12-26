import type { ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { KEPT_FOR_DAYS } from "../../convex/lib/calendarRules";
import { CalendarDot, CalendarNotes, OpenInCalendar, seenByWords, titleOf, withCopies } from "../design/calendarUi";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { NOT_KNOWN } from "../lib/eventWrites";
import { deviceTimeZone } from "../lib/time";
import { daysOf, oldNotes, timesThere, whenLines } from "../lib/week";
import { useDeletion } from "./eventDeletes";
import { addressOfEdit, useOpenEventChange } from "./openEventChange";

type Event = FunctionReturnType<typeof api.calendar.event>;

// One Event. Its title is on the page alone: the address has its id, and the
// document and the history say nothing of it, for whoever uses this device next.
export function CalendarEvent() {
  const { id = "" } = useParams();
  const { isDone } = useDeletion(id);
  return (
    <section className="page">
      {/* One that this Member has deleted is asked for no more: the answer would be
          that there is no such Event. */}
      {isDone ? (
        <p role="status" className="form-msg status-msg">
          The Event was deleted.
        </p>
      ) : (
        // Another Event is asked for anew, also after a refusal.
        <ShowErrorMessage key={id}>
          <EventContent id={id} />
        </ShowErrorMessage>
      )}
    </section>
  );
}

function EventContent({ id }: { id: string }) {
  const now = useNow();
  const zone = deviceTimeZone();
  const e = useQuery(api.calendar.event, { eventId: id });
  const copies = useQuery(api.calendar.copies, {});
  if (!e || !copies) {
    return (
      <>
        <NoConnection />
        <p className="meta">Loading…</p>
      </>
    );
  }
  const there = timesThere(e, zone);
  const old = oldNotes(withCopies(e.calendars, copies), now);
  return (
    <>
      <div className="page-head">
        <h1 dir="auto">{titleOf(e)}</h1>
      </div>
      <NoConnection />
      {old.length > 0 && (
        <CalendarNotes>
          {old.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </CalendarNotes>
      )}
      <div className="card">
        <dl className="kv">
          <Fact name="When">
            {whenLines(e, zone, now).map((line) => (
              <span key={line} className="subline">
                {line}{" "}
              </span>
            ))}
            {there && <span className="meta subline">{there}</span>}
          </Fact>
          {e.who.length > 0 && <Fact name="For">{e.who.map(({ name }) => name).join(", ")}</Fact>}
          {e.place && (
            <Fact name="Place">
              <span dir="auto" className="event-text">
                {e.place}
              </span>
            </Fact>
          )}
          {e.calendars.map((c) => (
            <div key={c._id}>
              <dt>Calendar</dt>
              <dd>
                <CalendarDot calendar={c} /> {c.name}{" "}
                <span className="meta subline">Seen by {seenByWords(c.seenBy)}</span>
              </dd>
            </div>
          ))}
        </dl>
        {e.isBusy && <p className="meta">This Event is private. The app knows its times and nothing else.</p>}
      </div>
      {e.notes && (
        <div className="section">
          <h2>Notes</h2>
          <div className="card">
            <p dir="auto" className="event-text">
              {e.notes}
            </p>
          </div>
        </div>
      )}
      {e.isCut && <p className="meta">This Event has more text than the app keeps. All of it is in Google Calendar.</p>}
      {e.edit && <ToChange e={e} edit={e.edit} zone={zone} />}
      <OpenInCalendar link={e.link} />
    </>
  );
}

// To change it or to delete it, for whoever may.
function ToChange({ e, edit, zone }: { e: Event; edit: NonNullable<Event["edit"]>; zone: string }) {
  const { state } = useLocation();
  const { form, unsaved } = useOpenEventChange();
  const waits = unsaved && form?.opened?._id === e._id;
  const { isSending, isNotKnown, error, start, startAgain } = useDeletion(e._id);
  const others = e.calendars.filter(({ _id }) => _id !== edit.calendar._id).map(({ name }) => `“${name}”`);

  function deleteIt() {
    if (isSending) return;
    if (isNotKnown) {
      startAgain();
      return;
    }
    const what = edit.isOccurrence ? "Delete only this one of the series" : "Delete this Event";
    const stays = others.length > 0 ? `It stays on ${others.join(" and ")}. ` : "";
    if (window.confirm(`${what} from “${edit.calendar.name}”? ${stays}A Parent can bring it back here for ${KEPT_FOR_DAYS} days.`)) start(edit.version, daysOf(e, zone).first);
  }

  return (
    <div className="section">
      {edit.isOccurrence && (
        <p className="meta">
          This is one of a series. Here you change or delete this one alone.{e.link && " To change or delete all of them, or this one and those that follow, open it in Google Calendar."}
        </p>
      )}
      {waits && <p className="meta">You changed this Event and did not save it yet.</p>}
      {isNotKnown && (
        <p role="alert" className="form-msg alert-msg">
          {NOT_KNOWN.delete}
        </p>
      )}
      {error && (
        <p role="alert" className="form-msg alert-msg">
          {error}
        </p>
      )}
      {isSending && <NoConnection saving="No connection. The Event is deleted as soon as there is one: keep this page open." />}
      <div className="btn-row">
        {edit.mayChange && !isSending && !isNotKnown && (
          <Link to={addressOfEdit(e._id)} state={state} className="btn btn-primary">
            Change
          </Link>
        )}
        {!waits && (
          <button type="button" aria-disabled={isSending} onClick={deleteIt} className="btn btn-danger">
            {isSending ? "Deleting…" : isNotKnown ? "Try again" : "Delete"}
          </button>
        )}
      </div>
    </div>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}
