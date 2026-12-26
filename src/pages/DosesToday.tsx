import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link } from "react-router-dom";
import { useConvexConnectionState, useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { PageMessage } from "../design/changedSince";
import { NoConnection, type Person } from "../design/healthUi";
import { Icon } from "../design/Icon";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { atText, byDay, canUndo, dueText, isJustNow, sinceText, standingOf, whoText, type AsNeeded, type DueDose, type Mark } from "../lib/medications";
import { agoText, formatDay, startOfDay } from "../lib/time";
import { useOpenMedication } from "./openMedication";

// What is due today, and "Taken" for each. A wrong mark can harm, and so can a
// Dose that someone gives twice. So a Dose reads as taken only once it is
// saved, with who marked it and when, and a press counts only for what was in
// sight when it was made.

// A press this soon after the rows moved was aimed at what was there before:
// the second tap of two, or one that another device's mark got ahead of.
const SETTLES = 700;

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
  const { today, yesterday } = byDay(doses?.scheduled ?? [], now);
  const asNeeded = (doses?.asNeeded ?? []).filter(({ from, until }) => from <= now && (until === undefined || until > now));

  const rows = [...[...today, ...yesterday].map((d) => `${d.medicationId} ${d.dueAt} ${standingOf(d, now)}`), ...asNeeded.map((d) => `${d.medicationId} ${d.last[0]?._id}`)].join("\n");
  const movedAt = useRef(0);
  useLayoutEffect(() => {
    movedAt.current = performance.now();
  }, [rows]);

  const [isNewDay, setIsNewDay] = useState(false);
  const isMeant = (): boolean => {
    if (performance.now() - movedAt.current < SETTLES) return false;
    const pressed = Date.now();
    const sameDay = startOfDay(pressed, 0) === startOfDay(now, 0);
    if (!sameDay) setLooked(pressed);
    setIsNewDay(!sameDay);
    return sameDay;
  };
  const newDay = <PageMessage message={isNewDay ? { lost: "It is a new day now, so nothing was marked. Look at the Doses again." } : null} takesFocus />;
  return { now, isLoading: doses === undefined, mayMark: doses?.mayMark ?? false, today, yesterday, asNeeded, isMeant, newDay };
}

// On the page of Medications: today, what nobody marked yesterday, and what is
// taken as needed.
export function DosesToday({ of, person, hasMedications }: { of: string; person: Person; hasMedications: boolean }) {
  const { now, isLoading, mayMark, today, yesterday, asNeeded, isMeant, newDay } = useDosesToday(person._id);
  if (isLoading) return <p role="status" className="meta">Loading…</p>;
  const row = (isPlain: boolean) => (d: DueDose) => <DueRow key={`${d.medicationId} ${d.dueAt}`} d={d} now={now} mayMark={mayMark} isMeant={isMeant} isPlain={isPlain} />;
  const day = <p className="meta">{formatDay(now)}</p>;
  return (
    <>
      {newDay}
      {(hasMedications || today.length > 0) && (
        <Doses title={`Doses today${of}`} aside={day}>
          {today.length === 0 ? <p className="meta">No Dose is due today.</p> : <ul aria-label={`Doses today${of}`} className="list">{today.map(row(false))}</ul>}
          {!mayMark && today.length + asNeeded.length > 0 && <ParentMarks person={person} />}
        </Doses>
      )}
      {asNeeded.length > 0 && (
        <Doses title={`As needed${of}`}>
          <ul aria-label={`As needed${of}`} className="list">
            {asNeeded.map((d) => (
              <AsNeededRow key={d.medicationId} d={d} now={now} mayMark={mayMark} isMeant={isMeant} />
            ))}
          </ul>
        </Doses>
      )}
      {/* Under today's, so that the first "Taken" on the page is never yesterday's. */}
      {yesterday.length > 0 && (
        <Doses title={`Not marked yesterday${of}`} aside={<p className="meta">{formatDay(startOfDay(now, 1))}</p>}>
          <ul aria-label={`Not marked yesterday${of}`} className="list">{yesterday.map(row(true))}</ul>
        </Doses>
      )}
    </>
  );
}

// On the Overview: today's, and nothing where none is due.
export function DosesAtAGlance({ of, person }: { of: string; person: Person }) {
  const { now, mayMark, today, yesterday, isMeant, newDay } = useDosesToday(person._id);
  const { unsaved } = useOpenMedication();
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
            <DueRow key={`${d.medicationId} ${d.dueAt}`} d={d} now={now} mayMark={mayMark} isMeant={isMeant} isPlain={false} />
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

const ParentMarks = ({ person }: { person: Person }) => <p className="meta">{person.isMe ? "A Parent marks your Doses." : "You can look at these Doses, not mark them."}</p>;

// One change of a row at a time, and what came of it. With `ask`, the Member
// is asked first.
function usePress(isMeant: () => boolean, line: RefObject<HTMLElement | null>) {
  const { isWebSocketConnected } = useConvexConnectionState();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [already, setAlready] = useState(false);
  const pressed = useRef(false);

  // The button that was pressed is gone: what the row says now takes the focus.
  useLayoutEffect(() => {
    if (saving || !pressed.current) return;
    pressed.current = false;
    if (document.activeElement === null || document.activeElement === document.body) line.current?.focus({ preventScroll: true });
  }, [saving, line]);

  async function press(send: () => Promise<{ status: string }>, ask?: string) {
    if (saving || !isMeant()) return;
    if (ask !== undefined && !(window.confirm(ask) && isMeant())) return;
    setProblem(null);
    setAlready(false);
    // It would wait in this page for the connection, and be lost with it.
    if (!isWebSocketConnected) {
      setProblem("No connection, so nothing is marked. Try again once there is one.");
      return;
    }
    pressed.current = true;
    setSaving(true);
    try {
      const { status } = await send();
      setAlready(status === "already");
    } catch (err) {
      setProblem(userMessage(err));
    } finally {
      setSaving(false);
    }
  }
  const said = (
    <>
      {saving && <NoConnection saving />}
      {problem && <p role="alert" className="form-msg alert-msg w-full">{problem}</p>}
    </>
  );
  return { press, saving, already, said };
}

const Name = ({ name, amount }: { name: string; amount?: string }) => (
  <p className="row-title">
    {name}
    {amount !== undefined && <span className="meta"> {amount}</span>}
  </p>
);

function DueRow({ d, now, mayMark, isMeant, isPlain }: { d: DueDose; now: number; mayMark: boolean; isMeant: () => boolean; isPlain: boolean }) {
  const { medicationId, name, amount, dueAt, dose } = d;
  const line = useRef<HTMLParagraphElement>(null);
  const mark = useMutation(api.health.markDose);
  const takeBack = useMutation(api.health.takeBackDose);
  const { press, saving, already, said } = usePress(isMeant, line);
  const standing = standingOf(d, now);
  const isMarked = standing === "taken" || standing === "missed";
  const due = `${isPlain ? "Yesterday, " : ""}${dueText(d)}`;
  const what = `${name}${amount === undefined ? "" : ` ${amount}`}, ${due}`;
  const markAs = (status: "taken" | "missed", ask?: string) => () => void press(() => mark({ medicationId, dueAt, status }), ask);
  return (
    <li className="dose">
      <div className="row-main">
        <Name name={name} amount={amount} />
        <p className="meta">
          {due}
          {standing === "over" && !isPlain && ` · ${agoText(dueAt, now)}`}
        </p>
        <p ref={line} tabIndex={-1} role={already ? "status" : undefined} className="meta">
          {already && isMarked && "It was marked before you did. "}
          {dose && isMarked && `Marked ${atText(dose.at, now)} by ${whoText(dose)}`}
          {dose && !isMarked && `Taken back ${atText(dose.at, now)} by ${whoText(dose)}. It is not marked now.`}
        </p>
        {mayMark && dose && isMarked && <Back dose={dose} what={what} now={now} saving={saving} onBack={(ask) => void press(() => takeBack({ doseId: dose._id, at: dose.at }), ask)} />}
        {mayMark && standing === "over" && !saving && (
          <button type="button" onClick={markAs("missed")} aria-label={`Missed: ${what}`} className="btn btn-quiet btn-inline">
            Missed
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
            aria-label={saving ? undefined : `${standing === "later" ? "Taken early" : "Taken"}: ${what}`}
            className={standing === "later" ? "btn btn-quiet btn-accent" : isPlain ? "btn btn-secondary btn-lg" : "btn btn-primary btn-lg"}
          >
            {saving ? "Saving…" : standing === "later" ? "Taken early" : "Taken"}
          </button>
        )
      )}
      {said}
    </li>
  );
}

// Where the button to mark it was.
const Standing = ({ isTaken }: { isTaken: boolean }) => (
  <p className={`dose-mark ${isTaken ? "" : "is-missed"}`}>
    {isTaken && <Icon name="check" />}
    {isTaken ? "Taken" : "Missed"}
  </p>
);

// Never where "Taken" was: the second tap of two would take it back.
function Back({ dose, what, now, saving, onBack }: { dose: Mark; what: string; now: number; saving: boolean; onBack: (ask?: string) => void }) {
  const isEasy = canUndo(dose, now);
  const asWhat = dose.status === "missed" ? "missed" : "taken";
  const who = whoText(dose);
  const ask = isEasy ? undefined : `${who === "you" ? "You" : who} marked this as ${asWhat} ${atText(dose.at, now)}. Take that back? Everyone who sees this Dose then reads that you did.`;
  return (
    <button type="button" aria-disabled={saving} aria-label={saving ? undefined : `${isEasy ? "Undo" : "Take back"}: ${what}`} onClick={() => onBack(ask)} className="btn btn-quiet btn-inline">
      {saving ? "Saving…" : isEasy ? "Undo" : "Take back"}
    </button>
  );
}

// When the last one was, and no word about when the next may be.
function AsNeededRow({ d, now, mayMark, isMeant }: { d: AsNeeded; now: number; mayMark: boolean; isMeant: () => boolean }) {
  const { medicationId, name, amount, last } = d;
  const [newest, ...before] = last;
  const line = useRef<HTMLParagraphElement>(null);
  const mark = useMutation(api.health.markDose);
  const takeBack = useMutation(api.health.takeBackDose);
  const { press, saving, already, said } = usePress(isMeant, line);
  const what = `${name}${amount === undefined ? "" : ` ${amount}`}`;
  const ask = newest && isJustNow(newest.at, now) ? `${newest.by.isMe ? "You" : whoText(newest)} marked one ${agoText(newest.at, now)}. Mark another one?` : undefined;
  return (
    <li className="dose">
      <div className="row-main">
        <Name name={name} amount={amount} />
        <p ref={line} tabIndex={-1} role={already ? "status" : undefined} className="meta">
          {already && "Someone marked one just before you did, so yours is not added. If you took another one, mark it again. "}
          {newest ? `Last one ${atText(newest.at, now)} by ${whoText(newest)} · ${sinceText(newest.at, now)}` : "None marked yet"}
        </p>
        {before.length > 0 && <p className="meta">Before that: {before.map((m) => `${atText(m.at, now)} by ${whoText(m)}`).join("; ")}</p>}
        {mayMark && newest && (
          <Back dose={newest} what={`${what}, the last one`} now={now} saving={false} onBack={(question) => void press(() => takeBack({ doseId: newest._id, at: newest.at }), question)} />
        )}
      </div>
      {mayMark && (
        <button
          type="button"
          aria-disabled={saving}
          aria-label={saving ? undefined : `Taken: ${what}`}
          onClick={() => void press(() => mark({ medicationId, status: "taken", last: newest?._id }), ask)}
          className="btn btn-secondary btn-lg"
        >
          {saving ? "Saving…" : "Taken"}
        </button>
      )}
      {said}
    </li>
  );
}
