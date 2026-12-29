import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { addedFrom, nextDayIn } from "../../convex/lib/medicationRules";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { kindName, valueText } from "../lib/health";
import { formatDate, formatWhenInYears } from "../lib/time";
import { changedInMedication, correctionsOf, dueText, statusWord, whoText } from "../lib/medications";
import { changedInDocument } from "../lib/documents";
import { changedParts } from "../lib/visits";
import { countText } from "../lib/reportValues";
import { CANNOT_UNSEE, namesText } from "../lib/sharing";
import { DocumentText } from "./DocumentText";
import { FileView, useKeptFile } from "./FileView";
import { LoadAgain } from "./LoadAgain";
import { MedicationText } from "./MedicationText";
import { ValuesChange } from "./ReportValueText";
import { GoesAlong, SeenText } from "./SeenText";
import { VisitText } from "./VisitText";

type OfObservation = NonNullable<FunctionReturnType<typeof api.health.proposed>>;
type OfVisit = NonNullable<FunctionReturnType<typeof api.health.proposedVisit>>;
type OfMedication = NonNullable<FunctionReturnType<typeof api.health.proposedMedication>>;
type OfDose = NonNullable<FunctionReturnType<typeof api.health.proposedDose>>;
type OfDocument = NonNullable<FunctionReturnType<typeof api.health.proposedDocument>>;
type OfValues = NonNullable<FunctionReturnType<typeof api.health.proposedValues>>;
type OfShare = NonNullable<FunctionReturnType<typeof api.health.proposedShare>>;

const isAbout = (what: "visit" | "medication" | "dose" | "document" | "values" | "share", kind: string) => kind.startsWith(`${what}.`);

// What a Parent decides about a Child's Health. The Proposal's own words name
// the kind of record only, so the record itself is read when the Parent opens
// it, and can be approved only once it is in sight.
export function HealthProposal({
  proposalId,
  kind,
  unit,
  disabled,
  onApproveSeen,
  onDecline,
}: {
  proposalId: Id<"proposals">;
  // The kind of change, such as "visit.edit".
  kind: string;
  unit: WeightUnit;
  // While a decision is on its way. Whoever gives the two functions ignores them then:
  // a button that is only aria-disabled keeps the focus.
  disabled: boolean;
  onApproveSeen: () => void;
  onDecline: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Not useQuery, which throws: a Proposal whose record cannot load can still
  // be declined.
  const queries = useMemo((): RequestForQueries => {
    if (!open) return {};
    if (isAbout("medication", kind)) return { change: { query: api.health.proposedMedication, args: { proposalId, knowsEvery: true } } };
    const query = isAbout("visit", kind)
      ? api.health.proposedVisit
      : isAbout("dose", kind)
        ? api.health.proposedDose
        : isAbout("document", kind)
          ? api.health.proposedDocument
          : isAbout("values", kind)
            ? api.health.proposedValues
            : isAbout("share", kind)
              ? api.health.proposedShare
              : api.health.proposed;
    return { change: { query, args: { proposalId } } };
  }, [open, kind, proposalId]);
  const change = useQueries(queries).change as OfObservation | OfVisit | OfMedication | OfDose | OfDocument | OfValues | OfShare | null | undefined | Error;

  // The button that opened it is gone, so what it opened takes the focus.
  const shown = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) shown.current?.focus();
  }, [open]);

  // A report is seen once its file is, which loads after the words about it.
  // So are its values: a Parent holds them beside the file.
  const [isFileSeen, setFileSeen] = useState(false);
  const ready = change !== undefined && change !== null && !(change instanceof Error) && (isFileSeen || !(isAbout("document", kind) || isAbout("values", kind) || (isAbout("share", kind) && "documentId" in change)));
  if (change instanceof Error && !(change instanceof ConvexError)) console.error("The record of a Proposal could not load:", change);
  return (
    <>
      {open && (
        <div ref={shown} tabIndex={-1} role="group" aria-label="What this is about" className="card secondary compact">
          {change === undefined ? (
            <p role="status" className="meta">Loading…</p>
          ) : change === null ? (
            <p className="meta">The record changed or went since. This can only be declined.</p>
          ) : change instanceof Error ? (
            <>
              <p role="alert" className="refusal">{change instanceof ConvexError ? userMessage(change) : "The record could not load."}</p>
              <LoadAgain said={userMessage(change)} />
            </>
          ) : isAbout("visit", kind) ? (
            <VisitChange {...(change as OfVisit)} />
          ) : isAbout("medication", kind) ? (
            <MedicationChange {...(change as OfMedication)} isStop={kind === "medication.stop"} />
          ) : isAbout("dose", kind) ? (
            <DoseChange {...(change as OfDose)} />
          ) : isAbout("document", kind) ? (
            <DocumentChange {...(change as OfDocument)} onSeen={() => setFileSeen(true)} />
          ) : isAbout("values", kind) ? (
            <ValuesBesideFile {...(change as OfValues)} onSeen={() => setFileSeen(true)} />
          ) : isAbout("share", kind) ? (
            <ShareAsked {...(change as OfShare)} onSeen={() => setFileSeen(true)} />
          ) : (
            <ObservationChange {...(change as OfObservation)} unit={unit} />
          )}
        </div>
      )}
      <div className="btn-row">
        {open ? (
          <button type="button" disabled={!ready} aria-disabled={disabled} onClick={onApproveSeen} className="btn btn-primary">
            Approve
          </button>
        ) : (
          <button type="button" aria-disabled={disabled} onClick={() => !disabled && setOpen(true)} className="btn btn-primary">
            See the record
          </button>
        )}
        <button type="button" aria-disabled={disabled} onClick={onDecline} className="btn btn-secondary">
          Decline
        </button>
      </div>
    </>
  );
}

// What is new, what changes and what goes.
function ObservationChange({ kind, now, then, unit }: OfObservation & { unit: WeightUnit }) {
  const today = useNow();
  return (
    <NowAndThen
      now={now}
      then={then}
      text={(o) => (
        <>
          <p className="row-title">
            {kindName(kind)} {valueText({ kind, ...o }, unit)}
          </p>
          <p className="meta">{formatWhenInYears(o.at, today)}</p>
        </>
      )}
    />
  );
}

function VisitChange({ now, then }: OfVisit) {
  const today = useNow();
  return (
    <>
      {now && then && <p className="meta">Changes {changedParts(now, then)}.</p>}
      <NowAndThen now={now} then={then} text={(visit) => <VisitText visit={visit} now={today} />} />
    </>
  );
}

function DocumentChange({ documentId, now, then, values, onSeen }: OfDocument & { onSeen: () => void }) {
  const today = useNow();
  const file = useKeptFile(documentId);
  return (
    <>
      {now && then && <p className="meta">Changes {changedInDocument(now, then)}.</p>}
      <NowAndThen
        now={now}
        then={then}
        gone={values > 0 ? `This would be deleted, with its file and its ${countText(values)}` : "This would be deleted, and its file with it"}
        text={(document) => <DocumentText document={document} now={today} />}
      />
      {now && then && now.at !== then.at && values > 0 && <p className="meta">{values === 1 ? "Its value gets the new date too." : `Its ${countText(values)} get the new date too.`}</p>}
      <FileView file={file} label="The file" onSeen={onSeen} />
    </>
  );
}

// What would open, and to whom: the same words that the others would read.
function ShareAsked({ seen, with: withThem, documentId, onSeen }: OfShare & { onSeen: () => void }) {
  const today = useNow();
  return (
    <>
      <div>
        <p className="meta">{namesText(withThem)} would see this:</p>
        <SeenText seen={seen} now={today} />
      </div>
      <GoesAlong seen={seen} />
      <p className="meta">To read, and nothing else. The Child who asks, or a Parent, can stop it at any time, under Sharing in Health. {CANNOT_UNSEE}</p>
      {documentId !== undefined && <FileOf documentId={documentId} onSeen={onSeen} />}
    </>
  );
}
const FileOf = ({ documentId, onSeen }: { documentId: string; onSeen: () => void }) => <FileView file={useKeptFile(documentId)} label="The file" onSeen={onSeen} />;

function ValuesBesideFile({ documentId, document, now, then, onSeen }: OfValues & { onSeen: () => void }) {
  const today = useNow();
  const file = useKeptFile(documentId);
  return (
    <>
      <div>
        <p className="meta">The values of this report, as they were typed in. Hold them beside its file before you approve them.</p>
        <DocumentText document={document} now={today} />
      </div>
      <div className="proposed-values">
        <div className="proposed-beside">
          <FileView file={file} label="The file" onSeen={onSeen} />
          <div className="proposed-lines">
            <ValuesChange now={now} then={then} today={today} isDeciding />
          </div>
        </div>
      </div>
    </>
  );
}

// A Parent also reads when a change would start: Doses of today may follow it.
function MedicationChange({ now, from, then, starts, isStop }: OfMedication & { isStop: boolean }) {
  const today = useNow();
  // From when on it would be taken like that, were the answer yes now: a change
  // of the name alone starts nothing.
  const thenFrom = !now ? addedFrom(today) : starts === "now" ? today : starts === "tomorrow" ? nextDayIn(today, now.timeZone, then?.timeZone ?? now.timeZone) : from;
  const changed = now && then ? changedInMedication(now, then) : "";
  const startsText = starts === "now" ? "It starts as soon as you approve it: what is still to come today follows it." : "It starts the day after you approve it.";
  return (
    <>
      {changed !== "" && <p className="meta">Changes {changed}.</p>}
      <NowAndThen
        now={now}
        // What it leaves unsaid of the Reminder stays as it is.
        then={then && { ...then, remind: then.remind ?? now?.remind }}
        gone={isStop ? "This would be stopped, and no Dose of it is due from then on" : "This would be deleted, with every Dose marked for it"}
        text={(medication) => <MedicationText medication={medication} now={today} span={{ from: medication === now ? from : thenFrom }} isChoice={then !== undefined} />}
      />
      {now && then && starts && <p className="meta">{startsText}</p>}
    </>
  );
}

// The mark of one Dose of days ago, which stays whatever the answer is.
function DoseChange({ name, amount, dueAt, timeZone, dose, then }: OfDose) {
  const today = useNow();
  const when = (at: number) => formatWhenInYears(at, today);
  return (
    <>
      <div>
        <p className="row-title">
          {name}
          {amount !== undefined && <span className="meta"> {amount}</span>}
        </p>
        <p className="meta">{dueAt === undefined ? `As needed, ${when(dose.at)}` : `Was due ${formatDate(dueAt, today)}, ${dueText({ dueAt, timeZone })}`}</p>
      </div>
      <div>
        <p className="meta">
          Marked as {statusWord(dose.status)} on {when(dose.at)} by {whoText(dose)}
        </p>
        {correctionsOf(dose).map((c) => (
          <p key={c._id} className="meta">
            Corrected to {statusWord(c.status)} on {when(c.at)} by {whoText(c)}
          </p>
        ))}
      </div>
      <p className="row-title">It would be corrected to {statusWord(then)}</p>
      <p className="meta">What was marked stays in sight beside it, with your name on the correction. No other Dose and no Reminder changes.</p>
    </>
  );
}

function NowAndThen<T>({ now, then, gone = "This would be deleted", text }: { now?: T; then?: T; gone?: string; text: (record: T) => ReactNode }) {
  return (
    <>
      {now && (
        <div>
          <p className="meta">{then ? "It is now" : gone}</p>
          {text(now)}
        </div>
      )}
      {then && (
        <div>
          <p className="meta">{now ? "It would become" : "This would be added"}</p>
          {text(then)}
        </div>
      )}
    </>
  );
}
