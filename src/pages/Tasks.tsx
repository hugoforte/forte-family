import { useEffect, useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { Whose } from "../../convex/lib/taskAccess";
import type { TaskShownTo } from "../../convex/lib/taskRules";
import { PageMessage } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, ShowNothingOnError, useNow } from "../design/notices";
import { userMessage } from "../lib/errors";
import { groupsOf, seenChoices } from "../lib/tasks";
import { deviceTimeZone, fromDateInput } from "../lib/time";
import { FIRST_SHOWN, lastShownTo, rememberShownTo, useTaskList } from "./taskList";
import { TaskLine, TickProblem } from "./TaskRows";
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
      <ShowErrorMessage>
        <Content viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function Content({ viewer }: { viewer: Doc<"members"> }) {
  const { whose, limit, message, isSending, put } = useTaskList();
  const { said, unsaved, tick } = useTicks();
  const now = useNow();
  const zone = deviceTimeZone();
  const { list: rows, hasMoved } = useHasMoved(whose);
  const line = (row: TaskRow) => <TaskLine key={row._id} row={row} viewer={viewer} isMine={whose === "mine"} now={now} zone={zone} onTick={(isTap) => tick(row, whose, isTap && hasMoved(row._id))} />;
  const answer = useQuery(api.tasks.list, { whose, limit });
  // A longer list takes the place of the shorter one once it is here.
  const last = useRef<{ whose: Whose; list: List } | null>(null);
  if (answer) last.current = { whose, list: answer };
  const list = last.current?.whose === whose ? last.current.list : undefined;
  // What it says to a new Task is the same for both lists.
  const add = last.current?.list.add;

  // What came of a new Task is news until the Member goes to another page.
  useEffect(() => () => put({ message: null }), []);

  return (
    <>
      <div role="group" aria-label="Whose Tasks" className="chips">
        {LISTS.map(({ whose: one, name }) => (
          <button
            key={one}
            type="button"
            aria-pressed={one === whose}
            onClick={() => one !== whose && put({ whose: one, limit: FIRST_SHOWN, message: null })}
            className={`btn ${one === whose ? "btn-primary" : "btn-secondary"}`}
          >
            {name}
          </button>
        ))}
      </div>
      <PageMessage message={message} />
      <p role="status" className="sr-only">{said}</p>
      <NoConnection saving={(unsaved || isSending) && "No connection. What you changed is saved as soon as there is one: keep this page open."} />
      <div ref={rows} className="columns">
        <div className="col">
          {add && add !== "refuse" && <NewTaskForm viewer={viewer} asks={add === "propose"} />}
          {list ? <OpenTasks list={list} now={now} zone={zone} line={line} /> : <p role="status" className="meta">Loading…</p>}
          {viewer.role === "child" && (
            <ShowNothingOnError what="way to your Chores">
              <YourChores />
            </ShowNothingOnError>
          )}
        </div>
        <div className="col">{list && <DoneTasks list={list} now={now} zone={zone} line={line} />}</div>
      </div>
      <TickProblem />
    </>
  );
}

// A tap this soon after a row came to its place, or was ticked by somebody else,
// was aimed at what was there before.
const SETTLES_MS = 700;
// The boxes of two rows are further apart than this, in pixels: a row that moves
// by less cannot have come under a finger that was over another one.
const STAYS = 40;

// Says of a Task on the list whether it just moved or changed there. A list that
// was just opened or picked has nothing that did.
function useHasMoved(whose: Whose) {
  const list = useRef<HTMLDivElement>(null);
  const seen = useRef({ whose, rows: new Map<string, { top: number; isDone: string | undefined; at: number }>() });
  // After every render: any row above one can have come or gone.
  useLayoutEffect(() => {
    const before = seen.current.whose === whose ? seen.current.rows : new Map<string, never>();
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-task]") ?? [])].map((row) => {
      const now = { top: row.getBoundingClientRect().top + window.scrollY, isDone: row.dataset.done, at: before.size > 0 ? Date.now() : 0 };
      const was = before.get(row.dataset.task!);
      return [row.dataset.task!, was && was.isDone === now.isDone && Math.abs(was.top - now.top) < STAYS ? was : now] as const;
    });
    seen.current = { whose, rows: new Map(rows) };
  });
  return { list, hasMoved: (taskId: string) => Date.now() - (seen.current.rows.get(taskId)?.at ?? 0) < SETTLES_MS };
}

// A row that was just ticked stays in the part of the list where it stood.
function useRows(rows: TaskRow[], part: "open" | "done"): TaskRow[] {
  const { whose } = useTaskList();
  const { held } = useTicks();
  const here = [...held.values()].filter((change) => change.whose === whose);
  return [...rows.filter((row) => !here.some((change) => change.row._id === row._id)), ...here.filter((change) => change.stoodIn === part).map((change) => change.row)];
}

type PartProps = { list: List; now: number; zone: string; line: (row: TaskRow) => ReactNode };

function OpenTasks({ list, now, zone, line }: PartProps) {
  const { whose, limit, put } = useTaskList();
  // Those that are due alike by when they were added, as the backend has them.
  const groups = groupsOf(useRows(list.tasks, "open").sort((a, b) => a.createdAt - b.createdAt), now, zone);
  if (groups.length === 0) return <Empty icon="tasks">{LISTS.find((one) => one.whose === whose)!.empty}</Empty>;
  return (
    <>
      {groups.map(({ name, tasks }) => (
        <div key={name} className="section">
          <h2>{name}</h2>
          <ul aria-label={name} className="list">
            {tasks.map(line)}
          </ul>
        </div>
      ))}
      {list.more && (
        <button type="button" onClick={() => put({ limit: limit + FIRST_SHOWN })} className="btn btn-secondary btn-block">
          Show more
        </button>
      )}
    </>
  );
}

function DoneTasks({ list, line }: PartProps) {
  const done = useRows(list.done, "done").sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  if (done.length === 0) return null;
  return (
    <div className="section">
      <h2>Done lately</h2>
      <ul aria-label="Done lately" className="list">
        {done.map(line)}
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

// One line, and once something is typed in it what else a new Task needs: for
// whom, by when, and who sees it, before it is added.
function NewTaskForm({ viewer, asks }: { viewer: Doc<"members">; asks: boolean }) {
  const { whose, typed, isSending, error, put, type, added } = useTaskList();
  const members = useQuery(api.members.list, {});
  const add = useMutation(api.tasks.add);
  const form = useRef<HTMLFormElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const says = useId();
  const isChild = viewer.role === "child";
  const choices = seenChoices(viewer.role);
  const picked = typed.shownTo ?? lastShownTo(viewer._id);
  // One that is not offered, such as to a Member who is a Child now, is kept Private.
  const shownTo: TaskShownTo = choices.some(([value]) => value === picked) ? picked : "owner";
  // On the own list a new one is one's own, and on Everyone's it is for Anyone.
  const assigneeId = typed.assigneeId ?? (whose === "mine" ? viewer._id : "");
  const others = (members ?? []).filter((m) => m._id !== viewer._id);
  const isForOther = assigneeId !== "" && assigneeId !== viewer._id;
  const asksParent = asks || (isChild && isForOther);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (isSending) return;
    const text = typed.title.trim();
    if (text === "") {
      title.current?.focus();
      return;
    }
    put({ isSending: true, error: null, message: null });
    try {
      const dueDay = fromDateInput(typed.day);
      const { status } = await add({ title: text, ...(assigneeId && { assigneeId }), ...(dueDay !== undefined && { dueDay }), shownTo, subtasks: [] });
      rememberShownTo(viewer._id, shownTo);
      const isHere = whose === "mine" ? !isForOther : shownTo !== "owner";
      added(status === "proposed" ? "Sent to a Parent as a Proposal." : isHere ? `“${text}” was added.` : `“${text}” was added to ${whose === "mine" ? "Everyone's" : "Mine"}.`);
      // For the next one, unless they went on elsewhere.
      if (document.activeElement === document.body || form.current?.contains(document.activeElement)) title.current?.focus();
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A Task could not be added");
      put({ isSending: false, error: userMessage(err) });
    }
  }

  const isOpen = typed.title.trim() !== "" || isSending;
  return (
    <form ref={form} onSubmit={submit} autoComplete="off" aria-label="Add a Task" className="card form">
      <div className="inline-form">
        {/* No longest length here, which would cut off without a word what is pasted. */}
        <input
          ref={title}
          aria-label="Add a Task"
          aria-describedby={isOpen ? says : undefined}
          placeholder="Add a Task"
          autoComplete="off"
          enterKeyHint="done"
          value={typed.title}
          onChange={(e) => type({ title: e.target.value })}
          readOnly={isSending}
          className="input"
        />
        <button type="submit" aria-disabled={isSending || !isOpen} className="btn btn-primary">
          {isSending ? "Saving…" : asksParent ? "Ask" : "Add"}
        </button>
      </div>
      {isOpen && (
        <>
          <span id={says} className="sr-only">
            Seen by: {choices.find(([value]) => value === shownTo)?.[1]}
          </span>
          <div className="field-row">
            <label className="field">
              <span>Who sees it</span>
              <select value={shownTo} onChange={(e) => type({ shownTo: e.target.value as TaskShownTo })} disabled={isSending} className="select">
                {choices.map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>For</span>
              <select value={assigneeId} onChange={(e) => type({ assigneeId: e.target.value })} disabled={isSending} className="select">
                <option value={viewer._id}>Me</option>
                <option value="">Anyone</option>
                {others.map((m) => (
                  <option key={m._id} value={m._id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Due (optional)</span>
              <input type="date" value={typed.day} onChange={(e) => type({ day: e.target.value })} readOnly={isSending} className="input" />
            </label>
          </div>
          {asksParent && <p className="meta">A Parent looks at it first.</p>}
          {!isChild && (
            <Link to="/chores" className="text-link">
              Does it earn Points? Then add a Chore
            </Link>
          )}
        </>
      )}
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
    </form>
  );
}
