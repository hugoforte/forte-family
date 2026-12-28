import { useState, type ChangeEvent } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { IMPORT_BATCH } from "../../convex/lib/trainingRules";
import { Empty } from "../design/Empty";
import { NamesLost, UnnamedOption, useMembers } from "../design/familyNames";
import { ShowErrorMessage } from "../design/notices";
import { TrainingNav } from "../design/trainingUi";
import { userMessage } from "../lib/errors";
import { formatWhen } from "../lib/time";

// The file scripts/import/export-planner-training.mjs writes.
const FORMAT = "forte-family/training-history";
const VERSION = 1;

type Carried = { id: string; plannedOn: string; warmUps: boolean; lastKey?: string; nextKey?: string; weights: { exercise: string; equipment: string; weightLb: number; failures: number }[] };
type Person = { userId: number; workouts: { at: number }[]; tonalSessions: number; program?: Carried };

// The people in an export file, or the reason it is not one.
export function readExport(text: string): Person[] {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("That file is not JSON. Choose the file the export command wrote.");
  }
  const o = file as { format?: unknown; version?: unknown; people?: unknown };
  if (o?.format !== FORMAT) throw new Error("That file is not a training history export. Choose the file the export command wrote.");
  if (o.version !== VERSION) throw new Error(`That export is version ${String(o.version)}; this page reads version ${VERSION}. Export it again with this ForteFamily's command.`);
  if (!Array.isArray(o.people)) throw new Error("That export lists no people.");
  o.people.forEach((p, i) => {
    if (!isPerson(p)) throw new Error(`Person ${i + 1} in that export is not as the export command writes one. Export it again with this ForteFamily's command.`);
  });
  return o.people as Person[];
}

// What the page reads of a person; the backend checks the rest as it brings each in.
function isPerson(raw: unknown): raw is Person {
  const p = raw as Partial<Record<keyof Person, unknown>> | null;
  if (typeof p !== "object" || p === null || !Number.isInteger(p.userId) || typeof p.tonalSessions !== "number") return false;
  if (!Array.isArray(p.workouts) || !p.workouts.every((w) => typeof w === "object" && w !== null && Number.isFinite((w as { at?: unknown }).at))) return false;
  if (p.program === undefined) return true;
  const program = p.program as Partial<Record<keyof Carried, unknown>> | null;
  return (
    typeof program === "object" &&
    program !== null &&
    typeof program.plannedOn === "string" &&
    Array.isArray(program.weights) &&
    program.weights.every((w) => typeof w === "object" && w !== null && typeof w.exercise === "string" && typeof w.equipment === "string" && typeof w.weightLb === "number")
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Brings a Member's history in from the old planner, from the file its
// export command wrote (docs/guides/training-import.md). Not linked from the
// app: the guide gives its address for the one time it is needed.
export function TrainingImport({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page">
      <div className="page-head">
        <h1>Training</h1>
      </div>
      <TrainingNav />
      <ShowErrorMessage>
        <ImportContent viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function ImportContent({ viewer }: { viewer: Doc<"members"> }) {
  const names = useMembers();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A Member brings in their own history; a Parent anyone's.
  const { members: targets, isLost } = viewer.role === "parent" ? names : { members: [viewer], isLost: false };

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setPeople(null);
    setError(null);
    if (!file) return;
    file
      .text()
      .then((text) => setPeople(readExport(text)))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  return (
    <>
      <div className="card gap-2">
        <h2>Bring in your history</h2>
        <p className="meta">
          Choose the file the old planner&apos;s export command wrote. Each Workout comes in once, however often you bring the file in. Tonal sessions come from the Tonal Connection instead.
        </p>
        <label className="field strong">
          <span>Export file</span>
          <input type="file" accept="application/json,.json" className="input" onChange={choose} />
        </label>
        {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      </div>
      {people?.length === 0 && <Empty icon="training">That export lists no one.</Empty>}
      {people?.map((p) => <PersonImport key={p.userId} person={p} targets={targets} isLost={isLost} />)}
    </>
  );
}

function PersonImport({ person, targets, isLost }: { person: Person; targets: { _id: Id<"members">; name: string }[] | undefined; isLost: boolean }) {
  const importWorkouts = useMutation(api.imports.workouts);
  const importProgram = useMutation(api.imports.program);
  // Chosen each time: a person brought in as the wrong Member takes deleting by hand.
  // Once whoever was chosen left the Family it is asked again, never somebody else instead.
  const [picked, setPicked] = useState("");
  const only = picked === "" && targets?.length === 1 ? targets[0]._id : "";
  const memberId = !targets || targets.some(({ _id }) => _id === picked) ? picked : only;
  const times = person.workouts.map((w) => w.at);
  const barbell = person.program?.weights.filter((w) => w.equipment === "barbell") ?? [];
  const elsewhere = person.program?.weights.filter((w) => w.equipment !== "barbell") ?? [];
  // Only barbell weights carry over, so with none there is nothing to carry on from.
  const [carryOn, setCarryOn] = useState(barbell.length > 0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [refused, setRefused] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const bringIn = async () => {
    setBusy(true);
    setError(null);
    setRefused([]);
    let added = 0;
    let untagged = 0;
    const notIn: string[] = [];
    try {
      for (let i = 0; i < person.workouts.length; i += IMPORT_BATCH) {
        setProgress(`Bringing in ${Math.min(i + IMPORT_BATCH, person.workouts.length)} of ${person.workouts.length}…`);
        const result = await importWorkouts({ memberId: memberId as Id<"members">, workouts: person.workouts.slice(i, i + IMPORT_BATCH) });
        added += result.added;
        untagged += result.untagged;
        notIn.push(...result.refused);
      }
      let carried = "";
      if (carryOn && person.program) {
        const { plannedOn: _, ...program } = person.program;
        const { leftOut } = await importProgram({ memberId: memberId as Id<"members">, program });
        carried = ` StrongLifts carries on from its weights.${leftOut.length ? ` Left out, since StrongLifts here keeps barbell weights only: ${leftOut.join("; ")}.` : ""}`;
      }
      const kept = untagged ? ` ${plural(untagged, "StrongLifts session")} came in untagged, since the Member follows a Program here already.` : "";
      setProgress(`${plural(added, "Workout")} brought in${added < person.workouts.length - notIn.length ? "; the rest were in already" : ""}.${kept}${carried}`);
    } catch (err: unknown) {
      setProgress(added ? `${plural(added, "Workout")} brought in before it stopped.` : null);
      setError(userMessage(err));
    } finally {
      setRefused(notIn);
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h2>Person {person.userId} in the old planner</h2>
      <ul className="bullets">
        <li>
          {plural(person.workouts.length, "Workout")}
          {times.length > 0 && `, ${formatWhen(Math.min(...times))} to ${formatWhen(Math.max(...times))}`}
        </li>
        <li>{plural(person.tonalSessions, "Tonal session")}, left for the Tonal Connection</li>
        {person.program && (
          <li>
            StrongLifts 5×5 on the {person.program.plannedOn}
            {barbell.length > 0 && `: ${barbell.map((w) => `${w.exercise} ${w.weightLb} lb`).join(", ")} on the barbell`}
          </li>
        )}
        {elsewhere.length > 0 && (
          <li>
            Not carried over, since StrongLifts here keeps barbell weights only; note them before you delete the file:{" "}
            {elsewhere.map((w) => `${w.exercise} ${w.weightLb} lb on the ${w.equipment}`).join(", ")}
          </li>
        )}
      </ul>
      <label className="field strong">
        <span>Bring in as</span>
        <select className="select" value={memberId} onChange={(e) => setPicked(e.target.value)} disabled={busy}>
          {(targets?.length !== 1 || memberId === "") && <option value="">Choose a Member</option>}
          {targets?.map((m) => (
            <option key={m._id} value={m._id}>
              {m.name}
            </option>
          ))}
          {!targets && memberId !== "" && <UnnamedOption id={memberId} isLost={isLost} />}
        </select>
      </label>
      {isLost && !busy && <NamesLost stops="Nothing is brought in without them." />}
      {person.program && (
        <label className="check">
          <input type="checkbox" checked={carryOn} onChange={(e) => setCarryOn(e.target.checked)} disabled={busy} />
          Carry on StrongLifts from these weights
        </label>
      )}
      <button type="button" className="btn btn-primary btn-block" disabled={busy || !targets || memberId === "" || person.workouts.length + (carryOn ? 1 : 0) === 0} onClick={() => void bringIn()}>
        Bring in
      </button>
      {progress && <p role="status" className="form-msg status-msg">{progress}</p>}
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      {refused.length > 0 && (
        <div className="alert-text">
          <p>{plural(refused.length, "Workout")} not brought in:</p>
          <ul className="bullets">
            {refused.slice(0, 10).map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
          {refused.length > 10 && <p>and {refused.length - 10} more.</p>}
        </div>
      )}
    </div>
  );
}
