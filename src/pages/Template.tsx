import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { PageMessage, type Message } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { userMessage } from "../lib/errors";
import { seenText } from "../lib/tasks";
import { OtherForm, useFormOnPage } from "./openForm";
import { NEW_PROJECT, useOpenProject, type TypedProject } from "./openProject";
import { partsOf, pathOfTemplate, pathOfTemplateForm, startsAt, useOpenTemplate, useOtherTemplate, type Template } from "./openTemplate";
import { OtherProject, useOtherProject } from "./ProjectForm";
import { PROJECTS_PATH } from "./Projects";
import { Waiting } from "./Task";
import { you } from "./TaskFacts";
import { useTaskPage } from "./taskList";
import { ChangeTemplateForm, holdsText } from "./TemplateForm";

// One Project Template: all that a Project starts with that is made from it. As for
// a Project, only the page has its name: not the address, the document or the
// history.
export function TemplatePage({ viewer }: { viewer: Doc<"members"> }) {
  const { id = "" } = useParams();
  return (
    <section className="page">
      <Content key={id} id={id} viewer={viewer} />
    </section>
  );
}

function Content({ id, viewer }: { id: string; viewer: Doc<"members"> }) {
  const open = useOpenTemplate();
  const pathname = pathOfTemplate(id);
  const { message, put } = useTaskPage(pathname);
  const { put: putOnList } = useTaskPage(PROJECTS_PATH);
  // Not useQuery, which throws: what is typed stays in sight when it fails.
  const queries = useMemo((): RequestForQueries => ({ template: { query: api.projectTemplates.template, args: { templateId: id } } }), [id]);
  const live = useQueries(queries).template as Template | Error | undefined;
  const remove = useMutation(api.projectTemplates.remove);
  const navigate = useNavigate();
  const [isDeleting, setDeleting] = useState(false);
  // The second tap of two would send it again before the page is another one.
  const isSent = useRef(false);
  const { isHere, isShown, view } = useFormOnPage(open, id);

  // What came of the last change is news until the Member goes to another page.
  useEffect(() => () => put({ message: null }), []);
  const say = (message: Message | null) => isShown.current && put({ message });

  async function deleteIt({ name, version }: Template) {
    if (isSent.current || !window.confirm(`Delete the template “${name}”? Projects that were made from it stay as they are. Only the Backup brings it back.`)) return;
    isSent.current = true;
    put({ message: null });
    // The template goes before the answer is here: the page says so, and no refusal.
    setDeleting(true);
    try {
      await remove({ templateId: id, version });
      if (!isShown.current) return;
      putOnList({ message: `The template “${name}” was deleted.` });
      void navigate(PROJECTS_PATH, { replace: true });
    } catch (err) {
      say({ lost: userMessage(err) });
      setDeleting(false);
    }
    isSent.current = false;
  }

  if (isHere) return <ChangeTemplateForm viewer={viewer} live={live} onDone={say} />;
  if (isDeleting) return <Waiting>Deleting…</Waiting>;
  if (live === undefined) return <Waiting>Loading…</Waiting>;
  if (live instanceof Error) {
    return (
      <>
        <div className="page-head">
          <h1>Template</h1>
        </div>
        <PageMessage message={message} takesFocus />
        <p role="alert" className="refusal">{live instanceof ConvexError ? userMessage(live) : "This template could not load. Try again in a moment."}</p>
      </>
    );
  }
  return (
    <div ref={view} className="contents">
      <TemplateView
        template={live}
        viewer={viewer}
        message={message}
        onEdit={() => {
          put({ message: null });
          open.open(id, live);
        }}
        onDelete={() => void deleteIt(live)}
      />
    </div>
  );
}

function TemplateView({ template, viewer, message, onEdit, onDelete }: { template: Template; viewer: Doc<"members">; message: Message | null; onEdit: () => void; onDelete: () => void }) {
  const other = useOtherTemplate(template._id);
  const otherProject = useOtherProject("new");
  const project = useOpenProject();
  const navigate = useNavigate();
  const { form } = project;
  const isSaving = form?.saving === true;
  // Into the form of a new Project, also one that holds something already, and not
  // while that one is on its way: it closes with whatever is in it by then.
  function start() {
    if (isSaving) return;
    const from = (typed: TypedProject) => ({ ...typed, templateId: template._id, shownTo: startsAt(viewer, template, typed.shownTo), key: "" });
    if (form?.whose === "new") project.change({ typed: from(form.typed) });
    else project.open("new", null, { start: from(NEW_PROJECT) });
    void navigate(PROJECTS_PATH);
  }
  const facts = [template.owner && `Owner: ${you(template.owner, viewer)}`, `Seen by: ${seenText({ shownTo: template.shownTo, project: template }, viewer)}`, holdsText(template)].filter(Boolean);
  return (
    <>
      <div className="page-head">
        <h1 dir="auto">{template.name}</h1>
      </div>
      <p className="meta">Template · {facts.join(" · ")}</p>
      <PageMessage message={message} takesFocus />
      <NoConnection />
      {template.start !== "refuse" &&
        (otherProject === null ? (
          <button type="button" aria-disabled={isSaving} onClick={start} className="btn btn-primary btn-lg">
            {isSaving ? "Saving a Project…" : "Start a Project from it"}
          </button>
        ) : (
          <OtherProject whose={otherProject} />
        ))}
      {partsOf(template).map(({ id, name, tasks }) => (
        <div key={id} className="section">
          <h2 dir="auto">{name}</h2>
          {tasks.length === 0 && <p className="meta">No Tasks.</p>}
          <ul aria-label={name} className="list">
            {tasks.map((task) => (
              <li key={task._id}>
                <TemplateTask task={task} />
              </li>
            ))}
          </ul>
        </div>
      ))}
      {template.mayChange && other !== null && <OtherForm what="template" to={pathOfTemplateForm(other)} />}
      {template.mayChange && (
        <div className="btn-row">
          {other === null && (
            <button type="button" data-opens={template._id} onClick={onEdit} className="btn btn-secondary btn-lg">
              Change
            </button>
          )}
          <button type="button" onClick={onDelete} className="btn btn-danger btn-lg">
            Delete
          </button>
        </div>
      )}
    </>
  );
}

function TemplateTask({ task: { title, notes, subtasks } }: { task: Template["tasks"][number] }) {
  return (
    <div className="row-main">
      <p dir="auto" className="row-title">
        {title}
      </p>
      {subtasks.length > 0 && (
        <ul aria-label={`Subtasks of ${title}`} className="bullets">
          {subtasks.map((subtask, i) => (
            <li key={i} dir="auto">
              {subtask}
            </li>
          ))}
        </ul>
      )}
      {notes && (
        <p dir="auto" className="meta event-text">
          {notes}
        </p>
      )}
    </div>
  );
}
