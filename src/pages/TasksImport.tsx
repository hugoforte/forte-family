import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useConvex, useMutation, useQueries, useQuery, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { MAX_IN_PROJECT, MAX_OPEN_IN_PROJECT, MAX_OPEN_TASKS, MAX_TASK_TITLE, type TaskShownTo } from "../../convex/lib/taskRules";
import { PageMessage } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, ShowNothingOnError, useNow } from "../design/notices";
import { TasksNav } from "../design/tasksUi";
import { userMessage } from "../lib/errors";
import { choose, readLines, type Line, type There } from "../lib/pastedLines";
import { askBeforeShowing, seenChoices, seenText, tasksText } from "../lib/tasks";
import { formatWhenInYears } from "../lib/time";
import { SubmitButton } from "./openForm";
import { PASTE_PATH, useOpenPaste, type Arrived } from "./openPaste";
import type { ProjectRow } from "./openProject";
import { SectionSelect } from "./SectionSelect";
import { useTaskPage } from "./taskList";

type Import = FunctionReturnType<typeof api.taskImports.list>[number];

const linesText = (count: number) => (count === 1 ? "1 line" : `${count} lines`);
const count = (n: number) => n.toLocaleString("en-US");

// A Parent pastes a list, sees what comes of it, brings it in, and takes back one
// that was wrong.
export function TasksImport({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page">
      <div className="page-head">
        <h1>Bring in a list</h1>
        {viewer.role !== "parent" && <p className="lede">Only a Parent brings in a list of Tasks.</p>}
      </div>
      <TasksNav />
      {viewer.role === "parent" && (
        <ShowErrorMessage>
          <Content viewer={viewer} />
        </ShowErrorMessage>
      )}
    </section>
  );
}

function arrivedText({ came, read, over }: Arrived): string {
  const there = read - came;
  return [
    came === 0 ? "No Task came in." : `${tasksText(came)} came in.`,
    ...(there > 0 ? [`${linesText(there)} said the same as a Task that was there already.`] : []),
    ...(over > 0 ? [`For the last ${linesText(over)} there was no room. Your list is still here.`] : []),
  ].join(" ");
}

function Content({ viewer }: { viewer: Doc<"members"> }) {
  const { sending, arrived, seen } = useOpenPaste();
  const { message, put } = useTaskPage(PASTE_PATH);
  // What came of the last one is news until the Parent goes to another page.
  useEffect(
    () => () => {
      put({ message: null });
      seen();
    },
    [],
  );
  return (
    <>
      <PageMessage message={arrived ? arrivedText(arrived) : message} takesFocus />
      {sending ? <OnTheWay /> : <PasteForm viewer={viewer} />}
      <ShowNothingOnError what="lists that you brought in">
        <Imports onDone={(message) => (seen(), put({ message }))} />
      </ShowNothingOnError>
    </>
  );
}

function OnTheWay() {
  const { sending, goOn, stop } = useOpenPaste();
  const { put } = useTaskPage(PASTE_PATH);
  const heading = useRef<HTMLHeadingElement>(null);
  const isRunning = sending?.problem === null;
  // The button that was pressed is gone.
  useEffect(() => heading.current?.focus(), [isRunning]);
  if (!sending) return null;
  const { titles, read, came, problem } = sending;
  const rest = titles.length - read;
  const soFar = came === 0 ? "No Task came in" : `${tasksText(came)} came in`;
  return (
    <div className="card">
      <h2 ref={heading} tabIndex={-1}>{isRunning ? "Bringing it in" : "It stopped"}</h2>
      <p role="status" className="meta">
        {count(read)} of {linesText(titles.length)}{isRunning ? "…" : ` read. ${soFar}.`}
      </p>
      <NoConnection saving="No connection. The rest comes in as soon as there is one: keep this page open." />
      {problem !== null && (
        <>
          <p role="alert" className="form-msg alert-msg">{problem}</p>
          <p className="meta">Each line comes in once, also when you go on.</p>
          <div className="btn-row">
            <button type="button" onClick={goOn} className="btn btn-primary">
              Go on with the last {linesText(rest)}
            </button>
            <button
              type="button"
              onClick={() => {
                stop();
                put({ message: `${soFar}. Your list is still here.` });
              }}
              className="btn btn-secondary"
            >
              Stop here
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const PROJECTS: RequestForQueries = { projects: { query: api.projects.list, args: {} } };

function PasteForm({ viewer }: { viewer: Doc<"members"> }) {
  const { pasted, type, bringIn } = useOpenPaste();
  const { text, keepMarks, again, projectId, sectionId, shownTo } = pasted;
  const members = useQuery(api.members.list, {});
  // Not useQuery, which throws: what was pasted stays in sight when one fails.
  const list = useQueries(PROJECTS).projects as FunctionReturnType<typeof api.projects.list> | Error | undefined;
  const projects: ProjectRow[] = list && !(list instanceof Error) ? list.projects : [];
  const project = projects.find(({ _id }) => _id === projectId);
  const isProjectGone = projectId !== "" && !project;
  const where = useMemo((): RequestForQueries => ({ there: { query: api.taskImports.place, args: { ...(projectId && { projectId }) } } }), [projectId]);
  const there = useQueries(where).there as There | Error | undefined;
  const read = useMemo(() => readLines(text, keepMarks), [text, keepMarks]);
  const [error, setError] = useState<string | null>(null);
  const help = useId();

  const known = there && !(there instanceof Error) ? there : undefined;
  const choice = useMemo(() => choose(read.lines, known ?? { titles: [], room: Infinity }, again), [read, known, again]);
  const tasks = tasksText(choice.comes.length);
  // How many come in is known once it is known what is there.
  const waits = text.trim() !== "" && (there === undefined || members === undefined || (isProjectGone && list === undefined));
  const will = project ?? { ownerId: viewer._id, ownerRole: viewer.role, shownTo };
  const seenBy = project ? seenText({ shownTo: project.shownTo, project }, viewer) : seenText({ owner: viewer, shownTo }, viewer);

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (waits || !members || choice.comes.length === 0) return;
    if (isProjectGone) return setError(list instanceof Error ? "The Projects could not load. Try again in a moment" : "You can no longer put them in that Project. Pick another one");
    if (!known) return setError("What is there already could not load. Try again in a moment");
    // Until now nobody but the caller sees them.
    const question = askBeforeShowing(members, choice.comes.length === 1 ? "this Task" : `these ${tasks}`, { ownerId: viewer._id, ownerRole: viewer.role, shownTo: "owner" }, will);
    if (question !== null && !window.confirm(question)) return;
    bringIn(
      choice.comes.map(({ title }) => title),
      choice.over.length,
      { again, shownTo: will.shownTo as TaskShownTo, ...(project && { projectId: project._id, ...(sectionId && { sectionId }) }) },
    );
  }

  return (
    <form onSubmit={submit} autoComplete="off" aria-label="Bring in a list" className="card form gap-4">
      <label className="field">
        <span>Your list, one Task a line</span>
        <textarea rows={8} dir="auto" autoComplete="off" value={text} onChange={(e) => type({ text: e.target.value })} aria-describedby={help} className="textarea" />
      </label>
      <p id={help} className="meta">
        Paste it here and look at what comes of it. Nothing leaves this page before you bring it in.
      </p>
      <div className="field-row">
        {(projects.length > 0 || isProjectGone) && (
          <label className="field">
            <span>Project</span>
            <select value={projectId} onChange={(e) => type({ projectId: e.target.value, sectionId: "" })} className="select">
              <option value="">None</option>
              {projects.map(({ _id, name }) => (
                <option key={_id} value={_id}>
                  {name}
                </option>
              ))}
              {isProjectGone && <option value={projectId}>{list ? "One that is gone" : "Loading…"}</option>}
            </select>
          </label>
        )}
        {project && <SectionSelect sections={project.sections} value={sectionId} onChange={(sectionId) => type({ sectionId })} disabled={false} />}
        {projectId === "" && (
          <label className="field">
            <span>Who sees them</span>
            <select value={shownTo} onChange={(e) => type({ shownTo: e.target.value as TaskShownTo })} className="select">
              {seenChoices(viewer.role).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {text.trim() !== "" && (
        <div className="section">
          <h2>What comes in</h2>
          <p role="status" className="row-title">
            {waits ? (
              "Looking at what is there already…"
            ) : (
              <>
                {choice.comes.length === 0 ? "No Task" : tasks}
                {project ? <> in the Project <span dir="auto">{project.name}</span></> : projectId === "" && " in no Project"}
              </>
            )}
          </p>
          <p className="meta">Seen by: {seenBy}{project && ", as its whole Project"}. They are for Anyone and have no day yet. Nobody gets a notice.</p>
          <LeftOut read={read} same={choice.same} over={choice.over} inProject={project !== undefined} />
          {read.hasMarks && (
            <label className="check">
              <input type="checkbox" checked={!keepMarks} onChange={(e) => type({ keepMarks: !e.target.checked })} />
              Take away bullets, numbers and checkboxes, and leave out what is ticked
            </label>
          )}
          <Preview lines={choice.comes} />
        </div>
      )}
      {error && <p role="alert" className="form-msg alert-msg">{error}</p>}
      <NoConnection />
      {/* It says how many, so that a wrong list is noticed here too. */}
      <SubmitButton waits={waits} disabled={choice.comes.length === 0}>Bring in{choice.comes.length > 0 && ` ${tasks}`}</SubmitButton>
    </form>
  );
}

// Each line that does not come in is counted, and the first few are shown.
type LeftOutProps = { read: ReturnType<typeof readLines>; same: Line[]; over: Line[]; inProject: boolean };
function LeftOut({ read: { empty, done, tooLong }, same, over, inProject }: LeftOutProps) {
  const { pasted, type } = useOpenPaste();
  const twice = pasted.again ? 0 : same.length;
  const all = empty + done.length + tooLong.length + twice + over.length;
  if (all + same.length === 0) return null;
  const limit = inProject ? `a Project has at most ${MAX_OPEN_IN_PROJECT} open Tasks, and ${count(MAX_IN_PROJECT)} with the done ones` : `you have at most ${MAX_OPEN_TASKS} open Tasks in no Project`;
  return (
    <div className="flex flex-col gap-2">
      {all > 0 && (
        <>
          <h3 className="row-title">{linesText(all)} left out</h3>
          <ul aria-label="Left out" className="bullets">
            {empty > 0 && <li>{linesText(empty)} without a word.</li>}
            {done.length > 0 && (
              <li>
                {linesText(done.length)} ticked already: <Some lines={done} />
              </li>
            )}
            {tooLong.length > 0 && (
              <li>
                {linesText(tooLong.length)} with more than {MAX_TASK_TITLE} characters: <Some lines={tooLong} withLength /> Make {tooLong.length === 1 ? "it" : "them"} shorter to bring {tooLong.length === 1 ? "it" : "them"} in.
              </li>
            )}
            {twice > 0 && (
              <li>
                {linesText(twice)} that {twice === 1 ? "says" : "say"} the same as an open Task there or as a line above: <Some lines={same} />
              </li>
            )}
            {over.length > 0 && (
              <li>
                {linesText(over.length)} at the end, because {limit}: <Some lines={over} />
              </li>
            )}
          </ul>
        </>
      )}
      {same.length > 0 && (
        <label className="check">
          <input type="checkbox" checked={pasted.again} onChange={(e) => type({ again: e.target.checked })} />
          Bring in what says the same too: {linesText(same.length)}
        </label>
      )}
    </div>
  );
}

const FEW = 3;
const SHORT = 60;
const inShort = (title: string) => (title.length > SHORT ? `${title.slice(0, SHORT).replace(/[\uD800-\uDBFF]$/, "")}…` : title);
function Some({ lines, withLength = false }: { lines: Line[]; withLength?: boolean }) {
  return (
    <>
      {lines.slice(0, FEW).map(({ number, title }, i) => (
        <span key={number}>
          {i > 0 && ", "}line {number} “<bdi>{inShort(title)}</bdi>”{withLength && ` (${count(title.length)})`}
        </span>
      ))}
      {lines.length > FEW && ` and ${count(lines.length - FEW)} more`}.
    </>
  );
}

// What was taken away from a line, for whoever looks whether it is right.
function takenText({ without, hidden }: Line): string {
  const taken = [...(without ? [`“${without}”`] : []), ...(hidden > 0 ? [hidden === 1 ? "a sign that cannot be seen" : `${hidden} signs that cannot be seen`] : [])];
  return taken.length > 0 ? `Without ${taken.join(" and ")}` : "";
}

const FIRST_SHOWN = 20;
function Preview({ lines }: { lines: Line[] }) {
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? lines : lines.slice(0, FIRST_SHOWN);
  if (lines.length === 0) return null;
  return (
    <>
      <ul aria-label="What comes in" className="list">
        {shown.map((line) => (
          <li key={line.number}>
            <p className="task-text">
              <span dir="auto" className="row-title subline">{line.title}</span>
              {takenText(line) && <span className="meta">{takenText(line)}</span>}
            </p>
          </li>
        ))}
      </ul>
      {lines.length > FIRST_SHOWN && (
        <button type="button" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)} className="btn btn-secondary btn-block">
          {showsAll ? "Show fewer" : `Show all ${count(lines.length)}`}
        </button>
      )}
    </>
  );
}

// The last lists that this Parent brought in, each to be taken back.
function Imports({ onDone }: { onDone: (message: string | { lost: string }) => void }) {
  const lists = useQuery(api.taskImports.list, {});
  const projects = useQuery(api.projects.list, {})?.projects;
  const { sending } = useOpenPaste();
  const convex = useConvex();
  const takeBack = useMutation(api.taskImports.takeBack);
  const [busy, setBusy] = useState<Import["_id"] | null>(null);
  const now = useNow();
  if (!lists || lists.length === 0) return null;

  async function ask({ _id: importId }: Import) {
    if (busy) return;
    setBusy(importId);
    try {
      const { goes, which, stays } = await convex.query(api.taskImports.whatGoes, { importId });
      const why = "somebody ticked, changed or moved them since, or asked a Parent to";
      if (goes === 0) return onDone(stays === 0 ? "None of these Tasks is there any more." : `None of these Tasks goes. ${tasksText(stays)} ${stays === 1 ? "stays" : "stay"}, because ${why}.`);
      if (!window.confirm(`Delete ${tasksText(goes)} that came in with this list?${stays > 0 ? ` ${count(stays)} ${stays === 1 ? "stays" : "stay"}, because ${why}.` : ""}`)) return;
      const done = await takeBack({ importId, which, stays });
      onDone(`${tasksText(done.gone)} ${done.gone === 1 ? "was" : "were"} taken back.${done.stays > 0 ? ` ${count(done.stays)} ${done.stays === 1 ? "stays" : "stay"}.` : ""}`);
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A list could not be taken back");
      onDone({ lost: userMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="section">
      <h2>Lists that you brought in</h2>
      <p className="meta">Take one back when it was wrong. It deletes what came in with it and nobody has changed since.</p>
      <ul aria-label="Lists that you brought in" className="list">
        {lists.map((one) => {
          const { _id, key, at, came, read, total, takenBack = 0, projectId } = one;
          const project = projects?.find((project) => project._id === projectId);
          const when = formatWhenInYears(at, now);
          return (
            <li key={_id}>
              <div className="task-text">
                <p className="row-title">{when}</p>
                <p className="meta">
                  {tasksText(came)}
                  {takenBack > 0 && `, ${count(takenBack)} taken back`}
                  {" · "}
                  {project ? (
                    <Link to={`/tasks/project/${project._id}`} className="text-link">
                      <span dir="auto">{project.name}</span>
                    </Link>
                  ) : projectId ? "In a Project" : "In no Project"}
                </p>
                {read < total && takenBack === 0 && sending?.key !== key && (
                  <p className="meta">Only {count(read)} of {linesText(total)} came in. Bring in the same list again for the rest. A line whose Task is done or was changed by then comes in once more.</p>
                )}
              </div>
              {takenBack < came && sending?.key !== key && (
                <button type="button" aria-label={`Take it back: ${tasksText(came)}, ${when}`} aria-disabled={busy !== null} onClick={() => void ask(one)} className="btn btn-secondary">
                  {busy === _id ? "One moment…" : "Take it back"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
