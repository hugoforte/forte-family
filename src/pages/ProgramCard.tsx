import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { exerciseByKey, PROGRAMS, programTitle, STRONGLIFTS } from "../../convex/lib/programRules";
import type { WeightUnit } from "../../convex/lib/trainingRules";
import { input, primary, secondary } from "../design/choresUi";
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
  notify: (message: string) => void;
  onLog: (prefill: Prefill) => void;
}) {
  const enrollment = useQuery(api.programs.get, { memberId });
  if (enrollment === undefined) return null;
  return (
    <section aria-label="Program" className="space-y-3 rounded-lg bg-white p-4">
      {enrollment === null ? (
        <StartProgram memberId={memberId} own={own} unit={unit} notify={notify} />
      ) : (
        <NextWorkout memberId={memberId} enrollment={enrollment} notify={notify} onLog={onLog} />
      )}
    </section>
  );
}

function StartProgram({ memberId, own, unit, notify }: { memberId: Id<"members">; own: boolean; unit: WeightUnit; notify: (message: string) => void }) {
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
        <h2 className="text-lg font-semibold">Program</h2>
        <p className="text-sm text-stone-600">{own ? "You follow no Program." : "No Program yet."} {program.name} plans each workout's weights from the last.</p>
        <button type="button" className={`${secondary} w-full`} onClick={() => setOpen(true)}>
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
    <div role="group" aria-label={`Start ${program.name}`} className="space-y-3">
      <h2 className="text-lg font-semibold">Start {program.name}</h2>
      <p className="text-sm text-stone-600">Each Exercise starts at the empty bar unless you give a weight. Weights stay in the unit you start in.</p>
      <label className="block w-28">
        <span className="text-sm font-medium">Weights in</span>
        <select value={chosenUnit} onChange={(e) => setChosenUnit(e.target.value as WeightUnit)} disabled={pending} className={input}>
          <option value="kg">kg</option>
          <option value="lb">lb</option>
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        {program.exercises.map((l) => (
          <label key={l.key} className="block">
            <span className="text-sm font-medium">{l.name}</span>
            <input
              inputMode="decimal"
              maxLength={6}
              value={weights[l.key] ?? ""}
              placeholder={String(program.units[chosenUnit].barbell.start[l.key] ?? program.units[chosenUnit].barbell.bar)}
              onChange={(e) => setWeights((w) => ({ ...w, [l.key]: e.target.value }))}
              readOnly={pending}
              className={input}
            />
          </label>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-3">
        <button type="button" disabled={pending} className={`${primary} flex-1`} onClick={() => void save()}>
          Start
        </button>
        <button type="button" disabled={pending} className={`${secondary} flex-1`} onClick={() => setOpen(false)}>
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
  notify: (message: string) => void;
  onLog: (prefill: Prefill) => void;
}) {
  const [changing, setChanging] = useState(false);
  const { next, unit, name } = enrollment;
  const last = enrollment.recent[0];
  return (
    <>
      <h2 className="text-lg font-semibold">{name}</h2>
      <p className="font-medium">Next: {next.title}</p>
      <ul aria-label={`Exercises of ${next.title}`} className="space-y-2 text-sm">
        {next.exercises.map((l) => (
          <li key={l.key} className="break-words">
            <span className="font-medium">{l.name}</span>: {reps(l.reps, l.sets)} at {l.weight} {unit}
            {l.plates ? ` (${l.plates})` : ""}
            {l.failures > 0 ? `, missed ${l.failures} time${l.failures === 1 ? "" : "s"} in a row` : ""}
            {l.warmUps.length > 0 && <span className="block text-stone-600">Warm-up: {l.warmUps.map((w) => `${w.weight} × ${w.reps}`).join(", ")}</span>}
          </li>
        ))}
      </ul>
      {last && (
        <p className="text-sm text-stone-600">
          Last: {programTitle(PROGRAMS[enrollment.programId], last.workoutKey)},{" "}
          {last.exercises
            .filter((l) => l.outcome !== "absent")
            .map((l) => `${exerciseByKey(PROGRAMS[enrollment.programId], l.key).name} ${l.outcome === "success" ? "done" : "missed"}`)
            .join(", ")}
        </p>
      )}
      <p className="text-xs text-stone-600">Rest {Math.round(enrollment.restSeconds / 60)} minutes between work Sets.</p>
      {changing ? (
        <ChangeProgram memberId={memberId} enrollment={enrollment} notify={notify} onDone={() => setChanging(false)} />
      ) : (
        <div className="flex gap-3">
          <button type="button" className={`${primary} flex-1`} onClick={() => onLog(prefillFor(memberId, enrollment))}>
            Log {next.title}
          </button>
          <button type="button" className={`${secondary} flex-1`} onClick={() => setChanging(true)}>
            Change
          </button>
        </div>
      )}
    </>
  );
}

function ChangeProgram({ memberId, enrollment, notify, onDone }: { memberId: Id<"members">; enrollment: Enrollment; notify: (message: string) => void; onDone: () => void }) {
  const change = useMutation(api.programs.change);
  const stop = useMutation(api.programs.stop);
  const program = PROGRAMS[enrollment.programId];
  // As it was when the form opened, so a change made since is not overwritten.
  const [version] = useState(enrollment.version);
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [warmUps, setWarmUps] = useState(enrollment.warmUps);
  const [shownNext] = useState(enrollment.next.workoutKey);
  const [nextKey, setNextKey] = useState(shownNext);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function run(action: () => Promise<{ status: "applied" } | { status: "proposed" }>, done: string) {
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
        ...(warmUps !== enrollment.warmUps ? { warmUps } : {}),
        ...(nextKey !== shownNext ? { nextKey } : {}),
      });
    }, `${program.name} was changed.`);
  const keys = Object.keys(program.workouts);
  return (
    <div role="group" aria-label={`Change ${program.name}`} className="space-y-3 rounded-lg bg-stone-50 p-3">
      <p className="text-sm text-stone-600">Give a new working weight only for what should change, in {enrollment.unit}.</p>
      <div className="grid grid-cols-2 gap-3">
        {program.exercises.map((l) => (
          <label key={l.key} className="block">
            <span className="text-sm font-medium">{l.name}</span>
            <input inputMode="decimal" maxLength={6} value={weights[l.key] ?? ""} onChange={(e) => setWeights((w) => ({ ...w, [l.key]: e.target.value }))} readOnly={pending} className={input} />
          </label>
        ))}
      </div>
      <label className="block">
        <span className="text-sm font-medium">Next workout</span>
        <select value={nextKey} onChange={(e) => setNextKey(e.target.value)} disabled={pending} className={input}>
          {keys.map((k) => (
            <option key={k} value={k}>
              {programTitle(program, k)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={warmUps} onChange={(e) => setWarmUps(e.target.checked)} disabled={pending} />
        Plan warm-up Sets
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-3">
        <button type="button" disabled={pending} className={`${primary} flex-1`} onClick={() => void save()}>
          Save
        </button>
        <button type="button" disabled={pending} className={`${secondary} flex-1`} onClick={onDone}>
          Cancel
        </button>
      </div>
      <button
        type="button"
        disabled={pending}
        className="min-h-11 text-sm font-medium text-red-700"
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
