import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { TASK_SHOWN_TO, type TaskShownTo } from "../../convex/lib/taskRules";
import { typedDue, type TypedDue } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import { openForm } from "./openForm";

// The form of a Task that is open. `whose` is the Task whose page has it, also
// once it goes on as a new one.

export type Task = FunctionReturnType<typeof api.tasks.task>;
// `key` holds a line in its place on the page; one that is new has no id yet.
export type TypedSubtask = { key: string; id?: string; title: string };
// assigneeId is "" for Anyone.
export type TypedTask = TypedDue & { title: string; assigneeId: string; shownTo: TaskShownTo; notes: string; subtasks: TypedSubtask[] };

// One that this page does not know is seen by its Owner alone, and so it stays.
// "The Parents" is no choice for a Child's: they see it either way.
function choiceOf({ shownTo, ownerRole }: Task): TaskShownTo {
  const known = TASK_SHOWN_TO.find((to) => to === shownTo) ?? "owner";
  return known === "parents" && ownerRole === "child" ? "owner" : known;
}

const wordsOf = (subtasks: TypedSubtask[]) => subtasks.filter(({ id, title }) => id !== undefined || title.trim() !== "").map(({ id, title }) => [id, title]);
const asText = ({ subtasks, ...typed }: TypedTask) => JSON.stringify([typed.title, typed.assigneeId, typed.day, typed.time, typed.shownTo, typed.notes, wordsOf(subtasks)]);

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
          shownTo: choiceOf(task),
          notes: task.notes ?? "",
          subtasks: task.subtasks.map(({ id, title }) => ({ key: id, id, title })),
        }
      : { title: "", assigneeId: "", day: "", time: "", shownTo: "owner", notes: "", subtasks: [] },
  // A line that was added and left empty is nothing to lose.
  isSame: (a, b) => asText(a) === asText(b),
});
