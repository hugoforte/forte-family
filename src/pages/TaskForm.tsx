import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { MAX_TASK_NOTES, type TaskShownTo } from "../../convex/lib/taskRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { userMessage } from "../lib/errors";
import { dueOf, seenChoices } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import { useOpenTask, type Task, type TypedSubtask, type TypedTask } from "./openTask";
import { TaskFacts } from "./TaskFacts";

// From here on the form says how long the notes are.
const NEARLY = MAX_TASK_NOTES - 200;

let lines = 0;
const newLine = (): TypedSubtask => ({ key: `new ${++lines}`, title: "" });

// The form of a Task on its page. What is typed lives above the page
// (openTask.tsx). `live` is the Task as it is now, and an Error once it is
// deleted or this Member may no longer open it, which are not told apart.
export function TaskForm({ viewer, live, onDone }: { viewer: Doc<"members">; live: Task | Error | undefined; onDone: (message: string) => void }) {
  const { form: open, unsaved, change, makeNew, load, close } = useOpenTask();
  const form = open!;
  const { opened, typed, saving, error } = form;
  const members = useQuery(api.members.list, {});
  const add = useMutation(api.tasks.add);
  const edit = useMutation(api.tasks.change);
  const zone = deviceTimeZone();
  const hint = useId();
  const isChild = viewer.role === "child";

  const current = live && !(live instanceof Error) ? live : opened;
  const changed = current !== null && opened !== null && current.version !== opened.version;
  const gone = opened !== null && live instanceof ConvexError && !saving;

  // Opened a moment ago, or shown again to a Member who had left it.
  const [kept] = useState(unsaved);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, []);

  const type = (what: Partial<TypedTask>) => change({ typed: { ...typed, ...what } });
  const put = (key: string, title: string) => type({ subtasks: typed.subtasks.map((s) => (s.key === key ? { ...s, title } : s)) });

  // Where the focus goes once the lines have changed.
  const nextLine = useRef<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (nextLine.current === null) return;
    const line = [...(list.current?.querySelectorAll<HTMLInputElement>("input") ?? [])].find((input) => input.dataset.line === nextLine.current);
    (line ?? addButton.current)?.focus();
    nextLine.current = null;
  }, [typed.subtasks]);
  function addLine(after = typed.subtasks.length) {
    const line = newLine();
    nextLine.current = line.key;
    type({ subtasks: [...typed.subtasks.slice(0, after), line, ...typed.subtasks.slice(after)] });
  }
  function removeLine(at: number) {
    const rest = typed.subtasks.filter((_, i) => i !== at);
    nextLine.current = (rest[at] ?? rest[at - 1])?.key ?? "none";
    type({ subtasks: rest });
  }
  // Enter goes to a line of its own, as in a list, and does not save.
  function onEnter(e: KeyboardEvent, at: number) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (!saving && typed.subtasks[at].title.trim() !== "") addLine(at + 1);
  }

  const wasFor = opened?.assignee?._id ?? "";
  const isForOther = typed.assigneeId !== "" && typed.assigneeId !== viewer._id;
  const asks = isChild && (opened?.change === "propose" || (isForOther && typed.assigneeId !== wasFor));
  const mayChoose = opened === null || opened.mayChooseWhoSees;
  const ofChild = opened?.ownerRole === "child" && opened.owner?._id !== viewer._id;
  const choices = seenChoices(ofChild ? "child" : viewer.role, ofChild ? opened.owner?.name : undefined);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    change({ saving: true, error: null });
    try {
      const fields = {
        title: typed.title.trim(),
        ...(typed.assigneeId && { assigneeId: typed.assigneeId }),
        ...dueOf(typed, zone, opened ?? undefined),
        ...(typed.notes.trim() && { notes: typed.notes.trim() }),
        subtasks: typed.subtasks.filter(({ title }) => title.trim() !== "").map(({ id, title }) => ({ ...(id && opened && { id }), title: title.trim() })),
      };
      // The version the form opened with, so a change made while it is open is
      // refused rather than overwritten.
      const { status } = opened
        ? await edit({ taskId: opened._id, version: opened.version, ...fields, ...(mayChoose && { shownTo: typed.shownTo }) })
        : await add({ ...fields, shownTo: typed.shownTo });
      close();
      onDone(status === "proposed" ? "Sent to a Parent as a Proposal." : opened ? "Saved." : "Added as a new Task.");
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A Task could not be saved");
      change({ saving: false, error: userMessage(err) });
    }
  }

  function cancel() {
    if (unsaved && !window.confirm("Leave this without saving what you wrote?")) return;
    close();
  }

  const title = opened ? "Change a Task" : "Add a Task";
  const length = typed.notes.trim().length;
  // Someone who left the Family since, or whose name is not here yet.
  const others = [...(members ?? []), ...(opened?.assignee && !members?.some((m) => m._id === wasFor) ? [opened.assignee] : [])].filter((m) => m._id !== viewer._id);
  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
      </div>
      <form onSubmit={submit} autoComplete="off" aria-label={title} className="card form gap-4">
        {form.loads > 0 && <LoadedCurrent key={form.loads} changed={changed} />}
        {kept && <p role="status" className="form-msg status-msg lost-msg">You wrote this and did not save it yet.</p>}
        <label className="field">
          <span>Task</span>
          <input required autoComplete="off" value={typed.title} onChange={(e) => type({ title: e.target.value })} readOnly={saving} className="input" />
        </label>
        <div className="field-row">
          <label className="field">
            <span>For</span>
            <select value={typed.assigneeId} onChange={(e) => type({ assigneeId: e.target.value })} disabled={saving} className="select">
              <option value={viewer._id}>Me</option>
              <option value="">Anyone</option>
              {others.map((m) => (
                <option key={m._id} value={m._id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          {mayChoose && (
            <label className="field">
              <span>Who sees it</span>
              <select value={typed.shownTo} onChange={(e) => type({ shownTo: e.target.value as TaskShownTo })} disabled={saving} className="select">
                {choices.map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="field-row">
          <label className="field">
            <span>Due (optional)</span>
            <input type="date" value={typed.day} onChange={(e) => type({ day: e.target.value })} readOnly={saving} className="input" />
          </label>
          <label className="field">
            <span>At (optional)</span>
            <input type="time" value={typed.time} onChange={(e) => type({ time: e.target.value })} readOnly={saving} className="input" />
          </label>
        </div>
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="legend">Subtasks</legend>
          <ul ref={list} className="subtask-fields">
            {typed.subtasks.map(({ key, title: line }, i) => (
              <li key={key}>
                <input
                  aria-label={`Subtask ${i + 1}`}
                  data-line={key}
                  autoComplete="off"
                  enterKeyHint="next"
                  value={line}
                  onChange={(e) => put(key, e.target.value)}
                  onKeyDown={(e) => onEnter(e, i)}
                  readOnly={saving}
                  className="input"
                />
                <button type="button" aria-label={`Remove subtask ${i + 1}`} disabled={saving} onClick={() => removeLine(i)} className="btn btn-quiet btn-remove">
                  ×
                </button>
              </li>
            ))}
          </ul>
          <button ref={addButton} type="button" disabled={saving} onClick={() => addLine()} className="btn btn-secondary btn-inline">
            Add a subtask
          </button>
        </fieldset>
        <div className="flex flex-col gap-2">
          <label className="field">
            <span>Notes</span>
            <textarea rows={4} autoComplete="off" value={typed.notes} onChange={(e) => type({ notes: e.target.value })} readOnly={saving} aria-describedby={length > NEARLY ? hint : undefined} className="textarea" />
          </label>
          {/* It counts, and never cuts off what is typed or pasted: that would lose it without a word. */}
          {length > NEARLY && (
            <p id={hint} className="meta">
              {length.toLocaleString("en-US")} of {MAX_TASK_NOTES.toLocaleString("en-US")} characters.
            </p>
          )}
        </div>
        {gone ? (
          <div className="card warn">
            <p role="alert" className="meta">
              <strong className="row-title">You can no longer open this Task.</strong> What you wrote is still here: add it as a new Task, or cancel.
            </p>
            <button type="button" onClick={makeNew} className="btn btn-secondary btn-block">
              Make it a new Task
            </button>
          </div>
        ) : (
          <SaveProblem what="Task" changed={changed} pending={saving} error={error} onLoad={() => current && load(current)}>
            {current && <TaskFacts task={current} viewer={viewer} withTitle />}
          </SaveProblem>
        )}
        <NoConnection saving={saving} />
        <div className="btn-row">
          {!gone && (
            <button type="submit" aria-disabled={saving} className="btn btn-primary btn-lg">
              {saving ? "Saving…" : asks ? "Send to a Parent" : opened ? "Save" : "Add"}
            </button>
          )}
          <button type="button" disabled={saving} onClick={cancel} className="btn btn-secondary btn-lg">
            Cancel
          </button>
        </div>
        {asks && <p className="meta">A Parent looks at it first. Nothing changes until a Parent says yes.</p>}
      </form>
    </>
  );
}
