import { useId, useRef, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { isOwnersAlone, whoSees, type TaskShownTo } from "../../convex/lib/taskRules";
import { NamesLost, UnnamedOption, useMembers, type Members } from "../design/familyNames";
import { userMessage } from "../lib/errors";
import { seenChoices, seenText } from "../lib/tasks";
import { fromDateInput } from "../lib/time";
import type { Project } from "./openProject";
import { SectionSelect } from "./SectionSelect";
import { lastShownTo, rememberShownTo, useTaskPage } from "./taskList";

type Props = {
  viewer: Doc<"members">;
  // Whether a Parent has to say yes to each one.
  asks: boolean;
  // The address of the page that it is on, where what is typed waits.
  pathname: string;
  // The Project that it goes into, or the list that shows it.
  into: { project: Project } | { list: "mine" | "everyone" };
};

// One line, and once something is typed in it what else a new Task needs: for
// whom, by when, and who sees it, before it is added. In a Project that is
// whoever sees the Project.
export function NewTaskForm({ viewer, asks, pathname, into }: Props) {
  const { typed, isSending, error, put, type, added } = useTaskPage(pathname);
  const { members, isLost } = useMembers();
  const add = useMutation(api.tasks.add);
  const form = useRef<HTMLFormElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const says = useId();
  const isChild = viewer.role === "child";
  const project = "project" in into ? into.project : undefined;
  const list = "list" in into ? into.list : undefined;

  const choices = seenChoices(viewer.role);
  const picked = typed.shownTo ?? lastShownTo(viewer._id);
  // One that is not offered, such as to a Member who is a Child now, is kept Private.
  const loose: TaskShownTo = choices.some(([value]) => value === picked) ? picked : "owner";
  // In a Project nobody can be given a Task that they would not see.
  const seers = project ? whoSees(members ?? [], project) : (members ?? []);
  const others = (members ?? []).filter((m) => m._id !== viewer._id && (seers.includes(m) || m._id === typed.assigneeId));
  // The names as they came last: for whom a new one is does not change when they go.
  const last = useRef<Members>(undefined);
  if (members) last.current = members;
  // On the own list a new one is one's own, as in a Project that nobody else sees;
  // elsewhere it is for Anyone. Before any name came, only a Private Project is known
  // to be seen by nobody else.
  const isAlone = project ? (last.current ? whoSees(last.current, project).length === 1 : isOwnersAlone(project)) : list === "mine";
  const assigneeId = typed.assigneeId ?? (isAlone ? viewer._id : "");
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
    if (project && typed.shownTo && typed.shownTo !== project.shownTo) {
      type({ shownTo: project.shownTo as TaskShownTo });
      put({ error: `Who sees this Project changed while you wrote. Seen by: ${seen}. Add it again if that is right.`, message: null });
      return;
    }
    put({ isSending: true, error: null, message: null });
    try {
      const dueDay = fromDateInput(typed.day);
      // With who sees the Project as the page says it: once that is not so any
      // more, the Task is not added.
      const place = project ? { projectId: project._id, ...(typed.sectionId && { sectionId: typed.sectionId }), shownTo: project.shownTo as TaskShownTo } : { shownTo: loose };
      const { status } = await add({ title: text, ...(assigneeId && { assigneeId }), ...(dueDay !== undefined && { dueDay }), ...place, subtasks: [] });
      if (!project) rememberShownTo(viewer._id, loose);
      const isHere = project !== undefined || (list === "mine" ? !isForOther : loose !== "owner");
      added(status === "proposed" ? "Sent to a Parent as a Proposal." : isHere ? `“${text}” was added.` : `“${text}” was added to ${list === "mine" ? "Everyone's" : "Mine"}.`);
      // For the next one, unless they went on elsewhere.
      if (document.activeElement === document.body || form.current?.contains(document.activeElement)) title.current?.focus();
    } catch (err) {
      if (!(err instanceof ConvexError)) console.error("A Task could not be added");
      put({ isSending: false, error: userMessage(err) });
    }
  }

  const isOpen = typed.title.trim() !== "" || isSending;
  const seen = project ? seenText(project, viewer) : choices.find(([value]) => value === loose)?.[1];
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
          // In a Project, with who sees it as the first letter is typed.
          onChange={(e) => type({ title: e.target.value, ...(project && !isOpen && { shownTo: project.shownTo as TaskShownTo }) })}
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
            Seen by: {seen}
          </span>
          <div className="field-row">
            {!project && (
              <label className="field">
                <span>Who sees it</span>
                <select value={loose} onChange={(e) => type({ shownTo: e.target.value as TaskShownTo })} disabled={isSending} className="select">
                  {choices.map(([value, name]) => (
                    <option key={value} value={value}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {project && <SectionSelect sections={project.sections} value={typed.sectionId ?? ""} onChange={(sectionId) => type({ sectionId })} disabled={isSending} />}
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
                {!members && isForOther && <UnnamedOption id={assigneeId} isLost={isLost} />}
              </select>
            </label>
            <label className="field">
              <span>Due (optional)</span>
              <input type="date" value={typed.day} onChange={(e) => type({ day: e.target.value })} readOnly={isSending} className="input" />
            </label>
          </div>
          {/* In a box of its own: a bar with an error in it stays over the list (parts.css),
              and this one lasts. */}
          {isLost && (
            <div>
              <NamesLost />
            </div>
          )}
          {project && (
            <p aria-hidden="true" className="meta">
              Seen by: {seen}
            </p>
          )}
          {asksParent && <p className="meta">A Parent looks at it first.</p>}
          {!isChild && !project && (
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
