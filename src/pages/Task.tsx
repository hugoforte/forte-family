import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { PageMessage, type Message } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { doneText, dueInSentence, nextDue } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import { MakeChore } from "./MakeChore";
import { useOpenChore } from "./openChore";
import { OtherForm, useFormOnPage } from "./openForm";
import { useOpenTask, type Task } from "./openTask";
import { TaskFacts } from "./TaskFacts";
import { TaskForm } from "./TaskForm";
import { useTaskPage } from "./taskList";
import { TickBox, TickProblem, UndoButton } from "./TaskRows";
import { useTicks } from "./taskTicks";

const PROPOSED = "Sent to a Parent as a Proposal.";

// One Task. Its title is on the page alone: the address has its id, and the
// document and the history say nothing of it, for whoever uses this device next.
export function TaskPage({ viewer }: { viewer: Doc<"members"> }) {
  const { id = "" } = useParams();
  return (
    <section className="page">
      <Content key={id} id={id} viewer={viewer} />
    </section>
  );
}

function Content({ id, viewer }: { id: string; viewer: Doc<"members"> }) {
  const open = useOpenTask();
  // Not useQuery, which throws: what is typed stays in sight when it fails.
  const queries = useMemo((): RequestForQueries => ({ task: { query: api.tasks.task, args: { taskId: id } } }), [id]);
  const live = useQueries(queries).task as Task | Error | undefined;
  const remove = useMutation(api.tasks.remove);
  const send = useMutation(api.tasks.tick);
  const skip = useMutation(api.tasks.skip);
  // Where the Member goes once it is deleted: to its Project, or the list.
  const from = live && !(live instanceof Error) && live.project ? `/tasks/project/${live.project._id}` : "/tasks";
  const { put: putThere } = useTaskPage(from);
  const navigate = useNavigate();
  const [message, setMessage] = useState<Message | null>(null);
  const [isDeleting, setDeleting] = useState(false);
  const { isHere, isShown, view } = useFormOnPage(open, id);
  const chore = useOpenChore();
  const { isHere: isMaking } = useFormOnPage(chore, id);

  // Deleted, or no longer for this Parent to see: no Chore comes of it any more.
  const isLost = isMaking && !chore.form?.saving && live instanceof ConvexError;
  useEffect(() => {
    if (!isLost) return;
    setMessage({ lost: `The Task ${chore.form?.opened?.title} cannot be opened any more, so it did not become a Chore. What you typed is not saved.` });
    chore.close();
  }, [isLost]);

  const failed = (err: unknown) => setMessage({ lost: userMessage(err) });

  function askToDelete(task: Task) {
    if (window.confirm(task.remove === "propose" ? "Ask a Parent to delete this Task?" : `Delete the Task ${task.title}?`)) void deleteIt(task);
  }

  // With andAllToCome, one that repeats and the rest of its series: only when
  // the Member was asked about those. One that they just ticked goes alone.
  async function deleteIt(task: Task, andAllToCome = false) {
    setMessage(null);
    // The Task goes before the answer is here: the page says so, and no refusal.
    setDeleting(true);
    try {
      const { status } = await remove({ taskId: id, version: task.version, ...(andAllToCome && { andAllToCome }) });
      if (status === "proposed") setMessage(PROPOSED);
      else if (isShown.current) {
        putThere({ message: `“${task.title}” was deleted.` });
        void navigate(from, { replace: true });
        return;
      }
    } catch (err) {
      failed(err);
    }
    setDeleting(false);
  }

  // The second tap of two would ask twice.
  const isAsking = useRef(false);
  async function once(change: () => Promise<{ status: string }>, applied: string) {
    if (isAsking.current) return;
    isAsking.current = true;
    setMessage(null);
    try {
      const { status } = await change();
      setMessage(status === "proposed" ? PROPOSED : applied);
    } catch (err) {
      failed(err);
    }
    isAsking.current = false;
  }
  const ask = (task: Task) => once(() => send({ taskId: id, done: !task.isDone, ...(!task.isDone && { dueDay: task.dueDay }) }), "Saved.");
  const skipIt = (task: Task) => once(() => skip({ taskId: id, version: task.version }), "This one is left out. The page shows the next one now.");

  if (isHere) return <TaskForm viewer={viewer} live={live} onDone={setMessage} />;
  if (isDeleting) return <Waiting>Deleting…</Waiting>;
  if (live === undefined) return <Waiting>Loading…</Waiting>;
  if (live instanceof Error) {
    return (
      <>
        <div className="page-head">
          <h1>Task</h1>
        </div>
        <PageMessage message={message} takesFocus />
        <p role="alert" className="refusal">{live instanceof ConvexError ? userMessage(live) : "This Task could not load. Try again in a moment."}</p>
      </>
    );
  }
  return (
    <div ref={view} className="contents">
      <TaskView
        task={live}
        viewer={viewer}
        message={message}
        onEdit={() => {
          setMessage(null);
          open.open(id, live);
        }}
        onAsk={() => void ask(live)}
        onDelete={() => askToDelete(live)}
        onSkip={() => void skipIt(live)}
        onDeleteAll={() => void deleteIt(live, true)}
        notify={setMessage}
      />
    </div>
  );
}

export const Waiting = ({ children }: { children: ReactNode }) => (
  <>
    <NoConnection />
    <p role="status" className="meta">{children}</p>
  </>
);

type ViewProps = { task: Task; viewer: Doc<"members">; message: Message | null; onEdit: () => void; onAsk: () => void; onDelete: () => void; onSkip: () => void; onDeleteAll: () => void; notify: (message: Message | null) => void };
function TaskView({ task, viewer, message, onEdit, onAsk, onDelete, onSkip, onDeleteAll, notify }: ViewProps) {
  const { form, unsaved } = useOpenTask();
  const { held, said, unsaved: isTicking, tick, undo, tickSubtask, subtasks } = useTicks();
  const now = useNow();
  const change = held.get(task._id);
  const isDone = change?.done ?? task.isDone;
  // One that is a Chore now is not opened again: both would be there to do.
  const mayTick = task.tick === "allow" && !task.isChore;
  const other = form !== null && unsaved ? form.whose : null;
  const chore = useOpenChore();
  const isMaking = chore.form?.whose === task._id;
  const mayMake = task.chore !== undefined && !isDone;
  const otherChore = mayMake && chore.form !== null && chore.unsaved && !isMaking ? chore.form.whose : null;
  // Of one that repeats: when it is due once it is skipped, for who may ask that,
  // and whether the page asks which ones to delete.
  const skipped = task.repeats && !isDone && task.change !== "refuse" ? nextDue(task.repeats, task, now, "skipped") : undefined;
  const skipsTo = skipped && dueInSentence(skipped, now, deviceTimeZone());
  const [isChoosing, setChoosing] = useState(false);
  const deletes = useRef<HTMLButtonElement>(null);
  const makes = useRef<HTMLButtonElement>(null);
  const isAsked = isChoosing || isMaking;
  const goesBackTo = useRef<typeof deletes | null>(null);
  useEffect(() => {
    // Back to the button that asked, which was gone while the question was there.
    if (!isAsked) goesBackTo.current?.current?.focus();
    goesBackTo.current = null;
  }, [isAsked]);

  function askToSkip() {
    const question = task.change === "propose" ? "Ask a Parent to skip this Task this time?" : `Skip ${task.title} this time?`;
    if (window.confirm(`${question} It is due ${skipsTo} then.${task.subtasksDone > 0 ? " Its subtasks are open again." : ""}`)) onSkip();
  }

  return (
    <>
      <div className="page-head">
        <h1 dir="auto">{task.title}</h1>
      </div>
      <PageMessage message={message} takesFocus />
      <p role="status" className="sr-only">{said}</p>
      <NoConnection saving={isTicking && "No connection. What you changed is saved as soon as there is one: keep this page open."} />
      <div className="card">
        {mayTick && (
          <div data-task={task._id} className="task-row">
            <TickBox title={task.title} isDone={isDone} onTick={() => tick(task)} />
            <span className="task-text">{isDone ? (task.isDone ? doneText(task, now) : "Done") : "Not done yet"}</span>
            {change?.done && <UndoButton title={task.title} isReady={change.doneAt !== undefined} onUndo={() => undo(task._id)} />}
          </div>
        )}
        {!mayTick && task.isDone && <p className="row-title">{doneText(task, now)}</p>}
        {task.isChore && <IsChore task={task} viewer={viewer} />}
        <TaskFacts task={task} viewer={viewer} />
        {task.project && (
          <Link to={`/tasks/project/${task.project._id}`} className="text-link">
            Open the Project
          </Link>
        )}
        {task.tick === "propose" && !task.isChore && (
          <button type="button" onClick={onAsk} className="btn btn-secondary btn-inline">
            {task.isDone ? "Ask a Parent to open it again" : "Ask a Parent to mark it done"}
          </button>
        )}
      </div>
      {task.subtasks.length > 0 && (
        <div className="section">
          <h2>Subtasks</h2>
          <ul aria-label="Subtasks" className="list">
            {task.subtasks.map((subtask) => {
              const isTicked = subtasks.get(subtask.id)?.done ?? subtask.done;
              return (
                <li key={subtask.id} className="task-row">
                  {task.tick === "allow" ? <TickBox title={subtask.title} isDone={isTicked} onTick={() => tickSubtask(task, subtask)} /> : <span className="tick-gap" />}
                  <span dir="auto" className={`task-text ${isTicked ? "done-text" : ""}`}>
                    {subtask.title}
                    {task.tick !== "allow" && isTicked && <span className="sr-only">, done</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {task.notes && (
        <div className="section">
          <h2>Notes</h2>
          <div className="card">
            <p dir="auto" className="event-text">
              {task.notes}
            </p>
          </div>
        </div>
      )}
      {[...new Set([other, otherChore])].map((whose) => whose !== null && <OtherForm key={whose} what="Task" to={`/tasks/task/${whose}`} />)}
      {isChoosing && task.repeats && !isDone ? (
        <WhichToDelete
          asks={task.remove === "propose"}
          skipsTo={skipsTo}
          onSkip={() => {
            setChoosing(false);
            onSkip();
          }}
          onDeleteAll={onDeleteAll}
          onKeep={() => {
            goesBackTo.current = deletes;
            setChoosing(false);
          }}
        />
      ) : isMaking ? (
        <MakeChore
          key={chore.form?.loads}
          now={task}
          viewer={viewer}
          onDone={notify}
          onCancel={() => {
            goesBackTo.current = makes;
            chore.close();
          }}
        />
      ) : (
        <div className="btn-row">
          {task.change !== "refuse" && other === null && (
            <button type="button" data-opens={task._id} onClick={onEdit} className="btn btn-secondary btn-lg">
              Change
            </button>
          )}
          {skipsTo && (
            <button type="button" onClick={askToSkip} className="btn btn-secondary btn-lg">
              {task.change === "propose" ? "Ask a Parent to skip it" : "Skip this time"}
            </button>
          )}
          {mayMake && otherChore === null && (
            <button
              type="button"
              ref={makes}
              onClick={() => {
                notify(null);
                chore.open(task._id, task);
              }}
              className="btn btn-secondary btn-lg"
            >
              Make it a Chore
            </button>
          )}
          {task.remove !== "refuse" && (
            <button type="button" ref={deletes} onClick={task.repeats && !isDone ? () => setChoosing(true) : onDelete} className="btn btn-danger btn-lg">
              {task.remove === "propose" ? "Ask a Parent to delete it" : "Delete"}
            </button>
          )}
        </div>
      )}
      <TickProblem />
    </>
  );
}

function IsChore({ task, viewer }: { task: Task; viewer: Doc<"members"> }) {
  const isParent = viewer.role === "parent";
  return (
    <>
      <p className="meta">
        This Task is a Chore now.
        {isParent && " To have the Task back, delete the Chore first, then come here and open the Task again."}
      </p>
      {/* Whoever else sees the Task may have no Access to Chores. */}
      {(isParent || task.assignee?._id === viewer._id) && (
        <Link to="/chores" className="text-link">
          Open the Chores
        </Link>
      )}
    </>
  );
}

// To delete only this one is to skip it: the Task itself is the next one then.
function WhichToDelete({ asks, skipsTo, onSkip, onDeleteAll, onKeep }: { asks: boolean; skipsTo: string | undefined; onSkip: () => void; onDeleteAll: () => void; onKeep: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section aria-labelledby="which" className="card warn">
      <h2 id="which" ref={heading} tabIndex={-1} className="row-title">
        This Task repeats. Which ones do you want to delete?
      </h2>
      <p className="meta">
        {skipsTo ? `Without this one, the next one is due ${skipsTo}.` : "There is no later one."} The done ones stay.
        {asks && " A Parent looks at it first."}
      </p>
      <div className="btn-row">
        {skipsTo && (
          <button type="button" onClick={onSkip} className="btn btn-secondary btn-lg">
            Only this one
          </button>
        )}
        <button type="button" onClick={onDeleteAll} className="btn btn-danger btn-lg">
          This one and all to come
        </button>
        <button type="button" onClick={onKeep} className="btn btn-secondary btn-lg">
          Keep it
        </button>
      </div>
    </section>
  );
}
