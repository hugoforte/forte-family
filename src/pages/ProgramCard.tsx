import { useState } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { exerciseByKey, PROGRAMS, programTitle, STRONGLIFTS } from "../../convex/lib/programRules";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import { LoadedCurrent, SaveProblem, useEditing, useNotifyWhileShown, type Editing, type Notify } from "../design/changedSince";
import { useLastAnswer } from "../design/lastAnswer";
import { userMessage } from "../lib/errors";
import { toKg } from "../lib/training";
import type { Prefill } from "./Training";

type Enrollment = NonNullable<FunctionReturnType<typeof api.programs.get>>;

const PROPOSED = "Sent to a Parent as a Proposal.";

// A Member's Program: start one, see the next workout with its weights,
// warm-ups and plates, log it, and change or stop the Program. A Child
// changing someone else's waits as a Proposal, as with Workouts.
export function ProgramCard({
  memberId,
  own,
  unit,
  notify,
  onLog,
}: {
  memberId: Id<"members">;
  own: boolean;
  unit: WeightUnit;
  notify: Notify;
  onLog: (prefill: Prefill) => void;
}) {
  const enrollment = useLastAnswer(api.programs.get, { memberId });
  // The card goes when the Member logs a Workout or picks another Member's.
  const notifyWhileShown = useNotifyWhileShown(notify);
  if (enrollment === undefined) return null;
  return (
    <section aria-label="Program" className="card">
      {enrollment === null ? (
        <StartProgram memberId={memberId} own={own} unit={unit} notify={notify} />
      ) : (
        <NextWorkout memberId={memberId} enrollment={enrollment} notify={notifyWhileShown} onLog={onLog} />
      )}
    </section>
  );
}

function StartProgram({ memberId, own, unit, notify }: { memberId: Id<"members">; own: boolean; unit: WeightUnit; notify: Notify }) {
  const start = useMutation(api.programs.start);
  const [open, setOpen] = useState(false);
  const [chosenUnit, setChosenUnit] = useState<WeightUnit>(unit);
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const program = STRONGLIFTS;

  if (!open) {
    return (
      <>
        <h2>Program</h2>
        <p className="meta">{own ? "You follow no Program." : "No Program yet."} {program.name} plans each workout's weights from the last.</p>
        <button type="button" className="btn btn-secondary btn-block" onClick={() => setOpen(true)}>
          Start {program.name}
        </button>
      </>
    );
  }
  async function save() {
    setError(null);
    setPending(true);
    try {
      const given = Object.entries(weights)
        .filter(([, text]) => text.trim() !== "")
        .map(([exercise, text]) => {
          const weight = Number(text.trim().replace(",", "."));
          if (!Number.isFinite(weight)) throw new ConvexError(`The weight for ${exerciseByKey(program, exercise).name} is not a number`);
          return { exercise, weight };
        });
      const result = await start({ memberId, programId: program.id, unit: chosenUnit, weights: given });
      notify(result.status === "proposed" ? PROPOSED : `${program.name} started.`);
      setOpen(false);
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <div role="group" aria-label={`Start ${program.name}`} className="form">
      <h2>Start {program.name}</h2>
      <p className="meta">Each Exercise starts at the weight shown unless you give one. Weights stay in the unit you start in.</p>
      <label className="field w-28">
        <span>Weights in</span>
        <select value={chosenUnit} onChange={(e) => setChosenUnit(e.target.value as WeightUnit)} disabled={pending} className="select">
          <option value="kg">kg</option>
          <option value="lb">lb</option>
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        {program.exercises.map((l) => (
          <label key={l.key} className="field">
            <span>{l.name}</span>
            <input
              inputMode="decimal"
              maxLength={6}
              value={weights[l.key] ?? ""}
              placeholder={String(program.units[chosenUnit].barbell.start[l.key] ?? program.units[chosenUnit].barbell.bar)}
              onChange={(e) => setWeights((w) => ({ ...w, [l.key]: e.target.value }))}
              readOnly={pending}
              className="input"
            />
          </label>
        ))}
      </div>
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      <div className="btn-row">
        <button type="button" disabled={pending} className="btn btn-primary" onClick={() => void save()}>
          Start
        </button>
        <button type="button" disabled={pending} className="btn btn-secondary" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

const reps = (n: number, sets: number) => (sets === 1 ? `1 × ${n}` : `${sets} × ${n}`);

// The next workout as a Workout to log: warm-ups then work Sets, in kg.
export function prefillFor(memberId: Id<"members">, enrollment: Enrollment): Prefill {
  const { next, unit, programId } = enrollment;
  return {
    memberId,
    title: next.title,
    program: { id: programId, workoutKey: next.workoutKey },
    exercises: next.exercises.map((l) => ({
      exerciseId: l.exerciseId,
      name: l.name,
      equipment: enrollment.equipment,
      sets: [
        ...l.warmUps.map((w) => ({ kind: "warmup" as const, reps: w.reps, weightKg: toKg(w.weight, unit), done: true })),
        ...Array.from({ length: l.sets }, () => ({ kind: "normal" as const, reps: l.reps, weightKg: toKg(l.weight, unit), done: true })),
      ],
    })),
  };
}

function NextWorkout({
  memberId,
  enrollment,
  notify,
  onLog,
}: {
  memberId: Id<"members">;
  enrollment: Enrollment;
  notify: Notify;
  onLog: (prefill: Prefill) => void;
}) {
  const { next, unit, name } = enrollment;
  const { editing, edit, stop } = useEditing("Program", { ...enrollment, title: name }, notify, "was closed");
  const last = enrollment.recent[0];
  return (
    <>
      <h2>{name}</h2>
      <p className="row-title">Next: {next.title}</p>
      <ul aria-label={`Exercises of ${next.title}`} className="exercise-lines gap-2">
        {next.exercises.map((l) => (
          <li key={l.key}>
            <span className="exercise-name">{l.name}</span>: {reps(l.reps, l.sets)} at {l.weight} {unit}
            {l.plates ? ` (${l.plates})` : ""}
            {l.failures > 0 ? `, missed ${l.failures} time${l.failures === 1 ? "" : "s"} in a row` : ""}
            {l.warmUps.length > 0 && <span className="meta subline">Warm-up: {l.warmUps.map((w) => `${w.weight} × ${w.reps}`).join(", ")}</span>}
          </li>
        ))}
      </ul>
      {last && (
        <p className="meta">
          Last: {programTitle(PROGRAMS[enrollment.programId], last.workoutKey)},{" "}
          {last.exercises
            .filter((l) => l.outcome !== "absent")
            .map((l) => `${exerciseByKey(PROGRAMS[enrollment.programId], l.key).name} ${l.outcome === "success" ? "done" : "missed"}`)
            .join(", ")}
        </p>
      )}
      <p className="meta fine">Rest {Math.round(enrollment.restSeconds / 60)} minutes between work Sets.</p>
      {editing ? (
        <ChangeProgram key={editing.loads} memberId={memberId} editing={editing} notify={notify} onDone={stop} />
      ) : (
        <div className="btn-row">
          <button type="button" className="btn btn-primary" onClick={() => onLog(prefillFor(memberId, enrollment))}>
            Log {next.title}
          </button>
          <button type="button" className="btn btn-secondary" onClick={edit}>
            Change
          </button>
        </div>
      )}
    </>
  );
}

// What the change form changes, as it stands.
function ProgramText({ enrollment: e }: { enrollment: Enrollment }) {
  return (
    <div className="min-w-0">
      <p className="row-title">Next: {e.next.title}</p>
      <p className="meta">{[...e.weights.map((l) => `${l.name} ${l.weight} ${e.unit}`), e.warmUps ? "with warm-up Sets" : "no warm-up Sets"].join(" · ")}</p>
    </div>
  );
}

function ChangeProgram({ memberId, editing, notify, onDone }: { memberId: Id<"members">; editing: Editing<Enrollment>; notify: Notify; onDone: () => void }) {
  const change = useMutation(api.programs.change);
  const stop = useMutation(api.programs.stop);
  // As it was when the form opened, so a change made since is not overwritten.
  const { opened, now } = editing;
  const { version } = opened;
  const changed = now.version !== version;
  const program = PROGRAMS[opened.programId];
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [warmUps, setWarmUps] = useState(opened.warmUps);
  const [nextKey, setNextKey] = useState(opened.next.workoutKey);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function run(action: () => Promise<{ status: "applied" } | { status: "proposed" }>, done: string) {
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      const result = await action();
      notify(result.status === "proposed" ? PROPOSED : done);
      onDone();
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setPending(false);
    }
  }
  const save = () =>
    run(async () => {
      const given = Object.entries(weights)
        .filter(([, text]) => text.trim() !== "")
        .map(([exercise, text]) => {
          const weight = Number(text.trim().replace(",", "."));
          if (!Number.isFinite(weight)) throw new ConvexError(`The weight for ${exerciseByKey(program, exercise).name} is not a number`);
          return { exercise, weight };
        });
      return await change({
        memberId,
        version,
        ...(given.length > 0 ? { weights: given } : {}),
        ...(warmUps !== opened.warmUps ? { warmUps } : {}),
        ...(nextKey !== opened.next.workoutKey ? { nextKey } : {}),
      });
    }, `${program.name} was changed.`);
  const keys = Object.keys(program.workouts);
  return (
    <div role="group" aria-label={`Change ${program.name}`} className="card secondary">
      {editing.loads > 0 && <LoadedCurrent changed={changed} />}
      <p className="meta">Give a new working weight only for what should change, in {opened.unit}.</p>
      <div className="grid grid-cols-2 gap-3">
        {program.exercises.map((l) => (
          <label key={l.key} className="field">
            <span>{l.name}</span>
            <input inputMode="decimal" maxLength={6} value={weights[l.key] ?? ""} onChange={(e) => setWeights((w) => ({ ...w, [l.key]: e.target.value }))} readOnly={pending} className="input" />
          </label>
        ))}
      </div>
      <label className="field">
        <span>Next workout</span>
        <select value={nextKey} onChange={(e) => setNextKey(e.target.value)} disabled={pending} className="select">
          {keys.map((k) => (
            <option key={k} value={k}>
              {programTitle(program, k)}
            </option>
          ))}
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={warmUps} onChange={(e) => setWarmUps(e.target.checked)} disabled={pending} />
        Plan warm-up Sets
      </label>
      <SaveProblem what="Program" changed={changed} pending={pending} error={error} onLoad={editing.load}>
        <ProgramText enrollment={now} />
      </SaveProblem>
      <div className="btn-row">
        <button type="button" aria-disabled={pending} className="btn btn-primary" onClick={() => void save()}>
          Save
        </button>
        <button type="button" disabled={pending} className="btn btn-secondary" onClick={onDone}>
          Cancel
        </button>
      </div>
      <button
        type="button"
        disabled={pending}
        className="btn btn-danger btn-inline"
        onClick={() => {
          if (!window.confirm(`Stop ${program.name}? The Workouts stay.`)) return;
          void run(() => stop({ memberId, version }), `${program.name} was stopped.`);
        }}
      >
        Stop {program.name}
      </button>
    </div>
  );
}
