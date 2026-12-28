import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { MAX_IN_TEMPLATE, type TaskShownTo } from "../../convex/lib/taskRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { NamesLost, useMembers } from "../design/familyNames";
import { NoConnection } from "../design/healthUi";
import { userMessage } from "../lib/errors";
import { newKey } from "../lib/newKey";
import { askBeforeShowing, inWords, seenChoices, seenText, tasksText } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import { LineFields, type TypedLine } from "./LineFields";
import { SubmitButton } from "./openForm";
import type { Project } from "./openProject";
import { choicesFor, LOOSE, partsOf, pickedOf, useKept, useOpenTemplate, type Kept, type Template, type TypedTemplate } from "./openTemplate";
import { ShortList } from "./ShortList";
import { Fact } from "./TaskFacts";

// The two forms of a Project Template: a Project that is saved as one, and a change
// of one. What is typed lives above the page (openTemplate.tsx).

const ofSections = (count: number) => (count === 1 ? "1 section" : `${count} sections`);
export const holdsText = ({ taskCount, sections }: Pick<Template, "taskCount" | "sections">) => [tasksText(taskCount), ...(sections.length > 0 ? [ofSections(sections.length)] : [])].join(" · ");

type FrameProps = { title: string; name: string; button: string; isGone?: boolean; waits: boolean; disabled?: boolean; onSubmit: () => Promise<string | null>; onDone: (message: string) => void; children: ReactNode };

// What both have: the name, the buttons, and what comes of them. `onSubmit` saves and
// gives the news, or nothing when the Member said no to its question.
function Frame({ title, name, button, isGone = false, waits, disabled = false, onSubmit, onDone, children }: FrameProps) {
  const { form, unsaved, change, close } = useOpenTemplate();
  const { typed, saving } = form!;
  // Opened a moment ago, or shown again to a Member who had left it.
  const [kept] = useState(unsaved);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || waits || disabled) return;
    try {
      const news = await onSubmit();
      if (news === null) return;
      close();
      onDone(news);
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A template could not be saved");
      change({ saving: false, error: userMessage(err) });
    }
  }
  function cancel() {
    if (unsaved && !window.confirm("Leave this without saving what you wrote?")) return;
    close();
  }

  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
      </div>
      <form onSubmit={submit} autoComplete="off" aria-label={title} className="card form gap-4">
        {kept && <p role="status" className="form-msg status-msg lost-msg">You wrote this and did not save it yet.</p>}
        <label className="field">
          <span>{name}</span>
          <input required autoComplete="off" value={typed.name} onChange={(e) => change({ typed: { ...typed, name: e.target.value, key: "" } })} readOnly={saving} className="input" />
        </label>
        {children}
        <NoConnection saving={saving} />
        <div className="btn-row">
          {!isGone && <SubmitButton saving={saving} waits={waits} disabled={disabled}>{button}</SubmitButton>}
          <button type="button" disabled={saving} onClick={cancel} className="btn btn-secondary btn-lg">
            Cancel
          </button>
        </div>
      </form>
    </>
  );
}

function WhoSees({ choices, value, onChange, disabled }: { choices: ReturnType<typeof seenChoices>; value: TaskShownTo; onChange: (shownTo: TaskShownTo) => void; disabled: boolean }) {
  return (
    <label className="field">
      <span>Who sees it</span>
      <select value={value} onChange={(e) => onChange(e.target.value as TaskShownTo)} disabled={disabled} className="select">
        {choices.map(([to, name]) => (
          <option key={to} value={to}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

// `project` is the Project as it is now, and an Error once this Member may no longer
// open it.
export function SaveTemplateForm({ viewer, project, onDone }: { viewer: Doc<"members">; project: Project | Error | undefined; onDone: (message: string) => void }) {
  const { form, change } = useOpenTemplate();
  const { typed, saving, error } = form!;
  const { members, isLost } = useMembers();
  const save = useMutation(api.projectTemplates.save);
  // The one that was here, while the next answer is on its way.
  const last = useRef<Project>(undefined);
  if (project && !(project instanceof Error)) last.current = project;
  const isGone = project instanceof ConvexError && !saving;
  const now = last.current;
  const choices = now ? choicesFor(viewer, members ?? [], now) : [];
  const shownTo = pickedOf(choices, typed.shownTo);
  const { withDone } = typed;
  const kept = useKept(now?._id, withDone);
  const isNothing = kept !== undefined && !(kept instanceof Error) && kept.tasks.length === 0 && now?.sections.length === 0;

  async function submit(): Promise<string> {
    if (!now) throw new ConvexError("The Project could not load. Try again in a moment");
    // The same press, sent again after an answer got lost, saves no second one.
    const key = typed.key || newKey();
    change({ typed: { ...typed, key }, saving: true, error: null });
    const name = typed.name.trim();
    await save({ projectId: now._id, key, name, shownTo, withDone, timeZone: deviceTimeZone() });
    return `Saved as the template “${name}”. A new Project can start from it.`;
  }

  return (
    <Frame
      title="Save as a template"
      name="Name of the template"
      button="Save"
      isGone={isGone}
      waits={(!members && !isLost) || (now ? kept === undefined : project === undefined)}
      disabled={isNothing || kept instanceof Error || isLost}
      onSubmit={submit}
      onDone={onDone}
    >
      {now && !isGone && (
        <>
          {choices.length > 0 && <WhoSees choices={choices} value={shownTo} onChange={(shownTo) => change({ typed: { ...typed, shownTo, key: "" } })} disabled={saving} />}
          {now.doneCount > 0 && (
            <label className="check">
              <input type="checkbox" checked={withDone} onChange={(e) => change({ typed: { ...typed, withDone: e.target.checked, key: "" } })} disabled={saving} />
              Also the {now.doneCount.toLocaleString("en-US")} done {now.doneCount === 1 ? "one" : "ones"}
            </label>
          )}
          {isLost && <NamesLost stops="So nothing can be saved as a template now." />}
          <WhatIsKept kept={kept} project={now} />
        </>
      )}
      {isGone && (
        <p role="alert" className="form-msg alert-msg">
          {/* With a key it was sent, and nobody knows what came of it. */}
          You can no longer open this Project{typed.key === "" ? ", so no template can be made of it." : ". Look on the page of Projects whether the template was saved."}
        </p>
      )}
      {!isGone && error && <p role="alert" className="form-msg alert-msg">{error}</p>}
    </Frame>
  );
}

// How many Tasks go in, which ones, and how many do not.
function WhatIsKept({ kept, project: { sections } }: { kept: Kept | Error | undefined; project: Project }) {
  if (kept instanceof Error) return <p role="alert" className="form-msg alert-msg">What goes in could not load, so nothing can be saved yet. Try again in a moment.</p>;
  const { tasks = [], repeats = 0, tooMany = 0 } = kept ?? {};
  const parts = [...(tasks.length > 0 ? [tasksText(tasks.length)] : []), ...(sections.length > 0 ? [ofSections(sections.length)] : [])];
  const isOne = tasks.length + sections.length === 1;
  return (
    <>
      <p role="status" className="row-title">
        {!kept ? "Looking at what goes in…" : parts.length === 0 ? "Nothing goes in, so there is nothing to save." : `${inWords(parts)} ${isOne ? "goes" : "go"} in.`}
      </p>
      {repeats + tooMany > 0 && (
        <ul aria-label="Not in it" className="bullets">
          {repeats > 0 && <li>{repeats === 1 ? "1 done one is" : `${repeats.toLocaleString("en-US")} done ones are`} left out, because a Task that repeats goes in once.</li>}
          {tooMany > 0 && (
            <li>
              {tasksText(tooMany)} {tooMany === 1 ? "has" : "have"} no room, because a template holds at most {MAX_IN_TEMPLATE}. The open ones go in first, then the ones that were done last.
            </li>
          )}
        </ul>
      )}
      <ShortList label="What goes in" rows={tasks.map(({ _id, title, sectionId }) => ({ key: _id, title, meta: sections.find(({ id }) => id === sectionId)?.name }))} />
      <p className="meta">
        {tasks.length > 0 && "Each Task keeps its notes, its subtasks and its place, and nothing in it is ticked. "}Left out: who does a Task, its day and how it repeats.
      </p>
      <p className="meta">It is a copy. What changes in the Project later changes nothing in it, and it stays when the Project is deleted.</p>
    </>
  );
}

// `live` is the template as it is now, and an Error once it is deleted or this Member
// may no longer open it.
export function ChangeTemplateForm({ viewer, live, onDone }: { viewer: Doc<"members">; live: Template | Error | undefined; onDone: (message: string) => void }) {
  const { form, change, load } = useOpenTemplate();
  const { typed, start, saving, error, loads } = form!;
  const opened = form!.opened!;
  const { members, isLost } = useMembers();
  const save = useMutation(api.projectTemplates.change);
  const current = live && !(live instanceof Error) ? live : opened;
  const changed = current.version !== opened.version;
  const isGone = live instanceof ConvexError && !saving;
  const type = (what: Partial<TypedTemplate>) => change({ typed: { ...typed, ...what } });

  const ofChild = opened.ownerRole === "child" && opened.ownerId !== viewer._id;
  const isShownAnew = typed.shownTo !== start.shownTo;
  const isStuck = isLost && isShownAnew;
  const lists = [
    { key: LOOSE, legend: typed.sections.length === 0 ? "Tasks" : "Tasks in no section" },
    ...typed.sections.map(({ key, title }, i) => ({ key, legend: title.trim() === "" ? `Tasks in section ${i + 1}` : `Tasks in “${title.trim()}”` })),
  ];

  // The Tasks of a section that is removed stay, in no section.
  function setSections(sections: TypedLine[]) {
    const gone = typed.sections.filter(({ key }) => !sections.some((line) => line.key === key));
    const tasks = Object.fromEntries(sections.map(({ key }) => [key, typed.tasks[key] ?? []]));
    type({ sections, tasks: { ...tasks, [LOOSE]: [LOOSE, ...gone.map(({ key }) => key)].flatMap((key) => typed.tasks[key] ?? []) } });
  }

  function agree(): boolean {
    if (!isShownAnew) return true;
    if (!members) return false;
    const what = `the template “${current.name}”${current.taskCount === 0 ? "" : ` and its ${tasksText(current.taskCount)}`}`;
    const question = askBeforeShowing(members, what, current, { ...current, shownTo: typed.shownTo });
    return question === null || window.confirm(question);
  }

  async function submit(): Promise<string | null> {
    if (!agree()) return null;
    // What has no words is not kept. The Tasks of a section without a name stay.
    const lines = (key: string) => (typed.tasks[key] ?? []).filter(({ title }) => title.trim() !== "").map(({ id, title }) => ({ ...(id && { id }), title: title.trim() }));
    const [named, nameless] = [typed.sections.filter(({ title }) => title.trim() !== ""), typed.sections.filter(({ title }) => title.trim() === "")];
    change({ saving: true, error: null });
    await save({
      templateId: opened._id,
      version: opened.version,
      name: typed.name.trim(),
      ...(isShownAnew && { shownTo: typed.shownTo }),
      tasks: [LOOSE, ...nameless.map(({ key }) => key)].flatMap(lines),
      sections: named.map(({ key, id, title }) => ({ ...(id && { id }), name: title.trim(), tasks: lines(key) })),
    });
    return "Saved.";
  }

  return (
    <Frame title="Change a template" name="Name" button="Save" isGone={isGone} waits={isShownAnew && !members && !isLost} disabled={isStuck} onSubmit={submit} onDone={onDone}>
      {loads > 0 && <LoadedCurrent key={loads} changed={changed} />}
      {opened.mayChooseWhoSees && <WhoSees choices={seenChoices(ofChild ? "child" : viewer.role, ofChild ? opened.owner?.name : undefined)} value={typed.shownTo} onChange={(shownTo) => type({ shownTo })} disabled={saving} />}
      {isStuck && <NamesLost stops="So you cannot change who sees this template now." />}
      {/* No row says who wrote it, so nobody is asked before the Child shows it. */}
      {ofChild && opened.owner && <p className="meta">{opened.owner.name} can show this template to others, with what you write in it.</p>}
      <LineFields legend="Sections (optional)" one="section" value={typed.sections} onChange={setSections} disabled={saving} canMove />
      {lists.map(({ key, legend }) => (
        <LineFields
          key={key}
          legend={legend}
          one="Task"
          value={typed.tasks[key] ?? []}
          onChange={(lines) => type({ tasks: { ...typed.tasks, [key]: lines } })}
          disabled={saving}
          canMove
        />
      ))}
      <p className="meta">Each Task keeps its notes and its subtasks. To change those, start a Project from the template, change them there and save that one as a template.</p>
      <p className="meta">Projects that were made from this template stay as they are.</p>
      {isGone ? (
        <p role="alert" className="form-msg alert-msg">You can no longer open this template, so what you wrote cannot be saved.</p>
      ) : (
        <SaveProblem what="template" changed={changed} pending={saving} error={error} onLoad={() => load(current)}>
          <dl className="kv">
            <Fact name="Name">{current.name}</Fact>
            <Fact name="Seen by">{seenText({ shownTo: current.shownTo, project: current }, viewer)}</Fact>
            {partsOf(current).map(({ id, name, tasks }) => (
              <Fact key={id} name={name}>
                {tasks.map(({ title }) => title).join(", ") || "No Tasks"}
              </Fact>
            ))}
          </dl>
        </SaveProblem>
      )}
    </Frame>
  );
}
