// The public functions of the Notes, for Members in the app. What they do is in
// lib/notes.ts, and notes.test.ts calls every function here as every kind of caller.
//
// As in recipes.ts, Convex gets nothing of a Note to check, because it logs the whole value
// that it refuses: a change takes its arguments unchecked, an id is any string, and no
// function declares `returns`.
import { v, type Validator } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import type { AddNote, ChangeNote } from "./lib/noteRules";
import { addNote, bringNoteBack, changeNote, deleteNote, forgetNote, forgetOldNotes, hasNotes, readAskedNote, readNote, readNotes } from "./lib/notes";

// Arguments that the app's code sees as T and Convex does not check. A handler takes
// them as unknown, so the compiler lets it do nothing but parse them.
const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

// Whether to show the way to Notes.
export const isShown = query({
  args: {},
  handler: async (ctx) => await hasNotes(ctx, await getCaller(ctx)),
});

export const list = query({
  args: {},
  handler: async (ctx) => await readNotes(ctx, await getCaller(ctx)),
});

export const note = query({
  args: { noteId: v.string() },
  handler: async (ctx, { noteId }) => await readNote(ctx, await getCaller(ctx), noteId),
});

export const add = mutation({
  args: unchecked<AddNote>(),
  handler: async (ctx, args: unknown) => await addNote(ctx, await getCaller(ctx), args),
});

export const change = mutation({
  args: unchecked<ChangeNote>(),
  handler: async (ctx, args: unknown) => await changeNote(ctx, await getCaller(ctx), args),
});

export const remove = mutation({
  args: { noteId: v.string(), version: v.number() },
  handler: async (ctx, args) => await deleteNote(ctx, await getCaller(ctx), args),
});

// The Undo of a delete, for whoever deleted it.
export const bringBack = mutation({
  args: { noteId: v.string() },
  handler: async (ctx, { noteId }) => await bringNoteBack(ctx, await getCaller(ctx), noteId),
});

// What a waiting Proposal is about, for the Parents and for whoever asked.
export const asked = query({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await readAskedNote(ctx, await getCaller(ctx), proposalId),
});

// Ten minutes after a delete.
export const forget = internalMutation({
  args: { noteId: v.id("notes"), takenOffAt: v.number() },
  handler: async (ctx, { noteId, takenOffAt }) => await forgetNote(ctx, noteId, takenOffAt),
});

// Every hour (crons.ts).
export const forgetOld = internalMutation({
  args: {},
  handler: async (ctx) => await forgetOldNotes(ctx),
});
