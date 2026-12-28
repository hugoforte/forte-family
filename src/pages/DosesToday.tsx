import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useConvexConnectionState, useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { PageMessage } from "../design/changedSince";
import { NoConnection, type Person } from "../design/healthUi";
import { Icon } from "../design/Icon";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { atText, byDay, canChange, canUndo, correctionsOf, dueText, isJustNow, lastWord, sinceText, standingOf, statusWord, whoText, type AsNeeded, type DueDose, type Mark } from "../lib/medications";
import { confirmHere } from "../lib/signedOut";
import { agoText, formatDay, startOfDay } from "../lib/time";
import { useChangeOf } from "./doseChanges";
import { useOpenMedication } from "./openMedication";

// What is due today, and a button to mark each. A wrong mark can harm, and so
// can a Dose that someone gives twice. So a Dose reads as taken only once it is
// saved, with who marked it and when; one that is not marked says that, and its
// button says what it does ("Mark as taken"), never what is so. And a press
// counts only for what was in sight when it was made.

// A press this soon after a row changed or moved was aimed at what was there
// before: the second tap of two, or one that another device's mark got ahead of.
const SETTLES = 700;
// The buttons of two rows are further apart than this, in pixels: a row that
// moves by less cannot have come under a finger that was over another one.
const STAYS = 40;

// Tells the page that a change runs, and gives back what comes of it.
export type During = <T>(change: Promise<T>) => Promise<T>;

function useDosesToday(memberId: string) {
  const tick = useNow();
  // Read again by a press, too: a page left open past midnight, or a laptop
  // that slept, may still show the day before. And by a Medication that starts
  // now, which is later than the last minute.
  const [looked, setLooked] = useState(tick);
  const now = Math.max(tick, looked);
  const doses = useQuery(api.health.doses, { memberId, from: startOfDay(now, 1), until: startOfDay(now, -1) });
  const starts = doses?.asNeeded.map(({ from }) => from).join();
  useLayoutEffect(() => {
    if (starts) setLooked(Date.now());
  }, [starts]);
  const { today, yesterday, marked } = byDay(doses?.scheduled ?? [], now);
  const asNeeded = (doses?.asNeeded ?? []).filter(({ from, until }) => from <= now && (until === undefined || until > now));

  const [isNewDay, setIsNewDay] = useState(false);
  const isSameDay = (): boolean => {
    const pressed = Date.now();
    const sameDay = startOfDay(pressed, 0) === startOfDay(now, 0);
    if (!sameDay) setLooked(pressed);
    setIsNewDay(!sameDay);
    return sameDay;
  };
  const newDay = <PageMessage message={isNewDay ? { lost: "It is a new day now, so nothing was marked. Look at the Doses again." } : null} takesFocus />;
  return { now, isLoading: doses === undefined, mayMark: doses?.mayMark ?? false, today, yesterday, marked, asNeeded, isSameDay, newDay };
}

// On the page of Medications: today, what is taken as needed, and yesterday.
export function DosesToday({ of, person, hasMedications, during }: { of: string; person: Person; hasMedications: boolean; during: During }) {
  const { now, isLoading, mayMark, today, yesterday, marked, asNeeded, isSameDay, newDay } = useDosesToday(person._id);
  const [showsMarked, setShowsMarked] = useState(false);
  if (isLoading) return <p role="status" className="meta">Loading…</p>;
  const row = (day?: string) => (d: DueDose) => <DueRow key={`${d.medicationId} ${d.dueAt}`} d={d} now={now} mayMark={mayMark} isSameDay={isSameDay} day={day} during={during} />;
  const day = <p className="meta">{formatDay(now)}</p>;
  return (
    <>
      {newDay}
      {(hasMedications || today.length > 0) && (
        <Doses title={`Doses today${of}`} aside={day}>
          {today.length === 0 ? <p className="meta">No Dose is due today.</p> : <ul aria-label={`Doses today${of}`} className="list">{today.map(row())}</ul>}
          {!mayMark && today.length + asNeeded.length > 0 && <ParentMarks person={person} />}
        </Doses>
      )}
      {asNeeded.length > 0 && (
        <Doses title={`As needed${of}`}>
          <ul aria-label={`As needed${of}`} className="list">
            {asNeeded.map((d) => (
              <AsNeededRow key={d.medicationId} d={d} now={now} mayMark={mayMark} isSameDay={isSameDay} during={during} />
            ))}
          </ul>
        </Doses>
      )}
      {/* Under today's, so that the first button on the page is never yesterday's.
          What was marked by then takes a press to see, and to take back. */}
      {yesterday.length + marked.length > 0 && (
        <Doses title={`Yesterday${of}`} aside={<p className="meta">{formatDay(startOfDay(now, 1))}</p>}>
          {yesterday.length > 0 && <ul aria-label={`Doses yesterday${of}`} className="list">{yesterday.map(row("Yesterday"))}</ul>}
          {marked.length > 0 && (
            <button type="button" onClick={() => setShowsMarked(!showsMarked)} className="btn btn-quiet btn-accent btn-inline">
              {showsMarked ? "Hide" : "Show"} {marked.length === 1 ? "the Dose that was marked" : `the ${marked.length} Doses that were marked`}
            </button>
          )}
          {marked.length > 0 && showsMarked && <ul aria-label={`Marked yesterday${of}`} className="list">{marked.map(row("Yesterday"))}</ul>}
        </Doses>
      )}
    </>
  );
}

// On the Overview: today's, and nothing where none is due.
export function DosesAtAGlance({ of, person, during }: { of: string; person: Person; during: During }) {
  const { now, isLoading, mayMark, today, yesterday, isSameDay, newDay } = useDosesToday(person._id);
  const { unsaved } = useOpenMedication();
  // Not nothing, which would read as if none were due.
  if (isLoading) return <p role="status" className="meta">Loading the Doses of today…</p>;
  const missing = yesterday.filter((d) => standingOf(d, now) === "over").length;
  if (today.length === 0 && missing === 0 && !unsaved) return newDay;
  const whose = { whose: person._id };
  return (
    <Doses
      title={`Doses today${of}`}
      aside={
        <Link to="/health/medications" state={whose} aria-label={`All Medications${of}`}>
          All
        </Link>
      }
    >
      {newDay}
      {unsaved && (
        <p className="form-msg status-msg lost-msg">
          You have not saved what you wrote about a Medication.{" "}
          <Link to="/health/medications" className="text-link">
            Go on with it
          </Link>
        </p>
      )}
      {today.length > 0 && (
        <ul aria-label={`Doses today${of}`} className="list">
          {today.map((d) => (
            <DueRow key={`${d.medicationId} ${d.dueAt}`} d={d} now={now} mayMark={mayMark} isSameDay={isSameDay} during={during} />
          ))}
        </ul>
      )}
      {!mayMark && today.length > 0 && <ParentMarks person={person} />}
      {missing > 0 && (
        <Link to="/health/medications" state={whose} className="text-link">
          {missing === 1 ? "1 Dose of yesterday is not marked" : `${missing} Doses of yesterday are not marked`}
        </Link>
      )}
    </Doses>
  );
}

const Doses = ({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) => (
  <div className="section gap-3">
    <div className="section-head">
      <h2>{title}</h2>
      {aside}
    </div>
    {children}
  </div>
);

export const ParentMarks = ({ person }: { person: Person }) => <p className="meta">{person.isMe ? "A Parent marks your Doses." : "You can look at these Doses, not mark them."}</p>;

// A mark taken back and made again is another one.
type MarkName = { _id: string; at: number };
const markName = ({ _id, at }: MarkName) => `${_id} ${at}`;

// One change of a row at a time, and what came of it. With `ask`, the Member
// is asked first. `stands` is what the row says, in a word. `marks` are those
// that stand, and with `takesMore` one more can be added to them: a mark that
// came too late is then not made, rather than made by someone else. The row can
// take back those of `canGoBack`.
export function usePress(dose: string, isSameDay: () => boolean, stands: string, during: During, marks: MarkName[], takesMore = false, canGoBack = marks) {
  const { change: kept, keep } = useChangeOf(dose, marks.map(markName), takesMore, canGoBack.map(markName));
  const row = useRef<HTMLLIElement>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const seen = useRef({ top: NaN, stands, movedAt: 0 });
  const { isWebSocketConnected } = useConvexConnectionState();
  const [sending, setSending] = useState(false);
  const saving = sending || (kept?.isRunning ?? false);
  const [problem, setProblem] = useState<string | null>(null);
  const [already, setAlready] = useState(false);
  const pressed = useRef(false);
  // After every render: any row above it can have grown.
  useLayoutEffect(() => {
    const top = row.current!.getBoundingClientRect().top + window.scrollY;
    if (seen.current.stands === stands && Math.abs(top - seen.current.top) < STAYS) return;
    // What went wrong before is about what the row said before.
    if (seen.current.stands !== stands) setProblem(null);
    seen.current = { top, stands, movedAt: performance.now() };
  });
  // What came of a change that was made before the Member left the page: the row
  // that sent it is gone.
  useLayoutEffect(() => {
    if (kept?.problem) setProblem(kept.problem);
    if (kept?.isTooLate) setAlready(true);
  }, [kept]);

  // The button that was pressed is gone: what the row says now takes the focus,
  // unless something else has it by now. Safari gives a tapped button none, but
  // what is around it.
  useLayoutEffect(() => {
    if (saving || !pressed.current) return;
    pressed.current = false;
    if (document.activeElement?.contains(row.current) ?? true) line.current?.focus({ preventScroll: true });
  }, [saving]);

  async function press(send: () => Promise<{ status: string }>, ask?: string, undoes?: MarkName) {
    if (saving) {
      pressed.current = true;
      return;
    }
    if (!isSameDay()) return;
    if (performance.now() - seen.current.movedAt < SETTLES) {
      setProblem("The list changed just as you tapped, so that tap did not count. Look at it, then tap again.");
      return;
    }
    if (ask !== undefined && !(confirmHere(ask) && isSameDay())) return;
    setProblem(null);
    setAlready(false);
    const change = { undoes: undoes && markName(undoes) };
    const failed = (problem: string) => {
      setProblem(problem);
      keep({ ...change, isRunning: false, problem });
    };
    // It would wait in this page for the connection, and be lost with it.
    if (!isWebSocketConnected) {
      failed("No connection, so nothing is marked. Try again once there is one.");
      return;
    }
    pressed.current = true;
    setSending(true);
    keep({ ...change, isRunning: true });
    try {
      const { status } = await during(send());
      setAlready(status === "already");
      keep(status === "already" && takesMore ? { ...change, isRunning: false, isTooLate: true } : null);
    } catch (err) {
      failed(userMessage(err));
    } finally {
      setSending(false);
    }
  }
  const said = (
    <>
      {saving && <NoConnection saving />}
      {problem && <p role="alert" className="form-msg alert-msg w-full">{problem}</p>}
    </>
  );
  const takesBack = (mark: MarkName) => saving && kept?.undoes === markName(mark);
  return { row, line, press, saving, takesBack, already, said };
}

export const Name = ({ name, amount }: { name: string; amount?: string }) => (
  <p className="row-title">
    {name}
    {amount !== undefined && <span className="meta"> {amount}</span>}
  </p>
);

type RowProps = { now: number; mayMark: boolean; isSameDay: () => boolean; during: During };

// `day`: which one, when that is not today. Under a heading with that day in
// it, the row says it only to a screen reader and in its questions.
export function DueRow({ d, now, mayMark, isSameDay, day, isUnderDay = false, during }: RowProps & { d: DueDose; day?: string; isUnderDay?: boolean }) {
  const { medicationId, name, amount, dueAt, dose } = d;
  const mark = useMutation(api.health.markDose);
  const takeBack = useMutation(api.health.takeBackDose);
  const standing = standingOf(d, now);
  const isMarked = standing === "taken" || standing === "missed";
  const { row, line, press, saving, already, said } = usePress(`${medicationId} ${dueAt}`, isSameDay, standing, during, dose && isMarked ? [dose] : []);
  const due = `${day === undefined ? "" : `${day}, `}${dueText(d)}`;
  const what = `${name}${amount === undefined ? "" : ` ${amount}`}, ${due}`;
  const markAs = (status: "taken" | "missed", ask?: string) => () => void press(() => mark({ medicationId, dueAt, status }), ask);
  const toTake = standing === "later" ? "Mark as taken early" : "Mark as taken";
  return (
    <li ref={row} className="dose">
      <div className="row-main">
        <Name name={name} amount={amount} />
        <p className="meta">
          {isUnderDay ? dueText(d) : due}
          {standing === "over" && day === undefined && ` · ${agoText(dueAt, now)}`}
        </p>
        <p ref={line} tabIndex={-1} role={already ? "status" : undefined} className="meta">
          {already && isMarked && "It was marked before you tapped. "}
          {dose && isMarked && `Marked as ${standing} ${atText(dose.at, now)} by ${whoText(dose)}`}
          {dose && !isMarked && `Not marked now. ${whoText(dose, true)} took the mark back ${atText(dose.at, now)}.`}
          {!dose && "Not marked yet"}
        </p>
        {mayMark && dose && isMarked && <Back dose={dose} what={what} now={now} saving={saving} onBack={(ask) => void press(() => takeBack({ doseId: dose._id, at: dose.at }), ask, dose)} />}
        {mayMark && standing === "over" && (
          <button type="button" aria-disabled={saving} onClick={markAs("missed")} aria-label={`Mark as missed: ${what}`} className="btn btn-quiet btn-inline">
            Mark as missed
          </button>
        )}
      </div>
      {isMarked ? (
        <Standing isTaken={standing === "taken"} />
      ) : (
        mayMark && (
          <button
            type="button"
            aria-disabled={saving}
            onClick={standing === "later" ? markAs("taken", `${name} is due at ${dueText(d)}. Mark it as taken now?`) : markAs("taken")}
            aria-label={saving ? undefined : `${toTake}: ${what}`}
            className={standing === "later" ? "btn btn-quiet btn-accent" : "btn btn-secondary btn-lg"}
          >
            {saving ? "Saving…" : toTake}
          </button>
        )
      )}
      {said}
    </li>
  );
}

// Where the button to mark it was, and nothing like a button.
export const Standing = ({ isTaken, text = isTaken ? "Taken" : "Missed" }: { isTaken: boolean; text?: string }) => (
  <p className={`dose-mark ${isTaken ? "" : "is-missed"}`}>
    <Icon name={isTaken ? "check" : "cross"} />
    {text}
  </p>
);

// Never where the button to mark it was: the second tap of two would press it.
export function Back({ dose, what, now, saving, onBack }: { dose: Mark; what: string; now: number; saving: boolean; onBack: (ask?: string) => void }) {
  const back = canUndo(dose, now) ? "Undo" : "Take the mark back";
  const asWhat = dose.status === "missed" ? "missed" : "taken";
  const ask = `${whoText(dose, true)} marked this as ${asWhat} ${atText(dose.at, now)}. Take the mark back? Everyone who sees this Dose then reads that you did.`;
  return (
    <button type="button" aria-disabled={saving} aria-label={saving ? undefined : `${back}: ${what}`} onClick={() => onBack(canUndo(dose, Date.now()) ? undefined : ask)} className="btn btn-quiet btn-inline">
      {saving ? "Saving…" : back}
    </button>
  );
}

// When the last one was, and no word about when the next may be.
function AsNeededRow({ d, now, mayMark, isSameDay, during }: RowProps & { d: AsNeeded }) {
  const { medicationId, name, amount, last, takenBack } = d;
  const [newest, ...before] = last;
  const [picks, setPicks] = useState(false);
  const recent = last.filter((m) => canChange(m.at, now));
  const canGoBack = recent.filter((m) => m !== newest);
  const mark = useMutation(api.health.markDose);
  const takeBack = useMutation(api.health.takeBackDose);
  const { row, line, press, saving, takesBack, already, said } = usePress(medicationId, isSameDay, newest?._id ?? "", during, last, true, recent);
  const what = `${name}${amount === undefined ? "" : ` ${amount}`}`;
  const ask = newest && isJustNow(newest.at, now) ? `${whoText(newest, true)} marked one ${agoText(newest.at, now)}. Mark another one?` : undefined;
  return (
    <li ref={row} className="dose">
      <div className="row-main">
        <Name name={name} amount={amount} />
        <p ref={line} tabIndex={-1} role={already ? "status" : undefined} className="meta">
          {already && "The last one changed just before you tapped, so yours is not added. If you took another one, mark it again. "}
          {newest ? `Last one ${atText(newest.at, now)} by ${whoText(newest)} · ${sinceText(newest.at, now)}` : "None marked yet"}
        </p>
        {newest && correctionsOf(newest).length > 0 && (
          <p className="meta">
            Corrected later to {statusWord(lastWord(newest).status)} by {whoText(lastWord(newest))}.
          </p>
        )}
        {takenBack && (
          <p className="meta">
            {whoText(takenBack, true)} took a mark back {atText(takenBack.at, now)}.
          </p>
        )}
        {before.length > 0 && <p className="meta">Before that: {before.map((m) => `${atText(m.at, now)} by ${whoText(m)}`).join("; ")}</p>}
        {mayMark && newest && canChange(newest.at, now) && (
          <Back dose={newest} what={`${what}, the last one`} now={now} saving={takesBack(newest)} onBack={(question) => void press(() => takeBack({ doseId: newest._id, at: newest.at }), question, newest)} />
        )}
        {mayMark && canGoBack.length > 0 && (
          <button type="button" aria-expanded={picks} onClick={() => setPicks(!picks)} className="btn btn-quiet btn-inline">
            {picks ? "Hide the earlier marks" : "Take back an earlier mark"} <span className="sr-only">of {what}</span>
          </button>
        )}
        {picks &&
          mayMark &&
          canGoBack.map((m) => (
            <div key={m._id}>
              <p className="meta">Taken {atText(m.at, now)} by {whoText(m)}</p>
              <Back dose={m} what={`${what}, ${atText(m.at, now)}`} now={now} saving={saving} onBack={(question) => void press(() => takeBack({ doseId: m._id, at: m.at }), question, m)} />
            </div>
          ))}
      </div>
      {mayMark && (
        <button
          type="button"
          aria-disabled={saving}
          aria-label={saving ? undefined : `Mark as taken: ${what}`}
          onClick={() => void press(() => mark({ medicationId, status: "taken", last: newest?._id }), ask)}
          className="btn btn-secondary btn-lg"
        >
          {saving ? "Saving…" : "Mark as taken"}
        </button>
      )}
      {said}
    </li>
  );
}
