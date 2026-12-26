import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Unsaved } from "./openForm";

// The changes of Doses that are not saved: on their way, or failed and not made
// again since. They are kept above the pages, because one can still be on its
// way, or fail, while the Member looks at another page. Without them a sign-out
// would lose a mark without a word, and the Dose might be given twice.

// `stands` is what the row of the Dose said then.
type Change = { stands: string; isRunning: boolean };
type DoseChanges = Unsaved & {
  changes: ReadonlyMap<string, Change>;
  // One change for each Dose, by its name (medicationId, and when it was due).
  put: (dose: string, change: Change | null) => void;
};

const none: DoseChanges = { changes: new Map(), unsaved: false, put: () => {}, close: () => {} };
const Context = createContext(none);
export const useDoseChanges = (): DoseChanges => useContext(Context);

export function DoseChangesProvider({ children }: { children: ReactNode }) {
  const [changes, setChanges] = useState(none.changes);
  const value = useMemo(
    (): DoseChanges => ({
      changes,
      unsaved: changes.size > 0,
      put: (dose, change) =>
        setChanges((now) => {
          const others = [...now].filter(([other]) => other !== dose);
          return new Map(change ? [...others, [dose, change]] : others);
        }),
      close: () => setChanges(none.changes),
    }),
    [changes],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

// For the row of a Dose. A change that failed is about what the row said then:
// once it says something else, there is nothing left to do again.
export function useChangeOf(dose: string, stands: string): (change: Change | null) => void {
  const { changes, put } = useDoseChanges();
  const change = changes.get(dose);
  const isPast = change !== undefined && !change.isRunning && change.stands !== stands;
  useEffect(() => {
    if (isPast) put(dose, null);
  }, [isPast, put, dose]);
  return (next) => put(dose, next);
}
