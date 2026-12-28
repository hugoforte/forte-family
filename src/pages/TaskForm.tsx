import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { isSeenByNoMore, MAX_TASK_NOTES, sameAudience, whoSees, type ShownTask, type TaskShownTo } from "../../convex/lib/taskRules";
import { LoadedCurrent, SaveProblem } from "../design/changedSince";
import { NamesLost, UnnamedOption, useMembers } from "../design/familyNames";
import { NoConnection } from "../design/healthUi";
import { userMessage } from "../lib/errors";
import { askBeforeShowing, dueOf, seenChoices, seenText, sendTold } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import { LineFields } from "./LineFields";
import { SubmitButton } from "./openForm";
import { useOpenTask, type Task, type TypedTask } from "./openTask";
import type { ProjectRow } from "./openProject";
import { RepeatFields, repeatsOf } from "./RepeatFields";
import { SectionSelect } from "./SectionSelect";
import { TaskFacts } from "./TaskFacts";

// From here on the form says how long the notes are.
const NEARLY = MAX_TASK_NOTES - 200;

const PROJECTS: RequestForQueries = { projects: { query: api.projects.list, args: {} } };

export const shownOf = (task: Task): ShownTask => task.project ?? { ownerId: task.owner?._id ?? "", ownerRole: task.ownerRole, shownTo: task.shownTo };

// The Projects that this Member can put the Task in: whoever added it sees it
// there, and only who says who sees the Task takes it to where others do.
function projectsFor(task: Task | null, projects: ProjectRow[], members: Pick<Doc<"members">, "_id" | "role">[]): ProjectRow[] {
  if (task === null) return projects;
  const owner = members.filter((m) => m._id === task.owner?._id);
  return projects.filter((project) => whoSees(owner, project).length === owner.length && (task.mayChooseWhoSees || sameAudience(members, shownOf(task), project)));
}

// The form of a Task on its page. What is typed lives above the page
// (openTask.tsx). `live` is the Task as it is now, and an Error once it is
// deleted or this Member may no longer open it, which are not told apart.
export function TaskForm({ viewer, live, onDone }: { viewer: Doc<"members">; live: Task | Error | undefined; onDone: (message: string) => void }) {
  const { form: open, unsaved, change, makeNew, load, close } = useOpenTask();
  const form = open!;
  const { opened, typed, saving, error } = form;
  const { members, isLost } = useMembers();
  // Not useQuery, which throws: the rest of the Task can still be changed.
  const answer = useQueries(PROJECTS).projects as FunctionReturnType<typeof api.projects.list> | Error | undefined;
  const add = useMutation(api.tasks.add);
  const edit = useMutation(api.tasks.change);
  const zone = deviceTimeZone();
  const hint = useId();
  const isChild = viewer.role === "child";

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

  const type = (what: Partial<TypedTask>) => change({ typed: { ...typed, ...what } });

  const wasFor = opened?.assignee?._id ?? "";
  const isForOther = typed.assigneeId !== "" && typed.assigneeId !== viewer._id;
  const asks = isChild && (opened?.change === "propose" || (isForOther && typed.assigneeId !== wasFor));
  const mayChoose = opened === null || opened.mayChooseWhoSees;
  const ofChild = opened?.ownerRole === "child" && opened.owner?._id !== viewer._id;
  const choices = seenChoices(ofChild ? "child" : viewer.role, ofChild ? opened.owner?.name : undefined);

  // The one that it is in is there to pick also when it is finished.
  const own = opened && current?.project;
  const all = (members || !opened) && answer && !(answer instanceof Error) ? answer.projects : undefined;
  const projects = [...(own ? [own] : []), ...projectsFor(opened && current, all ?? [], members ?? []).filter(({ _id }) => _id !== own?._id)];
  const project = projects.find(({ _id }) => _id === typed.projectId);
  const isProjectGone = typed.projectId !== "" && !project;

  // A Task that goes to another Project is seen by others from then on, and so is
  // what is typed when others see its own Project since the form opened. The button
  // waits for all that is asked then.
  const isShownAnew = opened !== null && current !== null && (typed.projectId !== (current.project?._id ?? "") || current.project?.shownTo !== opened.project?.shownTo);
  const waits = (isProjectGone && answer === undefined) || ((isProjectGone || isShownAnew) && !members && !isLost);
  // In no Project it is shown as "Who sees it" says, which asks nothing more. Without the
  // names it is shown to nobody new all the same.
  const isShownToMore = opened !== null && current !== null && !isShownAnew && !current.project && !isSeenByNoMore([], { ...shownOf(current), shownTo: typed.shownTo }, shownOf(current));
  const isStuck = isLost && (isShownAnew || isShownToMore);

  // Why it cannot be saved like this, and what is asked first.
  function agree(): boolean {
    if (isProjectGone) throw new ConvexError(all ? "You can no longer put it in that Project. Pick another one" : "The Projects could not load. Try again in a moment");
    if (!isShownAnew) return true;
    if (!members) return false;
    const question = askBeforeShowing(members, "this Task", shownOf(current), project ?? { ...shownOf({ ...current, project: undefined }), shownTo: typed.shownTo }, "", shownOf(opened));
    return question === null || window.confirm(question);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || waits || isStuck) return;
    try {
      if (!agree()) return;
      const fields = {
        title: typed.title.trim(),
        ...(typed.assigneeId && { assigneeId: typed.assigneeId }),
        ...dueOf(typed, zone, opened ?? undefined),
        ...(typed.notes.trim() && { notes: typed.notes.trim() }),
        subtasks: typed.subtasks.filter(({ title }) => title.trim() !== "").map(({ id, title }) => ({ ...(id && opened && { id }), title: title.trim() })),
        // With who sees the Project as the page says it: once that is not so any
        // more, nothing is saved.
        ...(project && { projectId: project._id, ...(typed.sectionId && { sectionId: typed.sectionId }) }),
      };
      const shownTo = project ? (project.shownTo as TaskShownTo) : typed.shownTo;
      const repeats = repeatsOf(typed, zone, opened);
      if (repeats && fields.dueDay === undefined) throw new ConvexError("A Task that repeats needs a due day");
      const isAsBefore = (repeats?.every ?? null) === (opened?.repeats?.every ?? null) && repeats?.from === opened?.repeats?.from;
      change({ saving: true, error: null });
      // The version the form opened with, so a change made while it is open is
      // refused rather than overwritten.
      const saved = opened
        ? await sendTold(heading, (told) => edit({ taskId: opened._id, version: opened.version, ...(opened.project && !project && { projectId: null }), ...fields, ...((project || mayChoose) && { shownTo }), ...(!isAsBefore && { repeats }), ...told }))
        : await add({ ...fields, shownTo, ...(repeats && { repeats }) });
      if (!saved) return change({ saving: false });
      close();
      onDone(saved.status === "proposed" ? "Sent to a Parent as a Proposal." : opened ? "Saved." : "Added as a new Task.");
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A Task could not be saved");
      change({ saving: false, error: userMessage(err) });
    }
  }

  function cancel() {
    if (unsaved && !window.confirm("Leave this without saving what you wrote?")) return;
    close();
  }

  const title = opened ? "Change a Task" : "Add a Task";
  const length = typed.notes.trim().length;
  // Someone who left the Family since, or whose name is not here yet.
  const known = [...(members ?? []), ...(opened?.assignee && !members?.some((m) => m._id === wasFor) ? [opened.assignee] : [])];
  // In a Project nobody can be given a Task that they would not see.
  const seers = project && whoSees(members ?? [], project);
  const others = known.filter((m) => m._id !== viewer._id && (!seers || seers.some(({ _id }) => _id === m._id) || m._id === typed.assigneeId));
  return (
    <>
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
      </div>
      <form onSubmit={submit} autoComplete="off" aria-label={title} className="card form gap-4">
        {form.loads > 0 && <LoadedCurrent key={form.loads} changed={changed} />}
        {kept && <p role="status" className="form-msg status-msg lost-msg">You wrote this and did not save it yet.</p>}
        <label className="field">
          <span>Task</span>
          <input required autoComplete="off" value={typed.title} onChange={(e) => type({ title: e.target.value })} readOnly={saving} className="input" />
        </label>
        {(projects.length > 0 || isProjectGone) && (
          <div className="field-row">
            <label className="field">
              <span>Project</span>
              <select value={typed.projectId} onChange={(e) => type({ projectId: e.target.value, sectionId: "" })} disabled={saving} className="select">
                {(mayChoose || !own) && <option value="">None</option>}
                {projects.map(({ _id, name }) => (
                  <option key={_id} value={_id}>
                    {name}
                  </option>
                ))}
                {isProjectGone && (all ? <option value={typed.projectId}>One that is gone</option> : <UnnamedOption id={typed.projectId} isLost={isLost} />)}
              </select>
            </label>
            <SectionSelect sections={project?.sections ?? []} value={typed.sectionId} onChange={(sectionId) => type({ sectionId })} disabled={saving} />
          </div>
        )}
        <div className="field-row">
          <label className="field">
            <span>For</span>
            <select value={typed.assigneeId} onChange={(e) => type({ assigneeId: e.target.value })} disabled={saving} className="select">
              <option value={viewer._id}>Me</option>
              <option value="">Anyone</option>
              {others.map((m) => (
                <option key={m._id} value={m._id}>
                  {m.name}
                </option>
              ))}
              {!members && isForOther && typed.assigneeId !== wasFor && <UnnamedOption id={typed.assigneeId} isLost={isLost} />}
            </select>
          </label>
          {mayChoose && !typed.projectId && (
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
        </div>
        {isLost && <NamesLost stops={isStuck && "So you cannot change who sees this Task now."} />}
        {project && <p className="meta">Seen by: {seenText({ shownTo: project.shownTo, project }, viewer)}, as its whole Project.</p>}
        <div className="field-row">
          <label className="field">
            <span>Due (optional)</span>
            <input type="date" value={typed.day} onChange={(e) => type({ day: e.target.value })} readOnly={saving} className="input" />
          </label>
          <label className="field">
            <span>At (optional)</span>
            <input type="time" value={typed.time} onChange={(e) => type({ time: e.target.value })} readOnly={saving} className="input" />
          </label>
        </div>
        {!opened?.isDone && <RepeatFields typed={typed} opened={opened} onChange={type} disabled={saving} />}
        <LineFields legend="Subtasks" one="subtask" value={typed.subtasks} onChange={(subtasks) => type({ subtasks })} disabled={saving} />
        <div className="flex flex-col gap-2">
          <label className="field">
            <span>Notes</span>
            <textarea rows={4} autoComplete="off" value={typed.notes} onChange={(e) => type({ notes: e.target.value })} readOnly={saving} aria-describedby={length > NEARLY ? hint : undefined} className="textarea" />
          </label>
          {/* It counts, and never cuts off what is typed or pasted: that would lose it without a word. */}
          {length > NEARLY && (
            <p id={hint} className="meta">
              {length.toLocaleString("en-US")} of {MAX_TASK_NOTES.toLocaleString("en-US")} characters.
            </p>
          )}
        </div>
        {gone ? (
          <div className="card warn">
            <p role="alert" className="meta">
              <strong className="row-title">You can no longer open this Task.</strong> What you wrote is still here: add it as a new Task, or cancel.
            </p>
            <button type="button" onClick={makeNew} className="btn btn-secondary btn-block">
              Make it a new Task
            </button>
          </div>
        ) : (
          <>
            {opened?.repeats && current?.isDone && (
              <div className="card warn">
                <p role="alert" className="meta">
                  <strong className="row-title">Somebody finished this one meanwhile.</strong> The next one is there already, and does not get what you write here. Cancel, then change the next one.
                </p>
              </div>
            )}
            <SaveProblem what="Task" changed={changed} pending={saving} error={error} onLoad={() => current && load(current)}>
              {current && <TaskFacts task={current} viewer={viewer} withTitle />}
            </SaveProblem>
          </>
        )}
        <NoConnection saving={saving} />
        <div className="btn-row">
          {!gone && (
            <SubmitButton saving={saving} waits={waits} disabled={isStuck}>{asks ? "Send to a Parent" : opened ? "Save" : "Add"}</SubmitButton>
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
