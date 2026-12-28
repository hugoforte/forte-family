import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Whose } from "../../convex/lib/taskAccess";
import { userMessage } from "../lib/errors";
import { dueInSentence } from "../lib/tasks";
import { deviceTimeZone } from "../lib/time";
import type { Unsaved } from "./openForm";

// The ticks of Tasks that a Member just set. One shows at once, before it is
// saved, and its Task stays where it was, with "Undo", for a few seconds: nothing
// moves under a thumb, and a wrong tap is taken back in the same place. They are
// kept above the pages, because one can still be on its way, or fail, while the
// Member looks at another page.

export type TaskRow = FunctionReturnType<typeof api.tasks.list>["tasks"][number];

export const UNDO_MS = 6_000;
// The second tap of two in a hurry is not meant to take the first one back.
const DOUBLE_TAP_MS = 700;

// Which list: one of the two on the page of Tasks, or a Project, by its id.
export type ListName = Whose | (string & {});

// `row` is the Task as it was when it was ticked, on that list, and `stoodIn` the
// part of it. `doneAt` names the tick once it is saved, and only with it there is an
// Undo: without it somebody else set the tick, and to take that back would undo what
// they did.
export type Held = { row: TaskRow; list?: ListName; stoodIn: "open" | "done"; done: boolean; doneAt?: number; isRunning: boolean; at: number };
type HeldSubtask = { taskId: string; done: boolean; at: number };

type Ticks = Unsaved & {
  // The pages with one that is not saved yet, each where it was ticked.
  pathnames: string[];
  held: ReadonlyMap<string, Held>;
  subtasks: ReadonlyMap<string, HeldSubtask>;
  // One that was not saved, in words, until the next tick.
  problem: string | null;
  // What the last one did, for a screen reader.
  said: string;
  // With hasMoved, the row came under the finger that moment, and the tap does
  // not count.
  tick: (row: TaskRow, list?: ListName, hasMoved?: boolean) => void;
  undo: (taskId: string) => void;
  tickSubtask: (task: Pick<TaskRow, "_id" | "dueDay">, subtask: { id: string; title: string; done: boolean }) => void;
};

const Context = createContext<Ticks | null>(null);

export function useTicks(): Ticks {
  const ticks = useContext(Context);
  if (!ticks) throw new Error("Ticks need their provider above them");
  return ticks;
}
export const useUnsavedTicks = (): (Unsaved & { pathnames: string[] }) | null => useContext(Context);

const pathOf = (taskId: string, list?: ListName) => (list === undefined ? `/tasks/task/${taskId}` : list === "mine" || list === "everyone" ? "/tasks" : `/tasks/project/${list}`);

// Whether the keyboard is on the row of a Task, which must not go from under it.
const isInUse = (taskId: string) => {
  const at = document.activeElement;
  return at instanceof HTMLElement && at.closest<HTMLElement>("[data-task]")?.dataset.task === taskId && at.matches(":focus-visible");
};

type State = Pick<Ticks, "held" | "subtasks" | "problem" | "said">;
const NONE: State = { held: new Map(), subtasks: new Map(), problem: null, said: "" };

export function TicksProvider({ children }: { children: ReactNode }) {
  const send = useMutation(api.tasks.tick);
  const [state, setState] = useState(NONE);
  // The state as it is this moment, also for a tap before the next render.
  const now = useRef(NONE);
  // When each subtask was last tapped.
  const tapped = useRef(new Map<string, number>());
  const sending = useRef(send);
  sending.current = send;

  const value = useMemo((): Omit<Ticks, keyof State | "unsaved" | "pathnames"> => {
    const put = (change: Partial<State>) => {
      now.current = { ...now.current, ...change };
      setState(now.current);
    };
    const withOne = <T,>(map: ReadonlyMap<string, T>, key: string, one: T | null): ReadonlyMap<string, T> => {
      const next = new Map(map);
      if (one === null) next.delete(key);
      else next.set(key, one);
      return next;
    };
    const hold = (taskId: string, held: Held | null) => put({ held: withOne(now.current.held, taskId, held) });
    // Nothing leaves while the Member goes on ticking others. The last tap, or the last
    // tick that was saved: its time for Undo begins when there is one, however slow the
    // line is.
    let lastTick = 0;
    // A later tap on the same Task took its place.
    const isPast = (taskId: string, { at }: { at: number }) => now.current.held.get(taskId)?.at !== at;

    // What is not saved yet stays, and comes here again once it is.
    function lapse(taskId: string, change: Held) {
      const held = now.current.held.get(taskId);
      if (!held || isPast(taskId, change)) return;
      const rest = lastTick + (change.done ? UNDO_MS : DOUBLE_TAP_MS) - Date.now();
      if (rest > 0) setTimeout(() => lapse(taskId, change), rest);
      else if (isInUse(taskId)) setTimeout(() => lapse(taskId, change), 1000);
      else if (!held.isRunning) hold(taskId, null);
    }

    // What came of a change whose place a later one took is no news. `takesBack` names
    // the tick that an Undo is for.
    async function set(change: Held, takesBack?: number) {
      const taskId = change.row._id;
      lastTick = Date.now();
      put({ held: withOne(now.current.held, taskId, change), problem: null, said: `${change.row.title}: ${change.done ? "done" : "open again"}.` });
      // One that is open again stays for a moment too: the row that took its
      // place would get the second tap.
      setTimeout(() => lapse(taskId, change), change.done ? UNDO_MS : DOUBLE_TAP_MS);
      try {
        // With the day that was on the screen: with no connection this can arrive
        // after somebody skipped one that repeats, and is not for the next one.
        // Always, because somebody can let it repeat meanwhile too.
        const { status, next, doneAt } = await sending.current({ taskId, done: change.done, ...(change.done && { dueDay: change.row.dueDay }), ...(takesBack !== undefined && { doneAt: takesBack }) });
        const held = now.current.held.get(taskId);
        if (!held || isPast(taskId, change)) return;
        // Of one that repeats. When its tick is taken back and the next one is still
        // there, somebody did something with that.
        if (next) {
          const due = dueInSentence(next, Date.now(), deviceTimeZone());
          if (change.done) put({ said: `${change.row.title}: done. The next one is due ${due}.` });
          else put({ said: "", problem: `“${change.row.title}” is open again. The next one, due ${due}, stays too, because somebody changed it. That one repeats, and this one no longer does.` });
        }
        if (status === "proposed") {
          put({ said: "", problem: `“${change.row.title}” waits for a Parent's yes, as a Proposal.` });
          hold(taskId, null);
        } else {
          hold(taskId, { ...held, isRunning: false, doneAt });
          if (doneAt !== undefined) lastTick = Date.now();
          lapse(taskId, change);
        }
      } catch (err) {
        if (isPast(taskId, change)) return;
        put({ said: "", problem: `“${change.row.title}” is not saved as ${change.done ? "done" : "open"}. ${userMessage(err)}` });
        hold(taskId, null);
      }
    }

    // Two changes of one Task never have the same time, which tells them apart.
    const timeAfter = (was: { at: number } | undefined) => Math.max(Date.now(), (was?.at ?? 0) + 1);

    return {
      tick: (row, list, hasMoved = false) => {
        const was = now.current.held.get(row._id);
        if (was && Date.now() - was.at < DOUBLE_TAP_MS) return;
        if (hasMoved) {
          put({ said: "", problem: "The list changed just as you tapped, so that tap did not count. Look at it, then tap again." });
          return;
        }
        const done = !(was ? was.done : row.isDone);
        void set({ row, list: was ? was.list : list, stoodIn: was?.stoodIn ?? (row.isDone ? "done" : "open"), done, isRunning: true, at: timeAfter(was) });
      },
      undo: (taskId) => {
        const was = now.current.held.get(taskId);
        if (was?.doneAt !== undefined) void set({ ...was, done: false, doneAt: undefined, isRunning: true, at: timeAfter(was) }, was.doneAt);
      },
      tickSubtask: ({ _id: taskId, dueDay }, { id, title, done }) => {
        // A saved one is gone from here before the second tap comes.
        const lastTap = tapped.current.get(id) ?? 0;
        if (Date.now() - lastTap < DOUBLE_TAP_MS) return;
        const change = { taskId, done: !(now.current.subtasks.get(id)?.done ?? done), at: timeAfter({ at: lastTap }) };
        tapped.current.set(id, change.at);
        put({ subtasks: withOne(now.current.subtasks, id, change), problem: null, said: "" });
        const settle = () => {
          if (now.current.subtasks.get(id)?.at === change.at) put({ subtasks: withOne(now.current.subtasks, id, null) });
        };
        sending.current({ taskId, subtaskId: id, done: change.done, ...(change.done && { dueDay }) }).then(
          ({ status }) => {
            if (status === "proposed") put({ problem: `“${title}” waits for a Parent's yes, as a Proposal.` });
            settle();
          },
          (err: unknown) => {
            put({ problem: `“${title}” is not saved as ${change.done ? "done" : "open"}. ${userMessage(err)}` });
            settle();
          },
        );
      },
      close: () => put(NONE),
    };
  }, []);

  const all = useMemo((): Ticks => {
    const running = [...state.held.values()].filter(({ isRunning }) => isRunning);
    const pathnames = [...running.map(({ row, list }) => pathOf(row._id, list)), ...[...state.subtasks.values()].map(({ taskId }) => pathOf(taskId))];
    return { ...value, ...state, pathnames, unsaved: pathnames.length > 0 };
  }, [value, state]);
  return <Context.Provider value={all}>{children}</Context.Provider>;
}
