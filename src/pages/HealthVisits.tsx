import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { VISIT_KINDS, visitTitle } from "../../convex/lib/visitRules";
import type { Ask } from "../../convex/lib/visits";
import { PageMessage, type Message } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { HealthNav, NoConnection, type Person } from "../design/healthUi";
import { PagePart, ShowErrorMessage, useNow } from "../design/notices";
import { dayText, startOfDay } from "../lib/time";
import { asksWhatCame, ASKS_FOR_DAYS, isOver } from "../lib/visits";
import { nameOf, WhoseHealth, WhoSees } from "./ObservationFields";
import { useOpenVisit, type Visit } from "./openVisit";
import { VisitForm } from "./VisitForm";
import { VisitNote, VisitText } from "./VisitText";

const PAGE = 20;

// A Member's Visits: what is coming up, what they had, and what came of it.
// The form takes the place of the lists while it is open.
export function HealthVisits({ viewer }: { viewer: Doc<"members"> }) {
  const { form } = useOpenVisit();
  return (
    <section className={`page ${form ? "" : "page-columns"}`}>
      <ShowErrorMessage>
        <VisitsContent viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

const Head = () => (
  <div className="page-head">
    <h1>Visits</h1>
  </div>
);

function VisitsContent({ viewer }: { viewer: Doc<"members"> }) {
  const people = useQuery(api.health.people, {});
  const { form, unsaved, open, close } = useOpenVisit();
  // Whose stays with the address, for the way back to the same Health: an id
  // says nothing of it.
  const carried = useLocation().state as { whose?: string } | null;
  const [whose, setWhose] = useState(carried?.whose);
  const navigate = useNavigate();
  useEffect(() => {
    if (carried?.whose !== whose) void navigate(".", { replace: true, state: { whose } });
  }, [carried, whose, navigate]);
  const [message, setMessage] = useState<Message | null>(null);

  // A form with nothing typed in it closes when the Member leaves the page.
  // One that holds something waits for them (openVisit.tsx).
  const leave = useRef(() => {});
  useEffect(() => {
    leave.current = () => {
      if (form && !unsaved && !form.saving) close();
    };
  });
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
      // React takes a page away and puts it back at once in development.
      queueMicrotask(() => {
        if (!isShown.current) leave.current();
      });
    };
  }, []);

  // What is typed never moves to another Member's Health.
  const lostSight = form !== null && people !== undefined && !people.some((p) => p._id === form.whose);
  useEffect(() => {
    if (!lostSight) return;
    close();
    setMessage({ lost: "You no longer have Access to this Health. What you wrote about a Visit is not saved." });
  }, [lostSight, close]);

  // The form that closes had the focus: it goes back to what opened it, before
  // the page's message would take it.
  const opener = useRef<string | null>(null);
  const lists = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (form) {
      opener.current = form.opened?._id ?? "new";
      setWhose(form.whose);
    } else if (opener.current !== null) {
      if (document.activeElement === document.body) lists.current?.querySelector<HTMLElement>(`[data-opens="${opener.current}"]`)?.focus();
      opener.current = null;
    }
  }, [form]);

  if (!people || lostSight) {
    return (
      <>
        <Head />
        <NoConnection />
        <p role="status" className="meta">Loading…</p>
      </>
    );
  }
  if (people.length === 0) {
    return (
      <>
        <Head />
        <PageMessage message={message} />
        <p role="alert" className="refusal">No Access to Health</p>
      </>
    );
  }
  const person = people.find((p) => p._id === (form?.whose ?? whose)) ?? people[0];
  const openHere = (visit: Visit | null, toNote = false) => {
    setMessage(null);
    open(person._id, visit, toNote);
  };
  return (
    <>
      {form && <VisitForm viewer={viewer} person={person} people={people} onDone={setMessage} />}
      {/* Kept while the form is open, so that they are as the Member left them. */}
      <div ref={lists} className={form ? "hidden" : "contents"}>
        <Head />
        <HealthNav whose={person._id} />
        {people.length > 1 && (
          <WhoseHealth
            people={people}
            person={person}
            onPick={(id) => {
              setWhose(id);
              setMessage(null);
            }}
          />
        )}
        <PageMessage message={message} takesFocus />
        <NoConnection />
        <PagePart key={person._id} what="The Visits" failed={(text) => <div className="col">{text}</div>}>
          <Lists viewer={viewer} person={person} people={people} onOpen={openHere} />
        </PagePart>
      </div>
    </>
  );
}

function Lists({ viewer, person, people, onOpen }: { viewer: Doc<"members">; person: Person; people: Person[]; onOpen: (visit: Visit | null, toNote?: boolean) => void }) {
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
    <VisitRow key={visit._id} viewer={viewer} person={person} people={people} visit={visit} ask={asked.find((ask) => ask.visitId === visit._id)} now={now} onOpen={onOpen} />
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
                  {viewer.role === "parent" && <ToProposals />}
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

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="section gap-3">
    <h2>{title}</h2>
    {children}
  </div>
);

const ToProposals = () => (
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
  onOpen,
}: {
  viewer: Doc<"members">;
  person: Person;
  people: Person[];
  visit: Visit;
  ask: Ask | undefined;
  now: number;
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
      {canEdit && (
        <button
          type="button"
          data-opens={visit._id}
          aria-label={`${asks ? "What came of it?" : "Edit"} ${visitTitle(visit)}, ${dayText(visit.at, now)}`}
          onClick={() => onOpen(visit, asks)}
          className="btn btn-quiet btn-accent"
        >
          {asks ? "What came of it?" : "Edit"}
        </button>
      )}
      <VisitNote note={visit.note} />
      {ask && (
        <div className="visit-asked">
          <p className="meta">{ask.ask === "delete" ? `${who} to delete it.` : `${who} to change it to this:`}</p>
          {ask.then && <VisitText visit={ask.then} now={now} />}
          {!isChild && <ToProposals />}
        </div>
      )}
    </li>
  );
}
