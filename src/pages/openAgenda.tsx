import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { parseAgendaItem, type AgendaMove, type ShownTo } from "../../convex/lib/meetingRules";
import { userMessage } from "../lib/errors";
import { toTimeInput } from "../lib/meetings";
import { deviceTimeZone } from "../lib/time";
import { openForm, type Unsaved } from "./openForm";

// What the pages of Meetings share, above them: what a Member writes for the agenda, the
// change that is on its way, what came of the last one, and the two forms. So a look at
// another page loses nothing, and whoever closes this one or signs out is asked first. All
// of it is in the memory of this page alone.

export const MEETINGS_PATH = "/meetings";
export const MEETING_DAY_PATH = "/meetings/day";

export type Agenda = FunctionReturnType<typeof api.meetings.agenda>;
export type AgendaItem = Agenda["open"][number];
// With the list that it is in.
export type ListedItem = AgendaItem & { shownTo: ShownTo };
export type Days = NonNullable<Agenda["days"]>;
export type Ask = Agenda["asks"][number];

export const askedText = ({ kind, shownTo }: Pick<Ask, "kind" | "shownTo">): string =>
  `${{ add: "To add", change: "To change it to this", takeOff: "To take it off" }[kind]}${kind === "takeOff" ? "" : shownTo === "everyone" ? ", for everyone" : ", for the Parents first"}`;

// --- The forms. --------------------------------------------------------------------

// Who sees it is not in the form: each of its two buttons says that.
export const {
  Provider: OpenAgendaItemProvider,
  useOpen: useOpenAgendaItem,
  useUnsaved: useUnsavedAgendaItem,
} = openForm<ListedItem & { _id: string }, { text: string }>({
  typedOf: (item) => ({ text: item?.text ?? "" }),
  isSame: (a, b) => a.text.trim() === b.text.trim(),
});

// A new one goes by the clock of whoever sets it.
export type TypedDay = { weekday: string; time: string; timeZone: string };
export const {
  Provider: OpenDayProvider,
  useOpen: useOpenDay,
  useUnsaved: useUnsavedDay,
} = openForm<Days & { _id: string }, TypedDay>({
  typedOf: (days) => (days ? { weekday: String(days.weekday), time: toTimeInput(days.minutes), timeZone: days.timeZone } : { weekday: "0", time: "", timeZone: deviceTimeZone() }),
  isSame: (a, b) => a.weekday === b.weekday && a.time === b.time && a.timeZone === b.timeZone,
});

// --- What is written, and what is done. ----------------------------------------------

// How to take back the last thing done: to take off again what was just added, which the
// page finds by its words and who sees it, to put on again what was taken off, or to move
// one back.
export type Undo =
  | { how: "takeOff" | "add"; text: string; shownTo: ShownTo }
  | { how: "move"; key: string; version: number; deed: AgendaMove; news: string };

// `at` is the key of an Agenda Item, or the part of the page: what came of a change is
// said where it was pressed, as long as that is there.
type Said = { at: string; text: string };
type State = { typed: string; running: { at: string; what: string } | null; news: Said | null; problem: Said | null; undo: Undo | null };
const NONE: State = { typed: "", running: null, news: null, problem: null, undo: null };

type Ways = {
  type: (typed: string) => void;
  add: (shownTo: ShownTo, isParent: boolean) => void;
  // One change at a time: another press meanwhile does nothing. `what` tells the button.
  run: (on: { at: string; what: string }, send: () => Promise<{ status: string }>, done: { news: string; undo?: Undo }) => Promise<boolean>;
  takeBack: (undo: Undo, item: AgendaItem | undefined) => void;
  say: (said: Partial<Pick<State, "news" | "problem">> | null) => void;
  leave: () => void;
};
type Changes = State & Ways & Unsaved & { hasNew: boolean };

const Context = createContext<Changes | null>(null);
export function useAgenda(): Changes {
  const changes = useContext(Context);
  if (!changes) throw new Error("The agenda needs its provider above it");
  return changes;
}
export const useUnsavedAgenda = (): Pick<Changes, "unsaved" | "close" | "hasNew" | "running"> | null => useContext(Context);

export const ASKED = "A Parent looks at it first. Nothing changes until then.";
const ADDED: Record<ShownTo, string> = {
  everyone: "It is on the agenda. Everyone sees it, without your name.",
  parents: "It is with the Parents. Nobody else sees it.",
};

export function AgendaProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(NONE);
  // The state as it is this moment, also for a press before the next render.
  const now = useRef(NONE);
  const mutations = { add: useMutation(api.meetings.add), takeOff: useMutation(api.meetings.takeOff), move: useMutation(api.meetings.move) };
  const send = useRef(mutations);
  send.current = mutations;

  const ways = useMemo((): Ways & Pick<Unsaved, "close"> => {
    const put = (change: Partial<State>) => {
      now.current = { ...now.current, ...change };
      setState(now.current);
    };

    const run: Ways["run"] = async (on, sendIt, done) => {
      if (now.current.running) return false;
      put({ running: on, news: null, problem: null, undo: null });
      try {
        const { status } = await sendIt();
        put({ running: null, news: { at: on.at, text: status === "proposed" ? ASKED : done.news }, undo: status === "proposed" ? null : (done.undo ?? null) });
        return true;
      } catch (err) {
        // Convex says in the log which function failed, and nothing here says a word of it.
        if (!(err instanceof ConvexError)) console.error("A change in Meetings could not be made");
        put({ running: null, problem: { at: on.at, text: userMessage(err) } });
        return false;
      }
    };

    return {
      run,
      type: (typed) => put({ typed }),
      add: (shownTo, isParent) => {
        let fields;
        try {
          fields = parseAgendaItem({ text: now.current.typed, shownTo });
        } catch (err) {
          put({ news: null, undo: null, problem: { at: "add", text: userMessage(err) } });
          return;
        }
        const news = shownTo === "parents" && isParent ? "Only the Parents see it." : ADDED[shownTo];
        // What was written stays in its field until it is saved.
        void run({ at: "add", what: shownTo }, () => send.current.add(fields), { news, undo: { how: "takeOff", ...fields } }).then((isSaved) => isSaved && put({ typed: "" }));
      },
      takeBack: (undo, item) => {
        // What was added is taken off again where it was written.
        const on = { at: undo.how === "takeOff" ? "add" : "undo", what: "undo" };
        if (undo.how === "add") void run(on, () => send.current.add({ text: undo.text, shownTo: undo.shownTo }), { news: "It is back." });
        else if (undo.how === "move") void run(on, () => send.current.move({ key: undo.key, version: undo.version, deed: undo.deed }), { news: undo.news });
        else if (item?.version) {
          // Whoever pressed the wrong one of the two buttons has the words again for the other.
          const isBack = now.current.typed.trim() === "";
          const news = `It is off again${isBack ? ", and your words are back in the field" : ""}. Somebody may have read it already.`;
          void run(on, () => send.current.takeOff({ key: item.key, version: item.version! }), { news }).then((isOff) => isOff && isBack && put({ typed: undo.text }));
        }
      },
      // Whoever takes this phone next does not read there that something is with the Parents.
      // What was taken off can still be put back.
      leave: () => {
        const { running, undo, news } = now.current;
        if (!running && undo?.how !== "add" && news?.at !== "day") put({ news: null, undo: null });
      },
      say: (said) => put({ news: null, problem: null, undo: null, ...said }),
      close: () => put(NONE),
    };
  }, []);

  const value = useMemo((): Changes => {
    const hasNew = state.typed.trim() !== "";
    return { ...state, ...ways, hasNew, unsaved: hasNew || state.running !== null };
  }, [state, ways]);
  const { unsaved } = value;
  useEffect(() => {
    if (!unsaved) return;
    // Closing the tab or loading it anew: the browser asks in its own words.
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [unsaved]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
