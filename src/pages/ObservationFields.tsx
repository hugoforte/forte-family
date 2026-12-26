import { ConvexError } from "convex/values";
import type { Doc } from "../../convex/_generated/dataModel";
import type { ObservationKind } from "../../convex/lib/observationRules";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import type { Person } from "../design/healthUi";
import { fieldsOf, type Typed } from "../lib/health";
import { fromLocalInput, toLocalInput } from "../lib/time";

const firstName = (name: string) => name.split(" ")[0];

// "Mine", or the first name; the whole name where two share the first.
export function nameOf(person: Person, people: Person[]): string {
  if (person.isMe) return "Mine";
  const shared = people.some((p) => p._id !== person._id && firstName(p.name) === firstName(person.name));
  return shared ? person.name : firstName(person.name);
}

// Who can see this Member's Health. Its second sentence is one that no rule in
// the app can change (ADR-0012).
export function WhoSees({ viewer, person, people }: { viewer: Doc<"members">; person: Person; people: Person[] }) {
  const name = nameOf(person, people);
  const who = !person.isMe
    ? `${name} and the Parents see ${name}'s Health. No other Child does, and no Agent.`
    : viewer.role === "parent"
      ? "Only you see your Health. The other Parent does not, nor does a Child or an Agent."
      : "You and your Parents see your Health. No other Child does, and no Agent.";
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
export function timeOf(when: string, stored?: number): number {
  const at = stored !== undefined && when === toLocalInput(stored) ? stored : fromLocalInput(when);
  if (at === undefined) throw new ConvexError("Say when it was");
  return at;
}
