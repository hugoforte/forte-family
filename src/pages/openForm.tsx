import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

// A form that is open, and what is typed in it: that of a Visit (openVisit.tsx), of
// a Medication (openMedication.tsx), of a report (openDocument.tsx), of a new
// Event (openEvent.tsx) and of one that is there (openEventChange.tsx). A tap on a tab
// or the back button does not lose it: it is kept above the pages, and its own page
// shows it again. It is kept in the memory of this page alone, never in the browser's
// storage or history (ADR-0012, ADR-0013): a sign-out, here or in another tab, takes it
// away.

export type Form<Opened, Typed> = {
  whose: string;
  // The record as the form opened with it, and nothing for a new one.
  opened: Opened | null;
  // What its button says in data-opens, which gets the focus back. For a new Event,
  // whether it has its times from a Visit (openEvent.tsx).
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
  // Goes on as a new record, with what is typed.
  makeNew: () => void;
  // Starts it again from the record as it is now.
  load: (opened: Opened, start?: Typed) => void;
};

export function openForm<Opened extends { _id: string }, Typed>({ typedOf, isSame }: { typedOf: (opened: Opened | null) => Typed; isSame: (a: Typed, b: Typed) => boolean }) {
  type Shown = Form<Opened, Typed>;
  const isUnsaved = ({ start, typed }: Shown) => !isSame(start, typed);
  const Context = createContext<OpenForm<Opened, Typed> | null>(null);

  function useOpen(): OpenForm<Opened, Typed> {
    const open = useContext(Context);
    if (!open) throw new Error("A form that waits needs its provider above it");
    return open;
  }

  // Nothing where no form can be open.
  const useUnsaved = (): OpenForm<Opened, Typed> | null => useContext(Context);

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
