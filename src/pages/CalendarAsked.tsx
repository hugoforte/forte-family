import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { KEPT_FOR_DAYS } from "../../convex/lib/calendarRules";
import { CalendarDot } from "../design/calendarUi";
import { PageMessage, type Message } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { EventDifference, EventFacts } from "../design/eventFacts";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { failureWords, NOT_KNOWN } from "../lib/eventWrites";
import { agoText, deviceTimeZone } from "../lib/time";
import { addressOfEvent } from "./openEventChange";
import type { Wishes } from "./sentWrites";
import { TakeBackAsk } from "./TakeBackAsk";

type Wish = Wishes[number];

// What a Child asked a Parent for in the Calendar, the newest first: what waits, which the
// Child can take back, and what came of the rest.
export function CalendarAsked() {
  return (
    <section className="page">
      <div className="page-head">
        <h1>What you asked for</h1>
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
  const wishes = useQuery(api.calendar.wishes, {});
  const tryAgain = useMutation(api.calendar.tryAgain);
  const [trying, setTrying] = useState<string | null>(null);

  // Said once: the history forgets it, so a step back or a reload does not say it again.
  const { state, pathname } = useLocation();
  const navigate = useNavigate();
  const [message, setMessage] = useState<Message | null>((state as { isAsked?: true } | null)?.isAsked ? "You asked a Parent. Their answer shows here." : null);
  useEffect(() => {
    if (message) void navigate(pathname, { replace: true });
  }, []);

  async function trySending(changeId: string) {
    if (trying !== null) return;
    setMessage(null);
    setTrying(changeId);
    try {
      await tryAgain({ changeId });
      setMessage("It is on its way to the calendar. The list says what comes of it.");
    } catch (err) {
      setMessage({ lost: userMessage(err) });
    } finally {
      setTrying(null);
    }
  }

  if (!wishes) {
    return (
      <>
        <NoConnection />
        <PageMessage message={message} takesFocus />
        <p role="status" className="meta">Loading…</p>
      </>
    );
  }
  return (
    <>
      <p className="meta">Questions about the Calendar stay here until a Parent answers, and {KEPT_FOR_DAYS} days after that.</p>
      <NoConnection saving={trying !== null} />
      <PageMessage message={message} takesFocus />
      {wishes.length === 0 && <Empty icon="calendar">You asked for nothing.</Empty>}
      <ul aria-label="What you asked for, the newest first" className="cards">
        {wishes.map((wish) => (
          <li key={wish._id} className="card">
            <WishText wish={wish} zone={zone} now={now} />
            {wish.write?.status === "notKnown" && wish.write.mayTryAgain && (
              <button type="button" aria-disabled={trying !== null} aria-label={trying === wish.write.changeId ? undefined : `Try again: ${nameOf(wish)}`} onClick={() => void trySending(wish.write!.changeId)} className="btn btn-secondary">
                {trying === wish.write.changeId ? "Sending…" : "Try again"}
              </button>
            )}
            {wish.eventId !== undefined && (
              <Link to={addressOfEvent(wish.eventId)} aria-label={`Open the Event: ${nameOf(wish)}`} className="btn btn-quiet btn-accent btn-inline">
                Open the Event
              </Link>
            )}
            {wish.status === "pending" && <TakeBackAsk proposalId={wish._id} name={nameOf(wish)} isEvent onTakenBack={setMessage} />}
          </li>
        ))}
      </ul>
    </>
  );
}

// Of a question whose Event has no words any more, only what the Parents read of it.
const nameOf = ({ now, then, summary }: Wish): string => (now || then ? ((now ?? then)!.title ?? "No title") : summary);

const DONE: Record<Wish["ask"], string> = { add: "The Event is on the calendar.", change: "The Event is changed.", delete: "The Event is deleted." };

// How it stands, in words for a Child, and whether it is something to look at.
function standingOf({ status, stands, ask, decidedByName = "A Parent", write }: Wish): { words: string; isAlert?: boolean } {
  if (status === "pending") {
    if (stands === "changed") return { words: "Somebody changed the Event after you asked, so nobody can say yes to this any more. Take it back, look at the Event, and ask again if you still want it.", isAlert: true };
    if (stands === "gone") return { words: "This cannot be done any more. Take it back.", isAlert: true };
    return { words: "It waits for a Parent." };
  }
  if (status === "declined") return { words: `${decidedByName} said no. You can ask them why.` };
  const yes = `${decidedByName} said yes.`;
  if (write?.status === "waiting") return { words: `${yes} It is on its way to the calendar…` };
  if (write?.status === "sent") return { words: `${yes} ${DONE[ask]}` };
  if (write?.status === "failed") return { words: `${yes} But it was not done. ${failureWords(ask, write.reason)}`, isAlert: true };
  if (write) return { words: `${yes} ${write.mayTryAgain ? NOT_KNOWN[ask] : "The calendar gave no answer, so nobody knows whether it was done."}`, isAlert: true };
  return { words: yes };
}

function WishText({ wish, zone, now }: { wish: Wish; zone: string; now: number }) {
  const { words, isAlert } = standingOf(wish);
  const { now: was, then, ask, at, isOccurrence, calendar } = wish;
  return (
    <>
      <div>
        <h2 dir="auto" className="event-text">
          {nameOf(wish)}
        </h2>
        <p className="meta">
          You asked to {ask} it {agoText(at, now)}
          {isOccurrence && ", only this one of a series"}
        </p>
        <p className="meta">
          <CalendarDot calendar={calendar} /> {calendar.name}
        </p>
      </div>
      {was && then ? <EventDifference was={was} is={then} zone={zone} now={now} /> : (was ?? then) && <EventFacts e={(was ?? then)!} zone={zone} now={now} isTitled />}
      <p className={isAlert ? "form-msg alert-msg" : ""}>{words}</p>
    </>
  );
}
