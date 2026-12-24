import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import {
  EXERCISE_TYPE_NAMES,
  EXERCISE_TYPES,
  MAX_EXERCISES,
  MAX_SETS,
  SET_FIELDS,
  SET_KINDS,
  WORKOUTS_PAGE,
  type ExerciseType,
  type SetKind,
  type WeightUnit,
} from "../../convex/lib/trainingRules";
import { LoadedCurrent, PageMessage, SaveProblem, useEditing, useNotifyWhileShown, type Editing, type Message, type Notify } from "../design/changedSince";
import { input, primary, secondary } from "../design/choresUi";
import { ShowErrorMessage } from "../design/notices";
import { TrainingNav } from "../design/trainingUi";
import { userMessage } from "../lib/errors";
import { deviceTimeZone, formatWhen, fromLocalInput, toLocalInput } from "../lib/time";
import { setsText, toKg, weightInput } from "../lib/training";
import { ProgramCard } from "./ProgramCard";

type Workout = FunctionReturnType<typeof api.workouts.list>["page"][number];
type StoredSet = Workout["exercises"][number]["sets"][number];
// A new Workout started from a Program's next workout.
export type Prefill = Pick<Workout, "memberId" | "title" | "exercises"> & { program: NonNullable<Workout["program"]> };
type Exercise = FunctionReturnType<typeof api.exercises.catalog>["exercises"][number];
type Member = FunctionReturnType<typeof api.members.list>[number];
type Outcome = { status: "applied" } | { status: "proposed" } | { status: "unchanged" };

const PROPOSED = "Sent to a Parent as a Proposal.";
const SET_KIND_NAMES: Record<SetKind, string> = { warmup: "Warm-up", normal: "Set", drop: "Drop set", failure: "To failure" };

// Every Member with Access sees the Family's Workouts. A Member logs and
// changes their own; anyone else's waits as a Proposal for a Child.
export function Training({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="space-y-6 pt-4">
      <h1 className="text-2xl font-semibold">Training</h1>
      <TrainingNav />
      <ShowErrorMessage>
        <TrainingContent viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function TrainingContent({ viewer }: { viewer: Doc<"members"> }) {
  const members = useQuery(api.members.list, {});
  const catalog = useQuery(api.exercises.catalog, {});
  const setUnit = useMutation(api.workouts.setWeightUnit);
  const [whose, setWhose] = useState<string>(viewer._id);
  // Open with what to start from: nothing, or a Program's next workout.
  const [logging, setLogging] = useState<false | { prefill?: Prefill }>(false);
  const [message, setMessage] = useState<Message | null>(null);
  const unit: WeightUnit = viewer.weightUnit ?? "kg";

  if (!members || !catalog) return null;
  const memberId = whose === "" ? undefined : (whose as Id<"members">);

  return (
    <div className="space-y-6">
      <PageMessage message={message} />
      {logging ? (
        <div className="space-y-2 rounded-lg bg-white p-4">
          <h2 className="text-lg font-semibold">Log a Workout</h2>
          <WorkoutForm
            viewer={viewer}
            members={members}
            catalog={catalog.exercises}
            unit={unit}
            prefill={logging.prefill}
            onCancel={() => setLogging(false)}
            onSaved={(text) => {
              setLogging(false);
              setMessage(text);
            }}
          />
        </div>
      ) : (
        <button
          type="button"
          className={`${primary} w-full`}
          onClick={() => {
            setMessage(null);
            setLogging({});
          }}
        >
          Log a Workout
        </button>
      )}

      {!logging && (
        <ProgramCard
          key={memberId ?? viewer._id}
          memberId={memberId ?? viewer._id}
          own={(memberId ?? viewer._id) === viewer._id}
          unit={unit}
          notify={setMessage}
          onLog={(prefill) => {
            setMessage(null);
            setLogging({ prefill });
          }}
        />
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="block min-w-0 flex-1">
          <span className="text-sm font-medium">Whose Workouts</span>
          <select
            value={whose}
            onChange={(e) => setWhose(e.target.value)}
            className={input}
          >
            <option value="">Everyone's</option>
            {members.map((m) => (
              <option key={m._id} value={m._id}>
                {m._id === viewer._id ? "Mine" : m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block w-28">
          <span className="text-sm font-medium">Weights in</span>
          <select
            value={unit}
            onChange={(e) => {
              setMessage(null);
              setUnit({ unit: e.target.value as WeightUnit }).catch((err: unknown) => setMessage(userMessage(err)));
            }}
            className={input}
          >
            <option value="kg">kg</option>
            <option value="lb">lb</option>
          </select>
        </label>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">History</h2>
        <History key={whose} memberId={memberId} viewer={viewer} members={members} catalog={catalog.exercises} unit={unit} notify={setMessage} />
      </div>
    </div>
  );
}

// The Workouts, newest first, a page more each time the Member asks.
function History({
  memberId,
  viewer,
  members,
  catalog,
  unit,
  notify,
}: {
  memberId: Id<"members"> | undefined;
  viewer: Doc<"members">;
  members: Member[];
  catalog: Exercise[];
  unit: WeightUnit;
  notify: Notify;
}) {
  const { results, status, loadMore } = usePaginatedQuery(api.workouts.list, { memberId }, { initialNumItems: WORKOUTS_PAGE });
  const notifyWhileShown = useNotifyWhileShown(notify, status !== "LoadingFirstPage");
  if (status === "LoadingFirstPage") return null;
  if (results.length === 0) return <p className="text-sm text-stone-600">No Workouts yet.</p>;
  return (
    <>
      <ul aria-label="Workouts" className="space-y-3">
        {results.map((w) => (
          <li key={w._id} className="space-y-3 rounded-lg bg-white p-4">
            <WorkoutItem w={w} viewer={viewer} members={members} catalog={catalog} unit={unit} notify={notifyWhileShown} />
          </li>
        ))}
      </ul>
      {status === "CanLoadMore" && (
        <button type="button" className={`${secondary} w-full`} onClick={() => loadMore(WORKOUTS_PAGE)}>
          Show older Workouts
        </button>
      )}
    </>
  );
}

function WorkoutText({ w, unit }: { w: Workout; unit: WeightUnit }) {
  const meta = [w.memberName ?? "A removed Member", formatWhen(w.at), ...(w.durationMin ? [`${w.durationMin} min`] : [])];
  return (
    <>
      <div className="min-w-0">
        <p className="break-words font-medium">{w.title}</p>
        <p className="text-sm text-stone-600">{meta.join(" · ")}</p>
      </div>
      <ul aria-label={`Exercises of ${w.title}`} className="space-y-1 text-sm">
        {w.exercises.map((e, i) => (
          <li key={i} className="break-words">
            <span className="font-medium">{e.name}</span>
            {e.equipment ? ` (${e.equipment})` : ""}: {setsText(e.sets, unit)}
          </li>
        ))}
      </ul>
      {w.notes && <p className="whitespace-pre-wrap break-words text-sm text-stone-600">{w.notes}</p>}
    </>
  );
}

function WorkoutItem({
  w,
  viewer,
  members,
  catalog,
  unit,
  notify,
}: {
  w: Workout;
  viewer: Doc<"members">;
  members: Member[];
  catalog: Exercise[];
  unit: WeightUnit;
  notify: Notify;
}) {
  const remove = useMutation(api.workouts.remove);
  const { editing, edit, stop } = useEditing("Workout", w, notify);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (editing) {
    return (
      <WorkoutForm
        key={editing.loads}
        viewer={viewer}
        members={members}
        catalog={catalog}
        unit={unit}
        editing={editing}
        onCancel={stop}
        onSaved={(text) => {
          stop();
          notify(text);
        }}
      />
    );
  }
  return (
    <>
      <WorkoutText w={w} unit={unit} />
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-3">
        <button type="button" disabled={busy} className={`${secondary} flex-1`} onClick={edit}>
          Edit
        </button>
        <button
          type="button"
          disabled={busy}
          className={`${secondary} flex-1`}
          onClick={() => {
            if (!window.confirm(`Delete the Workout ${w.title}?`)) return;
            setBusy(true);
            setError(null);
            remove({ memberId: w.memberId, workoutId: w._id, version: w.version })
              .then((result) => notify(result.status === "proposed" ? PROPOSED : `${w.title} was deleted.`))
              .catch((err: unknown) => setError(userMessage(err)))
              .finally(() => setBusy(false));
          }}
        >
          Delete
        </button>
      </div>
    </>
  );
}

// A Set as the form holds it: what the Member typed, in their unit, and the
// Set as it was saved, so what the form does not show (such as an Agent's
// RPE) and a weight left as it was keep their exact values.
type SetDraft = { kind: SetKind; reps: string; weight: string; durationS: string; distanceM: string; done: boolean; stored?: StoredSet };
// storedFor: the Exercise the Sets were saved for. Their saved values count
// only while it is still the one picked, so a name typed and changed back
// keeps them.
type ExerciseDraft = { key: number; exerciseId: string; name: string; equipment: string; notes: string; sets: SetDraft[]; storedFor?: string };

const emptySet = (): SetDraft => ({ kind: "normal", reps: "", weight: "", durationS: "", distanceM: "", done: true });

let nextKey = 1;

function toDraft(e: Workout["exercises"][number], unit: WeightUnit): ExerciseDraft {
  return {
    key: nextKey++,
    exerciseId: e.exerciseId,
    storedFor: e.exerciseId,
    name: e.name,
    equipment: e.equipment ?? "",
    notes: e.notes ?? "",
    sets: e.sets.map((s) => ({
      kind: s.kind,
      reps: s.reps === undefined ? "" : String(s.reps),
      weight: weightInput(s.weightKg, unit),
      durationS: s.durationS === undefined ? "" : String(s.durationS),
      distanceM: s.distanceM === undefined ? "" : String(s.distanceM),
      done: s.done,
      stored: s,
    })),
  };
}

// A number the Member typed, a comma read as a decimal point, or undefined
// when the field is empty.
function typedNumber(raw: string, what: string): number | undefined {
  const text = raw.trim().replace(",", ".");
  if (text === "") return undefined;
  const n = Number(text);
  if (!Number.isFinite(n)) throw new ConvexError(`${what} is not a number`);
  return n;
}

function fromDraft(e: ExerciseDraft, type: ExerciseType, unit: WeightUnit) {
  const fields = SET_FIELDS[type];
  return {
    exerciseId: e.exerciseId,
    ...(e.equipment.trim() ? { equipment: e.equipment.trim() } : {}),
    ...(e.notes.trim() ? { notes: e.notes.trim() } : {}),
    sets: e.sets.map((s) => {
      const reps = fields.includes("reps") ? typedNumber(s.reps, "Reps") : undefined;
      const weight = fields.includes("weightKg") ? typedNumber(s.weight, "Weight") : undefined;
      const durationS = fields.includes("durationS") ? typedNumber(s.durationS, "Time") : undefined;
      const distanceM = fields.includes("distanceM") ? typedNumber(s.distanceM, "Distance") : undefined;
      const stored = e.storedFor === e.exerciseId ? s.stored : undefined;
      // What the form does not show stays as it was saved.
      const hidden = stored
        ? {
            ...(stored.rpe === undefined ? {} : { rpe: stored.rpe }),
            ...(fields.includes("reps") || stored.reps === undefined ? {} : { reps: stored.reps }),
            ...(fields.includes("weightKg") || stored.weightKg === undefined ? {} : { weightKg: stored.weightKg }),
            ...(fields.includes("durationS") || stored.durationS === undefined ? {} : { durationS: stored.durationS }),
            ...(fields.includes("distanceM") || stored.distanceM === undefined ? {} : { distanceM: stored.distanceM }),
          }
        : {};
      const weightKg = weight === undefined ? undefined : stored?.weightKg !== undefined && s.weight === weightInput(stored.weightKg, unit) ? stored.weightKg : toKg(weight, unit);
      return {
        kind: s.kind,
        done: s.done,
        ...hidden,
        ...(reps === undefined ? {} : { reps }),
        ...(weightKg === undefined ? {} : { weightKg }),
        ...(durationS === undefined ? {} : { durationS }),
        ...(distanceM === undefined ? {} : { distanceM }),
      };
    }),
  };
}

function WorkoutForm({
  viewer,
  members,
  catalog,
  unit: unitNow,
  editing,
  prefill,
  onSaved,
  onCancel,
}: {
  viewer: Doc<"members">;
  members: Member[];
  catalog: Exercise[];
  unit: WeightUnit;
  editing?: Editing<Workout>;
  prefill?: Prefill;
  onSaved: (message: string) => void;
  onCancel: () => void;
}) {
  const add = useMutation(api.workouts.add);
  const edit = useMutation(api.workouts.edit);
  const initial = editing?.opened;
  const changed = editing !== undefined && editing.now.version !== editing.opened.version;
  // As it was when the form opened: the weights were typed in that unit.
  const [unit] = useState(unitNow);
  const start = initial ?? prefill;
  const [memberId, setMemberId] = useState<string>(start?.memberId ?? viewer._id);
  const [title, setTitle] = useState(start?.title ?? "");
  const [when, setWhen] = useState(toLocalInput(initial?.at ?? Date.now()));
  const [duration, setDuration] = useState(initial?.durationMin === undefined ? "" : String(initial.durationMin));
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [exercises, setExercises] = useState<ExerciseDraft[]>(() => start?.exercises.map((e) => toDraft(e, unit)) ?? []);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const byId = new Map(catalog.map((e) => [e.id, e]));
  const byName = new Map<string, Exercise>();
  // The Family's own come first in the catalog, so they win a shared name.
  for (const e of catalog) if (!byName.has(e.name.toLowerCase())) byName.set(e.name.toLowerCase(), e);

  const change = (key: number, update: (e: ExerciseDraft) => ExerciseDraft) => setExercises((list) => list.map((e) => (e.key === key ? update(e) : e)));

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (pending) return;
    setError(null);
    let args;
    try {
      // Left as it was, When keeps its exact time: an hour the clocks went
      // back shows twice, and reading it again could take the other one.
      const at = initial && when === toLocalInput(initial.at) ? initial.at : fromLocalInput(when);
      if (at === undefined) throw new ConvexError("Say when the Workout was");
      // A name typed before its Exercise was added to the list is picked now.
      const picked = exercises.map((e) => (byId.has(e.exerciseId) ? e : { ...e, exerciseId: byName.get(e.name.trim().toLowerCase())?.id ?? "" }));
      const unknown = picked.find((e) => !byId.has(e.exerciseId));
      if (unknown) throw new ConvexError(`Pick ${unknown.name.trim() || "each Exercise"} from the list, or add it as the Family's own`);
      const durationMin = typedNumber(duration, "Length");
      args = {
        memberId: memberId as Id<"members">,
        at,
        title,
        ...(durationMin === undefined ? {} : { durationMin }),
        ...(notes.trim() ? { notes } : {}),
        exercises: picked.map((e) => fromDraft(e, byId.get(e.exerciseId)!.type, unit)),
        timeZone: deviceTimeZone(),
        // A Program's workout stays one when it is changed.
        ...(start?.program ? { program: start.program } : {}),
      };
    } catch (err) {
      setError(userMessage(err));
      return;
    }
    setPending(true);
    try {
      // The version the form opened with, so a change made while it is open is
      // refused rather than overwritten.
      const result: Outcome = initial ? await edit({ ...args, workoutId: initial._id, version: initial.version }) : await add(args);
      onSaved(result.status === "proposed" ? PROPOSED : result.status === "unchanged" ? "Nothing changed." : `${title.trim()} was saved.`);
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label={initial ? `Change ${initial.title}` : "Log a Workout"} className="space-y-4">
      {editing && editing.loads > 0 && <LoadedCurrent changed={changed} />}
      <datalist id="exercise-names">
        {catalog.map((e) => (
          <option key={e.id} value={e.name} />
        ))}
      </datalist>
      {!initial && members.length > 1 && (
        <label className="block">
          <span className="text-sm font-medium">Whose</span>
          <select value={memberId} onChange={(e) => setMemberId(e.target.value)} disabled={pending} className={input}>
            {members.map((m) => (
              <option key={m._id} value={m._id}>
                {m._id === viewer._id ? "Mine" : m.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block">
        <span className="text-sm font-medium">Workout</span>
        <input required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} readOnly={pending} placeholder="Leg day" className={input} />
      </label>
      <div className="flex gap-3">
        <label className="block min-w-0 flex-1">
          <span className="text-sm font-medium">When</span>
          <input required type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} readOnly={pending} className={input} />
        </label>
        <label className="block w-28">
          <span className="text-sm font-medium">Minutes</span>
          <input type="number" inputMode="numeric" min={1} max={1440} step={1} value={duration} onChange={(e) => setDuration(e.target.value)} readOnly={pending} className={input} />
        </label>
      </div>

      {exercises.map((e, i) => {
        const exercise = byId.get(e.exerciseId);
        const fields = exercise ? SET_FIELDS[exercise.type] : [];
        return (
          <fieldset key={e.key} className="space-y-3 rounded-lg border border-stone-200 p-3">
            <legend className="px-1 text-sm font-medium">Exercise {i + 1}</legend>
            <label className="block">
              <span className="text-sm font-medium">Exercise</span>
              <input
                list="exercise-names"
                value={e.name}
                onChange={(ev) => {
                  const name = ev.target.value;
                  const found = byName.get(name.trim().toLowerCase());
                  change(e.key, (d) => {
                    if ((found?.id ?? "") === d.exerciseId) return { ...d, name };
                    // Equipment the Member typed stays; the last Exercise's own gives way to this one's.
                    const typed = d.equipment !== "" && d.equipment !== (byId.get(d.exerciseId)?.equipment ?? "");
                    return {
                      ...d,
                      name,
                      exerciseId: found?.id ?? "",
                      equipment: typed ? d.equipment : (found?.equipment ?? ""),
                    };
                  });
                }}
                readOnly={pending}
                placeholder="Barbell Squat"
                className={input}
              />
            </label>
            {exercise && <p className="text-xs text-stone-600">{EXERCISE_TYPE_NAMES[exercise.type]}</p>}
            <label className="block">
              <span className="text-sm font-medium">Equipment</span>
              <input maxLength={50} value={e.equipment} onChange={(ev) => change(e.key, (d) => ({ ...d, equipment: ev.target.value }))} readOnly={pending} className={input} />
            </label>
            {exercise && (
              <ol aria-label={`Sets of ${exercise.name}`} className="space-y-2">
                {e.sets.map((s, j) => (
                  <li key={j} className="flex flex-wrap items-end gap-2">
                    <label className="block w-28">
                      <span className="text-xs font-medium">Set {j + 1}</span>
                      <select
                        value={s.kind}
                        onChange={(ev) => change(e.key, (d) => ({ ...d, sets: d.sets.map((x, k) => (k === j ? { ...x, kind: ev.target.value as SetKind } : x)) }))}
                        disabled={pending}
                        className={input}
                      >
                        {SET_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {SET_KIND_NAMES[k]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {(
                      [
                        ["reps", "Reps", "reps", "numeric"],
                        ["weightKg", unit, "weight", "decimal"],
                        ["distanceM", "Meters", "distanceM", "decimal"],
                        ["durationS", "Seconds", "durationS", "numeric"],
                      ] as const
                    )
                      .filter(([field]) => fields.includes(field))
                      .map(([, label, key, mode]) => (
                        <label key={key} className="block w-20">
                          <span className="text-xs font-medium">{label}</span>
                          <input
                            inputMode={mode}
                            maxLength={8}
                            value={s[key]}
                            onChange={(ev) => change(e.key, (d) => ({ ...d, sets: d.sets.map((x, k) => (k === j ? { ...x, [key]: ev.target.value } : x)) }))}
                            readOnly={pending}
                            className={input}
                          />
                        </label>
                      ))}
                    <button
                      type="button"
                      disabled={pending}
                      aria-label={`Remove Set ${j + 1}`}
                      className="min-h-11 px-2 text-sm text-stone-600"
                      onClick={() => change(e.key, (d) => ({ ...d, sets: d.sets.filter((_, k) => k !== j) }))}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ol>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                disabled={pending || !exercise || e.sets.length >= MAX_SETS}
                className={`${secondary} flex-1`}
                onClick={() => change(e.key, (d) => ({ ...d, sets: [...d.sets, d.sets.length > 0 ? { ...d.sets[d.sets.length - 1] } : emptySet()] }))}
              >
                Add a Set
              </button>
              <button type="button" disabled={pending} className={`${secondary} flex-1`} onClick={() => setExercises((list) => list.filter((x) => x.key !== e.key))}>
                Remove Exercise
              </button>
            </div>
          </fieldset>
        );
      })}
      <button
        type="button"
        disabled={pending || exercises.length >= MAX_EXERCISES}
        className={`${secondary} w-full`}
        onClick={() => setExercises((list) => [...list, { key: nextKey++, exerciseId: "", name: "", equipment: "", notes: "", sets: [emptySet()] }])}
      >
        Add an Exercise
      </button>
      <AddExercise />

      <label className="block">
        <span className="text-sm font-medium">Notes (optional)</span>
        <textarea maxLength={1000} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} readOnly={pending} className={input} />
      </label>
      <SaveProblem what="Workout" changed={changed} pending={pending} error={error} onLoad={editing?.load}>
        {editing && <WorkoutText w={editing.now} unit={unitNow} />}
      </SaveProblem>
      <div className="flex gap-3">
        <button type="submit" aria-disabled={pending} className={`${primary} min-h-12 flex-1`}>
          {pending ? "Saving…" : initial ? "Save" : "Log"}
        </button>
        <button type="button" disabled={pending} onClick={onCancel} className={`${secondary} min-h-12 flex-1`}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// An Exercise the catalog lacks, added for the whole Family.
function AddExercise() {
  const add = useMutation(api.exercises.add);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<ExerciseType>("weightReps");
  const [equipment, setEquipment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!open) {
    return (
      <div className="space-y-1">
        {done && <p role="status" className="text-sm text-brand-700">{done}</p>}
        <button type="button" className="min-h-11 text-sm font-medium text-brand-700" onClick={() => setOpen(true)}>
          Not in the list? Add an Exercise
        </button>
      </div>
    );
  }
  async function save() {
    setError(null);
    setPending(true);
    try {
      const result = await add({ name, type, ...(equipment.trim() ? { equipment } : {}) });
      setDone(result.status === "proposed" ? PROPOSED : `${name.trim()} was added; pick it from the list.`);
      setName("");
      setEquipment("");
      setOpen(false);
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setPending(false);
    }
  }
  // Not a form of its own: it sits inside the Workout's form, so Enter here
  // adds the Exercise instead of logging the Workout.
  const onEnter = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    if (!pending && name.trim() !== "") void save();
  };
  return (
    <div role="group" aria-label="Add an Exercise" onKeyDown={onEnter} className="space-y-3 rounded-lg bg-stone-50 p-3">
      <label className="block">
        <span className="text-sm font-medium">Exercise</span>
        <input maxLength={100} value={name} onChange={(e) => setName(e.target.value)} readOnly={pending} className={input} />
      </label>
      <label className="block">
        <span className="text-sm font-medium">Records</span>
        <select value={type} onChange={(e) => setType(e.target.value as ExerciseType)} disabled={pending} className={input}>
          {EXERCISE_TYPES.map((t) => (
            <option key={t} value={t}>
              {EXERCISE_TYPE_NAMES[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="text-sm font-medium">Equipment (optional)</span>
        <input maxLength={50} value={equipment} onChange={(e) => setEquipment(e.target.value)} readOnly={pending} className={input} />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-3">
        <button type="button" disabled={pending || name.trim() === ""} className={`${primary} flex-1`} onClick={() => void save()}>
          Add
        </button>
        <button type="button" disabled={pending} className={`${secondary} flex-1`} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
