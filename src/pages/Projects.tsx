import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { MAX_FINISHED_SHOWN } from "../../convex/lib/taskRules";
import { PageMessage } from "../design/changedSince";
import { Empty } from "../design/Empty";
import { NoConnection } from "../design/healthUi";
import { ShowErrorMessage, ShowNothingOnError } from "../design/notices";
import { ProjectDot, TasksNav } from "../design/tasksUi";
import { countText, seenText } from "../lib/tasks";
import { useFormOnPage } from "./openForm";
import { useOpenProject, type ProjectRow } from "./openProject";
import { pathOfTemplate, useTemplates } from "./openTemplate";
import { OtherProject, ProjectForm, useOtherProject } from "./ProjectForm";
import { useTaskPage } from "./taskList";
import { holdsText } from "./TemplateForm";

export const PROJECTS_PATH = "/tasks/projects";

// The Projects that this Member sees: the open ones, and the finished ones once
// they ask for them; and the templates that a new one can start from.
export function Projects({ viewer }: { viewer: Doc<"members"> }) {
  return (
    <section className="page">
      <ShowErrorMessage>
        <Content viewer={viewer} />
      </ShowErrorMessage>
    </section>
  );
}

function Content({ viewer }: { viewer: Doc<"members"> }) {
  const open = useOpenProject();
  const { message, put } = useTaskPage(PROJECTS_PATH);
  const list = useQuery(api.projects.list, {});
  const { isHere, isShown, view } = useFormOnPage(open, "new");
  const other = useOtherProject("new");
  const [showsFinished, setShowsFinished] = useState(false);

  // What came of the last change is news until the Member goes to another page.
  useEffect(() => () => put({ message: null }), []);

  if (isHere) return <ProjectForm viewer={viewer} asksToAdd={list?.add === "propose"} onDone={(message) => isShown.current && put({ message })} />;
  return (
    <div ref={view} className="contents">
      <div className="page-head">
        <h1>Projects</h1>
      </div>
      <TasksNav />
      <PageMessage message={message} takesFocus />
      <NoConnection />
      {!list && <p role="status" className="meta">Loading…</p>}
      {list?.projects.length === 0 && <Empty icon="tasks">No Projects yet. A Project keeps the Tasks of one plan together, such as a trip or a party.</Empty>}
      {list && <ProjectList name="Projects" projects={list.projects} viewer={viewer} />}
      {other !== null && <OtherProject whose={other} />}
      {list && list.add !== "refuse" && other === null && (
        <button
          type="button"
          data-opens="new"
          onClick={() => {
            put({ message: null });
            open.open("new", null);
          }}
          className="btn btn-primary btn-lg"
        >
          New Project
        </button>
      )}
      <Templates viewer={viewer} />
      {list && !showsFinished && (
        <button type="button" onClick={() => setShowsFinished(true)} className="btn btn-secondary btn-inline">
          Show finished Projects
        </button>
      )}
      {showsFinished && (
        <ShowNothingOnError what="finished Projects">
          <Finished viewer={viewer} />
        </ShowNothingOnError>
      )}
    </div>
  );
}

// What a new Project can start from, where there is something.
function Templates({ viewer }: { viewer: Doc<"members"> }) {
  const templates = useTemplates();
  if (!templates || templates.length === 0) return null;
  return (
    <div className="section">
      <h2>Templates</h2>
      <ul aria-label="Templates" className="list">
        {templates.map((template) => (
          <li key={template._id}>
            <Link to={pathOfTemplate(template._id)} className="row">
              <span className="row-main">
                <span dir="auto" className="row-title">
                  {template.name}
                </span>{" "}
                <span className="meta subline">{[holdsText(template), template.shownTo === "everyone" ? "" : seenText({ shownTo: template.shownTo, project: template }, viewer)].filter(Boolean).join(" · ")}</span>
              </span>
              <span aria-hidden="true" className="chev">
                ›
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FINISHED_SHOWN = 20;

function Finished({ viewer }: { viewer: Doc<"members"> }) {
  const [limit, setLimit] = useState(FINISHED_SHOWN);
  const answer = useQuery(api.projects.finished, { limit });
  // A longer list takes the place of the shorter one once it is here.
  const last = useRef<FunctionReturnType<typeof api.projects.finished>>(undefined);
  if (answer) last.current = answer;
  // The button that asked for them is gone: the focus goes to what it brought.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const list = last.current;
  return (
    <div className="section">
      <h2 ref={heading} tabIndex={-1}>Finished</h2>
      {!list && <p role="status" className="meta">Loading…</p>}
      {list?.projects.length === 0 && <p role="status" className="meta">None yet.</p>}
      {list && <ProjectList name="Finished" projects={list.projects} viewer={viewer} />}
      {list?.more && limit === MAX_FINISHED_SHOWN && <p className="meta">These are the {MAX_FINISHED_SHOWN} newest.</p>}
      {list?.more && limit < MAX_FINISHED_SHOWN && (
        <button type="button" onClick={() => setLimit(Math.min(limit + FINISHED_SHOWN, MAX_FINISHED_SHOWN))} className="btn btn-secondary btn-block">
          Show more
        </button>
      )}
    </div>
  );
}

function ProjectList({ name, projects, viewer }: { name: string; projects: ProjectRow[]; viewer: Doc<"members"> }) {
  return (
    <ul aria-label={name} className="list">
      {projects.map((project) => (
        <li key={project._id}>
          <Link to={`/tasks/project/${project._id}`} className="row">
            <ProjectDot calendar={project} />
            <span className="row-main">
              <span dir="auto" className="row-title">
                {project.name}
              </span>{" "}
              <span className="meta subline">{[countText(project), project.shownTo === "everyone" ? "" : seenText({ shownTo: project.shownTo, project }, viewer)].filter(Boolean).join(" · ")}</span>
            </span>
            <span aria-hidden="true" className="chev">
              ›
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
