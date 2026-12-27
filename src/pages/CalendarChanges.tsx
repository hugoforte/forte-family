import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { KEPT_FOR_DAYS } from "../../convex/lib/calendarRules";
import { CalendarDot } from "../design/calendarUi";
import { PageMessage, type Message } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { EventDifference, EventFacts } from "../design/eventFacts";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { deedOf, failureWords, NOT_KNOWN, type WriteKind } from "../lib/eventWrites";
import { agoText, deviceTimeZone } from "../lib/time";
import { addressOfEvent } from "./openEventChange";

type Page = FunctionReturnType<typeof api.calendar.changes>;
// The database holds the kind as a string (convex/schema.ts).
type Change = Omit<Page["changes"][number], "kind"> & { kind: WriteKind };

// What the app wrote to the calendars that this Parent sees, the newest first, each with
// the Event before and after it, and the way to take it back.
export function CalendarChanges() {
  return (
    <section className="page">
      <div className="page-head">
        <h1>What the app changed</h1>
      </div>
      <ShowErrorMessage>
        <Content />
      </ShowErrorMessage>
    </section>
  );
}

function Content() {
  const now = useNow();
  const zone = deviceTimeZone();
  // From before when each part is: the first has the newest. The next one's is known once
  // the one before it was read.
  const [parts, setParts] = useState<(number | undefined)[]>([undefined]);
  const queries = useMemo((): RequestForQueries => Object.fromEntries(parts.map((before, i) => [`part${i}`, { query: api.calendar.changes, args: (before === undefined ? {} : { before }) as Record<string, number> }])), [parts]);
  const answers = useQueries(queries) as Record<string, Page | Error | undefined>;
  const read = parts.map((_, i) => answers[`part${i}`]);
  const failed = read.find((part) => part instanceof Error);
  if (failed) throw failed;
  const pages = (read as (Page | undefined)[]).filter((part) => part !== undefined);
  // A new change moves the end of a part, and the part after it goes along: a change is
  // never between two of them.
  const ends = parts.map((before, i) => (i === 0 ? undefined : ((read[i - 1] as Page | undefined)?.older ?? before)));
  const isMoved = ends.some((end, i) => end !== parts[i]);
  useLayoutEffect(() => {
    if (isMoved) setParts(ends);
  });

  const tryAgain = useMutation(api.calendar.tryAgain);
  const takeBack = useMutation(api.calendar.takeBack);
  const [message, setMessage] = useState<Message | null>(null);
  const [asking, setAsking] = useState<string | null>(null);

  // Where the button was, the first of what it brought takes the focus.
  const list = useRef<HTMLUListElement>(null);
  const toFocus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (toFocus.current === null || pages.length < parts.length) return;
    (list.current?.children[toFocus.current] as HTMLElement | undefined)?.focus({ preventScroll: true });
    toFocus.current = null;
  });

  async function ask(changeId: string, send: () => Promise<unknown>) {
    if (asking !== null) return;
    setMessage(null);
    setAsking(changeId);
    try {
      await send();
      setMessage("It is on its way to the calendar. The list says what comes of it.");
    } catch (err) {
      setMessage({ lost: userMessage(err) });
    } finally {
      setAsking(null);
    }
  }
  function takeItBack({ _id: changeId, kind, now }: Change) {
    const added = now?.repeats ? `Delete all ${now.repeats.times} Events that were added, the past ones too? They` : "Delete the Event that was added? It";
    const question = { add: `${added} cannot be brought back here.`, change: "Put the Event back as it was before this change?", delete: "Bring the Event back to the calendar?", restore: "" }[kind];
    if (window.confirm(question)) void ask(changeId, () => takeBack({ changeId }));
  }

  if (pages.length === 0) {
    return (
      <>
        <NoConnection />
        <p role="status" className="meta">Loading…</p>
      </>
    );
  }
  const changes = pages.flatMap((page) => page.changes as Change[]);
  const isLoading = pages.length < parts.length;
  const { older } = pages[pages.length - 1];
  function showOlder() {
    if (isLoading) return;
    toFocus.current = changes.length;
    setParts([...parts, older]);
  }
  return (
    <>
      <p className="meta">On the calendars that you see, in the last {KEPT_FOR_DAYS} days. A change can be taken back as long as nobody changed the Event since.</p>
      <NoConnection saving={asking !== null} />
      <PageMessage message={message} takesFocus />
      {changes.length === 0 && older === undefined && <Empty icon="calendar">The app changed nothing in the last {KEPT_FOR_DAYS} days.</Empty>}
      <ul ref={list} aria-label="Changes, the newest first" className="cards">
        {changes.map((c) => (
          <li key={c._id} tabIndex={-1} className="card">
            <ChangeText c={c} zone={zone} now={now} />
            <div className="btn-row">
              {(c.mayTakeBack || c.mayTryAgain) && (
                <button
                  type="button"
                  aria-disabled={asking !== null}
                  aria-label={asking === c._id ? undefined : `${c.mayTakeBack ? "Take it back" : "Try again"}: ${titleOf(c)}`}
                  onClick={() => (c.mayTakeBack ? takeItBack(c) : void ask(c._id, () => tryAgain({ changeId: c._id })))}
                  className="btn btn-secondary"
                >
                  {asking === c._id ? "Sending…" : c.mayTakeBack ? "Take it back" : "Try again"}
                </button>
              )}
              {c.eventId !== undefined && (
                <Link to={addressOfEvent(c.eventId)} aria-label={`Open the Event: ${titleOf(c)}`} className="btn btn-quiet btn-accent">
                  Open the Event
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
      {(older !== undefined || isLoading) && (
        <button type="button" aria-disabled={isLoading} onClick={showOlder} className="btn btn-secondary btn-block">
          {isLoading ? "Loading…" : "Show older changes"}
        </button>
      )}
    </>
  );
}

// An Event that is private by now has no words here.
const titleOf = ({ was, now }: Change): string => (was || now ? ((now ?? was)!.title ?? "No title") : "A private Event");

// What became of a write, but for one that is done and stays.
function standingOf({ status, kind, reason, was, isTakenBack, mayTryAgain }: Change): string | undefined {
  if (status === "waiting") return "On its way to the calendar…";
  if (status === "failed") return failureWords(kind, reason, was?.repeats !== undefined);
  if (status === "notKnown") return mayTryAgain ? NOT_KNOWN[kind] : "The calendar gave no answer, so nobody knows whether it was done.";
  return isTakenBack ? "Taken back." : undefined;
}

function ChangeText({ c, zone, now }: { c: Change; zone: string; now: number }) {
  const standing = standingOf(c);
  const title = titleOf(c);
  return (
    <>
      <div>
        <h2 dir="auto" className="event-text">
          {title}
        </h2>
        <p className="meta">
          {deedOf(c)} {agoText(c.at, now)}
          {c.isOccurrence && ", only this one of a series"}
          {c.approvedBy && `. ${c.approvedBy} said yes to it`}
        </p>
        <p className="meta">
          <CalendarDot calendar={c.calendar} /> {c.calendar.name}
        </p>
      </div>
      {c.was && c.now ? <EventDifference was={c.was} is={c.now} zone={zone} now={now} /> : (c.was ?? c.now) && <EventFacts e={(c.was ?? c.now)!} zone={zone} now={now} isTitled />}
      {standing && <p className={c.status === "failed" || c.status === "notKnown" ? "form-msg alert-msg" : "meta"}>{standing}</p>}
    </>
  );
}
