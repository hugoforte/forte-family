import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { dueIn } from "../../convex/lib/taskRules";
import { LoadedCurrent, SaveProblem, type Editing } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { newKey } from "../lib/newKey";
import { askBeforeShowing, doneText, inWords } from "../lib/tasks";
import { deviceTimeZone, fromLocalInput, toDateInput, toLocalInput } from "../lib/time";
import { SubmitButton } from "./openForm";
import type { Task } from "./openTask";
import { TaskFacts } from "./TaskFacts";
import { shownOf } from "./TaskForm";

const MAX_TITLE = 100;
const MAX_POINTS = 1000;

type Props = { editing: Editing<Task>; viewer: Doc<"members">; onDone: (message: string) => void; onCancel: () => void };

// In the place of the buttons of a Task: what the Chore will hold, or why the Task
// cannot become one. Key it by editing.loads.
export function MakeChore(props: Props) {
  const { opened, now } = props.editing;
  const { onDone } = props;
  // Another Parent did it, or this one, and the answer got lost.
  const [pending, setPending] = useState(false);
  const isMade = now.isChore && !pending;
  useEffect(() => {
    if (isMade) onDone(`“${now.title}” is a Chore now. Look under Chores whether its Points are right.`);
  }, [isMade]);
  if (isMade) return null;
  const whyNot = opened.chore ? opened.chore.whyNot : "It is done by now, or no Child has it any more";
  return whyNot === undefined ? <ChoreForm {...props} pending={pending} setPending={setPending} /> : <WhyNot whyNot={whyNot} onCancel={props.onCancel} />;
}

function WhyNot({ whyNot, onCancel }: { whyNot: string; onCancel: () => void }) {
  const heading = useFocus();
  return (
    <section aria-labelledby="no-chore" className="card warn">
      <h2 id="no-chore" ref={heading} tabIndex={-1} className="row-title">
        This Task cannot become a Chore
      </h2>
      <p className="meta">{whyNot}.</p>
      <button type="button" onClick={onCancel} className="btn btn-secondary btn-block">
        OK
      </button>
    </section>
  );
}

function useFocus() {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return heading;
}

// The moment that a Chore is due, for the field: it always has a time.
const EVENING = "T18:00";
function dueOfTask(task: Task): string {
  const due = dueIn(task, deviceTimeZone());
  if (!due) return "";
  return due.at === undefined ? `${toDateInput(due.day)}${EVENING}` : toLocalInput(due.at);
}

function ChoreForm({ editing, viewer, onDone, onCancel, pending, setPending }: Props & { pending: boolean; setPending: (pending: boolean) => void }) {
  const { opened, now } = editing;
  const members = useQuery(api.members.list, {});
  const make = useMutation(api.tasks.makeChore);
  const clock = useNow();
  const heading = useFocus();
  const [title, setTitle] = useState(opened.title);
  const [points, setPoints] = useState("");
  const [due, setDue] = useState(() => dueOfTask(opened));
  const [error, setError] = useState<string | null>(null);
  // Of the last press, until something is typed: one that is sent again makes no
  // second Chore.
  const key = useRef("");
  const type = (set: (value: string) => void) => (e: { target: { value: string } }) => {
    key.current = "";
    set(e.target.value);
  };

  const child = opened.assignee?.name ?? "the Child";
  const changed = now.version !== opened.version || now.shownTo !== opened.shownTo || now.isDone;
  const length = title.trim().length;
  const stays = [...(opened.notes ? ["notes"] : []), ...(opened.subtasks.length > 0 ? ["subtasks"] : []), ...(opened.project ? ["Project"] : [])];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending || !members) return;
    setError(null);
    if (length > MAX_TITLE) return setError(`A Chore's title is at most ${MAX_TITLE} characters`);
    const shown = shownOf(opened);
    const question = askBeforeShowing(members, "the Chore", shown, { ...shown, shownTo: "everyone" });
    if (question !== null && !window.confirm(question)) return;
    key.current ||= newKey();
    setPending(true);
    try {
      await make({ taskId: opened._id, version: opened.version, shownTo: opened.shownTo, key: key.current, title: title.trim(), points: Number(points), dueAt: fromLocalInput(due), timeZone: deviceTimeZone() });
      onDone(`“${title.trim()}” is a Chore now, for ${child}: ${points} ${Number(points) === 1 ? "Point" : "Points"} once a Parent confirms it.`);
    } catch (err) {
      setError(userMessage(err));
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} autoComplete="off" aria-label="Make it a Chore" className="card form gap-4">
      <h2 ref={heading} tabIndex={-1}>
        Make it a Chore
      </h2>
      {editing.loads > 0 && <LoadedCurrent changed={changed} />}
      <p className="meta">
        {child} does it, a Parent confirms it, and only then come the Points. This Task is done at once.
        {stays.length > 0 && ` What a Chore does not hold stays with this Task: its ${inWords(stays)}.`}
      </p>
      <div className="flex flex-col gap-2">
        <label className="field">
          <span>Chore</span>
          <input required autoComplete="off" value={title} onChange={type(setTitle)} readOnly={pending} aria-describedby={length > MAX_TITLE ? "too-long" : undefined} className="input" />
        </label>
        {/* It counts, and never cuts off what the Task says. */}
        {length > MAX_TITLE && (
          <p id="too-long" className="meta">
            {length} of {MAX_TITLE} characters: make it shorter. The Task keeps its own title.
          </p>
        )}
      </div>
      <div className="field-row">
        <label className="field narrow w-24">
          <span>Points</span>
          <input required type="number" inputMode="numeric" min={1} max={MAX_POINTS} step={1} value={points} onChange={type(setPoints)} readOnly={pending} className="input" />
        </label>
        <label className="field">
          <span>Due (optional)</span>
          <input type="datetime-local" value={due} onChange={type(setDue)} readOnly={pending} className="input" />
        </label>
      </div>
      <p className="meta">Everyone who uses Chores sees it, and so does each Agent that a Parent lets see Chores.</p>
      <SaveProblem what="Task" changed={changed} pending={pending} error={error} onLoad={editing.load}>
        {now.isDone && <p className="row-title">{doneText(now, clock)}</p>}
        <TaskFacts task={now} viewer={viewer} withTitle />
      </SaveProblem>
      {pending && <NoConnection saving />}
      <div className="btn-row">
        <SubmitButton saving={pending} waits={!members}>
          Make it a Chore
        </SubmitButton>
        <button type="button" disabled={pending} onClick={onCancel} className="btn btn-secondary btn-lg">
          Cancel
        </button>
      </div>
    </form>
  );
}
