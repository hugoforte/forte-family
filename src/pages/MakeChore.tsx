import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { pointsText } from "../design/choresUi";
import { NamesLost, useMembers } from "../design/familyNames";
import { NoConnection } from "../design/healthUi";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { askBeforeShowing, doneText, inWords } from "../lib/tasks";
import { deviceTimeZone, fromLocalInput } from "../lib/time";
import { useOpenChore, type TypedChore } from "./openChore";
import { SubmitButton } from "./openForm";
import type { Task } from "./openTask";
import { TaskFacts } from "./TaskFacts";
import { shownOf } from "./TaskForm";

const MAX_TITLE = 100;
const MAX_POINTS = 1000;

type Props = { now: Task; viewer: Doc<"members">; onDone: (message: string) => void; onCancel: () => void };

// In the place of the buttons of a Task: what the Chore will hold, or why the Task
// cannot become one. `now` is the Task as it is; what is typed lives above the page
// (openChore.tsx). Key it by the loads of that form.
export function MakeChore(props: Props) {
  const { now, onDone, onCancel } = props;
  const { form, close } = useOpenChore();
  const { opened, saving } = form!;
  // Another Parent did it, or this one, and the answer got lost.
  const isMade = now.isChore && !saving;
  useEffect(() => {
    if (!isMade) return;
    close();
    onDone(`“${now.title}” is a Chore now. Look under Chores whether its Points are right.`);
  }, [isMade]);
  if (isMade) return null;
  const whyNot = opened!.chore ? opened!.chore.whyNot : "It is done by now, or no Child has it any more";
  return whyNot === undefined ? <ChoreForm {...props} /> : <WhyNot whyNot={whyNot} onCancel={onCancel} />;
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

function ChoreForm({ now, viewer, onDone, onCancel }: Props) {
  const { form, unsaved, change, settle, load } = useOpenChore();
  const { typed, loads, saving, error } = form!;
  const opened = form!.opened!;
  const { title, points, due } = typed;
  const { members, isLost } = useMembers();
  const make = useMutation(api.tasks.makeChore);
  const clock = useNow();
  const heading = useFocus();
  // Opened a moment ago, or shown again to a Parent who had left it.
  const [kept] = useState(unsaved);
  const type = (what: Partial<TypedChore>) => change({ typed: { ...typed, ...what } });

  const child = opened.assignee?.name ?? "the Child";
  const dueAt = fromLocalInput(due);
  const isPast = dueAt !== undefined && dueAt <= clock;
  const changed = now.version !== opened.version || now.shownTo !== opened.shownTo || now.isDone;
  const length = title.trim().length;
  const stays = [...(opened.notes ? ["notes"] : []), ...(opened.subtasks.length > 0 ? ["subtasks"] : []), ...(opened.project ? ["Project"] : [])];

  const shown = shownOf(opened);
  const waits = !members && !isLost;
  const isStuck = isLost && shown.shownTo !== "everyone";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || waits || isStuck) return;
    if (length > MAX_TITLE) return change({ error: `A Chore's title is at most ${MAX_TITLE} characters` });
    change({ error: null });
    // Without the names everyone sees the Task already.
    const question = members ? askBeforeShowing(members, "the Chore", shown, { ...shown, shownTo: "everyone" }) : null;
    if (question !== null && !window.confirm(question)) return;
    change({ saving: true });
    try {
      await make({ taskId: opened._id, version: opened.version, shownTo: opened.shownTo, title: title.trim(), points: Number(points), dueAt, timeZone: deviceTimeZone() });
      settle(opened, null);
      onDone(`“${title.trim()}” is a Chore now, for ${child}: ${pointsText(Number(points))} once a Parent confirms it.`);
    } catch (err) {
      settle(opened, userMessage(err));
    }
  }

  function cancel() {
    if (!unsaved || window.confirm("Leave this without saving what you wrote?")) onCancel();
  }

  return (
    <form onSubmit={submit} autoComplete="off" aria-label="Make it a Chore" className="card form gap-4">
      <h2 ref={heading} tabIndex={-1}>
        Make it a Chore
      </h2>
      {kept && <p role="status" className="form-msg status-msg lost-msg">You wrote this and did not save it yet.</p>}
      {loads > 0 && <LoadedCurrent changed={changed} />}
      <p className="meta">
        {child} does it, a Parent confirms it, and only then come the Points. This Task is done at once.
        {stays.length > 0 && ` What a Chore does not hold stays with this Task: its ${inWords(stays)}.`}
      </p>
      <div className="flex flex-col gap-2">
        <label className="field">
          <span>Chore</span>
          <input required autoComplete="off" value={title} onChange={(e) => type({ title: e.target.value })} readOnly={saving} aria-describedby={length > MAX_TITLE ? "too-long" : undefined} className="input" />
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
          <input required type="number" inputMode="numeric" min={1} max={MAX_POINTS} step={1} value={points} onChange={(e) => type({ points: e.target.value })} readOnly={saving} className="input" />
        </label>
        <label className="field">
          <span>Due (optional)</span>
          <input type="datetime-local" value={due} onChange={(e) => type({ due: e.target.value })} readOnly={saving} aria-describedby={isPast ? "past" : undefined} className="input" />
        </label>
      </div>
      {isPast && (
        <p id="past" className="meta">
          That time is past, so no Reminder comes for it.
        </p>
      )}
      <p className="meta">Everyone who uses Chores sees it, and so does each Agent that a Parent lets see Chores.</p>
      {isStuck && <NamesLost stops="Others see a Chore, so this Task cannot become one now." />}
      <SaveProblem what="Task" changed={changed} pending={saving} error={error} onLoad={() => load(now)}>
        {now.isDone && <p className="row-title">{doneText(now, clock)}</p>}
        <TaskFacts task={now} viewer={viewer} withTitle />
      </SaveProblem>
      {saving && <NoConnection saving />}
      <div className="btn-row">
        <SubmitButton saving={saving} waits={waits} disabled={isStuck}>
          Make it a Chore
        </SubmitButton>
        <button type="button" disabled={saving} onClick={cancel} className="btn btn-secondary btn-lg">
          Cancel
        </button>
      </div>
    </form>
  );
}
