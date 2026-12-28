import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { parseLine, type LineKind } from "../../convex/lib/familyMeetingRules";
import { userMessage } from "../lib/errors";
import { inWords } from "../lib/tasks";
import { placeOf, ROOMS, useRoom, type MeetingPage, type Room, type RoomKind } from "./meetingRoom";
import type { Place } from "./doseChanges";
import { openForm, type Unsaved } from "./openForm";

// What the pages of a Meeting share, above them: what a Member types, the lines that are on
// their way, the change that runs, and the form that changes a line. So a look at another
// page loses nothing, and whoever closes this one or signs out is asked first. All of it is
// in the memory of this page alone, and never in the browser's storage (ADR-0012): a phone
// that lies on the table may be another Member's tomorrow.
//
// Each kind of Meeting has all of this for itself, so nothing that is typed in the Parents'
// Meeting is ever on a page of the Family Meeting.
const KINDS = Object.keys(ROOMS) as RoomKind[];
type ProviderOf = (props: { children: ReactNode }) => ReactNode;
const inEach = (providers: Record<RoomKind, ProviderOf>): ProviderOf =>
  function InEachRoom({ children }) {
    return KINDS.reduce((within, kind) => {
      const Provider = providers[kind];
      return <Provider>{within}</Provider>;
    }, children);
  };

// What came of the lines at a place whose words can go: each Task, and the lines for which a
// Parent is asked for one. That of a Decision stays with it. Undefined until both answers are
// here.
export type Goes = { tasks: { id: string; title: string }[]; asks: string[] };
export function goesWith(tasks: MeetingTasks | null | undefined, place: string, lines: readonly Pick<ShownLine, "key" | "kind">[] | undefined): Goes | undefined {
  if (tasks === undefined || lines === undefined) return undefined;
  const goes = (came: { line: string; place: string }) => came.place === place && !lines.some(({ key, kind }) => key === came.line && kind === "decision");
  return { tasks: tasks?.tasks.filter(goes) ?? [], asks: tasks?.asked.filter(goes).map(({ line }) => line) ?? [] };
}

// Asked before the words of an Agenda Item go, with the title of each Task that came of it.
// What else can still have them is always said, also when nothing does: that there is a Task
// of which the Meeting is silent is told to nobody. What `stays` is what a Child wrote for the
// Parents: it is not the Meeting's to delete.
export function keepNoWordsAsk({ tasks, asks }: Goes, keepsTasks: boolean, { isParents = false, stays = false } = {}): string {
  const [those, it] = tasks.length === 1 ? ["The Task that came of it", "it"] : ["The Tasks that came of it", "them"];
  const what = keepsTasks ? (tasks.length === 1 ? "stays, with its own words" : "stay, with their own words") : `${tasks.length === 1 ? "goes" : "go"} too, whatever somebody did with ${it}`;
  const said = [
    stays ? "Delete for good the lines of this, and keep no words of it in this Meeting? It stays under “For the Parents first”: take it off there." : "Delete for good what this says, and its lines?",
    ...(tasks.length === 0 ? [] : [`${those} ${what}: ${inWords(tasks.map(({ title }) => `“${title}”`))}.`]),
    ...(tasks.length > 0 && keepsTasks ? [`You can change or delete ${it} under Tasks.`] : []),
    // Not which one: that would say that it is not done, beside the name of whose it is.
    ...(tasks.length > 0 && !keepsTasks ? [`If ${tasks.length === 1 ? "it" : "one of them"} repeats and is still open, it does not come again.`] : []),
    ...(asks.length === 1 ? [`The question to a Parent for a Task ${keepsTasks ? "stays" : "goes"} too.`] : []),
    ...(asks.length > 1 ? [`The ${asks.length} questions to a Parent for a Task ${keepsTasks ? "stay" : "go"} too.`] : []),
    "Decisions under it stay, with their Tasks.",
    `Other things can still have its words: a Task that not ${isParents ? "every Parent" : "everyone"} sees, or that was for somebody who left, a Chore, and the next Task of one that repeats.`,
    "The Backups of the app still have it for up to 30 nights.",
  ];
  return said.join(" ");
}

// Said of what was typed in a Meeting that is over by now.
export const NOT_ADDED = "You typed it, and did not add it. It can still go under what it was about.";

export type MeetingTasks = NonNullable<FunctionReturnType<typeof api.familyMeeting.tasks>>;
export type LookedBack = NonNullable<FunctionReturnType<typeof api.familyMeeting.lookBack>>;
export type MeetingNow = NonNullable<FunctionReturnType<typeof api.familyMeeting.now>>;
export type MeetingItem = MeetingNow["items"][number];
export type MeetingRecord = FunctionReturnType<typeof api.familyMeeting.record>;
export type ShownLine = FunctionReturnType<typeof api.familyMeeting.lines>[number];

// --- The form of a line. ---------------------------------------------------------------

// `page` is the one that it was opened on.
export type OpenedLine = ShownLine & { _id: string; meeting: string; place: string; page: MeetingPage };
const lineForm = () =>
  openForm<OpenedLine, { text: string; isDecision: boolean }>({
    typedOf: (line) => ({ text: line?.text ?? "", isDecision: line?.kind === "decision" }),
    isSame: (a, b) => a.text.trim() === b.text.trim() && a.isDecision === b.isDecision,
  });
const LINE_FORMS = { family: lineForm(), parents: lineForm() };
export const OpenLineProvider = inEach({ family: LINE_FORMS.family.Provider, parents: LINE_FORMS.parents.Provider });
export const useOpenLine = () => LINE_FORMS[useRoom().kind].useOpen();

// --- The form that makes a Task of a line. -----------------------------------------------

export type By = "next" | "tomorrow" | "none" | "other";
// By the key of its line, with what that said. `place` is where on the page it was opened.
export type OpenedAction = { _id: string; text: string; meeting: string; place: string; page: MeetingPage };
const actionForm = () =>
  openForm<OpenedAction, { title: string; assigneeId: string; by: By; day: string }>({
    typedOf: (line) => ({ title: line?.text ?? "", assigneeId: "", by: "next", day: "" }),
    isSame: (a, b) => a.title.trim() === b.title.trim() && a.assigneeId === b.assigneeId && a.by === b.by && a.day === b.day,
    sendsAsItIs: true,
  });
const ACTION_FORMS = { family: actionForm(), parents: actionForm() };
export const OpenActionProvider = inEach({ family: ACTION_FORMS.family.Provider, parents: ACTION_FORMS.parents.Provider });
export const useOpenAction = () => ACTION_FORMS[useRoom().kind].useOpen();

// Of the two, one is open at a time. A line that is being deleted holds nothing, and what is
// wrong with that is said wherever this Member is by then.
export function useMeetingForms() {
  const [line, action] = [useOpenLine(), useOpenAction()];
  return {
    opened: line.form?.opened ?? action.form?.opened ?? null,
    isSaving: line.form?.saving === true || action.form?.saving === true,
    isUnsaved: line.unsaved || action.unsaved,
    close: () => {
      line.close();
      action.close();
    },
    // Of a Meeting that is gone. One that was opened since the press is left alone.
    closeOf: (meeting: string) => {
      if (line.form?.opened?.meeting === meeting) line.settle(line.form.opened, null);
      if (action.form?.opened?.meeting === meeting) action.settle(action.form.opened, null);
    },
  };
}
// Said where a press would leave one of them behind.
export const ONE_FORM = "Save or cancel what you are writing first.";

// --- What is typed, and what is sent. ----------------------------------------------------

// What is typed belongs to the place of the Meeting where it was begun.
export type Draft = { meeting: string; place: string; text: string };
// A line that the server does not have yet, or refused, with why.
export type Unsent = Draft & { key: string; kind: LineKind; error: string | null };
// `at` is the part of the page where it was pressed, and what came of it is said there.
// `made` is the Task that came of it, for as long as this is said, to take it back.
type Said = { at: string; text: string; made?: { meeting: string; task: string } };
// Every phone gets the key of a line, so there is no time in it, as newKey.ts has.
const lineKey = (): string => [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

type State = { draft: Draft | null; unsent: Unsent[]; running: { at: string; what: string } | null; problem: Said | null; news: Said | null; last: string | null };
const TAKES_ITS_BUTTON_AWAY = ["lead", "words", "wordsAndTasks", "back", "end", "takeBack"];
const NONE: State = { draft: null, unsent: [], running: null, problem: null, news: null, last: null };

type Ways = {
  type: (draft: Draft) => void;
  // Any number of lines can be on their way at once: each is a row of its own. Gives back
  // the line, and null when there is something wrong with it.
  add: (kind: LineKind) => Unsent | null;
  // As a Decision too, where the Family keeps no Minutes.
  tryAgain: (key: string, kind?: LineKind) => void;
  letGo: (key: string) => void;
  // One change of the Meeting at a time: another press meanwhile does nothing. Gives back
  // the answer, and null when there is none.
  run: (on: { at: string; what: string }, send: () => Promise<{ status: string }>, news?: string) => Promise<string | null>;
  say: (said: Partial<Pick<State, "problem" | "news">> | null) => void;
  // Whoever looks at this phone next does not read there what one Member did.
  leave: () => void;
  // The Meeting that this page shows, so that it can say which one is over.
  saw: (id: string) => void;
};
// `hasLines` while something that was typed is not with the server.
type Held = State & Ways & Unsaved & { hasDraft: boolean; hasLines: boolean };

const CONTEXTS = { family: createContext<Held | null>(null), parents: createContext<Held | null>(null) };
export function useMeeting(): Held {
  const held = useContext(CONTEXTS[useRoom().kind]);
  if (!held) throw new Error("A Meeting needs its provider above it");
  return held;
}

// What of a Meeting of this kind is not saved, and where it waits, for the frame around the
// pages (openForms.tsx). Nothing where there is no provider.
export function useUnsavedMeeting(kind: RoomKind): { unsaved: { form: Unsaved; place: Place }[]; isChanging: boolean; close: () => void } {
  const room = ROOMS[kind];
  const [meeting, line, action] = [useContext(CONTEXTS[kind]), LINE_FORMS[kind].useUnsaved(), ACTION_FORMS[kind].useUnsaved()];
  const placeOfForm = (opened: { page: MeetingPage; meeting: string } | null | undefined): Place => (opened ? placeOf(room, opened.page, opened.meeting) : room.now);
  return {
    unsaved: [
      ...(meeting?.hasLines ? [{ form: meeting, place: room.now }] : []),
      ...(line?.unsaved ? [{ form: line, place: placeOfForm(line.form?.opened) }] : []),
      // One that is on its way holds something, also when nothing was typed in it.
      ...(action?.unsaved ? [{ form: action, place: placeOfForm(action.form?.opened) }] : []),
    ],
    isChanging: meeting !== null && meeting.running !== null,
    close: () => meeting?.close(),
  };
}

const providerFor = ({ kind, calls }: Room): ProviderOf => {
  const Context = CONTEXTS[kind];
  return function OneMeetingProvider({ children }) {
    return <Context.Provider value={useHeld(calls)}>{children}</Context.Provider>;
  };
};
export const MeetingProvider = inEach({ family: providerFor(ROOMS.family), parents: providerFor(ROOMS.parents) });

function useHeld(calls: Room["calls"]): Held {
  const [state, setState] = useState(NONE);
  // The state as it is this moment, also for a press before the next render.
  const now = useRef(NONE);
  const addLine = useMutation(calls.addLine);
  const sendLine = useRef(addLine);
  sendLine.current = addLine;

  const ways = useMemo((): Ways & Pick<Unsaved, "close"> => {
    const put = (change: Partial<State>) => {
      now.current = { ...now.current, ...change };
      setState(now.current);
    };
    // Convex says in the log which function failed, and nothing here says a word of it.
    const say = (err: unknown): string => {
      if (!(err instanceof ConvexError)) console.error("A change in a Meeting could not be made");
      return userMessage(err);
    };
    const refuse = (key: string, error: string) => put({ unsent: now.current.unsent.map((line) => (line.key === key ? { ...line, error } : line)) });
    const drop = (key: string) => put({ unsent: now.current.unsent.filter((line) => line.key !== key) });
    const send = ({ key, meeting, place, kind, text }: Unsent) =>
      void sendLine.current({ key, meeting, place, kind, text }).then(
        () => drop(key),
        (err: unknown) => refuse(key, say(err)),
      );

    return {
      type: (draft) => {
        const { draft: before, unsent } = now.current;
        // What was typed in a Meeting before this one makes room, and is not lost.
        const isLeft = before !== null && before.meeting !== draft.meeting && before.text.trim() !== "";
        put({ draft: draft.text === "" ? null : draft, ...(isLeft && { unsent: [...unsent, { ...before, key: lineKey(), kind: "minute", error: NOT_ADDED }] }) });
      },
      add: (kind) => {
        const { draft } = now.current;
        let fields;
        try {
          fields = parseLine({ kind, text: draft?.text });
        } catch (err) {
          put({ news: null, problem: { at: "line", text: userMessage(err) } });
          return null;
        }
        const line: Unsent = { ...draft!, ...fields, key: lineKey(), error: null };
        put({ draft: null, problem: null, news: null, unsent: [...now.current.unsent, line] });
        send(line);
        return line;
      },
      tryAgain: (key, kind) => {
        const refused = now.current.unsent.find((one) => one.key === key && one.error !== null);
        if (!refused) return;
        const line = { ...refused, kind: kind ?? refused.kind, error: null };
        put({ unsent: now.current.unsent.map((one) => (one === refused ? line : one)) });
        send(line);
      },
      letGo: (key) => (key === "draft" ? put({ draft: null }) : drop(key)),
      run: async (on, sendIt, news) => {
        if (now.current.running) return null;
        put({ running: on, problem: null, news: null });
        try {
          const { status } = await sendIt();
          put({ running: null, news: news === undefined ? null : { at: on.at, text: news } });
          return status;
        } catch (err) {
          put({ running: null, problem: { at: on.at, text: say(err) } });
          return null;
        }
      },
      say: (said) => put({ problem: null, news: null, ...said }),
      // That the Meeting is over is for everyone. That one is deleted is said on the next page.
      leave: () => put({ problem: null, news: ["end", "delete"].includes(now.current.news?.at ?? "") ? now.current.news : null }),
      saw: (last) => now.current.last !== last && put({ last }),
      close: () => put({ ...NONE, last: now.current.last }),
    };
  }, []);

  const value = useMemo((): Held => {
    const hasDraft = state.draft !== null && state.draft.text.trim() !== "";
    const hasLines = hasDraft || state.unsent.length > 0;
    return { ...state, ...ways, hasDraft, hasLines, unsaved: hasLines || state.running !== null };
  }, [state, ways]);
  // The focus would be nowhere then.
  const { running } = state;
  const ran = useRef(running);
  useEffect(() => {
    const what = ran.current?.what;
    ran.current = running;
    if (running === null && what !== undefined && TAKES_ITS_BUTTON_AWAY.includes(what) && document.activeElement === document.body) {
      document.querySelector("h1")?.focus();
    }
  }, [running]);
  const { unsaved } = value;
  useEffect(() => {
    if (!unsaved) return;
    // Closing the tab or loading it anew: the browser asks in its own words.
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [unsaved]);
  return value;
}
