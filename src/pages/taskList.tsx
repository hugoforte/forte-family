import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Whose } from "../../convex/lib/taskAccess";
import { TASK_SHOWN_TO, type TaskShownTo } from "../../convex/lib/taskRules";
import type { Message } from "../design/changedSince";
import type { Unsaved } from "./openForm";

// What a Member picked and typed on the pages of Tasks: which list, how long, and
// on each page a new Task that is not added yet. It is kept above the pages, in
// the memory of this page alone (openForm.tsx), so that a look at another page
// loses none of it.

// assigneeId is "" for Anyone, and absent until somebody is picked. shownTo is
// absent until it is picked, too. sectionId is of a Project's page.
export type NewTask = { title: string; assigneeId?: string; day: string; shownTo?: TaskShownTo; sectionId?: string };
const NOTHING: NewTask = { title: "", day: "" };

export const FIRST_SHOWN = 50;

// One page, by its address: its new Task, and what came of the last change there.
type OnPage = { typed: NewTask; isSending: boolean; error: string | null; message: Message | null };
const EMPTY: OnPage = { typed: NOTHING, isSending: false, error: null, message: null };

// How the page of a Project shows its Tasks: one choice for all Projects. It is not
// in the address, which a Member could share: it is theirs, on this device.
export const PROJECT_VIEWS = ["list", "board"] as const;
export type ProjectView = (typeof PROJECT_VIEWS)[number];

// `view` is absent until it is picked here.
type Shown = { whose: Whose; limit: number; view?: ProjectView; pages: Readonly<Record<string, OnPage>> };
type TaskList = Shown & Unsaved & { pathnames: string[]; put: (change: Partial<Omit<Shown, "pages">>) => void; putOn: (pathname: string, change: (now: OnPage) => Partial<OnPage>) => void };

const START: Shown = { whose: "mine", limit: FIRST_SHOWN, pages: {} };
const Context = createContext<TaskList | null>(null);

export function useTaskList(): TaskList {
  const list = useContext(Context);
  if (!list) throw new Error("The list of Tasks needs its provider above it");
  return list;
}

// What one page holds, and the ways to change it, which stay the same from render
// to render.
export function useTaskPage(pathname: string) {
  const { pages, putOn } = useTaskList();
  const ways = useMemo(
    () => ({
      put: (change: Partial<OnPage>) => putOn(pathname, () => change),
      type: (typed: Partial<NewTask>) => putOn(pathname, (now) => ({ typed: { ...now.typed, ...typed } })),
      // Who sees the next one stays as it was picked for this one, and its section.
      added: (message: Message) => putOn(pathname, ({ typed: { shownTo, sectionId } }) => ({ ...EMPTY, typed: { ...NOTHING, shownTo, sectionId }, message })),
    }),
    [pathname, putOn],
  );
  return { ...(pages[pathname] ?? EMPTY), ...ways };
}

export function useProjectView(memberId: string): [ProjectView, (view: ProjectView) => void] {
  const { view, put } = useTaskList();
  const kept = useMemo(() => lastView(memberId), [memberId]);
  return [
    view ?? kept,
    (picked) => {
      put({ view: picked });
      rememberView(memberId, picked);
    },
  ];
}

// Nothing where there is no list.
export const useUnsavedNewTask = (): (Unsaved & { pathnames: string[] }) | null => useContext(Context);

export function TaskListProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(START);
  const pathnames = useMemo(() => Object.keys(shown.pages).filter((pathname) => shown.pages[pathname].typed.title.trim() !== ""), [shown.pages]);
  const unsaved = pathnames.length > 0;
  useEffect(() => {
    if (!unsaved) return;
    // Closing the tab or loading it anew: the browser asks in its own words.
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [unsaved]);
  const ways = useMemo(
    (): Pick<TaskList, "put" | "putOn" | "close"> => ({
      put: (change) => setShown((now) => ({ ...now, ...change })),
      putOn: (pathname, change) =>
        setShown((now) => {
          const page = now.pages[pathname] ?? EMPTY;
          return { ...now, pages: { ...now.pages, [pathname]: { ...page, ...change(page) } } };
        }),
      close: () => setShown((now) => ({ ...now, pages: {} })),
    }),
    [],
  );
  const value = useMemo((): TaskList => ({ ...shown, ...ways, unsaved, pathnames }), [shown, ways, unsaved, pathnames]);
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

// --- How this Member last looked at a Project on this device. -------------------

const viewKeyOf = (memberId: string) => `ff-project-view:${memberId}`;

function rememberView(memberId: string, view: ProjectView): void {
  try {
    localStorage.setItem(viewKeyOf(memberId), view);
  } catch {
    // It holds until the page is loaded anew.
  }
}

function lastView(memberId: string): ProjectView {
  try {
    const kept = localStorage.getItem(viewKeyOf(memberId));
    return PROJECT_VIEWS.find((view) => view === kept) ?? "list";
  } catch {
    return "list";
  }
}
