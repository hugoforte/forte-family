import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { userMessage } from "../lib/errors";
import { failureWords } from "../lib/eventWrites";
import { addressOfEvent } from "./openEventChange";
import { useSent, useShowAsked, useShowWeek, type Sent } from "./sentWrites";

// The Events that this Member asked the app, or a Parent, to delete since the app was
// opened. Each is on its way for some seconds, whatever page is shown, so it is kept above
// the pages.

// day: the first one it is on here, whose week is shown afterwards.
type Deletion = { eventId: string; day: number; isAsking: boolean; error?: string } & Sent;
type Deletions = { all: Deletion[]; put: (deletion: Deletion) => void };

const Context = createContext<Deletions | null>(null);
const useDeletions = (): Deletions => {
  const deletions = useContext(Context);
  if (!deletions) throw new Error("The deletion of an Event needs its provider above it");
  return deletions;
};

export function EventDeletesProvider({ children }: { children: ReactNode }) {
  const [all, setAll] = useState<Deletion[]>([]);
  const value = useMemo((): Deletions => ({ all, put: (deletion) => setAll((now) => [...now.filter(({ eventId }) => eventId !== deletion.eventId), deletion]) }), [all]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

// The deletion of one Event: how it stands, why it was not done, and how to ask for it.
export function useDeletion(eventId: string) {
  const { all, put } = useDeletions();
  const remove = useMutation(api.calendar.remove);
  const tryAgain = useMutation(api.calendar.tryAgain);
  const own = all.find((deletion) => deletion.eventId === eventId);
  const { stands, reason } = useSent(own?.changeId);

  async function ask(before: Deletion, send: () => Promise<Sent>) {
    put({ ...before, isAsking: true, error: undefined });
    try {
      const { changeId, proposalId } = await send();
      put({ ...before, isAsking: false, error: undefined, changeId, proposalId });
    } catch (err) {
      put({ ...before, isAsking: false, error: userMessage(err) });
    }
  }
  return {
    isSending: own?.isAsking === true || stands === "waiting",
    isNotKnown: own?.isAsking !== true && stands === "notKnown",
    isDone: stands === "sent",
    error: own?.error ?? (stands === "failed" ? failureWords("delete", reason) : undefined),
    // isWish: a Parent is asked for it.
    start: (version: string, day: number, isWish: boolean) => void ask({ eventId, day, isAsking: true }, () => remove({ eventId, version, ...(isWish && { ask: true }) })),
    startAgain: () => own?.changeId !== undefined && void ask(own, () => tryAgain({ changeId: own.changeId! })),
  };
}

// Shows the week that an Event was in, once it is gone, or the question to a Parent, to
// whoever still looks at its page.
export function WatchEventDeletes() {
  return useDeletions().all.map((deletion) => <Watch key={deletion.eventId} deletion={deletion} />);
}

function Watch({ deletion: { eventId, day, changeId, proposalId } }: { deletion: Deletion }) {
  const { stands } = useSent(changeId);
  const { pathname } = useLocation();
  const [showWeek, showAsked] = [useShowWeek(), useShowAsked()];
  useEffect(() => {
    if (pathname !== addressOfEvent(eventId)) return;
    if (proposalId !== undefined) showAsked();
    else if (stands === "sent") showWeek(day, "deleted");
  }, [stands, proposalId]);
  return null;
}
