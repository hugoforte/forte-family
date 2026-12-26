import { useEffect, useMemo, useState } from "react";
import { useQueries, useQuery, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { NoConnection, useIsLost, type Person } from "../design/healthUi";
import { ShowErrorMessage, useNow } from "../design/notices";
import { dosesFrom, mayBeLong, measuredFrom, paperOf, partsOf, VISITS_READ, type Facts, type Part, type Picked } from "../lib/summary";
import { startOfDay } from "../lib/time";
import { nameOf, useWhose, WhoSees, WhoseHealth } from "./ObservationFields";
import { MAX_PAGES, SummaryPaper, type Head } from "./SummaryPaper";

const MAX_QUESTIONS = 600;

// One Member's Health on paper, to take to a doctor or a dentist. The page asks
// the backend for nothing that other pages do not show, and keeps nothing: what
// is ticked and typed here is gone with the page (ADR-0012).
export function HealthSummary({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1>Doctor's summary</h1>
      </div>
      <ShowErrorMessage>
        <Content viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function Content({ viewer }: { viewer: Doc<"members"> }) {
  const people = useQuery(api.health.people, {});
  const [whose, setWhose] = useWhose();
  if (!people) {
    return (
      <>
        <NoConnection />
        <p role="status" className="meta">Loading…</p>
      </>
    );
  }
  if (people.length === 0) return <p role="alert" className="refusal">No Access to Health</p>;
  const person = people.find((p) => p._id === whose) ?? people[0];
  return (
    <>
      {people.length > 1 && <WhoseHealth people={people} person={person} onPick={setWhose} />}
      <NoConnection />
      {/* What was ticked and typed for one Member never goes on another's paper. */}
      <Summary key={person._id} viewer={viewer} person={person} people={people} />
    </>
  );
}

// Everything the paper is made of, an Error when a part of it failed: a paper
// with a hole in it would read as "none". By whole days, so that it is not
// asked for again each minute.
function useFacts(memberId: string, now: number): Facts | Error | undefined {
  const [today, tomorrow] = [startOfDay(now, 0), startOfDay(now, -1)];
  const queries = useMemo(
    (): RequestForQueries => ({
      members: { query: api.members.list, args: {} },
      medications: { query: api.health.medications, args: { memberId, knowsEvery: true } },
      past: { query: api.health.pastDoses, args: { memberId, from: dosesFrom(today), until: today } },
      reports: { query: api.health.documents, args: { memberId } },
      values: { query: api.health.memberValues, args: { memberId } },
      latest: { query: api.health.latest, args: { memberId } },
      visits: { query: api.health.visits, args: { memberId, before: tomorrow, paginationOpts: { numItems: VISITS_READ, cursor: null } } },
    }),
    [memberId, today, tomorrow],
  );
  const answers = useQueries(queries) as Record<string, unknown>;
  // What was measured before the latest one, which can itself be of years ago.
  const latest = (answers.latest instanceof Error ? undefined : answers.latest) as Facts["latest"] | undefined;
  const kinds = JSON.stringify((latest ?? []).map(({ kind, at }) => [kind, measuredFrom(at)]));
  const trends = useMemo(
    (): RequestForQueries => Object.fromEntries((JSON.parse(kinds) as [string, number][]).map(([kind, since]) => [kind, { query: api.health.trend, args: { memberId, kind, since } }])),
    [memberId, kinds],
  );
  const before = useQueries(trends) as Record<string, unknown>;
  const all = [...Object.values(answers), ...Object.values(before)];
  const failed = all.find((answer) => answer instanceof Error);
  useEffect(() => {
    if (failed && !(failed instanceof ConvexError)) console.error("The summary could not load:", failed);
  }, [failed]);
  const isWhole = !failed && latest !== undefined && all.every((answer) => answer !== undefined) && latest.every(({ kind }) => before[kind] !== undefined);
  const facts = useMemo(
    () => (isWhole ? ({ ...answers, before: Object.entries(before).map(([kind, trend]) => ({ kind, points: (trend as { points: unknown }).points })) } as Facts) : undefined),
    [isWhole, answers, before],
  );
  return failed ?? facts;
}

function Summary({ viewer, person, people }: { viewer: Doc<"members">; person: Person; people: Person[] }) {
  const now = useNow();
  const facts = useFacts(person._id, now);
  const [picked, setPicked] = useState<Picked>(new Map());
  const [questions, setQuestions] = useState("");
  // What is on the paper is then of before, though it says today's date.
  const isLost = useIsLost();
  // A Parent opens nobody else's but a Child's.
  const isChild = !person.isMe || viewer.role === "child";
  const parts = useMemo(() => (facts && !(facts instanceof Error) ? partsOf(facts, { now }, picked) : null), [facts, now, picked]);
  const sections = useMemo(
    () =>
      facts && !(facts instanceof Error) && parts
        ? [{ key: "about", title: "", loud: isLost ? "Made without a connection: it may be out of date." : undefined, rows: [] }, ...paperOf(facts, { now, unit: viewer.weightUnit ?? "kg", viewerName: viewer.name, isChild }, parts, questions)]
        : null,
    [facts, now, parts, questions, viewer.weightUnit, viewer.name, isChild, isLost],
  );
  if (facts instanceof Error) return <p role="alert" className="refusal">The summary could not load, so there is nothing to print.</p>;
  if (!facts || !parts || !sections) return <p role="status" className="meta">Loading…</p>;

  const head: Head = { name: person.name, isChild, isShared: facts.members.some(({ _id, name }) => _id !== person._id && name.toLowerCase() === person.name.toLowerCase()), at: now };
  const whoseText = person.isMe ? "" : ` for ${nameOf(person, people)}`;
  return (
    <SummaryPaper head={head} sections={sections} most={mayBeLong(parts, questions) ? Infinity : MAX_PAGES}>
      {(pages, paper) => (
        <div className="columns">
          <div className="col">
            <Choices parts={parts} onPick={(key, isIn) => setPicked(new Map(picked).set(key, isIn))} />
            <div className="card">
              <label className="field">
                <span>{`Questions for the doctor${whoseText}`}</span>
                <textarea autoComplete="off" rows={4} maxLength={MAX_QUESTIONS} value={questions} onChange={(e) => setQuestions(e.target.value)} className="textarea" />
              </label>
              <p className="meta">
                Only for this print. What you tick and type here is kept nowhere: it is gone, without a question, when you leave this page{people.length > 1 ? ", look at someone else" : ""} or sign out.
              </p>
            </div>
            <div className="section gap-3">
              {pages > 0 && !paper && (
                <p role="alert" className="form-msg alert-msg">
                  This is {pages} pages, and more than {MAX_PAGES} are not printed: a doctor has little time. Untick something above. The Medications taken now are printed on as many pages as they need when nothing else is ticked.
                </p>
              )}
              <button type="button" disabled={!paper} onClick={() => window.print()} className="btn btn-primary btn-lg btn-block">
                Print or save as PDF
              </button>
              <p className="meta">A PDF that you save stays on this device, and signing out does not delete it.</p>
            </div>
            <WhoSees viewer={viewer} person={person} people={people} />
          </div>
          <div className="col">
            {paper && (
              <div className="section gap-3">
                <div className="section-head">
                  <h2>{`The paper${whoseText}`}</h2>
                  <p role="status" className="meta">
                    {pages === 1 ? "1 page" : `${pages} pages`}
                  </p>
                </div>
                {paper}
              </div>
            )}
          </div>
        </div>
      )}
    </SummaryPaper>
  );
}

function Choices({ parts, onPick }: { parts: Part[]; onPick: (key: string, isIn: boolean) => void }) {
  return (
    <div className="section gap-3">
      {/* As high as the head of the paper beside it. */}
      <div className="section-head">
        <h2>What goes in</h2>
      </div>
      <div className="card">
        <ul aria-label="What goes in" className="picks">
          {parts.map((part) => (
            <PartRow key={part.key} part={part} onPick={onPick} />
          ))}
        </ul>
        <p className="meta">The paper says what is left out, and how much of it, but not which.</p>
      </div>
    </div>
  );
}

// A part, and on request each thing in it.
function PartRow({ part: { key, name, hint, isIn, items }, onPick }: { part: Part; onPick: (key: string, isIn: boolean) => void }) {
  const [isOpen, setOpen] = useState(false);
  const inIt = items.filter((item) => item.isIn).length;
  return (
    <li>
      <label className="check">
        <input type="checkbox" checked={isIn} onChange={(e) => onPick(key, e.target.checked)} />
        <span>{name}</span>
      </label>
      {hint !== undefined && <p className="meta">{hint}</p>}
      {items.length > 0 && isIn && (
        <>
          <button type="button" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)} className="btn btn-quiet btn-inline">
            Choose ({inIt} of {items.length}) <span className="sr-only">for {name}</span>
          </button>
          {isOpen && (
            <ul aria-label={name}>
              {items.map((item) => (
                <li key={item.key}>
                  <label className="check">
                    <input type="checkbox" checked={item.isIn} onChange={(e) => onPick(item.key, e.target.checked)} />
                    <span>{item.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}
