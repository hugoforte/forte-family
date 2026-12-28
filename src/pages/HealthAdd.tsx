import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { ObservationKind } from "../../convex/lib/observationRules";
import { NoConnection, type Person } from "../design/healthUi";
import { useLastAnswer } from "../design/lastAnswer";
import { ShowErrorMessage } from "../design/notices";
import { userMessage } from "../lib/errors";
import { fromTyped, kindName, KINDS, type Typed } from "../lib/health";
import { toLocalInput } from "../lib/time";
import type { FromAdd } from "./Health";
import { nameOf, ObservationFields, timeOf, WhoSees } from "./ObservationFields";

export function HealthAdd({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page">
      <div className="page-head">
        <h1>Add an Observation</h1>
      </div>
      <ShowErrorMessage>
        <HealthAddContent viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function HealthAddContent({ viewer }: { viewer: Doc<"members"> }) {
  const people = useLastAnswer(api.health.people, {});
  if (!people) {
    return (
      <>
        <NoConnection />
        <p role="status" className="meta">Loading…</p>
      </>
    );
  }
  if (people.length === 0) return <p role="alert" className="refusal">No Access to Health</p>;
  return <AddForm viewer={viewer} people={people} />;
}

function AddForm({ viewer, people }: { viewer: Doc<"members">; people: Person[] }) {
  const add = useMutation(api.health.addObservation);
  const navigate = useNavigate();
  // Whose the Health page showed. An id, which says nothing of anyone's Health.
  const carried = useLocation().state as { whose?: string } | null;
  const [whose, setWhose] = useState(() => (people.find((p) => p._id === carried?.whose) ?? people[0])._id);
  const [kind, setKind] = useState<ObservationKind>("weight");
  const [typed, setTyped] = useState<Typed>(["", ""]);
  const [when, setWhen] = useState(() => toLocalInput(Date.now()));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // As it was when the form opened: the value is typed in that unit.
  const [unit] = useState(viewer.weightUnit ?? "kg");
  // A Member who left while it was saving stays where they went.
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  const person = people.find((p) => p._id === whose);
  // Never another Member's in their place: the value typed is not theirs.
  if (!person) return <p role="alert" className="refusal">You no longer have Access to this Health</p>;

  const toHealth = (from: FromAdd) => void navigate("/health", { replace: true, state: from });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setError(null);
    let args;
    try {
      args = { memberId: person._id, kind, at: timeOf(when), ...fromTyped(kind, typed, unit) };
    } catch (err) {
      setError(userMessage(err));
      return;
    }
    setPending(true);
    try {
      const { status } = await add(args);
      if (!isShown.current) return;
      const added = person.isMe ? `${kindName(kind)} added.` : `${kindName(kind)} added for ${nameOf(person, people)}.`;
      toHealth({ whose: person._id, message: status === "proposed" ? "Sent to a Parent as a Proposal." : added });
    } catch (err) {
      setError(userMessage(err));
      setPending(false);
    }
  };

  return (
    <form onSubmit={submit} autoComplete="off" aria-label="Add an Observation" className="form gap-4">
      <div className="card gap-4">
        {people.length > 1 && (
          <label className="field">
            <span>Whose</span>
            <select value={person._id} onChange={(e) => setWhose(e.target.value as Id<"members">)} disabled={pending} className="select">
              {people.map((p) => (
                <option key={p._id} value={p._id}>
                  {nameOf(p, people)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>What</span>
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as ObservationKind);
              setTyped(["", ""]);
              setError(null);
            }}
            disabled={pending}
            className="select"
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {kindName(k)}
              </option>
            ))}
          </select>
        </label>
        <ObservationFields kind={kind} unit={unit} typed={typed} onTyped={setTyped} when={when} onWhen={setWhen} pending={pending} />
        {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
        <NoConnection saving={pending} />
        <div className="btn-row">
          <button type="submit" aria-disabled={pending} className="btn btn-primary btn-lg">
            {pending ? "Saving…" : "Add"}
          </button>
          <button type="button" disabled={pending} onClick={() => toHealth({ whose: person._id })} className="btn btn-secondary btn-lg">
            Cancel
          </button>
        </div>
      </div>
      <WhoSees viewer={viewer} person={person} people={people} />
    </form>
  );
}
