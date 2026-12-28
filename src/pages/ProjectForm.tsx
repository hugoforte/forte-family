import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { PROJECT_COLORS, type ProjectColor, type TaskShownTo } from "../../convex/lib/taskRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { NamesLost, useMembers } from "../design/familyNames";
import { NoConnection } from "../design/healthUi";
import { ProjectDot } from "../design/tasksUi";
import { userMessage } from "../lib/errors";
import { newKey } from "../lib/newKey";
import { askBeforeShowing, COLOR_NAMES, inWords, leavingText, seenChoices, seenText, sendTold, tasksText } from "../lib/tasks";
import { LineFields } from "./LineFields";
import { OtherForm, SubmitButton } from "./openForm";
import { toldOf, useOpenProject, type Project, type TypedProject } from "./openProject";
import { choicesFor, pickedOf, startsAt, useTemplates, type TemplateRow } from "./openTemplate";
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
  const { members, isLost } = useMembers();
  const add = useMutation(api.projects.add);
  const edit = useMutation(api.projects.change);
  const start = useMutation(api.projectTemplates.start);
  const templates = useTemplates(opened === null);
  const template = opened === null ? templates?.find(({ _id }) => _id === typed.templateId) : undefined;
  const isFrom = opened === null && typed.templateId !== "";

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

  const type = (what: Partial<TypedProject>) => change({ typed: { ...typed, key: "", ...what } });
  function startFrom(templateId: string) {
    const from = templates?.find(({ _id }) => _id === templateId);
    type({ templateId, ...(from && { shownTo: startsAt(viewer, from, typed.shownTo) }) });
  }

  const mayChoose = opened === null || opened.mayChooseWhoSees;
  const ofChild = opened?.ownerRole === "child" && opened.ownerId !== viewer._id;
  const all = seenChoices(ofChild ? "child" : viewer.role, ofChild ? opened.owner?.name : undefined);
  // It starts with nobody who does not see its template.
  const choices = template ? choicesFor(viewer, members ?? [], template) : all;
  const shownTo = pickedOf(choices, typed.shownTo);
  const isShownAnew = opened !== null && typed.shownTo !== form.start.shownTo;
  const asks = opened === null ? asksToAdd : opened.change === "propose" || (isShownAnew && opened.show === "propose");
  // One without a name is not kept.
  const sections = typed.sections.filter(({ title }) => title.trim() !== "");
  const losesSection = opened !== null && opened.sections.some(({ id }) => !sections.some((line) => line.id === id));

  // The button waits for what a new one is made of, and for all that the question
  // below names and counts: Project.tsx asks for every Task once somebody else is to
  // see it.
  const count = current ? current.openCount + current.doneCount : 0;
  const tasks = current ? [...current.tasks, ...current.done] : [];
  const waitsForStart = isFrom && !templates;
  const waitsForQuestion = isShownAnew && tasks.length < count && !(live instanceof Error);
  const waits = ((isFrom || isShownAnew) && !members && !isLost) || waitsForStart || waitsForQuestion;
  const isStuck = isLost && (isFrom || isShownAnew);

  // What is asked first: the Project takes its Tasks along when others see it.
  function agree(): boolean {
    if (!isShownAnew || !current) return true;
    if (!members) return false;
    const what = `“${current.name}”${count === 0 ? "" : ` and its ${tasksText(count)}`}`;
    if (tasks.length < count) throw new ConvexError("The Tasks could not load. Try again in a moment");
    const will = { ...current, shownTo: typed.shownTo };
    const question = askBeforeShowing(members, what, current, will, leavingText(members, tasks, current, will));
    return question === null || window.confirm(question);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || waits || isStuck) return;
    try {
      if (!agree()) return;
      // A press that was sent before is sent again also without its template: only the
      // backend knows by the key whether it added the Project before the answer got
      // lost. If it did not, it says that the template is gone.
      if (isFrom && !template && typed.key === "") throw new ConvexError("You can no longer open that template. Start from another one, or from nothing");
      const fields = {
        name: typed.name.trim(),
        color: typed.color,
        sections: sections.map(({ id, title }) => ({ ...(id && opened && { id }), name: title.trim() })),
      };
      // The same press, sent again after an answer got lost, starts no second one.
      const key = typed.key || newKey();
      change({ typed: { ...typed, key }, saving: true, error: null });
      // The version the form opened with, so a change made while it is open is
      // refused rather than overwritten; and the Tasks that the question was about.
      const saved = opened
        ? await sendTold(heading, (told) => edit({ projectId: opened._id, version: opened.version, ...fields, ...(isShownAnew && current && { shownTo: typed.shownTo, ...toldOf(current), words: current.words }), ...told }))
        : isFrom
          ? await start({ templateId: typed.templateId, version: template?.version ?? 1, key, name: fields.name, color: fields.color, shownTo })
          : await add({ ...fields, shownTo });
      if (!saved) return change({ saving: false });
      close();
      onDone(saved.status === "proposed" ? "Sent to a Parent as a Proposal." : opened ? "Saved." : `“${fields.name}” was added.`);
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
        {opened === null && (isFrom || (templates && templates.length > 0)) && <StartFrom templates={templates} value={typed.templateId} onChange={startFrom} disabled={saving} />}
        <label className="field">
          <span>Name</span>
          <input required autoComplete="off" value={typed.name} onChange={(e) => type({ name: e.target.value })} readOnly={saving} className="input" />
        </label>
        <div className="field-row">
          {mayChoose && (
            <label className="field">
              <span>Who sees it</span>
              <select value={shownTo} onChange={(e) => type({ shownTo: e.target.value as TaskShownTo })} disabled={saving} className="select">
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
        {mayChoose && (
          <p className="meta">
            Whoever sees the Project sees every Task in it.{choices.length < all.length && " Not everyone sees this template, so the Project starts with nobody who does not."}
          </p>
        )}
        {isStuck && <NamesLost stops={isFrom ? "So a Project cannot start from a template now." : "So you cannot change who sees this Project now."} />}
        {!isFrom && <LineFields legend="Sections (optional)" one="section" value={typed.sections} onChange={(sections) => type({ sections })} disabled={saving} canMove />}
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
          {!gone && <SubmitButton saving={saving} waits={waits} disabled={isStuck}>{asks ? "Send to a Parent" : opened ? "Save" : "Add"}</SubmitButton>}
          <button type="button" disabled={saving} onClick={cancel} className="btn btn-secondary btn-lg">
            Cancel
          </button>
        </div>
        {asks && <p className="meta">A Parent looks at it first. Nothing changes until a Parent says yes.</p>}
      </form>
    </>
  );
}

// What a new Project starts from, and what it gets of that.
function StartFrom({ templates: loaded, value, onChange, disabled }: { templates: TemplateRow[] | undefined; value: string; onChange: (templateId: string) => void; disabled: boolean }) {
  const templates = loaded ?? [];
  const template = templates.find(({ _id }) => _id === value);
  const sections = template?.sections.map(({ name }) => name) ?? [];
  const parts = template && [...(template.taskCount > 0 ? [tasksText(template.taskCount)] : []), ...(sections.length > 0 ? [`the ${sections.length === 1 ? "section" : "sections"} ${inWords(sections)}`] : [])];
  return (
    <>
      <label className="field">
        <span>Start from</span>
        <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className="select">
          <option value="">Nothing</option>
          {value !== "" && !template && <option value={value}>{loaded ? "A template that is not here" : "Loading…"}</option>}
          {templates.map(({ _id, name }) => (
            <option key={_id} value={_id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {template && (
        <p className="meta">
          It gets {inWords(parts!)}.{template.taskCount > 0 && ` ${template.taskCount === 1 ? "The Task is" : "The Tasks are"} for Anyone and without a date.`}
        </p>
      )}
    </>
  );
}

// Where the form of another Project holds something, one form at a time.
export function useOtherProject(whose: string): string | null {
  const { form, unsaved } = useOpenProject();
  return form !== null && unsaved && form.whose !== whose ? form.whose : null;
}

export const pathOfProjectForm = (whose: string | undefined) => (whose === "new" ? "/tasks/projects" : `/tasks/project/${whose}`);

export const OtherProject = ({ whose }: { whose: string }) => <OtherForm what="Project" to={pathOfProjectForm(whose)} />;
