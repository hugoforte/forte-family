import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { PROJECT_COLORS, type ProjectColor, type TaskShownTo } from "../../convex/lib/taskRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { NoConnection } from "../design/healthUi";
import { ProjectDot } from "../design/tasksUi";
import { userMessage } from "../lib/errors";
import { askBeforeShowing, COLOR_NAMES, leavingText, seenChoices, seenText, tasksText } from "../lib/tasks";
import { LineFields } from "./LineFields";
import { useOpenProject, type Project, type TypedProject } from "./openProject";
import { Fact } from "./TaskFacts";

type Props = {
  viewer: Doc<"members">;
  // The Project as it is now, and an Error once it is deleted or this Member may
  // no longer open it. Nothing for a new one.
  live?: Project | Error;
  // Whether a Parent has to say yes to a new one.
  asksToAdd?: boolean;
  onDone: (message: string) => void;
};

// The form of a Project, new or there. What is typed lives above the page
// (openProject.tsx).
export function ProjectForm({ viewer, live, asksToAdd = false, onDone }: Props) {
  const { form: open, unsaved, change, makeNew, load, close } = useOpenProject();
  const form = open!;
  const { opened, typed, saving, error } = form;
  const members = useQuery(api.members.list, {});
  const add = useMutation(api.projects.add);
  const edit = useMutation(api.projects.change);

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

  const type = (what: Partial<TypedProject>) => change({ typed: { ...typed, ...what } });

  const mayChoose = opened === null || opened.mayChooseWhoSees;
  const ofChild = opened?.ownerRole === "child" && opened.ownerId !== viewer._id;
  const choices = seenChoices(ofChild ? "child" : viewer.role, ofChild ? opened.owner?.name : undefined);
  const isShownAnew = opened !== null && typed.shownTo !== form.start.shownTo;
  const asks = opened === null ? asksToAdd : opened.change === "propose" || (isShownAnew && opened.show === "propose");
  // One without a name is not kept.
  const sections = typed.sections.filter(({ title }) => title.trim() !== "");
  const losesSection = opened !== null && opened.sections.some(({ id }) => !sections.some((line) => line.id === id));

  // What is asked first: the Project takes its Tasks along when others see it.
  function agree(): boolean {
    if (!isShownAnew || !current) return true;
    if (!members) throw new ConvexError("The Family did not load yet. Try again in a moment");
    const count = current.openCount + current.doneCount;
    const what = `“${current.name}”${count === 0 ? "" : ` and its ${tasksText(count)}`}`;
    // Project.tsx asks for all of them once somebody else is to see it.
    const tasks = [...current.tasks, ...current.done];
    if (tasks.length < count) throw new ConvexError("The Tasks did not load yet. Try again in a moment");
    const will = { ...current, shownTo: typed.shownTo };
    const question = askBeforeShowing(members, what, current, will, leavingText(members, tasks, current, will));
    return question === null || window.confirm(question);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    try {
      if (!agree()) return;
      const fields = {
        name: typed.name.trim(),
        color: typed.color,
        sections: sections.map(({ id, title }) => ({ ...(id && opened && { id }), name: title.trim() })),
      };
      change({ saving: true, error: null });
      // The version the form opened with, so a change made while it is open is
      // refused rather than overwritten; and as many Tasks as the question named.
      const { status } = opened
        ? await edit({ projectId: opened._id, version: opened.version, ...fields, ...(isShownAnew && current && { shownTo: typed.shownTo, tasks: current.openCount + current.doneCount }) })
        : await add({ ...fields, shownTo: typed.shownTo });
      close();
      onDone(status === "proposed" ? "Sent to a Parent as a Proposal." : opened ? "Saved." : `“${fields.name}” was added.`);
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A Project could not be saved");
      change({ saving: false, error: userMessage(err) });
    }
  }

  function cancel() {
    if (unsaved && !window.confirm("Leave this without saving what you wrote?")) return;
    close();
  }

  const title = opened ? "Change a Project" : "New Project";
  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
      </div>
      <form onSubmit={submit} autoComplete="off" aria-label={title} className="card form gap-4">
        {form.loads > 0 && <LoadedCurrent key={form.loads} changed={changed} />}
        {kept && <p role="status" className="form-msg status-msg lost-msg">You wrote this and did not save it yet.</p>}
        <label className="field">
          <span>Name</span>
          <input required autoComplete="off" value={typed.name} onChange={(e) => type({ name: e.target.value })} readOnly={saving} className="input" />
        </label>
        <div className="field-row">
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
          <label className="field">
            <span>
              Color <ProjectDot calendar={typed} />
            </span>
            <select value={typed.color} onChange={(e) => type({ color: e.target.value as ProjectColor })} disabled={saving} className="select">
              {PROJECT_COLORS.map((color) => (
                <option key={color} value={color}>
                  {COLOR_NAMES[color]}
                </option>
              ))}
            </select>
          </label>
        </div>
        {mayChoose && <p className="meta">Whoever sees the Project sees every Task in it.</p>}
        <LineFields legend="Sections (optional)" one="section" value={typed.sections} onChange={(sections) => type({ sections })} disabled={saving} canMove />
        {losesSection && <p className="meta">The Tasks of a section that you remove stay in the Project.</p>}
        {gone ? (
          <div className="card warn">
            <p role="alert" className="meta">
              <strong className="row-title">You can no longer open this Project.</strong> What you wrote is still here: make it a new Project, without the Tasks, or cancel.
            </p>
            <button type="button" onClick={makeNew} className="btn btn-secondary btn-block">
              Make it a new Project
            </button>
          </div>
        ) : (
          <SaveProblem what="Project" changed={changed} pending={saving} error={error} onLoad={() => current && load(current)}>
            {current && (
              <dl className="kv">
                <Fact name="Name">{current.name}</Fact>
                <Fact name="Seen by">{seenText({ shownTo: current.shownTo, project: current }, viewer)}</Fact>
                <Fact name="Color">{COLOR_NAMES[current.color as ProjectColor] ?? "Another one"}</Fact>
                <Fact name="Sections">{current.sections.map(({ name }) => name).join(", ") || "None"}</Fact>
              </dl>
            )}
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

// Where the form of another Project holds something, one form at a time.
export function useOtherProject(whose: string): string | null {
  const { form, unsaved } = useOpenProject();
  return form !== null && unsaved && form.whose !== whose ? form.whose : null;
}

export const pathOfProjectForm = (whose: string | undefined) => (whose === "new" ? "/tasks/projects" : `/tasks/project/${whose}`);

export function OtherProject({ whose }: { whose: string }) {
  return (
    <div className="card warn">
      <p className="meta">You wrote something about another Project and did not save it yet. Save or cancel that one first.</p>
      <Link to={pathOfProjectForm(whose)} className="btn btn-secondary btn-block">
        Go back to it
      </Link>
    </div>
  );
}
