import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CalendarDot, seenByWords } from "../design/calendarUi";
import { EventDifference, EventFacts } from "../design/eventFacts";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { failureWords } from "../lib/eventWrites";
import { deviceTimeZone } from "../lib/time";

type Answer = FunctionReturnType<typeof api.calendar.proposed>;
type Waiting = Extract<Answer, { isAnswered: false }>;

// Not useQuery, which throws: one that cannot load can still be declined.
function useProposed(proposalId: Id<"proposals">, isOpen = true): Answer | Error | undefined {
  const queries = useMemo((): RequestForQueries => (isOpen ? { proposed: { query: api.calendar.proposed, args: { proposalId } } } : {}), [isOpen, proposalId]);
  return useQueries(queries).proposed as Answer | Error | undefined;
}

// What a Parent decides about an Event that a Child asked for. The Proposal's own words
// name no more than its kind and whom it is for, so the Event is read when the Parent
// opens it, and can be approved only once it is in sight, and only as the Child saw it.
export function EventProposal({ proposalId, proposer, disabled, onApproveSeen, onDecline }: { proposalId: Id<"proposals">; proposer: string; disabled: boolean; onApproveSeen: () => void; onDecline: () => void }) {
  const [open, setOpen] = useState(false);
  const proposed = useProposed(proposalId, open);

  // The button that opened it is gone, so what it opened takes the focus.
  const shown = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) shown.current?.focus();
  }, [open]);

  if (proposed instanceof Error && !(proposed instanceof ConvexError)) console.error("The Event of a Proposal could not load:", proposed);
  const waiting = proposed && !(proposed instanceof Error) && !proposed.isAnswered ? proposed : undefined;
  return (
    <>
      {open && (
        <div ref={shown} tabIndex={-1} role="group" aria-label="What this is about" className="card secondary compact">
          {waiting ? (
            <Asked {...waiting} proposer={proposer} />
          ) : proposed instanceof Error ? (
            <p role="alert" className="refusal">{proposed instanceof ConvexError ? userMessage(proposed) : "The Event could not load."}</p>
          ) : (
            <p role="status" className="meta">{proposed ? "This was answered." : "Loading…"}</p>
          )}
        </div>
      )}
      <div className="btn-row">
        {!open ? (
          <button type="button" disabled={disabled} onClick={() => setOpen(true)} className="btn btn-primary">
            See the Event
          </button>
        ) : (
          waiting?.stands === "open" && (
            <button type="button" disabled={disabled} onClick={onApproveSeen} className="btn btn-primary">
              Approve
            </button>
          )
        )}
        <button type="button" disabled={disabled} onClick={onDecline} className="btn btn-secondary">
          Decline
        </button>
      </div>
    </>
  );
}

const ONLY_DECLINE: Record<Exclude<Waiting["stands"], "open">, (proposer: string) => string> = {
  changed: (proposer) => `Somebody changed the Event after ${proposer} asked. This can only be declined, and ${proposer} can ask again.`,
  gone: () => "The Event is gone, or the app may not do this any more. This can only be declined.",
};

function Asked({ ask, calendar, stands, now, then, isOccurrence, proposer }: Waiting & { proposer: string }) {
  const today = useNow();
  const zone = deviceTimeZone();
  const facts = (e: NonNullable<typeof now>) => <EventFacts e={e} zone={zone} now={today} />;
  // Only while the Event is the one that the Child saw is all that is different theirs.
  const isDifference = now !== undefined && stands === "open";
  const wanted = isDifference ? "What would change" : stands === "open" ? "This would be added" : `What ${proposer} asked for`;
  return (
    <>
      {stands !== "open" && (
        <p role="alert" className="form-msg alert-msg">
          {ONLY_DECLINE[stands](proposer)}
        </p>
      )}
      <p className="meta">
        <CalendarDot calendar={calendar} /> {calendar.name}, seen by {seenByWords(calendar.seenBy)}
      </p>
      {isOccurrence && <p className="meta">Only this one of a series. The others stay as they are.</p>}
      {now && (
        <div>
          <p className="legend">{ask === "delete" && stands === "open" ? "This would be deleted" : "The Event now"}</p>
          {facts(now)}
        </div>
      )}
      {then && (
        <div>
          <p className="legend">{wanted}</p>
          {isDifference ? <EventDifference was={now} is={then} zone={zone} now={today} /> : facts(then)}
        </div>
      )}
    </>
  );
}

// What became of an Event after a Parent's yes, which is on its way for some seconds.
// Nothing until there is a yes. `kind` is that of the Proposal, such as "event.add".
export function ApprovedEvent({ proposalId, kind, summary }: { proposalId: Id<"proposals">; kind: string; summary: string }) {
  const proposed = useProposed(proposalId);
  if (!proposed || proposed instanceof Error || !proposed.isAnswered || !proposed.write) return null;
  const { status, reason } = proposed.write;
  const isBad = status === "failed" || status === "notKnown";
  const words = {
    waiting: "On its way to the calendar…",
    sent: "Done.",
    failed: failureWords(kind.replace("event.", "") as Waiting["ask"], reason),
    notKnown: "The calendar gave no answer, so nobody knows whether it was done. Only whoever asked can try again.",
  }[status];
  return (
    <p role="status" className={`form-msg ${isBad ? "alert-msg" : "status-msg"}`}>
      {summary}: {words}{" "}
      {isBad && (
        <Link to="/calendar/changes" className="text-link">
          See what the app changed
        </Link>
      )}
    </p>
  );
}
