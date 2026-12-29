import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { addedFrom, changedAt, isAsNeeded } from "../../convex/lib/medicationRules";
import type { MedicationAsk } from "../../convex/lib/medications";
import type { Notify } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { NoConnection, type Person } from "../design/healthUi";
import { PagePart, useNow } from "../design/notices";
import { useOutcome, withOutcome } from "../design/outcome";
import { userMessage } from "../lib/errors";
import { schedulesAt } from "../lib/medications";
import { formatDate } from "../lib/time";
import { DosesToday, type During } from "./DosesToday";
import { HealthFormPage, Section } from "./HealthFormPage";
import { ToProposals } from "./HealthVisits";
import { TakeBackAsk } from "./TakeBackAsk";
import { MedicationForm } from "./MedicationForm";
import { MedicationText, NextSchedule } from "./MedicationText";
import { nameOf, WhoSees } from "./ObservationFields";
import { lastSchedule, typedAgain, useOpenMedication, type Medication } from "./openMedication";
import { RemindersArrive } from "./RemindersArrive";
import { ShareLink } from "./ShareLink";

// A Member's Medications: today's Doses first, then the list of what they
// take, and what they stopped.
export function HealthMedications({ viewer }: { viewer: Doc<"members"> }) {
  const medication = useOpenMedication();
  return (
    <HealthFormPage
      title="Medications"
      what="The Medications"
      lost="What you wrote about a Medication is not saved."
      open={medication}
      form={(shown) => <MedicationForm viewer={viewer} {...shown} />}
      lists={({ person, people, notify, clear, during }) => (
        <Lists
          viewer={viewer}
          person={person}
          people={people}
          notify={notify}
          clear={clear}
          during={during}
          isHidden={medication.form !== null}
          onOpen={(opened) => {
            clear();
            medication.open(person._id, opened);
          }}
          onAddAgain={(stopped) => {
            clear();
            medication.open(person._id, null, { start: typedAgain(stopped), opener: stopped._id });
          }}
        />
      )}
    />
  );
}

function Lists({
  viewer,
  person,
  people,
  notify: sayAtTop,
  clear,
  during,
  isHidden,
  onOpen,
  onAddAgain,
}: {
  viewer: Doc<"members">;
  person: Person;
  people: Person[];
  notify: Notify;
  clear: () => void;
  during: During;
  // While a form is open.
  isHidden: boolean;
  onOpen: (medication: Medication | null) => void;
  onAddAgain: (stopped: Medication) => void;
}) {
  const lists: FunctionReturnType<typeof api.health.medications> | undefined = useQuery(api.health.medications, { memberId: person._id, knowsEvery: true });
  const now = useNow(lists?.taken.map(({ schedules }) => schedules[schedules.length - 1].from).join());
  const asked = useQuery(api.health.medicationsAsked, { memberId: person._id, knowsEvery: true });
  // What came of a delete is said where the row was, and all else at the top of the page:
  // one at a time.
  const { outcome, say, clear: clearHere } = useOutcome();
  const notify: Notify = (message) => {
    clearHere();
    sayAtTop(message);
  };
  // The delete may be done after a form was opened: what comes of that form then takes the
  // place of these words, which it does at the top.
  const hidden = useRef(isHidden);
  useLayoutEffect(() => {
    hidden.current = isHidden;
  }, [isHidden]);
  const sayDeleted = (message: string, at: number) => {
    if (hidden.current) return sayAtTop(message);
    clear();
    say({ list: "Stopped", at }, message);
  };
  const open = (medication: Medication | null) => {
    clearHere();
    onOpen(medication);
  };
  const addAgain = (medication: Medication) => {
    clearHere();
    onAddAgain(medication);
  };
  if (!lists || !asked) return <p role="status" className="meta">Loading…</p>;

  const { taken, stopped, moreStopped, reach } = lists;
  const of = person.isMe ? "" : ` for ${nameOf(person, people)}`;
  const news = asked.filter((ask) => ask.ask === "add");
  const row = { viewer, person, people, now, notify };
  const askAbout = (medication: Medication) => asked.find((ask) => ask.medicationId === medication._id);
  return (
    <div className="columns">
      <div className="col">
        <PagePart what="The Doses" failed={(text) => text}>
          <DosesToday of={of} person={person} hasMedications={taken.length > 0} during={during} />
        </PagePart>
        {taken.length + stopped.length > 0 && (
          <Link to="/health/medications/past" state={{ whose: person._id }} className="btn btn-secondary btn-block">
            Past Doses
          </Link>
        )}
      </div>
      <div className="col">
        {news.length > 0 && (
          <Section title={viewer.role === "child" ? "Waiting for a Parent" : `${nameOf(person, people)} asked to add`} aside={null}>
            <ul aria-label="Asked for" className="list">
              {news.map((ask) => (
                <li key={ask.proposalId}>
                  <MedicationText medication={ask.then!} now={now} span={{ from: addedFrom(now) }} />
                  {viewer.role === "parent" ? <ToProposals /> : <TakeBackAsk proposalId={ask.proposalId} name={ask.then!.name} onTakenBack={notify} />}
                </li>
              ))}
            </ul>
          </Section>
        )}
        <Section title={person.isMe ? "What you take" : `What ${nameOf(person, people)} takes`} aside={null}>
          {taken.length === 0 ? (
            <Empty icon="health">No Medication is on the list.</Empty>
          ) : (
            <ul aria-label={`Medications${of}`} className="list">
              {taken.map((medication) => (
                <TakenRow key={medication._id} {...row} medication={medication} ask={askAbout(medication)} onOpen={open} />
              ))}
            </ul>
          )}
          {taken.some((medication) => medication.remind && !isAsNeeded(lastSchedule(medication))) && (
            <>
              <p className="meta">A Reminder can fail to arrive, so do not rely on it alone.</p>
              <RemindersArrive person={person} people={people} reach={reach} />
            </>
          )}
        </Section>
        <button type="button" data-opens="new" onClick={() => open(null)} className="btn btn-secondary btn-block">
          Add a Medication
        </button>
        {(stopped.length > 0 || outcome) && (
          <Section title={`Stopped${of}`} aside={null}>
            <ul aria-label={`Stopped${of}`} className="list">
              {withOutcome("Stopped", stopped.map((medication, at) => <StoppedRow key={medication._id} {...row} medication={medication} ask={askAbout(medication)} onDeleted={(message) => sayDeleted(message, at)} during={during} onAddAgain={addAgain} />), outcome)}
            </ul>
            {moreStopped && <p className="meta">Earlier ones are kept, and do not fit here.</p>}
          </Section>
        )}
        <p className="levels-help">
          <span>
            <strong className="term">This is a list you keep, not advice.</strong> The app does not check amounts, or whether Medications go together. Ask a doctor or a pharmacist about that.
          </span>
        </p>
        <WhoSees viewer={viewer} person={person} people={people} />
      </div>
    </div>
  );
}

type RowProps = { viewer: Doc<"members">; person: Person; people: Person[]; now: number; notify: Notify; medication: Medication; ask: MedicationAsk | undefined };

function TakenRow({ viewer, person, people, now, notify, medication, ask, onOpen }: RowProps & { onOpen: (medication: Medication) => void }) {
  const { name, remind } = medication;
  const { current, next } = schedulesAt(medication, now);
  const shown = current ?? next!;
  // A Child's ask waits for its answer before the next one about it.
  const canEdit = !(viewer.role === "child" && ask);
  return (
    <li>
      <MedicationText medication={{ name, ...shown, remind }} now={now} span={shown} />
      <div className="flex flex-wrap gap-1">
        {person.isMe && <ShareLink about={{ whose: person._id, what: "medication", of: medication._id }} name={name} />}
        {canEdit && (
          <button type="button" data-opens={medication._id} aria-label={`Edit ${name}`} onClick={() => onOpen(medication)} className="btn btn-quiet btn-accent">
            Edit
          </button>
        )}
      </div>
      {next && <NextSchedule next={next} now={now} />}
      <Asked viewer={viewer} person={person} people={people} now={now} notify={notify} medication={medication} ask={ask} />
    </li>
  );
}

function StoppedRow({ viewer, person, people, now, notify, medication, ask, onDeleted, during, onAddAgain }: RowProps & { onDeleted: (message: string) => void; during: During; onAddAgain: (stopped: Medication) => void }) {
  const { _id: medicationId, name, version, stoppedAt } = medication;
  const { amount } = lastSchedule(medication);
  const isChild = viewer.role === "child";
  const remove = useMutation(api.health.removeMedication);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function deleteIt() {
    if (deleting) return;
    if (!window.confirm(isChild ? `Ask a Parent to delete ${name}?` : `Delete ${name}, with every Dose marked for it?`)) return;
    setError(null);
    setDeleting(true);
    during(remove({ medicationId, version }))
      .then(({ status }) => onDeleted(status === "proposed" ? "You asked a Parent to delete a Medication. It stays here until a Parent says yes." : "Medication deleted."))
      .catch((err: unknown) => setError(userMessage(err)))
      .finally(() => setDeleting(false));
  }

  return (
    <li>
      <div className="row-main">
        <p className="row-title">
          {name}
          {amount !== undefined && <span className="meta"> {amount}</span>}
        </p>
        <p className="meta">Stopped {formatDate(stoppedAt!, now)}</p>
      </div>
      {!(isChild && ask) && (
        <div className="flex flex-wrap gap-1">
          <button type="button" data-opens={medicationId} aria-label={`Add ${name} again`} onClick={() => onAddAgain(medication)} className="btn btn-quiet btn-accent">
            Add again
          </button>
          <button type="button" aria-disabled={deleting} aria-label={`${isChild ? "Ask a Parent to delete" : "Delete"} ${name}`} onClick={deleteIt} className="btn btn-danger">
            {deleting ? (isChild ? "Asking…" : "Deleting…") : "Delete"}
          </button>
        </div>
      )}
      <Asked viewer={viewer} person={person} people={people} now={now} notify={notify} medication={medication} ask={ask} />
      {deleting && <NoConnection saving />}
      {error && <p role="alert" className="form-msg alert-msg w-full">{error}</p>}
    </li>
  );
}

// What a Child asked for about it, which waits.
function Asked({ viewer, person, people, now, notify, medication, ask }: RowProps) {
  if (!ask) return null;
  // The schedule that would come of it, were the answer yes now.
  const then = ask.then && changedAt(medication.schedules, ask.then, ask.starts!, now).at(-1);
  const who = viewer.role === "child" ? "You asked a Parent" : `${nameOf(person, people)} asked`;
  return (
    <div className="visit-asked">
      <p className="meta">{ask.ask === "stop" ? `${who} to stop it.` : ask.ask === "delete" ? `${who} to delete it.` : `${who} to change it to this:`}</p>
      {ask.then && <MedicationText medication={ask.then} now={now} span={then} isChoice />}
      {viewer.role === "parent" ? <ToProposals /> : <TakeBackAsk proposalId={ask.proposalId} name={medication.name} onTakenBack={notify} />}
    </div>
  );
}
