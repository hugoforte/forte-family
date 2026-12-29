import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMutation, usePaginatedQuery } from "convex/react";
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
import { Empty } from "../design/Empty";
import { NamesLost, UnnamedOption, useMembers } from "../design/familyNames";
import { useLastAnswer } from "../design/lastAnswer";
import { orAgain, PagePart, ShowErrorMessage } from "../design/notices";
import { useOutcome, withOutcome } from "../design/outcome";
import { TrainingNav } from "../design/trainingUi";
import { userMessage } from "../lib/errors";
import { typedNumber } from "../lib/numbers";
import { deviceTimeZone, formatWhen, fromLocalInput, toLocalInput } from "../lib/time";
import { setsText, toKg, weightInput } from "../lib/training";
import { ProgramCard } from "./ProgramCard";

type Workout = FunctionReturnType<typeof api.workouts.list>["page"][number];
type StoredSet = Workout["exercises"][number]["sets"][number];
// A new Workout started from a Program's next workout.
export type Prefill = Pick<Workout, "memberId" | "title" | "exercises"> & { program: NonNullable<Workout["program"]> };
type Exercise = FunctionReturnType<typeof api.exercises.catalog>["exercises"][number];
type Names = ReturnType<typeof useMembers>;
type Outcome = { status: "applied" } | { status: "proposed" } | { status: "unchanged" };

const PROPOSED = "Sent to a Parent as a Proposal.";
const SET_KIND_NAMES: Record<SetKind, string> = { warmup: "Warm-up", normal: "Set", drop: "Drop set", failure: "To failure" };

// Every Member with Access sees the Family's Workouts. A Member logs and
// changes their own; anyone else's waits as a Proposal for a Child.
export function Training({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1>Training</h1>
      </div>
      <TrainingNav />
      <ShowErrorMessage>
        <TrainingContent viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function TrainingContent({ viewer }: { viewer: Doc<"members"> }) {
  const { members, isLost } = useMembers();
  const catalog = useLastAnswer(api.exercises.catalog, {});
  const setUnit = useMutation(api.workouts.setWeightUnit);
  const [whose, setWhose] = useState<string>(viewer._id);
  // Open with what to start from: nothing, or a Program's next workout, which
  // Home hands over with its link (state.log).
  const carried = useLocation().state as { log?: Prefill } | null;
  const [logging, setLogging] = useState<false | { prefill?: Prefill }>(carried?.log ? { prefill: carried.log } : false);
  // One at a time: at its row, or at the top when it is of no row that is shown.
  const { outcome, isBusy, say, clear, run } = useOutcome();
  const atTop: Notify = (message) => say({ list: "the page", at: 0 }, message);
  const listed = `Workouts ${whose}`;
  const top = outcome && outcome.list !== listed ? outcome : null;
  const unit: WeightUnit = viewer.weightUnit ?? "kg";

  // Taken over once: the browser keeps it for a reload or a step back, which
  // would open the form again on a Workout already logged.
  const navigate = useNavigate();
  useEffect(() => {
    if (carried) void navigate(".", { replace: true, state: null });
  }, [carried, navigate]);

  if (!catalog) return null;
  const memberId = whose === "" ? undefined : (whose as Id<"members">);

  return (
    <>
      <PageMessage key={top?.nth} message={top?.message ?? null} role={top?.role} takesFocus />
      <div className="columns">
        <div className="col">
          {logging ? (
            <div className="card gap-4">
              <h2>Log a Workout</h2>
              <WorkoutForm
                viewer={viewer}
                names={{ members, isLost }}
                catalog={catalog.exercises}
                unit={unit}
                prefill={logging.prefill}
                onCancel={() => setLogging(false)}
                onSaved={(text) => {
                  setLogging(false);
                  atTop(text);
                }}
              />
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => {
                clear();
                setLogging({});
              }}
            >
              Log a Workout
            </button>
          )}

          {!logging && (
            <PagePart key={memberId ?? viewer._id} what="The Program" failed={orAgain} closesPage>
              <ProgramCard
                memberId={memberId ?? viewer._id}
                own={(memberId ?? viewer._id) === viewer._id}
                unit={unit}
                notify={atTop}
                onLog={(prefill) => {
                  clear();
                  setLogging({ prefill });
                }}
              />
            </PagePart>
          )}
        </div>

        <div className="col">
          <div className="field-row items-end">
            <label className="field">
              <span>Whose Workouts</span>
              <select
                value={whose}
                onChange={(e) => {
                  clear();
                  setWhose(e.target.value);
                }}
                className="select"
              >
                <option value="">Everyone's</option>
                <MemberOptions viewer={viewer} chosen={whose} members={members} isLost={isLost} />
              </select>
            </label>
            <label className="field narrow w-28">
              <span>Weights in</span>
              <select
                value={unit}
                onChange={(e) => {
                  clear();
                  setUnit({ unit: e.target.value as WeightUnit }).catch((err: unknown) => atTop({ lost: userMessage(err) }));
                }}
                className="select"
              >
                <option value="kg">kg</option>
                <option value="lb">lb</option>
              </select>
            </label>
          </div>

          {isLost && !logging && <NamesLost />}

          <div className="section gap-3">
            <h2>History</h2>
            <PagePart key={whose} what="The History" failed={orAgain} closesPage>
              <History listed={listed} memberId={memberId} viewer={viewer} catalog={catalog.exercises} unit={unit} outcome={outcome} isBusy={isBusy} say={say} run={run} />
            </PagePart>
          </div>
        </div>
      </div>
    </>
  );
}

// Whose it is, in a list to choose from: one's own is there always, and so is whoever is
// chosen, with a name or without.
function MemberOptions({ viewer, chosen, members, isLost }: { viewer: Doc<"members">; chosen: string } & Names) {
  const others = members?.filter(({ _id }) => _id !== viewer._id) ?? [];
  const isNamed = chosen === "" || chosen === viewer._id || others.some(({ _id }) => _id === chosen);
  return (
    <>
      <option value={viewer._id}>Mine</option>
      {others.map((m) => (
        <option key={m._id} value={m._id}>
          {m.name}
        </option>
      ))}
      {!isNamed && <UnnamedOption id={chosen} isLost={isLost} isGone={members !== undefined} />}
    </>
  );
}

// The Workouts, newest first, a page more each time the Member asks, with what came of the
// last press at its row. `listed` says whose these are.
function History({
  listed,
  memberId,
  viewer,
  catalog,
  unit,
  outcome,
  isBusy,
  say,
  run,
}: {
  listed: string;
  memberId: Id<"members"> | undefined;
  viewer: Doc<"members">;
  catalog: Exercise[];
  unit: WeightUnit;
} & Pick<ReturnType<typeof useOutcome>, "outcome" | "isBusy" | "say" | "run">) {
  const { results, status, loadMore } = usePaginatedQuery(api.workouts.list, { memberId }, { initialNumItems: WORKOUTS_PAGE });
  const sayWhileShown = useNotifyWhileShown((message, at: number) => say({ list: listed, at }, message), status !== "LoadingFirstPage");
  if (status === "LoadingFirstPage") return null;
  const rows = results.map((w, at) => (
    <li key={w._id} className="card">
      <WorkoutItem w={w} viewer={viewer} catalog={catalog} unit={unit} isBusy={isBusy} run={(press) => void run({ list: listed, at }, press)} notify={(message) => sayWhileShown(message, at)} />
    </li>
  ));
  return (
    <>
      {rows.length === 0 && <Empty icon="training">No Workouts yet.</Empty>}
      <ul aria-label="Workouts" className="cards">
        {withOutcome(listed, rows, outcome)}
      </ul>
      {status === "CanLoadMore" && (
        <button type="button" className="btn btn-secondary btn-block" onClick={() => loadMore(WORKOUTS_PAGE)}>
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
        <p className="row-title">{w.title}</p>
        <p className="meta">{meta.join(" · ")}</p>
      </div>
      <ul aria-label={`Exercises of ${w.title}`} className="exercise-lines">
        {w.exercises.map((e, i) => (
          <li key={i}>
            <span className="exercise-name">{e.name}</span>
            {e.equipment ? ` (${e.equipment})` : ""}: {setsText(e.sets, unit)}
          </li>
        ))}
      </ul>
      {w.notes && <p className="meta whitespace-pre-wrap">{w.notes}</p>}
    </>
  );
}

function WorkoutItem({
  w,
  viewer,
  catalog,
  unit,
  isBusy,
  run,
  notify,
}: {
  w: Workout;
  viewer: Doc<"members">;
  catalog: Exercise[];
  unit: WeightUnit;
  isBusy: boolean;
  run: (press: () => Promise<Message>) => void;
  notify: Notify;
}) {
  const remove = useMutation(api.workouts.remove);
  const { editing, edit, stop } = useEditing("Workout", w, notify);

  if (editing) {
    return (
      <WorkoutForm
        key={editing.loads}
        viewer={viewer}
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
      <div className="btn-row">
        <button type="button" aria-disabled={isBusy} className="btn btn-secondary" onClick={() => !isBusy && edit()}>
          Edit
        </button>
        <button
          type="button"
          aria-disabled={isBusy}
          className="btn btn-secondary"
          onClick={() => {
            if (isBusy || !window.confirm(`Delete the Workout ${w.title}?`)) return;
            run(async () => {
              const { status } = await remove({ memberId: w.memberId, workoutId: w._id, version: w.version });
              return status === "proposed" ? PROPOSED : `${w.title} was deleted.`;
            });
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

// `names` for a new one, which can be somebody else's; one that is there stays whose it is.
function WorkoutForm({
  viewer,
  names,
  catalog,
  unit: unitNow,
  editing,
  prefill,
  onSaved,
  onCancel,
}: {
  viewer: Doc<"members">;
  names?: Names;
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
  const loaded = editing !== undefined && editing.loads > 0;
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
    <form onSubmit={submit} aria-label={initial ? `Change ${initial.title}` : "Log a Workout"} className={`form gap-4 ${editing && (changed || !loaded) ? "pt-4" : ""}`}>
      {loaded && <LoadedCurrent changed={changed} />}
      <datalist id="exercise-names">
        {catalog.map((e) => (
          <option key={e.id} value={e.name} />
        ))}
      </datalist>
      {/* Not for one who is alone in the Family, unless it is not their own. */}
      {names && (names.members?.length !== 1 || memberId !== viewer._id) && (
        <label className="field">
          <span>Whose</span>
          <select value={memberId} onChange={(e) => setMemberId(e.target.value)} disabled={pending} className="select">
            <MemberOptions viewer={viewer} chosen={memberId} {...names} />
          </select>
        </label>
      )}
      {names?.isLost && <NamesLost />}
      <label className="field">
        <span>Workout</span>
        <input required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} readOnly={pending} placeholder="Leg day" className="input" />
      </label>
      <div className="field-row">
        <label className="field">
          <span>When</span>
          <input required type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} readOnly={pending} className="input" />
        </label>
        <label className="field narrow w-20">
          <span>Minutes</span>
          <input type="number" inputMode="numeric" min={1} max={1440} step={1} value={duration} onChange={(e) => setDuration(e.target.value)} readOnly={pending} className="input" />
        </label>
      </div>

      {exercises.map((e, i) => {
        const exercise = byId.get(e.exerciseId);
        const fields = exercise ? SET_FIELDS[exercise.type] : [];
        return (
          <fieldset key={e.key} className="card secondary">
            <legend className="legend">Exercise {i + 1}</legend>
            <label className="field">
              <span>Exercise</span>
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
                className="input"
              />
            </label>
            {exercise && <p className="meta fine">{EXERCISE_TYPE_NAMES[exercise.type]}</p>}
            <label className="field">
              <span>Equipment</span>
              <input maxLength={50} value={e.equipment} onChange={(ev) => change(e.key, (d) => ({ ...d, equipment: ev.target.value }))} readOnly={pending} className="input" />
            </label>
            {exercise && (
              <ol aria-label={`Sets of ${exercise.name}`} className="set-list">
                {e.sets.map((s, j) => (
                  <li key={j} className="set-row">
                    <label className="field">
                      <span className="set-label">Set {j + 1}</span>
                      <select
                        value={s.kind}
                        onChange={(ev) => change(e.key, (d) => ({ ...d, sets: d.sets.map((x, k) => (k === j ? { ...x, kind: ev.target.value as SetKind } : x)) }))}
                        disabled={pending}
                        className="select"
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
                        <label key={key} className="field">
                          <span className="set-label">{label}</span>
                          <input
                            inputMode={mode}
                            maxLength={8}
                            value={s[key]}
                            onChange={(ev) => change(e.key, (d) => ({ ...d, sets: d.sets.map((x, k) => (k === j ? { ...x, [key]: ev.target.value } : x)) }))}
                            readOnly={pending}
                            className="input"
                          />
                        </label>
                      ))}
                    <button
                      type="button"
                      disabled={pending}
                      aria-label={`Remove Set ${j + 1}`}
                      className="btn btn-quiet btn-neutral btn-remove"
                      onClick={() => change(e.key, (d) => ({ ...d, sets: d.sets.filter((_, k) => k !== j) }))}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ol>
            )}
            <div className="btn-row">
              <button
                type="button"
                disabled={pending || !exercise || e.sets.length >= MAX_SETS}
                className="btn btn-secondary"
                onClick={() => change(e.key, (d) => ({ ...d, sets: [...d.sets, d.sets.length > 0 ? { ...d.sets[d.sets.length - 1] } : emptySet()] }))}
              >
                Add a Set
              </button>
              <button type="button" disabled={pending} className="btn btn-secondary" onClick={() => setExercises((list) => list.filter((x) => x.key !== e.key))}>
                Remove Exercise
              </button>
            </div>
          </fieldset>
        );
      })}
      <button
        type="button"
        disabled={pending || exercises.length >= MAX_EXERCISES}
        className="btn btn-secondary btn-block"
        onClick={() => setExercises((list) => [...list, { key: nextKey++, exerciseId: "", name: "", equipment: "", notes: "", sets: [emptySet()] }])}
      >
        Add an Exercise
      </button>
      <AddExercise />

      <label className="field">
        <span>Notes (optional)</span>
        <textarea maxLength={1000} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} readOnly={pending} className="textarea" />
      </label>
      <SaveProblem what="Workout" changed={changed} pending={pending} error={error} onLoad={editing?.load}>
        {editing && <WorkoutText w={editing.now} unit={unitNow} />}
      </SaveProblem>
      <div className="btn-row">
        <button type="submit" aria-disabled={pending} className="btn btn-primary btn-lg">
          {pending ? "Saving…" : initial ? "Save" : "Log"}
        </button>
        <button type="button" disabled={pending} onClick={onCancel} className="btn btn-secondary btn-lg">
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
      <div className="form gap-1">
        {done && <p role="status" className="form-msg status-msg">{done}</p>}
        <button type="button" className="btn btn-quiet btn-accent btn-inline" onClick={() => setOpen(true)}>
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
    <div role="group" aria-label="Add an Exercise" onKeyDown={onEnter} className="card secondary">
      <label className="field">
        <span>Exercise</span>
        <input maxLength={100} value={name} onChange={(e) => setName(e.target.value)} readOnly={pending} className="input" />
      </label>
      <label className="field">
        <span>Records</span>
        <select value={type} onChange={(e) => setType(e.target.value as ExerciseType)} disabled={pending} className="select">
          {EXERCISE_TYPES.map((t) => (
            <option key={t} value={t}>
              {EXERCISE_TYPE_NAMES[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Equipment (optional)</span>
        <input maxLength={50} value={equipment} onChange={(e) => setEquipment(e.target.value)} readOnly={pending} className="input" />
      </label>
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      <div className="btn-row">
        <button type="button" disabled={pending || name.trim() === ""} className="btn btn-primary" onClick={() => void save()}>
          Add
        </button>
        <button type="button" disabled={pending} className="btn btn-secondary" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
