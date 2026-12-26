import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { toLocalInput } from "../lib/time";

// The form of a Visit that is open, and what is typed in it. A note can be
// long, so a tap on a tab or the back button does not lose it: it is kept
// above the pages, and the page of Visits shows it again. It is kept in the
// memory of this page alone, never in the browser's storage or history
// (ADR-0012): a sign-out, here or in another tab, takes it away.

export type Visit = FunctionReturnType<typeof api.health.visit>;
export type TypedVisit = { kind: string; with: string; when: string; note: string };
export type VisitForm = {
  whose: string;
  // The Visit as the form opened with it, and nothing for a new one.
  opened: Visit | null;
  typed: TypedVisit;
  // How often it was started again from the Visit as it is now.
  loads: number;
  // Opened to write what came of the Visit.
  toNote: boolean;
  saving: boolean;
  error: string | null;
};

const typedOf = (visit: Visit | null): TypedVisit =>
  visit ? { kind: visit.kind, with: visit.with, when: toLocalInput(visit.at), note: visit.note ?? "" } : { kind: "doctor", with: "", when: "", note: "" };

// Whether closing it would lose something.
function isUnsaved({ opened, typed }: VisitForm): boolean {
  const start = typedOf(opened);
  return typed.kind !== start.kind || typed.with !== start.with || typed.when !== start.when || typed.note !== start.note;
}

type OpenVisit = {
  form: VisitForm | null;
  unsaved: boolean;
  // Leaves a form that would lose something as it is: the page shows that one.
  open: (whose: string, visit: Visit | null, toNote?: boolean) => void;
  change: (change: Partial<Pick<VisitForm, "whose" | "opened" | "typed" | "saving" | "error">>) => void;
  // Starts it again from the Visit as it is now.
  load: (visit: Visit) => void;
  close: () => void;
};
const Context = createContext<OpenVisit | null>(null);

export function useOpenVisit(): OpenVisit {
  const open = useContext(Context);
  if (!open) throw new Error("useOpenVisit needs an OpenVisitProvider above it");
  return open;
}

// For the frame around the pages, which asks before a sign-out loses something.
export function useUnsavedVisit(): { unsaved: boolean; close: () => void } | null {
  return useContext(Context);
}

// Around the pages of a signed-in Member, so it goes with them.
export function OpenVisitProvider({ onUnsaved, children }: { onUnsaved?: (unsaved: boolean) => void; children: ReactNode }) {
  const [form, setForm] = useState<VisitForm | null>(null);
  const unsaved = form !== null && isUnsaved(form);

  useEffect(() => {
    if (!unsaved) return;
    // Closing the tab or loading it anew: the browser asks in its own words.
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [unsaved]);

  // Kept up to date above, where it outlives this: the session can end while
  // something is not saved, and all of this goes at once then.
  useEffect(() => onUnsaved?.(unsaved), [unsaved, onUnsaved]);

  const value = useMemo(
    (): OpenVisit => ({
      form,
      unsaved,
      open: (whose, visit, toNote = false) =>
        setForm((now) => (now && (now.saving || isUnsaved(now)) ? now : { whose, opened: visit, typed: typedOf(visit), loads: 0, toNote, saving: false, error: null })),
      change: (change) => setForm((now) => now && { ...now, ...change }),
      load: (visit) => setForm((now) => now && { ...now, opened: visit, typed: typedOf(visit), loads: now.loads + 1, error: null }),
      close: () => setForm(null),
    }),
    [form, unsaved],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
