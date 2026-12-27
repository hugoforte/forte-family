import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { Whose } from "../../convex/lib/taskAccess";
import { PageMessage } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, ShowNothingOnError, useNow } from "../design/notices";
import { TasksNav } from "../design/tasksUi";
import { groupsOf } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import { NewTaskForm } from "./NewTaskForm";
import { FIRST_SHOWN, useTaskList, useTaskPage } from "./taskList";
import { TickProblem, useTaskRows } from "./TaskRows";
import { useTicks, type TaskRow } from "./taskTicks";

type List = FunctionReturnType<typeof api.tasks.list>;

const LISTS: { whose: Whose; name: string; empty: string }[] = [
  { whose: "mine", name: "Mine", empty: "Nothing to do." },
  { whose: "everyone", name: "Everyone's", empty: "Nobody has anything to do." },
];

// The Tasks of this Member, or all that they may see: what is late first, then
// by day, and the last ones done.
export function Tasks({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page page-columns">
      <div className="page-head">
        <h1>Tasks</h1>
      </div>
      <TasksNav />
      <ShowErrorMessage>
        <Content viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

const PATHNAME = "/tasks";

function Content({ viewer }: { viewer: Doc<"members"> }) {
  const { whose, limit, put } = useTaskList();
  const { message, isSending, put: putHere } = useTaskPage(PATHNAME);
  const { said, unsaved } = useTicks();
  const { frame, rowsOf, line } = useTaskRows(whose, viewer);
  const answer = useQuery(api.tasks.list, { whose, limit });
  // A longer list takes the place of the shorter one once it is here.
  const last = useRef<{ whose: Whose; list: List } | null>(null);
  if (answer) last.current = { whose, list: answer };
  const list = last.current?.whose === whose ? last.current.list : undefined;
  // What it says to a new Task is the same for both lists.
  const add = last.current?.list.add;

  // What came of a new Task is news until the Member goes to another page.
  useEffect(() => () => putHere({ message: null }), []);

  function pick(one: Whose) {
    put({ whose: one, limit: FIRST_SHOWN });
    putHere({ message: null });
  }

  return (
    <>
      <div role="group" aria-label="Whose Tasks" className="chips">
        {LISTS.map(({ whose: one, name }) => (
          <button key={one} type="button" aria-pressed={one === whose} onClick={() => one !== whose && pick(one)} className={`btn ${one === whose ? "btn-primary" : "btn-secondary"}`}>
            {name}
          </button>
        ))}
      </div>
      <PageMessage message={message} takesFocus />
      <p role="status" className="sr-only">{said}</p>
      <NoConnection saving={(unsaved || isSending) && "No connection. What you changed is saved as soon as there is one: keep this page open."} />
      <div ref={frame} className="columns">
        <div className="col">
          {add && add !== "refuse" && <NewTaskForm viewer={viewer} asks={add === "propose"} pathname={PATHNAME} into={{ list: whose }} />}
          {list ? <OpenTasks tasks={rowsOf(list.tasks, "open")} more={list.more} line={line} /> : <p role="status" className="meta">Loading…</p>}
          {viewer.role === "parent" && list && (
            <Link to="/tasks/import" className="link-row">
              <span>Bring in a list</span>
              <span aria-hidden="true" className="chev">
                ›
              </span>
            </Link>
          )}
          {viewer.role === "child" && (
            <ShowNothingOnError what="way to your Chores">
              <YourChores />
            </ShowNothingOnError>
          )}
        </div>
        <div className="col">{list && <DoneTasks name="Done lately" tasks={rowsOf(list.done, "done")} line={line} />}</div>
      </div>
      <TickProblem />
    </>
  );
}

type PartProps = { tasks: TaskRow[]; line: (row: TaskRow) => ReactNode };

function OpenTasks({ tasks: rows, more, line }: PartProps & { more: boolean }) {
  const { whose, limit, put } = useTaskList();
  const groups = groupsOf(rows, useNow(), deviceTimeZone());
  if (groups.length === 0) return <Empty icon="tasks">{LISTS.find((one) => one.whose === whose)!.empty}</Empty>;
  return (
    <>
      {groups.map(({ name, tasks }) => (
        <div key={name} className="section">
          <h2>{name}</h2>
          <ul aria-label={name} className="list">
            {tasks.map((row) => line(row))}
          </ul>
        </div>
      ))}
      {more && (
        <button type="button" onClick={() => put({ limit: limit + FIRST_SHOWN })} className="btn btn-secondary btn-block">
          Show more
        </button>
      )}
    </>
  );
}

export function DoneTasks({ name, tasks, line, heading }: PartProps & { name: string; heading?: Ref<HTMLHeadingElement> }) {
  if (tasks.length === 0) return null;
  return (
    <div className="section">
      <h2 ref={heading} tabIndex={heading ? -1 : undefined}>{name}</h2>
      <ul aria-label={name} className="list">
        {tasks.map((row) => line(row))}
      </ul>
    </div>
  );
}

// A Child looks for their Chores here too. Not there while a Parent turned
// Chores Off for them, which the query refuses.
function YourChores() {
  if (!useQuery(api.chores.list, {})) return null;
  return (
    <Link to="/chores" className="link-row">
      <span>Your Chores</span>
      <span aria-hidden="true" className="chev">
        ›
      </span>
    </Link>
  );
}
