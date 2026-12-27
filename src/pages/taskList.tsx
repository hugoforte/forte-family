import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Whose } from "../../convex/lib/taskAccess";
import { TASK_SHOWN_TO, type TaskShownTo } from "../../convex/lib/taskRules";
import type { Message } from "../design/changedSince";
import type { Unsaved } from "./openForm";

// What a Member picked and typed on the page of Tasks: which list, how long, and
// a new Task that is not added yet. It is kept above the pages, in the memory of
// this page alone (openForm.tsx), so that a look at another page loses none of it.

// assigneeId is "" for Anyone, and absent until somebody is picked. shownTo is
// absent until it is picked, too.
export type NewTask = { title: string; assigneeId?: string; day: string; shownTo?: TaskShownTo };
const NOTHING: NewTask = { title: "", day: "" };

export const FIRST_SHOWN = 50;

type Shown = { whose: Whose; limit: number; typed: NewTask; isSending: boolean; error: string | null; message: Message | null };
type TaskList = Shown & Unsaved & { put: (change: Partial<Shown>) => void; type: (typed: Partial<NewTask>) => void; added: (message: Message) => void };

const START: Shown = { whose: "mine", limit: FIRST_SHOWN, typed: NOTHING, isSending: false, error: null, message: null };
const Context = createContext<TaskList | null>(null);

export function useTaskList(): TaskList {
  const list = useContext(Context);
  if (!list) throw new Error("The list of Tasks needs its provider above it");
  return list;
}

// Nothing where there is no list.
export const useUnsavedNewTask = (): Unsaved | null => useContext(Context);

export function TaskListProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(START);
  const unsaved = shown.typed.title.trim() !== "";
  useEffect(() => {
    if (!unsaved) return;
    // Closing the tab or loading it anew: the browser asks in its own words.
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [unsaved]);
  const value = useMemo(
    (): TaskList => ({
      ...shown,
      unsaved,
      put: (change) => setShown((now) => ({ ...now, ...change })),
      type: (typed) => setShown((now) => ({ ...now, typed: { ...now.typed, ...typed } })),
      // Who sees the next one stays as it was picked for this one.
      added: (message) => setShown((now) => ({ ...now, typed: { ...NOTHING, shownTo: now.typed.shownTo }, isSending: false, error: null, message })),
      close: () => setShown((now) => ({ ...now, typed: NOTHING, isSending: false, error: null })),
    }),
    [shown, unsaved],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

// --- Who saw the last one that this Member added on this device. ----------------

// By the Member, so that nobody else who uses this device learns from the first
// choice that there are Private Tasks.
const keyOf = (memberId: string) => `ff-task-shown-to:${memberId}`;

export function rememberShownTo(memberId: string, shownTo: TaskShownTo): void {
  try {
    localStorage.setItem(keyOf(memberId), shownTo);
  } catch {
    // A browser that keeps nothing: the next one starts at Everyone.
  }
}

export function lastShownTo(memberId: string): TaskShownTo {
  try {
    const kept = localStorage.getItem(keyOf(memberId));
    return TASK_SHOWN_TO.find((to) => to === kept) ?? "everyone";
  } catch {
    return "everyone";
  }
}
