import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Doc } from "../../convex/_generated/dataModel";
import { useNow } from "../design/notices";
import { ProjectDot } from "../design/tasksUi";
import { dueText, isLate, nextDue, repeatsText, seenText } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import type { Task } from "./openTask";

export const you = (member: { _id: string; name: string } | undefined, viewer: Doc<"members">) => (member?._id === viewer._id ? "You" : member?.name);

// What a Task says of itself: on its page, and with all its words in a form whose
// Task was changed meanwhile.
export function TaskFacts({ task, viewer, withTitle = false }: { task: Task; viewer: Doc<"members">; withTitle?: boolean }) {
  const now = useNow();
  const zone = deviceTimeZone();
  const due = dueText(task, now, zone);
  const toCome = task.repeats && nextDue(task.repeats, task, now, "done");
  const { project } = task;
  const section = project?.sections.find(({ id }) => id === task.sectionId);
  return (
    <dl className="kv">
      {withTitle && <Fact name="Task">{task.title}</Fact>}
      {project && (
        <Fact name="Project">
          <ProjectDot calendar={project} /> <span dir="auto">{project.name}</span>
        </Fact>
      )}
      {section && <Fact name="Section">{section.name}</Fact>}
      <Fact name="For">{you(task.assignee, viewer) ?? "Anyone"}</Fact>
      <Fact name="Due">
        {due || "No date"}
        {!task.isDone && isLate(task, now, zone) && " (late)"}
      </Fact>
      {task.repeats && <Fact name="Repeats">{repeatsText(task.repeats)}</Fact>}
      {task.repeats && <Fact name="The next one">{toCome ? dueText(toCome, now, zone) : "None: there is no later day"}</Fact>}
      {!withTitle && task.next && (
        <Fact name="The next one">
          <Link to={`/tasks/task/${task.next._id}`} className="text-link">
            {dueText(task.next, now, zone)}
          </Link>
        </Fact>
      )}
      <Fact name="Seen by">{seenText(task, viewer)}</Fact>
      {!withTitle && task.owner && <Fact name="Added by">{you(task.owner, viewer)}</Fact>}
      {withTitle && task.subtasks.length > 0 && <Fact name="Subtasks">{task.subtasks.map(({ title }) => title).join(", ")}</Fact>}
      {withTitle && task.notes && (
        <Fact name="Notes">
          <span dir="auto" className="event-text">
            {task.notes}
          </span>
        </Fact>
      )}
    </dl>
  );
}

export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}
