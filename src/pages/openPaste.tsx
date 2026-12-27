import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { MAX_LINES_AT_ONCE, type Lines, type TaskShownTo } from "../../convex/lib/taskRules";
import { userMessage } from "../lib/errors";
import type { Unsaved } from "./openForm";

// A pasted list that is not brought in yet, and one that is on its way. Both are
// kept above the pages, in the memory of this page alone (openForm.tsx), so that a
// look at another page loses no line and stops nothing half way.

export const PASTE_PATH = "/tasks/import";

// projectId and sectionId are "" for none. shownTo counts only outside a Project,
// and starts at the caller alone for every list. `again` brings in what is there
// already, too, and with keepMarks a line stays as it is.
export type Pasted = { text: string; keepMarks: boolean; again: boolean; projectId: string; sectionId: string; shownTo: TaskShownTo };
const NOTHING: Pasted = { text: "", keepMarks: false, again: false, projectId: "", sectionId: "", shownTo: "owner" };

// Where the lines go, as the page said it when somebody pressed the button.
type Place = Pick<Lines, "again" | "shownTo" | "projectId" | "sectionId">;
// The lines that were on the preview, for how many more it had no room (`over`), how
// many of them the server read by now, and how many Tasks came of these. `problem` is
// why it stopped.
export type OnItsWay = { key: string; titles: string[]; over: number; place: Place; read: number; came: number; problem: string | null };
// What came of the last one, and for how many lines there was no room.
export type Arrived = Pick<OnItsWay, "came" | "read" | "over">;

type OpenPaste = Unsaved & {
  pasted: Pasted;
  type: (change: Partial<Pasted>) => void;
  sending: OnItsWay | null;
  arrived: Arrived | null;
  bringIn: (titles: string[], over: number, place: Place) => void;
  // After it stopped: with the next line that is not in, or not at all.
  goOn: () => void;
  stop: () => void;
  // The news of the last one is read.
  seen: () => void;
};
const Context = createContext<OpenPaste | null>(null);

export function useOpenPaste(): OpenPaste {
  const open = useContext(Context);
  if (!open) throw new Error("A pasted list needs its provider above it");
  return open;
}

// Nothing where there is no list.
export const useUnsavedPaste = (): Unsaved | null => useContext(Context);

export function OpenPasteProvider({ children }: { children: ReactNode }) {
  const [pasted, setPasted] = useState(NOTHING);
  const [sending, setSending] = useState<OnItsWay | null>(null);
  const [arrived, setArrived] = useState<Arrived | null>(null);
  const bringIn = useMutation(api.taskImports.bringIn);
  // The one that is on its way, so that a second tap sends nothing, and an answer to
  // one that was let go of changes nothing.
  const onItsWay = useRef<string | null>(null);
  // Also while it is on its way: the text goes once all of it is in.
  const unsaved = pasted.text.trim() !== "";

  useEffect(() => {
    if (!unsaved) return;
    // Closing the tab or loading it anew: the browser asks in its own words.
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [unsaved]);
  // Signed out: the rest is not sent as whoever signs in next.
  useEffect(() => () => void (onItsWay.current = null), []);

  const ways = useMemo(() => {
    const letGo = () => {
      onItsWay.current = null;
      setSending(null);
    };
    // The list stays in the field, where the preview has what is in by now as there
    // already.
    const keepTheRest = () => setPasted((now) => ({ ...now, again: false }));
    // One part after another: each waits for its answer, also without a connection.
    async function send(list: OnItsWay): Promise<void> {
      const { key, titles, place } = list;
      if (onItsWay.current !== null) return;
      onItsWay.current = key;
      let now = { ...list, problem: null };
      let isFull = false;
      setSending(now);
      try {
        while (now.read < titles.length && !isFull) {
          const part = titles.slice(now.read, now.read + MAX_LINES_AT_ONCE);
          const answer = await bringIn({ key, from: now.read, total: titles.length, titles: part, ...place });
          if (onItsWay.current !== key) return;
          isFull = answer.isFull;
          now = { ...now, read: answer.read, came: answer.came };
          setSending(now);
        }
        const over = list.over + titles.length - now.read;
        letGo();
        if (over > 0) keepTheRest();
        else setPasted(NOTHING);
        setArrived({ came: now.came, read: now.read, over });
      } catch (err) {
        if (!(err instanceof ConvexError)) console.error("A list could not be brought in");
        if (onItsWay.current !== key) return;
        onItsWay.current = null;
        setSending({ ...now, problem: userMessage(err) });
      }
    }
    return {
      type: (change: Partial<Pasted>) => setPasted((now) => ({ ...now, ...change })),
      send,
      bringIn: (titles: string[], over: number, place: Place) => {
        setArrived(null);
        // Made up here, so that each line comes in once, however often it is sent.
        void send({ key: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`, titles, over, place, read: 0, came: 0, problem: null });
      },
      stop: () => {
        letGo();
        keepTheRest();
      },
      seen: () => setArrived(null),
      close: () => {
        letGo();
        setPasted(NOTHING);
      },
    };
  }, [bringIn]);

  const value = useMemo((): OpenPaste => {
    const { send, ...others } = ways;
    return { ...others, pasted, sending, arrived, unsaved, goOn: () => void (sending && send(sending)) };
  }, [pasted, sending, arrived, unsaved, ways]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
