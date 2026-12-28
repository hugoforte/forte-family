// The Family's Notes (glossary, ADR-0025): the only code that reads or writes their two
// tables. Access to the Area is half the question: every function here also asks whether
// this Member may see this Note. The rules are in noteRules.ts.
//
// One answer for no: a Note that the caller may not see, that is deleted or that never was
// gives the same refusal. A list is read from what the caller may see and from nothing
// else, so nothing about it can tell of the rest, nor when it is read again.
//
// A title can be the secret itself. So nothing of a Note goes to a log, into a refusal,
// into the Activity or into the summary of a Proposal.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { allMembers } from "../members";
import { levelFor, requireAccess, type Caller } from "./access";
import type { Change, Decision } from "./accessRules";
import { recordChangeIn } from "./activity";
import { decideNote, isSameNote, MAX_NOTES, maySeeNote, mayWriteNote, noteFinds, parseAddNote, parseChangeNote, parseDeleteNote, UNDO_FOR, type AddNote, type ChangeNote, type DeleteNote, type NoteFields } from "./noteRules";
import { applyOrPropose, isAskedAlready, type ProposalKind } from "./proposals";
import { goesWithItsOwner } from "./taskAccess";
import { mayChooseWhoSees, TASK_SHOWN_TO, type ShownTask, type TaskShownTo, type Viewer } from "./taskRules";

type Row = Doc<"notes">;
type Member = Doc<"members">;

export const NO_SUCH_NOTE = "There is no such Note, or you may not open it";
export const NOTE_CHANGED = "This Note changed since. Look at it again";
export const NOT_YOURS = "Only its Owner or a Parent changes this Note";
export const NOT_YOURS_TO_SHOW = "Only its Owner chooses who sees this Note";
export const NOT_UNDONE = "This can no longer be brought back";
export const ADDED_BEFORE = "This Note was added before, and was changed or deleted since. Look at your Notes before you add it again";
export const NO_NOTE_ASKED = "This Proposal is not about a Note, or was decided already";
export const NO_AGENT = "No Agent has Access to Notes yet";

// What one read gives at most of each kind of Note, and of what the caller deleted, and
// how many of a Member who leaves change hands in one run.
const MAX_LISTED = 1_000;
// How many old ones go in one run, each with its text.
const FORGOTTEN_AT_ONCE = 100;

// --- Who asks. ---------------------------------------------------------------------

// No Agent has any Note, whatever its Access: what one reads leaves the Family for good.
async function viewerOf(ctx: QueryCtx, caller: Caller): Promise<Viewer & { member: Member }> {
  if (caller.kind !== "member") throw new ConvexError(NO_AGENT);
  const { member } = caller;
  return { kind: caller.kind, memberId: member._id, role: member.role, level: await levelFor(ctx, caller, "notes"), member };
}

async function requireViewer(ctx: QueryCtx, caller: Caller): Promise<Viewer & { member: Member }> {
  const viewer = await viewerOf(ctx, caller);
  await requireAccess(ctx, caller, "notes", "read");
  return viewer;
}

// Whether the caller has Notes at all, for the app to show the way to them.
export const hasNotes = async (ctx: QueryCtx, caller: Caller): Promise<boolean> => (await viewerOf(ctx, caller)).level !== "off";

// --- Reading. ----------------------------------------------------------------------

async function shownOf(ctx: QueryCtx, row: Row): Promise<ShownTask> {
  return { ownerId: row.ownerId, ownerRole: (await ctx.db.get("members", row.ownerId))?.role, shownTo: row.shownTo };
}

// A Note that the caller may see. Every function that takes a Note's id begins here.
async function openNote(ctx: QueryCtx, caller: Caller, noteId: string) {
  const viewer = await requireViewer(ctx, caller);
  const id = ctx.db.normalizeId("notes", noteId);
  const row = id && (await ctx.db.get("notes", id));
  const shown = row && (await shownOf(ctx, row));
  if (!row || !shown || row.takenOffAt !== undefined || !maySeeNote(viewer, shown)) throw new ConvexError(NO_SUCH_NOTE);
  return { viewer, row, shown };
}

async function textOf(ctx: QueryCtx, noteId: Id<"notes">): Promise<Doc<"noteTexts">> {
  const text = await ctx.db
    .query("noteTexts")
    .withIndex("by_note", (q) => q.eq("noteId", noteId))
    .unique();
  if (!text) throw new Error("A Note has no text");
  return text;
}

// One that this code does not know shows the Note to its Owner alone, and says so.
const shownToOf = ({ shownTo }: Pick<Row, "shownTo">): TaskShownTo => TASK_SHOWN_TO.find((to) => to === shownTo) ?? "owner";

const named = (member: Member | null | undefined) => (member ? { _id: member._id, name: member.name, role: member.role } : undefined);

// Those that the caller may see: the ones for everyone, their own, and for a Parent the
// ones for the Parents and what each Child keeps. Of the text only the words to find it by.
export async function readNotes(ctx: QueryCtx, caller: Caller) {
  const viewer = await requireViewer(ctx, caller);
  const members = await allMembers(ctx);
  const byId = new Map(members.map((member) => [member._id, member]));
  const shownTo = async (to: TaskShownTo) =>
    await ctx.db
      .query("notes")
      .withIndex("by_shownTo", (q) => q.eq("takenOffAt", undefined).eq("shownTo", to))
      .take(MAX_LISTED);
  const own = () => ctx.db.query("notes");
  const mine = viewer.member._id;
  const found = [
    ...(await shownTo("everyone")),
    ...(await own().withIndex("by_owner_shownTo", (q) => q.eq("ownerId", mine).eq("takenOffAt", undefined).lt("shownTo", "everyone")).take(MAX_LISTED)),
    ...(await own().withIndex("by_owner_shownTo", (q) => q.eq("ownerId", mine).eq("takenOffAt", undefined).gt("shownTo", "everyone")).take(MAX_LISTED)),
  ];
  if (viewer.role === "parent") {
    found.push(...(await shownTo("parents")));
    for (const child of members.filter(({ role }) => role === "child")) {
      found.push(...(await own().withIndex("by_owner_shownTo", (q) => q.eq("ownerId", child._id).eq("takenOffAt", undefined).eq("shownTo", "owner")).take(MAX_LISTED)));
    }
  }
  const seen = new Map(found.filter((row) => maySeeNote(viewer, { ownerId: row.ownerId, ownerRole: byId.get(row.ownerId)?.role, shownTo: row.shownTo })).map((row) => [row._id, row]));
  const takenOff = await own()
    .withIndex("by_takenOffBy", (q) => q.eq("takenOffBy", mine).gt("takenOffAt", Date.now() - UNDO_FOR))
    .order("desc")
    .take(MAX_LISTED);
  return {
    notes: [...seen.values()].map((row) => ({ _id: row._id, title: row.title, finds: row.finds, shownTo: shownToOf(row), owner: named(byId.get(row.ownerId)) })),
    // What the caller deleted a moment ago. The title only of what everyone saw: this
    // stands on the list, which others look at too.
    takenOff: takenOff.map((row) => ({ _id: row._id, ...(row.shownTo === "everyone" && { title: row.title }) })),
    add: decideNote(viewer),
  };
}

// One Note, and what the caller may do with it: do, ask for, or neither.
export async function readNote(ctx: QueryCtx, caller: Caller, noteId: string) {
  const { viewer, row, shown } = await openNote(ctx, caller, noteId);
  return {
    _id: row._id,
    version: row.version,
    title: row.title,
    text: (await textOf(ctx, row._id)).text,
    shownTo: shownToOf(row),
    owner: named(await ctx.db.get("members", row.ownerId)),
    changedAt: row.changedAt,
    changedBy: named(await ctx.db.get("members", row.changedBy)),
    change: decideNote(viewer, shown) as Decision,
    mayChooseWhoSees: mayChooseWhoSees(viewer, shown),
  };
}

// What a waiting Proposal would write, or the Note that it would delete: for the Parent
// who decides it, whom its summary tells nothing, and for whoever asked.
export async function readAskedNote(ctx: QueryCtx, caller: Caller, proposalId: string): Promise<NoteFields> {
  const viewer = await requireViewer(ctx, caller);
  const id = ctx.db.normalizeId("proposals", proposalId);
  const proposal = id && (await ctx.db.get("proposals", id));
  const isTheirs = viewer.role === "parent" || (proposal?.proposerKind === "member" && proposal.proposerId === viewer.member._id);
  if (!proposal || proposal.area !== "notes" || proposal.status !== "pending" || !isTheirs) throw new ConvexError(NO_NOTE_ASKED);
  const args: unknown = JSON.parse(proposal.args);
  if (proposal.kind !== "note.delete") {
    const { title, text, shownTo } = proposal.kind === "note.add" ? parseAddNote(args) : parseChangeNote(args);
    return { title, text, shownTo };
  }
  const { row } = await openNote(ctx, caller, parseDeleteNote(args).noteId);
  return { title: row.title, text: (await textOf(ctx, row._id)).text, shownTo: shownToOf(row) };
}

// --- Writing. ----------------------------------------------------------------------

// The Note as the caller saw it, for one who may write in it.
async function noteToWrite(ctx: QueryCtx, caller: Caller, { noteId, version }: DeleteNote) {
  const opened = await openNote(ctx, caller, noteId);
  if (!mayWriteNote(opened.viewer, opened.shown)) throw new ConvexError(NOT_YOURS);
  if (opened.row.version !== version) throw new ConvexError(NOTE_CHANGED);
  return opened;
}

// Of a Note that the caller may write in, everything is their own part: whose it is was
// asked before.
const ownPart = async (args: DeleteNote, caller: Caller, ctx: MutationCtx): Promise<Change> => {
  await noteToWrite(ctx, caller, args);
  return "doOwn";
};

const byKey = async (ctx: QueryCtx, ownerId: Id<"members">, key: string): Promise<Row | null> =>
  await ctx.db
    .query("notes")
    .withIndex("by_owner_key", (q) => q.eq("ownerId", ownerId).eq("key", key))
    .first();

async function requireRoom(ctx: QueryCtx, ownerId: Id<"members">): Promise<void> {
  const own = await ctx.db
    .query("notes")
    .withIndex("by_owner_shownTo", (q) => q.eq("ownerId", ownerId).eq("takenOffAt", undefined))
    .take(MAX_NOTES);
  // A Parent who approves what a Child asked for reads this too, and Convex logs it: so it
  // says neither "you" nor a name.
  if (own.length >= MAX_NOTES) throw new ConvexError(`Whoever wrote this Note has ${MAX_NOTES} already, which is the most. Delete one first`);
}

// The Note that a press made whose answer got lost. When it says something else by now, or
// is deleted, "added" would be untrue, and what was typed would be lost by it.
async function sameNote(ctx: QueryCtx, row: Row, fields: NoteFields): Promise<Id<"notes">> {
  const isSame = row.takenOffAt === undefined && isSameNote({ title: row.title, text: (await textOf(ctx, row._id)).text, shownTo: shownToOf(row) }, fields);
  if (!isSame) throw new ConvexError(ADDED_BEFORE);
  return row._id;
}

export async function insertNote(ctx: MutationCtx, owner: Pick<Member, "_id">, { title, text, shownTo, key }: AddNote): Promise<Id<"notes">> {
  const there = await byKey(ctx, owner._id, key);
  if (there) return await sameNote(ctx, there, { title, text, shownTo });
  await requireRoom(ctx, owner._id);
  const noteId = await ctx.db.insert("notes", { title, finds: noteFinds(text), ownerId: owner._id, shownTo, key, changedAt: Date.now(), changedBy: owner._id, version: 1 });
  await ctx.db.insert("noteTexts", { noteId, text });
  return noteId;
}

const memberOf = (caller: Caller): Member => {
  if (caller.kind !== "member") throw new ConvexError(NO_AGENT);
  return caller.member;
};

const add: ProposalKind<AddNote> = {
  area: "notes",
  operation: async (_args, caller, ctx): Promise<Change> => {
    await requireViewer(ctx, caller);
    return "doOwn";
  },
  parse: parseAddNote,
  check: async (ctx, _args, caller) => await requireRoom(ctx, memberOf(caller)._id),
  summarize: () => "Add a Note",
  apply: async (ctx, args, caller) => void (await insertNote(ctx, memberOf(caller), args)),
};

const requireMayShow = ({ viewer, row, shown }: Awaited<ReturnType<typeof openNote>>, shownTo: TaskShownTo): void => {
  if (shownTo !== shownToOf(row) && !mayChooseWhoSees(viewer, shown)) throw new ConvexError(NOT_YOURS_TO_SHOW);
};

const change: ProposalKind<ChangeNote> = {
  area: "notes",
  operation: ownPart,
  parse: parseChangeNote,
  check: async (ctx, args, caller) => requireMayShow(await noteToWrite(ctx, caller, args), args.shownTo),
  summarize: () => "Change a Note",
  apply: async (ctx, args, caller) => {
    const opened = await noteToWrite(ctx, caller, args);
    requireMayShow(opened, args.shownTo);
    const { row } = opened;
    await ctx.db.patch("notes", row._id, { title: args.title, finds: noteFinds(args.text), shownTo: args.shownTo, changedAt: Date.now(), changedBy: memberOf(caller)._id, version: row.version + 1 });
    await ctx.db.patch("noteTexts", (await textOf(ctx, row._id))._id, { text: args.text });
  },
};

// Only a Parent does something with the Note of somebody else, and that has a line. It
// says whose, which every Parent sees, and not which.
async function record(ctx: MutationCtx, caller: Caller, row: Row, deed: string): Promise<void> {
  if (memberOf(caller)._id === row.ownerId) return;
  const owner = await ctx.db.get("members", row.ownerId);
  await recordChangeIn(ctx, "notes", "note.changed", caller, row.ownerId, `${deed} a Note of ${owner?.name ?? "somebody who left"}`);
}

const remove: ProposalKind<DeleteNote> = {
  area: "notes",
  operation: ownPart,
  parse: parseDeleteNote,
  summarize: () => "Delete a Note",
  // The version stays, so what somebody else has open is as good as before once it is back.
  apply: async (ctx, args, caller) => {
    const { row } = await noteToWrite(ctx, caller, args);
    const takenOffAt = Date.now();
    await ctx.db.patch("notes", row._id, { takenOffAt, takenOffBy: memberOf(caller)._id });
    await ctx.scheduler.runAfter(UNDO_FOR, internal.notes.forget, { noteId: row._id, takenOffAt });
    await record(ctx, caller, row, "deleted");
  },
};

export const NOTE_KINDS = {
  "note.add": add,
  "note.change": change,
  "note.delete": remove,
} satisfies Record<string, ProposalKind<any>>;

type Answer = { status: "applied" | "proposed" };

// Each of these may come a second time, because its answer got lost on the way: then it
// has happened, and is neither made nor asked for once more.
export async function addNote(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Answer & { noteId?: Id<"notes"> }> {
  const { key, ...fields } = parseAddNote(raw);
  const { member } = await requireViewer(ctx, caller);
  await requireAccess(ctx, caller, "notes", "doOwn");
  const there = await byKey(ctx, member._id, key);
  if (there) return { status: "applied", noteId: await sameNote(ctx, there, fields) };
  if (await isAskedAlready(ctx, caller, "note.add", raw)) return { status: "proposed" };
  const { status } = await applyOrPropose(ctx, caller, "note.add", raw);
  return status === "applied" ? { status, noteId: (await byKey(ctx, member._id, key))!._id } : { status };
}

export async function changeNote(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Answer> {
  const args = parseChangeNote(raw);
  const { viewer, row, shown } = await openNote(ctx, caller, args.noteId);
  const isSame = isSameNote({ title: row.title, text: (await textOf(ctx, row._id)).text, shownTo: shownToOf(row) }, args);
  if (isSame && decideNote(viewer, shown) !== "refuse") return { status: "applied" };
  if (await isAskedAlready(ctx, caller, "note.change", raw)) return { status: "proposed" };
  const { status } = await applyOrPropose(ctx, caller, "note.change", raw);
  return { status };
}

export async function deleteNote(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<Answer> {
  await openNote(ctx, caller, parseDeleteNote(raw).noteId);
  if (await isAskedAlready(ctx, caller, "note.delete", raw)) return { status: "proposed" };
  const { status } = await applyOrPropose(ctx, caller, "note.delete", raw);
  return { status };
}

// Whoever deleted a Note brings it back, for ten minutes, as it was. That holds at Suggest
// too, where to delete it had waited for a Parent, and also when its Owner has as many as
// anyone may have by now: nothing gets lost by that.
export async function bringNoteBack(ctx: MutationCtx, caller: Caller, noteId: string): Promise<null> {
  const { member } = await requireViewer(ctx, caller);
  await requireAccess(ctx, caller, "notes", "doOwn");
  const id = ctx.db.normalizeId("notes", noteId);
  const row = id && (await ctx.db.get("notes", id));
  if (!row || row.takenOffAt === undefined || row.takenOffBy !== member._id || row.takenOffAt <= Date.now() - UNDO_FOR) throw new ConvexError(NOT_UNDONE);
  await ctx.db.patch("notes", row._id, { takenOffAt: undefined, takenOffBy: undefined });
  await record(ctx, caller, row, "brought back");
  return null;
}

// --- What goes. --------------------------------------------------------------------

async function drop(ctx: MutationCtx, noteId: Id<"notes">): Promise<void> {
  await ctx.db.delete("noteTexts", (await textOf(ctx, noteId))._id);
  await ctx.db.delete("notes", noteId);
}

// Ten minutes after a delete, unless the Note was brought back meanwhile, or that and
// deleted once more.
export async function forgetNote(ctx: MutationCtx, noteId: Id<"notes">, takenOffAt: number): Promise<void> {
  if ((await ctx.db.get("notes", noteId))?.takenOffAt === takenOffAt) await drop(ctx, noteId);
}

// The same without that timer, each hour (crons.ts): a Backup holds the deleted Notes of its
// last ten minutes and no timers, and older code that ran for a while has none for them.
export async function forgetOldNotes(ctx: MutationCtx): Promise<void> {
  const old = await ctx.db
    .query("notes")
    .withIndex("by_shownTo", (q) => q.gt("takenOffAt", 0).lte("takenOffAt", Date.now() - UNDO_FOR))
    .take(FORGOTTEN_AT_ONCE);
  for (const { _id } of old) await drop(ctx, _id);
  if (old.length === FORGOTTEN_AT_ONCE) await ctx.scheduler.runAfter(0, internal.notes.forgetOld, {});
}

// A Member leaves the Family: what they showed to others stays for them and belongs to the
// Parent who removes them, and the rest goes, as with their Tasks. Also what was deleted a
// moment ago, which can still come back. With more than one run takes, which only a Parent
// can have who got those of others in this way, the rest follows as that of their Tasks does.
export async function releaseNotesOf(ctx: MutationCtx, member: Pick<Member, "_id" | "role">, parentId: Id<"members">): Promise<void> {
  const owned = await ctx.db
    .query("notes")
    .withIndex("by_owner_shownTo", (q) => q.eq("ownerId", member._id))
    .take(MAX_LISTED);
  for (const row of owned) {
    if (goesWithItsOwner(row)) await drop(ctx, row._id);
    else await ctx.db.patch("notes", row._id, { ownerId: parentId });
  }
  if (owned.length === MAX_LISTED) await ctx.scheduler.runAfter(0, internal.members.releaseRest, { memberId: member._id, role: member.role, parentId });
}

export async function areThereNotes(ctx: QueryCtx): Promise<boolean> {
  return (await ctx.db.query("notes").first()) !== null;
}
