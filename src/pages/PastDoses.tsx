import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueries, useQuery, type RequestForQueries } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { Empty } from "../design/Empty";
import { HealthNav, NoConnection, type Person } from "../design/healthUi";
import { PagePart, ShowErrorMessage, useNow } from "../design/notices";
import { canChange, correctedTo, correctionsOf, daysOf, dueText, lastWord, markedText, standingOf, STATUS_WORDS, statusWord, whenOf, whoText, type PastDose, type PastDoses as Past } from "../lib/medications";
import { formatDate, formatDay, startOfDay } from "../lib/time";
import { Back, DueRow, Name, ParentMarks, Standing, usePress, type During } from "./DosesToday";
import { ToProposals } from "./HealthVisits";
import { nameOf, useWhose, WhoSees, WhoseHealth } from "./ObservationFields";
import { TakeBackAsk } from "./TakeBackAsk";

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
        <Days of={person.isMe ? "" : ` for ${nameOf(person, people)}`} name={nameOf(person, people)} isChild={viewer.role === "child"} person={person} until={until} now={now} during={during} />
      </PagePart>
      <WhoSees viewer={viewer} person={person} people={people} />
    </>
  );
}

function Days({ of, name: whose, isChild, person, until, now, during }: { of: string; name: string; isChild: boolean; person: Person; until: number; now: number; during: During }) {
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

  // The buttons to correct a mark are there on request: a page to look things up
  // in stays calm, and no tap in passing changes what was said weeks ago.
  const [corrects, setCorrects] = useState(false);
  // A mark that was taken back takes its row along: its day takes the focus that
  // was in it, once the page is without the row.
  const lost = useRef<{ heading: HTMLElement | null } | null>(null);
  const onGone = useCallback((heading: HTMLElement | null) => void (lost.current = { heading }), []);
  useLayoutEffect(() => {
    if (!lost.current) return;
    const { heading } = lost.current;
    lost.current = null;
    if (document.activeElement === document.body) (heading?.isConnected ? heading : list.current)?.focus({ preventScroll: true });
  });

  if (read.length === 0) return <p role="status" className="meta">Loading…</p>;
  const { mayMark, mayCorrect } = read[0].past;
  const { olderUntil } = read[read.length - 1].past;
  const canCorrect = mayCorrect && read.some(({ past }) => [...past.scheduled, ...past.asNeeded].some((d) => isToCorrect(d, now)));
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
    <div ref={list} tabIndex={-1} className="flex flex-col gap-6">
      {mayMark ? (
        <p className="meta">
          What was due in the last three days can still be marked, or its mark taken back. After that a mark stays, and {isChild ? "a Parent can correct a wrong one" : "a wrong one can be corrected"} beside it.
        </p>
      ) : (
        <ParentMarks person={person} />
      )}
      {canCorrect && (
        <button type="button" onClick={() => setCorrects(!corrects)} className="btn btn-quiet btn-accent btn-inline">
          {corrects ? "Hide the corrections" : isChild ? "Ask for a correction" : "Correct a wrong mark"}
        </button>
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
              <h2 {...(i === 0 && { "data-part": end })} tabIndex={-1}>
                {name}
              </h2>
              <ul aria-label={`Doses${of}, ${name}`} className="list">
                {doses.map((d) =>
                  "dueAt" in d && mayMark && canChange(d.dueAt, now) ? (
                    <DueRow key={keyOf(d)} d={d} now={now} mayMark isSameDay={always} day={name} isUnderDay during={during} />
                  ) : (
                    <PastRow key={keyOf(d)} d={d} day={day} dayName={name} now={now} mayMark={mayMark} corrects={corrects && mayCorrect} whose={whose} isChild={isChild} onGone={onGone} during={during} />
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
const upperFirst = (text: string) => text[0].toUpperCase() + text.slice(1);
// Each row names its own day, so no other day's Dose can be meant.
const always = () => true;
// "Thu, Dec 24", with the year when it is not this one.
const dayName = (day: number, now: number): string =>
  new Date(day).getFullYear() === new Date(now).getFullYear() ? formatDay(day) : new Date(day).toLocaleDateString(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric" });

// Whether its mark stands and can no longer be taken back.
const isToCorrect = (d: PastDose, now: number): boolean => d.dose !== undefined && d.dose.status !== "takenBack" && !canChange(whenOf(d), now);

type PastRowProps = {
  d: PastDose;
  day: number;
  dayName: string;
  now: number;
  mayMark: boolean;
  corrects: boolean;
  // The Member whose Dose it is, for a Parent.
  whose: string;
  isChild: boolean;
  // The row is taken off the page, and it had the focus.
  onGone: (heading: HTMLElement | null) => void;
  during: During;
};

// One whose mark stays: what was marked, by whom and when, and below it each
// correction, so that nobody reads one without the other.
function PastRow({ d, day, dayName, now, mayMark, corrects, whose, isChild, onGone, during }: PastRowProps) {
  const { name, amount, dose } = d;
  const isDue = "dueAt" in d;
  const standing = isDue ? standingOf(d, now) : "taken";
  const isMarked = standing === "taken" || standing === "missed";
  const corrections = dose ? correctionsOf(dose) : [];
  const last = dose && lastWord(dose);
  const correct = useMutation(api.health.correctDose);
  const takeBack = useMutation(api.health.takeBackDose);
  const { row, line, press, saving, said } = usePress(isDue ? `${d.medicationId} ${d.dueAt}` : d.dose._id, always, last?._id ?? "", during, last ? [last] : []);
  const what = `${name}${amount === undefined ? "" : ` ${amount}`}, ${dayName}, ${isDue ? dueText(d) : markedText(whenOf(d), day, now)}`;
  const to = last && correctedTo(last.status, isDue);
  const { asked, askedIn } = dose ?? {};

  function correctIt() {
    if (!dose || !last || !to) return;
    const was = `${whoText(last, true)} ${last === dose ? "marked this as" : "corrected this to"} ${statusWord(last.status)} ${markedText(last.at, day, now)}.`;
    const ask = isChild
      ? `${was} Ask a Parent to correct it to ${STATUS_WORDS[to]}? The first mark stays in sight.`
      : `${was} Correct it to ${STATUS_WORDS[to]}? The first mark stays in sight beside your correction, and no other Dose changes.`;
    void press(() => correct({ doseId: dose._id, at: dose.at, last: corrections.at(-1)?._id, status: to }), ask, last);
  }
  // Safari gives a tapped button no focus.
  const wasTapped = useRef(false);
  function takeItBack(question?: string) {
    if (!dose) return;
    wasTapped.current = true;
    void press(() => takeBack({ doseId: dose._id, at: dose.at }), question, dose);
  }
  useLayoutEffect(() => {
    const it = row.current!;
    return () => {
      const focus = document.activeElement;
      if (it.contains(focus) || (wasTapped.current && focus === document.body)) onGone(it.closest(".section")!.querySelector("h2"));
    };
  }, [row, onGone]);

  // What the Child asked for is gone, and its button with it: the mark that
  // stands takes the focus.
  const [isTakenBack, setTakenBack] = useState(false);
  useLayoutEffect(() => {
    if (!isTakenBack || asked) return;
    setTakenBack(false);
    if (document.activeElement === document.body) line.current?.focus({ preventScroll: true });
  }, [isTakenBack, asked, line]);

  return (
    <li ref={row} className="dose">
      <div className="row-main">
        <Name name={name} amount={amount} />
        <p className="meta">{isDue ? dueText(d) : `As needed, ${markedText(whenOf(d), day, now)}`}</p>
        {dose && isMarked && (
          <p ref={corrections.length === 0 ? line : undefined} tabIndex={-1} className="meta">
            {corrections.length > 0 ? `First marked as ${statusWord(dose.status)}` : "Marked"}
            {isDue && ` ${markedText(dose.at, day, now)}`} by {whoText(dose)}
          </p>
        )}
        {corrections.map((c, i) => (
          <p key={c._id} ref={i === corrections.length - 1 ? line : undefined} tabIndex={-1} className="meta">
            Corrected to {statusWord(c.status)} {markedText(c.at, day, now)} by {whoText(c)}
          </p>
        ))}
        {asked && (
          <p className="meta">
            {isChild ? "You asked a Parent" : `${whose} asked`} to correct this to {statusWord(asked)}. {!isChild && <ToProposals />}
          </p>
        )}
        {isChild && askedIn && <TakeBackAsk proposalId={askedIn} name={what} onTakenBack={(message) => setTakenBack(message !== "")} />}
        {corrects && isToCorrect(d, now) && to && !(isChild && asked) && (
          <button type="button" aria-disabled={saving} aria-label={saving ? undefined : `${isChild ? "Ask to correct" : "Correct"} to ${STATUS_WORDS[to]}: ${what}`} onClick={correctIt} className="btn btn-quiet btn-inline">
            {saving ? "Saving…" : `${isChild ? "Ask to correct" : "Correct"} to ${STATUS_WORDS[to]}`}
          </button>
        )}
        {!isDue && mayMark && canChange(whenOf(d), now) && <Back dose={d.dose} what={what} now={now} saving={saving} onBack={takeItBack} />}
        {dose && !isMarked && (
          <p className="meta">
            {whoText(dose, true)} took the mark back {markedText(dose.at, day, now)}
          </p>
        )}
      </div>
      {isMarked && last ? <Standing isTaken={last.status === "taken"} text={upperFirst(statusWord(last.status))} /> : <p className="dose-mark is-none">Not marked</p>}
      {said}
    </li>
  );
}
