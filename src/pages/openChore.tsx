import { dueIn } from "../../convex/lib/taskRules";
import { deviceTimeZone, toDateInput, toLocalInput } from "../lib/time";
import { openForm } from "./openForm";
import type { Task } from "./openTask";

// The form that makes a Task a Chore (MakeChore.tsx), while it is open. `whose` is the
// Task whose page has it.

// As the fields have them.
export type TypedChore = { title: string; points: string; due: string };

// The moment that a Chore is due, for the field: it always has a time.
const EVENING = "T18:00";
function dueOfTask(task: Task): string {
  const due = dueIn(task, deviceTimeZone());
  if (!due) return "";
  return due.at === undefined ? `${toDateInput(due.day)}${EVENING}` : toLocalInput(due.at);
}

export const {
  Provider: OpenChoreProvider,
  useOpen: useOpenChore,
  useUnsaved: useUnsavedChore,
} = openForm<Task, TypedChore>({
  typedOf: (task) => (task ? { title: task.title, points: "", due: dueOfTask(task) } : { title: "", points: "", due: "" }),
  isSame: (a, b) => a.title === b.title && a.points === b.points && a.due === b.due,
});
