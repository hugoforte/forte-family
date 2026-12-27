import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useConvex, useMutation, useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { MAX_IN_PROJECT } from "../../convex/lib/taskRules";
import { PageMessage, type Message } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { NoConnection } from "../design/healthUi";
import { ProjectDot } from "../design/tasksUi";
import { userMessage } from "../lib/errors";
import { countText, sectionsOf, seenText, tasksText } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import { Board, SortByDay } from "./Board";
import { NewTaskForm } from "./NewTaskForm";
import { OtherForm, useFormOnPage } from "./openForm";
import { toldOf, useOpenProject, type Project } from "./openProject";
import { NEW_TEMPLATE, pathOfTemplateForm, useOpenTemplate, useOtherTemplate, whoseFrom } from "./openTemplate";
import { OtherProject, ProjectForm, useOtherProject } from "./ProjectForm";
import { PROJECTS_PATH } from "./Projects";
import { Waiting } from "./Task";
import { you } from "./TaskFacts";
import { useProjectView, useTaskPage, type ProjectView } from "./taskList";
import { MoveNews, useMoves } from "./taskMoves";
import { TickProblem, useTaskRows } from "./TaskRows";
import { DoneTasks } from "./Tasks";
import { useTicks } from "./taskTicks";
import { SaveTemplateForm } from "./TemplateForm";

const PROPOSED = "Sent to a Parent as a Proposal.";
const DONE_SHOWN = 20;
const VIEWS: { view: ProjectView; name: string }[] = [
  { view: "list", name: "List" },
  { view: "board", name: "Board" },
];

// One Project, with its Tasks by section. As for a Task, only the page has its
// name: not the address, the document or the history.
export function ProjectPage({ viewer }: { viewer: Doc<"members"> }) {
  const { id = "" } = useParams();
  return (
    <section className="page page-columns">
      <Content key={id} id={id} viewer={viewer} />
    </section>
  );
}

function Content({ id, viewer }: { id: string; viewer: Doc<"members"> }) {
  const open = useOpenProject();
  const pathname = `/tasks/project/${id}`;
  const { message, typed, put } = useTaskPage(pathname);
  const { put: putOnList } = useTaskPage(PROJECTS_PATH);
  const [doneShown, setDoneShown] = useState(DONE_SHOWN);
  // The question before others see it says whose Tasks leave it, done ones too.
  const isShownAnew = open.form?.whose === id && open.form.typed.shownTo !== open.form.start.shownTo;
  const doneLimit = isShownAnew ? MAX_IN_PROJECT : doneShown;
  // Not useQuery, which throws: what is typed stays in sight when it fails.
  const queries = useMemo((): RequestForQueries => ({ project: { query: api.projects.project, args: { projectId: id, doneLimit } } }), [id, doneLimit]);
  const answer = useQueries(queries).project as Project | Error | undefined;
  // The longer list of done ones takes the place of the shorter one once it is here.
  const last = useRef<Project | Error>(undefined);
  if (answer) last.current = answer;
  const live = last.current;
  const convex = useConvex();
  const remove = useMutation(api.projects.remove);
  const send = useMutation(api.projects.finish);
  const navigate = useNavigate();
  const [isDeleting, setDeleting] = useState(false);
  const { isHere, isShown, view } = useFormOnPage(open, id);
  const template = useOpenTemplate();
  const saving = useFormOnPage(template, whoseFrom(id));

  // What came of the last change is news until the Member goes to another page.
  useEffect(() => () => put({ message: null }), []);

  // What comes after that is no news on the next visit.
  const say = (message: Message | null) => isShown.current && put({ message });
  const failed = (err: unknown) => say({ lost: userMessage(err) });

  // The second tap of two would ask twice.
  const isAsking = useRef(false);
  async function deleteIt(shown: Project) {
    if (isAsking.current) return;
    isAsking.current = true;
    try {
      // The page shows the newest done ones, and the question is about all.
      const project = shown.done.length < shown.doneCount ? await convex.query(api.projects.project, { projectId: id, doneLimit: MAX_IN_PROJECT }) : shown;
      if (isShown.current) await askToDelete(project);
    } catch (err) {
      failed(err);
    }
    isAsking.current = false;
  }

  async function askToDelete(project: Project) {
    const count = project.openCount + project.doneCount;
    const what = count === 0 ? "It has no Tasks." : `Its ${tasksText(count)}, done or not, ${count === 1 ? "is" : "are"} deleted with it. To keep ${count === 1 ? "it" : "them"}, finish the Project instead.`;
    const question = project.remove === "propose" ? "Ask a Parent to delete" : "Delete";
    if (!window.confirm(`${question} the Project “${project.name}”? ${what} Only the Backup brings it back.`)) return;
    put({ message: null });
    // The Project goes before the answer is here: the page says so, and no refusal.
    setDeleting(true);
    try {
      const { status } = await remove({ projectId: id, version: project.version, ...toldOf(project) });
      if (status === "proposed") say(PROPOSED);
      else if (isShown.current) {
        putOnList({ message: `“${project.name}” was deleted.` });
        void navigate(PROJECTS_PATH, { replace: true });
        return;
      }
    } catch (err) {
      failed(err);
    }
    setDeleting(false);
  }

  async function finish(project: Project) {
    if (isAsking.current) return;
    const { openCount, isFinished } = project;
    if (!isFinished && openCount > 0) {
      const [are, they] = openCount === 1 ? ["is", "It stays"] : ["are", "They stay"];
      if (!window.confirm(`${tasksText(openCount)} ${are} still open. ${they} in the Project, and off the lists of Tasks. Finish it?`)) return;
    }
    isAsking.current = true;
    put({ message: null });
    try {
      const { status } = await send({ projectId: id, finished: !isFinished });
      // Of a finished one the page says so by itself.
      say(status === "proposed" ? PROPOSED : isFinished ? "This Project is open again." : null);
    } catch (err) {
      failed(err);
    }
    isAsking.current = false;
  }

  if (isHere) return <ProjectForm viewer={viewer} live={live} onDone={say} />;
  if (saving.isHere) return <SaveTemplateForm viewer={viewer} project={live} onDone={say} />;
  if (isDeleting) return <Waiting>Deleting…</Waiting>;
  if (live === undefined) return <Waiting>Loading…</Waiting>;
  if (live instanceof Error) {
    return (
      <>
        <div className="page-head">
          <h1>Project</h1>
        </div>
        <PageMessage message={message} takesFocus />
        <p role="alert" className="refusal">{live instanceof ConvexError ? userMessage(live) : "This Project could not load. Try again in a moment."}</p>
        {typed.title.trim() !== "" && (
          <>
            <p className="meta">The Task that you typed is still here. You can add it outside the Project.</p>
            <NewTaskForm viewer={viewer} asks={false} pathname={pathname} into={{ list: "mine" }} />
          </>
        )}
      </>
    );
  }
  return (
    <div ref={view} className="contents">
      <ProjectView
        project={live}
        viewer={viewer}
        pathname={pathname}
        onEdit={() => {
          put({ message: null });
          open.open(id, live);
        }}
        onFinish={() => void finish(live)}
        onDelete={() => void deleteIt(live)}
        onShowDone={() => setDoneShown(MAX_IN_PROJECT)}
        template={
          // After a save the news takes the focus, far above this button, and after
          // Cancel there is none: the button has it back.
          <div ref={message === null ? saving.view : undefined} className="contents">
            <SaveAsTemplate
              project={live}
              onOpen={() => {
                put({ message: null });
                template.open(whoseFrom(id), null, { start: { ...NEW_TEMPLATE, name: live.name }, opener: whoseFrom(id) });
              }}
            />
          </div>
        }
      />
    </div>
  );
}

// The button to a template of this Project, for whoever may make one, once there is
// something that it could keep.
function SaveAsTemplate({ project, onOpen }: { project: Project; onOpen: () => void }) {
  const whose = whoseFrom(project._id);
  const other = useOtherTemplate(whose);
  if (!project.maySaveAsTemplate || (project.openCount === 0 && project.sections.length === 0)) return null;
  if (other !== null) return <OtherForm what="template" to={pathOfTemplateForm(other)} />;
  return (
    <button type="button" data-opens={whose} onClick={onOpen} className="btn btn-secondary btn-inline">
      Save as a template
    </button>
  );
}

type ViewProps = { project: Project; viewer: Doc<"members">; pathname: string; onEdit: () => void; onFinish: () => void; onDelete: () => void; onShowDone: () => void; template: ReactNode };
function ProjectView({ project, viewer, pathname, onEdit, onFinish, onDelete, onShowDone, template }: ViewProps) {
  const { message, typed, isSending } = useTaskPage(pathname);
  const { said, unsaved } = useTicks();
  const [view, setView] = useProjectView(viewer._id);
  const { frame, rowsOf, line } = useTaskRows(project._id, viewer, view);
  const moves = useMoves(project);
  const other = useOtherProject(project._id);
  const { isFinished } = project;
  const hasMoreDone = project.done.length < project.doneCount;
  // The button that asked for the rest goes once they are here, and the focus
  // with it: it goes to their heading then, without a scroll.
  const isAsked = useRef(false);
  const doneHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (hasMoreDone || !isAsked.current) return;
    isAsked.current = false;
    if (document.activeElement === document.body) doneHeading.current?.focus({ preventScroll: true });
  }, [hasMoreDone]);
  const parts = sectionsOf(rowsOf(project.tasks, "open"), project.sections, deviceTimeZone(), project.orders);
  const done = rowsOf(project.done, "done");
  const facts = [project.owner && `Owner: ${you(project.owner, viewer)}`, `Seen by: ${seenText({ shownTo: project.shownTo, project }, viewer)}`, countText(project)].filter(Boolean);
  return (
    <>
      <div className="page-head">
        <h1 dir="auto">{project.name}</h1>
      </div>
      {/* Not in the head, where a theme has a color and a picture of its own. */}
      <p className="meta">
        <ProjectDot calendar={project} /> {facts.join(" · ")}
      </p>
      <PageMessage message={message} takesFocus />
      <p role="status" className="sr-only">{said}</p>
      <NoConnection saving={(unsaved || isSending || moves.isMoving) && "No connection. What you changed is saved as soon as there is one: keep this page open."} />
      {isFinished && <p role="status" className="form-msg status-msg">This Project is finished. Its open Tasks are on no other list.</p>}
      <div className="section-head">
        <div role="group" aria-label="Show the Tasks as" className="chips">
          {VIEWS.map(({ view: one, name }) => (
            <button key={one} type="button" aria-pressed={one === view} onClick={() => setView(one)} className={`btn ${one === view ? "btn-primary" : "btn-secondary"}`}>
              {name}
            </button>
          ))}
        </div>
        {/* They are far below the columns, or the lists. */}
        {done.length > 0 && (
          <button type="button" onClick={() => doneHeading.current?.focus()} className="btn btn-quiet btn-accent">
            Go to what is done
          </button>
        )}
      </div>
      <div ref={frame} className={view === "board" ? "contents" : "columns"}>
        <div className="col">
          {project.add !== "refuse" && (!isFinished || typed.title.trim() !== "") && <NewTaskForm viewer={viewer} asks={project.add === "propose"} pathname={pathname} into={{ project }} />}
          {view === "board" ? (
            <Board project={project} parts={parts} line={line} moves={moves} />
          ) : (
            parts.map((part) => (
              <div key={part.id} className="section">
                <h2 dir="auto" tabIndex={-1}>{part.name}</h2>
                {part.tasks.length === 0 && (part.id === "" ? <Empty icon="tasks">Nothing to do.</Empty> : <p className="meta">Nothing here.</p>)}
                <ul aria-label={part.name} className="list">
                  {part.tasks.map((row) => line(row))}
                </ul>
                <SortByDay project={project} part={part} moves={moves} />
              </div>
            ))
          )}
        </div>
        <div className="col">
          <DoneTasks name="Done" tasks={done} line={line} heading={doneHeading} />
          {hasMoreDone && (
            <button
              type="button"
              onClick={() => {
                isAsked.current = true;
                onShowDone();
              }}
              className="btn btn-secondary btn-block"
            >
              Show all {project.doneCount} done ones
            </button>
          )}
          {other !== null && <OtherProject whose={other} />}
          <div className="btn-row">
            {project.change !== "refuse" && other === null && (
              <button type="button" data-opens={project._id} onClick={onEdit} className="btn btn-secondary btn-lg">
                Change
              </button>
            )}
            {project.finish !== "refuse" && (
              <button type="button" onClick={onFinish} className="btn btn-secondary btn-lg">
                {project.finish === "propose" ? (isFinished ? "Ask a Parent to open it again" : "Ask a Parent to finish it") : isFinished ? "Open again" : "Finish"}
              </button>
            )}
            {project.remove !== "refuse" && (
              <button type="button" onClick={onDelete} className="btn btn-danger btn-lg">
                {project.remove === "propose" ? "Ask a Parent to delete it" : "Delete"}
              </button>
            )}
          </div>
          {template}
        </div>
      </div>
      <MoveNews moved={moves.moved} />
      <TickProblem />
    </>
  );
}
