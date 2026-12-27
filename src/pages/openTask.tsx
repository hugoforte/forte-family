import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { TaskShownTo } from "../../convex/lib/taskRules";
import { typedDue, type TypedDue } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import type { TypedLine } from "./LineFields";
import { openForm } from "./openForm";
import { linesOf, shownChoiceOf } from "./openProject";

// The form of a Task that is open. `whose` is the Task whose page has it, also
// once it goes on as a new one.

export type Task = FunctionReturnType<typeof api.tasks.task>;
// assigneeId is "" for Anyone, projectId for none and sectionId for none. shownTo
// is what the Task says itself, and counts only outside a Project.
export type TypedTask = TypedDue & { title: string; assigneeId: string; projectId: string; sectionId: string; shownTo: TaskShownTo; notes: string; subtasks: TypedLine[] };

const asText = ({ subtasks, ...typed }: TypedTask) =>
  JSON.stringify([typed.title, typed.assigneeId, typed.day, typed.time, typed.projectId, typed.sectionId, typed.projectId ? "" : typed.shownTo, typed.notes, linesOf(subtasks)]);

export const {
  Provider: OpenTaskProvider,
  useOpen: useOpenTask,
  useUnsaved: useUnsavedTask,
} = openForm<Task, TypedTask>({
  typedOf: (task) =>
    task
      ? {
          title: task.title,
          assigneeId: task.assignee?._id ?? "",
          ...typedDue(task, deviceTimeZone()),
          projectId: task.project?._id ?? "",
          sectionId: task.project?.sections.some(({ id }) => id === task.sectionId) ? task.sectionId! : "",
          shownTo: shownChoiceOf(task),
          notes: task.notes ?? "",
          subtasks: task.subtasks.map(({ id, title }) => ({ key: id, id, title })),
        }
      : { title: "", assigneeId: "", day: "", time: "", projectId: "", sectionId: "", shownTo: "owner", notes: "", subtasks: [] },
  // A line that was added and left empty is nothing to lose.
  isSame: (a, b) => asText(a) === asText(b),
});
