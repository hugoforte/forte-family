import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { MoveTask } from "../../convex/lib/taskRules";
import { userMessage } from "../lib/errors";
import { afterMove, asAdded, NO_SECTION, sectionsOf } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import type { Project } from "./openProject";
import type { TaskRow } from "./taskTicks";

// The moves of Tasks on the board of one Project. One shows at once, before it is
// saved, and goes back when it is refused. What came of it is said in words too:
// for whoever does not see the board, and because a card that went to another
// column is often out of sight.

// To another section ("" is none), beside another Task, or both.
export type Place = { sectionId?: string; beside?: MoveTask["beside"] };
export type Moved = { text: string; isProblem: boolean };

const SAID_MS = 6_000;

export const inText = (name: string) => (name === NO_SECTION ? "in no section" : `in “${name}”`);

// Which one of how many in its section, as the page shows them.
function whereIs({ tasks, sections, orders }: Project, taskId: string, zone: string): string {
  const part = sectionsOf(asAdded(tasks), sections, zone, orders).find((one) => one.tasks.some(({ _id }) => _id === taskId));
  return part ? `${part.tasks.findIndex(({ _id }) => _id === taskId) + 1} of ${part.tasks.length} ${inText(part.name)}` : "";
}

export function useMoves(project: Project) {
  const send = useMutation(api.projects.moveTask).withOptimisticUpdate((store, move) => {
    // Of another Project it changes nothing: the Task is not in that one.
    for (const { args, value } of store.getAllQueries(api.projects.project)) {
      if (value) store.setQuery(api.projects.project, args, afterMove(value, move));
    }
  });
  const sort = useMutation(api.projects.sortByDay);
  const [moved, setMoved] = useState<Moved | null>(null);
  const [running, setRunning] = useState(0);

  // What did not come off stays until the next move.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  function say(text: string, isProblem = false) {
    clearTimeout(timer.current);
    setMoved({ text, isProblem });
    if (!isProblem) timer.current = setTimeout(() => setMoved(null), SAID_MS);
  }

  async function run(change: Promise<unknown>, problem: string): Promise<boolean> {
    setRunning((n) => n + 1);
    try {
      await change;
      return true;
    } catch (err) {
      say(`${problem} ${userMessage(err)}`, true);
      return false;
    } finally {
      setRunning((n) => n - 1);
    }
  }

  return {
    moved,
    isMoving: running > 0,
    move: async (row: TaskRow, { sectionId, beside }: Place): Promise<void> => {
      const move = { taskId: row._id, ...(sectionId !== undefined && { sectionId: sectionId || null }), ...(beside && { beside }), timeZone: deviceTimeZone() };
      say(`“${row.title}” moved: ${whereIs(afterMove(project, move), row._id, move.timeZone)}.`);
      await run(send({ projectId: project._id, ...move }), `“${row.title}” was not moved.`);
    },
    sortByDay: async ({ id, name }: { id: string; name: string }): Promise<void> => {
      const change = sort({ projectId: project._id, ...(id && { sectionId: id }) });
      if (await run(change, `The Tasks ${inText(name)} are not by due day.`)) say(`The Tasks ${inText(name)} are by due day again.`);
    },
  };
}
export type Moves = ReturnType<typeof useMoves>;

// What the last move did, in sight at the bottom of the screen: last on its page,
// as TickProblem is. Its words for a screen reader have a place that is always
// there, because one that comes with its words is not read.
export function MoveNews({ moved }: { moved: Moved | null }) {
  return (
    <>
      <p role="status" className="sr-only">{moved && !moved.isProblem && moved.text}</p>
      {moved && (
        <div className="tick-problem">
          {moved.isProblem ? (
            <p role="alert" className="form-msg alert-msg">{moved.text}</p>
          ) : (
            <p aria-hidden="true" className="form-msg status-msg">{moved.text}</p>
          )}
        </div>
      )}
    </>
  );
}
