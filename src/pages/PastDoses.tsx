import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery, type RequestForQueries } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { Empty } from "../design/Empty";
import { HealthNav, NoConnection, type Person } from "../design/healthUi";
import { PagePart, ShowErrorMessage, useNow } from "../design/notices";
import { canChange, daysOf, dueText, markedText, standingOf, whenOf, whoText, type PastDose, type PastDoses as Past } from "../lib/medications";
import { formatDate, formatDay, startOfDay } from "../lib/time";
import { DueRow, Name, ParentMarks, Standing, type During } from "./DosesToday";
import { nameOf, useWhose, WhoSees, WhoseHealth } from "./ObservationFields";

// How many days are read at a time.
const DAYS = 21;

// The Doses of the days before yesterday, newest day first. The page of
// Medications has today's and yesterday's.
export function PastDoses({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page">
      <div className="page-head">
        <h1>Past Doses</h1>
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
  const [running, setRunning] = useState(0);
  const now = useNow();
  // Whose Health it is stays the same until what comes of a change is seen.
  const during: During = async (change) => {
    setRunning((n) => n + 1);
    try {
      return await change;
    } finally {
      setRunning((n) => n - 1);
    }
  };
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
  const until = startOfDay(now, 1);
  return (
    <>
      <HealthNav whose={person._id} />
      {people.length > 1 && <WhoseHealth people={people} person={person} disabled={running > 0} onPick={setWhose} />}
      <NoConnection />
      {/* From its beginning on another day: each part ends where the one after it starts. */}
      <PagePart key={`${person._id} ${until}`} what="The past Doses" failed={(text) => text}>
        <Days of={person.isMe ? "" : ` for ${nameOf(person, people)}`} person={person} until={until} now={now} during={during} />
      </PagePart>
      <WhoSees viewer={viewer} person={person} people={people} />
    </>
  );
}

function Days({ of, person, until, now, during }: { of: string; person: Person; until: number; now: number; during: During }) {
  // The midnights at which the parts end, from the newest one on. Where the
  // next one ends is known once the one before it was read.
  const [ends, setEnds] = useState([until]);
  const queries = useMemo(
    (): RequestForQueries => Object.fromEntries(ends.map((end) => [end, { query: api.health.pastDoses, args: { memberId: person._id, from: startOfDay(end, DAYS), until: end } }])),
    [ends, person._id],
  );
  const answers = useQueries(queries) as Record<string, Past | Error | undefined>;
  const parts = ends.map((end) => ({ end, past: answers[end] }));
  const failed = parts.find(({ past }) => past instanceof Error);
  if (failed) throw failed.past;
  const read = parts.filter((part): part is { end: number; past: Past } => part.past !== undefined);

  // The first of the days that a press brought: it takes the focus, where the
  // button was.
  const list = useRef<HTMLDivElement>(null);
  const toFocus = useRef(false);
  useLayoutEffect(() => {
    if (!toFocus.current || read.length < ends.length) return;
    toFocus.current = false;
    list.current?.querySelector<HTMLElement>(`[data-part="${ends[ends.length - 1]}"]`)?.focus({ preventScroll: true });
  }, [read.length, ends]);

  if (read.length === 0) return <p role="status" className="meta">Loading…</p>;
  const { mayMark } = read[0].past;
  const { olderUntil } = read[read.length - 1].past;
  const isLoading = read.length < ends.length;
  const isEmpty = (past: Past) => past.scheduled.length + past.asNeeded.length === 0;
  if (olderUntil === undefined && read.every(({ past }) => isEmpty(past))) return <Empty icon="health">No Dose from before yesterday yet.</Empty>;

  function showOlder() {
    if (isLoading || olderUntil === undefined) return;
    toFocus.current = true;
    // To the end of the day that they end in.
    setEnds([...ends, Math.min(startOfDay(ends[ends.length - 1], DAYS), startOfDay(olderUntil - 1, -1))]);
  }

  return (
    <div ref={list} className="flex flex-col gap-6">
      {mayMark ? (
        <p className="meta">What was due in the last three days can still be marked, or its mark taken back. Everything before that stays as it is.</p>
      ) : (
        <ParentMarks person={person} />
      )}
      {read.map(({ end, past }) => {
        const days = daysOf(past);
        const [first, last] = [startOfDay(end, DAYS), startOfDay(end, 1)];
        if (days.length === 0) {
          return (
            <p key={end} data-part={end} tabIndex={-1} className="meta">
              No Dose from {formatDate(first, now)} to {formatDate(last, now)}.
            </p>
          );
        }
        return days.map(({ day, doses }, i) => {
          const name = dayName(day, now);
          return (
            <div key={day} className="section gap-3">
              <h2 {...(i === 0 && { "data-part": end, tabIndex: -1 })}>{name}</h2>
              <ul aria-label={`Doses${of}, ${name}`} className="list">
                {doses.map((d) =>
                  "dueAt" in d && mayMark && canChange(d.dueAt, now) ? (
                    <DueRow key={keyOf(d)} d={d} now={now} mayMark isSameDay={always} day={name} isUnderDay during={during} />
                  ) : (
                    <PastRow key={keyOf(d)} d={d} day={day} now={now} />
                  ),
                )}
              </ul>
            </div>
          );
        });
      })}
      {olderUntil !== undefined ? (
        <button type="button" aria-disabled={isLoading} onClick={showOlder} className="btn btn-secondary btn-block">
          {isLoading ? "Loading…" : "Show older Doses"}
        </button>
      ) : (
        <p className="meta">This list has no Doses from before these.</p>
      )}
    </div>
  );
}

const keyOf = (d: PastDose): string => ("dueAt" in d ? `${d.medicationId} ${d.dueAt}` : d.dose._id);
// Each row names its own day, so no other day's Dose can be meant.
const always = () => true;
// "Thu, Dec 24", with the year when it is not this one.
const dayName = (day: number, now: number): string =>
  new Date(day).getFullYear() === new Date(now).getFullYear() ? formatDay(day) : new Date(day).toLocaleDateString(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric" });

// One that stays as it is: what was marked, by whom and when.
function PastRow({ d, day, now }: { d: PastDose; day: number; now: number }) {
  const { name, amount, dose } = d;
  const isDue = "dueAt" in d;
  const standing = isDue ? standingOf(d, now) : "taken";
  const isMarked = standing === "taken" || standing === "missed";
  return (
    <li className="dose">
      <div className="row-main">
        <Name name={name} amount={amount} />
        <p className="meta">{isDue ? dueText(d) : `As needed, ${markedText(whenOf(d), day, now)}`}</p>
        {dose && isMarked && isDue && (
          <p className="meta">
            Marked {markedText(dose.at, day, now)} by {whoText(dose)}
          </p>
        )}
        {dose && isMarked && !isDue && <p className="meta">Marked by {whoText(dose)}</p>}
        {dose && !isMarked && (
          <p className="meta">
            {whoText(dose, true)} took the mark back {markedText(dose.at, day, now)}
          </p>
        )}
      </div>
      {isMarked ? <Standing isTaken={standing === "taken"} /> : <p className="dose-mark is-none">Not marked</p>}
    </li>
  );
}
