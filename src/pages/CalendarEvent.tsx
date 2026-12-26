import type { ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useQueries, useQuery, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { isWaiting, KEPT_FOR_DAYS } from "../../convex/lib/calendarRules";
import { CalendarDot, CalendarNotes, OpenInCalendar, seenByWords, titleOf, withCopies } from "../design/calendarUi";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { NOT_KNOWN } from "../lib/eventWrites";
import { deviceTimeZone } from "../lib/time";
import { daysOf, oldNotes, timesThere, whenLines } from "../lib/week";
import { useDeletion } from "./eventDeletes";
import { addressOfEdit, useOpenEventChange } from "./openEventChange";
import { ASKED_FOR, WISHES, type Wishes } from "./sentWrites";

type Event = FunctionReturnType<typeof api.calendar.event>;

// One Event. Its title is on the page alone: the address has its id, and the
// document and the history say nothing of it, for whoever uses this device next.
export function CalendarEvent({ viewer }: { viewer: Doc<"members"> }) {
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
          <EventContent id={id} viewer={viewer} />
        </ShowErrorMessage>
      )}
    </section>
  );
}

function EventContent({ id, viewer }: { id: string; viewer: Doc<"members"> }) {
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
      {e.edit && <ToChange viewer={viewer} e={e} edit={e.edit} zone={zone} />}
      <OpenInCalendar link={e.link} />
    </>
  );
}

// Whether a Child waits for an answer about an Event.
const NONE: RequestForQueries = {};
function useIsAsked({ role }: Doc<"members">, eventId: string): boolean {
  const { wishes } = useQueries(role === "child" ? WISHES : NONE) as { wishes?: Wishes | Error };
  return Array.isArray(wishes) && wishes.some((wish) => wish.status === "pending" && wish.eventId === eventId);
}

// To change it or to delete it, for whoever may, or may ask a Parent to.
function ToChange({ viewer, e, edit, zone }: { viewer: Doc<"members">; e: Event; edit: NonNullable<Event["edit"]>; zone: string }) {
  const { state } = useLocation();
  const { form, unsaved } = useOpenEventChange();
  const waits = unsaved && form?.opened?._id === e._id;
  const { isSending, isNotKnown, error, start, startAgain } = useDeletion(e._id);
  const isAsked = useIsAsked(viewer, e._id);
  // As it stands, so also its deletion. A change can make one that is theirs wait.
  const isWish = isWaiting(edit.calendar.waits, viewer._id, edit.memberIds);
  const others = e.calendars.filter(({ _id }) => _id !== edit.calendar._id).map(({ name }) => `“${name}”`);

  function deleteIt() {
    if (isSending) return;
    if (isNotKnown) {
      startAgain();
      return;
    }
    const what = `${isWish ? "Ask a Parent to delete" : "Delete"} ${edit.isOccurrence ? "only this one of the series" : "this Event"}`;
    const stays = others.length > 0 ? `It stays on ${others.join(" and ")}. ` : "";
    const after = isWish ? "It stays until a Parent says yes." : `A Parent can bring it back here for ${KEPT_FOR_DAYS} days.`;
    if (window.confirm(`${what} from “${edit.calendar.name}”? ${stays}${after}`)) start(edit.version, daysOf(e, zone).first, isWish);
  }

  if (isAsked) {
    return (
      <div className="section">
        <p>You asked a Parent about this Event. It waits for their answer.</p>
        <Link to={ASKED_FOR} state={state} className="btn btn-secondary btn-inline">
          See what you asked for
        </Link>
      </div>
    );
  }
  return (
    <div className="section">
      {edit.isOccurrence && (
        <p className="meta">
          This is one of a series. Here you change or delete this one alone.{e.link && " To change or delete all of them, or this one and those that follow, open it in Google Calendar."}
        </p>
      )}
      {waits && <p className="meta">You are still changing this Event.</p>}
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
      {isSending && <NoConnection saving={isWish || "No connection. The Event is deleted as soon as there is one: keep this page open."} />}
      {isWish && !isNotKnown && <p className="meta">{edit.mayChange ? "To change or delete this Event, you ask a Parent." : "To delete this Event, you ask a Parent."}</p>}
      <div className="btn-row">
        {edit.mayChange && !isSending && !isNotKnown && (
          <Link to={addressOfEdit(e._id)} state={state} className="btn btn-primary">
            Change
          </Link>
        )}
        {!waits && (
          <button type="button" aria-disabled={isSending} onClick={deleteIt} className="btn btn-danger">
            {isNotKnown ? "Try again" : isWish ? (isSending ? "Asking…" : "Ask to delete it") : isSending ? "Deleting…" : "Delete"}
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
