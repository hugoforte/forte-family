import type { ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { CalendarDot, CalendarNotes, titleOf, withCopies } from "../design/calendarUi";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { deviceTimeZone } from "../lib/time";
import { oldNotes, timesThere, whenLines } from "../lib/week";

type OpenEvent = FunctionReturnType<typeof api.calendar.event>;

// One Event. Its title is on the page alone: the address has its id, and the
// document and the history say nothing of it, for whoever uses this device next.
export function CalendarEvent() {
  const { id = "" } = useParams();
  return (
    <section className="page">
      {/* Another Event is asked for anew, also after a refusal. */}
      <ShowErrorMessage key={id}>
        <EventContent id={id} />
      </ShowErrorMessage>
    </section>
  );
}

const seenByWords = (seenBy: OpenEvent["calendars"][number]["seenBy"]) => {
  if (seenBy === "everyone") return "everyone";
  if (typeof seenBy === "string") return "Parents only";
  return seenBy.map(({ name }) => name).join(", ");
};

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
      {e.link && (
        <a href={e.link} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-inline">
          Open in Google Calendar
          <span className="sr-only">, in a new tab</span>
        </a>
      )}
    </>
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
