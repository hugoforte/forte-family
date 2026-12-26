import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import type { Unsaved } from "./openForm";

// The changes of Doses that are not saved: on their way, or failed and not made
// again since. They are kept above the pages, because one can still be on its
// way, or fail, while the Member looks at another page. Without them a sign-out
// would lose a mark without a word, and the Dose might be given twice.

// Where the Member made it. The state of the address says whose Health it was.
export type Place = { pathname: string; state?: unknown };
// `undoes` is the mark that it takes back, by its name, and nothing for a new
// mark. One that failed says why in `problem`, or with `isTooLate` that another
// one was made just before it.
type Change = { undoes?: string; isRunning: boolean; problem?: string; isTooLate?: boolean };
type DoseChanges = Unsaved & {
  changes: ReadonlyMap<string, Change & { place: Place }>;
  // One change for each Dose, by its name: medicationId and when it was due. For
  // those taken as needed the page of Medications has one row for all of them,
  // by medicationId, and the page of past Doses one for each, by its mark.
  put: (dose: string, change: (Change & { place: Place }) | null) => void;
  // Forgets this one change, and not one that took its place meanwhile.
  forget: (dose: string, change: Change) => void;
};

const none: DoseChanges = { changes: new Map(), unsaved: false, put: () => {}, forget: () => {}, close: () => {} };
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
          // What takes the same mark back is the same change, tried again.
          const isAgain = ({ undoes }: Change) => undoes !== undefined && undoes === change?.undoes;
          const others = [...now].filter(([other, made]) => other !== dose && !isAgain(made));
          return new Map(change ? [...others, [dose, change]] : others);
        }),
      forget: (dose, change) => setChanges((now) => (now.get(dose) === change ? new Map([...now].filter(([other]) => other !== dose)) : now)),
      close: () => setChanges(none.changes),
    }),
    [changes],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

// For the row of a Dose. `marks` are those that stand now, by their names. A
// change that failed is past once they say what it would have: the mark to take
// back is gone, or the Dose is marked. With `takesMore`, a mark says nothing of
// another one that failed: a Dose taken as needed is one of many. The change is
// also that of a row that is new because the Member left the page and came
// back, or that has another name on the other page: it takes back a mark that
// stands here and is one of `canGoBack`, those that this row can take back. One
// that is on its way comes first.
export function useChangeOf(dose: string, marks: string[], takesMore: boolean, canGoBack = marks): { change: Change | undefined; keep: (change: Change | null) => void } {
  const { changes, put, forget } = useDoseChanges();
  const { pathname, state } = useLocation();
  const own = changes.get(dose);
  const isMade = own?.undoes === undefined ? !takesMore && marks.length > 0 : !marks.includes(own.undoes);
  const past = own && !own.isRunning && isMade ? own : undefined;
  const ofOtherPage = [...changes.values()].filter((change) => change !== own && change.undoes !== undefined && canGoBack.includes(change.undoes));
  const all = own && !past ? [own, ...ofOtherPage] : ofOtherPage;
  useEffect(() => {
    if (past) forget(dose, past);
  }, [past, forget, dose]);
  return { change: all.find(({ isRunning }) => isRunning) ?? all[0], keep: (next) => put(dose, next && { ...next, place: { pathname, state } }) };
}
