import { useLocation, useNavigate } from "react-router-dom";
import { ConvexError } from "convex/values";
import type { Doc } from "../../convex/_generated/dataModel";
import type { ObservationKind } from "../../convex/lib/observationRules";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import type { Person } from "../design/healthUi";
import { fieldsOf, type Typed } from "../lib/health";
import { fromLocalInput, toLocalInput } from "../lib/time";
import type { Reader } from "../lib/trends";

const firstName = (name: string) => name.split(" ")[0];

// "Mine", or the first name; the whole name where two share the first.
export function nameOf(person: Person, people: Person[]): string {
  if (person.isMe) return "Mine";
  const shared = people.some((p) => p._id !== person._id && firstName(p.name) === firstName(person.name));
  return shared ? person.name : firstName(person.name);
}

// Whose Health a page shows. The address alone says it, for the way back to the
// same Health, also from another Member's on the same page: an id says nothing
// of it.
export function useWhose(): [string | undefined, (id: string) => void] {
  const carried = useLocation().state as { whose?: string } | null;
  const whose = carried?.whose;
  const navigate = useNavigate();
  return [
    whose,
    (id) => {
      if (id !== whose) void navigate(".", { replace: true, state: { whose: id } });
    },
  ];
}

// A button for each Member whose Health the viewer may open, the shown one on.
export function WhoseHealth({ people, person, disabled = false, onPick }: { people: Person[]; person: Person; disabled?: boolean; onPick: (id: string) => void }) {
  return (
    <div role="group" aria-label="Whose Health" className="chips">
      {people.map((p) => (
        <button
          key={p._id}
          type="button"
          aria-pressed={p === person}
          disabled={disabled}
          onClick={() => onPick(p._id)}
          className={`btn ${p === person ? "btn-primary" : "btn-secondary"}`}
        >
          {nameOf(p, people)}
        </button>
      ))}
    </div>
  );
}

// Who reads this Member's Alerts, for their words.
export function readerOf(viewer: Doc<"members">, person: Person, people: Person[]): Reader {
  if (!person.isMe) return { who: { name: nameOf(person, people) } };
  return { who: viewer.role === "child" ? "childThemselves" : "me" };
}

// Who can see this Member's Health. Its second sentence is one that no rule in
// the app can change (ADR-0012).
export function WhoSees({ viewer, person, people }: { viewer: Doc<"members">; person: Person; people: Person[] }) {
  const name = nameOf(person, people);
  const who = !person.isMe
    ? `${name} and the Parents see ${name}'s Health. No other Child does, unless ${name} shares a part of it, and no Agent.`
    : viewer.role === "parent"
      ? "Only you see your Health, unless you share a part of it. The other Parent does not, nor does a Child or an Agent."
      : "You and your Parents see your Health. No other Child does, unless you share a part of it, and no Agent.";
  return (
    <p className="levels-help">
      <span>
        <strong className="term">{who}</strong> Whoever runs this app for the Family can read everything in it, these records too.
      </span>
    </p>
  );
}

// The value and the time of an Observation. The browser is asked to keep none
// of it: another Member may type on the same device next.
export function ObservationFields({
  kind,
  unit,
  typed,
  onTyped,
  when,
  onWhen,
  pending,
}: {
  kind: ObservationKind;
  unit: WeightUnit;
  typed: Typed;
  onTyped: (typed: Typed) => void;
  when: string;
  onWhen: (when: string) => void;
  pending: boolean;
}) {
  return (
    <>
      <div className="field-row">
        {fieldsOf(kind, unit).map(({ label, whole }, i) => (
          <label key={label} className="field">
            <span>{label}</span>
            <input
              inputMode={whole ? "numeric" : "decimal"}
              autoComplete="off"
              maxLength={8}
              value={typed[i]}
              onChange={(e) => onTyped(i === 0 ? [e.target.value, typed[1]] : [typed[0], e.target.value])}
              readOnly={pending}
              className="input"
            />
          </label>
        ))}
      </div>
      <label className="field">
        <span>When</span>
        <input type="datetime-local" autoComplete="off" value={when} onChange={(e) => onWhen(e.target.value)} readOnly={pending} className="input" />
      </label>
    </>
  );
}

// The time picked. One left as it was keeps its exact time: an hour the clocks
// went back shows twice, and reading it again could take the other one.
export function timeOf(when: string, stored?: number, missing = "Say when it was"): number {
  const at = stored !== undefined && when === toLocalInput(stored) ? stored : fromLocalInput(when);
  if (at === undefined) throw new ConvexError(missing);
  return at;
}
