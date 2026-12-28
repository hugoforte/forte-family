// The rules of a Note (glossary, ADR-0025): what it may say, who sees it and who does
// what with one, and how one is found. Free of the database, so each rule is tested as a
// table (noteRules.test.ts); notes.ts applies them.
import { ConvexError } from "convex/values";
import { decide, type Decision } from "./accessRules";
import { asObject, parseId, parseVersion } from "./parse";
import { findRecipes, findsOf, oneLine, typedText } from "./recipeRules";
import { maySeeTask, TASK_SHOWN_TO, type ShownTask, type TaskShownTo, type Viewer } from "./taskRules";

// Of each Owner, so that nobody learns from the limit how many the others keep.
export const MAX_NOTES = 100;
export const MAX_NOTE_TITLE = 80;
export const MAX_NOTE_TEXT = 8_000;
// Of the words by which a Note is found, which every look at the list reads.
export const MAX_NOTE_FINDS = 1_000;
// How long a deleted Note can be brought back, and then it is gone.
export const UNDO_FOR = 10 * 60_000;

// The text is as somebody typed it. What a line means is worked out when it is read, as
// with a Recipe (ADR-0016).
export type NoteFields = { title: string; text: string; shownTo: TaskShownTo };

// No refusal says what was sent: Convex logs a refusal.
export function parseNote(raw: unknown): NoteFields {
  const args = asObject(raw);
  const title = typeof args.title === "string" ? oneLine(args.title) : "";
  if (title === "") throw new ConvexError("A Note needs a title");
  if (title.length > MAX_NOTE_TITLE) throw new ConvexError(`A Note's title is at most ${MAX_NOTE_TITLE} characters`);
  const rawText = args.text ?? "";
  if (typeof rawText !== "string") throw new ConvexError("A Note's text must be text");
  const text = typedText(rawText);
  if (text.length > MAX_NOTE_TEXT) throw new ConvexError(`A Note's text is at most ${MAX_NOTE_TEXT} characters`);
  const shownTo = TASK_SHOWN_TO.find((to) => to === args.shownTo);
  if (!shownTo) throw new ConvexError("A Note is shown to its Owner, the Parents or everyone");
  return { title, text, shownTo };
}

export const isSameNote = (a: Omit<NoteFields, "shownTo"> & { shownTo: string }, b: NoteFields): boolean => a.title === b.title && a.text === b.text && a.shownTo === b.shownTo;

export type AddNote = NoteFields & { key: string };
export const parseAddNote = (raw: unknown): AddNote => ({ ...parseNote(raw), key: parseId(asObject(raw).key, "key") });

export type DeleteNote = { noteId: string; version: number };
export function parseDeleteNote(raw: unknown): DeleteNote {
  const { noteId, version } = asObject(raw);
  return { noteId: parseId(noteId, "noteId"), version: parseVersion(version) };
}

export type ChangeNote = NoteFields & DeleteNote;
export const parseChangeNote = (raw: unknown): ChangeNote => ({ ...parseDeleteNote(raw), ...parseNote(raw) });

// --- Who sees one, and who does what with it. ---------------------------------------

// Shown as a Task is: to its Owner, the Parents or everyone, a Child's own to the Parents
// too, and one that says anything else to its Owner alone. To no Agent, at any Access.
export const maySeeNote = (viewer: Viewer, note: ShownTask): boolean => maySeeTask(viewer, note);

// Whether the viewer sees the Note is asked before this. A Child changes only their own:
// a Parent who is asked about a whole text would read one that is out of date by then.
export const mayWriteNote = (viewer: Viewer, note: ShownTask): boolean => viewer.role === "parent" || viewer.memberId === note.ownerId;

// What Access says to it, for the app to offer it, to offer to ask for it, or neither.
// Without a Note it is about a new one.
export const decideNote = (viewer: Viewer, note?: ShownTask): Decision =>
  viewer.kind !== "member" || (note && !mayWriteNote(viewer, note)) ? "refuse" : decide(viewer.kind, viewer.level, "doOwn", { area: "notes", child: viewer.role === "child" });

// --- To find one. -------------------------------------------------------------------

// The words of the text, each once, but for one without a letter: a number is not kept
// beside the title.
export const noteFinds = (text: string): string => findsOf(text, MAX_NOTE_FINDS);

// The Notes with all of the typed words: those with them in the title first.
export const findNotes = <N extends { title: string; finds: string }>(notes: readonly N[], typed: string): { note: N; inTitle: boolean }[] =>
  findRecipes(
    notes.map((note) => ({ name: note.title, finds: note.finds, note })),
    typed,
  ).map(({ recipe, inName }) => ({ note: recipe.note, inTitle: inName }));
