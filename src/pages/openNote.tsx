import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { ShownTask, TaskShownTo } from "../../convex/lib/taskRules";
import type { Message } from "../design/changedSince";
import { openForm } from "./openForm";

// What the pages of the Notes share, above them: the form of a Note that is open, what a
// Member looked for, and what came of the last change. `whose` is the Note, or "new".

export const NOTES_PATH = "/notes";
export const pathOfNote = (noteId: string) => `${NOTES_PATH}/${noteId}`;
export const pathOfNoteForm = (whose: string) => (whose === "new" ? NOTES_PATH : pathOfNote(whose));

export type Note = FunctionReturnType<typeof api.notes.note>;
export type NoteList = FunctionReturnType<typeof api.notes.list>;
export type NoteRow = NoteList["notes"][number];

// Who sees it, as the form offers it: what a Child shows to the Parents and what they keep
// for themselves are seen by the same people.
export const shownToOf = ({ shownTo, owner }: Pick<Note, "shownTo" | "owner">): TaskShownTo => (owner?.role === "child" && shownTo === "parents" ? "owner" : shownTo);
export const audienceOf = (note: Pick<Note, "shownTo" | "owner">): ShownTask => ({ ownerId: note.owner?._id ?? "", ownerRole: note.owner?.role, shownTo: note.shownTo });

// --- The form. -------------------------------------------------------------------

// `shownAtFirst` is who saw the Note when somebody began to type, and `key` that of the
// press that added it (lib/newKey.ts), until the backend refused it.
export type TypedNote = { title: string; text: string; shownTo: TaskShownTo; shownAtFirst: TaskShownTo; key: string };
export const newNote = (title = ""): TypedNote => ({ title, text: "", shownTo: "everyone", shownAtFirst: "everyone", key: "" });
const typedOf = (note: Note | null): TypedNote => (note ? { title: note.title, text: note.text, shownTo: shownToOf(note), shownAtFirst: note.shownTo, key: "" } : newNote());
const isSamePart = (a: string, b: string) => a.trim() === b.trim();

export const {
  Provider: OpenNoteProvider,
  useOpen: useOpenNote,
  useUnsaved: useUnsavedNote,
} = openForm<Note, TypedNote>({
  typedOf,
  isSame: (a, b) => isSamePart(a.title, b.title) && isSamePart(a.text, b.text) && a.shownTo === b.shownTo,
});

// What stands between the two texts when both were written at the same time.
export const YOURS = "What you wrote:";

// What is typed, on top of what somebody else saved meanwhile. A part that they changed is
// theirs from now on, and the rest stays. Of the text no word goes: when both wrote in it,
// what is typed comes under what they saved, for the Member to put together.
export function mergeTyped(typed: TypedNote, was: Note, now: Note): TypedNote {
  const [before, after] = [typedOf(was), typedOf(now)];
  const isTheirs = !isSamePart(before.text, after.text);
  const isBoth = isTheirs && !isSamePart(before.text, typed.text) && !isSamePart(after.text, typed.text);
  return {
    ...typed,
    title: before.title === after.title ? typed.title : after.title,
    text: isBoth ? `${after.text}\n\n${YOURS}\n${typed.text}` : isTheirs ? after.text : typed.text,
    shownTo: before.shownTo === after.shownTo ? typed.shownTo : after.shownTo,
  };
}

// Where the form of another Note holds something, one form at a time.
export function useOtherNote(whose: string): string | null {
  const { form, unsaved } = useOpenNote();
  return form !== null && unsaved && form.whose !== whose ? form.whose : null;
}

// --- What the pages remember. ----------------------------------------------------

// `searches` is what this Member looks for in all Notes, and in the closed part alone: what
// is typed there may be the title of a Note that nobody beside them should read.
// `news` is what came of a change, and `at` the address of the page that says it.
type State = { searches: Record<Searched, string>; news: { at: string; message: Message } | null };
export type Searched = "all" | "closed";
type Pages = State & { look: (where: Searched, search: string) => void; say: (at: string, message: Message | null) => void };
const Context = createContext<Pages | null>(null);

export function useNotePages(): Pages {
  const pages = useContext(Context);
  if (!pages) throw new Error("The pages of the Notes need their provider above them");
  return pages;
}

export function NotePagesProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ searches: { all: "", closed: "" }, news: null });
  const ways = useMemo(
    () => ({
      look: (where: Searched, search: string) => setState((now) => ({ ...now, searches: { ...now.searches, [where]: search } })),
      say: (at: string, message: Message | null) => setState((now) => (message === null && now.news?.at !== at ? now : { ...now, news: message === null ? null : { at, message } })),
    }),
    [],
  );
  const value = useMemo(() => ({ ...state, ...ways }), [state, ways]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
