import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

// A form that is open, and what is typed in it: that of a Visit
// (openVisit.tsx), of a Medication (openMedication.tsx), of a report
// (openDocument.tsx), of a Task (openTask.tsx), of the Chore that it becomes
// (openChore.tsx), of a Project (openProject.tsx), of a Project Template
// (openTemplate.tsx), of an Item (openItem.tsx), of a Recipe
// (openRecipe.tsx) and of a Note (openNote.tsx). A tap on a tab
// or the back button does not lose it: it is kept above the pages, and its own
// page shows it again. It is kept in the memory of this page alone, never in the
// browser's storage or history (ADR-0012): a sign-out, here or in another tab,
// takes it away.

export type Form<Opened, Typed> = {
  whose: string;
  // The record as the form opened with it, and nothing for a new one.
  opened: Opened | null;
  // What its button says in data-opens, which gets the focus back.
  opener: string;
  // What was in it when it opened, and what is in it now.
  start: Typed;
  typed: Typed;
  // How often it was started again from the record as it is now.
  loads: number;
  // Opened to write what came of a Visit.
  toNote: boolean;
  saving: boolean;
  error: string | null;
};

// What the frame around the pages needs, to ask before a sign-out.
export type Unsaved = {
  // Whether closing it would lose something.
  unsaved: boolean;
  close: () => void;
};

export type OpenForm<Opened, Typed> = Unsaved & {
  form: Form<Opened, Typed> | null;
  // Leaves a form that would lose something as it is: the page shows that one.
  open: (whose: string, opened: Opened | null, how?: { toNote?: boolean; start?: Typed; opener?: string }) => void;
  change: (change: Partial<Pick<Form<Opened, Typed>, "whose" | "typed" | "saving" | "error">>) => void;
  // What came of sending the form that opened with this very record: it closes, or it says
  // what is wrong. Another one that was opened since is left alone.
  settle: (opened: Opened, error: string | null) => void;
  // Goes on as a new record, with what is typed.
  makeNew: () => void;
  // Starts it again from the record as it is now.
  load: (opened: Opened, start?: Typed) => void;
};

// The form on the page of its record. One with nothing typed in it closes when the
// Member leaves the page; one that holds something waits for them. `view` goes
// around the page without the form: the button that opened it gets the focus back
// once it closes.
export function useFormOnPage<Opened, Typed>({ form, unsaved, close }: OpenForm<Opened, Typed>, whose: string) {
  const isHere = form?.whose === whose;
  const leave = useRef(() => {});
  useEffect(() => {
    leave.current = () => {
      if (isHere && !unsaved && !form.saving) close();
    };
  });
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
      // React takes a page away and puts it back at once in development.
      queueMicrotask(() => {
        if (!isShown.current) leave.current();
      });
    };
  }, []);

  const view = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  // After every render: the page can still be loading when the form closes. Whoever
  // went on elsewhere by then stays there.
  useLayoutEffect(() => {
    if (isHere) wasOpen.current = true;
    if (isHere || !wasOpen.current) return;
    const isFree = document.activeElement === document.body;
    if (isFree && !view.current) return;
    wasOpen.current = false;
    if (isFree) view.current?.querySelector<HTMLElement>("[data-opens]")?.focus();
  });
  return { isHere, isShown, view };
}

// The button that sends a form. While something that the form asks about or counts
// is still on its way it says so in its name, and the form sends nothing.
type SubmitProps = { saving?: boolean; waits?: boolean; disabled?: boolean; children: ReactNode };
export const SubmitButton = ({ saving = false, waits = false, disabled = false, children }: SubmitProps) => (
  <button type="submit" aria-disabled={saving || waits || disabled} className="btn btn-primary btn-lg">
    {saving ? "Saving…" : waits ? "Loading…" : children}
  </button>
);

// In the place of the button that opens a form, while that of another one holds
// something: one at a time.
export function OtherForm({ what, to }: { what: "Task" | "Project" | "template" | "Recipe" | "Note"; to: string }) {
  return (
    <div className="card warn">
      <p className="meta">You wrote something about another {what} and did not save it yet. Save or cancel that one first.</p>
      <Link to={to} className="btn btn-secondary btn-block">
        Go back to it
      </Link>
    </div>
  );
}

// `sendsAsItIs` for a form that makes something with nothing typed in it: once somebody sent
// it, it holds that until the answer is there, and what was wrong with it from then on.
type Kind<Opened, Typed> = { typedOf: (opened: Opened | null) => Typed; isSame: (a: Typed, b: Typed) => boolean; sendsAsItIs?: boolean };
export function openForm<Opened extends { _id: string }, Typed>({ typedOf, isSame, sendsAsItIs = false }: Kind<Opened, Typed>) {
  type Shown = Form<Opened, Typed>;
  const isUnsaved = ({ start, typed, saving, error }: Shown) => !isSame(start, typed) || (sendsAsItIs && (saving || error !== null));
  const Context = createContext<OpenForm<Opened, Typed> | null>(null);

  function useOpen(): OpenForm<Opened, Typed> {
    const open = useContext(Context);
    if (!open) throw new Error("A form needs its provider above it");
    return open;
  }

  // Nothing where no form can be open.
  const useUnsaved = (): (Unsaved & Pick<OpenForm<Opened, Typed>, "form">) | null => useContext(Context);

  function Provider({ children }: { children: ReactNode }) {
    const [form, setForm] = useState<Shown | null>(null);
    const unsaved = form !== null && isUnsaved(form);

    useEffect(() => {
      if (!unsaved) return;
      // Closing the tab or loading it anew: the browser asks in its own words.
      const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
      window.addEventListener("beforeunload", onUnload);
      return () => window.removeEventListener("beforeunload", onUnload);
    }, [unsaved]);

    const value = useMemo(
      (): OpenForm<Opened, Typed> => ({
        form,
        unsaved,
        open: (whose, opened, { toNote = false, start = typedOf(opened), opener = opened?._id ?? "new" } = {}) =>
          setForm((now) => (now && (now.saving || isUnsaved(now)) ? now : { whose, opened, opener, start, typed: start, loads: 0, toNote, saving: false, error: null })),
        change: (change) => setForm((now) => now && { ...now, ...change }),
        settle: (opened, error) => setForm((now) => (now?.opened !== opened ? now : error === null ? null : { ...now, saving: false, error })),
        makeNew: () => setForm((now) => now && { ...now, opened: null, opener: "new", start: typedOf(null), error: null }),
        load: (opened, start = typedOf(opened)) => setForm((now) => now && { ...now, opened, start, typed: start, loads: now.loads + 1, saving: false, error: null }),
        close: () => setForm(null),
      }),
      [form, unsaved],
    );
    return <Context.Provider value={value}>{children}</Context.Provider>;
  }

  return { Provider, useOpen, useUnsaved };
}
