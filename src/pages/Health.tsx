import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { DayValue } from "../../convex/lib/healthRules";
import type { ObservationKind } from "../../convex/lib/observationRules";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import { LoadedCurrent, PageMessage, SaveProblem, useEditing, useNotifyWhileShown, type Editing, type Message, type Notify } from "../design/changedSince";
import { Spark } from "../design/Chart";
import { Empty } from "../design/Empty";
import { Alerts, HealthNav, NoConnection, ObservationValue, useRecent, type Person, type Recent, type ToTrends } from "../design/healthUi";
import { useLastAnswer } from "../design/lastAnswer";
import { PagePart, ShowErrorMessage, useNow } from "../design/notices";
import { useOutcome, withOutcome } from "../design/outcome";
import { userMessage } from "../lib/errors";
import { fromTyped, kindName, KINDS, toTyped, valueText, type Typed } from "../lib/health";
import { agoText, formatWhenInYears, noonOf, toLocalInput } from "../lib/time";
import { linesThrough, stepsOf } from "../lib/trends";
import { DosesAtAGlance, type During } from "./DosesToday";
import { nameOf, ObservationFields, readerOf, timeOf, useWhose, WhoseHealth, WhoSees } from "./ObservationFields";
import { VisitsAtAGlance } from "./VisitsAtAGlance";

type Observation = FunctionReturnType<typeof api.health.latest>[number];

// What the form to add one hands over when it closes. The browser keeps it
// with the address, so it says whose it was and what was done, and no value.
export type FromAdd = { whose: string; message?: string };

const PAGE = 20;
const PROPOSED = "Sent to a Parent as a Proposal.";

// Each Member's own Health and, for a Parent, each Child's. The backend says
// whose (health.people), and refuses the rest.
export function Health({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1>Health</h1>
      </div>
      <ShowErrorMessage>
        <HealthContent viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function HealthContent({ viewer }: { viewer: Doc<"members"> }) {
  const people = useLastAnswer(api.health.people, {});
  const setUnit = useMutation(api.workouts.setWeightUnit);
  const carried = useLocation().state as Partial<FromAdd> | null;
  const [whose, setWhose] = useWhose();
  const [message, setMessage] = useState<Message | null>(carried?.message ?? null);
  const unit: WeightUnit = viewer.weightUnit ?? "kg";
  // What comes of a change is said on the page of the Member it is about, so
  // the page stays with them while one runs.
  const [running, setRunning] = useState(0);
  const during: During = async (change) => {
    setRunning((n) => n + 1);
    try {
      return await change;
    } finally {
      setRunning((n) => n - 1);
    }
  };

  // The message is taken over once, or a reload would say it again.
  const navigate = useNavigate();
  useEffect(() => {
    if (carried?.message !== undefined) void navigate(".", { replace: true, state: { whose } });
  }, [carried, whose, navigate]);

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
  const of = person.isMe ? "" : ` for ${nameOf(person, people)}`;
  return (
    <>
      <HealthNav whose={person._id} />
      {people.length > 1 && (
        <WhoseHealth
          people={people}
          person={person}
          disabled={running > 0}
          onPick={(id) => {
            setWhose(id);
            setMessage(null);
          }}
        />
      )}
      <PageMessage message={message} takesFocus />
      <NoConnection />
      <div className="columns">
        <div className="col">
          <PagePart key={person._id} what="The Doses" failed={(text) => text}>
            <DosesAtAGlance of={of} person={person} during={during} />
          </PagePart>
          <AtAGlance viewer={viewer} person={person} people={people} of={of} unit={unit} />
          <Link to="/health/add" state={{ whose: person._id }} className="btn btn-primary btn-block">
            Add an Observation
          </Link>
          <Link to="/health/summary" state={{ whose: person._id }} className="btn btn-secondary btn-block">
            Doctor's summary
          </Link>
          <div>
            <Link to="/health/sharing" state={{ whose: person._id }} className="btn btn-secondary btn-block">
              Sharing
            </Link>
            {person.isMe && (
              <PagePart what="What is shared with you" failed={() => null}>
                <SharedCount />
              </PagePart>
            )}
          </div>
          <WhoSees viewer={viewer} person={person} people={people} />
        </div>
        <div className="col">
          <PagePart key={person._id} what="The Visits" failed={(text) => text}>
            <VisitsAtAGlance of={of} person={person} />
          </PagePart>
          <div className="section gap-3">
            <div className="section-head">
              <h2>{`History${of}`}</h2>
              <select
                aria-label="Units"
                value={unit}
                onChange={(e) => {
                  setMessage(null);
                  setUnit({ unit: e.target.value as WeightUnit }).catch((err: unknown) => setMessage({ lost: userMessage(err) }));
                }}
                className="select level-select max-w-full"
              >
                <option value="kg">kg and cm</option>
                <option value="lb">lb and inches</option>
              </select>
            </div>
            <PagePart key={person._id} what="The history" failed={(text) => text}>
              <History viewer={viewer} person={person} unit={unit} onSaid={() => setMessage(null)} during={during} />
            </PagePart>
          </div>
        </div>
      </div>
    </>
  );
}

// How much, and neither what nor whose: that is for the page behind the button.
function SharedCount() {
  const count = useQuery(api.health.sharedWithMe, {})?.length ?? 0;
  return count === 0 ? null : <p className="meta">{count === 1 ? "1 thing is" : `${count} things are`} shared with you.</p>;
}

function Latest({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="section gap-3">
      {/* As high as the head of the History beside it. */}
      <div className="section-head">
        <h2>{title}</h2>
      </div>
      {children}
    </div>
  );
}

function AtAGlance({ viewer, person, people, of, unit }: { viewer: Doc<"members">; person: Person; people: Person[]; of: string; unit: WeightUnit }) {
  const now = useNow();
  const recent = useRecent(viewer, person, now);
  return (
    <>
      <Alerts title={`Alerts${of}`} recent={recent} reader={readerOf(viewer, person, people)} unit={unit} toTrends={(kind) => ({ whose: person._id, kind })} />
      <PagePart key={person._id} what="The latest values" failed={(text) => <Latest title={`Latest${of}`}>{text}</Latest>}>
        <LatestValues title={`Latest${of}`} person={person} unit={unit} now={now} recent={recent} />
      </PagePart>
    </>
  );
}

// Each leads to its trend, and shows the shape of it once there is one.
function LatestValues({ title, person, unit, now, recent }: { title: string; person: Person; unit: WeightUnit; now: number; recent: Recent | Error | undefined }) {
  const latest = useQuery(api.health.latest, { memberId: person._id });
  return (
    <Latest title={title}>
      {!latest ? (
        <p role="status" className="meta">Loading…</p>
      ) : latest.length === 0 ? (
        <Empty icon="health">Nothing added yet.</Empty>
      ) : (
        <ul aria-label={title} className="obs-cards">
          {latest.map((o) => (
            <li key={o._id}>
              <Link to="/health/trends" state={{ whose: person._id, kind: o.kind } satisfies ToTrends} className="card compact obs-card">
                <p className="meta">
                  {kindName(o.kind)}
                  <span aria-hidden="true" className="chev">›</span>
                </p>
                <ObservationValue o={o} unit={unit} />
                {recent instanceof Map && <TrendSpark kind={o.kind} days={recent.get(o.kind)?.days ?? []} unit={unit} />}
                <p className="meta">{agoText(o.at, now)}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Latest>
  );
}

function TrendSpark({ kind, days, unit }: { kind: string; days: DayValue[]; unit: WeightUnit }) {
  if (days.length < 2) return null;
  const lines = linesThrough(kind, days.map((d) => ({ ...d, at: noonOf(d.day) })), unit);
  return <Spark lines={lines} span={{ from: lines[0][0].at, to: lines[0][days.length - 1].at }} steps={stepsOf(kind, unit)} />;
}

// Every Observation, newest first, a page more each time the Member asks, with what came of
// the last change at its row. That takes the place of the message at the top (`onSaid`).
function History({ viewer, person, unit, onSaid, during }: { viewer: Doc<"members">; person: Person; unit: WeightUnit; onSaid: () => void; during: During }) {
  const now = useNow();
  const { results, status, loadMore } = usePaginatedQuery(api.health.observations, { memberId: person._id }, { initialNumItems: PAGE });
  const { outcome, say } = useOutcome();
  const sayWhileShown = useNotifyWhileShown((message, at: number) => {
    onSaid();
    say({ list: "History", at }, message);
  }, status !== "LoadingFirstPage");
  if (status === "LoadingFirstPage") return <p role="status" className="meta">Loading…</p>;
  const rows = results.map((o, at) => <ObservationRow key={o._id} o={o} viewer={viewer} unit={unit} now={now} notify={(message) => sayWhileShown(message, at)} during={during} />);
  return (
    <>
      {rows.length === 0 && <Empty icon="health">What you add is listed here, to look at again, change or delete.</Empty>}
      {(rows.length > 0 || outcome) && (
        <ul aria-label="History" className="list">
          {withOutcome("History", rows, outcome)}
        </ul>
      )}
      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <button type="button" aria-disabled={status === "LoadingMore"} className="btn btn-secondary btn-block" onClick={() => loadMore(PAGE)}>
          {status === "LoadingMore" ? "Loading…" : "Show older Observations"}
        </button>
      )}
    </>
  );
}

function ObservationText({ o, unit, now }: { o: Observation; unit: WeightUnit; now: number }) {
  return (
    <div className="row-main">
      <p className="row-title">
        {kindName(o.kind)} {valueText(o, unit)}
      </p>
      <p className="meta">{formatWhenInYears(o.at, now)}</p>
    </div>
  );
}

function ObservationRow({
  o,
  viewer,
  unit,
  now,
  notify,
  during,
}: {
  o: Observation;
  viewer: Doc<"members">;
  unit: WeightUnit;
  now: number;
  notify: Notify;
  during: During;
}) {
  const name = kindName(o.kind);
  const isChild = viewer.role === "child";
  const { editing, edit, stop } = useEditing("Observation", { ...o, title: name }, notify);
  const remove = useMutation(api.health.removeObservation);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The form that closes had the focus: it goes back to what opened it, before
  // the page's message would take it.
  const button = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  useLayoutEffect(() => {
    if (wasEditing.current && !editing && document.activeElement === document.body) button.current?.focus();
    wasEditing.current = editing !== null;
  }, [editing]);

  // Closes the form first: the record leaves the list before the answer comes,
  // and a form open then would say that it was lost.
  function deleteAsSeen(seen: Observation) {
    if (!window.confirm(isChild ? `Ask a Parent to delete this ${name}?` : `Delete this ${name}?`)) return;
    stop();
    setError(null);
    setDeleting(true);
    during(remove({ observationId: seen._id, version: seen.version }))
      .then(({ status }) => notify(status === "proposed" ? `You asked a Parent to delete the ${name}. It stays here until a Parent says yes.` : `${name} deleted.`))
      .catch((err: unknown) => setError(userMessage(err)))
      .finally(() => setDeleting(false));
  }

  if (editing) {
    return (
      <li className="stack">
        <EditForm
          key={editing.loads}
          editing={editing}
          isChild={isChild}
          unit={unit}
          now={now}
          onClose={stop}
          onDelete={() => deleteAsSeen(editing.opened)}
          notify={notify}
          during={during}
        />
      </li>
    );
  }
  return (
    <li>
      <ObservationText o={o} unit={unit} now={now} />
      {KINDS.includes(o.kind as ObservationKind) && (
        <button
          ref={button}
          type="button"
          aria-disabled={deleting}
          aria-label={`Edit ${name}, ${formatWhenInYears(o.at, now)}`}
          className="btn btn-quiet btn-accent"
          onClick={() => {
            if (deleting) return;
            setError(null);
            edit();
          }}
        >
          {deleting ? (isChild ? "Asking…" : "Deleting…") : "Edit"}
        </button>
      )}
      {deleting && <NoConnection saving />}
      {error && <p role="alert" className="form-msg alert-msg w-full">{error}</p>}
    </li>
  );
}

function EditForm({
  editing,
  isChild,
  unit: unitNow,
  now,
  onClose,
  onDelete,
  notify,
  during,
}: {
  editing: Editing<Observation & { title: string }>;
  isChild: boolean;
  unit: WeightUnit;
  now: number;
  onClose: () => void;
  onDelete: () => void;
  notify: Notify;
  during: During;
}) {
  const save = useMutation(api.health.editObservation);
  const { opened } = editing;
  const kind = opened.kind as ObservationKind;
  const name = kindName(kind);
  const changed = editing.now.version !== opened.version;
  const loaded = editing.loads > 0;
  // As it was when the form opened: the value was typed in that unit.
  const [unit] = useState(unitNow);
  const [typed, setTyped] = useState<Typed>(() => toTyped(opened, unit));
  const [when, setWhen] = useState(toLocalInput(opened.at));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // The button that opened the form is gone. Its heading takes the focus, not
  // its first field, which would bring up a phone's keyboard over the form.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!loaded) heading.current?.focus();
  }, [loaded]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      const args = { at: timeOf(when, opened.at), ...fromTyped(kind, typed, unit, opened) };
      // The version the form opened with, so a change made while it is open is
      // refused rather than overwritten.
      const { status } = await during(save({ observationId: opened._id, version: opened.version, ...args }));
      onClose();
      notify(status === "proposed" ? PROPOSED : status === "unchanged" ? "Nothing changed." : `${name} saved.`);
    } catch (err) {
      setError(userMessage(err));
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} autoComplete="off" aria-label={`Edit ${name}`} className="form">
      {loaded && <LoadedCurrent changed={changed} />}
      <h3 ref={heading} tabIndex={-1} className="row-title">{name}</h3>
      <ObservationFields kind={kind} unit={unit} typed={typed} onTyped={setTyped} when={when} onWhen={setWhen} pending={pending} />
      <SaveProblem what="Observation" changed={changed} pending={pending} error={error} onLoad={editing.load}>
        <ObservationText o={editing.now} unit={unitNow} now={now} />
      </SaveProblem>
      {pending && <NoConnection saving />}
      <div className="btn-row">
        <button type="submit" aria-disabled={pending} className="btn btn-primary">
          {pending ? "Saving…" : "Save"}
        </button>
        <button type="button" disabled={pending} onClick={onClose} className="btn btn-secondary">
          Cancel
        </button>
      </div>
      <div>
        <button type="button" disabled={pending} onClick={onDelete} className="btn btn-danger btn-inline">
          {isChild ? "Ask a Parent to delete it" : "Delete"}
        </button>
        {isChild && <p className="meta">A Parent looks at it first. It stays here until a Parent says yes.</p>}
      </div>
    </form>
  );
}
