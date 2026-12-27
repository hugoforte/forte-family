import { useState } from "react";
import { Link } from "react-router-dom";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { VISIT_KINDS, visitTitle } from "../../convex/lib/visitRules";
import type { Ask } from "../../convex/lib/visits";
import { Empty } from "../design/Empty";
import type { Notify } from "../design/changedSince";
import type { Person } from "../design/healthUi";
import { useNow } from "../design/notices";
import { dayText, startOfDay } from "../lib/time";
import { asksWhatCame, ASKS_FOR_DAYS, isOver } from "../lib/visits";
import { HealthFormPage, Section } from "./HealthFormPage";
import { nameOf, WhoSees } from "./ObservationFields";
import { useOpenVisit, type Visit } from "./openVisit";
import { PutOnCalendar } from "./PutOnCalendar";
import { ShareLink } from "./ShareLink";
import { TakeBackAsk } from "./TakeBackAsk";
import { VisitForm } from "./VisitForm";
import { VisitNote, VisitText } from "./VisitText";

const PAGE = 20;

// A Member's Visits: what is coming up, what they had, and what came of it.
// The form takes the place of the lists while it is open.
export function HealthVisits({ viewer }: { viewer: Doc<"members"> }) {
  const visit = useOpenVisit();
  return (
    <HealthFormPage
      title="Visits"
      what="The Visits"
      lost="What you wrote about a Visit is not saved."
      open={visit}
      form={(shown) => <VisitForm viewer={viewer} {...shown} />}
      lists={({ person, people, notify, clear }) => (
        <Lists
          viewer={viewer}
          person={person}
          people={people}
          notify={notify}
          onOpen={(opened, toNote) => {
            clear();
            visit.open(person._id, opened, { toNote });
          }}
        />
      )}
    />
  );
}

function Lists({ viewer, person, people, notify, onOpen }: { viewer: Doc<"members">; person: Person; people: Person[]; notify: Notify; onOpen: (visit: Visit | null, toNote?: boolean) => void }) {
  const now = useNow();
  // Where the two reads meet: before it by the page, from it on all at once. It
  // stays as it was when the page opened, so that no list loads anew at midnight.
  const [cut] = useState(() => startOfDay(now, ASKS_FOR_DAYS));
  const since = useQuery(api.health.visitsSince, { memberId: person._id, since: cut });
  const asked = useQuery(api.health.visitsAsked, { memberId: person._id });
  const before = usePaginatedQuery(api.health.visits, { memberId: person._id, before: cut }, { initialNumItems: PAGE });
  if (!since || !asked || before.status === "LoadingFirstPage") return <p role="status" className="meta">Loading…</p>;

  const of = person.isMe ? "" : ` for ${nameOf(person, people)}`;
  const coming = since.visits.filter((visit) => !isOver(visit, now));
  const had = [...since.visits.filter((visit) => isOver(visit, now)).reverse(), ...before.results];
  const news = asked.filter((ask) => ask.ask === "add");
  const row = (visit: Visit) => (
    <VisitRow key={visit._id} viewer={viewer} person={person} people={people} visit={visit} ask={asked.find((ask) => ask.visitId === visit._id)} now={now} notify={notify} onOpen={onOpen} />
  );
  return (
    <div className="columns">
      <div className="col">
        {news.length > 0 && (
          <Section title={viewer.role === "child" ? "Waiting for a Parent" : `${nameOf(person, people)} asked to add`}>
            <ul aria-label="Asked for" className="list">
              {news.map((ask) => (
                <li key={ask.proposalId}>
                  <VisitText visit={ask.then!} now={now} />
                  {viewer.role === "parent" ? <ToProposals /> : <TakeBackAsk proposalId={ask.proposalId} name={nameIn(ask.then!, now)} onTakenBack={notify} />}
                </li>
              ))}
            </ul>
          </Section>
        )}
        <Section title={`Coming up${of}`}>
          {coming.length === 0 ? (
            <Empty icon="health">No Visit is coming up.</Empty>
          ) : (
            <ul aria-label={`Coming up${of}`} className="list">
              {coming.map(row)}
            </ul>
          )}
          {since.more && <p className="meta">More are coming up than fit here.</p>}
        </Section>
        <button type="button" data-opens="new" onClick={() => onOpen(null)} className="btn btn-primary btn-block">
          Add a Visit
        </button>
        <WhoSees viewer={viewer} person={person} people={people} />
      </div>
      <div className="col">
        <Section title={`Earlier${of}`}>
          {had.length === 0 ? (
            <Empty icon="health">Visits are listed here once they are over, with what came of them.</Empty>
          ) : (
            <ul aria-label={`Earlier${of}`} className="list">
              {had.map(row)}
            </ul>
          )}
          {(before.status === "CanLoadMore" || before.status === "LoadingMore") && (
            <button type="button" aria-disabled={before.status === "LoadingMore"} onClick={() => before.loadMore(PAGE)} className="btn btn-secondary btn-block">
              {before.status === "LoadingMore" ? "Loading…" : "Show older Visits"}
            </button>
          )}
        </Section>
      </div>
    </div>
  );
}

const nameIn = (visit: Pick<Visit, "kind" | "with" | "at">, now: number) => `${visitTitle(visit)}, ${dayText(visit.at, now)}`;

export const ToProposals = () => (
  <Link to="/proposals" className="text-link">
    Decide in Proposals
  </Link>
);

function VisitRow({
  viewer,
  person,
  people,
  visit,
  ask,
  now,
  notify,
  onOpen,
}: {
  viewer: Doc<"members">;
  person: Person;
  people: Person[];
  visit: Visit;
  ask: Ask | undefined;
  now: number;
  notify: Notify;
  onOpen: (visit: Visit, toNote?: boolean) => void;
}) {
  const isChild = viewer.role === "child";
  const asks = asksWhatCame(visit, now) && !ask;
  const who = isChild ? "You asked a Parent" : `${nameOf(person, people)} asked`;
  // A Child's ask waits for its answer before the next one about this Visit.
  const canEdit = !(isChild && ask) && Object.hasOwn(VISIT_KINDS, visit.kind);
  return (
    <li>
      <div className="row-main">
        <p className="row-title">{visitTitle(visit)}</p>
        <p className="meta">{dayText(visit.at, now)}</p>
      </div>
      <div className="flex flex-wrap gap-1">
        {person.isMe && <ShareLink about={{ whose: person._id, what: "visit", of: visit._id }} name={nameIn(visit, now)} />}
        {canEdit && (
          <button
            type="button"
            data-opens={visit._id}
            aria-label={`${asks ? "What came of it?" : "Edit"} ${nameIn(visit, now)}`}
            onClick={() => onOpen(visit, asks)}
            className="btn btn-quiet btn-accent"
          >
            {asks ? "What came of it?" : "Edit"}
          </button>
        )}
        {!isOver(visit, now) && <PutOnCalendar viewer={viewer} at={visit.at} name={nameIn(visit, now)} />}
      </div>
      <VisitNote note={visit.note} />
      {ask && (
        <div className="visit-asked">
          <p className="meta">{ask.ask === "delete" ? `${who} to delete it.` : `${who} to change it to this:`}</p>
          {ask.then && <VisitText visit={ask.then} now={now} />}
          {isChild ? <TakeBackAsk proposalId={ask.proposalId} name={nameIn(visit, now)} onTakenBack={notify} /> : <ToProposals />}
        </div>
      )}
    </li>
  );
}
