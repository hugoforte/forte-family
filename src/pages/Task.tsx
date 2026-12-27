import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { PageMessage, type Message } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { doneText } from "../lib/tasks";
import { useOpenTask, type Task } from "./openTask";
import { TaskFacts } from "./TaskFacts";
import { TaskForm } from "./TaskForm";
import { useTaskList } from "./taskList";
import { TickBox, UndoButton } from "./TaskRows";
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
  const { form, unsaved, close } = open;
  // Not useQuery, which throws: what is typed stays in sight when it fails.
  const queries = useMemo((): RequestForQueries => ({ task: { query: api.tasks.task, args: { taskId: id } } }), [id]);
  const live = useQueries(queries).task as Task | Error | undefined;
  const remove = useMutation(api.tasks.remove);
  const send = useMutation(api.tasks.tick);
  const list = useTaskList();
  const navigate = useNavigate();
  const [message, setMessage] = useState<Message | null>(null);
  const [isDeleting, setDeleting] = useState(false);
  const isHere = form?.whose === id;

  // A form with nothing typed in it closes when the Member leaves the page. One
  // that holds something waits for them (openForm.tsx).
  const leave = useRef(() => {});
  useEffect(() => {
    leave.current = () => {
      if (isHere && !unsaved && !form.saving) close();
    };
  });
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
      // React takes a page away and puts it back at once in development.
      queueMicrotask(() => {
        if (!isShown.current) leave.current();
      });
    };
  }, []);

  // The form that closes had the focus: it goes back to what opened it.
  const view = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (!isHere && wasOpen.current && document.activeElement === document.body) view.current?.querySelector<HTMLElement>("[data-opens]")?.focus();
    wasOpen.current = isHere;
  }, [isHere]);

  const failed = (err: unknown) => setMessage({ lost: userMessage(err) });

  async function deleteIt(task: Task) {
    if (!window.confirm(task.remove === "propose" ? "Ask a Parent to delete this Task?" : `Delete the Task ${task.title}?`)) return;
    setMessage(null);
    // The Task goes before the answer is here: the page says so, and no refusal.
    setDeleting(true);
    try {
      const { status } = await remove({ taskId: id, version: task.version });
      if (status === "proposed") setMessage(PROPOSED);
      else if (isShown.current) {
        list.put({ message: `“${task.title}” was deleted.` });
        void navigate("/tasks", { replace: true });
        return;
      }
    } catch (err) {
      failed(err);
    }
    setDeleting(false);
  }

  // The second tap of two would ask twice.
  const isAsking = useRef(false);
  async function ask(task: Task) {
    if (isAsking.current) return;
    isAsking.current = true;
    setMessage(null);
    try {
      const { status } = await send({ taskId: id, done: !task.isDone });
      setMessage(status === "proposed" ? PROPOSED : "Saved.");
    } catch (err) {
      failed(err);
    }
    isAsking.current = false;
  }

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
        onDelete={() => void deleteIt(live)}
      />
    </div>
  );
}

const Waiting = ({ children }: { children: ReactNode }) => (
  <>
    <NoConnection />
    <p role="status" className="meta">{children}</p>
  </>
);

type ViewProps = { task: Task; viewer: Doc<"members">; message: Message | null; onEdit: () => void; onAsk: () => void; onDelete: () => void };
function TaskView({ task, viewer, message, onEdit, onAsk, onDelete }: ViewProps) {
  const { form, unsaved } = useOpenTask();
  const { held, problem, said, unsaved: isTicking, tick, undo, tickSubtask, subtasks } = useTicks();
  const now = useNow();
  const change = held.get(task._id);
  const isDone = change?.done ?? task.isDone;
  const other = form !== null && unsaved ? form.whose : null;
  return (
    <>
      <div className="page-head">
        <h1 dir="auto">{task.title}</h1>
      </div>
      <PageMessage message={message} takesFocus />
      {problem && <p role="alert" className="form-msg alert-msg">{problem}</p>}
      <p role="status" className="sr-only">{said}</p>
      <NoConnection saving={isTicking && "No connection. What you changed is saved as soon as there is one: keep this page open."} />
      <div className="card">
        {task.tick === "allow" && (
          <div data-task={task._id} className="task-row">
            <TickBox title={task.title} isDone={isDone} onTick={() => tick(task)} />
            <span className="task-text">{isDone ? (task.isDone ? doneText(task, now) : "Done") : "Not done yet"}</span>
            {change?.done && <UndoButton title={task.title} onUndo={() => undo(task._id)} />}
          </div>
        )}
        {task.tick !== "allow" && task.isDone && <p className="row-title">{doneText(task, now)}</p>}
        <TaskFacts task={task} viewer={viewer} />
        {task.tick === "propose" && (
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
                  {task.tick === "allow" ? <TickBox title={subtask.title} isDone={isTicked} onTick={() => tickSubtask(task._id, subtask)} /> : <span className="tick-gap" />}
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
      {other !== null && (
        <div className="card warn">
          <p className="meta">You wrote something about another Task and did not save it yet. Save or cancel that one first.</p>
          <Link to={`/tasks/task/${other}`} className="btn btn-secondary btn-block">
            Go back to it
          </Link>
        </div>
      )}
      <div className="btn-row">
        {task.change !== "refuse" && other === null && (
          <button type="button" data-opens={task._id} onClick={onEdit} className="btn btn-secondary btn-lg">
            Change
          </button>
        )}
        {task.remove !== "refuse" && (
          <button type="button" onClick={onDelete} className="btn btn-danger btn-lg">
            {task.remove === "propose" ? "Ask a Parent to delete it" : "Delete"}
          </button>
        )}
      </div>
    </>
  );
}
